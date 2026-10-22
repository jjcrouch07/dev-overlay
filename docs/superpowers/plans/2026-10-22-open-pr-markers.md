# Open PR Markers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show each open GitHub PR as a badge on its branch's tip on the graph, with a hover/pin link to the branch it merges into.

**Architecture:** Widen the existing GitHub GraphQL query to return open-PR details. A pure model (`pr-markers.ts`) matches PRs to ledger rows by branch name and computes geometry from the ledger scene. A drawer (`pr-draw.ts`) paints badges and the hover/pin preview, mirroring `ghost-draw.ts`. `repo-detail-view.ts` keeps the PR list beside `githubStatus`; `repo-detail-render.ts` draws it after the ghosts.

**Tech Stack:** TypeScript, Obsidian plugin, SVG via DOM, vitest + happy-dom, esbuild.

**Spec:** `docs/superpowers/specs/2026-10-22-open-pr-markers-design.md`

## Global Constraints

- Open PRs only; GitHub only (`github.com` origin and a token set); no GitLab.
- PRs from forks are skipped (`isCrossRepository`).
- Only the newest 50 open PRs are fetched (`pullRequests(states: OPEN, first: 50)`).
- No change to layout, scale, rows, strands, or the existing CI badges.
- Existing `github-status` and `github-client` tests keep passing unchanged.
- No token, non-GitHub remote, or failed fetch: draw nothing, add no error UI; keep last good PR list on failure.
- Badge is a pill. Colour is `var(--color-purple)`; CI colours reuse `--color-green`, `--color-red`, `--color-yellow`.
- One pin at a time. Esc or a click on empty graph unpins. A plain click on an unpinned badge only pins; clicking the `#N` text of a pinned badge opens the PR.
- UI loading/dialog rules from the user's global CLAUDE.md: no native `alert/confirm/prompt`; this feature has no async button, so no spinner is needed. Opening the PR uses the existing `window.open`-style helper (see Task 4).
- Worktree `feat/open-pr-markers` off `main`; merge `--no-ff` into `main` locally; no push, tag or deploy.
- Commits: Conventional Commits, each ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Spec amendments (found while reading the code; the plan wins over the spec)

1. `fetchGithubStatus` keeps returning a `GithubStatusMap` so its existing tests stay unchanged. A new `fetchGithubData` returns `{ status, prs }`; `fetchGithubStatus` calls it.
2. `buildPrMarkers` takes the ledger and ledger scene (not `tracks`): the ledger rows already carry branch names and tips, and the scene carries x/y.
3. `pr-markers.ts` holds both the model and the geometry; there is no separate `pr-scene.ts`.

Task 1 edits the spec to match.

## Review Focus

- A PR whose head branch is on GitHub only (no local copy): ledger row still has the name, so the badge shows. Pinned by Task 2 test.
- A PR whose head and base are the same row (a PR into itself cannot exist, but a stale name match can): no line, no ring. Pinned by Task 2.
- Two PRs on one tip (e.g. `dev` and `main` targets): badges must not overlap. Pinned by Task 2.
- A pinned PR that gets merged or closed between refreshes: the pin must drop, not throw. Pinned by Task 3.
- PR author deleted (`author: null` from GitHub): shows "unknown", no crash. Pinned by Task 1.

## File Structure

- Modify `src/github/github-status.ts`: add `OpenPr`, `parseOpenPrs`.
- Modify `src/github/github-client.ts`: widen query; add `fetchGithubData`.
- Create `src/graph/pr-markers.ts`: pure model + geometry.
- Create `src/views/pr-draw.ts`: SVG drawing, hover, pin, dismiss.
- Modify `src/views/repo-detail-view.ts`: hold `openPrs`, call `fetchGithubData`.
- Modify `src/views/repo-detail-render.ts`: `openPrs` on `RepoDetailData` and the render key; draw after ghosts; pin map.
- Modify `styles.css`: `.cd-pr-*` rules.
- Tests: `test/github/github-status.test.ts`, `test/github/github-client.test.ts`, `test/graph/pr-markers.test.ts` (new), `test/views/pr-draw.test.ts` (new), `test/views/styles-contract.test.ts`.

## Setup (once)

The worktree has no `node_modules` (it is gitignored). From the worktree root:

```bash
ln -s ../../../node_modules node_modules
npx vitest run 2>&1 | tail -5
```

Expected: the full existing suite passes (this is the baseline).

---

### Task 1: Fetch and parse open PRs

**Files:**
- Modify: `src/github/github-status.ts`
- Modify: `src/github/github-client.ts`
- Modify: `docs/superpowers/specs/2026-10-22-open-pr-markers-design.md` (apply the three amendments above)
- Test: `test/github/github-status.test.ts`, `test/github/github-client.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface OpenPr {
    number: number; title: string; url: string; author: string;
    head: string;      // headRefName
    base: string;      // baseRefName
    headHash: string;  // headRefOid
  }
  export function parseOpenPrs(rawJson: unknown): OpenPr[]
  export interface GithubData { status: GithubStatusMap; prs: OpenPr[] }
  export async function fetchGithubData(owner, repo, commitHashes, token, fetchImpl?): Promise<GithubData>
  ```
  `fetchGithubStatus` keeps its current signature and return type.

- [ ] **Step 1: Write the failing parser tests**

Append to `test/github/github-status.test.ts` (and add `parseOpenPrs` to the import on line 3):

```ts
describe("parseOpenPrs", () => {
  const node = (over: Record<string, unknown> = {}) => ({
    number: 42,
    title: "Add login form",
    url: "https://github.com/acme/widgets/pull/42",
    headRefName: "feature/login-form",
    baseRefName: "dev",
    headRefOid: "a".repeat(40),
    isCrossRepository: false,
    author: { login: "jjcrouch07" },
    ...over,
  });
  const raw = (nodes: unknown[]) => ({ data: { repository: { pullRequests: { nodes } } } });

  it("maps a PR node to an OpenPr", () => {
    expect(parseOpenPrs(raw([node()]))).toEqual([
      {
        number: 42,
        title: "Add login form",
        url: "https://github.com/acme/widgets/pull/42",
        author: "jjcrouch07",
        head: "feature/login-form",
        base: "dev",
        headHash: "a".repeat(40),
      },
    ]);
  });

  it("skips PRs from forks", () => {
    expect(parseOpenPrs(raw([node({ isCrossRepository: true })]))).toEqual([]);
  });

  it("says unknown when the author account is gone", () => {
    expect(parseOpenPrs(raw([node({ author: null })]))[0].author).toBe("unknown");
  });

  it("skips a node missing a branch name", () => {
    expect(parseOpenPrs(raw([node({ headRefName: undefined }), node({ baseRefName: "" })]))).toEqual([]);
  });

  it("returns an empty list when there is no repository", () => {
    expect(parseOpenPrs({ data: {} })).toEqual([]);
    expect(parseOpenPrs({})).toEqual([]);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run test/github/github-status.test.ts`
Expected: FAIL, `parseOpenPrs is not a function` (or import error).

- [ ] **Step 3: Implement `parseOpenPrs`**

In `src/github/github-status.ts`, add below the `GithubStatusMap` interface:

```ts
export interface OpenPr {
  number: number;
  title: string;
  url: string;
  author: string;
  /** headRefName: the branch the PR comes from. */
  head: string;
  /** baseRefName: the branch it would merge into. */
  base: string;
  /** headRefOid: the commit at the PR's tip. */
  headHash: string;
}

interface RawPrNode {
  number?: number;
  title?: string;
  url?: string;
  headRefName?: string;
  baseRefName?: string;
  headRefOid?: string;
  isCrossRepository?: boolean;
  author?: { login?: string } | null;
}
```

Change the two `{ number: number; headRefOid: string }[]` shapes inside `RawRepositoryPayload` to `RawPrNode[]` (keep the field names `pullRequests?: { nodes: RawPrNode[] }` and the index-signature union member `{ nodes: RawPrNode[] }`). The existing loop at the bottom of `parseGithubResponse` reads `pr.headRefOid` and `pr.number`; add `if (pr.headRefOid === undefined || pr.number === undefined) continue;` before using them so the widened optional types compile.

Append at the end of the file:

```ts
/** The open, same-repository PRs in a GraphQL response. Nodes missing a branch name are dropped. */
export function parseOpenPrs(rawJson: unknown): OpenPr[] {
  const parsed = rawJson as { data?: { repository?: { pullRequests?: { nodes?: RawPrNode[] } } } };
  const nodes = parsed.data?.repository?.pullRequests?.nodes ?? [];
  const out: OpenPr[] = [];
  for (const n of nodes) {
    if (n.isCrossRepository) continue;
    if (!n.headRefName || !n.baseRefName || n.number === undefined || !n.headRefOid) continue;
    out.push({
      number: n.number,
      title: n.title ?? "",
      url: n.url ?? "",
      author: n.author?.login ?? "unknown",
      head: n.headRefName,
      base: n.baseRefName,
      headHash: n.headRefOid,
    });
  }
  return out;
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run test/github/github-status.test.ts`
Expected: PASS (new and old tests).

- [ ] **Step 5: Write the failing client tests**

In `test/github/github-client.test.ts` change the import to `import { fetchGithubStatus, fetchGithubData } from "../../src/github/github-client";` and append:

```ts
describe("fetchGithubData", () => {
  it("asks for the fields an open PR marker needs", async () => {
    const fetchImpl = mockFetch({ data: { repository: { pullRequests: { nodes: [] } } } });
    await fetchGithubData("acme", "widgets", [HASH_A], "tok", fetchImpl as unknown as typeof fetch);
    const { query } = JSON.parse(fetchImpl.mock.calls[0][1].body);
    for (const field of ["title", "url", "headRefName", "baseRefName", "headRefOid", "isCrossRepository", "author { login }"]) {
      expect(query).toContain(field);
    }
  });

  it("returns the CI status map and the open PRs from one response", async () => {
    const fetchImpl = mockFetch({
      data: {
        repository: {
          [`commit_${HASH_A}`]: { statusCheckRollup: { state: "SUCCESS" } },
          pullRequests: {
            nodes: [
              { number: 7, title: "T", url: "u", headRefName: "feat", baseRefName: "main", headRefOid: HASH_A, isCrossRepository: false, author: { login: "pat" } },
            ],
          },
        },
      },
    });
    const { status, prs } = await fetchGithubData("acme", "widgets", [HASH_A], "tok", fetchImpl as unknown as typeof fetch);
    expect(status[HASH_A]).toEqual({ ciStatus: "passing", prNumber: 7 });
    expect(prs).toEqual([{ number: 7, title: "T", url: "u", author: "pat", head: "feat", base: "main", headHash: HASH_A }]);
  });

  it("rejects on an HTTP error like fetchGithubStatus does", async () => {
    await expect(fetchGithubData("a", "b", [HASH_A], "t", mockFetch({}, false) as unknown as typeof fetch)).rejects.toThrow();
  });
});
```

- [ ] **Step 6: Run to verify it fails**

Run: `npx vitest run test/github/github-client.test.ts`
Expected: FAIL, `fetchGithubData is not a function`.

- [ ] **Step 7: Implement the client change**

In `src/github/github-client.ts`:

1. Change the import to `import { parseGithubResponse, parseOpenPrs, type GithubStatusMap, type OpenPr } from "./github-status";`
2. Replace `nodes { number headRefOid }` in `buildQuery` with:
   `nodes { number title url headRefName baseRefName headRefOid isCrossRepository author { login } }`
3. Replace `fetchGithubStatus` with:

```ts
export interface GithubData {
  status: GithubStatusMap;
  prs: OpenPr[];
}

export async function fetchGithubData(
  owner: string,
  repo: string,
  commitHashes: string[],
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<GithubData> {
  const response = await fetchImpl("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query: buildQuery(owner, repo, commitHashes) }),
    signal: timeoutSignal(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`GitHub API responded ${response.status}`);
  }

  const rawJson = await response.json();
  return { status: parseGithubResponse(rawJson, commitHashes), prs: parseOpenPrs(rawJson) };
}

export async function fetchGithubStatus(
  owner: string,
  repo: string,
  commitHashes: string[],
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<GithubStatusMap> {
  return (await fetchGithubData(owner, repo, commitHashes, token, fetchImpl)).status;
}
```

- [ ] **Step 8: Update the spec**

In `docs/superpowers/specs/2026-10-22-open-pr-markers-design.md`: in section 1 replace "`fetchGithubStatus` returns `{ status, prs }`" with "a new `fetchGithubData` returns `{ status, prs }`; `fetchGithubStatus` stays and returns the status map"; in section 2 replace `buildPrMarkers({ prs, tracks, status })` with `buildPrMarkers({ prs, ledger, scene, status })` and add "geometry lives in this file"; delete section 3 (`pr-scene.ts`) and renumber 4-6 to 3-5, folding its stacking and out-of-window sentences into section 2.

- [ ] **Step 9: Run all GitHub tests and typecheck**

Run: `npx vitest run test/github && npx tsc --noEmit 2>&1 | head`
Expected: all PASS; no type errors.

- [ ] **Step 10: Commit**

```bash
git add src/github test/github docs/superpowers/specs/2026-10-22-open-pr-markers-design.md docs/superpowers/plans/2026-10-22-open-pr-markers.md
git commit -m "feat: fetch and parse open pull requests

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 2: PR marker model and geometry

**Files:**
- Create: `src/graph/pr-markers.ts`
- Test: `test/graph/pr-markers.test.ts`

**Interfaces:**
- Consumes: `OpenPr`, `GithubStatusMap` (Task 1 / existing); `Ledger` (`branches[].id`, `.names[].name`, `.sides[]`), `mainName`; `LedgerScene` (`rows[].id/.y`, `strands[]`, `trunk.left/.right/.rows[0].strands[].x1`, `xOfHash`).
- Produces:
  ```ts
  export const PR_BADGE_GAP_PX = 10;      // tip -> badge left edge
  export const PR_BADGE_HEIGHT_PX = 20;
  export const PR_STACK_PX = 22;          // vertical step between badges on one tip
  export const PR_RING_RADIUS_PX = 7;
  export type PrCi = "passing" | "failing" | "running" | "none";
  export interface PrMarker {
    id: string;          // `pr:${number}`
    pr: OpenPr;
    ci: PrCi;
    tipX: number;        // x of the branch tip commit
    rowY: number;        // y of the branch's row
    badgeX: number;      // left edge of the pill
    badgeY: number;      // vertical centre of the pill
    width: number;       // pill width
    numText: string;     // "#42"
    numWidth: number;    // px the number takes, for the click split
    targetText: string;  // "→ dev"
    tooltip: string;
    target: { x: number; y: number } | null;  // ring position, null when the target is not drawn
  }
  export function buildPrMarkers(i: { prs: OpenPr[]; ledger: Ledger; scene: LedgerScene; status?: GithubStatusMap }): PrMarker[]
  ```

- [ ] **Step 1: Write the failing tests**

Create `test/graph/pr-markers.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { buildPrMarkers, PR_BADGE_GAP_PX, PR_STACK_PX } from "../../src/graph/pr-markers";
import type { OpenPr } from "../../src/github/github-status";
import type { Ledger } from "../../src/graph/ledger-model";
import type { LedgerScene } from "../../src/graph/ledger-scene";

const pr = (over: Partial<OpenPr> = {}): OpenPr => ({
  number: 42, title: "Add login form", url: "https://github.com/a/b/pull/42", author: "pat",
  head: "feature/login-form", base: "dev", headHash: "h1", ...over,
});

const ledger = {
  mainName: "main",
  branches: [
    { id: "lane:1", names: [{ name: "dev" }], sides: [{ side: "machine", tipHash: "devtip" }] },
    { id: "lane:2", names: [{ name: "feature/login-form" }], sides: [{ side: "machine", tipHash: "m2" }, { side: "github", tipHash: "g2" }] },
    { id: "lane:3", names: [{ name: "fix/date" }], sides: [{ side: "machine", tipHash: "t3" }] },
  ],
} as unknown as Ledger;

function sceneOf(xs: Record<string, number | undefined>, left = 100, right = 700): LedgerScene {
  return {
    rows: [
      { id: "main", y: 60 }, { id: "lane:1", y: 110 }, { id: "lane:2", y: 154 }, { id: "lane:3", y: 198 },
    ],
    strands: [
      { rowId: "lane:1", side: "machine", x0: 150, x1: 450, y: 113 },
      { rowId: "lane:2", side: "machine", x0: 200, x1: 330, y: 157 },
    ],
    trunk: { left, right, rows: [{ strands: [{ x1: 520 }, { x1: 480 }] }] },
    xOfHash: (h: string) => xs[h],
  } as unknown as LedgerScene;
}
const XS = { g2: 330, m2: 300, t3: 250, devtip: 450 };

describe("buildPrMarkers", () => {
  it("puts a badge after the branch tip on the branch's row, with a ring at the target's line end", () => {
    const [m] = buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf(XS) });
    expect(m).toMatchObject({ id: "pr:42", tipX: 330, rowY: 154, badgeX: 330 + PR_BADGE_GAP_PX, badgeY: 154, numText: "#42", targetText: "→ dev" });
    expect(m.target).toEqual({ x: 450, y: 110 });
  });

  it("prefers the GitHub side's tip, since the PR lives on GitHub", () => {
    const [m] = buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf({ ...XS, g2: 400, m2: 300 }) });
    expect(m.tipX).toBe(400);
  });

  it("uses the trunk row's line end when the PR targets the trunk", () => {
    const [m] = buildPrMarkers({ prs: [pr({ base: "main" })], ledger, scene: sceneOf(XS) });
    expect(m.target).toEqual({ x: 520, y: 60 });
  });

  it("shows the badge but no ring when the target is not drawn", () => {
    const [m] = buildPrMarkers({ prs: [pr({ base: "release/9" })], ledger, scene: sceneOf(XS) });
    expect(m.targetText).toBe("→ release/9");
    expect(m.target).toBeNull();
  });

  it("gives no ring when the target row is the branch's own row", () => {
    const [m] = buildPrMarkers({ prs: [pr({ base: "feature/login-form" })], ledger, scene: sceneOf(XS) });
    expect(m.target).toBeNull();
  });

  it("skips a PR whose branch has no row", () => {
    expect(buildPrMarkers({ prs: [pr({ head: "gone/branch" })], ledger, scene: sceneOf(XS) })).toEqual([]);
  });

  it("skips a PR whose tip is not in the graph or is outside the window", () => {
    expect(buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf({}) })).toEqual([]);
    expect(buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf({ ...XS, g2: 900 }) })).toEqual([]);
    expect(buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf({ ...XS, g2: 50 }) })).toEqual([]);
  });

  it("clamps the ring into the window", () => {
    const [m] = buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf({ ...XS, devtip: 450 }, 100, 400) });
    expect(m.target?.x).toBe(400);
  });

  it("stacks two PRs on the same tip so the badges do not overlap", () => {
    const out = buildPrMarkers({ prs: [pr(), pr({ number: 43, base: "main" })], ledger, scene: sceneOf(XS) });
    expect(out.map((m) => m.badgeY)).toEqual([154, 154 + PR_STACK_PX]);
  });

  it("reads CI from the status map by head commit, defaulting to none", () => {
    const status = { h1: { ciStatus: "failing" as const } };
    expect(buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf(XS), status })[0].ci).toBe("failing");
    expect(buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf(XS) })[0].ci).toBe("none");
  });

  it("writes a tooltip with number, title, branches, author and CI", () => {
    const status = { h1: { ciStatus: "passing" as const } };
    const [m] = buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf(XS), status });
    expect(m.tooltip).toBe("#42 Add login form · feature/login-form → dev · by pat · CI passing");
  });

  it("sizes the pill from its text", () => {
    const [m] = buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf(XS) });
    expect(m.width).toBeGreaterThan(m.numWidth);
    expect(m.numWidth).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run test/graph/pr-markers.test.ts`
Expected: FAIL, cannot resolve `pr-markers`.

- [ ] **Step 3: Implement**

Create `src/graph/pr-markers.ts`:

```ts
import type { GithubStatusMap, OpenPr } from "../github/github-status";
import type { Ledger } from "./ledger-model";
import type { LedgerScene } from "./ledger-scene";

export const PR_BADGE_GAP_PX = 10;
export const PR_BADGE_HEIGHT_PX = 20;
export const PR_STACK_PX = 22;
export const PR_RING_RADIUS_PX = 7;
const WINDOW_MARGIN_PX = 12;
const CHAR_PX = 6.6;
const PAD_PX = 8;
const NUM_GAP_PX = 5;

export type PrCi = "passing" | "failing" | "running" | "none";

/** An open PR drawn as a badge after its branch's tip, with where its target branch's line ends. */
export interface PrMarker {
  id: string;
  pr: OpenPr;
  ci: PrCi;
  tipX: number;
  rowY: number;
  badgeX: number;
  badgeY: number;
  width: number;
  numText: string;
  numWidth: number;
  targetText: string;
  tooltip: string;
  target: { x: number; y: number } | null;
}

const CI_WORDS: Record<PrCi, string> = { passing: "CI passing", failing: "CI failing", running: "CI running", none: "no CI result" };

/** Where a row's line ends on screen, whichever side is longer; undefined when the row draws no line. */
function lineEnd(scene: LedgerScene, rowId: string): number | undefined {
  const strands = rowId === "main" ? (scene.trunk.rows[0]?.strands ?? []) : scene.strands.filter((s) => s.rowId === rowId);
  return strands.length === 0 ? undefined : Math.max(...strands.map((s) => s.x1));
}

/**
 * One marker per open PR whose head branch has a row and a tip inside the window. The branch is found by name,
 * not by commit, so a PR still shows when its tip commit was not among those asked about for CI.
 */
export function buildPrMarkers(i: { prs: OpenPr[]; ledger: Ledger; scene: LedgerScene; status?: GithubStatusMap }): PrMarker[] {
  const { ledger, scene } = i;
  const { left, right } = scene.trunk;
  const rowY = new Map(scene.rows.map((r) => [r.id, r.y]));
  const rowOfName = (name: string): string | undefined =>
    name === ledger.mainName ? "main" : ledger.branches.find((b) => b.names.some((n) => n.name === name))?.id;
  const stacked = new Map<string, number>();
  const out: PrMarker[] = [];
  for (const pr of i.prs) {
    const row = ledger.branches.find((b) => b.names.some((n) => n.name === pr.head));
    const y = row ? rowY.get(row.id) : undefined;
    if (!row || y === undefined) continue;
    const tip = row.sides.find((s) => s.side === "github") ?? row.sides[0];
    const tipX = tip ? scene.xOfHash(tip.tipHash) : undefined;
    if (tipX === undefined || tipX < left - WINDOW_MARGIN_PX || tipX > right + WINDOW_MARGIN_PX) continue;

    const targetRow = rowOfName(pr.base);
    const targetY = targetRow === undefined ? undefined : rowY.get(targetRow);
    const endX = targetRow === undefined ? undefined : lineEnd(scene, targetRow);
    const target =
      targetRow === undefined || targetRow === row.id || targetY === undefined || endX === undefined
        ? null
        : { x: Math.min(Math.max(endX, left), right), y: targetY };

    const ci: PrCi = i.status?.[pr.headHash]?.ciStatus ?? "none";
    const numText = `#${pr.number}`;
    const targetText = `→ ${pr.base}`;
    const numWidth = numText.length * CHAR_PX;
    const index = stacked.get(row.id) ?? 0;
    stacked.set(row.id, index + 1);
    out.push({
      id: `pr:${pr.number}`,
      pr,
      ci,
      tipX,
      rowY: y,
      badgeX: tipX + PR_BADGE_GAP_PX,
      badgeY: y + index * PR_STACK_PX,
      width: PAD_PX * 2 + numWidth + NUM_GAP_PX + targetText.length * CHAR_PX,
      numText,
      numWidth,
      targetText,
      tooltip: `${numText} ${pr.title} · ${pr.head} → ${pr.base} · by ${pr.author} · ${CI_WORDS[ci]}`,
      target,
    });
  }
  return out;
}
```

Note: the stack counter is keyed by branch row, so two PRs from one branch stack. (Two PRs with the same head and different bases are the case GitHub allows.)

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run test/graph/pr-markers.test.ts && npx tsc --noEmit 2>&1 | head`
Expected: all PASS; no type errors. If the `Ledger` cast in the test complains about `names: [{ name }]` shape it is already cast via `unknown`, so no change is needed.

- [ ] **Step 5: Commit**

```bash
git add src/graph/pr-markers.ts test/graph/pr-markers.test.ts
git commit -m "feat: model and place open PR markers on the ledger scene

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Draw badges, preview, pin, dismiss, styles

**Files:**
- Create: `src/views/pr-draw.ts`
- Modify: `styles.css` (append after the `.cd-ghost` block near line 864)
- Test: `test/views/pr-draw.test.ts`, `test/views/styles-contract.test.ts`

**Interfaces:**
- Consumes: `PrMarker`, `PR_BADGE_HEIGHT_PX`, `PR_RING_RADIUS_PX` (Task 2).
- Produces:
  ```ts
  export interface PrUi { pinned: string | null }   // a marker id, e.g. "pr:42"
  export interface PrEnv {
    hover: { show(event: MouseEvent, text: string): void; hide(): void };
    openUrl: (url: string) => void;
    /** Every marker id the repo has, so a pin survives its badge scrolling out of view. Defaults to the drawn ones. */
    known?: string[];
  }
  export function drawPrMarks(svg: SVGSVGElement, markers: PrMarker[], ui: PrUi, env: PrEnv): void
  ```
  DOM contract: `g.cd-pr-marks` > `g.cd-pr[data-pr]` > `g.cd-pr-badge[role=button][tabindex=0][aria-pressed]` holding `circle.cd-pr-ci.cd-pr-ci-<ci>`, `rect.cd-pr-pill`, `text.cd-pr-num`, `text.cd-pr-target`; when open, a sibling `path.cd-pr-link` and `circle.cd-pr-ring`.

- [ ] **Step 1: Write the failing tests**

Create `test/views/pr-draw.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import { drawPrMarks, type PrUi } from "../../src/views/pr-draw";
import type { PrMarker } from "../../src/graph/pr-markers";

const NS = "http://www.w3.org/2000/svg";
const marker = (over: Partial<PrMarker> = {}): PrMarker => ({
  id: "pr:42",
  pr: { number: 42, title: "Add login form", url: "https://github.com/a/b/pull/42", author: "pat", head: "feature/x", base: "dev", headHash: "h" },
  ci: "passing", tipX: 300, rowY: 154, badgeX: 310, badgeY: 154, width: 110, numText: "#42", numWidth: 20, targetText: "→ dev",
  tooltip: "#42 Add login form tip", target: { x: 450, y: 110 }, ...over,
});
const newSvg = () => document.createElementNS(NS, "svg") as SVGSVGElement;
const envOf = (over = {}) => ({ hover: { show: vi.fn(), hide: vi.fn() }, openUrl: vi.fn(), ...over });
const ui = (pinned: string | null = null): PrUi => ({ pinned });
const fire = (el: Element, type: string, init: object = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: type === "click", ...init }));
const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
const badge = (svg: SVGSVGElement, id = "pr:42") => svg.querySelector(`g.cd-pr[data-pr="${id}"] g.cd-pr-badge`)!;

describe("drawPrMarks at rest", () => {
  it("draws a focusable badge with the number, the target and a CI ring", () => {
    const svg = newSvg();
    drawPrMarks(svg, [marker()], ui(), envOf());
    const b = badge(svg);
    expect(b.getAttribute("role")).toBe("button");
    expect(b.getAttribute("tabindex")).toBe("0");
    expect(b.getAttribute("aria-label")).toContain("#42");
    expect(b.querySelector("text.cd-pr-num")!.textContent).toBe("#42");
    expect(b.querySelector("text.cd-pr-target")!.textContent).toBe("→ dev");
    expect(svg.querySelector("circle.cd-pr-ci.cd-pr-ci-passing")).not.toBeNull();
    expect(svg.querySelector("path.cd-pr-link")).toBeNull();
    expect(svg.querySelector("circle.cd-pr-ring")).toBeNull();
  });

  it("draws nothing when there are no markers", () => {
    const svg = newSvg();
    drawPrMarks(svg, [], ui("pr:42"), envOf());
    expect(svg.querySelector("g.cd-pr-marks")).toBeNull();
  });

  it("replaces its group on a redraw", () => {
    const svg = newSvg();
    drawPrMarks(svg, [marker()], ui(), envOf());
    drawPrMarks(svg, [marker()], ui(), envOf());
    expect(svg.querySelectorAll("g.cd-pr-marks")).toHaveLength(1);
  });

  it("shows the tooltip on pointing and hides it on leaving", () => {
    const svg = newSvg();
    const env = envOf();
    drawPrMarks(svg, [marker()], ui(), env);
    fire(badge(svg), "mouseenter");
    expect(env.hover.show).toHaveBeenCalledWith(expect.anything(), "#42 Add login form tip");
    fire(badge(svg), "mouseleave");
    expect(env.hover.hide).toHaveBeenCalled();
  });
});

describe("drawPrMarks preview and pin", () => {
  it("draws the dashed link and the ring while pointed at, and removes them on leaving", () => {
    const svg = newSvg();
    drawPrMarks(svg, [marker()], ui(), envOf());
    fire(badge(svg), "mouseenter");
    expect(svg.querySelector("path.cd-pr-link")).not.toBeNull();
    const ring = svg.querySelector("circle.cd-pr-ring")!;
    expect(ring.getAttribute("cx")).toBe("450");
    expect(ring.getAttribute("cy")).toBe("110");
    fire(badge(svg), "mouseleave");
    expect(svg.querySelector("path.cd-pr-link")).toBeNull();
  });

  it("draws no link or ring when the target is not drawn", () => {
    const svg = newSvg();
    drawPrMarks(svg, [marker({ target: null })], ui(), envOf());
    fire(badge(svg), "mouseenter");
    expect(svg.querySelector("path.cd-pr-link")).toBeNull();
    expect(svg.querySelector("circle.cd-pr-ring")).toBeNull();
  });

  it("pins on click and unpins on a second click", () => {
    const svg = newSvg();
    const state = ui();
    drawPrMarks(svg, [marker()], state, envOf());
    fire(badge(svg), "click");
    expect(state.pinned).toBe("pr:42");
    expect(badge(svg).getAttribute("aria-pressed")).toBe("true");
    expect(svg.querySelector("path.cd-pr-link")).not.toBeNull();
    fire(badge(svg), "click");
    expect(state.pinned).toBeNull();
  });

  it("pins with Enter and Space", () => {
    const svg = newSvg();
    const state = ui();
    drawPrMarks(svg, [marker()], state, envOf());
    key(badge(svg), "Enter");
    expect(state.pinned).toBe("pr:42");
    key(badge(svg), " ");
    expect(state.pinned).toBeNull();
  });

  it("unpins on Escape and on a click on empty graph, but not on a click that ended a pan", () => {
    const svg = newSvg();
    const state = ui("pr:42");
    drawPrMarks(svg, [marker()], state, envOf());
    key(svg, "Escape");
    expect(state.pinned).toBeNull();

    state.pinned = "pr:42";
    drawPrMarks(svg, [marker()], state, envOf());
    fire(svg, "mousedown", { clientX: 10, clientY: 10 });
    fire(svg, "click", { clientX: 40, clientY: 10 });
    expect(state.pinned).toBe("pr:42");
    fire(svg, "mousedown", { clientX: 10, clientY: 10 });
    fire(svg, "click", { clientX: 10, clientY: 10 });
    expect(state.pinned).toBeNull();
  });

  it("drops a pin whose PR is no longer open", () => {
    const svg = newSvg();
    const state = ui("pr:99");
    drawPrMarks(svg, [marker()], state, envOf());
    expect(state.pinned).toBeNull();
  });

  it("keeps a pin whose badge scrolled out of view while the PR is still known", () => {
    const svg = newSvg();
    const state = ui("pr:99");
    drawPrMarks(svg, [marker()], state, envOf({ known: ["pr:42", "pr:99"] }));
    expect(state.pinned).toBe("pr:99");
  });
});

describe("drawPrMarks opening the PR", () => {
  it("opens the PR when the number of a pinned badge is clicked", () => {
    const svg = newSvg();
    const env = envOf();
    drawPrMarks(svg, [marker()], ui("pr:42"), env);
    fire(badge(svg).querySelector("text.cd-pr-num")!, "click");
    expect(env.openUrl).toHaveBeenCalledWith("https://github.com/a/b/pull/42");
  });

  it("only pins when the number of an unpinned badge is clicked", () => {
    const svg = newSvg();
    const env = envOf();
    const state = ui();
    drawPrMarks(svg, [marker()], state, env);
    fire(badge(svg).querySelector("text.cd-pr-num")!, "click");
    expect(env.openUrl).not.toHaveBeenCalled();
    expect(state.pinned).toBe("pr:42");
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run test/views/pr-draw.test.ts`
Expected: FAIL, cannot resolve `pr-draw`.

- [ ] **Step 3: Implement the drawer**

Create `src/views/pr-draw.ts`:

```ts
import { PR_BADGE_HEIGHT_PX, PR_RING_RADIUS_PX, type PrMarker } from "../graph/pr-markers";

const SVG_NS = "http://www.w3.org/2000/svg";
const HALF_H = PR_BADGE_HEIGHT_PX / 2;
const TEXT_PAD_PX = 8;
const NUM_GAP_PX = 5;
const CI_RING_PX = 7;
const DRAG_PX = 3; // a press that moves further than this was a pan, not a click

/** The PR pinned open (a marker id), kept by the caller so it survives the graph being redrawn. */
export interface PrUi {
  pinned: string | null;
}
export interface PrEnv {
  hover: { show(event: MouseEvent, text: string): void; hide(): void };
  openUrl: (url: string) => void;
  /** Every marker id the repo has, drawn or not, so a pin survives its badge scrolling out of view. Defaults to the drawn ones. */
  known?: string[];
}

function el(parent: Element, tag: string, attrs: Record<string, string | number> = {}, className?: string): SVGElement {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) e.setAttribute(name, String(value));
  if (className) e.setAttribute("class", className);
  parent.appendChild(e);
  return e as SVGElement;
}

type Wired = SVGSVGElement & { _cdPr?: { ui: PrUi; paint: () => void }; _cdPrWired?: boolean };

/** Escape and a click on empty graph close the pin. Listeners go on once; each draw swaps in its own paint. */
function wireDismiss(svg: Wired): void {
  if (svg._cdPrWired) return;
  svg._cdPrWired = true;
  let downX = NaN;
  let downY = NaN;
  const dismiss = (): void => {
    const live = svg._cdPr;
    if (!live || live.ui.pinned === null) return;
    live.ui.pinned = null;
    live.paint();
  };
  svg.addEventListener("keydown", (e) => {
    if ((e as KeyboardEvent).key === "Escape") dismiss();
  });
  svg.addEventListener("mousedown", (e) => {
    downX = (e as MouseEvent).clientX;
    downY = (e as MouseEvent).clientY;
  });
  svg.addEventListener("click", (e) => {
    const { clientX, clientY } = e as MouseEvent;
    const dragged = Math.abs(clientX - downX) > DRAG_PX || Math.abs(clientY - downY) > DRAG_PX; // the click that ends a pan is not a dismiss
    downX = NaN;
    downY = NaN;
    const target = e.target as Element | null;
    if (!dragged && !target?.closest?.(".cd-pr-badge")) dismiss();
  });
}

/**
 * A purple pill after the tip of each branch that has an open PR: its number and the branch it merges into.
 * Pointing at it draws a dashed line to a ring on the target's line; clicking (or Enter) keeps that open, and
 * clicking the number of an open one goes to the PR.
 */
export function drawPrMarks(svg: SVGSVGElement, markers: PrMarker[], ui: PrUi, env: PrEnv): void {
  Array.from(svg.children).find((child) => child.classList.contains("cd-pr-marks"))?.remove();
  const known = env.known ?? markers.map((m) => m.id);
  if (ui.pinned !== null && !known.includes(ui.pinned)) ui.pinned = null;
  if (markers.length === 0) return;
  const group = el(svg, "g", {}, "cd-pr-marks");
  let hovered: string | null = null;

  function paint(refocus?: string): void {
    group.replaceChildren();
    for (const marker of markers) paintOne(marker);
    if (refocus) {
      const wrap = Array.from(group.querySelectorAll("g.cd-pr")).find((g) => g.getAttribute("data-pr") === refocus);
      const badge = wrap ? Array.from(wrap.children).find((child) => child.classList.contains("cd-pr-badge")) : undefined;
      (badge as unknown as { focus?: () => void } | undefined)?.focus?.();
    }
  }

  function setHover(id: string | null): void {
    if (id === hovered) return;
    hovered = id;
    paint();
  }

  function toggle(id: string): void {
    ui.pinned = ui.pinned === id ? null : id;
    paint(id);
  }

  function paintOne(marker: PrMarker): void {
    const wrap = el(group, "g", { "data-pr": marker.id }, "cd-pr");
    const open = ui.pinned === marker.id || hovered === marker.id;
    if (open && marker.target) paintLink(wrap, marker);
    paintBadge(wrap, marker);
  }

  function paintLink(parent: Element, m: PrMarker): void {
    if (!m.target) return;
    const dir = m.target.y < m.badgeY ? -1 : 1;
    const x0 = m.badgeX + m.width / 2;
    const y0 = m.badgeY + dir * HALF_H;
    const y1 = m.target.y - dir * PR_RING_RADIUS_PX;
    const mid = (y0 + y1) / 2;
    el(parent, "path", { d: `M ${x0} ${y0} C ${x0} ${mid}, ${m.target.x} ${mid}, ${m.target.x} ${y1}` }, "cd-pr-link");
    el(parent, "circle", { cx: m.target.x, cy: m.target.y, r: PR_RING_RADIUS_PX }, "cd-pr-ring");
  }

  function paintBadge(parent: Element, m: PrMarker): void {
    const pinned = ui.pinned === m.id;
    const g = el(
      parent,
      "g",
      { role: "button", tabindex: 0, "aria-label": `${m.tooltip}. Press Enter to keep it open.`, "aria-pressed": String(pinned) },
      "cd-pr-badge"
    );
    el(g, "circle", { cx: m.tipX, cy: m.rowY, r: CI_RING_PX }, `cd-pr-ci cd-pr-ci-${m.ci}`);
    el(g, "rect", { x: m.badgeX, y: m.badgeY - HALF_H, width: m.width, height: PR_BADGE_HEIGHT_PX, rx: HALF_H }, "cd-pr-pill");
    const num = el(g, "text", { x: m.badgeX + TEXT_PAD_PX, y: m.badgeY + 4, "text-anchor": "start" }, "cd-pr-num");
    num.textContent = m.numText;
    const target = el(g, "text", { x: m.badgeX + TEXT_PAD_PX + m.numWidth + NUM_GAP_PX, y: m.badgeY + 4, "text-anchor": "start" }, "cd-pr-target");
    target.textContent = m.targetText;
    g.addEventListener("mouseenter", () => setHover(m.id));
    g.addEventListener("mouseleave", () => setHover(null));
    for (const type of ["mouseenter", "mousemove"]) g.addEventListener(type, (e) => env.hover.show(e as MouseEvent, m.tooltip));
    g.addEventListener("mouseleave", () => env.hover.hide());
    g.addEventListener("click", (e) => {
      const onNumber = (e.target as Element | null)?.classList?.contains("cd-pr-num");
      if (pinned && onNumber && m.pr.url) {
        env.openUrl(m.pr.url);
        return;
      }
      toggle(m.id);
    });
    g.addEventListener("keydown", (e) => {
      const k = (e as KeyboardEvent).key;
      if (k !== "Enter" && k !== " ") return;
      e.preventDefault();
      e.stopPropagation();
      toggle(m.id);
    });
  }

  const wired = svg as Wired;
  wired._cdPr = { ui, paint: () => paint() };
  wireDismiss(wired);
  paint();
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run test/views/pr-draw.test.ts && npx tsc --noEmit 2>&1 | head`
Expected: all PASS. If the hover test fails because `setHover` repaints and replaces the badge node, re-query `badge(svg)` after each event (the tests already do); do not cache the element across events.

- [ ] **Step 5: Add the CSS**

Append after the last `.cd-ghost` rule in `styles.css`:

```css
.cd-graph-svg g.cd-pr-marks g.cd-pr-badge { outline: none; cursor: pointer; }
.cd-graph-svg g.cd-pr-marks .cd-pr-pill { fill: var(--color-purple); }
.cd-graph-svg g.cd-pr-marks g.cd-pr-badge:focus-visible .cd-pr-pill { stroke: var(--interactive-accent); stroke-width: 3; }
.cd-graph-svg g.cd-pr-marks text.cd-pr-num { font-size: 11px; font-weight: 600; font-family: var(--font-monospace); fill: #fff; }
.cd-graph-svg g.cd-pr-marks text.cd-pr-num:hover { text-decoration: underline; }
.cd-graph-svg g.cd-pr-marks text.cd-pr-target { font-size: 11px; font-family: var(--font-monospace); fill: #fff; pointer-events: none; }
.cd-graph-svg g.cd-pr-marks .cd-pr-ci { fill: none; stroke: var(--color-purple); stroke-width: 2.5; pointer-events: none; }
.cd-graph-svg g.cd-pr-marks .cd-pr-ci-passing { stroke: var(--color-green); }
.cd-graph-svg g.cd-pr-marks .cd-pr-ci-failing { stroke: var(--color-red); }
.cd-graph-svg g.cd-pr-marks .cd-pr-ci-running { stroke: var(--color-yellow); }
.cd-graph-svg g.cd-pr-marks .cd-pr-link { fill: none; stroke: var(--color-purple); stroke-width: 2; stroke-dasharray: 5 4; pointer-events: none; }
.cd-graph-svg g.cd-pr-marks .cd-pr-ring { fill: none; stroke: var(--color-purple); stroke-width: 2; pointer-events: none; }
```

- [ ] **Step 6: Add the styles contract test**

In `test/views/styles-contract.test.ts` add inside the top `describe`:

```ts
  it("styles every class the PR marks emit", () => {
    for (const live of ["cd-pr-badge", "cd-pr-pill", "cd-pr-num", "cd-pr-target", "cd-pr-ci", "cd-pr-ci-passing", "cd-pr-ci-failing", "cd-pr-ci-running", "cd-pr-link", "cd-pr-ring"]) {
      expect(css, live).toContain(live);
    }
  });
```

- [ ] **Step 7: Run and commit**

Run: `npx vitest run test/views/pr-draw.test.ts test/views/styles-contract.test.ts`
Expected: PASS.

```bash
git add src/views/pr-draw.ts styles.css test/views/pr-draw.test.ts test/views/styles-contract.test.ts
git commit -m "feat: draw open PR badges with a hover and pin link to the target branch

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Wire it into the repo view

**Files:**
- Modify: `src/views/repo-detail-view.ts` (imports ~line 29; field ~line 88; `renderIfChanged` ~line 174; `refreshGithubStatus` ~line 336)
- Modify: `src/views/repo-detail-render.ts` (imports ~line 24; `RepoDetailData` ~line 61; `repoDetailRenderKey` ~line 97; pin map ~line 127; draw call ~line 1160)
- Test: `test/views/repo-detail-render.test.ts`

**Interfaces:**
- Consumes: `fetchGithubData`, `OpenPr` (Task 1); `buildPrMarkers` (Task 2); `drawPrMarks`, `PrUi` (Task 3).
- Produces: `RepoDetailData.openPrs?: OpenPr[]`, included in `repoDetailRenderKey`.

- [ ] **Step 1: Write the failing render-key test**

In `test/views/repo-detail-render.test.ts`, inside the `describe("repoDetailRenderKey", ...)` block (line ~1613), where `data` is the file's shared fixture, add:

```ts
  it("changes when the open PRs change", () => {
    const pr = { number: 1, title: "t", url: "u", author: "a", head: "h", base: "main", headHash: "x" };
    expect(repoDetailRenderKey({ ...data, openPrs: [pr] })).not.toBe(repoDetailRenderKey({ ...data, openPrs: [] }));
  });
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run test/views/repo-detail-render.test.ts`
Expected: FAIL (the key ignores `openPrs`, so the two keys are equal).

- [ ] **Step 3: Add `openPrs` to the render data and key**

In `src/views/repo-detail-render.ts`:

1. Add imports next to the ghost imports (line ~24):
   ```ts
   import { drawPrMarks, type PrUi } from "./pr-draw";
   import { buildPrMarkers } from "../graph/pr-markers";
   import type { OpenPr } from "../github/github-status";
   ```
   (`GithubStatusMap` is already imported from the same module; merge into that import if it is one line.)
2. In `RepoDetailData`, after `ghosts?: GhostBranch[];` add:
   ```ts
   /** Open GitHub pull requests, drawn as badges on their branches' tips. */
   openPrs?: OpenPr[];
   ```
3. In `repoDetailRenderKey` after `ghosts: data.ghosts,` add `openPrs: data.openPrs,`.
4. After the `ghostUiFor` function add:
   ```ts
   // The PR pinned open per repo, kept here because every redraw rebuilds the svg.
   const prPins = new Map<string, PrUi>();
   function prUiFor(repoPath: string): PrUi {
     let ui = prPins.get(repoPath);
     if (!ui) {
       ui = { pinned: null };
       prPins.set(repoPath, ui);
     }
     return ui;
   }
   ```
5. Directly after the `drawGhosts(...)` call (ends ~line 1161) add:
   ```ts
   const prMarkers = buildPrMarkers({ prs: data.openPrs ?? [], scene: ledgerScene, ledger, status: data.githubStatus });
   drawPrMarks(svg, prMarkers, prUiFor(data.repoPath), {
     hover: { show: showTooltip, hide: hideTooltip },
     openUrl: (url) => window.open(url),
     known: (data.openPrs ?? []).map((p) => `pr:${p.number}`),
   });
   ```

- [ ] **Step 4: Run to verify the key test passes**

Run: `npx vitest run test/views/repo-detail-render.test.ts`
Expected: PASS.

- [ ] **Step 5: Fetch the PRs in the view**

In `src/views/repo-detail-view.ts`:

1. Change the import `import { fetchGithubStatus } from "../github/github-client";` to `import { fetchGithubData } from "../github/github-client";` and add `import type { OpenPr } from "../github/github-status";` (merge with the existing `GithubStatusMap` import if there is one).
2. After `private githubStatus: GithubStatusMap | undefined;` add `private openPrs: OpenPr[] = [];`.
3. In `renderIfChanged`, change the `withNow` line to:
   ```ts
   const withNow = { ...payload, openPrs: this.openPrs, gas: this.gasView, now: Date.now() };
   ```
4. In `refreshGithubStatus` replace
   `this.githubStatus = await fetchGithubStatus(remote.owner, remote.repo, hashes, this.githubToken);`
   with
   ```ts
   const data = await fetchGithubData(remote.owner, remote.repo, hashes, this.githubToken);
   this.githubStatus = data.status;
   this.openPrs = data.prs;
   ```
   The `catch` already leaves both fields at their last good value.

- [ ] **Step 6: Full verification**

Run, from the worktree root:

```bash
npx tsc --noEmit 2>&1 | head
npx vitest run 2>&1 | tail -15
npm run build 2>&1 | tail -5
```

Expected: no type errors; every test passes (report the actual counts); build succeeds.

- [ ] **Step 7: Check in the running app**

`main.js` is gitignored and Obsidian loads the plugin from the main checkout's build output, so a build here is not what the app runs. After the merge in Step 9, rebuild in `/Users/josiahcrouch/dev/Coding/obsidian-coding-dashboard` (`npm run build`), reload Obsidian, open a repo with a `github.com` origin and a token set that has an open PR, and confirm: the badge appears after the branch tip; hover draws the dashed line and ring on the target's line; click pins; Esc unpins; clicking `#N` on a pinned badge opens the PR; a repo with no PRs looks unchanged. If no repo with an open PR is available, say that this was built and tested only.

- [ ] **Step 8: Commit**

```bash
git add src/views test/views
git commit -m "feat: show open PRs on the graph

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 9: Finish (per the user's global rules, no menu of options)**

From the main checkout `/Users/josiahcrouch/dev/Coding/obsidian-coding-dashboard`:

```bash
git merge --no-ff feat/open-pr-markers -m "Merge feat/open-pr-markers: open GitHub PRs shown as badges on the graph, with a link to the target branch"
git worktree remove .claude/worktrees/feat-open-pr-markers
git branch -d feat/open-pr-markers
npm run build
```

Then report what was merged, the test and build output, and whether it was checked in the running app. Do not push, tag or deploy.
