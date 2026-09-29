# Coding Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Coding Dashboard Obsidian plugin — a dashboard of repos/worktrees under `~/dev/Coding` with Claude Code activity badges, and a per-repo detail view with a branch-lane commit graph, a read-only file viewer, and a "Start Claude Code" action.

**Architecture:** Standard Obsidian desktop plugin (esbuild-bundled). All git/filesystem/process logic lives in plain TypeScript modules with no Obsidian dependency, unit-tested directly. Two thin `ItemView` wrappers (dashboard, repo detail) call those modules and hand the result to pure DOM-rendering functions, which are themselves unit-tested with `happy-dom` by passing in fake callbacks — no Obsidian runtime needed for any of the logic or rendering tests, only for final manual verification.

**Tech Stack:** TypeScript, esbuild, Obsidian Plugin API, Node `fs`/`child_process` (Electron desktop only), `highlight.js`, Vitest + `happy-dom`.

**Spec:** `docs/superpowers/specs/2026-09-28-coding-dashboard-design.md`

## Global Constraints

- Desktop-only plugin (`isDesktopOnly: true` in `manifest.json`) — it shells out to `git`/`osascript` and reads the filesystem directly.
- Scope is fixed to repos directly under the vault root (`~/dev/Coding`); no configurable scan path in V1.
- Read-only: the plugin never writes to a repo's working tree or `.git` (no commits, no checkouts, no file edits).
- All external processes launched via `child_process.execFile` (or an injected async equivalent), never `exec` — arguments passed as an array, never shell-interpolated.
- V1 has no GitHub/network calls; CI/PR data is out of scope until V2.
- Dashboard poll interval defaults to 15s, configurable in settings.

## Review Focus

- Repo whose current worktree is in detached HEAD (no branch) — must render a fallback label (short hash), never crash or show "null".
- Freshly `git init`'d repo with zero commits ("unborn branch") — scan must not throw; shows an empty/idle state, not an "unavailable" error.
- Non-repo folder in the vault root (e.g. a plain notes folder, or `.obsidian`) — must be silently skipped, never listed as a broken repo.
- Selecting a binary file in the file viewer — must show a clear "can't preview" message, never garbled bytes or a thrown exception.
- `osascript`/Terminal.app Automation permission denied when starting Claude Code — must surface a visible error in the UI, never fail silently.

---

## File Structure

```
manifest.json               Obsidian plugin manifest (isDesktopOnly: true)
package.json / tsconfig.json / esbuild.config.mjs / vitest.config.ts
styles.css                   plugin styles (loaded automatically by Obsidian)
src/
  types.ts                   shared types used across modules
  scanner/
    repo-scanner.ts          list repos + worktrees under vault root
    git-log.ts                commit log, origin/ahead-behind, branch tips, trunk pick
    session-status.ts         repo path -> Claude Code activity level
    file-tree.ts               recursive file listing, ignore patterns
    file-content.ts            binary detection + safe file read
  graph/
    build-graph.ts             lane assignment from commits + branch tips
    layout-graph.ts             lane/x index -> pixel position
  actions/
    claude-launcher.ts          "Start Claude Code" (osascript into Terminal.app)
  views/
    dashboard-render.ts          pure DOM render: card grid
    repo-detail-render.ts        pure DOM render: graph + file tree + viewer
    dashboard-view.ts            ItemView wrapper: polling, wiring
    repo-detail-view.ts          ItemView wrapper: wiring
  settings.ts                    poll interval setting
  main.ts                        plugin entry: registers views, ribbon icon, settings
test/
  (mirrors src/, one *.test.ts per module above except main.ts/views' ItemView wrappers)
```

---

### Task 1: Project scaffold

**Files:**
- Create: `manifest.json`, `package.json`, `tsconfig.json`, `esbuild.config.mjs`, `vitest.config.ts`, `.gitignore`

**Interfaces:**
- Produces: a buildable, testable empty project (`npm run build` → `main.js`; `npm test` → passes with zero test files).

- [ ] **Step 1: Write `manifest.json`**

```json
{
  "id": "coding-dashboard",
  "name": "Coding Dashboard",
  "version": "0.1.0",
  "minAppVersion": "1.4.0",
  "description": "Visual dashboard of your repos, worktrees, and Claude Code agent activity, with a per-repo commit graph and file viewer.",
  "author": "Josiah Crouch",
  "isDesktopOnly": true
}
```

- [ ] **Step 2: Write `package.json`**

```json
{
  "name": "coding-dashboard",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "build": "node esbuild.config.mjs production",
    "dev": "node esbuild.config.mjs",
    "test": "vitest run"
  },
  "devDependencies": {
    "@types/node": "^20.0.0",
    "esbuild": "^0.20.0",
    "happy-dom": "^13.0.0",
    "highlight.js": "^11.9.0",
    "obsidian": "latest",
    "typescript": "^5.4.0",
    "vitest": "^1.4.0"
  }
}
```

- [ ] **Step 3: Write `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2020",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "lib": ["ES2020", "DOM"],
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "types": ["node"]
  },
  "include": ["src"]
}
```

- [ ] **Step 4: Write `esbuild.config.mjs`**

```js
import esbuild from "esbuild";
import process from "node:process";

const production = process.argv[2] === "production";

const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "node:fs",
    "node:fs/promises",
    "node:child_process",
    "node:path",
    "node:os",
    "node:util",
  ],
  format: "cjs",
  target: "es2020",
  platform: "node",
  outfile: "main.js",
  sourcemap: production ? false : "inline",
  minify: production,
});

if (production) {
  await context.rebuild();
  process.exit(0);
} else {
  await context.watch();
}
```

- [ ] **Step 5: Write `vitest.config.ts`**

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "happy-dom",
    passWithNoTests: true,
  },
});
```

- [ ] **Step 6: Write `.gitignore`**

```
node_modules/
main.js
*.js.map
```

- [ ] **Step 7: Install and verify**

Run: `npm install`
Run: `npm test`
Expected: passes (0 test files, exit 0 — `passWithNoTests` covers this)

Run: `mkdir -p src && echo "console.log('scaffold ok');" > src/main.ts && npm run build`
Expected: `main.js` is created. Then delete the placeholder: `rm src/main.ts` (Task 10 writes the real one).

- [ ] **Step 8: Commit**

```bash
git add manifest.json package.json tsconfig.json esbuild.config.mjs vitest.config.ts .gitignore package-lock.json
git commit -m "chore: scaffold Obsidian plugin project"
```

---

### Task 2: `types.ts` + `repo-scanner.ts`

**Files:**
- Create: `src/types.ts`
- Create: `src/scanner/repo-scanner.ts`
- Test: `test/scanner/repo-scanner.test.ts`

**Interfaces:**
- Produces: `WorktreeInfo`, `RepoSummary`, `CommitInfo`, `BranchTip` (types, used by every later scanner/graph task); `listRepos(vaultRoot: string): Promise<{name: string; path: string}[]>`; `listWorktrees(repoPath: string): Promise<RawWorktree[]>` where `RawWorktree = {path: string; branch: string | null}`.

- [ ] **Step 1: Write `src/types.ts`**

```ts
export interface WorktreeInfo {
  path: string;
  branch: string | null; // null when detached
  isMain: boolean;
  lastCommitHash: string;
  lastCommitMessage: string;
  lastCommitDate: string; // ISO 8601
}

export type ActivityLevel = "active" | "recent" | "idle";

export interface RepoSummary {
  name: string;
  path: string;
  worktrees: WorktreeInfo[];
  activity: ActivityLevel;
}

export interface CommitInfo {
  hash: string;
  parents: string[];
  refs: string[];
  message: string;
  authorDate: string; // ISO 8601
}

export interface BranchTip {
  name: string;
  tipHash: string;
}

export interface GraphLane {
  index: number;
  branchName: string;
  merged: boolean;
  branchPointHash: string | null;
  mergeCommitHash: string | null;
}

export interface GraphCommit {
  hash: string;
  message: string;
  authorDate: string;
  lane: number;
  x: number;
  isMerge: boolean;
}

export interface CommitGraph {
  lanes: GraphLane[];
  commits: GraphCommit[];
}

export interface FileTreeNode {
  name: string;
  path: string;
  relativePath: string;
  isDirectory: boolean;
  children?: FileTreeNode[];
}
```

- [ ] **Step 2: Write the failing test for `repo-scanner.ts`**

```ts
// test/scanner/repo-scanner.test.ts
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { listRepos, listWorktrees } from "../../src/scanner/repo-scanner";

const execFileAsync = promisify(execFile);

describe("repo-scanner", () => {
  let vaultRoot: string;
  let repoPath: string;

  beforeAll(async () => {
    vaultRoot = await mkdtemp(join(tmpdir(), "coding-dashboard-vault-"));
    repoPath = join(vaultRoot, "sample-repo");
    await mkdir(repoPath);
    await execFileAsync("git", ["init", "-q"], { cwd: repoPath });
    await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: repoPath });
    await execFileAsync("git", ["config", "user.name", "Test"], { cwd: repoPath });
    await execFileAsync("git", ["commit", "--allow-empty", "-q", "-m", "init"], { cwd: repoPath });
    await mkdir(join(vaultRoot, "not-a-repo"));
  });

  afterAll(async () => {
    await rm(vaultRoot, { recursive: true, force: true });
  });

  it("lists only directories containing .git", async () => {
    const repos = await listRepos(vaultRoot);
    expect(repos).toEqual([{ name: "sample-repo", path: repoPath }]);
  });

  it("lists the main worktree with its branch", async () => {
    const worktrees = await listWorktrees(repoPath);
    expect(worktrees).toHaveLength(1);
    expect(worktrees[0].path).toBe(repoPath);
    expect(worktrees[0].branch).toMatch(/^(main|master)$/);
  });

  it("reports branch as null for a detached-HEAD worktree", async () => {
    const detachedPath = join(vaultRoot, "detached-checkout");
    await execFileAsync("git", ["worktree", "add", "--detach", detachedPath], { cwd: repoPath });
    const worktrees = await listWorktrees(repoPath);
    const detached = worktrees.find((w) => w.path === detachedPath);
    expect(detached?.branch).toBeNull();
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `src/scanner/repo-scanner.ts` does not exist

- [ ] **Step 4: Write `src/scanner/repo-scanner.ts`**

```ts
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface RawWorktree {
  path: string;
  branch: string | null;
}

export async function listRepos(vaultRoot: string): Promise<{ name: string; path: string }[]> {
  const entries = await readdir(vaultRoot, { withFileTypes: true });
  const repos: { name: string; path: string }[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const repoPath = join(vaultRoot, entry.name);
    try {
      await stat(join(repoPath, ".git"));
      repos.push({ name: entry.name, path: repoPath });
    } catch {
      // not a git repo, skip
    }
  }
  return repos;
}

export async function listWorktrees(repoPath: string): Promise<RawWorktree[]> {
  const { stdout } = await execFileAsync("git", ["worktree", "list", "--porcelain"], {
    cwd: repoPath,
  });
  const worktrees: RawWorktree[] = [];
  let current: Partial<RawWorktree> | null = null;
  for (const line of stdout.split("\n")) {
    if (line.startsWith("worktree ")) {
      if (current?.path) worktrees.push(current as RawWorktree);
      current = { path: line.slice("worktree ".length), branch: null };
    } else if (line.startsWith("branch ") && current) {
      current.branch = line.slice("branch ".length).replace("refs/heads/", "");
    }
  }
  if (current?.path) worktrees.push(current as RawWorktree);
  return worktrees;
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test`
Expected: PASS (3 tests)

- [ ] **Step 6: Commit**

```bash
git add src/types.ts src/scanner/repo-scanner.ts test/scanner/repo-scanner.test.ts
git commit -m "feat: scan vault root for repos and worktrees"
```

---

### Task 3: `git-log.ts`

**Files:**
- Create: `src/scanner/git-log.ts`
- Test: `test/scanner/git-log.test.ts`

**Interfaces:**
- Consumes: `CommitInfo`, `BranchTip` from `src/types.ts`
- Produces: `getCommitLog(worktreePath: string): Promise<CommitInfo[]>`; `getOriginStatus(worktreePath: string): Promise<{branch: string; ahead: number; behind: number; hasUpstream: boolean}>`; `getBranchTips(worktreePath: string): Promise<BranchTip[]>`; `pickTrunkBranch(branchTips: BranchTip[]): string`

- [ ] **Step 1: Write the failing tests**

```ts
// test/scanner/git-log.test.ts
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getCommitLog, getOriginStatus, pickTrunkBranch } from "../../src/scanner/git-log";

const execFileAsync = promisify(execFile);

describe("git-log", () => {
  let root: string;
  let repoPath: string;
  let originPath: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "coding-dashboard-git-"));
    originPath = join(root, "origin.git");
    repoPath = join(root, "repo");
    await execFileAsync("git", ["init", "-q", "--bare", originPath]);
    await mkdir(repoPath);
    await execFileAsync("git", ["init", "-q"], { cwd: repoPath });
    await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: repoPath });
    await execFileAsync("git", ["config", "user.name", "Test"], { cwd: repoPath });
    await execFileAsync("git", ["remote", "add", "origin", originPath], { cwd: repoPath });
    await execFileAsync("git", ["commit", "--allow-empty", "-q", "-m", "first"], { cwd: repoPath });
    await execFileAsync("git", ["push", "-q", "-u", "origin", "HEAD:main"], { cwd: repoPath });
    await execFileAsync("git", ["commit", "--allow-empty", "-q", "-m", "second"], { cwd: repoPath });
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("parses commit log newest first with hash/parents/message", async () => {
    const commits = await getCommitLog(repoPath);
    expect(commits).toHaveLength(2);
    expect(commits[0].message).toBe("second");
    expect(commits[0].parents).toEqual([commits[1].hash]);
    expect(commits[1].parents).toEqual([]);
  });

  it("reports ahead count against origin", async () => {
    const status = await getOriginStatus(repoPath);
    expect(status.hasUpstream).toBe(true);
    expect(status.ahead).toBe(1);
    expect(status.behind).toBe(0);
  });

  it("handles a freshly initialized repo with no commits without throwing", async () => {
    const emptyRepo = join(root, "empty");
    await mkdir(emptyRepo);
    await execFileAsync("git", ["init", "-q"], { cwd: emptyRepo });
    const commits = await getCommitLog(emptyRepo);
    expect(commits).toEqual([]);
    const status = await getOriginStatus(emptyRepo);
    expect(status.hasUpstream).toBe(false);
    expect(status.ahead).toBe(0);
  });
});

describe("pickTrunkBranch", () => {
  it("prefers main", () => {
    expect(
      pickTrunkBranch([
        { name: "develop", tipHash: "a" },
        { name: "main", tipHash: "b" },
      ])
    ).toBe("main");
  });

  it("falls back to master when there is no main", () => {
    expect(
      pickTrunkBranch([
        { name: "master", tipHash: "a" },
        { name: "feature", tipHash: "b" },
      ])
    ).toBe("master");
  });

  it("falls back to the alphabetically first branch otherwise", () => {
    expect(
      pickTrunkBranch([
        { name: "zeta", tipHash: "a" },
        { name: "alpha", tipHash: "b" },
      ])
    ).toBe("alpha");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `src/scanner/git-log.ts` does not exist

- [ ] **Step 3: Write `src/scanner/git-log.ts`**

```ts
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { CommitInfo, BranchTip } from "../types";

const execFileAsync = promisify(execFile);

export async function getCommitLog(worktreePath: string): Promise<CommitInfo[]> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(
      "git",
      ["log", "--all", "--topo-order", "--format=%H%x1f%P%x1f%D%x1f%s%x1f%aI"],
      { cwd: worktreePath }
    ));
  } catch {
    return [];
  }
  return stdout
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => {
      const [hash, parents, refs, message, authorDate] = line.split("\x1f");
      return {
        hash,
        parents: parents ? parents.split(" ").filter(Boolean) : [],
        refs: refs ? refs.split(", ").filter(Boolean) : [],
        message,
        authorDate,
      };
    });
}

export interface OriginStatus {
  branch: string;
  ahead: number;
  behind: number;
  hasUpstream: boolean;
}

export async function getOriginStatus(worktreePath: string): Promise<OriginStatus> {
  const { stdout } = await execFileAsync("git", ["status", "-sb", "--porcelain=v1"], {
    cwd: worktreePath,
  });
  const headerLine = stdout.split("\n")[0] ?? "";

  const unbornMatch = headerLine.match(/^## No commits yet on (\S+)/);
  if (unbornMatch) {
    return { branch: unbornMatch[1], ahead: 0, behind: 0, hasUpstream: false };
  }

  const branchMatch = headerLine.match(/^## ([^.\s]+)/);
  const branch = branchMatch ? branchMatch[1] : "HEAD";
  const hasUpstream = headerLine.includes("...");
  const aheadMatch = headerLine.match(/ahead (\d+)/);
  const behindMatch = headerLine.match(/behind (\d+)/);
  return {
    branch,
    ahead: aheadMatch ? parseInt(aheadMatch[1], 10) : 0,
    behind: behindMatch ? parseInt(behindMatch[1], 10) : 0,
    hasUpstream,
  };
}

export async function getBranchTips(worktreePath: string): Promise<BranchTip[]> {
  const { stdout } = await execFileAsync(
    "git",
    ["for-each-ref", "--format=%(refname:short)|%(objectname)", "refs/heads"],
    { cwd: worktreePath }
  );
  return stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [name, tipHash] = line.split("|");
      return { name, tipHash };
    });
}

export function pickTrunkBranch(branchTips: BranchTip[]): string {
  const names = branchTips.map((b) => b.name);
  if (names.includes("main")) return "main";
  if (names.includes("master")) return "master";
  return [...names].sort()[0] ?? "main";
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/scanner/git-log.ts test/scanner/git-log.test.ts
git commit -m "feat: parse commit log, origin status, and branch tips"
```

---

### Task 4: `session-status.ts`

**Files:**
- Create: `src/scanner/session-status.ts`
- Test: `test/scanner/session-status.test.ts`

**Interfaces:**
- Consumes: `ActivityLevel` from `src/types.ts`
- Produces: `encodeProjectPath(repoPath: string): string`; `getActivityLevel(repoPath: string, claudeProjectsRoot: string, now?: number): Promise<ActivityLevel>`

- [ ] **Step 1: Write the failing tests**

```ts
// test/scanner/session-status.test.ts
import { describe, it, expect } from "vitest";
import { mkdtemp, rm, mkdir, writeFile, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeProjectPath, getActivityLevel } from "../../src/scanner/session-status";

async function withProjectDir(
  repoPath: string,
  setup: (dir: string) => Promise<void>
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "coding-dashboard-sessions-"));
  const dir = join(root, encodeProjectPath(repoPath));
  await mkdir(dir, { recursive: true });
  await setup(dir);
  return root;
}

describe("session-status", () => {
  const repoPath = "/Users/test/dev/Coding/sample-repo";

  it("classifies active when the newest jsonl mtime is under 5 minutes old", async () => {
    const now = Date.now();
    const root = await withProjectDir(repoPath, async (dir) => {
      const file = join(dir, "session.jsonl");
      await writeFile(file, "{}");
      await utimes(file, new Date(now - 60_000), new Date(now - 60_000));
    });
    expect(await getActivityLevel(repoPath, root, now)).toBe("active");
    await rm(root, { recursive: true, force: true });
  });

  it("classifies recent when the newest jsonl mtime is under 1 hour old", async () => {
    const now = Date.now();
    const root = await withProjectDir(repoPath, async (dir) => {
      const file = join(dir, "session.jsonl");
      await writeFile(file, "{}");
      await utimes(file, new Date(now - 20 * 60_000), new Date(now - 20 * 60_000));
    });
    expect(await getActivityLevel(repoPath, root, now)).toBe("recent");
    await rm(root, { recursive: true, force: true });
  });

  it("classifies idle when the newest jsonl mtime is over 1 hour old", async () => {
    const now = Date.now();
    const root = await withProjectDir(repoPath, async (dir) => {
      const file = join(dir, "session.jsonl");
      await writeFile(file, "{}");
      await utimes(file, new Date(now - 2 * 60 * 60_000), new Date(now - 2 * 60 * 60_000));
    });
    expect(await getActivityLevel(repoPath, root, now)).toBe("idle");
    await rm(root, { recursive: true, force: true });
  });

  it("classifies idle when no project directory exists for the repo", async () => {
    const root = await mkdtemp(join(tmpdir(), "coding-dashboard-sessions-"));
    expect(await getActivityLevel(repoPath, root)).toBe("idle");
    await rm(root, { recursive: true, force: true });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `src/scanner/session-status.ts` does not exist

- [ ] **Step 3: Write `src/scanner/session-status.ts`**

```ts
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { ActivityLevel } from "../types";

export function encodeProjectPath(repoPath: string): string {
  return repoPath.replace(/\//g, "-");
}

const ACTIVE_THRESHOLD_MS = 5 * 60 * 1000;
const RECENT_THRESHOLD_MS = 60 * 60 * 1000;

export async function getActivityLevel(
  repoPath: string,
  claudeProjectsRoot: string,
  now: number = Date.now()
): Promise<ActivityLevel> {
  const projectDir = join(claudeProjectsRoot, encodeProjectPath(repoPath));
  let entries: string[];
  try {
    entries = (await readdir(projectDir)).filter((f) => f.endsWith(".jsonl"));
  } catch {
    return "idle";
  }
  if (entries.length === 0) return "idle";

  let newestMtime = 0;
  for (const file of entries) {
    const s = await stat(join(projectDir, file));
    if (s.mtimeMs > newestMtime) newestMtime = s.mtimeMs;
  }
  const ageMs = now - newestMtime;
  if (ageMs < ACTIVE_THRESHOLD_MS) return "active";
  if (ageMs < RECENT_THRESHOLD_MS) return "recent";
  return "idle";
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/scanner/session-status.ts test/scanner/session-status.test.ts
git commit -m "feat: classify repo activity level from Claude Code session files"
```

---

### Task 5: `claude-launcher.ts`

**Files:**
- Create: `src/actions/claude-launcher.ts`
- Test: `test/actions/claude-launcher.test.ts`

**Interfaces:**
- Produces: `shellQuote(value: string): string`; `buildStartClaudeCodeScript(repoPath: string): string`; `type ExecFileAsync = (command: string, args: string[]) => Promise<{stdout: string; stderr: string}>`; `startClaudeCode(repoPath: string, exec: ExecFileAsync): Promise<void>`

- [ ] **Step 1: Write the failing tests**

```ts
// test/actions/claude-launcher.test.ts
import { describe, it, expect } from "vitest";
import {
  shellQuote,
  buildStartClaudeCodeScript,
  startClaudeCode,
  type ExecFileAsync,
} from "../../src/actions/claude-launcher";

describe("claude-launcher", () => {
  it("shell-quotes a plain path", () => {
    expect(shellQuote("/Users/josiahcrouch/dev/Coding/sample-repo")).toBe(
      "'/Users/josiahcrouch/dev/Coding/sample-repo'"
    );
  });

  it("shell-quotes a path containing a single quote", () => {
    expect(shellQuote("/tmp/foo's repo")).toBe("'/tmp/foo'\\''s repo'");
  });

  it("builds an AppleScript do-script command that cds into the repo and runs claude", () => {
    const script = buildStartClaudeCodeScript("/Users/josiahcrouch/dev/Coding/sample-repo");
    expect(script).toBe(
      'tell application "Terminal" to do script "cd \'/Users/josiahcrouch/dev/Coding/sample-repo\' && claude"'
    );
  });

  it("invokes osascript with the built script", async () => {
    const calls: [string, string[]][] = [];
    const fakeExec: ExecFileAsync = async (command, args) => {
      calls.push([command, args]);
      return { stdout: "", stderr: "" };
    };

    await startClaudeCode("/Users/josiahcrouch/dev/Coding/sample-repo", fakeExec);

    expect(calls).toEqual([
      [
        "osascript",
        ["-e", buildStartClaudeCodeScript("/Users/josiahcrouch/dev/Coding/sample-repo")],
      ],
    ]);
  });

  it("propagates a rejection when osascript fails (e.g. Automation permission denied)", async () => {
    const failingExec: ExecFileAsync = async () => {
      throw new Error("osascript is not allowed to send keystrokes");
    };
    await expect(startClaudeCode("/repo", failingExec)).rejects.toThrow(
      "osascript is not allowed"
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `src/actions/claude-launcher.ts` does not exist

- [ ] **Step 3: Write `src/actions/claude-launcher.ts`**

```ts
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function buildStartClaudeCodeScript(repoPath: string): string {
  const shellCmd = `cd ${shellQuote(repoPath)} && claude`;
  const appleScriptString = shellCmd.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `tell application "Terminal" to do script "${appleScriptString}"`;
}

export type ExecFileAsync = (
  command: string,
  args: string[]
) => Promise<{ stdout: string; stderr: string }>;

export async function startClaudeCode(repoPath: string, exec: ExecFileAsync): Promise<void> {
  const script = buildStartClaudeCodeScript(repoPath);
  await exec("osascript", ["-e", script]);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/actions/claude-launcher.ts test/actions/claude-launcher.test.ts
git commit -m "feat: launch a Claude Code session in Terminal.app for a repo"
```

---

### Task 6: `build-graph.ts`

**Files:**
- Create: `src/graph/build-graph.ts`
- Test: `test/graph/build-graph.test.ts`

**Interfaces:**
- Consumes: `CommitInfo`, `BranchTip`, `CommitGraph`, `GraphLane`, `GraphCommit` from `src/types.ts`
- Produces: `buildCommitGraph(commits: CommitInfo[], branchTips: BranchTip[], trunkName: string): CommitGraph`

- [ ] **Step 1: Write the failing tests**

```ts
// test/graph/build-graph.test.ts
import { describe, it, expect } from "vitest";
import { buildCommitGraph } from "../../src/graph/build-graph";
import type { CommitInfo, BranchTip } from "../../src/types";

const commits: CommitInfo[] = [
  { hash: "c1", parents: [], refs: [], message: "init", authorDate: "2026-01-01T00:00:00Z" },
  { hash: "c2", parents: ["c1"], refs: [], message: "branch point", authorDate: "2026-01-02T00:00:00Z" },
  { hash: "f1", parents: ["c2"], refs: [], message: "feature work 1", authorDate: "2026-01-03T00:00:00Z" },
  { hash: "f2", parents: ["f1"], refs: [], message: "feature work 2", authorDate: "2026-01-04T00:00:00Z" },
  { hash: "c3", parents: ["c2"], refs: [], message: "trunk continues", authorDate: "2026-01-03T12:00:00Z" },
  { hash: "m1", parents: ["c3", "f2"], refs: [], message: "merge feature", authorDate: "2026-01-05T00:00:00Z" },
  { hash: "c4", parents: ["m1"], refs: [], message: "after merge", authorDate: "2026-01-06T00:00:00Z" },
];
const branchTips: BranchTip[] = [
  { name: "main", tipHash: "c4" },
  { name: "feature", tipHash: "f2" },
];

describe("buildCommitGraph", () => {
  it("puts trunk first-parent history on lane 0", () => {
    const graph = buildCommitGraph(commits, branchTips, "main");
    const trunkHashes = graph.commits.filter((c) => c.lane === 0).map((c) => c.hash);
    expect(trunkHashes).toEqual(["c1", "c2", "c3", "m1", "c4"]);
  });

  it("puts the feature branch on its own lane, branching from the shared commit", () => {
    const graph = buildCommitGraph(commits, branchTips, "main");
    const featureLane = graph.lanes.find((l) => l.branchName === "feature");
    expect(featureLane?.index).toBe(1);
    expect(featureLane?.branchPointHash).toBe("c2");
    const featureHashes = graph.commits.filter((c) => c.lane === 1).map((c) => c.hash);
    expect(featureHashes).toEqual(["f1", "f2"]);
  });

  it("marks a branch merged when its tip is a parent of a trunk commit", () => {
    const graph = buildCommitGraph(commits, branchTips, "main");
    const featureLane = graph.lanes.find((l) => l.branchName === "feature");
    expect(featureLane?.merged).toBe(true);
    expect(featureLane?.mergeCommitHash).toBe("m1");
  });

  it("marks a branch open when its tip never merges into trunk", () => {
    const openBranchTips: BranchTip[] = [
      { name: "main", tipHash: "c3" },
      { name: "wip", tipHash: "f2" },
    ];
    const openCommits = commits.filter((c) => c.hash !== "m1" && c.hash !== "c4");
    const graph = buildCommitGraph(openCommits, openBranchTips, "main");
    const wipLane = graph.lanes.find((l) => l.branchName === "wip");
    expect(wipLane?.merged).toBe(false);
    expect(wipLane?.mergeCommitHash).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `src/graph/build-graph.ts` does not exist

- [ ] **Step 3: Write `src/graph/build-graph.ts`**

```ts
import type { CommitInfo, BranchTip, CommitGraph, GraphLane, GraphCommit } from "../types";

export function buildCommitGraph(
  commits: CommitInfo[],
  branchTips: BranchTip[],
  trunkName: string
): CommitGraph {
  const byHash = new Map(commits.map((c) => [c.hash, c]));

  function firstParentSpine(tipHash: string, stopAt: Set<string>): string[] {
    const spine: string[] = [];
    let cursor: string | undefined = tipHash;
    while (cursor && !stopAt.has(cursor)) {
      spine.push(cursor);
      cursor = byHash.get(cursor)?.parents[0];
    }
    return spine; // tip-first order
  }

  const trunkTip = branchTips.find((b) => b.name === trunkName);
  if (!trunkTip) {
    throw new Error(`trunk branch "${trunkName}" not found among branch tips`);
  }

  const trunkSpine = firstParentSpine(trunkTip.tipHash, new Set()).reverse(); // oldest -> newest
  const claimed = new Map<string, number>();
  trunkSpine.forEach((hash) => claimed.set(hash, 0));

  const lanes: GraphLane[] = [
    { index: 0, branchName: trunkName, merged: true, branchPointHash: null, mergeCommitHash: null },
  ];
  const laneCommits = new Map<number, string[]>([[0, trunkSpine]]);

  const otherBranches = branchTips
    .filter((b) => b.name !== trunkName)
    .sort((a, b) => {
      const ca = byHash.get(a.tipHash)?.authorDate ?? "";
      const cb = byHash.get(b.tipHash)?.authorDate ?? "";
      return ca.localeCompare(cb);
    });

  otherBranches.forEach((branch, i) => {
    const laneIndex = i + 1;
    const stopAt = new Set(claimed.keys());
    const spineTipFirst = firstParentSpine(branch.tipHash, stopAt);
    const spine = [...spineTipFirst].reverse(); // oldest -> newest, excludes branch point

    const lastOwnHash = spineTipFirst[spineTipFirst.length - 1];
    const branchPointHash = lastOwnHash ? byHash.get(lastOwnHash)?.parents[0] ?? null : null;

    spine.forEach((hash) => claimed.set(hash, laneIndex));
    laneCommits.set(laneIndex, spine);

    const mergeCommit = trunkSpine.find((hash) =>
      byHash.get(hash)?.parents.includes(branch.tipHash)
    );

    lanes.push({
      index: laneIndex,
      branchName: branch.name,
      merged: Boolean(mergeCommit),
      branchPointHash,
      mergeCommitHash: mergeCommit ?? null,
    });
  });

  const graphCommits: GraphCommit[] = [];
  for (const [laneIndex, hashes] of laneCommits) {
    hashes.forEach((hash, i) => {
      const commit = byHash.get(hash);
      if (!commit) return;
      graphCommits.push({
        hash,
        message: commit.message,
        authorDate: commit.authorDate,
        lane: laneIndex,
        x: i,
        isMerge: commit.parents.length > 1,
      });
    });
  }
  graphCommits.sort((a, b) => a.authorDate.localeCompare(b.authorDate));

  return { lanes, commits: graphCommits };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/graph/build-graph.ts test/graph/build-graph.test.ts
git commit -m "feat: assign commits to branch lanes for the graph"
```

---

### Task 7: `layout-graph.ts`

**Files:**
- Create: `src/graph/layout-graph.ts`
- Test: `test/graph/layout-graph.test.ts`

**Interfaces:**
- Consumes: `CommitGraph`, `GraphCommit` from `src/types.ts`
- Produces: `interface LaidOutCommit extends GraphCommit { px: number; py: number }`; `layoutGraph(graph: CommitGraph): LaidOutCommit[]`

- [ ] **Step 1: Write the failing tests**

```ts
// test/graph/layout-graph.test.ts
import { describe, it, expect } from "vitest";
import { layoutGraph } from "../../src/graph/layout-graph";
import type { CommitGraph } from "../../src/types";

describe("layoutGraph", () => {
  it("places lane 0 on the baseline, odd lanes above it, even lanes below it", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        { hash: "a", message: "", authorDate: "", lane: 0, x: 0, isMerge: false },
        { hash: "b", message: "", authorDate: "", lane: 1, x: 0, isMerge: false },
        { hash: "c", message: "", authorDate: "", lane: 2, x: 0, isMerge: false },
      ],
    };
    const laid = layoutGraph(graph);
    const baseline = laid.find((c) => c.hash === "a")!.py;
    expect(laid.find((c) => c.hash === "b")!.py).toBeLessThan(baseline);
    expect(laid.find((c) => c.hash === "c")!.py).toBeGreaterThan(baseline);
  });

  it("spaces commits within a lane left to right by their x index", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        { hash: "a", message: "", authorDate: "", lane: 0, x: 0, isMerge: false },
        { hash: "b", message: "", authorDate: "", lane: 0, x: 1, isMerge: false },
      ],
    };
    const laid = layoutGraph(graph);
    const a = laid.find((c) => c.hash === "a")!;
    const b = laid.find((c) => c.hash === "b")!;
    expect(b.px).toBeGreaterThan(a.px);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `src/graph/layout-graph.ts` does not exist

- [ ] **Step 3: Write `src/graph/layout-graph.ts`**

```ts
import type { CommitGraph, GraphCommit } from "../types";

export interface LaidOutCommit extends GraphCommit {
  px: number;
  py: number;
}

const BASELINE_Y = 110;
const LANE_HEIGHT = 70;
const ORIGIN_X = 40;
const COMMIT_SPACING = 90;

export function layoutGraph(graph: CommitGraph): LaidOutCommit[] {
  return graph.commits.map((commit) => {
    const laneGroup = Math.ceil(commit.lane / 2);
    const direction = commit.lane === 0 ? 0 : commit.lane % 2 === 1 ? -1 : 1;
    return {
      ...commit,
      px: ORIGIN_X + commit.x * COMMIT_SPACING,
      py: BASELINE_Y + direction * laneGroup * LANE_HEIGHT,
    };
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/graph/layout-graph.ts test/graph/layout-graph.test.ts
git commit -m "feat: compute pixel positions for graph commits"
```

---

### Task 8: `file-tree.ts` + `file-content.ts`

**Files:**
- Create: `src/scanner/file-tree.ts`
- Create: `src/scanner/file-content.ts`
- Test: `test/scanner/file-tree.test.ts`
- Test: `test/scanner/file-content.test.ts`

**Interfaces:**
- Consumes: `FileTreeNode` from `src/types.ts`
- Produces: `buildFileTree(rootPath: string, ignore?: Set<string>): Promise<FileTreeNode[]>`; `isBinaryContent(buffer: Buffer): boolean`; `readFileForViewer(filePath: string): Promise<{isBinary: boolean; content: string}>`

- [ ] **Step 1: Write the failing test for `file-tree.ts`**

```ts
// test/scanner/file-tree.test.ts
import { describe, it, expect } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildFileTree } from "../../src/scanner/file-tree";

describe("buildFileTree", () => {
  it("builds a nested tree, sorted, skipping ignored directories", async () => {
    const root = await mkdtemp(join(tmpdir(), "coding-dashboard-tree-"));
    await mkdir(join(root, "src"));
    await writeFile(join(root, "src", "index.ts"), "");
    await writeFile(join(root, "src", "sync.ts"), "");
    await mkdir(join(root, "node_modules", "pkg"), { recursive: true });
    await writeFile(join(root, "node_modules", "pkg", "index.js"), "");
    await mkdir(join(root, ".git"));
    await writeFile(join(root, "README.md"), "");

    const tree = await buildFileTree(root);

    expect(tree.map((n) => n.name)).toEqual(["README.md", "src"]);
    const src = tree.find((n) => n.name === "src");
    expect(src?.children?.map((n) => n.name)).toEqual(["index.ts", "sync.ts"]);

    await rm(root, { recursive: true, force: true });
  });
});
```

- [ ] **Step 2: Write the failing test for `file-content.ts`**

```ts
// test/scanner/file-content.test.ts
import { describe, it, expect } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isBinaryContent, readFileForViewer } from "../../src/scanner/file-content";

describe("file-content", () => {
  it("detects a buffer containing a null byte as binary", () => {
    expect(isBinaryContent(Buffer.from([0x00, 0x01, 0x02]))).toBe(true);
  });

  it("treats plain text as non-binary", () => {
    expect(isBinaryContent(Buffer.from("hello world", "utf-8"))).toBe(false);
  });

  it("reads a text file and reports isBinary false", async () => {
    const dir = await mkdtemp(join(tmpdir(), "coding-dashboard-content-"));
    const filePath = join(dir, "sample.txt");
    await writeFile(filePath, "const x = 1;");
    expect(await readFileForViewer(filePath)).toEqual({ isBinary: false, content: "const x = 1;" });
    await rm(dir, { recursive: true, force: true });
  });

  it("reads a binary file and reports isBinary true without throwing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "coding-dashboard-content-"));
    const filePath = join(dir, "sample.bin");
    await writeFile(filePath, Buffer.from([0x00, 0xff, 0x10, 0x00]));
    const result = await readFileForViewer(filePath);
    expect(result.isBinary).toBe(true);
    await rm(dir, { recursive: true, force: true });
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `npm test`
Expected: FAIL — neither module exists yet

- [ ] **Step 4: Write `src/scanner/file-tree.ts`**

```ts
import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import type { FileTreeNode } from "../types";

const DEFAULT_IGNORE = new Set([".git", "node_modules", ".obsidian", "dist", "build"]);

export async function buildFileTree(
  rootPath: string,
  ignore: Set<string> = DEFAULT_IGNORE
): Promise<FileTreeNode[]> {
  async function walk(dirPath: string): Promise<FileTreeNode[]> {
    const entries = await readdir(dirPath, { withFileTypes: true });
    const nodes: FileTreeNode[] = [];
    for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
      if (ignore.has(entry.name)) continue;
      const fullPath = join(dirPath, entry.name);
      const relativePath = relative(rootPath, fullPath);
      if (entry.isDirectory()) {
        nodes.push({
          name: entry.name,
          path: fullPath,
          relativePath,
          isDirectory: true,
          children: await walk(fullPath),
        });
      } else if (entry.isFile()) {
        nodes.push({ name: entry.name, path: fullPath, relativePath, isDirectory: false });
      }
    }
    return nodes;
  }
  return walk(rootPath);
}
```

- [ ] **Step 5: Write `src/scanner/file-content.ts`**

```ts
import { readFile } from "node:fs/promises";

export function isBinaryContent(buffer: Buffer): boolean {
  const sampleLength = Math.min(buffer.length, 8000);
  for (let i = 0; i < sampleLength; i++) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

export async function readFileForViewer(
  filePath: string
): Promise<{ isBinary: boolean; content: string }> {
  const buffer = await readFile(filePath);
  if (isBinaryContent(buffer)) {
    return { isBinary: true, content: "" };
  }
  return { isBinary: false, content: buffer.toString("utf-8") };
}
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `npm test`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add src/scanner/file-tree.ts src/scanner/file-content.ts test/scanner/file-tree.test.ts test/scanner/file-content.test.ts
git commit -m "feat: build repo file trees and read files safely for the viewer"
```

---

### Task 9: `dashboard-render.ts`

**Files:**
- Create: `src/views/dashboard-render.ts`
- Test: `test/views/dashboard-render.test.ts`

**Interfaces:**
- Consumes: `RepoSummary`, `WorktreeInfo` from `src/types.ts`
- Produces: `interface DashboardCallbacks { onOpenRepo: (repo: RepoSummary) => void; onStartClaudeCode: (repoPath: string) => void }`; `renderDashboard(container: HTMLElement, repos: RepoSummary[], callbacks: DashboardCallbacks): void`

- [ ] **Step 1: Write the failing tests**

```ts
// test/views/dashboard-render.test.ts
import { describe, it, expect, vi } from "vitest";
import { renderDashboard } from "../../src/views/dashboard-render";
import type { RepoSummary } from "../../src/types";

const repos: RepoSummary[] = [
  {
    name: "sample-repo",
    path: "/vault/sample-repo",
    activity: "active",
    worktrees: [
      {
        path: "/vault/sample-repo",
        branch: "main",
        isMain: true,
        lastCommitHash: "abc1234",
        lastCommitMessage: "init",
        lastCommitDate: "2026-01-01T00:00:00Z",
      },
    ],
  },
];

describe("renderDashboard", () => {
  it("renders one card per repo with name, activity badge, and worktree rows", () => {
    const container = document.createElement("div");
    renderDashboard(container, repos, { onOpenRepo: () => {}, onStartClaudeCode: () => {} });

    const cards = container.querySelectorAll(".cd-card");
    expect(cards).toHaveLength(1);
    expect(cards[0].querySelector(".cd-repo-name")?.textContent).toBe("sample-repo");
    expect(cards[0].querySelector(".cd-status")?.textContent).toBe("active");
    expect(cards[0].querySelectorAll(".cd-worktree-row")).toHaveLength(1);
  });

  it("falls back to the short commit hash when a worktree is in detached HEAD", () => {
    const detached: RepoSummary[] = [
      {
        ...repos[0],
        worktrees: [{ ...repos[0].worktrees[0], branch: null }],
      },
    ];
    const container = document.createElement("div");
    renderDashboard(container, detached, { onOpenRepo: () => {}, onStartClaudeCode: () => {} });
    expect(container.querySelector(".cd-worktree-row")?.textContent).toContain("abc1234");
  });

  it("calls onOpenRepo when the card is clicked", () => {
    const container = document.createElement("div");
    const onOpenRepo = vi.fn();
    renderDashboard(container, repos, { onOpenRepo, onStartClaudeCode: () => {} });
    (container.querySelector(".cd-card") as HTMLElement).click();
    expect(onOpenRepo).toHaveBeenCalledWith(repos[0]);
  });

  it("calls onStartClaudeCode with the repo path when its button is clicked, without opening the repo", () => {
    const container = document.createElement("div");
    const onOpenRepo = vi.fn();
    const onStartClaudeCode = vi.fn();
    renderDashboard(container, repos, { onOpenRepo, onStartClaudeCode });
    (container.querySelector(".cd-start-claude") as HTMLElement).click();
    expect(onStartClaudeCode).toHaveBeenCalledWith("/vault/sample-repo");
    expect(onOpenRepo).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `src/views/dashboard-render.ts` does not exist

- [ ] **Step 3: Write `src/views/dashboard-render.ts`**

```ts
import type { RepoSummary } from "../types";

export interface DashboardCallbacks {
  onOpenRepo: (repo: RepoSummary) => void;
  onStartClaudeCode: (repoPath: string) => void;
}

export function renderDashboard(
  container: HTMLElement,
  repos: RepoSummary[],
  callbacks: DashboardCallbacks
): void {
  container.innerHTML = "";
  const grid = document.createElement("div");
  grid.className = "cd-grid";

  for (const repo of repos) {
    const card = document.createElement("div");
    card.className = "cd-card";
    card.dataset.repoPath = repo.path;
    card.addEventListener("click", () => callbacks.onOpenRepo(repo));

    const head = document.createElement("div");
    head.className = "cd-card-head";

    const name = document.createElement("div");
    name.className = "cd-repo-name";
    name.textContent = repo.name;
    head.appendChild(name);

    const badge = document.createElement("span");
    badge.className = `cd-status cd-status-${repo.activity}`;
    badge.textContent = repo.activity;
    head.appendChild(badge);

    card.appendChild(head);

    const worktreeList = document.createElement("div");
    worktreeList.className = "cd-worktrees";
    for (const wt of repo.worktrees) {
      const row = document.createElement("div");
      row.className = "cd-worktree-row";
      const label = wt.branch ?? wt.lastCommitHash.slice(0, 7);
      row.textContent = `${label} · ${wt.lastCommitMessage}`;
      worktreeList.appendChild(row);
    }
    card.appendChild(worktreeList);

    const actions = document.createElement("div");
    actions.className = "cd-actions";
    const startButton = document.createElement("button");
    startButton.className = "cd-start-claude";
    startButton.textContent = "Start Claude Code";
    startButton.addEventListener("click", (e) => {
      e.stopPropagation();
      callbacks.onStartClaudeCode(repo.path);
    });
    actions.appendChild(startButton);
    card.appendChild(actions);

    grid.appendChild(card);
  }

  container.appendChild(grid);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/views/dashboard-render.ts test/views/dashboard-render.test.ts
git commit -m "feat: render the dashboard card grid"
```

---

### Task 10: `repo-detail-render.ts`

**Files:**
- Create: `src/views/repo-detail-render.ts`
- Test: `test/views/repo-detail-render.test.ts`

**Interfaces:**
- Consumes: `layoutGraph` from `src/graph/layout-graph.ts`; `CommitGraph`, `FileTreeNode` from `src/types.ts`
- Produces: `interface RepoDetailData { repoName: string; repoPath: string; graph: CommitGraph; originHash: string | null; ahead: number; fileTree: FileTreeNode[] }`; `interface RepoDetailCallbacks { onStartClaudeCode: (repoPath: string) => void; loadFileContent: (node: FileTreeNode) => Promise<{isBinary: boolean; content: string}>; highlight: (code: string, fileName: string) => string }`; `renderRepoDetail(container: HTMLElement, data: RepoDetailData, callbacks: RepoDetailCallbacks): void`

- [ ] **Step 1: Write the failing tests**

```ts
// test/views/repo-detail-render.test.ts
import { describe, it, expect, vi } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import type { CommitGraph, FileTreeNode, RepoDetailData } from "../../src/views/repo-detail-render";

const graph: CommitGraph = {
  lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
  commits: [
    { hash: "c1", message: "init", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
    { hash: "c2", message: "second", authorDate: "2026-01-02T00:00:00Z", lane: 0, x: 1, isMerge: false },
  ],
};

const fileTree: FileTreeNode[] = [
  {
    name: "src",
    path: "/repo/src",
    relativePath: "src",
    isDirectory: true,
    children: [
      { name: "index.ts", path: "/repo/src/index.ts", relativePath: "src/index.ts", isDirectory: false },
    ],
  },
];

const data: RepoDetailData = {
  repoName: "sample-repo",
  repoPath: "/repo",
  graph,
  originHash: "c1",
  ahead: 1,
  fileTree,
};

describe("renderRepoDetail", () => {
  it("renders the header, one SVG node per commit, the origin tick, and the file tree", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, data, {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (code) => code,
    });
    expect(container.querySelector(".cd-detail-header h1")?.textContent).toBe("sample-repo");
    expect(container.querySelectorAll(".cd-node")).toHaveLength(2);
    expect(container.querySelector(".cd-origin-tick")).not.toBeNull();
    expect(container.querySelectorAll(".cd-tree-row")).toHaveLength(2);
  });

  it("loads and highlights file content when a file row is clicked", async () => {
    const container = document.createElement("div");
    const loadFileContent = vi.fn(async () => ({ isBinary: false, content: "const x = 1;" }));
    const highlight = vi.fn((code: string) => `<span>${code}</span>`);
    renderRepoDetail(container, data, { onStartClaudeCode: () => {}, loadFileContent, highlight });

    const rows = Array.from(container.querySelectorAll(".cd-tree-row"));
    const fileRow = rows.find((el) => el.textContent === "index.ts") as HTMLElement;
    fileRow.click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(loadFileContent).toHaveBeenCalledWith(fileTree[0].children![0]);
    expect(container.querySelector(".cd-content-panel code")?.innerHTML).toBe(
      "<span>const x = 1;</span>"
    );
  });

  it("shows a binary-file message instead of highlighting when the file is binary", async () => {
    const container = document.createElement("div");
    const loadFileContent = vi.fn(async () => ({ isBinary: true, content: "" }));
    const highlight = vi.fn((code: string) => code);
    renderRepoDetail(container, data, { onStartClaudeCode: () => {}, loadFileContent, highlight });

    const rows = Array.from(container.querySelectorAll(".cd-tree-row"));
    const fileRow = rows.find((el) => el.textContent === "index.ts") as HTMLElement;
    fileRow.click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(container.querySelector(".cd-binary-message")?.textContent).toBe(
      "Binary file — preview not available"
    );
    expect(highlight).not.toHaveBeenCalled();
  });

  it("calls onStartClaudeCode with the repo path when the button is clicked", () => {
    const container = document.createElement("div");
    const onStartClaudeCode = vi.fn();
    renderRepoDetail(container, data, {
      onStartClaudeCode,
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (c) => c,
    });
    (container.querySelector(".cd-start-claude") as HTMLElement).click();
    expect(onStartClaudeCode).toHaveBeenCalledWith("/repo");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `src/views/repo-detail-render.ts` does not exist

- [ ] **Step 3: Write `src/views/repo-detail-render.ts`**

```ts
import { layoutGraph } from "../graph/layout-graph";
import type { CommitGraph, FileTreeNode } from "../types";

export type { CommitGraph, FileTreeNode };

export interface RepoDetailData {
  repoName: string;
  repoPath: string;
  graph: CommitGraph;
  originHash: string | null;
  ahead: number;
  fileTree: FileTreeNode[];
}

export interface RepoDetailCallbacks {
  onStartClaudeCode: (repoPath: string) => void;
  loadFileContent: (node: FileTreeNode) => Promise<{ isBinary: boolean; content: string }>;
  highlight: (code: string, fileName: string) => string;
}

const SVG_NS = "http://www.w3.org/2000/svg";

export function renderRepoDetail(
  container: HTMLElement,
  data: RepoDetailData,
  callbacks: RepoDetailCallbacks
): void {
  container.innerHTML = "";

  const header = document.createElement("div");
  header.className = "cd-detail-header";
  const title = document.createElement("h1");
  title.textContent = data.repoName;
  header.appendChild(title);
  const path = document.createElement("div");
  path.className = "cd-detail-path";
  path.textContent = data.repoPath;
  header.appendChild(path);
  const startButton = document.createElement("button");
  startButton.className = "cd-start-claude";
  startButton.textContent = "Start Claude Code";
  startButton.addEventListener("click", () => callbacks.onStartClaudeCode(data.repoPath));
  header.appendChild(startButton);
  container.appendChild(header);

  const graphContainer = document.createElement("div");
  graphContainer.className = "cd-graph";
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "cd-graph-svg");
  const laidOut = layoutGraph(data.graph);

  for (const commit of laidOut) {
    const circle = document.createElementNS(SVG_NS, "circle");
    circle.setAttribute("cx", String(commit.px));
    circle.setAttribute("cy", String(commit.py));
    circle.setAttribute("r", "6");
    circle.setAttribute("class", `cd-node cd-lane-${commit.lane}`);
    circle.dataset.hash = commit.hash;
    svg.appendChild(circle);
  }

  if (data.originHash) {
    const originCommit = laidOut.find((c) => c.hash === data.originHash);
    if (originCommit) {
      const tick = document.createElementNS(SVG_NS, "line");
      tick.setAttribute("class", "cd-origin-tick");
      tick.setAttribute("x1", String(originCommit.px));
      tick.setAttribute("x2", String(originCommit.px));
      tick.setAttribute("y1", String(originCommit.py + 12));
      tick.setAttribute("y2", String(originCommit.py + 36));
      svg.appendChild(tick);
    }
  }

  graphContainer.appendChild(svg);
  container.appendChild(graphContainer);

  const layout = document.createElement("div");
  layout.className = "cd-layout";

  const treePanel = document.createElement("div");
  treePanel.className = "cd-tree-panel";

  const contentPanel = document.createElement("div");
  contentPanel.className = "cd-content-panel";
  const contentHead = document.createElement("div");
  contentHead.className = "cd-file-head";
  const preEl = document.createElement("pre");
  contentPanel.appendChild(contentHead);
  contentPanel.appendChild(preEl);

  function renderNode(node: FileTreeNode, parent: HTMLElement, depth: number): void {
    const row = document.createElement("div");
    row.className = "cd-tree-row";
    row.style.paddingLeft = `${depth * 16}px`;
    row.textContent = node.name;
    if (!node.isDirectory) {
      row.addEventListener("click", async () => {
        contentHead.textContent = node.relativePath;
        const result = await callbacks.loadFileContent(node);
        preEl.innerHTML = "";
        if (result.isBinary) {
          const msg = document.createElement("div");
          msg.className = "cd-binary-message";
          msg.textContent = "Binary file — preview not available";
          preEl.appendChild(msg);
        } else {
          const code = document.createElement("code");
          code.innerHTML = callbacks.highlight(result.content, node.name);
          preEl.appendChild(code);
        }
      });
    }
    parent.appendChild(row);
    if (node.children) {
      for (const child of node.children) {
        renderNode(child, parent, depth + 1);
      }
    }
  }

  for (const node of data.fileTree) {
    renderNode(node, treePanel, 0);
  }

  layout.appendChild(treePanel);
  layout.appendChild(contentPanel);
  container.appendChild(layout);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/views/repo-detail-render.ts test/views/repo-detail-render.test.ts
git commit -m "feat: render the repo-detail commit graph and file viewer"
```

---

### Task 11: Plugin wiring — `main.ts`, views, settings, styles

**Files:**
- Create: `src/settings.ts`
- Create: `src/views/dashboard-view.ts`
- Create: `src/views/repo-detail-view.ts`
- Create: `src/main.ts`
- Create: `styles.css`

**Interfaces:**
- Consumes: every module built in Tasks 2–10.
- Produces: a working plugin — no further modules depend on this one.

- [ ] **Step 1: Write `src/settings.ts`**

```ts
export interface CodingDashboardSettings {
  pollIntervalMs: number;
}

export const DEFAULT_SETTINGS: CodingDashboardSettings = {
  pollIntervalMs: 15_000,
};
```

- [ ] **Step 2: Write `src/views/dashboard-view.ts`**

```ts
import { ItemView, WorkspaceLeaf, Notice } from "obsidian";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { listRepos, listWorktrees } from "../scanner/repo-scanner";
import { getCommitLog } from "../scanner/git-log";
import { getActivityLevel } from "../scanner/session-status";
import { renderDashboard } from "./dashboard-render";
import { startClaudeCode } from "../actions/claude-launcher";
import type { RepoSummary, WorktreeInfo } from "../types";
import { join } from "node:path";
import { homedir } from "node:os";

export const DASHBOARD_VIEW_TYPE = "coding-dashboard-view";

const execFileAsync = promisify(execFile);
const CLAUDE_PROJECTS_ROOT = join(homedir(), ".claude", "projects");

export class DashboardView extends ItemView {
  private vaultRoot: string;
  private pollIntervalMs: number;
  private timer: number | null = null;
  private onOpenRepo: (repo: RepoSummary) => void;

  constructor(
    leaf: WorkspaceLeaf,
    vaultRoot: string,
    pollIntervalMs: number,
    onOpenRepo: (repo: RepoSummary) => void
  ) {
    super(leaf);
    this.vaultRoot = vaultRoot;
    this.pollIntervalMs = pollIntervalMs;
    this.onOpenRepo = onOpenRepo;
  }

  getViewType(): string {
    return DASHBOARD_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Coding Dashboard";
  }

  async onOpen(): Promise<void> {
    await this.refresh();
    this.timer = window.setInterval(() => void this.refresh(), this.pollIntervalMs);
  }

  async onClose(): Promise<void> {
    if (this.timer !== null) window.clearInterval(this.timer);
  }

  private async scanRepo(name: string, path: string): Promise<RepoSummary> {
    const rawWorktrees = await listWorktrees(path);
    const worktrees: WorktreeInfo[] = [];
    for (const wt of rawWorktrees) {
      const commits = await getCommitLog(wt.path);
      const latest = commits[0];
      worktrees.push({
        path: wt.path,
        branch: wt.branch,
        isMain: wt.path === path,
        lastCommitHash: latest?.hash ?? "",
        lastCommitMessage: latest?.message ?? "(no commits)",
        lastCommitDate: latest?.authorDate ?? "",
      });
    }
    const activity = await getActivityLevel(path, CLAUDE_PROJECTS_ROOT);
    return { name, path, worktrees, activity };
  }

  private async refresh(): Promise<void> {
    const repoEntries = await listRepos(this.vaultRoot);
    const results = await Promise.allSettled(
      repoEntries.map((entry) => this.scanRepo(entry.name, entry.path))
    );
    const repos: RepoSummary[] = [];
    for (const result of results) {
      if (result.status === "fulfilled") {
        repos.push(result.value);
      }
      // a failed scan is simply omitted from this render pass rather than
      // crashing the whole dashboard; it reappears once the repo is healthy again
    }

    renderDashboard(this.contentEl, repos, {
      onOpenRepo: this.onOpenRepo,
      onStartClaudeCode: (repoPath) => {
        startClaudeCode(repoPath, execFileAsync).catch((err: Error) => {
          new Notice(`Couldn't start Claude Code: ${err.message}`);
        });
      },
    });
  }
}
```

- [ ] **Step 3: Write `src/views/repo-detail-view.ts`**

```ts
import { ItemView, WorkspaceLeaf, Notice } from "obsidian";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import hljs from "highlight.js";
import { getCommitLog, getOriginStatus, getBranchTips, pickTrunkBranch } from "../scanner/git-log";
import { buildCommitGraph } from "../graph/build-graph";
import { buildFileTree } from "../scanner/file-tree";
import { readFileForViewer } from "../scanner/file-content";
import { renderRepoDetail } from "./repo-detail-render";
import { startClaudeCode } from "../actions/claude-launcher";
import type { FileTreeNode } from "../types";

export const REPO_DETAIL_VIEW_TYPE = "coding-dashboard-repo-detail-view";

const execFileAsync = promisify(execFile);

export class RepoDetailView extends ItemView {
  private repoName = "";
  private repoPath = "";

  getViewType(): string {
    return REPO_DETAIL_VIEW_TYPE;
  }

  getDisplayText(): string {
    return this.repoName || "Repo Detail";
  }

  async setRepo(name: string, path: string): Promise<void> {
    this.repoName = name;
    this.repoPath = path;
    await this.refresh();
  }

  async onOpen(): Promise<void> {
    if (this.repoPath) await this.refresh();
  }

  private async refresh(): Promise<void> {
    const [commits, branchTips, originStatus, fileTree] = await Promise.all([
      getCommitLog(this.repoPath),
      getBranchTips(this.repoPath),
      getOriginStatus(this.repoPath),
      buildFileTree(this.repoPath),
    ]);

    if (branchTips.length === 0 || commits.length === 0) {
      renderRepoDetail(
        this.contentEl,
        {
          repoName: this.repoName,
          repoPath: this.repoPath,
          graph: { lanes: [], commits: [] },
          originHash: null,
          ahead: 0,
          fileTree,
        },
        this.callbacks()
      );
      return;
    }

    const trunkName = pickTrunkBranch(branchTips);
    const graph = buildCommitGraph(commits, branchTips, trunkName);
    const trunkTip = branchTips.find((b) => b.name === trunkName);
    const originHash = originStatus.hasUpstream ? trunkTip?.tipHash ?? null : null;

    renderRepoDetail(
      this.contentEl,
      {
        repoName: this.repoName,
        repoPath: this.repoPath,
        graph,
        originHash,
        ahead: originStatus.ahead,
        fileTree,
      },
      this.callbacks()
    );
  }

  private callbacks() {
    return {
      onStartClaudeCode: (repoPath: string) => {
        startClaudeCode(repoPath, execFileAsync).catch((err: Error) => {
          new Notice(`Couldn't start Claude Code: ${err.message}`);
        });
      },
      loadFileContent: async (node: FileTreeNode) => readFileForViewer(node.path),
      highlight: (code: string, fileName: string) => {
        try {
          const language = fileName.split(".").pop() ?? "";
          return hljs.highlight(code, { language, ignoreIllegals: true }).value;
        } catch {
          return hljs.highlightAuto(code).value;
        }
      },
    };
  }
}
```

- [ ] **Step 4: Write `src/main.ts`**

```ts
import { Plugin, PluginSettingTab, Setting, App, FileSystemAdapter } from "obsidian";
import { DashboardView, DASHBOARD_VIEW_TYPE } from "./views/dashboard-view";
import { RepoDetailView, REPO_DETAIL_VIEW_TYPE } from "./views/repo-detail-view";
import { DEFAULT_SETTINGS, type CodingDashboardSettings } from "./settings";
import type { RepoSummary } from "./types";

export default class CodingDashboardPlugin extends Plugin {
  settings: CodingDashboardSettings = DEFAULT_SETTINGS;

  async onload(): Promise<void> {
    await this.loadSettings();

    const adapter = this.app.vault.adapter;
    const vaultRoot = adapter instanceof FileSystemAdapter ? adapter.getBasePath() : "";

    this.registerView(
      DASHBOARD_VIEW_TYPE,
      (leaf) =>
        new DashboardView(leaf, vaultRoot, this.settings.pollIntervalMs, (repo) =>
          this.openRepoDetail(repo)
        )
    );
    this.registerView(REPO_DETAIL_VIEW_TYPE, (leaf) => new RepoDetailView(leaf));

    this.addRibbonIcon("layout-grid", "Open Coding Dashboard", () => this.openDashboard());
    this.addCommand({
      id: "open-coding-dashboard",
      name: "Open Coding Dashboard",
      callback: () => this.openDashboard(),
    });

    this.addSettingTab(new CodingDashboardSettingTab(this.app, this));
  }

  private async openDashboard(): Promise<void> {
    const leaf = this.app.workspace.getLeaf(true);
    await leaf.setViewState({ type: DASHBOARD_VIEW_TYPE, active: true });
    this.app.workspace.revealLeaf(leaf);
  }

  private async openRepoDetail(repo: RepoSummary): Promise<void> {
    const leaf = this.app.workspace.getLeaf(true);
    await leaf.setViewState({ type: REPO_DETAIL_VIEW_TYPE, active: true });
    this.app.workspace.revealLeaf(leaf);
    const view = leaf.view as RepoDetailView;
    await view.setRepo(repo.name, repo.path);
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}

class CodingDashboardSettingTab extends PluginSettingTab {
  plugin: CodingDashboardPlugin;

  constructor(app: App, plugin: CodingDashboardPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    this.containerEl.empty();
    new Setting(this.containerEl)
      .setName("Poll interval (seconds)")
      .setDesc("How often the dashboard rescans repos for activity.")
      .addText((text) =>
        text.setValue(String(this.plugin.settings.pollIntervalMs / 1000)).onChange(async (value) => {
          const seconds = Number(value);
          if (!Number.isFinite(seconds) || seconds <= 0) return;
          this.plugin.settings.pollIntervalMs = seconds * 1000;
          await this.plugin.saveSettings();
        })
      );
  }
}
```

- [ ] **Step 5: Write `styles.css`**

```css
.cd-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(270px, 1fr));
  gap: 12px;
  padding: 12px;
}
.cd-card {
  background: var(--background-secondary);
  border: 1px solid var(--background-modifier-border);
  border-radius: 8px;
  padding: 14px;
  cursor: pointer;
}
.cd-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.cd-repo-name {
  font-weight: 600;
}
.cd-status {
  font-size: 11px;
  font-weight: 600;
  padding: 3px 7px;
  border-radius: 20px;
}
.cd-status-active {
  color: var(--color-green);
}
.cd-status-recent {
  color: var(--color-orange);
}
.cd-status-idle {
  color: var(--text-faint);
}
.cd-worktree-row {
  font-size: 12px;
  color: var(--text-muted);
  padding: 4px 0;
}
.cd-actions {
  margin-top: 10px;
}
.cd-start-claude {
  font-size: 12px;
}
.cd-detail-header {
  padding: 12px;
}
.cd-graph {
  overflow-x: auto;
  padding: 12px;
}
.cd-graph-svg {
  width: 1160px;
  height: 320px;
}
.cd-node {
  fill: var(--interactive-accent);
}
.cd-origin-tick {
  stroke: var(--text-faint);
  stroke-dasharray: 2 2;
}
.cd-layout {
  display: grid;
  grid-template-columns: 220px 1fr;
  gap: 12px;
  padding: 0 12px 12px;
}
.cd-tree-row {
  font-size: 12px;
  padding: 4px 6px;
  cursor: pointer;
}
.cd-tree-row:hover {
  background: var(--background-modifier-hover);
}
.cd-content-panel pre {
  margin: 0;
  padding: 12px;
  overflow-x: auto;
}
.cd-binary-message {
  color: var(--text-faint);
  font-style: italic;
}
```

- [ ] **Step 6: Build and run the full test suite**

Run: `npm test`
Expected: PASS (all prior tasks' tests still pass; `main.ts`/views have no unit tests of their own — they're thin Obsidian wrappers over already-tested modules)

Run: `npm run build`
Expected: `main.js` is created with no TypeScript errors

- [ ] **Step 7: Manual verification in an Obsidian dev vault**

Symlink or copy the plugin folder into `~/dev/Coding/.obsidian/plugins/coding-dashboard/` (`manifest.json`, `main.js`, `styles.css`), enable it in Obsidian's Community Plugins settings, then confirm:
- The ribbon icon opens the dashboard and shows a card per repo under `~/dev/Coding`.
- A repo card's "Start Claude Code" button opens a new Terminal.app window running `claude` in that repo.
- Clicking a card opens its repo-detail view with the commit graph and file tree.
- Clicking a file in the tree shows its highlighted contents; clicking a binary file (e.g. an image) shows the "Binary file" message instead.
- A non-repo folder placed in the vault root (e.g. a plain notes folder) does not appear as a card.

- [ ] **Step 8: Commit**

```bash
git add src/settings.ts src/views/dashboard-view.ts src/views/repo-detail-view.ts src/main.ts styles.css
git commit -m "feat: wire dashboard and repo-detail views into the plugin"
```
