# GitHub CI/PR Status (V2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show a CI-check glyph and open-PR pill on each commit node in the existing repo-detail commit graph, sourced from GitHub, additive to the V1 graph.

**Architecture:** Two new pure modules (`src/github/github-status.ts` for response parsing, `src/github/github-client.ts` for the GraphQL request) feed a `GithubStatusMap` into the existing `RepoDetailData`/`renderRepoDetail` render path. `repo-detail-view.ts` gains a new 15s poll timer (it currently has none) that triggers both the existing local-git refresh and, when a GitHub token is set and the repo's origin is `github.com`, one batched GraphQL fetch.

**Tech Stack:** TypeScript, Obsidian plugin API, native `fetch`, GitHub GraphQL API v4, Vitest + happy-dom (existing test stack).

**Spec:** `docs/superpowers/specs/2026-09-29-github-status-v2-design.md`

## Global Constraints

- No changes to `GraphCommit`, `GraphLane`, or `CommitGraph` shapes (spec: Purpose).
- Token stored in plugin settings (`CodingDashboardSettings.githubToken`), plaintext, via existing `saveData`/`loadData` (spec: Scope decisions).
- Only repos whose `origin` remote resolves to `github.com` attempt any GitHub call (spec: Scope decisions).
- One batched GraphQL request per poll tick, never one REST call per commit (spec: Scope decisions — rate-limit constraint).
- A GitHub failure of any kind must never throw out of the poll cycle or break local-git rendering (spec: Error handling).
- No token, or non-GitHub origin → completely silent skip, no error UI (spec: Non-goals, Error handling).

## Review Focus

- A repo with an `origin` remote that is a *non-GitHub* host (e.g. GitLab, Bitbucket, a bare local path) must never attempt a GitHub fetch — `getGithubRemote` needs explicit non-GitHub-host test coverage, not just "no origin at all".
- A repo with `origin` on GitHub but the token is invalid/expired (GraphQL `errors` array, HTTP 401) must leave the previously-rendered `githubStatus` on screen rather than clearing glyphs/pills to nothing on the next poll.
- A commit visible in the graph with **no** check suite at all (never had CI configured) must render with no glyph — distinct from a check suite that exists and is `running`/`failing`. `ciStatus: "none"` must not draw a `–` glyph if that reads as "CI failed to report" to the user (spec says glyph set is `✓`/`◐`/`–`, but "none" here means "no CI configured", not "not yet run" — pin this distinction with a test).
- Multiple open PRs could theoretically point at different commits in the same visible range (stacked PRs) — the parser must map each PR to its own `headRefOid`, not just the first one found, or later commits' pills silently disappear.
- A commit hash appearing in the graph that GitHub's GraphQL response has no alias for at all (e.g. force-pushed away, or GraphQL silently dropped an alias due to a malformed hash) must not crash the render — `githubStatus[hash]` being `undefined` is the normal/expected case for most commits and must render identically to a repo with GitHub status disabled entirely.

---

## Task 1: `getGithubRemote` — detect GitHub origin

**Files:**
- Modify: `src/scanner/git-log.ts` (add export, alongside existing `getOriginStatus`)
- Test: `test/scanner/git-log.test.ts`

**Interfaces:**
- Consumes: nothing new (uses existing `exec`/`execFileAsync` pattern already in `git-log.ts` for running `git remote get-url origin`)
- Produces: `getGithubRemote(repoPath: string): Promise<{ owner: string; repo: string } | null>` — consumed by Task 4 (`repo-detail-view.ts`)

- [ ] **Step 1: Write the failing tests**

```typescript
// test/scanner/git-log.test.ts (add to existing describe block or new one)
import { getGithubRemote } from "../../src/scanner/git-log";

describe("getGithubRemote", () => {
  it("parses an SSH GitHub remote", async () => {
    const exec = vi.fn().mockResolvedValue({ stdout: "git@github.com:acme/widgets.git\n", stderr: "" });
    const result = await getGithubRemote("/repo", exec);
    expect(result).toEqual({ owner: "acme", repo: "widgets" });
  });

  it("parses an HTTPS GitHub remote with .git suffix", async () => {
    const exec = vi.fn().mockResolvedValue({ stdout: "https://github.com/acme/widgets.git\n", stderr: "" });
    const result = await getGithubRemote("/repo", exec);
    expect(result).toEqual({ owner: "acme", repo: "widgets" });
  });

  it("parses an HTTPS GitHub remote without .git suffix", async () => {
    const exec = vi.fn().mockResolvedValue({ stdout: "https://github.com/acme/widgets\n", stderr: "" });
    const result = await getGithubRemote("/repo", exec);
    expect(result).toEqual({ owner: "acme", repo: "widgets" });
  });

  it("returns null for a non-GitHub remote", async () => {
    const exec = vi.fn().mockResolvedValue({ stdout: "git@gitlab.com:acme/widgets.git\n", stderr: "" });
    const result = await getGithubRemote("/repo", exec);
    expect(result).toBeNull();
  });

  it("returns null when there is no origin remote", async () => {
    const exec = vi.fn().mockRejectedValue(new Error("fatal: No such remote 'origin'"));
    const result = await getGithubRemote("/repo", exec);
    expect(result).toBeNull();
  });
});
```

Check how `git-log.ts`'s existing tests inject the exec function before writing this — match whatever mocking pattern `getOriginStatus`'s tests already use (same file) so this stays consistent with the rest of the module.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/scanner/git-log.test.ts -t "getGithubRemote"`
Expected: FAIL with "getGithubRemote is not a function" or import error.

- [ ] **Step 3: Implement**

Add to `src/scanner/git-log.ts`, following the same `exec`-injection pattern already used by the file's other functions (check `getOriginStatus`'s signature immediately above this addition and match its style exactly — parameter order, default exec implementation, error handling on non-zero exit):

```typescript
const GITHUB_SSH_RE = /^git@github\.com:([^/]+)\/(.+?)(\.git)?$/;
const GITHUB_HTTPS_RE = /^https:\/\/github\.com\/([^/]+)\/(.+?)(\.git)?$/;

export async function getGithubRemote(
  repoPath: string,
  execImpl = execFileAsync
): Promise<{ owner: string; repo: string } | null> {
  let stdout: string;
  try {
    ({ stdout } = await execImpl("git", ["remote", "get-url", "origin"], { cwd: repoPath }));
  } catch {
    return null;
  }
  const url = stdout.trim();
  const match = GITHUB_SSH_RE.exec(url) ?? GITHUB_HTTPS_RE.exec(url);
  if (!match) return null;
  return { owner: match[1], repo: match[2] };
}
```

Adjust the `execImpl` call signature to match whatever `execFileAsync`/`exec` wrapper `git-log.ts` already uses elsewhere in the file (look at `getOriginStatus` or `getBranchTips` immediately above for the exact call shape — cwd option, args array format — before finalizing this).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run test/scanner/git-log.test.ts -t "getGithubRemote"`
Expected: PASS, all 5 cases.

- [ ] **Step 5: Commit**

```bash
git add src/scanner/git-log.ts test/scanner/git-log.test.ts
git commit -m "feat: detect GitHub origin remote for repo-detail GitHub status"
```

---

## Task 2: `github-status.ts` — pure GraphQL response parser

**Files:**
- Create: `src/github/github-status.ts`
- Test: `test/github/github-status.test.ts`

**Interfaces:**
- Consumes: nothing (pure function, takes raw parsed JSON)
- Produces: `GithubStatusMap` type and `parseGithubResponse(rawJson: unknown, commitHashes: string[]): GithubStatusMap` — consumed by Task 3 (`github-client.ts`)

```typescript
export interface GithubStatusMap {
  [commitHash: string]: {
    ciStatus: "passing" | "failing" | "running" | "none";
    prNumber?: number;
  };
}
```

- [ ] **Step 1: Write the failing tests**

```typescript
// test/github/github-status.test.ts
import { describe, it, expect } from "vitest";
import { parseGithubResponse } from "../../src/github/github-status";

const HASH_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const HASH_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const HASH_C = "cccccccccccccccccccccccccccccccccccccccc".slice(0, 40);

describe("parseGithubResponse", () => {
  it("maps a passing check suite", () => {
    const raw = {
      data: {
        repository: {
          [`commit_${HASH_A}`]: { checkSuites: { nodes: [{ status: "COMPLETED", conclusion: "SUCCESS" }] } },
          pullRequests: { nodes: [] },
        },
      },
    };
    const result = parseGithubResponse(raw, [HASH_A]);
    expect(result[HASH_A].ciStatus).toBe("passing");
    expect(result[HASH_A].prNumber).toBeUndefined();
  });

  it("maps a failing check suite", () => {
    const raw = {
      data: {
        repository: {
          [`commit_${HASH_A}`]: { checkSuites: { nodes: [{ status: "COMPLETED", conclusion: "FAILURE" }] } },
          pullRequests: { nodes: [] },
        },
      },
    };
    expect(parseGithubResponse(raw, [HASH_A])[HASH_A].ciStatus).toBe("failing");
  });

  it("maps a running check suite", () => {
    const raw = {
      data: {
        repository: {
          [`commit_${HASH_A}`]: { checkSuites: { nodes: [{ status: "IN_PROGRESS", conclusion: null }] } },
          pullRequests: { nodes: [] },
        },
      },
    };
    expect(parseGithubResponse(raw, [HASH_A])[HASH_A].ciStatus).toBe("running");
  });

  it("maps a commit with no check suite at all to 'none'", () => {
    const raw = {
      data: {
        repository: {
          [`commit_${HASH_A}`]: { checkSuites: { nodes: [] } },
          pullRequests: { nodes: [] },
        },
      },
    };
    expect(parseGithubResponse(raw, [HASH_A])[HASH_A].ciStatus).toBe("none");
  });

  it("maps multiple open PRs to their distinct head commits (stacked PRs)", () => {
    const raw = {
      data: {
        repository: {
          [`commit_${HASH_A}`]: { checkSuites: { nodes: [] } },
          [`commit_${HASH_B}`]: { checkSuites: { nodes: [] } },
          pullRequests: {
            nodes: [
              { number: 10, headRefOid: HASH_A },
              { number: 11, headRefOid: HASH_B },
            ],
          },
        },
      },
    };
    const result = parseGithubResponse(raw, [HASH_A, HASH_B]);
    expect(result[HASH_A].prNumber).toBe(10);
    expect(result[HASH_B].prNumber).toBe(11);
  });

  it("omits a commit hash entirely when the GraphQL alias is missing from the response", () => {
    const raw = { data: { repository: { pullRequests: { nodes: [] } } } };
    const result = parseGithubResponse(raw, [HASH_C]);
    expect(result[HASH_C]).toBeUndefined();
  });

  it("throws when the response contains a GraphQL errors array", () => {
    const raw = { errors: [{ message: "Bad credentials" }] };
    expect(() => parseGithubResponse(raw, [HASH_A])).toThrow("Bad credentials");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/github/github-status.test.ts`
Expected: FAIL — module `src/github/github-status.ts` does not exist.

- [ ] **Step 3: Implement**

```typescript
// src/github/github-status.ts
export interface GithubStatusMap {
  [commitHash: string]: {
    ciStatus: "passing" | "failing" | "running" | "none";
    prNumber?: number;
  };
}

interface CheckSuiteNode {
  status: string;
  conclusion: string | null;
}

interface RawRepositoryPayload {
  pullRequests?: { nodes: { number: number; headRefOid: string }[] };
  [alias: string]: { checkSuites: { nodes: CheckSuiteNode[] } } | { nodes: { number: number; headRefOid: string }[] } | undefined;
}

function aliasFor(hash: string): string {
  return `commit_${hash}`;
}

function ciStatusFor(nodes: CheckSuiteNode[]): "passing" | "failing" | "running" | "none" {
  if (nodes.length === 0) return "none";
  const suite = nodes[0];
  if (suite.status === "IN_PROGRESS" || suite.status === "QUEUED") return "running";
  if (suite.conclusion === "SUCCESS") return "passing";
  if (suite.conclusion === "FAILURE" || suite.conclusion === "ERROR" || suite.conclusion === "TIMED_OUT") {
    return "failing";
  }
  return "none";
}

export function parseGithubResponse(rawJson: unknown, commitHashes: string[]): GithubStatusMap {
  const parsed = rawJson as { data?: { repository?: RawRepositoryPayload }; errors?: { message: string }[] };
  if (parsed.errors && parsed.errors.length > 0) {
    throw new Error(parsed.errors[0].message);
  }

  const repository = parsed.data?.repository;
  const result: GithubStatusMap = {};
  if (!repository) return result;

  for (const hash of commitHashes) {
    const commitPayload = repository[aliasFor(hash)] as { checkSuites: { nodes: CheckSuiteNode[] } } | undefined;
    if (!commitPayload) continue;
    result[hash] = { ciStatus: ciStatusFor(commitPayload.checkSuites.nodes) };
  }

  const prNodes = repository.pullRequests?.nodes ?? [];
  for (const pr of prNodes) {
    if (result[pr.headRefOid]) {
      result[pr.headRefOid].prNumber = pr.number;
    }
  }

  return result;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run test/github/github-status.test.ts`
Expected: PASS, all 7 cases.

- [ ] **Step 5: Commit**

```bash
git add src/github/github-status.ts test/github/github-status.test.ts
git commit -m "feat: parse GitHub GraphQL check-suite and PR response into GithubStatusMap"
```

---

## Task 3: `github-client.ts` — batched GraphQL request

**Files:**
- Create: `src/github/github-client.ts`
- Test: `test/github/github-client.test.ts`

**Interfaces:**
- Consumes: `parseGithubResponse`, `GithubStatusMap` from Task 2 (`src/github/github-status.ts`)
- Produces: `fetchGithubStatus(owner: string, repo: string, commitHashes: string[], token: string, fetchImpl?: typeof fetch): Promise<GithubStatusMap>` — consumed by Task 4 (`repo-detail-view.ts`)

- [ ] **Step 1: Write the failing tests**

```typescript
// test/github/github-client.test.ts
import { describe, it, expect, vi } from "vitest";
import { fetchGithubStatus } from "../../src/github/github-client";

const HASH_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function mockFetch(body: unknown, ok = true) {
  return vi.fn().mockResolvedValue({
    ok,
    json: async () => body,
  });
}

describe("fetchGithubStatus", () => {
  it("POSTs to the GraphQL endpoint with an Authorization header from the token", async () => {
    const fetchImpl = mockFetch({ data: { repository: { pullRequests: { nodes: [] } } } });
    await fetchGithubStatus("acme", "widgets", [HASH_A], "tok_123", fetchImpl as unknown as typeof fetch);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://api.github.com/graphql");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("bearer tok_123");
  });

  it("aliases every input commit hash in the query", async () => {
    const HASH_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const fetchImpl = mockFetch({ data: { repository: { pullRequests: { nodes: [] } } } });
    await fetchGithubStatus("acme", "widgets", [HASH_A, HASH_B], "tok", fetchImpl as unknown as typeof fetch);

    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body.query).toContain(`commit_${HASH_A}: object(oid: "${HASH_A}")`);
    expect(body.query).toContain(`commit_${HASH_B}: object(oid: "${HASH_B}")`);
  });

  it("resolves a parsed GithubStatusMap on success", async () => {
    const fetchImpl = mockFetch({
      data: {
        repository: {
          [`commit_${HASH_A}`]: { checkSuites: { nodes: [{ status: "COMPLETED", conclusion: "SUCCESS" }] } },
          pullRequests: { nodes: [] },
        },
      },
    });
    const result = await fetchGithubStatus("acme", "widgets", [HASH_A], "tok", fetchImpl as unknown as typeof fetch);
    expect(result[HASH_A].ciStatus).toBe("passing");
  });

  it("rejects when the HTTP response is not ok", async () => {
    const fetchImpl = mockFetch({}, false);
    await expect(
      fetchGithubStatus("acme", "widgets", [HASH_A], "bad-token", fetchImpl as unknown as typeof fetch)
    ).rejects.toThrow();
  });

  it("rejects when the GraphQL response contains an errors array", async () => {
    const fetchImpl = mockFetch({ errors: [{ message: "Bad credentials" }] });
    await expect(
      fetchGithubStatus("acme", "widgets", [HASH_A], "bad-token", fetchImpl as unknown as typeof fetch)
    ).rejects.toThrow("Bad credentials");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/github/github-client.test.ts`
Expected: FAIL — module `src/github/github-client.ts` does not exist.

- [ ] **Step 3: Implement**

```typescript
// src/github/github-client.ts
import { parseGithubResponse, type GithubStatusMap } from "./github-status";

function buildQuery(owner: string, repo: string, commitHashes: string[]): string {
  const commitFields = commitHashes
    .map(
      (hash) =>
        `commit_${hash}: object(oid: "${hash}") { ... on Commit { checkSuites(last: 1) { nodes { status conclusion } } } }`
    )
    .join("\n    ");

  return `
    query {
      repository(owner: "${owner}", name: "${repo}") {
        ${commitFields}
        pullRequests(states: OPEN, first: 50) {
          nodes { number headRefOid }
        }
      }
    }
  `;
}

export async function fetchGithubStatus(
  owner: string,
  repo: string,
  commitHashes: string[],
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<GithubStatusMap> {
  const response = await fetchImpl("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query: buildQuery(owner, repo, commitHashes) }),
  });

  if (!response.ok) {
    throw new Error(`GitHub API responded ${response.status}`);
  }

  const rawJson = await response.json();
  return parseGithubResponse(rawJson, commitHashes);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run test/github/github-client.test.ts`
Expected: PASS, all 5 cases.

- [ ] **Step 5: Commit**

```bash
git add src/github/github-client.ts test/github/github-client.test.ts
git commit -m "feat: batched GraphQL client for GitHub check-suite and PR status"
```

---

## Task 4: Settings — GitHub token field

**Files:**
- Modify: `src/settings.ts`
- Modify: `src/main.ts` (`CodingDashboardSettingTab.display()`)

**Interfaces:**
- Consumes: nothing new
- Produces: `CodingDashboardSettings.githubToken: string` — consumed by Task 5 (`repo-detail-view.ts`)

No test file for this task — `main.ts`'s settings tab has no existing unit tests (Obsidian `PluginSettingTab` dependency, same as the rest of `main.ts`); verified via `tsc` + manual check, consistent with the plugin's established pattern for Obsidian-API-coupled files.

- [ ] **Step 1: Add the field to the settings type**

Edit `src/settings.ts`:

```typescript
export interface CodingDashboardSettings {
  pollIntervalMs: number;
  githubToken: string;
}

export const DEFAULT_SETTINGS: CodingDashboardSettings = {
  pollIntervalMs: 15_000,
  githubToken: "",
};
```

- [ ] **Step 2: Add the field to the settings tab UI**

In `src/main.ts`, inside `CodingDashboardSettingTab.display()`, after the existing "Poll interval" `Setting` block:

```typescript
new Setting(this.containerEl)
  .setName("GitHub token")
  .setDesc(
    "Personal access token (repo scope, or Checks: Read + Pull requests: Read for fine-grained) used to show CI/PR status on repos with a github.com origin. Leave blank to disable."
  )
  .addText((text) => {
    text.inputEl.type = "password";
    text.setValue(this.plugin.settings.githubToken).onChange(async (value) => {
      this.plugin.settings.githubToken = value;
      await this.plugin.saveSettings();
    });
  });
```

- [ ] **Step 3: Verify with tsc**

Run: `npx tsc --noEmit`
Expected: no output (clean).

- [ ] **Step 4: Manual check**

Run: `npm run build`, reload the plugin in Obsidian, open Settings → Coding Dashboard. Confirm a "GitHub token" password field appears below "Poll interval", typing into it and closing/reopening settings preserves the value (persisted to `data.json`).

- [ ] **Step 5: Commit**

```bash
git add src/settings.ts src/main.ts
git commit -m "feat: GitHub token setting for CI/PR status"
```

---

## Task 5: Wire GitHub fetch into `repo-detail-view.ts` (new poll timer)

**Files:**
- Modify: `src/views/repo-detail-view.ts`
- Modify: `src/main.ts` (pass `settings.githubToken` into `RepoDetailView`, matching how `DashboardView` already receives `pollIntervalMs`)

**Interfaces:**
- Consumes: `getGithubRemote` (Task 1), `fetchGithubStatus`, `GithubStatusMap` (Task 3), `CodingDashboardSettings.githubToken` (Task 4)
- Produces: `RepoDetailData.githubStatus?: GithubStatusMap` on the object passed to `renderRepoDetail` — consumed by Task 6 (`repo-detail-render.ts`)

Not unit tested — `repo-detail-view.ts` has no existing tests (Obsidian `ItemView` dependency, same as the rest of the file); verified via `tsc` + manual check per the plugin's established pattern, matching how the rest of this file's refresh logic is verified.

- [ ] **Step 1: Add constructor param and poll timer**

`RepoDetailView` currently has a no-arg-beyond-`leaf` constructor (registered in `main.ts` as `new RepoDetailView(leaf)`). Add a `githubToken` param and a `setInterval`/`clearInterval` pair mirroring `DashboardView`'s exact pattern (`src/views/dashboard-view.ts:44-59`):

```typescript
export class RepoDetailView extends ItemView {
  private repoName = "";
  private repoPath = "";
  private selectedWorktreePath = "";
  private isRefreshing = false;
  private githubToken: string;
  private timer: number | null = null;
  private githubStatus: GithubStatusMap | undefined;

  constructor(leaf: WorkspaceLeaf, githubToken: string) {
    super(leaf);
    this.githubToken = githubToken;
  }

  // ... existing getViewType/getDisplayText/getState unchanged ...

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const typed = state as RepoDetailViewState | undefined;
    if (typed?.repoPath) {
      this.repoName = typed.repoName ?? "";
      this.repoPath = typed.repoPath;
      this.selectedWorktreePath = typed.repoPath;
      await this.refresh();
      this.startPolling();
    }
    await super.setState(state, result);
  }

  async onOpen(): Promise<void> {
    if (this.repoPath) {
      await this.refresh();
      this.startPolling();
    }
  }

  async onClose(): Promise<void> {
    if (this.timer !== null) window.clearInterval(this.timer);
  }

  private startPolling(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = window.setInterval(() => void this.refresh(), 15_000);
  }
```

Import `GithubStatusMap` from `../github/github-status` at the top of the file.

- [ ] **Step 2: Fetch GitHub status inside `refresh()`, after the local-git work**

The existing `refresh()` builds `graph` via `buildCommitGraph(commits, branchTips, trunkName)` (only in the non-empty branch — the `branchTips.length === 0 || commits.length === 0` early-return path stays as-is, `githubStatus` simply stays `undefined` there). After `graph` is built and before calling `renderRepoDetail`, insert:

```typescript
if (this.githubToken) {
  const remote = await getGithubRemote(this.repoPath);
  if (remote) {
    const hashes = graph.commits.map((c) => c.hash);
    try {
      this.githubStatus = await fetchGithubStatus(remote.owner, remote.repo, hashes, this.githubToken);
    } catch (err) {
      console.error(`GitHub status fetch failed for ${this.repoPath}:`, err);
      // keep this.githubStatus at its last-known-good value — do not clear it
    }
  }
}
```

Add `githubStatus: this.githubStatus` to both `renderRepoDetail` call sites (the empty-graph early return and the normal path) — `RepoDetailData.githubStatus` is `undefined` by default in the empty-graph case since no fetch runs there, and holds the field's persisted value in the normal case.

Import `getGithubRemote` from `../scanner/git-log` and `fetchGithubStatus` from `../github/github-client` at the top of the file.

- [ ] **Step 3: Update `main.ts`'s registration to pass the token**

In `src/main.ts`, change:

```typescript
this.registerView(REPO_DETAIL_VIEW_TYPE, (leaf) => new RepoDetailView(leaf));
```

to:

```typescript
this.registerView(REPO_DETAIL_VIEW_TYPE, (leaf) => new RepoDetailView(leaf, this.settings.githubToken));
```

Note: unlike `DashboardView.updatePollInterval`, a token change in settings won't reach an already-open `RepoDetailView` instance without closing/reopening the tab — this is an acceptable gap (token changes are rare; the same limitation doesn't exist for poll-interval because that view already had a live-update method built for it in V1, and adding one here is not required by the spec). Do not build a live-update path for this unless asked.

- [ ] **Step 4: Verify with tsc**

Run: `npx tsc --noEmit`
Expected: no output (clean).

- [ ] **Step 5: Run full test suite to confirm no regressions**

Run: `npx vitest run`
Expected: all existing tests still pass (this task touches an untested file, so no new automated coverage here, but must not break the 92 existing V1 tests or Tasks 1-3's new ones).

- [ ] **Step 6: Manual check**

With a GitHub token set in settings (Task 4) and a repo whose origin is on GitHub, open that repo's detail view. Confirm no console errors, `tsc` clean, `npm run build` clean. (Visual confirmation of glyphs/pills happens after Task 6 — this task alone has nothing new to see yet since rendering isn't wired up.)

- [ ] **Step 7: Commit**

```bash
git add src/views/repo-detail-view.ts src/main.ts
git commit -m "feat: poll GitHub status on repo-detail view, new 15s timer"
```

---

## Task 6: Render CI glyph and PR pill on graph nodes

**Files:**
- Modify: `src/views/repo-detail-render.ts`
- Modify: `styles.css` (glyph/pill styling, Obsidian theme vars only, matching the file's existing convention)
- Test: `test/views/repo-detail-render.test.ts`

**Interfaces:**
- Consumes: `RepoDetailData.githubStatus?: GithubStatusMap` (Task 5)
- Produces: nothing further downstream (leaf of the chain)

- [ ] **Step 1: Write the failing tests**

Add to `test/views/repo-detail-render.test.ts`, following the file's existing fixture-building conventions (check how existing tests construct a minimal `RepoDetailData`/`CommitGraph` fixture before writing these, to match the exact helper shapes already in use):

```typescript
describe("GitHub status rendering", () => {
  it("renders a passing glyph under a commit with ciStatus 'passing'", () => {
    const data = buildFixtureData({
      githubStatus: { [FIXTURE_HASH]: { ciStatus: "passing" } },
    });
    renderRepoDetail(container, data, callbacks);
    const glyph = container.querySelector(`[data-hash="${FIXTURE_HASH}"] + .cd-node-ci`);
    expect(glyph?.textContent).toBe("✓");
  });

  it("renders a failing glyph for ciStatus 'failing'", () => {
    const data = buildFixtureData({ githubStatus: { [FIXTURE_HASH]: { ciStatus: "failing" } } });
    renderRepoDetail(container, data, callbacks);
    const glyph = container.querySelector(`[data-hash="${FIXTURE_HASH}"] + .cd-node-ci`);
    expect(glyph?.textContent).toBe("✗");
  });

  it("renders a running glyph for ciStatus 'running'", () => {
    const data = buildFixtureData({ githubStatus: { [FIXTURE_HASH]: { ciStatus: "running" } } });
    renderRepoDetail(container, data, callbacks);
    const glyph = container.querySelector(`[data-hash="${FIXTURE_HASH}"] + .cd-node-ci`);
    expect(glyph?.textContent).toBe("◐");
  });

  it("renders no CI glyph for ciStatus 'none' (no check suite configured)", () => {
    const data = buildFixtureData({ githubStatus: { [FIXTURE_HASH]: { ciStatus: "none" } } });
    renderRepoDetail(container, data, callbacks);
    const glyph = container.querySelector(`[data-hash="${FIXTURE_HASH}"] + .cd-node-ci`);
    expect(glyph).toBeNull();
  });

  it("renders a PR pill on the commit a PR points at", () => {
    const data = buildFixtureData({
      githubStatus: { [FIXTURE_HASH]: { ciStatus: "none", prNumber: 42 } },
    });
    renderRepoDetail(container, data, callbacks);
    const pill = container.querySelector(".cd-node-pr");
    expect(pill?.textContent).toBe("#42");
  });

  it("renders no glyph or pill anywhere when githubStatus is undefined (V1 parity)", () => {
    const data = buildFixtureData({ githubStatus: undefined });
    renderRepoDetail(container, data, callbacks);
    expect(container.querySelector(".cd-node-ci")).toBeNull();
    expect(container.querySelector(".cd-node-pr")).toBeNull();
  });

  it("renders no glyph or pill for a commit missing from githubStatus entirely", () => {
    const data = buildFixtureData({ githubStatus: {} });
    renderRepoDetail(container, data, callbacks);
    expect(container.querySelector(`[data-hash="${FIXTURE_HASH}"] ~ .cd-node-ci`)).toBeNull();
  });
});
```

`buildFixtureData` here is a stand-in name — use whichever fixture-building helper (or inline object literal) the existing tests in this file already use for `RepoDetailData`, extended with a `githubStatus` field. `FIXTURE_HASH` should be whatever commit hash the file's existing fixture graph already uses for its first/only commit — read the top of the test file to get the exact value before writing these assertions.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/views/repo-detail-render.test.ts -t "GitHub status rendering"`
Expected: FAIL — no `.cd-node-ci`/`.cd-node-pr` elements exist yet.

- [ ] **Step 3: Implement**

In `src/views/repo-detail-render.ts`, extend `RepoDetailData`:

```typescript
export interface RepoDetailData {
  repoName: string;
  repoPath: string;
  graph: CommitGraph;
  originHash: string | null;
  ahead: number;
  fileTree: FileTreeNode[];
  now?: number;
  worktrees?: WorktreeInfo[];
  selectedWorktreePath?: string;
  githubStatus?: GithubStatusMap;
}
```

Import `GithubStatusMap` from `../github/github-status`.

Inside the `for (const commit of laidOut)` loop (around line 219, right after the existing `metaText`/`svg.appendChild(metaText)` block), add:

```typescript
const status = data.githubStatus?.[commit.hash];
if (status) {
  if (status.ciStatus !== "none") {
    const glyphText = status.ciStatus === "passing" ? "✓" : status.ciStatus === "failing" ? "✗" : "◐";
    const ciGlyph = document.createElementNS(SVG_NS, "text");
    ciGlyph.setAttribute("class", "cd-node-ci");
    ciGlyph.setAttribute("x", String(commit.px));
    ciGlyph.setAttribute("y", String(commit.py + NODE_RADIUS + 44));
    ciGlyph.setAttribute("text-anchor", "middle");
    ciGlyph.textContent = glyphText;
    svg.appendChild(ciGlyph);
  }
  if (status.prNumber !== undefined) {
    const prPill = document.createElementNS(SVG_NS, "text");
    prPill.setAttribute("class", "cd-node-pr");
    prPill.setAttribute("x", String(commit.px));
    prPill.setAttribute("y", String(commit.py - NODE_RADIUS - 8));
    prPill.setAttribute("text-anchor", "middle");
    prPill.textContent = `#${status.prNumber}`;
    svg.appendChild(prPill);
  }
}
```

Note: the test assertions above use `[data-hash="..."] + .cd-node-ci` (adjacent-sibling selector) because `circle.dataset.hash = commit.hash` is set on the `circle` element earlier in the loop (line 228) and the new glyph is appended as a later sibling within the same `svg` — if step 1's tests fail on selector specifics, adjust the query to match actual DOM order (glyph is appended after message/meta text, i.e. 3rd-plus sibling after the circle, not immediately adjacent) — use `svg.querySelectorAll(".cd-node-ci")` scoped checks instead of strict sibling combinators if that proves more reliable.

- [ ] **Step 4: Add CSS**

In `styles.css`, following the file's existing convention (Obsidian theme vars only — check how `.cd-node-message`/`.cd-node-meta` are styled immediately above and match font/color approach):

```css
.cd-node-ci {
  font-size: 11px;
  fill: var(--text-muted);
}

.cd-node-pr {
  font-size: 10px;
  fill: var(--text-accent);
  font-family: var(--font-monospace);
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run test/views/repo-detail-render.test.ts`
Expected: PASS, including all pre-existing tests in this file (no V1 regressions) plus the new GitHub status cases.

- [ ] **Step 6: Run full suite, tsc, and build**

Run: `npx vitest run && npx tsc --noEmit && npm run build`
Expected: all tests pass, tsc clean, build succeeds.

- [ ] **Step 7: Manual check**

With a GitHub token set and a repo with GitHub CI configured (a passing/failing/running check on a visible commit, and ideally one open PR), open that repo's detail view in Obsidian. Confirm glyphs and pills render in the right position under/above the right nodes, and that a repo with no token set or a non-GitHub origin renders exactly as it did before this feature (no visual change).

- [ ] **Step 8: Commit**

```bash
git add src/views/repo-detail-render.ts styles.css test/views/repo-detail-render.test.ts
git commit -m "feat: render CI-check glyph and open-PR pill on commit graph nodes"
```

---

## Final Verification

- [ ] **Full suite**: `npx vitest run` — expect all tests green (92 existing + new tests from Tasks 1, 2, 3, 6).
- [ ] **Type check**: `npx tsc --noEmit` — expect no output.
- [ ] **Build**: `npm run build` — expect `main.js` written with no errors.
- [ ] **Manual end-to-end**: reload the plugin in Obsidian, set a GitHub token in settings, open a repo-detail view for a repo with a `github.com` origin and existing CI/PR activity. Confirm glyphs/pills appear and update on the new 15s poll (e.g. watch a running check move to passing without closing the tab). Confirm a repo with no token, or a non-GitHub origin, renders identically to before this feature shipped.
