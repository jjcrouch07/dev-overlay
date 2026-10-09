# Live Apps Script Version Marker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mark, on the branch ledger, the commit whose files are identical to the code live in Google Apps Script, with a text bar that says so.

**Architecture:** A new `src/gas/` module finds `.clasp.json` projects, asks `clasp` for live deployments, pulls each version's files into a temp folder, hashes them as git blobs and finds the commit whose tree contains the same blobs. A pure function turns that into marker positions on the ledger scene; a small draw module paints a hatched "not live" zone and the markers; the detail view runs the check in the background like the GitHub status fetch.

**Tech Stack:** TypeScript, Obsidian plugin API, Node `child_process`/`crypto`/`fs`, vitest + happy-dom, real temp git repos in tests.

**Spec:** `docs/superpowers/specs/2026-10-09-gas-deploy-marker-design.md`

## Global Constraints

- Read-only: never run `clasp push`, `redeploy`, `deploy` or `login`; never write to the user's repo.
- Marker style is B (hatched "not live" zone from the newest live main marker to the right edge, plus a line, ring and teal `LIVE vN` pill).
- clasp results are cached per `scriptId + version`; `@HEAD` is never cached.
- Newest 12 numeric versions plus `@HEAD` per project; 500 candidate commits max; 2 versions in parallel; check at most every 5 minutes.
- The text bar under the graph exists only when the repo has a `.clasp.json` (root or `apps/*/`), and its height must not change on hover.
- Loading feedback is visible while the first check runs. No native `alert`/`confirm`/`prompt`.
- Tests: `npm test` and `npx tsc --noEmit` pass. Work in an isolated worktree; merge to `main` locally; rebuild `main.js` on `main`.
- Commit trailer on every commit: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` (pass as a second `-m`).

## Review Focus

- A `.clasp.json` that is not valid JSON or has no `scriptId` must be ignored, not crash the page (Task 1 test).
- A deployment description containing ` - ` or an empty description must still parse (Task 2 test).
- `Code.gs` in git versus `Code.js` from clasp must count as the same file (Task 3 test).
- A commit on a branch with the same script files as one on main must lose to the main commit (Task 4 test, `orderCandidates`).
- One version failing to pull must not hide the others, and clasp being missing must show a message and no markers (Task 4 and Task 6 tests).

---

### Task 1: Types and project discovery

**Files:**
- Create: `src/gas/types.ts`
- Create: `src/gas/gas-projects.ts`
- Test: `test/gas/gas-projects.test.ts`

**Interfaces:**
- Produces (`types.ts`):
  ```ts
  export interface GasProject { name: string; dir: string; scriptId: string; rootDir: string; gitPrefix: string }
  export interface GasDeployment { id: string; ver: string; description: string }
  export type FileHashes = Record<string, string>;
  export interface GasDeploymentResult { ver: string; label: string; matchHash: string | null; differing: string[]; error?: string }
  export interface GasProjectResult { name: string; error?: string; deployments: GasDeploymentResult[]; totalVersions: number }
  export interface GasLive { projects: GasProjectResult[] }
  export type GasCache = Record<string, Record<string, FileHashes>>;
  export interface GasView { checking: boolean; live?: GasLive; error?: string }
  export type Exec = (cmd: string, args: string[], opts: { cwd?: string; timeout?: number; env?: NodeJS.ProcessEnv; maxBuffer?: number }) => Promise<{ stdout: string; stderr: string }>;
  export interface ClaspApi {
    listDeployments(p: GasProject): Promise<GasDeployment[]>;
    pullVersion(p: GasProject, ver: string): Promise<{ dir: string; cleanup: () => Promise<void> }>;
  }
  ```
- Produces (`gas-projects.ts`): `findGasProjects(repoPath: string): Promise<GasProject[]>`. `name` is `""` for the root project and the folder name for `apps/<name>`. `gitPrefix` is the path of the pushed folder relative to the repo root, posix, `""` for the repo root.

- [ ] **Step 1: Write the failing test**

```ts
// test/gas/gas-projects.test.ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findGasProjects } from "../../src/gas/gas-projects";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "coding-dashboard-gasproj-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const clasp = (scriptId: string, rootDir = "") => JSON.stringify({ scriptId, rootDir });

describe("findGasProjects", () => {
  it("returns nothing for a repo without .clasp.json", async () => {
    expect(await findGasProjects(root)).toEqual([]);
  });

  it("finds a root project with an empty rootDir", async () => {
    await writeFile(join(root, ".clasp.json"), clasp("ROOT1"));
    expect(await findGasProjects(root)).toEqual([{ name: "", dir: root, scriptId: "ROOT1", rootDir: "", gitPrefix: "" }]);
  });

  it("treats rootDir '.' as the repo root", async () => {
    await writeFile(join(root, ".clasp.json"), clasp("ROOT1", "."));
    expect((await findGasProjects(root))[0].gitPrefix).toBe("");
  });

  it("finds apps/* projects and prefixes their rootDir", async () => {
    await mkdir(join(root, "apps", "builder"), { recursive: true });
    await mkdir(join(root, "apps", "runner"), { recursive: true });
    await writeFile(join(root, "apps", "builder", ".clasp.json"), clasp("B1", "server"));
    await writeFile(join(root, "apps", "runner", ".clasp.json"), clasp("R1"));
    const found = await findGasProjects(root);
    expect(found.map((p) => [p.name, p.scriptId, p.gitPrefix])).toEqual([
      ["builder", "B1", "apps/builder/server"],
      ["runner", "R1", "apps/runner"],
    ]);
  });

  it("ignores a .clasp.json that is not valid JSON or has no scriptId", async () => {
    await writeFile(join(root, ".clasp.json"), "{ not json");
    await mkdir(join(root, "apps", "x"), { recursive: true });
    await writeFile(join(root, "apps", "x", ".clasp.json"), JSON.stringify({ rootDir: "" }));
    expect(await findGasProjects(root)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/gas/gas-projects.test.ts`
Expected: FAIL (cannot resolve `../../src/gas/gas-projects`).

- [ ] **Step 3: Write minimal implementation**

`src/gas/types.ts`: exactly the interfaces listed above under Produces, exported.

```ts
// src/gas/gas-projects.ts
import { readFile, readdir } from "node:fs/promises";
import { join, posix, relative, sep } from "node:path";
import type { GasProject } from "./types";

async function readProject(repoPath: string, dir: string, name: string): Promise<GasProject | null> {
  try {
    const raw = JSON.parse(await readFile(join(dir, ".clasp.json"), "utf8")) as { scriptId?: unknown; rootDir?: unknown };
    if (typeof raw.scriptId !== "string" || raw.scriptId === "") return null;
    const rootDir = typeof raw.rootDir === "string" ? raw.rootDir : "";
    const relDir = relative(repoPath, dir).split(sep).join("/");
    const joined = posix.normalize(posix.join(relDir, rootDir));
    return { name, dir, scriptId: raw.scriptId, rootDir, gitPrefix: joined === "." ? "" : joined.replace(/\/$/, "") };
  } catch {
    return null;
  }
}

/** Apps Script projects in a repo: a `.clasp.json` at the root and in each `apps/<name>/`. */
export async function findGasProjects(repoPath: string): Promise<GasProject[]> {
  const found: GasProject[] = [];
  const root = await readProject(repoPath, repoPath, "");
  if (root) found.push(root);
  let entries: string[] = [];
  try {
    entries = await readdir(join(repoPath, "apps"));
  } catch {
    // no apps folder
  }
  for (const entry of entries.sort()) {
    const project = await readProject(repoPath, join(repoPath, "apps", entry), entry);
    if (project) found.push(project);
  }
  return found;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/gas/gas-projects.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/gas/types.ts src/gas/gas-projects.ts test/gas/gas-projects.test.ts
git commit -m "feat: find Apps Script projects in a repo" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 2: clasp runner

**Files:**
- Create: `src/gas/clasp.ts`
- Test: `test/gas/clasp.test.ts`

**Interfaces:**
- Consumes: `Exec`, `ClaspApi`, `GasDeployment`, `GasProject` from `./types`.
- Produces:
  ```ts
  export class GasError extends Error { readonly code: "clasp-missing" | "clasp-failed" }
  export const defaultExec: Exec;
  export function parseDeployments(stdout: string): GasDeployment[];
  export function resolveClasp(configured: string, exec?: Exec): Promise<string | null>;
  export function resetClaspLookup(): void;
  export function createClasp(getConfiguredPath: () => string, exec?: Exec): ClaspApi;
  ```

- [ ] **Step 1: Write the failing test**

```ts
// test/gas/clasp.test.ts
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, writeFile, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseDeployments, resolveClasp, resetClaspLookup, createClasp, GasError } from "../../src/gas/clasp";
import type { Exec, GasProject } from "../../src/gas/types";

describe("parseDeployments", () => {
  it("parses HEAD, numbered and described deployments", () => {
    const out = [
      "Found 4 deployments.",
      "- AKfyHEAD @HEAD ",
      "- AKfy62 @62 ",
      "- AKfy43 @43 - Seperate APP tab",
      "- AKfy97 @97 - Fix FACTS - folder-id detection",
    ].join("\n");
    expect(parseDeployments(out)).toEqual([
      { id: "AKfyHEAD", ver: "HEAD", description: "" },
      { id: "AKfy62", ver: "62", description: "" },
      { id: "AKfy43", ver: "43", description: "Seperate APP tab" },
      { id: "AKfy97", ver: "97", description: "Fix FACTS - folder-id detection" },
    ]);
  });
  it("returns nothing for output with no deployment lines", () => {
    expect(parseDeployments("No deployments.\n")).toEqual([]);
  });
});

describe("resolveClasp", () => {
  beforeEach(() => resetClaspLookup());
  it("uses the configured path without asking the shell", async () => {
    const exec = vi.fn();
    expect(await resolveClasp("  /opt/clasp ", exec as unknown as Exec)).toBe("/opt/clasp");
    expect(exec).not.toHaveBeenCalled();
  });
  it("asks a login shell once and caches the answer", async () => {
    const exec = vi.fn().mockResolvedValue({ stdout: "/home/u/.nvm/bin/clasp\n", stderr: "" });
    expect(await resolveClasp("", exec as unknown as Exec)).toBe("/home/u/.nvm/bin/clasp");
    expect(await resolveClasp("", exec as unknown as Exec)).toBe("/home/u/.nvm/bin/clasp");
    expect(exec).toHaveBeenCalledTimes(1);
    expect(exec.mock.calls[0][1]).toEqual(["-lc", "command -v clasp"]);
  });
  it("returns null when the shell cannot find clasp", async () => {
    const exec = vi.fn().mockRejectedValue(new Error("exit 1"));
    expect(await resolveClasp("", exec as unknown as Exec)).toBeNull();
  });
});

describe("createClasp", () => {
  let dir: string;
  let project: GasProject;
  beforeEach(async () => {
    resetClaspLookup();
    dir = await mkdtemp(join(tmpdir(), "coding-dashboard-clasp-"));
    await writeFile(join(dir, ".clasp.json"), JSON.stringify({ scriptId: "S1", rootDir: "server" }));
    project = { name: "", dir, scriptId: "S1", rootDir: "server", gitPrefix: "server" };
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("throws clasp-missing when clasp cannot be found", async () => {
    const exec = vi.fn().mockRejectedValue(new Error("nope"));
    const api = createClasp(() => "", exec as unknown as Exec);
    await expect(api.listDeployments(project)).rejects.toMatchObject({ code: "clasp-missing" });
  });

  it("runs `clasp deployments` in the project dir with node's folder on PATH", async () => {
    const exec = vi.fn().mockResolvedValue({ stdout: "- X @5 - note\n", stderr: "" });
    const api = createClasp(() => "/n/bin/clasp", exec as unknown as Exec);
    expect(await api.listDeployments(project)).toEqual([{ id: "X", ver: "5", description: "note" }]);
    const [cmd, args, opts] = exec.mock.calls[0];
    expect(cmd).toBe("/n/bin/clasp");
    expect(args).toEqual(["deployments"]);
    expect(opts.cwd).toBe(dir);
    expect(opts.env.PATH.startsWith("/n/bin:")).toBe(true);
  });

  it("reports the first line of clasp's error", async () => {
    const exec = vi.fn().mockRejectedValue(Object.assign(new Error("boom"), { stderr: "Not logged in.\nRun clasp login" }));
    const api = createClasp(() => "/n/bin/clasp", exec as unknown as Exec);
    await expect(api.listDeployments(project)).rejects.toMatchObject({ code: "clasp-failed", message: "Not logged in." });
    await expect(api.listDeployments(project)).rejects.toBeInstanceOf(GasError);
  });

  it("pulls a version into a temp dir with rootDir cleared, and cleans up", async () => {
    let pulledIn = "";
    const exec = vi.fn().mockImplementation(async (_c: string, args: string[], opts: { cwd: string }) => {
      pulledIn = opts.cwd;
      expect(args).toEqual(["pull", "--versionNumber", "97"]);
      const cfg = JSON.parse(await readFile(join(opts.cwd, ".clasp.json"), "utf8"));
      expect(cfg).toEqual({ scriptId: "S1", rootDir: "" });
      await writeFile(join(opts.cwd, "Code.js"), "x");
      return { stdout: "", stderr: "" };
    });
    const api = createClasp(() => "/n/bin/clasp", exec as unknown as Exec);
    const { dir: out, cleanup } = await api.pullVersion(project, "97");
    expect(out).toBe(pulledIn);
    expect(out).not.toBe(dir);
    await cleanup();
    await expect(stat(out)).rejects.toThrow();
  });

  it("pulls @HEAD without a version flag", async () => {
    const exec = vi.fn().mockResolvedValue({ stdout: "", stderr: "" });
    const api = createClasp(() => "/n/bin/clasp", exec as unknown as Exec);
    const { cleanup } = await api.pullVersion(project, "HEAD");
    expect(exec.mock.calls[0][1]).toEqual(["pull"]);
    await cleanup();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/gas/clasp.test.ts`
Expected: FAIL (cannot resolve `../../src/gas/clasp`).

- [ ] **Step 3: Write minimal implementation**

```ts
// src/gas/clasp.ts
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ClaspApi, Exec, GasDeployment, GasProject } from "./types";

const execFileAsync = promisify(execFile);
const CLASP_TIMEOUT_MS = 60_000;

export class GasError extends Error {
  constructor(readonly code: "clasp-missing" | "clasp-failed", message: string) {
    super(message);
  }
}

export const defaultExec: Exec = (cmd, args, opts) => execFileAsync(cmd, args, { maxBuffer: 16 * 1024 * 1024, ...opts });

/** `- <id> @<N|HEAD>[ - <description>]` lines of `clasp deployments`. */
export function parseDeployments(stdout: string): GasDeployment[] {
  const out: GasDeployment[] = [];
  for (const line of stdout.split("\n")) {
    const m = line.match(/^-\s+(\S+)\s+@(HEAD|\d+)(?:\s+-\s+(.*))?\s*$/);
    if (m) out.push({ id: m[1], ver: m[2], description: (m[3] ?? "").trim() });
  }
  return out;
}

let cachedPath: string | null = null;
export function resetClaspLookup(): void {
  cachedPath = null;
}

/** Obsidian does not inherit the shell PATH, so ask a login shell where clasp is (once). */
export async function resolveClasp(configured: string, exec: Exec = defaultExec): Promise<string | null> {
  if (configured.trim()) return configured.trim();
  if (cachedPath) return cachedPath;
  try {
    const { stdout } = await exec(process.env.SHELL || "/bin/zsh", ["-lc", "command -v clasp"], { timeout: 5000 });
    const path = stdout.trim().split("\n").pop()?.trim() ?? "";
    if (path) cachedPath = path;
    return path || null;
  } catch {
    return null;
  }
}

export function createClasp(getConfiguredPath: () => string, exec: Exec = defaultExec): ClaspApi {
  async function run(args: string[], cwd: string): Promise<string> {
    const bin = await resolveClasp(getConfiguredPath(), exec);
    if (!bin) throw new GasError("clasp-missing", "clasp not found. Set its path in plugin settings.");
    try {
      // clasp is a node script; put its folder (where node lives under nvm) first on PATH.
      const { stdout } = await exec(bin, args, {
        cwd,
        timeout: CLASP_TIMEOUT_MS,
        env: { ...process.env, PATH: `${dirname(bin)}:${process.env.PATH ?? ""}` },
      });
      return stdout;
    } catch (err) {
      const e = err as { stderr?: string; message: string };
      throw new GasError("clasp-failed", ((e.stderr || e.message).trim().split("\n")[0]) || "clasp failed");
    }
  }

  return {
    async listDeployments(p: GasProject) {
      return parseDeployments(await run(["deployments"], p.dir));
    },
    async pullVersion(p: GasProject, ver: string) {
      const dir = await mkdtemp(join(tmpdir(), "coding-dashboard-gas-"));
      const cleanup = (): Promise<void> => rm(dir, { recursive: true, force: true });
      try {
        const cfg = JSON.parse(await readFile(join(p.dir, ".clasp.json"), "utf8")) as Record<string, unknown>;
        await writeFile(join(dir, ".clasp.json"), JSON.stringify({ ...cfg, rootDir: "" }));
        await run(ver === "HEAD" ? ["pull"] : ["pull", "--versionNumber", ver], dir);
        return { dir, cleanup };
      } catch (err) {
        await cleanup();
        throw err;
      }
    },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/gas/clasp.test.ts`
Expected: PASS (10 tests).

- [ ] **Step 5: Commit**

```bash
git add src/gas/clasp.ts test/gas/clasp.test.ts
git commit -m "feat: run clasp read-only to list and pull live Apps Script versions" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Hashing and matching against git

**Files:**
- Create: `src/gas/gas-match.ts`
- Test: `test/gas/gas-match.test.ts`

**Interfaces:**
- Consumes: `FileHashes` from `./types`.
- Produces:
  ```ts
  export const MAX_CANDIDATES = 500;
  export function gitBlobSha(content: Buffer): string;
  export function normaliseName(path: string): string;            // ".gs" -> ".js"
  export function hashLiveDir(dir: string): Promise<FileHashes>;   // skips .clasp.json, .claspignore, appsscript.json
  export function findMatch(repoPath: string, candidates: string[], gitPrefix: string, live: FileHashes): Promise<string | null>;
  export function diffAgainst(repoPath: string, tipHash: string, gitPrefix: string, live: FileHashes): Promise<string[]>;
  ```

- [ ] **Step 1: Write the failing test**

```ts
// test/gas/gas-match.test.ts
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { gitBlobSha, hashLiveDir, findMatch, diffAgainst } from "../../src/gas/gas-match";

const execFileAsync = promisify(execFile);
let repo: string;
const git = async (...args: string[]) => (await execFileAsync("git", args, { cwd: repo })).stdout.trim();
const commit = async (files: Record<string, string>, msg: string) => {
  for (const [path, body] of Object.entries(files)) {
    await mkdir(join(repo, path, ".."), { recursive: true });
    await writeFile(join(repo, path), body);
  }
  await git("add", "-A");
  await git("commit", "-q", "-m", msg);
  return git("rev-parse", "HEAD");
};
const blob = (s: string) => gitBlobSha(Buffer.from(s));

let c1: string, c2: string, c3: string;
beforeAll(async () => {
  repo = await mkdtemp(join(tmpdir(), "coding-dashboard-gasmatch-"));
  await git("init", "-q", "-b", "main");
  await git("config", "user.email", "t@t");
  await git("config", "user.name", "t");
  c1 = await commit({ "Code.gs": "v1", "apps/x/Main.js": "x1" }, "one");
  c2 = await commit({ "Code.gs": "v2", "tests/spec.js": "tooling" }, "two");
  c3 = await commit({ "README.md": "docs only" }, "three");
});
afterAll(async () => {
  await rm(repo, { recursive: true, force: true });
});

describe("gitBlobSha", () => {
  it("equals git's own blob hash", () => {
    expect(gitBlobSha(Buffer.from("hello\n"))).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
  });
});

describe("hashLiveDir", () => {
  it("hashes files, normalises .gs to .js, and skips clasp bookkeeping files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "coding-dashboard-live-"));
    await mkdir(join(dir, "lib"));
    await writeFile(join(dir, "Code.gs"), "v2");
    await writeFile(join(dir, "lib", "A.html"), "<p>");
    await writeFile(join(dir, "appsscript.json"), "{}");
    await writeFile(join(dir, ".clasp.json"), "{}");
    expect(await hashLiveDir(dir)).toEqual({ "Code.js": blob("v2"), "lib/A.html": blob("<p>") });
    await rm(dir, { recursive: true, force: true });
  });
});

describe("findMatch", () => {
  it("takes the first candidate whose files are identical, ignoring extra files like tests", async () => {
    // newest first; c3 only touched the README so it carries the same script files as c2
    expect(await findMatch(repo, [c3, c2, c1], "", { "Code.js": blob("v2") })).toBe(c3);
  });
  it("matches an older version", async () => {
    expect(await findMatch(repo, [c3, c2, c1], "", { "Code.js": blob("v1") })).toBe(c1);
  });
  it("treats Code.gs in git and Code.js from clasp as the same file", async () => {
    expect(await findMatch(repo, [c2], "", { "Code.js": blob("v2") })).toBe(c2);
  });
  it("returns null when no commit has those files", async () => {
    expect(await findMatch(repo, [c3, c2, c1], "", { "Code.js": blob("zzz") })).toBeNull();
  });
  it("returns null for an empty live set", async () => {
    expect(await findMatch(repo, [c2], "", {})).toBeNull();
  });
  it("compares under the git prefix of a sub-project", async () => {
    expect(await findMatch(repo, [c2, c1], "apps/x", { "Main.js": blob("x1") })).toBe(c2);
  });
});

describe("diffAgainst", () => {
  it("lists live files that differ from, or are missing at, the tip", async () => {
    const live = { "Code.js": blob("old"), "Gone.js": blob("g") };
    expect(await diffAgainst(repo, c3, "", live)).toEqual(["Code.js", "Gone.js"]);
  });
  it("lists nothing when the tip already matches", async () => {
    expect(await diffAgainst(repo, c3, "", { "Code.js": blob("v2") })).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/gas/gas-match.test.ts`
Expected: FAIL (cannot resolve `../../src/gas/gas-match`).

- [ ] **Step 3: Write minimal implementation**

```ts
// src/gas/gas-match.ts
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { FileHashes } from "./types";

const execFileAsync = promisify(execFile);
export const MAX_CANDIDATES = 500;
const BATCH = 8;
const SKIP = new Set([".clasp.json", ".claspignore", "appsscript.json"]);

/** The hash git itself gives a file's content, so live files compare to commit trees with no diffing. */
export function gitBlobSha(content: Buffer): string {
  return createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");
}

/** Apps Script serves `.gs` files as `.js`. */
export function normaliseName(path: string): string {
  return path.replace(/\.gs$/, ".js");
}

export async function hashLiveDir(dir: string, sub = ""): Promise<FileHashes> {
  const out: FileHashes = {};
  for (const entry of await readdir(join(dir, sub), { withFileTypes: true })) {
    const rel = sub ? `${sub}/${entry.name}` : entry.name;
    if (entry.isDirectory()) Object.assign(out, await hashLiveDir(dir, rel));
    else if (!SKIP.has(rel)) out[normaliseName(rel)] = gitBlobSha(await readFile(join(dir, rel)));
  }
  return out;
}

async function treeOf(repoPath: string, hash: string, prefix: string): Promise<FileHashes | null> {
  try {
    const args = ["ls-tree", "-r", "-z", hash, ...(prefix ? ["--", prefix] : [])];
    const { stdout } = await execFileAsync("git", args, { cwd: repoPath, maxBuffer: 64 * 1024 * 1024 });
    const out: FileHashes = {};
    for (const entry of stdout.split("\0")) {
      const m = entry.match(/^\d+ blob ([0-9a-f]+)\t(.+)$/s);
      if (!m) continue;
      out[normaliseName(prefix ? m[2].slice(prefix.length + 1) : m[2])] = m[1];
    }
    return out;
  } catch {
    return null;
  }
}

function covers(tree: FileHashes, live: FileHashes): boolean {
  return Object.entries(live).every(([name, sha]) => tree[name] === sha);
}

/** First candidate (in the given order) whose tree holds every live file unchanged; extra files in the commit are fine. */
export async function findMatch(repoPath: string, candidates: string[], gitPrefix: string, live: FileHashes): Promise<string | null> {
  if (Object.keys(live).length === 0) return null;
  const list = candidates.slice(0, MAX_CANDIDATES);
  for (let i = 0; i < list.length; i += BATCH) {
    const batch = list.slice(i, i + BATCH);
    const trees = await Promise.all(batch.map((h) => treeOf(repoPath, h, gitPrefix)));
    const hit = trees.findIndex((t) => t !== null && covers(t, live));
    if (hit >= 0) return batch[hit];
  }
  return null;
}

/** Live file names that differ from (or are missing at) the given commit. */
export async function diffAgainst(repoPath: string, tipHash: string, gitPrefix: string, live: FileHashes): Promise<string[]> {
  const tree = await treeOf(repoPath, tipHash, gitPrefix);
  if (!tree) return [];
  return Object.keys(live).filter((name) => tree[name] !== live[name]).sort();
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/gas/gas-match.test.ts`
Expected: PASS (11 tests).

- [ ] **Step 5: Commit**

```bash
git add src/gas/gas-match.ts test/gas/gas-match.test.ts
git commit -m "feat: match live Apps Script files to a commit by git blob hash" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Orchestrator and candidate order

**Files:**
- Create: `src/gas/gas-live.ts`
- Test: `test/gas/gas-live.test.ts`

**Interfaces:**
- Consumes: `ClaspApi`, `GasProject`, `GasCache`, `GasLive`, `GasProjectResult`, `GasDeploymentResult`, `FileHashes` (types); `hashLiveDir`, `findMatch`, `diffAgainst` (gas-match).
- Produces:
  ```ts
  export const MAX_VERSIONS = 12;
  export function orderCandidates(commits: { hash: string; lane: number; authorDate: string }[]): string[]; // lane 0 first, each group newest first
  export interface CheckOptions {
    repoPath: string; projects: GasProject[]; candidates: string[]; trunkTip: string | null;
    cache: GasCache; api: ClaspApi; onCache?: (cache: GasCache) => void; maxVersions?: number;
  }
  export function checkGasLive(o: CheckOptions): Promise<GasLive>;
  ```
  Labels: `"pushed"` for `HEAD`, otherwise `"v<N>"`.

- [ ] **Step 1: Write the failing test**

```ts
// test/gas/gas-live.test.ts
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { checkGasLive, orderCandidates } from "../../src/gas/gas-live";
import type { ClaspApi, GasProject } from "../../src/gas/types";

const execFileAsync = promisify(execFile);
let repo: string;
const git = async (...args: string[]) => (await execFileAsync("git", args, { cwd: repo })).stdout.trim();
let c1: string, c2: string;
beforeAll(async () => {
  repo = await mkdtemp(join(tmpdir(), "coding-dashboard-gaslive-"));
  await git("init", "-q", "-b", "main");
  await git("config", "user.email", "t@t");
  await git("config", "user.name", "t");
  await writeFile(join(repo, "Code.js"), "v1");
  await git("add", "-A");
  await git("commit", "-q", "-m", "one");
  c1 = await git("rev-parse", "HEAD");
  await writeFile(join(repo, "Code.js"), "v2");
  await git("add", "-A");
  await git("commit", "-q", "-m", "two");
  c2 = await git("rev-parse", "HEAD");
});
afterAll(async () => {
  await rm(repo, { recursive: true, force: true });
});

const project: GasProject = { name: "", dir: "/x", scriptId: "S1", rootDir: "", gitPrefix: "" };

/** A fake clasp whose "live" versions are folders of files written on demand. */
function fakeApi(versions: Record<string, string | Error>, listed?: string[]): ClaspApi & { pulls: string[] } {
  const pulls: string[] = [];
  return {
    pulls,
    listDeployments: async () => (listed ?? Object.keys(versions)).map((ver) => ({ id: `id${ver}`, ver, description: "" })),
    pullVersion: async (_p, ver) => {
      pulls.push(ver);
      const body = versions[ver];
      if (body instanceof Error) throw body;
      const dir = await mkdtemp(join(tmpdir(), "coding-dashboard-fake-"));
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "Code.js"), body);
      return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
    },
  };
}

describe("orderCandidates", () => {
  it("puts main commits first, each group newest first", () => {
    const commits = [
      { hash: "b-new", lane: 1, authorDate: "2026-09-05T00:00:00Z" },
      { hash: "m-old", lane: 0, authorDate: "2026-09-01T00:00:00Z" },
      { hash: "m-new", lane: 0, authorDate: "2026-09-03T00:00:00Z" },
      { hash: "b-old", lane: 2, authorDate: "2026-09-02T00:00:00Z" },
    ];
    expect(orderCandidates(commits)).toEqual(["m-new", "m-old", "b-new", "b-old"]);
  });
});

describe("checkGasLive", () => {
  const base = { repoPath: "", projects: [project], candidates: [] as string[], trunkTip: null as string | null, cache: {} };

  it("matches each live version to its commit and labels it", async () => {
    const api = fakeApi({ "5": "v1", "6": "v2" });
    const live = await checkGasLive({ ...base, repoPath: repo, candidates: [c2, c1], trunkTip: c2, api });
    expect(live.projects[0].deployments).toEqual([
      { ver: "6", label: "v6", matchHash: c2, differing: [] },
      { ver: "5", label: "v5", matchHash: c1, differing: [] },
    ]);
  });

  it("reports differing files when nothing matches", async () => {
    const live = await checkGasLive({ ...base, repoPath: repo, candidates: [c2, c1], trunkTip: c2, api: fakeApi({ "7": "uncommitted" }) });
    expect(live.projects[0].deployments[0]).toEqual({ ver: "7", label: "v7", matchHash: null, differing: ["Code.js"] });
  });

  it("labels @HEAD as pushed and lists it first", async () => {
    const live = await checkGasLive({ ...base, repoPath: repo, candidates: [c2], trunkTip: c2, api: fakeApi({ "5": "v1", HEAD: "v2" }) });
    expect(live.projects[0].deployments.map((d) => d.label)).toEqual(["pushed", "v5"]);
  });

  it("keeps the other versions when one fails to pull", async () => {
    const api = fakeApi({ "5": "v1", "6": new Error("quota") });
    const live = await checkGasLive({ ...base, repoPath: repo, candidates: [c2, c1], trunkTip: c2, api });
    const [six, five] = live.projects[0].deployments;
    expect(six.error).toBe("quota");
    expect(five.matchHash).toBe(c1);
  });

  it("reports a project-level error when deployments cannot be listed", async () => {
    const api: ClaspApi = { listDeployments: async () => { throw new Error("Not logged in."); }, pullVersion: async () => { throw new Error("unused"); } };
    const live = await checkGasLive({ ...base, repoPath: repo, api });
    expect(live.projects[0]).toMatchObject({ error: "Not logged in.", deployments: [] });
  });

  it("caches numbered versions (not HEAD) and does not pull them twice", async () => {
    const cache = {};
    const onCache = vi.fn();
    const api = fakeApi({ "5": "v1", HEAD: "v2" });
    await checkGasLive({ ...base, repoPath: repo, candidates: [c2, c1], trunkTip: c2, cache, api, onCache });
    expect(Object.keys((cache as Record<string, Record<string, unknown>>).S1)).toEqual(["5"]);
    const api2 = fakeApi({ "5": "v1", HEAD: "v2" });
    await checkGasLive({ ...base, repoPath: repo, candidates: [c2, c1], trunkTip: c2, cache, api: api2 });
    expect(api2.pulls).toEqual(["HEAD"]);
  });

  it("checks only the newest versions and reports how many exist", async () => {
    const versions: Record<string, string> = {};
    for (let i = 1; i <= 15; i++) versions[String(i)] = "v1";
    const live = await checkGasLive({ ...base, repoPath: repo, candidates: [c1], trunkTip: c1, api: fakeApi(versions), maxVersions: 3 });
    expect(live.projects[0].deployments.map((d) => d.ver)).toEqual(["15", "14", "13"]);
    expect(live.projects[0].totalVersions).toBe(15);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/gas/gas-live.test.ts`
Expected: FAIL (cannot resolve `../../src/gas/gas-live`).

- [ ] **Step 3: Write minimal implementation**

```ts
// src/gas/gas-live.ts
import { hashLiveDir, findMatch, diffAgainst } from "./gas-match";
import type { ClaspApi, FileHashes, GasCache, GasDeploymentResult, GasLive, GasProject, GasProjectResult } from "./types";

export const MAX_VERSIONS = 12;
const PARALLEL_VERSIONS = 2;

/** Main's commits first (so a branch twin of a main commit never wins), each group newest first. */
export function orderCandidates(commits: { hash: string; lane: number; authorDate: string }[]): string[] {
  const byDate = (a: { authorDate: string }, b: { authorDate: string }): number => Date.parse(b.authorDate) - Date.parse(a.authorDate);
  const main = commits.filter((c) => c.lane === 0).sort(byDate);
  const rest = commits.filter((c) => c.lane !== 0).sort(byDate);
  return [...main, ...rest].map((c) => c.hash);
}

export interface CheckOptions {
  repoPath: string;
  projects: GasProject[];
  candidates: string[];
  trunkTip: string | null;
  cache: GasCache;
  api: ClaspApi;
  onCache?: (cache: GasCache) => void;
  maxVersions?: number;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

async function hashesFor(project: GasProject, ver: string, o: CheckOptions): Promise<FileHashes> {
  const byScript = (o.cache[project.scriptId] ??= {});
  if (ver !== "HEAD" && byScript[ver]) return byScript[ver];
  const { dir, cleanup } = await o.api.pullVersion(project, ver);
  try {
    const hashes = await hashLiveDir(dir);
    if (ver !== "HEAD") {
      byScript[ver] = hashes; // a numbered version never changes
      o.onCache?.(o.cache);
    }
    return hashes;
  } finally {
    await cleanup();
  }
}

async function checkVersion(project: GasProject, ver: string, o: CheckOptions): Promise<GasDeploymentResult> {
  const label = ver === "HEAD" ? "pushed" : `v${ver}`;
  try {
    const live = await hashesFor(project, ver, o);
    const matchHash = await findMatch(o.repoPath, o.candidates, project.gitPrefix, live);
    const differing = matchHash || !o.trunkTip ? [] : await diffAgainst(o.repoPath, o.trunkTip, project.gitPrefix, live);
    return { ver, label, matchHash, differing };
  } catch (err) {
    return { ver, label, matchHash: null, differing: [], error: (err as Error).message };
  }
}

async function checkProject(project: GasProject, o: CheckOptions): Promise<GasProjectResult> {
  let listed;
  try {
    listed = await o.api.listDeployments(project);
  } catch (err) {
    return { name: project.name, error: (err as Error).message, deployments: [], totalVersions: 0 };
  }
  const vers = [...new Set(listed.map((d) => d.ver))];
  const numeric = vers.filter((v) => v !== "HEAD").sort((a, b) => Number(b) - Number(a));
  const chosen = [...(vers.includes("HEAD") ? ["HEAD"] : []), ...numeric.slice(0, o.maxVersions ?? MAX_VERSIONS)];
  const deployments = await mapLimit(chosen, PARALLEL_VERSIONS, (ver) => checkVersion(project, ver, o));
  return { name: project.name, deployments, totalVersions: numeric.length };
}

export async function checkGasLive(o: CheckOptions): Promise<GasLive> {
  const projects: GasProjectResult[] = [];
  for (const project of o.projects) projects.push(await checkProject(project, o));
  return { projects };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/gas/gas-live.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 5: Commit**

```bash
git add src/gas/gas-live.ts test/gas/gas-live.test.ts
git commit -m "feat: check every live Apps Script version against the commits, cached per version" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Marker placement (pure)

**Files:**
- Create: `src/graph/gas-markers.ts`
- Test: `test/graph/gas-markers.test.ts`

**Interfaces:**
- Consumes: `GasLive` (gas types); `LedgerScene` (`src/graph/ledger-scene`), `Ledger` (`src/graph/ledger-model`), `CommitGraph` (`src/types`).
- Produces:
  ```ts
  export interface GasMark { hash: string; shortHash: string; rowId: string; x: number; y: number; label: string; ver: string; onMain: boolean; notLive: number; branchName?: string }
  export interface GasNoMatch { label: string; ver: string; differing: string[] }
  export interface GasMarkers { marks: GasMark[]; zone: { x: number; notLive: number } | null; noMatch: GasNoMatch[] }
  export function deployLabel(projectName: string, d: { label: string }): string;   // "v97" or "v97 · builder"
  export function buildGasMarkers(i: { scene: LedgerScene; ledger: Ledger; graph: CommitGraph; live: GasLive | undefined }): GasMarkers;
  ```
  `notLive` = number of commits on main (lane 0) dated after the marked commit; 0 for branch marks and for `HEAD`. `zone` comes from the newest non-HEAD main mark that has `notLive > 0`.

- [ ] **Step 1: Write the failing test**

```ts
// test/graph/gas-markers.test.ts
import { describe, it, expect } from "vitest";
import { buildGasMarkers, deployLabel } from "../../src/graph/gas-markers";
import type { GasLive } from "../../src/gas/types";

const commit = (hash: string, lane: number, authorDate: string) => ({ hash, lane, authorDate, message: "", x: 0, isMerge: false });
const graph = {
  lanes: [],
  commits: [
    commit("m1", 0, "2026-09-01T00:00:00Z"),
    commit("m2", 0, "2026-09-02T00:00:00Z"),
    commit("m3", 0, "2026-09-03T00:00:00Z"),
    commit("m4", 0, "2026-09-04T00:00:00Z"),
    commit("b1", 1, "2026-09-03T12:00:00Z"),
  ],
} as never;
const xs: Record<string, number> = { m1: 100, m2: 200, m3: 300, m4: 400, b1: 350 };
const scene = {
  rows: [
    { id: "main", kind: "main", top: 40, height: 40, y: 60 },
    { id: "lane:1", kind: "branch", top: 80, height: 44, y: 102 },
  ],
  xOfHash: (h: string) => xs[h],
} as never;
const ledger = { mainName: "main", branches: [{ id: "lane:1", commitHashes: ["b1"], names: [{ name: "feature/x" }] }], names: [] } as never;
const dep = (ver: string, matchHash: string | null, extra = {}) => ({ ver, label: ver === "HEAD" ? "pushed" : `v${ver}`, matchHash, differing: [], ...extra });
const live = (...deployments: ReturnType<typeof dep>[]): GasLive => ({ projects: [{ name: "", deployments, totalVersions: deployments.length }] });

describe("deployLabel", () => {
  it("adds the project name when there is one", () => {
    expect(deployLabel("", { label: "v97" })).toBe("v97");
    expect(deployLabel("builder", { label: "v97" })).toBe("v97 · builder");
  });
});

describe("buildGasMarkers", () => {
  it("returns nothing without a result", () => {
    expect(buildGasMarkers({ scene, ledger, graph, live: undefined })).toEqual({ marks: [], zone: null, noMatch: [] });
  });

  it("marks a commit on main, counts the main commits after it and starts the zone there", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("97", "m2")) });
    expect(m.marks).toEqual([{ hash: "m2", shortHash: "m2", rowId: "main", x: 200, y: 60, label: "v97", ver: "97", onMain: true, notLive: 2 }]);
    expect(m.zone).toEqual({ x: 200, notLive: 2 });
  });

  it("has no zone when the marker is on the newest main commit", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("97", "m4")) });
    expect(m.marks[0].notLive).toBe(0);
    expect(m.zone).toBeNull();
  });

  it("puts a branch commit on its own row, with no zone", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("97", "b1")) });
    expect(m.marks[0]).toMatchObject({ rowId: "lane:1", y: 102, onMain: false, notLive: 0, branchName: "feature/x" });
    expect(m.zone).toBeNull();
  });

  it("uses the newest main marker for the zone when several versions are live", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("97", "m3"), dep("63", "m1")) });
    expect(m.zone).toEqual({ x: 300, notLive: 1 });
    expect(m.marks.map((x) => x.label)).toEqual(["v97", "v63"]);
  });

  it("ignores @HEAD for the zone", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("HEAD", "m1")) });
    expect(m.marks[0].notLive).toBe(0);
    expect(m.zone).toBeNull();
  });

  it("lists no-match versions and skips errored ones", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("7", null, { differing: ["Code.js"] }), dep("8", null, { error: "quota" })) });
    expect(m.marks).toEqual([]);
    expect(m.noMatch).toEqual([{ label: "v7", ver: "7", differing: ["Code.js"] }]);
  });

  it("skips a matched commit the graph does not draw", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("97", "ghost")) });
    expect(m.marks).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/graph/gas-markers.test.ts`
Expected: FAIL (cannot resolve `../../src/graph/gas-markers`).

- [ ] **Step 3: Write minimal implementation**

```ts
// src/graph/gas-markers.ts
import type { GasLive } from "../gas/types";
import type { Ledger } from "./ledger-model";
import type { LedgerScene } from "./ledger-scene";
import type { CommitGraph } from "../types";

export interface GasMark {
  hash: string;
  shortHash: string;
  rowId: string;
  x: number;
  y: number;
  label: string;
  ver: string;
  onMain: boolean;
  notLive: number;
  branchName?: string;
}
export interface GasNoMatch { label: string; ver: string; differing: string[] }
export interface GasMarkers { marks: GasMark[]; zone: { x: number; notLive: number } | null; noMatch: GasNoMatch[] }

export function deployLabel(projectName: string, d: { label: string }): string {
  return projectName ? `${d.label} · ${projectName}` : d.label;
}

export function buildGasMarkers(i: { scene: LedgerScene; ledger: Ledger; graph: CommitGraph; live: GasLive | undefined }): GasMarkers {
  const out: GasMarkers = { marks: [], zone: null, noMatch: [] };
  if (!i.live) return out;
  const byHash = new Map(i.graph.commits.map((c) => [c.hash, c]));
  const mainTimes = i.graph.commits.filter((c) => c.lane === 0).map((c) => Date.parse(c.authorDate));
  const rowY = new Map(i.scene.rows.map((r) => [r.id, r.y]));

  for (const project of i.live.projects) {
    for (const d of project.deployments) {
      if (d.error) continue;
      const label = deployLabel(project.name, d);
      if (d.matchHash === null) {
        out.noMatch.push({ label, ver: d.ver, differing: d.differing });
        continue;
      }
      const hash = d.matchHash;
      const commit = byHash.get(hash);
      const x = i.scene.xOfHash(hash);
      if (!commit || x === undefined) continue;
      const branch = commit.lane === 0 ? undefined : i.ledger.branches.find((r) => r.commitHashes.includes(hash));
      const rowId = branch ? branch.id : "main";
      const y = rowY.get(rowId) ?? rowY.get("main");
      if (y === undefined) continue;
      const onMain = rowId === "main";
      const t = Date.parse(commit.authorDate);
      const notLive = onMain && d.ver !== "HEAD" ? mainTimes.filter((m) => m > t).length : 0;
      const mark: GasMark = { hash, shortHash: hash.slice(0, 7), rowId, x, y, label, ver: d.ver, onMain, notLive };
      const branchName = branch?.names[0]?.name;
      if (branchName) mark.branchName = branchName;
      out.marks.push(mark);
    }
  }

  const behind = out.marks.filter((m) => m.onMain && m.ver !== "HEAD" && m.notLive > 0);
  if (behind.length > 0) {
    const newest = behind.reduce((a, b) => (b.x > a.x ? b : a));
    out.zone = { x: newest.x, notLive: newest.notLive };
  }
  return out;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/graph/gas-markers.test.ts && npx tsc --noEmit`
Expected: PASS (8 tests); tsc clean. If tsc rejects a field name on `Ledger`/`LedgerScene`, read `src/graph/ledger-model.ts` and `ledger-scene.ts` and adjust the access, not the tests' intent.

- [ ] **Step 5: Commit**

```bash
git add src/graph/gas-markers.ts test/graph/gas-markers.test.ts
git commit -m "feat: place live-version markers and the not-live zone on the ledger scene" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Draw the markers and build the text bar

**Files:**
- Create: `src/views/gas-draw.ts`
- Create: `src/views/gas-bar.ts`
- Test: `test/views/gas-draw.test.ts`
- Test: `test/views/gas-bar.test.ts`

**Interfaces:**
- Consumes: `GasMarkers`, `GasMark` (gas-markers); `GasView`, `GasLive` (gas types); `createLoadingBar` (`src/views/loading-bar`).
- Produces:
  ```ts
  // gas-draw.ts
  export interface GasBounds { top: number; bottom: number; left: number; right: number; headerY: number; mainY: number }
  export function drawGasZone(svg: SVGSVGElement, markers: GasMarkers, b: GasBounds): void;   // appends g.cd-gas-zone
  export function drawGasMarks(svg: SVGSVGElement, markers: GasMarkers, b: GasBounds): void;  // inserts g.cd-gas-marks before g.cd-ledger-left, else appends
  // gas-bar.ts
  export type GasSeg = { text: string; kind?: "b" | "code" };
  export interface GasBarContent { tone: "idle" | "ok" | "warn" | "bad"; checking: boolean; lines: GasSeg[][] }
  export function gasBarContent(view: GasView, markers: GasMarkers, mainName: string): GasBarContent;
  export function renderGasBar(host: HTMLElement, content: GasBarContent): void;  // fills host, sets class cd-gas-bar cd-gas-<tone>
  ```

- [ ] **Step 1: Write the failing tests**

```ts
// test/views/gas-draw.test.ts
import { describe, it, expect } from "vitest";
import { drawGasZone, drawGasMarks, type GasBounds } from "../../src/views/gas-draw";
import type { GasMarkers } from "../../src/graph/gas-markers";

const NS = "http://www.w3.org/2000/svg";
const b: GasBounds = { top: 40, bottom: 200, left: 100, right: 700, headerY: 20, mainY: 60 };
const mark = (over = {}) => ({ hash: "abc1234x", shortHash: "abc1234", rowId: "main", x: 300, y: 60, label: "v97", ver: "97", onMain: true, notLive: 4, ...over });
const markers = (over: Partial<GasMarkers> = {}): GasMarkers => ({ marks: [mark()], zone: { x: 300, notLive: 4 }, noMatch: [], ...over });
const newSvg = () => document.createElementNS(NS, "svg") as SVGSVGElement;

describe("drawGasZone", () => {
  it("draws a hatched zone from the marker to the right edge with its count", () => {
    const svg = newSvg();
    drawGasZone(svg, markers(), b);
    const rect = svg.querySelector("g.cd-gas-zone rect.cd-gas-zone-fill")!;
    expect(rect.getAttribute("x")).toBe("300");
    expect(rect.getAttribute("width")).toBe("400");
    expect(svg.querySelector("g.cd-gas-zone text")!.textContent).toBe("4 commits not live");
  });
  it("says 'commit' for one", () => {
    const svg = newSvg();
    drawGasZone(svg, markers({ zone: { x: 300, notLive: 1 } }), b);
    expect(svg.querySelector("g.cd-gas-zone text")!.textContent).toBe("1 commit not live");
  });
  it("draws nothing without a zone, or when the zone starts past the right edge", () => {
    const a = newSvg();
    drawGasZone(a, markers({ zone: null }), b);
    expect(a.querySelector(".cd-gas-zone")).toBeNull();
    const c = newSvg();
    drawGasZone(c, markers({ zone: { x: 900, notLive: 2 } }), b);
    expect(c.querySelector(".cd-gas-zone")).toBeNull();
  });
  it("clamps a zone that starts left of the visible area", () => {
    const svg = newSvg();
    drawGasZone(svg, markers({ zone: { x: 10, notLive: 2 } }), b);
    expect(svg.querySelector("rect.cd-gas-zone-fill")!.getAttribute("x")).toBe("100");
  });
});

describe("drawGasMarks", () => {
  it("draws a line, a ring and a LIVE pill for a mark", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers(), b);
    const g = svg.querySelector("g.cd-gas-marks")!;
    expect(g.querySelector("line.cd-gas-line")!.getAttribute("x1")).toBe("300");
    expect(g.querySelector("circle.cd-gas-ring")!.getAttribute("cy")).toBe("60");
    expect(g.querySelector("text.cd-gas-pill-text")!.textContent).toBe("LIVE v97");
  });
  it("labels @HEAD as 'pushed' without LIVE", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers({ marks: [mark({ ver: "HEAD", label: "pushed" })] }), b);
    expect(svg.querySelector("text.cd-gas-pill-text")!.textContent).toBe("pushed");
  });
  it("skips marks outside the visible area", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers({ marks: [mark({ x: 50 }), mark({ x: 900 })] }), b);
    expect(svg.querySelectorAll("circle.cd-gas-ring")).toHaveLength(0);
  });
  it("draws a dashed ? ring at the right edge for a version that matches no commit", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers({ marks: [], zone: null, noMatch: [{ label: "v7", ver: "7", differing: ["Code.js"] }] }), b);
    expect(svg.querySelector("circle.cd-gas-nomatch")).not.toBeNull();
    expect(svg.querySelector("text.cd-gas-nomatch-text")!.textContent).toBe("live v7 ≠ any commit");
  });
  it("inserts before the pinned left column so it never paints over it", () => {
    const svg = newSvg();
    const left = document.createElementNS(NS, "g");
    left.setAttribute("class", "cd-ledger-left");
    svg.appendChild(left);
    drawGasMarks(svg, markers(), b);
    expect(svg.lastElementChild).toBe(left);
    expect(left.previousElementSibling!.getAttribute("class")).toBe("cd-gas-marks");
  });
});
```

```ts
// test/views/gas-bar.test.ts
import { describe, it, expect } from "vitest";
import { gasBarContent, renderGasBar } from "../../src/views/gas-bar";
import type { GasMarkers, GasMark } from "../../src/graph/gas-markers";
import type { GasLive, GasView } from "../../src/gas/types";

const mark = (over: Partial<GasMark> = {}): GasMark => ({ hash: "4be91d0aaaa", shortHash: "4be91d0", rowId: "main", x: 0, y: 0, label: "v97", ver: "97", onMain: true, notLive: 0, ...over });
const dep = (ver: string, matchHash: string | null, extra = {}) => ({ ver, label: ver === "HEAD" ? "pushed" : `v${ver}`, matchHash, differing: [], ...extra });
const live = (...deployments: ReturnType<typeof dep>[]): GasLive => ({ projects: [{ name: "", deployments, totalVersions: deployments.length }] });
const view = (l: GasLive): GasView => ({ checking: false, live: l });
const text = (c: ReturnType<typeof gasBarContent>) => c.lines.map((l) => l.map((s) => s.text).join("")).join("\n");
const none: GasMarkers = { marks: [], zone: null, noMatch: [] };

describe("gasBarContent", () => {
  it("says it is checking on the first check", () => {
    const c = gasBarContent({ checking: true }, none, "main");
    expect(c).toMatchObject({ tone: "idle", checking: true });
    expect(text(c)).toBe("Checking Apps Script…");
  });
  it("shows the error when there is no earlier result", () => {
    const c = gasBarContent({ checking: false, error: "clasp not found. Set its path in plugin settings." }, none, "main");
    expect(c.tone).toBe("bad");
    expect(text(c)).toContain("clasp not found. Set its path in plugin settings.");
  });
  it("up to date: tone ok", () => {
    const l = live(dep("97", "4be91d0aaaa"));
    const c = gasBarContent(view(l), { marks: [mark()], zone: null, noMatch: [] }, "main");
    expect(c.tone).toBe("ok");
    expect(text(c)).toBe("Live: v97 matches 4be91d0 on main. Up to date.");
  });
  it("behind main: tone warn with the count", () => {
    const l = live(dep("97", "4be91d0aaaa"));
    const c = gasBarContent(view(l), { marks: [mark({ notLive: 4 })], zone: { x: 0, notLive: 4 }, noMatch: [] }, "main");
    expect(c.tone).toBe("warn");
    expect(text(c)).toBe("Live: v97 matches 4be91d0 on main. 4 commits on main not live yet.");
  });
  it("on a branch: names the branch", () => {
    const l = live(dep("97", "4be91d0aaaa"));
    const c = gasBarContent(view(l), { marks: [mark({ onMain: false, rowId: "lane:1", branchName: "feature/x" })], zone: null, noMatch: [] }, "main");
    expect(c.tone).toBe("warn");
    expect(text(c)).toBe("Live: v97 matches 4be91d0 on feature/x. Not on main yet.");
  });
  it("no match: tone bad, lists differing files (max 4)", () => {
    const l = live(dep("7", null, { differing: ["A.js", "B.js", "C.js", "D.js", "E.js"] }));
    const c = gasBarContent(view(l), { marks: [], zone: null, noMatch: [{ label: "v7", ver: "7", differing: ["A.js", "B.js", "C.js", "D.js", "E.js"] }] }, "main");
    expect(c.tone).toBe("bad");
    expect(text(c)).toBe("Live: v7 matches no commit. Differs from the newest commit on main: A.js, B.js, C.js, D.js and 1 more.");
  });
  it("a version that failed to check, and a project that failed", () => {
    const l: GasLive = { projects: [{ name: "builder", deployments: [dep("6", null, { error: "quota" })], totalVersions: 1 }, { name: "runner", error: "Not logged in.", deployments: [], totalVersions: 0 }] };
    const c = gasBarContent(view(l), none, "main");
    expect(c.tone).toBe("bad");
    expect(text(c)).toBe("v6 · builder couldn't be checked: quota\nrunner: couldn't check. Not logged in.");
  });
  it("mentions how many versions were checked when there are more", () => {
    const l: GasLive = { projects: [{ name: "", deployments: [dep("97", "4be91d0aaaa")], totalVersions: 30 }] };
    const c = gasBarContent(view(l), { marks: [mark()], zone: null, noMatch: [] }, "main");
    expect(text(c)).toContain("Checked the newest 1 of 30 versions.");
  });
  it("keeps the last good result and adds the failure when a later check fails", () => {
    const l = live(dep("97", "4be91d0aaaa"));
    const c = gasBarContent({ checking: false, live: l, error: "offline" }, { marks: [mark()], zone: null, noMatch: [] }, "main");
    expect(c.tone).toBe("warn");
    expect(text(c)).toContain("Last check failed: offline");
  });
  it("labels @HEAD as pushed code", () => {
    const l = live(dep("HEAD", "4be91d0aaaa"));
    const c = gasBarContent(view(l), { marks: [mark({ ver: "HEAD", label: "pushed" })], zone: null, noMatch: [] }, "main");
    expect(text(c)).toBe("Pushed code matches 4be91d0 on main.");
  });
});

describe("renderGasBar", () => {
  it("fills the host with tone class, a line per row, and bold/code spans", () => {
    const host = document.createElement("div");
    renderGasBar(host, { tone: "warn", checking: false, lines: [[{ text: "Live: ", kind: "b" }, { text: "4be91d0", kind: "code" }, { text: " ok" }]] });
    expect(host.className).toBe("cd-gas-bar cd-gas-warn");
    expect(host.querySelectorAll(".cd-gas-line")).toHaveLength(1);
    expect(host.querySelector("b")!.textContent).toBe("Live: ");
    expect(host.querySelector("code")!.textContent).toBe("4be91d0");
  });
  it("shows an animated loading bar while checking", () => {
    const host = document.createElement("div");
    renderGasBar(host, { tone: "idle", checking: true, lines: [[{ text: "Checking Apps Script…" }]] });
    expect(host.querySelector(".cd-loading-bar.cd-loading-on")).not.toBeNull();
  });
  it("replaces its old content on every call", () => {
    const host = document.createElement("div");
    renderGasBar(host, { tone: "ok", checking: false, lines: [[{ text: "a" }]] });
    renderGasBar(host, { tone: "ok", checking: false, lines: [[{ text: "b" }]] });
    expect(host.querySelectorAll(".cd-gas-line")).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/views/gas-draw.test.ts test/views/gas-bar.test.ts`
Expected: FAIL (cannot resolve the two modules).

- [ ] **Step 3: Write minimal implementation**

```ts
// src/views/gas-draw.ts
import type { GasMarkers } from "../graph/gas-markers";

const SVG_NS = "http://www.w3.org/2000/svg";
const MARGIN_PX = 30;
const PILL_CHAR_PX = 6.1;
const RING_R = 9;

export interface GasBounds {
  top: number;
  bottom: number;
  left: number;
  right: number;
  headerY: number;
  mainY: number;
}

function el<K extends keyof SVGElementTagNameMap>(parent: Element, tag: K, attrs: Record<string, string | number> = {}, className?: string): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) e.setAttribute(name, String(value));
  if (className) e.setAttribute("class", className);
  parent.appendChild(e);
  return e;
}

/** Hatched band from the newest live marker on main to the right edge: the commits that are not live. Drawn behind main's ticks. */
export function drawGasZone(svg: SVGSVGElement, markers: GasMarkers, b: GasBounds): void {
  const zone = markers.zone;
  if (!zone || zone.x > b.right) return;
  const x = Math.max(zone.x, b.left);
  const g = el(svg, "g", { "pointer-events": "none" }, "cd-gas-zone");
  const defs = el(g, "defs");
  const pattern = el(defs, "pattern", { id: "cd-gas-hatch", width: 8, height: 8, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" });
  el(pattern, "line", { x1: 0, y1: 0, x2: 0, y2: 8 }, "cd-gas-hatch-line");
  el(g, "rect", { x, y: b.top, width: Math.max(b.right - x, 0), height: Math.max(b.bottom - b.top, 0), fill: "url(#cd-gas-hatch)" }, "cd-gas-zone-fill");
  const t = el(g, "text", { x: (x + b.right) / 2, y: b.top + 14, "text-anchor": "middle" }, "cd-gas-zone-text");
  t.textContent = `${zone.notLive} ${zone.notLive === 1 ? "commit" : "commits"} not live`;
}

/** A line, ring and pill per live version, plus a dashed "?" ring for each version that matches no commit. */
export function drawGasMarks(svg: SVGSVGElement, markers: GasMarkers, b: GasBounds): void {
  const g = document.createElementNS(SVG_NS, "g");
  g.setAttribute("class", "cd-gas-marks");
  g.setAttribute("pointer-events", "none");
  for (const m of markers.marks) {
    if (m.x < b.left - MARGIN_PX || m.x > b.right + MARGIN_PX) continue;
    const text = m.ver === "HEAD" ? m.label : `LIVE ${m.label}`;
    const w = text.length * PILL_CHAR_PX + 16;
    const one = el(g, "g", { "data-hash": m.hash }, "cd-gas-mark");
    const title = el(one, "title");
    title.textContent = `${m.label} matches ${m.shortHash}`;
    el(one, "line", { x1: m.x, x2: m.x, y1: b.headerY + 9, y2: b.bottom }, "cd-gas-line");
    el(one, "rect", { x: m.x - w / 2, y: b.headerY - 9, width: w, height: 18, rx: 9 }, "cd-gas-pill");
    const t = el(one, "text", { x: m.x, y: b.headerY + 4, "text-anchor": "middle" }, "cd-gas-pill-text");
    t.textContent = text;
    el(one, "circle", { cx: m.x, cy: m.y, r: RING_R }, "cd-gas-ring");
  }
  markers.noMatch.forEach((n, i) => {
    const cx = b.right - 14 - i * 24;
    const one = el(g, "g", {}, "cd-gas-nomatch-mark");
    el(one, "circle", { cx, cy: b.mainY, r: RING_R }, "cd-gas-nomatch");
    const q = el(one, "text", { x: cx, y: b.mainY + 4, "text-anchor": "middle" }, "cd-gas-nomatch-q");
    q.textContent = "?";
    const t = el(one, "text", { x: cx, y: b.mainY - 16 - i * 12, "text-anchor": "end" }, "cd-gas-nomatch-text");
    t.textContent = `live ${n.label} ≠ any commit`;
  });
  if (!g.firstChild) return;
  svg.insertBefore(g, svg.querySelector("g.cd-ledger-left"));
}
```

```ts
// src/views/gas-bar.ts
import type { GasLive, GasView } from "../gas/types";
import type { GasMarkers } from "../graph/gas-markers";
import { deployLabel } from "../graph/gas-markers";
import { createLoadingBar } from "./loading-bar";

export type GasSeg = { text: string; kind?: "b" | "code" };
export interface GasBarContent {
  tone: "idle" | "ok" | "warn" | "bad";
  checking: boolean;
  lines: GasSeg[][];
}

const MAX_FILES = 4;
const RANK = { idle: 0, ok: 1, warn: 2, bad: 3 } as const;
const b = (text: string): GasSeg => ({ text, kind: "b" });
const code = (text: string): GasSeg => ({ text, kind: "code" });
const t = (text: string): GasSeg => ({ text });

export function gasBarContent(view: GasView, markers: GasMarkers, mainName: string): GasBarContent {
  if (!view.live) {
    if (view.error) return { tone: "bad", checking: false, lines: [[b("Couldn't check Apps Script: "), t(view.error)]] };
    return { tone: "idle", checking: true, lines: [[t("Checking Apps Script…")]] };
  }
  let tone: GasBarContent["tone"] = "ok";
  const raise = (next: GasBarContent["tone"]): void => {
    if (RANK[next] > RANK[tone]) tone = next;
  };
  const lines: GasSeg[][] = [];
  const live: GasLive = view.live;
  for (const project of live.projects) {
    if (project.error) {
      lines.push([b(`${project.name || "Apps Script"}: `), t(`couldn't check. ${project.error}`)]);
      raise("bad");
      continue;
    }
    for (const d of project.deployments) {
      const label = deployLabel(project.name, d);
      if (d.error) {
        lines.push([b(label), t(` couldn't be checked: ${d.error}`)]);
        raise("bad");
        continue;
      }
      if (d.matchHash === null) {
        const shown = d.differing.slice(0, MAX_FILES).join(", ");
        const more = d.differing.length > MAX_FILES ? ` and ${d.differing.length - MAX_FILES} more` : "";
        const tail = d.differing.length > 0 ? ` Differs from the newest commit on ${mainName}: ${shown}${more}.` : "";
        lines.push([b(`${d.ver === "HEAD" ? "Pushed code" : `Live: ${label}`}`), t(` matches no commit.${tail}`)]);
        raise("bad");
        continue;
      }
      const mark = markers.marks.find((m) => m.hash === d.matchHash && m.ver === d.ver && m.label === label);
      const short = d.matchHash.slice(0, 7);
      const head = d.ver === "HEAD" ? "Pushed code" : `Live: ${label}`;
      if (!mark || mark.onMain) {
        if (d.ver === "HEAD") {
          lines.push([b(head), t(" matches "), code(short), t(` on ${mainName}.`)]);
        } else if (mark && mark.notLive > 0) {
          lines.push([b(head), t(" matches "), code(short), t(` on ${mainName}. `), b(`${mark.notLive} ${mark.notLive === 1 ? "commit" : "commits"} on ${mainName} not live yet.`)]);
          raise("warn");
        } else {
          lines.push([b(head), t(" matches "), code(short), t(` on ${mainName}. Up to date.`)]);
        }
      } else {
        lines.push([b(head), t(" matches "), code(short), t(" on "), code(mark.branchName ?? "a branch"), t(`. Not on ${mainName} yet.`)]);
        raise("warn");
      }
    }
    const checked = project.deployments.filter((d) => d.ver !== "HEAD").length;
    if (project.totalVersions > checked) lines.push([t(`Checked the newest ${checked} of ${project.totalVersions} versions.`)]);
  }
  if (view.error) {
    lines.push([t(`Last check failed: ${view.error}`)]);
    raise("warn");
  }
  if (lines.length === 0) return { tone: "idle", checking: false, lines: [[t("No live deployments found.")]] };
  return { tone, checking: false, lines };
}

export function renderGasBar(host: HTMLElement, content: GasBarContent): void {
  host.replaceChildren();
  host.className = `cd-gas-bar cd-gas-${content.tone}`;
  const dot = document.createElement("i");
  dot.className = "cd-gas-dot";
  const body = document.createElement("div");
  body.className = "cd-gas-body";
  for (const segs of content.lines) {
    const line = document.createElement("div");
    line.className = "cd-gas-line-text cd-gas-line";
    for (const seg of segs) {
      const e = document.createElement(seg.kind === "b" ? "b" : seg.kind === "code" ? "code" : "span");
      e.textContent = seg.text;
      line.appendChild(e);
    }
    body.appendChild(line);
  }
  host.append(dot, body);
  if (content.checking) createLoadingBar(host).setLoading(true);
}
```

Note: the text-bar line class is `cd-gas-line-text` (plus `cd-gas-line` for the test); the SVG vertical line class is also `cd-gas-line`, so CSS in Task 8 must scope the SVG one as `svg .cd-gas-line` and the bar one as `.cd-gas-bar .cd-gas-line`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run test/views/gas-draw.test.ts test/views/gas-bar.test.ts && npx tsc --noEmit`
Expected: PASS (9 + 12 tests); tsc clean.

- [ ] **Step 5: Commit**

```bash
git add src/views/gas-draw.ts src/views/gas-bar.ts test/views/gas-draw.test.ts test/views/gas-bar.test.ts
git commit -m "feat: draw the live-version zone and markers, and the text bar under the graph" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Wire into the detail page render

**Files:**
- Modify: `src/views/repo-detail-render.ts` (RepoDetailData ~:27-52, `repoDetailRenderKey` ~:62-84, route bar ~:399-454, `renderGraphContent` ~:823-1000)
- Test: `test/views/repo-detail-render.test.ts`

**Interfaces:**
- Consumes: `GasView` (gas types); `buildGasMarkers` (gas-markers); `drawGasZone`, `drawGasMarks`, `GasBounds` (gas-draw); `gasBarContent`, `renderGasBar` (gas-bar).
- Produces: `RepoDetailData.gas?: GasView`. A `div.cd-gas-bar` under `.cd-route-bar` exists only when `data.gas` is set, and is refilled on every graph redraw.

- [ ] **Step 1: Write the failing tests**

Append inside the existing top-level `describe` of `test/views/repo-detail-render.test.ts` (it already defines `data` and uses `renderRepoDetail(container, data, { onStartClaudeCode, loadFileContent, highlight })`):

```ts
  it("has no Apps Script bar when the repo has no .clasp.json", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, data, { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c });
    expect(container.querySelector(".cd-gas-bar")).toBeNull();
  });

  it("shows a checking bar under the route bar while the first Apps Script check runs", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, { ...data, gas: { checking: true } }, { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c });
    const bar = container.querySelector(".cd-gas-bar")!;
    expect(bar.textContent).toContain("Checking Apps Script…");
    expect(bar.previousElementSibling!.classList.contains("cd-route-bar")).toBe(true);
  });

  it("shows the clasp error when the check failed", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, { ...data, gas: { checking: false, error: "clasp not found. Set its path in plugin settings." } }, { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c });
    expect(container.querySelector(".cd-gas-bar.cd-gas-bad")!.textContent).toContain("clasp not found");
    expect(container.querySelector(".cd-gas-marks")).toBeNull();
  });

  it("re-renders when the Apps Script result changes", async () => {
    const { repoDetailRenderKey } = await import("../../src/views/repo-detail-render");
    expect(repoDetailRenderKey({ ...data, gas: { checking: true } })).not.toBe(repoDetailRenderKey({ ...data, gas: { checking: false, error: "x" } }));
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/views/repo-detail-render.test.ts`
Expected: FAIL (the bar is never created; `gas` is not a known field).

- [ ] **Step 3: Implement**

1. Imports at the top of `src/views/repo-detail-render.ts`:
   ```ts
   import type { GasView } from "../gas/types";
   import { buildGasMarkers } from "../graph/gas-markers";
   import { drawGasZone, drawGasMarks, type GasBounds } from "./gas-draw";
   import { gasBarContent, renderGasBar } from "./gas-bar";
   ```
2. In `RepoDetailData` add after `branchSync?`:
   ```ts
   /** Apps Script live-version check. Absent when the repo has no .clasp.json. */
   gas?: GasView;
   ```
3. In `repoDetailRenderKey` add `gas: data.gas,` to the JSON object.
4. Right after `showRoute(null);` (the line after the route bar function), add:
   ```ts
   // Apps Script: only for repos that deploy there. Always present for them, so the height never changes.
   const gasBar = data.gas ? document.createElement("div") : null;
   if (gasBar) graphContainer.appendChild(gasBar);
   ```
5. In `renderGraphContent`, immediately before the `drawTrackScene(svg, ...)` call, add:
   ```ts
   const gasMarkers = buildGasMarkers({ scene: ledgerScene, ledger, graph: data.graph, live: data.gas?.live });
   const gasBounds: GasBounds = {
     top: ledgerScene.rows[0].top,
     bottom: ledgerScene.bottom,
     left: graphLeftPx,
     right: containerWidth - graphRightPx,
     headerY: ledgerScene.headerY,
     mainY: ledgerScene.rows[0].y,
   };
   drawGasZone(svg, gasMarkers, gasBounds);
   if (gasBar && data.gas) renderGasBar(gasBar, gasBarContent(data.gas, gasMarkers, ledger.mainName));
   ```
   and immediately after the `drawLedger(...)` call (before `pinColumns();`) add:
   ```ts
   drawGasMarks(svg, gasMarkers, gasBounds);
   ```
   If a variable name differs (`graphLeftPx`, `graphRightPx`, `containerWidth`, `ledgerScene`, `ledger`), use the names already in scope at that point in the function; they are all used by the `drawLedger` call there.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run test/views/repo-detail-render.test.ts && npx tsc --noEmit && npm test`
Expected: PASS everywhere, no existing test broken.

- [ ] **Step 5: Commit**

```bash
git add src/views/repo-detail-render.ts test/views/repo-detail-render.test.ts
git commit -m "feat: show the live Apps Script version on the ledger and in a text bar" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Background check, settings, styles

**Files:**
- Modify: `src/settings.ts`
- Modify: `src/main.ts`
- Modify: `src/views/repo-detail-view.ts` (constructor ~:73, fields ~:49-63, `renderIfChanged` ~:135, `refresh` ~:239-240)
- Modify: `styles.css`
- Test: `test/settings.test.ts` (create)

**Interfaces:**
- Consumes: `findGasProjects`, `createClasp`, `checkGasLive`, `orderCandidates`, `GasCache`, `GasView`.
- Produces: settings `claspPath: string` (default `""`) and `gasCache: GasCache` (default `{}`); `RepoDetailView` constructor's 4th argument `gas?: GasHooks` with
  ```ts
  export interface GasHooks { getClaspPath(): string; getCache(): GasCache; saveCache(cache: GasCache): void }
  ```

- [ ] **Step 1: Write the failing test**

```ts
// test/settings.test.ts
import { describe, it, expect } from "vitest";
import { DEFAULT_SETTINGS } from "../src/settings";

describe("DEFAULT_SETTINGS", () => {
  it("has an empty clasp path (auto-detect) and an empty Apps Script cache", () => {
    expect(DEFAULT_SETTINGS.claspPath).toBe("");
    expect(DEFAULT_SETTINGS.gasCache).toEqual({});
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/settings.test.ts`
Expected: FAIL (`claspPath` undefined).

- [ ] **Step 3: Implement**

1. `src/settings.ts`: import `type { GasCache } from "./gas/types"`; add to the interface
   ```ts
   /** Path to the clasp binary; blank means look it up in a login shell. */
   claspPath: string;
   /** Hash maps of live Apps Script versions, by scriptId then version. Versions never change, so this is safe to keep. */
   gasCache: GasCache;
   ```
   and to `DEFAULT_SETTINGS`: `claspPath: "",` and `gasCache: {},`.
   Because `loadSettings` uses a shallow `Object.assign`, `gasCache` from saved data replaces the default object, which is what we want; a fresh install gets a fresh `{}` only if `DEFAULT_SETTINGS.gasCache` is not shared: change `loadSettings` in `main.ts` to
   ```ts
   const saved = (await this.loadData()) ?? {};
   this.settings = { ...DEFAULT_SETTINGS, ...saved, hiddenRepos: saved.hiddenRepos ?? [], gasCache: saved.gasCache ?? {} };
   ```
2. `src/main.ts`: in the `registerView(REPO_DETAIL_VIEW_TYPE, ...)` factory pass a 4th argument:
   ```ts
   {
     getClaspPath: () => this.settings.claspPath,
     getCache: () => this.settings.gasCache,
     saveCache: (cache) => {
       this.settings.gasCache = cache;
       void this.saveSettings();
     },
   }
   ```
   and in the settings tab `display()` add after the GitHub token setting:
   ```ts
   new Setting(this.containerEl)
     .setName("clasp path")
     .setDesc("Where the clasp command lives, used to show which commit is live in Google Apps Script. Leave blank to find it automatically.")
     .addText((text) =>
       text.setPlaceholder("/Users/you/.nvm/versions/node/v22/bin/clasp").setValue(this.plugin.settings.claspPath).onChange(async (value) => {
         this.plugin.settings.claspPath = value.trim();
         await this.plugin.saveSettings();
       })
     );
   ```
3. `src/views/repo-detail-view.ts`:
   - imports: `import { findGasProjects } from "../gas/gas-projects"; import { createClasp } from "../gas/clasp"; import { checkGasLive, orderCandidates } from "../gas/gas-live"; import type { GasCache, GasProject, GasView } from "../gas/types";`
   - export `GasHooks` (above) and a constant `const GAS_INTERVAL_MS = 5 * 60 * 1000;`
   - constructor becomes `constructor(leaf, githubToken, private onHideRepo?: ..., private gasHooks?: GasHooks)`.
   - fields: `private gasView: GasView | undefined; private gasProjects: GasProject[] | null = null; private isCheckingGas = false; private lastGasCheckAt = 0;`
   - in `renderIfChanged`, merge the gas field: where it builds `withNow`, make it `{ ...payload, gas: this.gasView, now: Date.now() }`. Read the method first and keep its existing key/skip logic.
   - in `refresh`, next to `void this.refreshGithubStatus(graph);` add `void this.refreshGas(graph);`
   - new methods:
     ```ts
     private rerender(): void {
       if (this.lastLocalData && !this.isClosed) {
         this.renderIfChanged({ ...this.lastLocalData, githubStatus: this.githubStatus, githubSyncStatus: this.githubSyncStatus });
       }
     }

     // Fire-and-forget like the GitHub fetch: never holds `isRefreshing`. Stamped before the call so a failing
     // clasp is retried on the interval, not on every 15s poll. Only the FIRST check shows "Checking…" (a re-render
     // resets zoom and scroll, so later checks re-render only if the result changed).
     private async refreshGas(graph: CommitGraph): Promise<void> {
       if (!this.gasHooks || this.isCheckingGas || this.isClosed) return;
       if (Date.now() - this.lastGasCheckAt < GAS_INTERVAL_MS) return;
       this.isCheckingGas = true;
       this.lastGasCheckAt = Date.now();
       try {
         if (this.gasProjects === null) this.gasProjects = await findGasProjects(this.repoPath);
         if (this.gasProjects.length === 0) return;
         if (!this.gasView) {
           this.gasView = { checking: true };
           this.rerender();
         }
         const trunk = graph.commits.filter((c) => c.lane === 0).sort((a, b) => Date.parse(b.authorDate) - Date.parse(a.authorDate))[0];
         const live = await checkGasLive({
           repoPath: this.repoPath,
           projects: this.gasProjects,
           candidates: orderCandidates(graph.commits),
           trunkTip: trunk?.hash ?? null,
           cache: this.gasHooks.getCache(),
           api: createClasp(() => this.gasHooks!.getClaspPath()),
           onCache: (cache) => this.gasHooks!.saveCache(cache),
         });
         this.gasView = { checking: false, live };
       } catch (err) {
         this.gasView = { checking: false, ...(this.gasView?.live ? { live: this.gasView.live } : {}), error: (err as Error).message };
       } finally {
         this.isCheckingGas = false;
       }
       this.rerender();
     }
     ```
     Note the early `return` when there are no projects is inside `try`, so `finally` still clears the flag, and the final `this.rerender()` is skipped (nothing changed).
4. `styles.css`, append:
   ```css
   /* ---------- live Apps Script version ---------- */
   .cd-gas-bar { display: flex; gap: 10px; align-items: flex-start; flex-shrink: 0; padding: 8px 2px; font-size: 12px; line-height: 1.5; position: relative; }
   .cd-gas-bar .cd-loading-bar { position: absolute; left: 0; right: 0; top: 0; }
   .cd-gas-dot { flex: none; width: 9px; height: 9px; border-radius: 50%; margin-top: 5px; background: var(--text-faint); }
   .cd-gas-ok .cd-gas-dot { background: var(--color-green); }
   .cd-gas-warn .cd-gas-dot { background: var(--color-orange); }
   .cd-gas-bad .cd-gas-dot { background: var(--color-red); }
   .cd-gas-idle { color: var(--text-muted); }
   .cd-gas-bar code { font-family: var(--font-monospace); font-size: 11px; }
   .cd-gas-bar .cd-gas-line { margin: 0; }
   .cd-graph-svg line.cd-gas-hatch-line { stroke: var(--color-orange); stroke-width: 2; stroke-opacity: 0.35; }
   .cd-graph-svg text.cd-gas-zone-text { fill: var(--color-orange); font-size: 11px; font-weight: 600; }
   .cd-graph-svg line.cd-gas-line { stroke: var(--color-green); stroke-width: 1.6; }
   .cd-graph-svg rect.cd-gas-pill { fill: var(--color-green); }
   .cd-graph-svg text.cd-gas-pill-text { fill: var(--background-primary); font-size: 10.5px; font-weight: 600; font-family: var(--font-monospace); }
   .cd-graph-svg circle.cd-gas-ring { fill: none; stroke: var(--color-green); stroke-width: 2.2; }
   .cd-graph-svg circle.cd-gas-nomatch { fill: var(--background-primary); stroke: var(--color-red); stroke-width: 2; stroke-dasharray: 3 3; }
   .cd-graph-svg text.cd-gas-nomatch-q { fill: var(--color-red); font-weight: 700; }
   .cd-graph-svg text.cd-gas-nomatch-text { fill: var(--color-red); font-size: 10.5px; font-weight: 600; font-family: var(--font-monospace); }
   ```
   Check `test/styles.test.ts` and `test/views/styles-contract.test.ts` still pass; if a contract test lists required classes, add the new ones there only if the test is meant to enumerate all `cd-` classes used by drawing code.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run test/settings.test.ts && npx tsc --noEmit && npm test`
Expected: all PASS, tsc clean.

- [ ] **Step 5: Commit**

```bash
git add src/settings.ts src/main.ts src/views/repo-detail-view.ts styles.css test/settings.test.ts
git commit -m "feat: check the live Apps Script version in the background and style the marker" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Verify against a real repo, build, merge

**Files:** none new (the scratch script lives in the scratchpad, not the repo).

- [ ] **Step 1: Real-repo check of the matcher (read-only)**

From the worktree, with a scratch script outside the repo that imports `findGasProjects`, `createClasp`, `checkGasLive`, `orderCandidates` (run with `npx tsx` if present, else `npx vitest` with a throwaway test file in the scratchpad), run `checkGasLive` against `~/dev/Coding/Library Cart Checkout` (a plain `rootDir ""` repo) using `git log --all --format='%H %aI'` for candidates (lane 0 for commits on `main`). Expected: at least the `@HEAD`/latest version resolves to either a commit hash or "matches no commit" with a file list; no exception. Record what it printed. If every version is "no match" for a repo whose last push was committed, line endings are the likely cause: hash after converting `\r\n` to `\n` and re-run; add a test in `test/gas/gas-match.test.ts` for the change.

- [ ] **Step 2: Full verification**

Run: `npx tsc --noEmit && npm test`
Expected: PASS, no failures.

- [ ] **Step 3: Merge, build, clean up**

From the main checkout: `git merge --no-ff worktree-<name> -m "Merge: live Apps Script version marker" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"`, `npm run build`, `npx tsc --noEmit`, `npm test`, `git worktree remove .claude/worktrees/<name>`, `git branch -d worktree-<name>`.

- [ ] **Step 4: Hand over for the user's check**

The plugin must be reloaded by the user. Ask them to open `Library Cart Checkout` and `hcs-custom-forms`, and confirm: the text bar appears under the route bar; the teal marker and ring sit on the right commit; behind-main repos show the hatched zone; the monorepo apps may show "matches no commit" (see the spec's Risks) with the differing file names.

---

## Self-Review

**Spec coverage:** discovery of root and `apps/*` projects (Task 1); clasp resolution, deployments, pull in a temp dir, read-only, PATH for nvm (Task 2); blob-hash matching, `.gs`/`.js`, extra files ignored, newest-first 500 cap, no-match diff (Task 3); per-version cache, `@HEAD` uncached, 12-version cap, parallel 2, per-version and per-project errors, main-first candidate order (Task 4); marker, zone, branch rows, several versions, no-match (Task 5); drawing, layer order, clamping, pill labels, text bar for all five situations plus loading and error states (Task 6); `RepoDetailData`, render key, bar under the route bar only for GAS repos (Task 7); 5-minute throttle, first-check-only "Checking…", settings `claspPath` and `gasCache`, styles (Task 8); real-repo check, line-ending fallback, user check (Task 9). Out-of-scope items (dates, card badge, styles A/C) are not built.

**Placeholder scan:** no TBD/TODO; every code step has code. Task 7 and 8 edits to existing files give exact lines to add and say to read the surrounding method first because line numbers drift.

**Type consistency:** `GasProject.gitPrefix`, `GasDeploymentResult`, `GasView`, `GasMarkers`, `GasBounds`, `GasHooks`, `ClaspApi` and `CheckOptions` are defined once and used with the same names in later tasks. `deployLabel` is defined in Task 5 and used in Task 6. CSS class `cd-gas-line` is shared by the SVG line and the bar line on purpose; Task 8's CSS scopes them by ancestor.
