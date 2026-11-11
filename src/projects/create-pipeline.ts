import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ClaspApi, Exec } from "../gas/types";
import type { GhApi } from "./gh";
import { claudeMdFile, gitignoreFile, readmeFile } from "./baseline-files";

const GIT_TIMEOUT_MS = 30_000;

export interface CreateRequest {
  kind: "create";
  /** The subfolder of the coding folder the project goes in (a group on the dashboard). Required. */
  folder: string;
  name: string;
  description: string;
  owner: string;
  visibility: "private" | "public";
  gas: boolean;
  /** False keeps the project on this machine only; `owner` and `visibility` are then unused. */
  github: boolean;
}
export interface CloneRequest {
  kind: "clone";
  /** The subfolder of the coding folder the clone goes in. Required. */
  folder: string;
  name: string;
  owner: string;
}
export type ProjectRequest = CreateRequest | CloneRequest;

export interface PipelineFs {
  exists(path: string): Promise<boolean>;
  mkdir(path: string): Promise<void>;
  /** Writes the file only when it is not there yet, so a retry never overwrites the user's edits. */
  writeIfMissing(path: string, content: string): Promise<void>;
}

export const nodeFs: PipelineFs = {
  async exists(path) {
    try {
      await stat(path);
      return true;
    } catch {
      return false;
    }
  },
  async mkdir(path) {
    await mkdir(path, { recursive: true });
  },
  async writeIfMissing(path, content) {
    try {
      await writeFile(path, content, { flag: "wx" });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  },
};

export interface PipelineDeps {
  vaultRoot: string;
  gh: GhApi;
  clasp: Pick<ClaspApi, "createProject">;
  exec: Exec;
  fs: PipelineFs;
  /** Redraws the dashboards from a fresh scan so the new repo shows up. */
  rescan: () => void;
  launchClaude: (dir: string) => Promise<void>;
}

export interface Step {
  id: string;
  label: string;
  run: () => Promise<void>;
}
export type StepState = "pending" | "running" | "done" | "failed";
export interface StepView {
  id: string;
  label: string;
  state: StepState;
  error?: string;
}

export function projectDir(vaultRoot: string, folder: string, name: string): string {
  return join(vaultRoot, folder, name);
}

/** A reason the folder can't hold a project (empty, or a way out of the coding folder), or null. */
function folderProblem(folder: string): string | null {
  if (folder.trim() === "") return "Choose a folder for the project.";
  if (folder.startsWith(".") || /[\\/]/.test(folder)) return `${folder} is not a valid folder.`;
  return null;
}

/** A reason the project can't be made (folder or repo already there), or null. */
export async function checkAvailable(req: ProjectRequest, deps: PipelineDeps): Promise<string | null> {
  const bad = folderProblem(req.folder);
  if (bad) return bad;
  // A folder that is a repo is a project of its own; a new project inside it would be a nested repo.
  if (await deps.fs.exists(join(deps.vaultRoot, req.folder, ".git"))) return `${req.folder} is a project, not a folder for projects.`;
  if (await deps.fs.exists(projectDir(deps.vaultRoot, req.folder, req.name))) return `A folder named ${req.name} already exists.`;
  if (req.kind === "create" && req.github && (await deps.gh.repoExists(req.owner, req.name))) {
    return `${req.owner}/${req.name} already exists on GitHub.`;
  }
  return null;
}

/** Runs git in `dir`. Never waits for a password prompt, and a failure says what git said, not "Command failed: git ...". */
function gitIn(deps: PipelineDeps, dir: string) {
  return async (args: string[]) => {
    try {
      return await deps.exec("git", args, {
        cwd: dir,
        timeout: GIT_TIMEOUT_MS,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      });
    } catch (err) {
      const e = err as { stderr?: string; message: string };
      const text = (e.stderr || e.message).trim();
      throw new Error(text.split("\n")[0] || "git failed");
    }
  };
}

/** Pushes main with gh's login (not whatever git's own credential helper has), so it works whenever gh does. */
async function pushMain(deps: PipelineDeps, dir: string): Promise<void> {
  const helper = await deps.gh.credentialHelper();
  await gitIn(deps, dir)(["-c", "credential.helper=", "-c", `credential.helper=${helper}`, "push", "-u", "origin", "main"]);
}

/** Stages everything and commits it, unless there is nothing new (so a retry never makes an empty commit). */
async function commitAll(deps: PipelineDeps, dir: string, message: string): Promise<void> {
  const git = gitIn(deps, dir);
  await git(["add", "-A"]);
  const { stdout } = await git(["status", "--porcelain"]);
  if (stdout.trim() === "") return;
  await git(["commit", "-m", message]);
}

async function hasOrigin(deps: PipelineDeps, dir: string): Promise<boolean> {
  try {
    await gitIn(deps, dir)(["remote", "get-url", "origin"]);
    return true;
  } catch {
    return false;
  }
}

const preflightLabel = "Check GitHub and the folder";
const finishLabel = "Open Claude Code";

export function buildSteps(req: ProjectRequest, deps: PipelineDeps): Step[] {
  const dir = projectDir(deps.vaultRoot, req.folder, req.name);

  const preflight: Step = {
    id: "preflight",
    label: req.kind === "create" && !req.github ? "Check the folder" : preflightLabel,
    async run() {
      if (req.kind === "clone" || req.github) await deps.gh.whoami();
      const problem = await checkAvailable(req, deps);
      if (problem) throw new Error(problem);
    },
  };
  const finish: Step = {
    id: "finish",
    label: finishLabel,
    async run() {
      deps.rescan();
      await deps.launchClaude(dir);
    },
  };

  if (req.kind === "clone") {
    return [
      preflight,
      {
        id: "clone",
        label: "Clone the repo",
        async run() {
          // The preflight made sure the folder was free, so one here is left over from an earlier, unfinished clone.
          if (await deps.fs.exists(dir)) {
            throw new Error(`A folder named ${req.name} is already there, probably left by an unfinished clone. Remove or rename it, then retry.`);
          }
          await deps.fs.mkdir(dirname(dir)); // the folder may be new
          await deps.gh.cloneRepo(req.owner, req.name, dir);
        },
      },
      finish,
    ];
  }

  const steps: Step[] = [
    preflight,
    {
      id: "local",
      label: "Create the folder and first commit",
      async run() {
        await deps.fs.mkdir(dir);
        if (!(await deps.fs.exists(join(dir, ".git")))) await gitIn(deps, dir)(["init", "-b", "main"]);
        const text = { name: req.name, description: req.description };
        await deps.fs.writeIfMissing(join(dir, ".gitignore"), gitignoreFile());
        await deps.fs.writeIfMissing(join(dir, "README.md"), readmeFile(text));
        await deps.fs.writeIfMissing(join(dir, "CLAUDE.md"), claudeMdFile(text));
        await commitAll(deps, dir, "chore: initial commit");
      },
    },
  ];
  if (req.github) {
    steps.push({
      id: "github",
      label: "Create the GitHub repo",
      async run() {
        // A retry after the repo was made but the push failed has an origin already: push, don't create again.
        if (await hasOrigin(deps, dir)) {
          await pushMain(deps, dir);
          return;
        }
        // The repo can exist without an origin when an earlier run stopped between the two (gh adds the remote last).
        // The name was free at the preflight, so a repo that exists now is ours: connect it instead of failing forever.
        if (await deps.gh.repoExists(req.owner, req.name)) {
          await gitIn(deps, dir)(["remote", "add", "origin", `https://github.com/${req.owner}/${req.name}.git`]);
          await pushMain(deps, dir);
          return;
        }
        await deps.gh.createRepo({
          owner: req.owner,
          name: req.name,
          description: req.description,
          visibility: req.visibility,
          dir,
        });
      },
    });
  }
  if (req.gas) {
    steps.push({
      id: "gas",
      label: "Create the Apps Script project",
      async run() {
        const appDir = join(dir, "apps", req.name);
        if (!(await deps.fs.exists(join(appDir, ".clasp.json")))) await deps.clasp.createProject(appDir, req.name);
        await commitAll(deps, dir, "chore: add Apps Script project");
        if (req.github) await pushMain(deps, dir);
      },
    });
  }
  steps.push(finish);
  return steps;
}

function firstLine(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).split("\n")[0] || "Something went wrong.";
}

/**
 * Runs steps[from..] in order, reporting every state change. Returns the index of the step that failed
 * (later steps stay pending), or null when all passed. Steps before `from` are shown as done.
 */
export async function runSteps(steps: Step[], from: number, onUpdate: (views: StepView[]) => void): Promise<number | null> {
  const views: StepView[] = steps.map((s, i) => ({ id: s.id, label: s.label, state: i < from ? "done" : "pending" }));
  const emit = (): void => onUpdate(views.map((v) => ({ ...v })));
  emit();
  for (let i = from; i < steps.length; i++) {
    views[i].state = "running";
    emit();
    try {
      await steps[i].run();
      views[i].state = "done";
      emit();
    } catch (err) {
      views[i].state = "failed";
      views[i].error = firstLine(err);
      emit();
      return i;
    }
  }
  return null;
}
