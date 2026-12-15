import { describe, it, expect, vi } from "vitest";
import {
  buildSteps, checkAvailable, projectDir, runSteps,
  type CloneRequest, type CreateRequest, type PipelineDeps, type StepView,
} from "../../src/projects/create-pipeline";
import type { GhApi, NewRepo } from "../../src/projects/gh";

const PUSH = "git -c credential.helper= -c credential.helper=!gh auth git-credential push -u origin main";

function harness(over: { gitStatus?: string; hasOrigin?: boolean; existing?: string[]; repoExists?: boolean; commitError?: boolean } = {}) {
  const log: string[] = [];
  const files = new Set<string>(over.existing ?? []);
  const h = { log, failCreate: false };
  const exec = vi.fn(async (cmd: string, args: string[]) => {
    log.push([cmd, ...args].join(" "));
    if (cmd === "git" && args[0] === "commit" && over.commitError) {
      throw Object.assign(new Error("Command failed: git commit -m x\nAuthor identity unknown"), {
        stderr: "Author identity unknown\n\n*** Please tell me who you are.",
      });
    }
    if (cmd === "git" && args[0] === "status") return { stdout: over.gitStatus ?? " M file\n", stderr: "" };
    if (cmd === "git" && args[0] === "remote" && args[1] === "get-url" && !over.hasOrigin) throw new Error("error: No such remote 'origin'");
    return { stdout: "", stderr: "" };
  });
  const gh: GhApi = {
    whoami: vi.fn(async () => "me"),
    credentialHelper: vi.fn(async () => "!gh auth git-credential"),
    listOwners: vi.fn(async () => ["me"]),
    listRepos: vi.fn(async () => []),
    repoExists: vi.fn(async () => over.repoExists ?? false),
    createRepo: vi.fn(async (r: NewRepo) => {
      if (h.failCreate) throw new Error("boom");
      log.push(`gh create ${r.owner}/${r.name} ${r.visibility}`);
    }),
    cloneRepo: vi.fn(async (owner: string, name: string, dir: string) => {
      log.push(`gh clone ${owner}/${name} ${dir}`);
    }),
  };
  const clasp = {
    createProject: vi.fn(async (dir: string, title: string) => {
      log.push(`clasp create ${dir} ${title}`);
    }),
  };
  const deps: PipelineDeps = {
    vaultRoot: "/v",
    gh,
    clasp,
    exec: exec as unknown as PipelineDeps["exec"],
    fs: {
      exists: async (p) => files.has(p),
      mkdir: async (p) => {
        log.push(`mkdir ${p}`);
        files.add(p);
      },
      writeIfMissing: async (p) => {
        if (!files.has(p)) {
          files.add(p);
          log.push(`write ${p}`);
        }
      },
    },
    rescan: () => {
      log.push("rescan");
    },
    launchClaude: async (dir) => {
      log.push(`claude ${dir}`);
    },
  };
  return { h, deps, gh, clasp };
}

const create = (over: Partial<CreateRequest> = {}): CreateRequest => ({
  kind: "create", folder: "Work", name: "proj", description: "A thing", owner: "acme", visibility: "private", gas: false, github: true, ...over,
});
const clone: CloneRequest = { kind: "clone", folder: "Work", name: "proj", owner: "acme" };
const noop = () => {};

describe("create pipeline", () => {
  it("labels the steps", () => {
    const { deps } = harness();
    expect(buildSteps(create(), deps).map((s) => s.label)).toEqual([
      "Check GitHub and the folder",
      "Create the folder and first commit",
      "Create the GitHub repo",
      "Open Claude Code",
    ]);
    expect(buildSteps(create({ gas: true }), deps).map((s) => s.id)).toEqual(["preflight", "local", "github", "gas", "finish"]);
  });

  it("makes the folder, the baseline files, a first commit, the repo, then opens Claude", async () => {
    const { h, deps, gh } = harness();
    const failed = await runSteps(buildSteps(create(), deps), 0, noop);
    expect(failed).toBeNull();
    expect(h.log).toEqual([
      "mkdir /v/Work/proj",
      "git init -b main",
      "write /v/Work/proj/.gitignore",
      "write /v/Work/proj/README.md",
      "write /v/Work/proj/CLAUDE.md",
      "git add -A",
      "git status --porcelain",
      "git commit -m chore: initial commit",
      "git remote get-url origin",
      "gh create acme/proj private",
      "rescan",
      "claude /v/Work/proj",
    ]);
    expect(gh.createRepo).toHaveBeenCalledWith({
      owner: "acme", name: "proj", description: "A thing", visibility: "private", dir: "/v/Work/proj",
    });
  });

  it("adds the Apps Script project under apps/<name>/ and pushes it", async () => {
    const { h, deps } = harness();
    await runSteps(buildSteps(create({ gas: true }), deps), 0, noop);
    expect(h.log.slice(h.log.indexOf("gh create acme/proj private") + 1)).toEqual([
      "clasp create /v/Work/proj/apps/proj proj",
      "git add -A",
      "git status --porcelain",
      "git commit -m chore: add Apps Script project",
      PUSH,
      "rescan",
      "claude /v/Work/proj",
    ]);
  });

  it("stops at the first failure and keeps the later steps pending", async () => {
    const { h, deps } = harness();
    h.failCreate = true;
    let last: StepView[] = [];
    const failed = await runSteps(buildSteps(create(), deps), 0, (v) => (last = v));
    expect(failed).toBe(2);
    expect(last.map((v) => v.state)).toEqual(["done", "done", "failed", "pending"]);
    expect(last[2].error).toBe("boom");
    expect(h.log).not.toContain("rescan");
  });

  it("retries from the failed step without redoing earlier ones", async () => {
    const { h, deps } = harness();
    const steps = buildSteps(create(), deps);
    h.failCreate = true;
    expect(await runSteps(steps, 0, noop)).toBe(2);
    h.failCreate = false;
    expect(await runSteps(steps, 2, noop)).toBeNull();
    expect(h.log.filter((l) => l === "git init -b main")).toHaveLength(1);
    expect(h.log.filter((l) => l.startsWith("gh create"))).toHaveLength(1);
    expect(h.log.at(-1)).toBe("claude /v/Work/proj");
  });

  it("when the repo was already created but not pushed, retry pushes instead of creating again", async () => {
    const { h, deps } = harness({ hasOrigin: true });
    await runSteps(buildSteps(create(), deps), 0, noop);
    expect(h.log).toContain(PUSH);
    expect(h.log.some((l) => l.startsWith("gh create"))).toBe(false);
  });

  it("does not commit when there is nothing new to commit", async () => {
    const { h, deps } = harness({ gitStatus: "" });
    await runSteps(buildSteps(create(), deps), 0, noop);
    expect(h.log.some((l) => l.startsWith("git commit"))).toBe(false);
  });

  it("does not run git init again in a folder that is already a repo", async () => {
    const { h, deps } = harness({ existing: ["/v/Work/proj/.git"] });
    const steps = buildSteps(create(), deps);
    await runSteps(steps.slice(1, 2), 0, noop); // only the local step
    expect(h.log).not.toContain("git init -b main");
  });
});

describe("checkAvailable and the preflight step", () => {
  it("says a folder is taken even when it is not a git repo (a hidden repo still exists on disk)", async () => {
    const { deps } = harness({ existing: ["/v/Work/proj"] });
    expect(await checkAvailable(create(), deps)).toBe("A folder named proj already exists.");
    expect(await checkAvailable(clone, deps)).toBe("A folder named proj already exists.");
  });

  it("says a repo is taken on GitHub (create only)", async () => {
    const { deps } = harness({ repoExists: true });
    expect(await checkAvailable(create(), deps)).toBe("acme/proj already exists on GitHub.");
    expect(await checkAvailable(clone, deps)).toBeNull();
  });

  it("is null when both are free", async () => {
    const { deps } = harness();
    expect(await checkAvailable(create(), deps)).toBeNull();
  });

  it("the preflight step fails with that message and nothing is created", async () => {
    const { h, deps } = harness({ existing: ["/v/Work/proj"] });
    let last: StepView[] = [];
    const failed = await runSteps(buildSteps(create(), deps), 0, (v) => (last = v));
    expect(failed).toBe(0);
    expect(last[0].error).toBe("A folder named proj already exists.");
    expect(h.log).toEqual([]);
  });
});

describe("clone pipeline", () => {
  it("checks, clones into the vault, rescans and opens Claude, with no git commands of its own", async () => {
    const { h, deps } = harness();
    const steps = buildSteps(clone, deps);
    expect(steps.map((s) => s.id)).toEqual(["preflight", "clone", "finish"]);
    expect(await runSteps(steps, 0, noop)).toBeNull();
    expect(h.log).toEqual(["mkdir /v/Work", "gh clone acme/proj /v/Work/proj", "rescan", "claude /v/Work/proj"]);
  });
});

describe("the folder", () => {
  it("puts the project in the chosen folder, not at the top of the vault", () => {
    expect(projectDir("/v", "Work", "proj")).toBe("/v/Work/proj");
  });

  it("a name that is free in one folder can be taken in another", async () => {
    const { deps } = harness({ existing: ["/v/Personal/proj"] });
    expect(await checkAvailable(create({ folder: "Work" }), deps)).toBeNull();
    expect(await checkAvailable(create({ folder: "Personal" }), deps)).toBe("A folder named proj already exists.");
  });

  it("makes a new folder when the chosen one is not there yet", async () => {
    const { h, deps } = harness();
    await runSteps(buildSteps(create({ folder: "Fresh", github: false, owner: "" }), deps).slice(0, 2), 0, noop);
    expect(h.log).toContain("mkdir /v/Fresh/proj");
  });

  it.each(["", "..", "../x", "a/b", "a\\b", ".hidden"])("refuses the folder %j so a project can't land outside the vault", async (folder) => {
    const { deps } = harness();
    expect(await checkAvailable(create({ folder }), deps)).toMatch(/folder/i);
    expect(await checkAvailable({ ...clone, folder }, deps)).toMatch(/folder/i);
  });

  it("refuses a folder that is itself a project, so a project is never made inside another repo", async () => {
    const { deps } = harness({ existing: ["/v/Work/.git"] });
    expect(await checkAvailable(create({ folder: "Work" }), deps)).toBe("Work is a project, not a folder for projects.");
  });
});

describe("fixes from the final review", () => {
  it("never lets git wait for a password prompt", async () => {
    const { deps } = harness();
    await runSteps(buildSteps(create(), deps).slice(1, 2), 0, noop);
    const calls = (deps.exec as unknown as { mock: { calls: [string, string[], { env?: Record<string, string> }][] } }).mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call[2].env?.GIT_TERMINAL_PROMPT).toBe("0");
  });

  it("shows git's own reason when a git command fails, not 'Command failed: git ...'", async () => {
    const { deps } = harness({ commitError: true });
    let last: StepView[] = [];
    const failed = await runSteps(buildSteps(create(), deps), 0, (v) => (last = v));
    expect(failed).toBe(1);
    expect(last[1].error).toBe("Author identity unknown");
  });

  it("when the GitHub repo exists but this folder has no origin (an earlier run stopped between the two), adds the remote and pushes instead of creating again", async () => {
    const { h, deps } = harness({ repoExists: true });
    const githubOnly = buildSteps(create(), deps).slice(2, 3);
    expect(await runSteps(githubOnly, 0, noop)).toBeNull();
    expect(h.log).toContain("git remote add origin https://github.com/acme/proj.git");
    expect(h.log).toContain(PUSH);
    expect(h.log.some((l) => l.startsWith("gh create"))).toBe(false);
  });

  it("a retried clone that finds a folder already there says so and leaves it alone", async () => {
    const { h, deps } = harness({ existing: ["/v/Work/proj"] });
    let last: StepView[] = [];
    const cloneOnly = buildSteps(clone, deps).slice(1, 2);
    expect(await runSteps(cloneOnly, 0, (v) => (last = v))).toBe(0);
    expect(last[0].error).toContain("left by an unfinished clone");
    expect(h.log).toEqual([]);
  });
});

describe("a project that stays on this machine", () => {
  const local = (over: Partial<CreateRequest> = {}) => create({ github: false, owner: "", ...over });

  it("does not claim to check GitHub", () => {
    const { deps } = harness();
    expect(buildSteps(local(), deps)[0].label).toBe("Check the folder");
  });

  it("has no GitHub step", () => {
    const { deps } = harness();
    expect(buildSteps(local(), deps).map((s) => s.id)).toEqual(["preflight", "local", "finish"]);
    expect(buildSteps(local({ gas: true }), deps).map((s) => s.id)).toEqual(["preflight", "local", "gas", "finish"]);
  });

  it("makes the folder, the files and the first commit, opens Claude, and never touches gh", async () => {
    const { h, deps, gh } = harness();
    expect(await runSteps(buildSteps(local(), deps), 0, noop)).toBeNull();
    expect(h.log).toEqual([
      "mkdir /v/Work/proj",
      "git init -b main",
      "write /v/Work/proj/.gitignore",
      "write /v/Work/proj/README.md",
      "write /v/Work/proj/CLAUDE.md",
      "git add -A",
      "git status --porcelain",
      "git commit -m chore: initial commit",
      "rescan",
      "claude /v/Work/proj",
    ]);
    for (const call of Object.values(gh)) expect(call).not.toHaveBeenCalled();
  });

  it("adds the Apps Script project and commits it, but has nowhere to push", async () => {
    const { h, deps } = harness();
    await runSteps(buildSteps(local({ gas: true }), deps), 0, noop);
    expect(h.log).toContain("clasp create /v/Work/proj/apps/proj proj");
    expect(h.log).toContain("git commit -m chore: add Apps Script project");
    expect(h.log.some((l) => l.includes("push"))).toBe(false);
  });

  it("only checks the folder name, not GitHub", async () => {
    const { deps, gh } = harness({ repoExists: true });
    expect(await checkAvailable(local(), deps)).toBeNull();
    expect(gh.repoExists).not.toHaveBeenCalled();
    const taken = harness({ existing: ["/v/Work/proj"] });
    expect(await checkAvailable(local(), taken.deps)).toBe("A folder named proj already exists.");
  });
});
