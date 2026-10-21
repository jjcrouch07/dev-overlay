# New Project Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "New project" action on the dashboard that creates a project (folder, git, GitHub repo under the user or an organization, optional Apps Script project) or clones an existing GitHub repo into the vault, then opens Claude Code in it.

**Architecture:** A list of small steps (`Step { id, label, run }`) runs through an injected `exec` (`git`, `gh`, `clasp` via `execFile`, never a shell), in `src/projects/create-pipeline.ts`. A plain-DOM form (`new-project-form.ts`, no Obsidian import, so it is testable under happy-dom) drives screens: loading, form, checking, confirm, progress. A thin Obsidian `Modal` wraps the form; `main.ts` wires real dependencies.

**Tech Stack:** TypeScript (strict), Obsidian plugin API, esbuild, vitest + happy-dom, the `gh` and `clasp` CLIs.

**Spec:** `docs/superpowers/specs/2026-10-20-new-project-design.md`

## Global Constraints

- All process calls use `execFile`-style `exec(cmd, args, opts)` with an argument array. Never build a shell string from the name or description.
- Visibility defaults to **private**. Nothing on GitHub or in Apps Script happens before the user clicks Confirm on the summary screen.
- No native `alert` / `confirm` / `prompt`. All dialogs are the modal.
- Every async action shows visible progress and disables its triggers; handlers are guarded against double clicks with a pending flag (`busy`).
- A failed step never deletes anything; the pipeline stops, keeps completed work, and offers "Retry from this step".
- Project folders live in the vault root: `~/dev/Coding/<name>` (`vaultRoot` + name).
- Apps Script projects go in `apps/<name>/` (standalone, `clasp create --type standalone`).
- Name rule: letters, digits, `.`, `_`, `-`; starts with a letter or digit; at most 100 characters; may not end in `.git`.
- Code style: 2-space indent, double quotes, semicolons, strict TypeScript. Tests live in `test/` mirroring `src/`, run with `npx vitest run`.
- Commits: Conventional Commits, one logical change each, ending with the trailer `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Work only on branch `feat/new-project` (worktree `.claude/worktrees/new-project`); never commit on `main`.
- Do not refactor or rename anything outside this feature. Mention, don't fix.

## Review Focus

- **A description with quotes, `&&`, or padding spaces** (`  He said "hi" && ls  `): reaches `gh` as one argument, verbatim apart from trimming. Pinned in Task 2 (`createRepo`) and Task 5 (form trims).
- **`gh` missing or not logged in:** the form must say so, show `gh auth login`, and offer no create button. Pinned in Task 2 (error codes) and Task 5 (unavailable screen).
- **Closing the modal while a step runs:** must not lose progress; `isBusy()` is true until the run settles. Pinned in Task 5 (`isBusy`); the `close()` override in Task 6 is checked by hand.
- **Retry after partial success** (GitHub repo created but push failed): retry pushes and must not try to create the repo again or re-run `git init`. Pinned in Task 4.
- **Double click on Confirm:** exactly one pipeline run. Pinned in Task 5.

Also pinned: a name whose folder exists counts as taken even without a `.git` (hidden repos still exist on disk), Task 4.

---

## File Structure

Create (all under `src/projects/` unless noted):
- `names.ts` — `validateProjectName`.
- `baseline-files.ts` — contents of `.gitignore`, `README.md`, `CLAUDE.md`.
- `gh.ts` — the `gh` CLI wrapper (`createGh`, `GhError`, `resolveGh`).
- `create-pipeline.ts` — request types, `buildSteps`, `checkAvailable`, `runSteps`, `nodeFs`.
- `new-project-form.ts` — the DOM form (`mountNewProjectForm`).
- `new-project-modal.ts` — the Obsidian `Modal` wrapper.
- Tests: `test/projects/{names,baseline-files,gh,create-pipeline,new-project-form}.test.ts`, `test/gas/clasp-create.test.ts`.

Modify:
- `src/gas/types.ts`, `src/gas/clasp.ts` — `ClaspApi.createProject`.
- `src/settings.ts` — `ghPath`.
- `src/views/dashboard-render.ts` — `renderToolbar`; `src/views/dashboard-view.ts` — shows it.
- `src/main.ts` — command, wiring, `gh path` setting.
- `styles.css`, `test/views/styles-contract.test.ts`, `test/views/dashboard-render.test.ts`, `test/settings.test.ts`.
- `README.md`, `docs/superpowers/specs/2026-10-20-new-project-design.md`.

---

### Task 1: Name validation and baseline files

**Files:**
- Create: `src/projects/names.ts`, `src/projects/baseline-files.ts`
- Test: `test/projects/names.test.ts`, `test/projects/baseline-files.test.ts`

**Interfaces:**
- Produces: `validateProjectName(name: string): NameCheck` where `NameCheck = { ok: true } | { ok: false; reason: string }`; `gitignoreFile(): string`; `readmeFile(t: ProjectText): string`; `claudeMdFile(t: ProjectText): string`; `interface ProjectText { name: string; description: string }`.

- [ ] **Step 1: Write the failing tests**

`test/projects/names.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { validateProjectName } from "../../src/projects/names";

describe("validateProjectName", () => {
  it.each(["my-project", "a", "Talon2", "my.app_v2", "7days"])("accepts %s", (name) => {
    expect(validateProjectName(name)).toEqual({ ok: true });
  });

  it("asks for a name when empty", () => {
    expect(validateProjectName("")).toEqual({ ok: false, reason: "Enter a name." });
  });

  it.each([" lead", "-dash", ".dot", "_under"])("rejects %j: must start with a letter or number", (name) => {
    expect(validateProjectName(name)).toEqual({ ok: false, reason: "Start with a letter or a number." });
  });

  it.each(["has space", "slash/name", "a;b", "quote'd", "aémoji", "a&&b"])("rejects %j: only simple characters", (name) => {
    expect(validateProjectName(name)).toEqual({
      ok: false,
      reason: "Use only letters, numbers, dots, dashes and underscores.",
    });
  });

  it("rejects a name GitHub would refuse", () => {
    expect(validateProjectName("thing.git")).toEqual({ ok: false, reason: "A name can't end in .git." });
    expect(validateProjectName("THING.GIT")).toEqual({ ok: false, reason: "A name can't end in .git." });
  });

  it("rejects names over 100 characters", () => {
    expect(validateProjectName("a".repeat(100))).toEqual({ ok: true });
    expect(validateProjectName("a".repeat(101))).toEqual({ ok: false, reason: "Use 100 characters or fewer." });
  });
});
```

`test/projects/baseline-files.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { claudeMdFile, gitignoreFile, readmeFile } from "../../src/projects/baseline-files";

const text = { name: "proj", description: "A thing." };

describe("baseline files", () => {
  it("ignores local state, secrets, build output and worktrees", () => {
    const lines = gitignoreFile().split("\n");
    for (const line of [".DS_Store", "node_modules/", ".env", "dist/", "build/", ".claude/worktrees/"]) {
      expect(lines).toContain(line);
    }
  });

  it("README is the name and the description", () => {
    expect(readmeFile(text)).toBe("# proj\n\nA thing.\n");
  });

  it("CLAUDE.md names the project, has build/test slots, and leaves 'go live' to be defined", () => {
    const md = claudeMdFile(text);
    expect(md).toContain("# proj");
    expect(md).toContain("A thing.");
    expect(md).toContain("- Build:");
    expect(md).toContain("- Test:");
    expect(md).toContain("## Go live");
    expect(md).toContain("Ask the owner");
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run test/projects/names.test.ts test/projects/baseline-files.test.ts`
Expected: FAIL, cannot resolve `../../src/projects/names` / `baseline-files`.

- [ ] **Step 3: Write the implementation**

`src/projects/names.ts`:

```ts
export type NameCheck = { ok: true } | { ok: false; reason: string };

const MAX_LENGTH = 100;

/** A name that works as a folder, a git repo and a GitHub repo: letters, digits, `.`, `_`, `-`, starting with a letter or digit. */
export function validateProjectName(name: string): NameCheck {
  if (name === "") return { ok: false, reason: "Enter a name." };
  if (name.length > MAX_LENGTH) return { ok: false, reason: `Use ${MAX_LENGTH} characters or fewer.` };
  if (!/^[A-Za-z0-9]/.test(name)) return { ok: false, reason: "Start with a letter or a number." };
  if (!/^[A-Za-z0-9._-]+$/.test(name)) {
    return { ok: false, reason: "Use only letters, numbers, dots, dashes and underscores." };
  }
  if (name.toLowerCase().endsWith(".git")) return { ok: false, reason: "A name can't end in .git." };
  return { ok: true };
}
```

`src/projects/baseline-files.ts`:

```ts
export interface ProjectText {
  name: string;
  description: string;
}

export function gitignoreFile(): string {
  return [".DS_Store", "node_modules/", ".env", "dist/", "build/", "*.log", ".claude/worktrees/", ""].join("\n");
}

export function readmeFile({ name, description }: ProjectText): string {
  return `# ${name}\n\n${description}\n`;
}

export function claudeMdFile({ name, description }: ProjectText): string {
  return [
    `# ${name}`,
    "",
    description,
    "",
    "## Commands",
    "",
    "- Build: not set up yet.",
    "- Test: not set up yet.",
    "",
    "## Go live",
    "",
    'Not defined yet. Ask the owner what "go live" means for this project (what gets pushed or deployed, and where), then write the answer here.',
    "",
  ].join("\n");
}
```

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run test/projects/names.test.ts test/projects/baseline-files.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/projects/names.ts src/projects/baseline-files.ts test/projects/names.test.ts test/projects/baseline-files.test.ts
git commit -m "feat: project name validation and baseline files" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 2: The `gh` wrapper

**Files:**
- Create: `src/projects/gh.ts`
- Test: `test/projects/gh.test.ts`

**Interfaces:**
- Consumes: `Exec` from `src/gas/types.ts` (`(cmd, args, opts: { cwd?, timeout?, env?, maxBuffer? }) => Promise<{ stdout, stderr }>`); `defaultExec` from `src/gas/clasp.ts`.
- Produces:
  - `class GhError extends Error { readonly code: "gh-missing" | "gh-not-logged-in" | "gh-failed" }`
  - `interface GhRepo { name: string; description: string; isPrivate: boolean }`
  - `interface NewRepo { owner: string; name: string; description: string; visibility: "private" | "public"; dir: string }`
  - `interface GhApi { whoami(): Promise<string>; listOwners(): Promise<string[]>; listRepos(owner: string): Promise<GhRepo[]>; repoExists(owner: string, name: string): Promise<boolean>; createRepo(repo: NewRepo): Promise<void>; cloneRepo(owner: string, name: string, dir: string): Promise<void> }`
  - `createGh(getConfiguredPath: () => string, exec?: Exec): GhApi`, `resolveGh(configured: string, exec?: Exec): Promise<string | null>`, `resetGhLookup(): void`.

- [ ] **Step 1: Write the failing tests**

`test/projects/gh.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createGh, resolveGh, resetGhLookup, GhError } from "../../src/projects/gh";
import type { Exec } from "../../src/gas/types";

type Call = { cmd: string; args: string[]; opts: { cwd?: string; env?: Record<string, string> } };
function fakeExec(handler: (cmd: string, args: string[]) => string | Error) {
  const calls: Call[] = [];
  const exec = vi.fn(async (cmd: string, args: string[], opts: Call["opts"]) => {
    calls.push({ cmd, args, opts });
    const out = handler(cmd, args);
    if (out instanceof Error) throw out;
    return { stdout: out, stderr: "" };
  });
  return { exec: exec as unknown as Exec, calls };
}
const failure = (stderr: string) => Object.assign(new Error("exit 1"), { stderr });
const GH = "/opt/homebrew/bin/gh";

beforeEach(() => resetGhLookup());

describe("resolveGh", () => {
  it("uses the configured path without asking the shell", async () => {
    const { exec, calls } = fakeExec(() => "");
    expect(await resolveGh(`  ${GH} `, exec)).toBe(GH);
    expect(calls).toHaveLength(0);
  });
  it("asks a login shell once and caches the answer", async () => {
    const { exec, calls } = fakeExec(() => "/usr/local/bin/gh\n");
    expect(await resolveGh("", exec)).toBe("/usr/local/bin/gh");
    expect(await resolveGh("", exec)).toBe("/usr/local/bin/gh");
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual(["-lc", "command -v gh"]);
  });
  it("returns null when gh cannot be found", async () => {
    const { exec } = fakeExec(() => new Error("exit 1"));
    expect(await resolveGh("", exec)).toBeNull();
  });
});

describe("createGh", () => {
  it("whoami asks the API for the login, with gh's folder on PATH and prompts off", async () => {
    const { exec, calls } = fakeExec(() => "jjcrouch07\n");
    expect(await createGh(() => GH, exec).whoami()).toBe("jjcrouch07");
    expect(calls[0].cmd).toBe(GH);
    expect(calls[0].args).toEqual(["api", "user", "--jq", ".login"]);
    expect(calls[0].opts.env?.PATH.startsWith("/opt/homebrew/bin:")).toBe(true);
    expect(calls[0].opts.env?.GH_PROMPT_DISABLED).toBe("1");
  });

  it("listOwners is the user first, then their organizations", async () => {
    const { exec, calls } = fakeExec((_c, args) => (args[1] === "user" ? "me\n" : "acme\nschool\n"));
    expect(await createGh(() => GH, exec).listOwners()).toEqual(["me", "acme", "school"]);
    expect(calls[1].args).toEqual(["api", "user/orgs", "--paginate", "--jq", ".[].login"]);
  });

  it("listOwners with no organizations is just the user", async () => {
    const { exec } = fakeExec((_c, args) => (args[1] === "user" ? "me\n" : ""));
    expect(await createGh(() => GH, exec).listOwners()).toEqual(["me"]);
  });

  it("listRepos reads gh's JSON and fills a missing description", async () => {
    const json = JSON.stringify([
      { name: "site", description: "The site", isPrivate: true },
      { name: "api", description: null, isPrivate: false },
    ]);
    const { exec, calls } = fakeExec(() => json);
    expect(await createGh(() => GH, exec).listRepos("acme")).toEqual([
      { name: "site", description: "The site", isPrivate: true },
      { name: "api", description: "", isPrivate: false },
    ]);
    expect(calls[0].args).toEqual(["repo", "list", "acme", "--limit", "200", "--json", "name,description,isPrivate"]);
  });

  it("repoExists is true when the repo is there", async () => {
    const { exec, calls } = fakeExec(() => '{"name":"x"}');
    expect(await createGh(() => GH, exec).repoExists("acme", "x")).toBe(true);
    expect(calls[0].args).toEqual(["repo", "view", "acme/x", "--json", "name"]);
  });

  it("repoExists is false when GitHub cannot find it, and rethrows other failures", async () => {
    const missing = fakeExec(() => failure("GraphQL: Could not resolve to a Repository with the name 'acme/x'. (repository)"));
    expect(await createGh(() => GH, missing.exec).repoExists("acme", "x")).toBe(false);
    const broken = fakeExec(() => failure("HTTP 502: Bad Gateway"));
    await expect(createGh(() => GH, broken.exec).repoExists("acme", "x")).rejects.toMatchObject({ code: "gh-failed" });
  });

  it("createRepo passes the description as one argument and runs in the project folder", async () => {
    const { exec, calls } = fakeExec(() => "");
    const description = 'He said "hi" && ls';
    await createGh(() => GH, exec).createRepo({ owner: "acme", name: "proj", description, visibility: "private", dir: "/v/proj" });
    expect(calls[0].args).toEqual([
      "repo", "create", "acme/proj", "--private", "--description", description, "--source", ".", "--remote", "origin", "--push",
    ]);
    expect(calls[0].opts.cwd).toBe("/v/proj");
  });

  it("createRepo can make a public repo", async () => {
    const { exec, calls } = fakeExec(() => "");
    await createGh(() => GH, exec).createRepo({ owner: "me", name: "p", description: "d", visibility: "public", dir: "/v/p" });
    expect(calls[0].args).toContain("--public");
    expect(calls[0].args).not.toContain("--private");
  });

  it("cloneRepo clones owner/name into the folder", async () => {
    const { exec, calls } = fakeExec(() => "");
    await createGh(() => GH, exec).cloneRepo("acme", "site", "/v/site");
    expect(calls[0].args).toEqual(["repo", "clone", "acme/site", "/v/site"]);
  });

  it("throws gh-missing when gh cannot be found", async () => {
    const { exec } = fakeExec(() => new Error("exit 1"));
    await expect(createGh(() => "", exec).whoami()).rejects.toMatchObject({ code: "gh-missing" });
  });

  it("throws gh-not-logged-in with the command to run", async () => {
    const { exec } = fakeExec(() => failure("To get started with GitHub CLI, please run:  gh auth login"));
    const err = await createGh(() => GH, exec).whoami().catch((e) => e);
    expect(err).toBeInstanceOf(GhError);
    expect(err.code).toBe("gh-not-logged-in");
    expect(err.message).toContain("gh auth login");
  });

  it("reports the first line of gh's other errors", async () => {
    const { exec } = fakeExec(() => failure("boom\nmore detail"));
    await expect(createGh(() => GH, exec).whoami()).rejects.toMatchObject({ code: "gh-failed", message: "boom" });
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run test/projects/gh.test.ts`
Expected: FAIL, cannot resolve `../../src/projects/gh`.

- [ ] **Step 3: Write the implementation**

`src/projects/gh.ts`:

```ts
import { dirname } from "node:path";
import { defaultExec } from "../gas/clasp";
import type { Exec } from "../gas/types";

const GH_TIMEOUT_MS = 60_000;

export type GhErrorCode = "gh-missing" | "gh-not-logged-in" | "gh-failed";

export class GhError extends Error {
  constructor(readonly code: GhErrorCode, message: string) {
    super(message);
  }
}

export interface GhRepo {
  name: string;
  description: string;
  isPrivate: boolean;
}

export interface NewRepo {
  owner: string;
  name: string;
  description: string;
  visibility: "private" | "public";
  /** The local folder, already a git repo with a commit; becomes the repo's source and is pushed. */
  dir: string;
}

export interface GhApi {
  /** The logged-in user's login. Fails when gh is missing or not logged in. */
  whoami(): Promise<string>;
  /** Who can own a repo: the user's own login first, then their organizations. */
  listOwners(): Promise<string[]>;
  listRepos(owner: string): Promise<GhRepo[]>;
  repoExists(owner: string, name: string): Promise<boolean>;
  createRepo(repo: NewRepo): Promise<void>;
  cloneRepo(owner: string, name: string, dir: string): Promise<void>;
}

let cachedPath: string | null = null;
export function resetGhLookup(): void {
  cachedPath = null;
}

/** Obsidian does not inherit the shell PATH, so ask a login shell where gh is (once). */
export async function resolveGh(configured: string, exec: Exec = defaultExec): Promise<string | null> {
  if (configured.trim()) return configured.trim();
  if (cachedPath) return cachedPath;
  try {
    const { stdout } = await exec(process.env.SHELL || "/bin/zsh", ["-lc", "command -v gh"], { timeout: 5000 });
    const path = stdout.trim().split("\n").pop()?.trim() ?? "";
    if (path) cachedPath = path;
    return path || null;
  } catch {
    return null;
  }
}

export function createGh(getConfiguredPath: () => string, exec: Exec = defaultExec): GhApi {
  async function run(args: string[], cwd?: string): Promise<string> {
    const bin = await resolveGh(getConfiguredPath(), exec);
    if (!bin) throw new GhError("gh-missing", "gh not found. Install the GitHub CLI, or set its path in plugin settings.");
    try {
      const { stdout } = await exec(bin, args, {
        cwd,
        timeout: GH_TIMEOUT_MS,
        // gh shells out to git, so its folder goes on PATH; prompts off so it can never hang waiting for input.
        env: { ...process.env, PATH: `${dirname(bin)}:${process.env.PATH ?? ""}`, GH_PROMPT_DISABLED: "1" },
      });
      return stdout;
    } catch (err) {
      const e = err as { stderr?: string; message: string };
      const text = (e.stderr || e.message).trim();
      if (/gh auth login|not logged in|authentication required|HTTP 401/i.test(text)) {
        throw new GhError("gh-not-logged-in", "gh is not logged in. Run `gh auth login` in a terminal.");
      }
      throw new GhError("gh-failed", text.split("\n")[0] || "gh failed");
    }
  }

  async function whoami(): Promise<string> {
    return (await run(["api", "user", "--jq", ".login"])).trim();
  }

  return {
    whoami,
    async listOwners() {
      const login = await whoami();
      const orgs = (await run(["api", "user/orgs", "--paginate", "--jq", ".[].login"]))
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      return [login, ...orgs];
    },
    async listRepos(owner) {
      const raw = JSON.parse(await run(["repo", "list", owner, "--limit", "200", "--json", "name,description,isPrivate"])) as {
        name: string;
        description: string | null;
        isPrivate: boolean;
      }[];
      return raw.map((r) => ({ name: r.name, description: r.description ?? "", isPrivate: r.isPrivate }));
    },
    async repoExists(owner, name) {
      try {
        await run(["repo", "view", `${owner}/${name}`, "--json", "name"]);
        return true;
      } catch (err) {
        if (err instanceof GhError && err.code === "gh-failed" && /could not resolve|not found/i.test(err.message)) return false;
        throw err;
      }
    },
    async createRepo({ owner, name, description, visibility, dir }) {
      await run(
        [
          "repo", "create", `${owner}/${name}`,
          visibility === "private" ? "--private" : "--public",
          "--description", description,
          "--source", ".", "--remote", "origin", "--push",
        ],
        dir
      );
    },
    async cloneRepo(owner, name, dir) {
      await run(["repo", "clone", `${owner}/${name}`, dir]);
    },
  };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run test/projects/gh.test.ts && npx tsc --noEmit`
Expected: all gh tests PASS; tsc prints nothing.

- [ ] **Step 5: Commit**

```bash
git add src/projects/gh.ts test/projects/gh.test.ts
git commit -m "feat: gh CLI wrapper for owners, repos, create and clone" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: `clasp create` for new Apps Script projects

**Files:**
- Modify: `src/gas/types.ts` (the `ClaspApi` interface at the end of the file), `src/gas/clasp.ts` (imports at the top; the object returned by `createClasp`)
- Test: `test/gas/clasp-create.test.ts`

**Interfaces:**
- Produces: `ClaspApi.createProject(dir: string, title: string): Promise<void>` — creates `dir` if needed and runs `clasp create --type standalone --title <title>` in it. Throws `GasError` (`clasp-missing` / `clasp-failed`) like the other methods.

- [ ] **Step 1: Write the failing test**

`test/gas/clasp-create.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClasp, resetClaspLookup, GasError } from "../../src/gas/clasp";
import type { Exec } from "../../src/gas/types";

describe("createClasp().createProject", () => {
  let base: string;
  beforeEach(async () => {
    resetClaspLookup();
    base = await mkdtemp(join(tmpdir(), "coding-dashboard-create-"));
  });
  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it("makes the folder and runs `clasp create --type standalone` in it", async () => {
    const target = join(base, "apps", "demo");
    const exec = vi.fn().mockResolvedValue({ stdout: "Created new standalone script", stderr: "" });
    await createClasp(() => "/n/bin/clasp", exec as unknown as Exec).createProject(target, "demo");
    expect((await stat(target)).isDirectory()).toBe(true);
    const [cmd, args, opts] = exec.mock.calls[0];
    expect(cmd).toBe("/n/bin/clasp");
    expect(args).toEqual(["create", "--type", "standalone", "--title", "demo"]);
    expect(opts.cwd).toBe(target);
    expect(opts.env.PATH.startsWith("/n/bin:")).toBe(true);
  });

  it("reports clasp's first error line, such as not being logged in", async () => {
    const exec = vi.fn().mockRejectedValue(Object.assign(new Error("boom"), { stderr: "Could not read API credentials.\nRun clasp login" }));
    const api = createClasp(() => "/n/bin/clasp", exec as unknown as Exec);
    await expect(api.createProject(join(base, "x"), "x")).rejects.toMatchObject({
      code: "clasp-failed",
      message: "Could not read API credentials.",
    });
  });

  it("throws clasp-missing when clasp cannot be found", async () => {
    const exec = vi.fn().mockRejectedValue(new Error("nope"));
    const api = createClasp(() => "", exec as unknown as Exec);
    await expect(api.createProject(join(base, "x"), "x")).rejects.toBeInstanceOf(GasError);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run test/gas/clasp-create.test.ts`
Expected: FAIL, `api.createProject is not a function`.

- [ ] **Step 3: Write the implementation**

In `src/gas/types.ts`, add the method to `ClaspApi`:

```ts
export interface ClaspApi {
  listDeployments(p: GasProject): Promise<GasDeployment[]>;
  pullVersion(p: GasProject, ver: string): Promise<{ dir: string; cleanup: () => Promise<void> }>;
  /** Makes `dir` if needed and creates a standalone Apps Script project in it (writes .clasp.json and appsscript.json). */
  createProject(dir: string, title: string): Promise<void>;
}
```

In `src/gas/clasp.ts`, change the fs import to include `mkdir`:

```ts
import { mkdtemp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
```

and add this method to the object returned by `createClasp`, after `pullVersion`:

```ts
    async createProject(dir: string, title: string) {
      await mkdir(dir, { recursive: true });
      await run(["create", "--type", "standalone", "--title", title], dir);
    },
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run test/gas && npx tsc --noEmit`
Expected: all `test/gas` tests PASS (existing fakes in `gas-live.test.ts` are untyped by tsc, which only covers `src`); tsc prints nothing.

- [ ] **Step 5: Commit**

```bash
git add src/gas/types.ts src/gas/clasp.ts test/gas/clasp-create.test.ts
git commit -m "feat: clasp createProject for standalone Apps Script projects" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 4: The create and clone pipeline

**Files:**
- Create: `src/projects/create-pipeline.ts`
- Test: `test/projects/create-pipeline.test.ts`

**Interfaces:**
- Consumes: `GhApi` (Task 2), `ClaspApi["createProject"]` (Task 3), `Exec` (`src/gas/types.ts`), `gitignoreFile` / `readmeFile` / `claudeMdFile` (Task 1).
- Produces:
  - `interface CreateRequest { kind: "create"; name: string; description: string; owner: string; visibility: "private" | "public"; gas: boolean }`
  - `interface CloneRequest { kind: "clone"; name: string; owner: string }`
  - `type ProjectRequest = CreateRequest | CloneRequest`
  - `interface PipelineFs { exists(path: string): Promise<boolean>; mkdir(path: string): Promise<void>; writeIfMissing(path: string, content: string): Promise<void> }`; `const nodeFs: PipelineFs`
  - `interface PipelineDeps { vaultRoot: string; gh: GhApi; clasp: Pick<ClaspApi, "createProject">; exec: Exec; fs: PipelineFs; rescan: () => void; launchClaude: (dir: string) => Promise<void> }`
  - `interface Step { id: string; label: string; run: () => Promise<void> }`
  - `type StepState = "pending" | "running" | "done" | "failed"`; `interface StepView { id: string; label: string; state: StepState; error?: string }`
  - `projectDir(vaultRoot: string, name: string): string`
  - `checkAvailable(req: ProjectRequest, deps: PipelineDeps): Promise<string | null>`
  - `buildSteps(req: ProjectRequest, deps: PipelineDeps): Step[]`
  - `runSteps(steps: Step[], from: number, onUpdate: (views: StepView[]) => void): Promise<number | null>` — runs `steps[from..]`, returns the index of the step that failed or `null` when all passed.

- [ ] **Step 1: Write the failing tests**

`test/projects/create-pipeline.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import {
  buildSteps, checkAvailable, runSteps,
  type CloneRequest, type CreateRequest, type PipelineDeps, type StepView,
} from "../../src/projects/create-pipeline";
import type { GhApi, NewRepo } from "../../src/projects/gh";

function harness(over: { gitStatus?: string; hasOrigin?: boolean; existing?: string[]; repoExists?: boolean } = {}) {
  const log: string[] = [];
  const files = new Set<string>(over.existing ?? []);
  const h = { log, failCreate: false };
  const exec = vi.fn(async (cmd: string, args: string[]) => {
    log.push([cmd, ...args].join(" "));
    if (cmd === "git" && args[0] === "status") return { stdout: over.gitStatus ?? " M file\n", stderr: "" };
    if (cmd === "git" && args[0] === "remote" && !over.hasOrigin) throw new Error("error: No such remote 'origin'");
    return { stdout: "", stderr: "" };
  });
  const gh: GhApi = {
    whoami: vi.fn(async () => "me"),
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
  kind: "create", name: "proj", description: "A thing", owner: "acme", visibility: "private", gas: false, ...over,
});
const clone: CloneRequest = { kind: "clone", name: "proj", owner: "acme" };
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
      "mkdir /v/proj",
      "git init -b main",
      "write /v/proj/.gitignore",
      "write /v/proj/README.md",
      "write /v/proj/CLAUDE.md",
      "git add -A",
      "git status --porcelain",
      "git commit -m chore: initial commit",
      "git remote get-url origin",
      "gh create acme/proj private",
      "rescan",
      "claude /v/proj",
    ]);
    expect(gh.createRepo).toHaveBeenCalledWith({
      owner: "acme", name: "proj", description: "A thing", visibility: "private", dir: "/v/proj",
    });
  });

  it("adds the Apps Script project under apps/<name>/ and pushes it", async () => {
    const { h, deps } = harness();
    await runSteps(buildSteps(create({ gas: true }), deps), 0, noop);
    expect(h.log.slice(h.log.indexOf("gh create acme/proj private") + 1)).toEqual([
      "clasp create /v/proj/apps/proj proj",
      "git add -A",
      "git status --porcelain",
      "git commit -m chore: add Apps Script project",
      "git push -u origin main",
      "rescan",
      "claude /v/proj",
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
    expect(h.log.at(-1)).toBe("claude /v/proj");
  });

  it("when the repo was already created but not pushed, retry pushes instead of creating again", async () => {
    const { h, deps } = harness({ hasOrigin: true });
    await runSteps(buildSteps(create(), deps), 0, noop);
    expect(h.log).toContain("git push -u origin main");
    expect(h.log.some((l) => l.startsWith("gh create"))).toBe(false);
  });

  it("does not commit when there is nothing new to commit", async () => {
    const { h, deps } = harness({ gitStatus: "" });
    await runSteps(buildSteps(create(), deps), 0, noop);
    expect(h.log.some((l) => l.startsWith("git commit"))).toBe(false);
  });

  it("does not run git init again in a folder that is already a repo", async () => {
    const { h, deps } = harness({ existing: ["/v/proj/.git"] });
    const steps = buildSteps(create(), deps);
    await runSteps(steps.slice(1, 2), 0, noop); // only the local step
    expect(h.log).not.toContain("git init -b main");
  });
});

describe("checkAvailable and the preflight step", () => {
  it("says a folder is taken even when it is not a git repo (a hidden repo still exists on disk)", async () => {
    const { deps } = harness({ existing: ["/v/proj"] });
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
    const { h, deps } = harness({ existing: ["/v/proj"] });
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
    expect(h.log).toEqual(["gh clone acme/proj /v/proj", "rescan", "claude /v/proj"]);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run test/projects/create-pipeline.test.ts`
Expected: FAIL, cannot resolve `../../src/projects/create-pipeline`.

- [ ] **Step 3: Write the implementation**

`src/projects/create-pipeline.ts`:

```ts
import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ClaspApi, Exec } from "../gas/types";
import type { GhApi } from "./gh";
import { claudeMdFile, gitignoreFile, readmeFile } from "./baseline-files";

const GIT_TIMEOUT_MS = 30_000;

export interface CreateRequest {
  kind: "create";
  name: string;
  description: string;
  owner: string;
  visibility: "private" | "public";
  gas: boolean;
}
export interface CloneRequest {
  kind: "clone";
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

export function projectDir(vaultRoot: string, name: string): string {
  return join(vaultRoot, name);
}

/** A reason the project can't be made (folder or repo already there), or null. */
export async function checkAvailable(req: ProjectRequest, deps: PipelineDeps): Promise<string | null> {
  if (await deps.fs.exists(projectDir(deps.vaultRoot, req.name))) return `A folder named ${req.name} already exists.`;
  if (req.kind === "create" && (await deps.gh.repoExists(req.owner, req.name))) {
    return `${req.owner}/${req.name} already exists on GitHub.`;
  }
  return null;
}

function gitIn(deps: PipelineDeps, dir: string) {
  return (args: string[]) => deps.exec("git", args, { cwd: dir, timeout: GIT_TIMEOUT_MS });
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
  const dir = projectDir(deps.vaultRoot, req.name);

  const preflight: Step = {
    id: "preflight",
    label: preflightLabel,
    async run() {
      await deps.gh.whoami();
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
    {
      id: "github",
      label: "Create the GitHub repo",
      async run() {
        // A retry after the repo was made but the push failed has an origin already: push, don't create again.
        if (await hasOrigin(deps, dir)) {
          await gitIn(deps, dir)(["push", "-u", "origin", "main"]);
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
    },
  ];
  if (req.gas) {
    steps.push({
      id: "gas",
      label: "Create the Apps Script project",
      async run() {
        const appDir = join(dir, "apps", req.name);
        if (!(await deps.fs.exists(join(appDir, ".clasp.json")))) await deps.clasp.createProject(appDir, req.name);
        await commitAll(deps, dir, "chore: add Apps Script project");
        await gitIn(deps, dir)(["push", "-u", "origin", "main"]);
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
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run test/projects/create-pipeline.test.ts && npx tsc --noEmit`
Expected: PASS; tsc prints nothing.

- [ ] **Step 5: Commit**

```bash
git add src/projects/create-pipeline.ts test/projects/create-pipeline.test.ts
git commit -m "feat: create and clone pipeline with stop-and-retry steps" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 5: The form (DOM) and its styles

**Files:**
- Create: `src/projects/new-project-form.ts`
- Modify: `styles.css` (append at the end), `test/views/styles-contract.test.ts` (add a test before the final `});`)
- Test: `test/projects/new-project-form.test.ts`

**Interfaces:**
- Consumes: `GhRepo` (Task 2); `validateProjectName` (Task 1); `ProjectRequest`, `Step`, `StepView`, `runSteps` (Task 4).
- Produces:
  - `interface FormDeps { loadOwners(): Promise<string[]>; listRepos(owner: string): Promise<GhRepo[]>; checkAvailable(req: ProjectRequest): Promise<string | null>; buildSteps(req: ProjectRequest): Step[]; describePath(name: string): string; onDone(): void }`
  - `interface MountedForm { isBusy(): boolean }`
  - `mountNewProjectForm(root: HTMLElement, deps: FormDeps): MountedForm` — adds the class `cd-np` to `root` (never replaces its classes, because `root` is the modal's `contentEl`).
- DOM contract (used by the tests and CSS): tabs `button.cd-np-tab[data-tab]`; `select.cd-np-owner`; create fields `input.cd-np-name`, `.cd-np-name-error`, `input.cd-np-desc`, `select.cd-np-visibility`, `input.cd-np-gas`; clone `input.cd-np-search`, `ul.cd-np-repos > li.cd-np-repo[data-name]` and `li.cd-np-empty`; `.cd-np-error` (role alert); buttons `.cd-np-next`, `.cd-np-back`, `.cd-np-confirm`, `.cd-np-retry`, `.cd-np-close`; `.cd-np-status`; `ul.cd-np-summary`; `ol.cd-np-steps > li.cd-np-step[data-state]`.

- [ ] **Step 1: Write the failing tests**

`test/projects/new-project-form.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import { mountNewProjectForm, type FormDeps } from "../../src/projects/new-project-form";
import type { Step } from "../../src/projects/create-pipeline";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const q = <T extends Element>(root: Element, selector: string): T => root.querySelector(selector) as T;
const qa = (root: Element, selector: string): Element[] => [...root.querySelectorAll(selector)];
const type = (input: HTMLInputElement, value: string): void => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
const click = (root: Element, selector: string): void => q<HTMLElement>(root, selector).click();

function setup(over: Partial<FormDeps> = {}, steps?: Step[]) {
  const ran: string[] = [];
  const defaultSteps: Step[] = [
    { id: "a", label: "First", run: async () => void ran.push("a") },
    { id: "b", label: "Second", run: async () => void ran.push("b") },
  ];
  const deps: FormDeps = {
    loadOwners: vi.fn(async () => ["me", "acme"]),
    listRepos: vi.fn(async (owner: string) =>
      owner === "acme"
        ? [
            { name: "site", description: "The site", isPrivate: true },
            { name: "api", description: "", isPrivate: false },
          ]
        : []
    ),
    checkAvailable: vi.fn(async () => null),
    buildSteps: vi.fn(() => steps ?? defaultSteps),
    describePath: (name) => `~/dev/Coding/${name}`,
    onDone: vi.fn(),
    ...over,
  };
  const root = document.createElement("div");
  document.body.appendChild(root);
  const form = mountNewProjectForm(root, deps);
  return { root, deps, ran, form };
}

async function fillCreate(root: HTMLElement, name = "proj", description = "A thing") {
  type(q(root, ".cd-np-name"), name);
  type(q(root, ".cd-np-desc"), description);
}

describe("opening", () => {
  it("shows a status while it checks GitHub, then offers the user first and then their orgs, private by default", async () => {
    const { root } = setup();
    expect(q(root, ".cd-np-status").textContent).toContain("Checking GitHub");
    await flush();
    expect(qa(root, ".cd-np-owner option").map((o) => o.textContent)).toEqual(["me", "acme"]);
    expect(q<HTMLSelectElement>(root, ".cd-np-visibility").value).toBe("private");
  });

  it("when gh is missing or logged out, says so with the command to run and offers no way to create", async () => {
    const loadOwners = vi
      .fn()
      .mockRejectedValueOnce(new Error("gh is not logged in. Run `gh auth login` in a terminal."))
      .mockResolvedValue(["me"]);
    const { root } = setup({ loadOwners });
    await flush();
    expect(q(root, ".cd-np-status").textContent).toContain("gh auth login");
    expect(root.querySelector(".cd-np-next")).toBeNull();
    click(root, ".cd-np-retry");
    await flush();
    expect(root.querySelector(".cd-np-next")).not.toBeNull();
    expect(loadOwners).toHaveBeenCalledTimes(2);
  });
});

describe("create tab", () => {
  it("keeps Review disabled until the name is valid and a description is given, and says why a name is not", async () => {
    const { root } = setup();
    await flush();
    const next = q<HTMLButtonElement>(root, ".cd-np-next");
    expect(next.disabled).toBe(true);
    type(q(root, ".cd-np-name"), "my project");
    expect(q(root, ".cd-np-name-error").textContent).toBe("Use only letters, numbers, dots, dashes and underscores.");
    expect(next.disabled).toBe(true);
    type(q(root, ".cd-np-name"), "proj");
    expect(q(root, ".cd-np-name-error").textContent).toBe("");
    expect(next.disabled).toBe(true); // no description yet
    type(q(root, ".cd-np-desc"), "A thing");
    expect(next.disabled).toBe(false);
  });

  it("a taken name shows the reason on the form and goes no further", async () => {
    const { root, deps } = setup({ checkAvailable: vi.fn(async () => "A folder named proj already exists.") });
    await flush();
    await fillCreate(root);
    click(root, ".cd-np-next");
    await flush();
    expect(q(root, ".cd-np-error").textContent).toBe("A folder named proj already exists.");
    expect(q<HTMLInputElement>(root, ".cd-np-name").value).toBe("proj");
    expect(root.querySelector(".cd-np-confirm")).toBeNull();
    expect(deps.buildSteps).not.toHaveBeenCalled();
  });

  it("shows a plain summary to confirm, and nothing runs before Confirm", async () => {
    const { root, deps, ran } = setup();
    await flush();
    await fillCreate(root);
    q<HTMLInputElement>(root, ".cd-np-gas").click();
    click(root, ".cd-np-next");
    await flush();
    const lines = qa(root, ".cd-np-summary li").map((li) => li.textContent);
    expect(lines).toContain("Create a private GitHub repo me/proj");
    expect(lines).toContain("Description: A thing");
    expect(lines).toContain("Folder: ~/dev/Coding/proj, with .gitignore, README.md and CLAUDE.md");
    expect(lines).toContain("Apps Script project in apps/proj/");
    expect(deps.buildSteps).not.toHaveBeenCalled();
    expect(ran).toEqual([]);
    click(root, ".cd-np-back");
    expect(q<HTMLInputElement>(root, ".cd-np-name").value).toBe("proj"); // Back keeps what was typed
  });

  it("sends the trimmed description to the pipeline as typed, quotes and all", async () => {
    const { root, deps } = setup();
    await flush();
    type(q(root, ".cd-np-name"), "proj");
    type(q(root, ".cd-np-desc"), '  He said "hi" && ls  ');
    q<HTMLSelectElement>(root, ".cd-np-owner").value = "acme";
    q<HTMLSelectElement>(root, ".cd-np-owner").dispatchEvent(new Event("change"));
    q<HTMLSelectElement>(root, ".cd-np-visibility").value = "public";
    q<HTMLSelectElement>(root, ".cd-np-visibility").dispatchEvent(new Event("change"));
    click(root, ".cd-np-next");
    await flush();
    click(root, ".cd-np-confirm");
    await flush();
    expect(deps.buildSteps).toHaveBeenCalledWith({
      kind: "create", name: "proj", description: 'He said "hi" && ls', owner: "acme", visibility: "public", gas: false,
    });
  });
});

describe("running", () => {
  it("runs the steps once even when Confirm is clicked twice, then offers Done", async () => {
    const { root, deps, ran } = setup();
    await flush();
    await fillCreate(root);
    click(root, ".cd-np-next");
    await flush();
    const confirm = q<HTMLElement>(root, ".cd-np-confirm");
    confirm.click();
    confirm.click();
    await flush();
    expect(deps.buildSteps).toHaveBeenCalledTimes(1);
    expect(ran).toEqual(["a", "b"]);
    expect(qa(root, ".cd-np-step").map((li) => li.getAttribute("data-state"))).toEqual(["done", "done"]);
    expect(q(root, ".cd-np-close").textContent).toBe("Done");
    click(root, ".cd-np-close");
    expect(deps.onDone).toHaveBeenCalledTimes(1);
  });

  it("is busy while a step runs, so the dialog can refuse to close", async () => {
    let release!: () => void;
    const slow: Step[] = [{ id: "a", label: "Slow", run: () => new Promise<void>((resolve) => (release = resolve)) }];
    const { root, form } = setup({}, slow);
    await flush();
    await fillCreate(root);
    expect(form.isBusy()).toBe(false);
    click(root, ".cd-np-next");
    await flush();
    click(root, ".cd-np-confirm");
    expect(form.isBusy()).toBe(true);
    expect(root.querySelector(".cd-np-close")).toBeNull(); // no way out while running
    release();
    await flush();
    expect(form.isBusy()).toBe(false);
  });

  it("shows a failed step with its error and retries from it without redoing the earlier step", async () => {
    let fail = true;
    const ran: string[] = [];
    const steps: Step[] = [
      { id: "a", label: "First", run: async () => void ran.push("a") },
      {
        id: "b",
        label: "Second",
        run: async () => {
          if (fail) throw new Error("push rejected");
          ran.push("b");
        },
      },
    ];
    const { root } = setup({}, steps);
    await flush();
    await fillCreate(root);
    click(root, ".cd-np-next");
    await flush();
    click(root, ".cd-np-confirm");
    await flush();
    expect(qa(root, ".cd-np-step").map((li) => li.getAttribute("data-state"))).toEqual(["done", "failed"]);
    expect(q(root, ".cd-np-step-error").textContent).toBe("push rejected");
    fail = false;
    click(root, ".cd-np-retry");
    await flush();
    expect(ran).toEqual(["a", "b"]);
    expect(q(root, ".cd-np-close").textContent).toBe("Done");
  });
});

describe("clone tab", () => {
  it("lists the owner's repos, filters them, and clones the one picked", async () => {
    const { root, deps } = setup();
    await flush();
    click(root, '[data-tab="clone"]');
    await flush();
    expect(q(root, ".cd-np-empty").textContent).toBe("No repos found."); // "me" has none
    const owner = q<HTMLSelectElement>(root, ".cd-np-owner");
    owner.value = "acme";
    owner.dispatchEvent(new Event("change"));
    await flush();
    expect(deps.listRepos).toHaveBeenCalledWith("acme");
    expect(qa(root, ".cd-np-repo").map((li) => li.getAttribute("data-name"))).toEqual(["site", "api"]);
    type(q(root, ".cd-np-search"), "si");
    expect(qa(root, ".cd-np-repo").map((li) => li.getAttribute("data-name"))).toEqual(["site"]);
    expect(q<HTMLButtonElement>(root, ".cd-np-next").disabled).toBe(true);
    q<HTMLElement>(root, ".cd-np-repo").click();
    expect(q<HTMLButtonElement>(root, ".cd-np-next").disabled).toBe(false);
    click(root, ".cd-np-next");
    await flush();
    click(root, ".cd-np-confirm");
    await flush();
    expect(deps.buildSteps).toHaveBeenCalledWith({ kind: "clone", name: "site", owner: "acme" });
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run test/projects/new-project-form.test.ts`
Expected: FAIL, cannot resolve `../../src/projects/new-project-form`.

- [ ] **Step 3: Write the implementation**

`src/projects/new-project-form.ts`:

```ts
import type { GhRepo } from "./gh";
import { validateProjectName } from "./names";
import { runSteps, type ProjectRequest, type Step, type StepView } from "./create-pipeline";

export interface FormDeps {
  /** Checks gh works and returns who can own a repo: the user first, then their orgs. Rejects with a message to show. */
  loadOwners(): Promise<string[]>;
  listRepos(owner: string): Promise<GhRepo[]>;
  /** A reason the name can't be used (folder or repo already there), or null. */
  checkAvailable(req: ProjectRequest): Promise<string | null>;
  buildSteps(req: ProjectRequest): Step[];
  /** The folder as shown to the user, e.g. "~/dev/Coding/name". */
  describePath(name: string): string;
  /** The user is finished (Done or Close): close the dialog. */
  onDone(): void;
}

export interface MountedForm {
  /** True while a name check or a pipeline run is in flight; the dialog must not close then. */
  isBusy(): boolean;
}

type Screen = "loading" | "unavailable" | "form" | "checking" | "confirm" | "progress";
type Tab = "create" | "clone";

const STEP_MARK = { pending: "○", running: "◔", done: "✓", failed: "✗" } as const;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(cls: string, text: string): HTMLButtonElement {
  const b = el("button", cls, text);
  b.type = "button";
  return b;
}

function field(labelText: string, control: HTMLElement): HTMLElement {
  const row = el("label", "cd-np-field");
  row.append(el("span", "cd-np-label", labelText), control);
  return row;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Draws the New project form into `root` (the modal's content element) and drives it. */
export function mountNewProjectForm(root: HTMLElement, deps: FormDeps): MountedForm {
  root.classList.add("cd-np");

  let screen: Screen = "loading";
  let tab: Tab = "create";
  let owners: string[] = [];
  let owner = "";
  let name = "";
  let description = "";
  let visibility: "private" | "public" = "private";
  let gas = false;
  let search = "";
  let repos: GhRepo[] | null = null;
  let pickedRepo = "";
  let problem: string | null = null;
  let unavailable = "";
  let request: ProjectRequest | null = null;
  let steps: Step[] = [];
  let views: StepView[] = [];
  let failedAt: number | null = null;
  let busy = false; // guards every handler against double clicks, and tells the dialog not to close
  let repoLoad = 0; // counts repo-list requests so a slow answer for a previous owner is ignored

  function canReview(): boolean {
    if (owner === "") return false;
    if (tab === "create") return validateProjectName(name).ok && description.trim() !== "";
    return pickedRepo !== "";
  }

  function buildRequest(): ProjectRequest {
    return tab === "create"
      ? { kind: "create", name, description: description.trim(), owner, visibility, gas }
      : { kind: "clone", name: pickedRepo, owner };
  }

  async function load(): Promise<void> {
    screen = "loading";
    render();
    try {
      owners = await deps.loadOwners();
      owner = owner && owners.includes(owner) ? owner : (owners[0] ?? "");
      screen = "form";
    } catch (err) {
      unavailable = messageOf(err);
      screen = "unavailable";
    }
    render();
  }

  async function loadRepos(): Promise<void> {
    const mine = ++repoLoad;
    repos = null;
    pickedRepo = "";
    render();
    try {
      const list = await deps.listRepos(owner);
      if (mine !== repoLoad) return;
      repos = list;
    } catch (err) {
      if (mine !== repoLoad) return;
      repos = [];
      problem = messageOf(err);
    }
    render();
  }

  async function review(): Promise<void> {
    if (busy || !canReview()) return;
    busy = true;
    screen = "checking";
    problem = null;
    render();
    const req = buildRequest();
    try {
      problem = await deps.checkAvailable(req);
    } catch (err) {
      problem = messageOf(err);
    }
    busy = false;
    if (problem === null) {
      request = req;
      screen = "confirm";
    } else {
      screen = "form";
    }
    render();
  }

  async function run(from: number): Promise<void> {
    failedAt = await runSteps(steps, from, (v) => {
      views = v;
      render();
    });
    busy = false;
    render();
  }

  async function start(): Promise<void> {
    if (busy || !request) return;
    busy = true;
    steps = deps.buildSteps(request);
    failedAt = null;
    screen = "progress";
    await run(0);
  }

  async function retry(): Promise<void> {
    if (busy || failedAt === null) return;
    busy = true;
    const from = failedAt;
    failedAt = null;
    await run(from);
  }

  function fillRepos(list: HTMLElement, refresh: () => void): void {
    list.replaceChildren();
    if (repos === null) {
      list.appendChild(el("li", "cd-np-empty", "Loading repos…"));
      return;
    }
    const needle = search.trim().toLowerCase();
    const shown = repos.filter((r) => needle === "" || r.name.toLowerCase().includes(needle) || r.description.toLowerCase().includes(needle));
    if (shown.length === 0) {
      list.appendChild(el("li", "cd-np-empty", "No repos found."));
      return;
    }
    for (const r of shown) {
      const li = el("li", "cd-np-repo");
      li.dataset.name = r.name;
      li.tabIndex = 0;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(r.name === pickedRepo));
      li.append(el("b", "cd-np-repo-name", r.name), el("span", "cd-np-repo-desc", r.description));
      if (r.isPrivate) li.append(el("i", "cd-np-repo-badge", "private"));
      const pick = (): void => {
        pickedRepo = r.name;
        fillRepos(list, refresh);
        refresh();
      };
      li.addEventListener("click", pick);
      li.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          pick();
        }
      });
      list.appendChild(li);
    }
  }

  function renderForm(): void {
    const tabs = el("div", "cd-np-tabs");
    for (const [id, label] of [["create", "Create"], ["clone", "Clone"]] as const) {
      const b = button("cd-np-tab", label);
      b.dataset.tab = id;
      b.setAttribute("aria-pressed", String(tab === id));
      b.addEventListener("click", () => {
        if (tab === id || busy) return;
        tab = id;
        problem = null;
        if (id === "clone") void loadRepos();
        else render();
      });
      tabs.appendChild(b);
    }
    root.appendChild(tabs);

    const next = button("cd-np-next mod-cta", "Review");
    const nameError = el("div", "cd-np-name-error");
    const refresh = (): void => {
      if (tab === "create") {
        const check = validateProjectName(name);
        nameError.textContent = name === "" || check.ok ? "" : check.reason;
      }
      next.disabled = busy || !canReview();
    };

    const ownerSelect = el("select", "cd-np-owner");
    for (const o of owners) {
      const opt = el("option", "", o);
      opt.value = o;
      ownerSelect.appendChild(opt);
    }
    ownerSelect.value = owner;
    ownerSelect.addEventListener("change", () => {
      owner = ownerSelect.value;
      problem = null;
      if (tab === "clone") void loadRepos();
      else refresh();
    });
    root.appendChild(field("Owner", ownerSelect));

    if (tab === "create") {
      const nameInput = el("input", "cd-np-name");
      nameInput.type = "text";
      nameInput.placeholder = "my-project";
      nameInput.value = name;
      nameInput.autocomplete = "off";
      nameInput.spellcheck = false;
      nameInput.addEventListener("input", () => {
        name = nameInput.value;
        refresh();
      });
      root.append(field("Name", nameInput), nameError);

      const descInput = el("input", "cd-np-desc");
      descInput.type = "text";
      descInput.placeholder = "One line about what it is";
      descInput.value = description;
      descInput.addEventListener("input", () => {
        description = descInput.value;
        refresh();
      });
      root.appendChild(field("Description", descInput));

      const visSelect = el("select", "cd-np-visibility");
      for (const [value, label] of [["private", "Private"], ["public", "Public"]] as const) {
        const opt = el("option", "", label);
        opt.value = value;
        visSelect.appendChild(opt);
      }
      visSelect.value = visibility;
      visSelect.addEventListener("change", () => {
        visibility = visSelect.value === "public" ? "public" : "private";
      });
      root.appendChild(field("Visibility", visSelect));

      const gasBox = el("input", "cd-np-gas");
      gasBox.type = "checkbox";
      gasBox.checked = gas;
      gasBox.addEventListener("change", () => {
        gas = gasBox.checked;
      });
      const gasRow = el("label", "cd-np-check");
      gasRow.append(gasBox, el("span", "", "Also create an Apps Script project"));
      root.appendChild(gasRow);
    } else {
      const searchInput = el("input", "cd-np-search");
      searchInput.type = "search";
      searchInput.placeholder = "Search this owner's repos";
      searchInput.value = search;
      const list = el("ul", "cd-np-repos");
      list.setAttribute("role", "listbox");
      searchInput.addEventListener("input", () => {
        search = searchInput.value;
        fillRepos(list, refresh);
      });
      fillRepos(list, refresh);
      root.append(searchInput, list);
    }

    const error = el("div", "cd-np-error", problem ?? "");
    error.setAttribute("role", "alert");
    error.hidden = problem === null;
    root.appendChild(error);

    const row = el("div", "cd-confirm-buttons");
    next.addEventListener("click", () => void review());
    row.appendChild(next);
    root.appendChild(row);
    refresh();
  }

  function summaryLines(req: ProjectRequest): string[] {
    const where = deps.describePath(req.name);
    if (req.kind === "clone") return [`Clone ${req.owner}/${req.name} into ${where}`, "Open Claude Code in the folder"];
    return [
      `Create a ${req.visibility} GitHub repo ${req.owner}/${req.name}`,
      `Description: ${req.description}`,
      `Folder: ${where}, with .gitignore, README.md and CLAUDE.md`,
      ...(req.gas ? [`Apps Script project in apps/${req.name}/`] : []),
      "Open Claude Code in the folder",
    ];
  }

  function renderConfirm(): void {
    if (!request) return;
    root.appendChild(el("p", "cd-np-lead", "This will:"));
    const list = el("ul", "cd-np-summary");
    for (const line of summaryLines(request)) list.appendChild(el("li", "", line));
    root.appendChild(list);
    const row = el("div", "cd-confirm-buttons");
    const back = button("cd-np-back", "Back");
    const confirm = button("cd-np-confirm mod-cta", request.kind === "clone" ? "Clone" : "Create project");
    back.addEventListener("click", () => {
      if (busy) return;
      screen = "form";
      render();
    });
    confirm.addEventListener("click", () => void start());
    row.append(back, confirm);
    root.appendChild(row);
    confirm.focus();
  }

  function renderProgress(): void {
    const list = el("ol", "cd-np-steps");
    list.setAttribute("aria-live", "polite");
    for (const v of views) {
      const li = el("li", "cd-np-step");
      li.dataset.state = v.state;
      li.append(el("span", "cd-np-step-mark", STEP_MARK[v.state]), el("span", "cd-np-step-label", v.label));
      if (v.error) li.append(el("span", "cd-np-step-error", v.error));
      list.appendChild(li);
    }
    root.appendChild(list);
    if (busy) return; // nothing to click while a step runs
    const allDone = views.length > 0 && views.every((v) => v.state === "done");
    const row = el("div", "cd-confirm-buttons");
    if (failedAt !== null) {
      const again = button("cd-np-retry mod-cta", "Retry from this step");
      again.addEventListener("click", () => void retry());
      row.appendChild(again);
    }
    const close = button("cd-np-close", allDone ? "Done" : "Close");
    close.addEventListener("click", () => deps.onDone());
    row.appendChild(close);
    root.appendChild(row);
  }

  function render(): void {
    root.replaceChildren();
    switch (screen) {
      case "loading": {
        const status = el("div", "cd-np-status", "Checking GitHub…");
        status.setAttribute("role", "status");
        root.appendChild(status);
        break;
      }
      case "unavailable": {
        root.appendChild(el("div", "cd-np-status cd-np-error", unavailable));
        const row = el("div", "cd-confirm-buttons");
        const again = button("cd-np-retry", "Check again");
        again.addEventListener("click", () => void load());
        row.appendChild(again);
        root.appendChild(row);
        break;
      }
      case "checking": {
        const status = el("div", "cd-np-status", "Checking the name…");
        status.setAttribute("role", "status");
        root.appendChild(status);
        break;
      }
      case "form":
        renderForm();
        break;
      case "confirm":
        renderConfirm();
        break;
      case "progress":
        renderProgress();
        break;
    }
  }

  void load();
  return { isBusy: () => busy };
}
```

Append to `styles.css`:

```css

/* ---------- new project dialog ---------- */
.cd-np-tabs {
  display: flex;
  gap: 4px;
  margin-bottom: 12px;
}
.cd-np-tab[aria-pressed="true"] {
  background: var(--interactive-accent);
  color: var(--text-on-accent);
}
.cd-np-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 10px;
}
.cd-np-label {
  font-size: 12px;
  color: var(--text-muted);
}
.cd-np-field input,
.cd-np-field select,
.cd-np-search {
  width: 100%;
}
.cd-np-check {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
.cd-np-name-error,
.cd-np-error {
  color: var(--text-error);
  font-size: 12px;
  min-height: 1em;
  margin-bottom: 8px;
}
.cd-np-status {
  padding: 16px 0;
  color: var(--text-muted);
}
.cd-np-repos {
  list-style: none;
  margin: 8px 0;
  padding: 0;
  max-height: 240px;
  overflow-y: auto;
  border: 1px solid var(--background-modifier-border);
  border-radius: 4px;
}
.cd-np-repo,
.cd-np-empty {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 6px 10px;
}
.cd-np-repo {
  cursor: pointer;
}
.cd-np-repo:hover,
.cd-np-repo:focus-visible {
  background: var(--background-modifier-hover);
}
.cd-np-repo[aria-selected="true"] {
  background: var(--background-modifier-active-hover);
}
.cd-np-repo-desc,
.cd-np-empty {
  color: var(--text-muted);
  font-size: 12px;
}
.cd-np-repo-badge {
  margin-left: auto;
  font-size: 11px;
  color: var(--text-faint);
}
.cd-np-summary {
  margin: 0 0 8px;
}
.cd-np-steps {
  list-style: none;
  margin: 0 0 8px;
  padding: 0;
}
.cd-np-step {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 4px 0;
}
.cd-np-step[data-state="pending"] {
  color: var(--text-faint);
}
.cd-np-step[data-state="failed"] .cd-np-step-mark {
  color: var(--text-error);
}
.cd-np-step[data-state="done"] .cd-np-step-mark {
  color: var(--text-success);
}
.cd-np-step-error {
  flex-basis: 100%;
  padding-left: 24px;
  font-size: 12px;
  color: var(--text-error);
}
.cd-np-step[data-state="running"] .cd-np-step-mark {
  display: inline-block;
  animation: cd-np-spin 1s linear infinite;
}
@keyframes cd-np-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .cd-np-step[data-state="running"] .cd-np-step-mark {
    animation: none;
  }
}
```

In `test/views/styles-contract.test.ts`, add before the final `});`:

```ts

  it("styles every class the new project dialog emits", () => {
    for (const live of [
      "cd-np-tabs", "cd-np-tab", "cd-np-field", "cd-np-label", "cd-np-check", "cd-np-name-error", "cd-np-error", "cd-np-status",
      "cd-np-repos", "cd-np-repo", "cd-np-empty", "cd-np-repo-desc", "cd-np-repo-badge", "cd-np-summary", "cd-np-steps", "cd-np-step",
      "cd-np-step-mark", "cd-np-step-error",
    ]) {
      expect(css, live).toContain(`.${live}`);
    }
  });
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run test/projects test/views/styles-contract.test.ts && npx tsc --noEmit`
Expected: PASS; tsc prints nothing.

- [ ] **Step 5: Commit**

```bash
git add src/projects/new-project-form.ts styles.css test/projects/new-project-form.test.ts test/views/styles-contract.test.ts
git commit -m "feat: New project form with create, clone, confirm and progress screens" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Modal, dashboard button, settings, wiring and docs

**Files:**
- Create: `src/projects/new-project-modal.ts`
- Modify: `src/settings.ts`, `src/views/dashboard-render.ts` (add an export after `renderDashboard`'s helpers), `src/views/dashboard-view.ts`, `src/main.ts`, `styles.css` (append), `README.md`, `docs/superpowers/specs/2026-10-20-new-project-design.md`
- Test: `test/settings.test.ts`, `test/views/dashboard-render.test.ts`, `test/views/styles-contract.test.ts`

**Interfaces:**
- Consumes: `mountNewProjectForm`, `FormDeps`, `MountedForm` (Task 5); `createGh` (Task 2); `createClasp`, `defaultExec` (`src/gas/clasp.ts`); `buildSteps`, `checkAvailable`, `nodeFs`, `PipelineDeps` (Task 4); `startClaudeCode` (`src/actions/claude-launcher.ts`).
- Produces: `class NewProjectModal extends Modal` constructed with `(app: App, deps: Omit<FormDeps, "onDone">)`; `renderToolbar(container: HTMLElement, onNewProject: () => void): void`; setting `ghPath: string` (default `""`).

- [ ] **Step 1: Write the failing tests**

In `test/settings.test.ts`, add inside the `describe`:

```ts
  it("has an empty gh path (auto-detect)", () => {
    expect(DEFAULT_SETTINGS.ghPath).toBe("");
  });
```

In `test/views/dashboard-render.test.ts`, change the import to `import { renderDashboard, renderToolbar } from "../../src/views/dashboard-render";` and append:

```ts
describe("renderToolbar", () => {
  it("draws a New project button that calls back, with an accessible name", () => {
    const container = document.createElement("div");
    const onNew = vi.fn();
    renderToolbar(container, onNew);
    const button = container.querySelector(".cd-dash-bar .cd-new-project") as HTMLButtonElement;
    expect(button.textContent).toBe("New project");
    expect(button.getAttribute("aria-label")).toBe("Create or clone a project");
    button.click();
    expect(onNew).toHaveBeenCalledTimes(1);
  });
});
```

In `test/views/styles-contract.test.ts`, add before the final `});`:

```ts
  it("styles the dashboard toolbar", () => {
    for (const live of ["cd-dash-bar", "cd-new-project"]) {
      expect(css, live).toContain(`.${live}`);
    }
  });
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run test/settings.test.ts test/views/dashboard-render.test.ts test/views/styles-contract.test.ts`
Expected: FAIL (`ghPath` undefined, `renderToolbar` is not exported, `.cd-dash-bar` missing from css).

- [ ] **Step 3: Write the implementation**

`src/settings.ts`: add to the interface and defaults:

```ts
  /** Path to the gh binary; blank means look it up in a login shell. */
  ghPath: string;
```
```ts
  ghPath: "",
```
(place each next to `claspPath` / `claspPath: ""`).

`src/views/dashboard-render.ts`: add after the `button` helper function:

```ts
/** The row above the groups. Drawn once by the view (not by renderDashboard, which clears its container on every refresh). */
export function renderToolbar(container: HTMLElement, onNewProject: () => void): void {
  const bar = document.createElement("div");
  bar.className = "cd-dash-bar";
  const create = button("cd-new-project", "New project", "Create or clone a project");
  create.addEventListener("click", onNewProject);
  bar.appendChild(create);
  container.appendChild(bar);
}
```

`styles.css` (append):

```css

.cd-dash-bar {
  display: flex;
  justify-content: flex-end;
  margin-bottom: 8px;
}
.cd-new-project {
  font-weight: 600;
}
```

`src/views/dashboard-view.ts`:
- Change the import to `import { renderDashboard, renderToolbar } from "./dashboard-render";`
- Add a last constructor parameter after `onRepoMenu`: `private onNewProject?: () => void`
- In `onOpen`, right after `this.setLoading = createLoadingBar(this.contentEl).setLoading;` add:

```ts
    if (this.onNewProject) renderToolbar(this.contentEl, this.onNewProject);
```

`src/projects/new-project-modal.ts`:

```ts
import { App, Modal } from "obsidian";
import { mountNewProjectForm, type FormDeps, type MountedForm } from "./new-project-form";

export class NewProjectModal extends Modal {
  private form: MountedForm | null = null;

  constructor(app: App, private deps: Omit<FormDeps, "onDone">) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText("New project");
    this.form = mountNewProjectForm(this.contentEl, {
      ...this.deps,
      onDone: () => {
        this.form = null;
        this.close();
      },
    });
  }

  /** Esc and click-outside call this. Ignore them while a step runs, so progress is never lost. */
  close(): void {
    if (this.form?.isBusy()) return;
    super.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
```

`src/main.ts`:
- Add imports:

```ts
import { join } from "node:path";
import { homedir } from "node:os";
import { startClaudeCode } from "./actions/claude-launcher";
import { createClasp, defaultExec } from "./gas/clasp";
import { createGh } from "./projects/gh";
import { buildSteps, checkAvailable, nodeFs, type PipelineDeps } from "./projects/create-pipeline";
import { NewProjectModal } from "./projects/new-project-modal";
```
- Add a field next to `settings`: `private vaultRoot = "";`
- In `onload`, after `const vaultRoot = adapter instanceof FileSystemAdapter ? adapter.getBasePath() : "";` add `this.vaultRoot = vaultRoot;`
- Add a last argument to the `new DashboardView(...)` call, after `(repo, event) => this.showRepoMenu(repo, event)`: `, () => this.openNewProject()` (so the call ends `...showRepoMenu(repo, event),\n          () => this.openNewProject()\n        )`).
- Add a command after the `open-coding-dashboard` command:

```ts
    this.addCommand({
      id: "new-project",
      name: "New project",
      callback: () => this.openNewProject(),
    });
```
- Add the method before `private async openRepoDetail`:

```ts
  private openNewProject(): void {
    if (!this.vaultRoot) {
      new Notice("The vault has no folder on disk to put a project in.");
      return;
    }
    const gh = createGh(() => this.settings.ghPath);
    const deps: PipelineDeps = {
      vaultRoot: this.vaultRoot,
      gh,
      clasp: createClasp(() => this.settings.claspPath),
      exec: defaultExec,
      fs: nodeFs,
      rescan: () => this.refreshDashboards(),
      launchClaude: (dir) => startClaudeCode(dir, (cmd, args) => defaultExec(cmd, args, {})),
    };
    new NewProjectModal(this.app, {
      loadOwners: () => gh.listOwners(),
      listRepos: (owner) => gh.listRepos(owner),
      checkAvailable: (req) => checkAvailable(req, deps),
      buildSteps: (req) => buildSteps(req, deps),
      describePath: (name) => join(this.vaultRoot, name).replace(homedir(), "~"),
    }).open();
  }
```
- In `CodingDashboardSettingTab.display`, after the `clasp path` `Setting` block and before `this.displayGroups();`, add:

```ts
    new Setting(this.containerEl)
      .setName("gh path")
      .setDesc("Where the GitHub CLI lives, used by New project to create and clone repos. Leave blank to find it automatically.")
      .addText((text) =>
        text
          .setPlaceholder("/opt/homebrew/bin/gh")
          .setValue(this.plugin.settings.ghPath)
          .onChange(async (value) => {
            this.plugin.settings.ghPath = value.trim();
            await this.plugin.saveSettings();
          })
      );
```

`README.md`: in **Requirements** add the bullets:

```
- For **New project**: the GitHub CLI (`gh`), logged in (`gh auth login`); and, for the Apps Script option, `clasp`, logged in (`clasp login`) with the Apps Script API turned on.
```

and add a section before **Deleted branches**:

```
## New project

The **New project** button on the dashboard (or the command of the same name) makes or clones a project in the vault folder.

- **Create:** name, description, owner (you or one of your GitHub organizations), visibility (private by default) and an optional Apps Script project. After you confirm a summary it makes the folder with `.gitignore`, `README.md` and `CLAUDE.md`, a first commit, the GitHub repo (pushed), and, if ticked, `apps/<name>/` with a standalone Apps Script project. Then it opens Claude Code in the folder.
- **Clone:** pick one of an owner's repos and it is cloned into the vault, then Claude Code opens.
- If a step fails the earlier work stays and **Retry from this step** picks up where it stopped. Nothing is deleted.
```

`docs/superpowers/specs/2026-10-20-new-project-design.md`: in **Code layout**, replace the `new-project-modal.ts` bullet with:

```
- `new-project-form.ts` — the form as plain DOM (no Obsidian import, so happy-dom can test it).
- `new-project-modal.ts` — a thin Obsidian `Modal` around the form; ignores close requests while a step runs.
```

in **Create pipeline** step 1 replace "`gh auth status`;" with "`gh api user` (who is logged in);" (and the same in **Clone pipeline** step 1), and in **Changed** add `src/views/dashboard-render.ts` / `dashboard-view.ts` — a `New project` toolbar button (`renderToolbar`).

- [ ] **Step 4: Run to verify**

Run: `npx tsc --noEmit && npx vitest run && npm run build`
Expected: tsc prints nothing; all tests PASS; build prints no error and writes `main.js`.

- [ ] **Step 5: Commit**

```bash
git add src/projects/new-project-modal.ts src/settings.ts src/views src/main.ts styles.css README.md docs test
git commit -m "feat: New project button, command, modal and gh path setting" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Verify and finish

**Files:** none new.

- [ ] **Step 1: Full verification in the worktree**

Run: `npx tsc --noEmit && npx vitest run && npm run build`
Expected: tsc clean, every test file passes, build succeeds. Report the actual counts.

- [ ] **Step 2: Hand check in Obsidian (needs the owner)**

Creating a real GitHub repo is outward-facing, so ask the owner before this step and use a throwaway name such as `zz-new-project-test`. In a dev copy of the plugin (reload Obsidian after `npm run build` in the main checkout), check each of these and note the result:

1. The dashboard shows **New project**; the command palette has **New project**.
2. With `gh` logged in the form shows owners (you first, then orgs); a bad name shows its reason; a taken folder name shows "already exists".
3. Create (private, no Apps Script): the checklist ticks through; the folder, `.gitignore`, `README.md`, `CLAUDE.md` exist; the repo is private on GitHub with the description; Terminal opens running `claude`; the repo appears on the dashboard.
4. Create with an organization as owner, and with Apps Script ticked: the repo is under the org and `apps/<name>/.clasp.json` is committed and pushed.
5. Press Esc while a step runs: the dialog stays open.
6. Clone: pick a repo; it appears in the vault and on the dashboard.
7. Delete the throwaway repo on GitHub afterwards (the owner does this or approves it).

If the owner declines the live check, say plainly that the feature was built and unit-tested but not run in Obsidian.

- [ ] **Step 3: Merge and clean up (no push, no deploy)**

From the main checkout `/Users/josiahcrouch/dev/Coding/obsidian-coding-dashboard`:

```bash
git status -sb
git merge --no-ff feat/new-project -m "Merge feat/new-project: create or clone projects from the dashboard, with GitHub, Apps Script and Claude"
npm run build
git worktree remove .claude/worktrees/new-project
git branch -d feat/new-project
git log --oneline -5
```

Expected: a merge commit on `main`, `main.js` rebuilt, the worktree and branch gone. This repo has no git remote, so say that nothing is backed up off this machine and ask the owner whether to create a private GitHub repo for it.
