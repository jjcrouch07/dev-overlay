# Ghost Branches Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the history of merged-and-deleted branches on the graph as a hollow square on the merge commit, with the branch drawn above its host line on hover and kept open on click.

**Architecture:** A pure detector (`ghost-branches.ts`) finds merge commits whose branch no longer exists. A pure scene builder (`ghost-scene.ts`) turns them into markers on the ledger rows, using the same `xOfHash` and row `y` the gas markers use. A draw module (`ghost-draw.ts`) paints markers and, on hover or pin, the ghost strand, and is called from `repo-detail-render.ts` right after `drawGasMarks`. Nothing in the existing row, strand or connector code changes.

**Tech Stack:** TypeScript, SVG built with `document.createElementNS`, vitest with happy-dom, esbuild.

**Spec:** `docs/superpowers/specs/2026-10-15-ghost-branches-design.md` (Task 5 corrects its pipeline description: the graph is drawn from the **ledger scene**, not `buildTracks`/`buildScene`).

## Global Constraints

- The marker is a **hollow rounded square**, different from the dots (live versions), rings (names with no commits) and the worktree diamond.
- Only merge commits with exactly **two parents** are considered. Octopus merges and root commits are skipped.
- A merge is a ghost only when **no live non-trunk branch tip `T`** (local or GitHub, including `extraTipHashes`) has `p2 ∈ reach(T)` and `M ∉ reach(T)`. Trunk tips are ignored.
- Branch commits = reachable from `p2`, not reachable from `p1`. Oldest first.
- Name parsing, first match wins: `Merge pull request #N from owner/name`, `Merge branch 'name'` (also `remote-tracking branch`), `Merge name: …`, `Merge name`, otherwise `unnamed branch`.
- Hover previews, click pins, one pinned path at a time, nested merges open one level per interaction. Esc and a click on empty graph unpin.
- The marker is focusable (`tabindex=0`, `role=button`); Enter and Space pin it.
- The graph's time scale does not change: ghost commit x is `xOfMs(Date.parse(authorDate))`; anything left of the window is clipped.
- Only the newest **300** merge commits are checked (`MAX_MERGES_SCANNED`), so a large repo stays fast.
- Fast-forward, squash and rebase merges get no marker.
- Code style: match the surrounding files (JSDoc one-liners, no extra comment noise, 2-space indent, double quotes).

## Review Focus

- A merge whose message has no recognisable name shows `unnamed branch` (Task 1 test).
- A merge with three parents, a root commit, or a second parent already in the first parent's history gets no marker and does not throw (Task 1 tests).
- A merge commit that is filtered out of the graph, or sits outside the visible window, gets no marker and does not throw (Task 2 tests).
- A pinned ghost survives a redraw (the 15 s refresh rebuilds the svg); a pin whose branch is no longer a ghost is dropped quietly (Task 3 tests).
- A ghost whose fork is left of the window draws from the left edge with no fork leg and no negative coordinates (Tasks 2 and 3 tests).

---

## File Structure

| File | Responsibility |
|---|---|
| `src/graph/ghost-branches.ts` (new) | Pure: find ghost branches from commits and tips. |
| `src/graph/ghost-scene.ts` (new) | Pure: markers on ledger rows, strand geometry, tooltip text, colour slot. |
| `src/views/ghost-draw.ts` (new) | DOM: paint markers and strands, hover, pin, keyboard, dismiss. |
| `src/views/repo-detail-view.ts` (modify) | Compute ghosts when the graph is built and pass them in the data. |
| `src/views/repo-detail-render.ts` (modify) | `ghosts?` on `RepoDetailData`, include in the render key, call the new modules. |
| `styles.css` (modify) | Styles for every `cd-ghost-*` class. |
| `test/graph/ghost-branches.test.ts`, `test/graph/ghost-scene.test.ts`, `test/views/ghost-draw.test.ts` (new) | Unit and DOM tests. |
| `test/views/styles-contract.test.ts`, `test/views/repo-detail-render.test.ts` (modify) | Contract and integration tests. |
| `README.md`, the spec (modify) | Document limits; correct the spec. |

Work happens in the existing worktree `.claude/worktrees/ghost-branches` (branch `worktree-ghost-branches`). `node_modules` is symlinked there already.

---

### Task 1: Ghost detection

**Files:**
- Create: `src/graph/ghost-branches.ts`
- Test: `test/graph/ghost-branches.test.ts`

**Interfaces:**
- Consumes: `CommitInfo`, `BranchTip` from `src/types.ts` (`BranchTip` has `name`, `tipHash`, optional `extraTipHashes`).
- Produces (used by Tasks 2, 3, 4):
  - `interface GhostCommit { hash: string; authorDate: string }`
  - `interface GhostBranch { mergeHash: string; mergedAt: string; name: string; commits: GhostCommit[]; tipHash: string; fork: GhostCommit | null; nested: GhostBranch[] }`
  - `findGhostBranches(input: { commits: CommitInfo[]; localTips: BranchTip[]; remoteTips: BranchTip[]; trunkName: string; maxMerges?: number }): GhostBranch[]` (top-level ghosts only; inner ones are in `nested`)
  - `parseBranchName(message: string): string`
  - `MAX_MERGES_SCANNED = 300`

- [ ] **Step 1: Write the failing tests**

Create `test/graph/ghost-branches.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { findGhostBranches, parseBranchName, MAX_MERGES_SCANNED } from "../../src/graph/ghost-branches";
import type { BranchTip, CommitInfo } from "../../src/types";

const c = (hash: string, parents: string[], authorDate: string, message = hash): CommitInfo => ({ hash, parents, refs: [], message, authorDate });
const tip = (name: string, tipHash: string, extraTipHashes?: string[]): BranchTip => ({ name, tipHash, ...(extraTipHashes ? { extraTipHashes } : {}) });

// Newest first, as `git log --all --topo-order` gives them. feature/x forked at m1, was merged at M, then deleted.
const simple: CommitInfo[] = [
  c("M", ["m2", "f2"], "2026-10-05T00:00:00Z", "Merge feature/x: add x"),
  c("m2", ["m1"], "2026-10-04T00:00:00Z"),
  c("f2", ["f1"], "2026-10-03T00:00:00Z"),
  c("f1", ["m1"], "2026-10-02T00:00:00Z"),
  c("m1", [], "2026-10-01T00:00:00Z"),
];
const find = (commits: CommitInfo[], localTips: BranchTip[], remoteTips: BranchTip[] = [], extra: { maxMerges?: number } = {}) =>
  findGhostBranches({ commits, localTips, remoteTips, trunkName: "main", ...extra });

describe("parseBranchName", () => {
  it("reads each merge message format", () => {
    expect(parseBranchName("Merge feature/hcs-sso-handoff: hcs-custom-forms SSO handoff")).toBe("feature/hcs-sso-handoff");
    expect(parseBranchName("Merge branch 'feature/x' into main")).toBe("feature/x");
    expect(parseBranchName("Merge remote-tracking branch 'origin/dev'")).toBe("origin/dev");
    expect(parseBranchName("Merge pull request #12 from acme/feature/x")).toBe("feature/x");
    expect(parseBranchName("Merge feature/x")).toBe("feature/x");
  });
  it("falls back to unnamed branch", () => {
    expect(parseBranchName("Merge main into dev")).toBe("unnamed branch");
    expect(parseBranchName("Fix the thing")).toBe("unnamed branch");
    expect(parseBranchName("")).toBe("unnamed branch");
  });
});

describe("findGhostBranches", () => {
  it("finds a merged branch whose name is gone", () => {
    const [g] = find(simple, [tip("main", "M")]);
    expect(g.mergeHash).toBe("M");
    expect(g.mergedAt).toBe("2026-10-05T00:00:00Z");
    expect(g.name).toBe("feature/x");
    expect(g.tipHash).toBe("f2");
    expect(g.commits.map((x) => x.hash)).toEqual(["f1", "f2"]);
    expect(g.commits[0].authorDate).toBe("2026-10-02T00:00:00Z");
    expect(g.fork).toEqual({ hash: "m1", authorDate: "2026-10-01T00:00:00Z" });
    expect(g.nested).toEqual([]);
  });

  it("finds nothing while the branch still exists locally or on GitHub", () => {
    expect(find(simple, [tip("main", "M"), tip("feature/x", "f2")])).toEqual([]);
    expect(find(simple, [tip("main", "M")], [tip("main", "M"), tip("feature/x", "f2")])).toEqual([]);
  });

  it("counts a branch as alive when only its extra tip still holds the work", () => {
    expect(find(simple, [tip("main", "M"), tip("feature/x", "f1", ["f2"])])).toEqual([]);
  });

  it("counts a branch extended after the merge as alive", () => {
    const longer = [c("f3", ["f2"], "2026-10-06T00:00:00Z"), ...simple];
    expect(find(longer, [tip("main", "M"), tip("feature/x", "f3")])).toEqual([]);
  });

  it("still finds the ghost when another live branch already contains the merge", () => {
    const withDev = [c("d1", ["M"], "2026-10-06T00:00:00Z"), ...simple];
    const found = find(withDev, [tip("main", "M"), tip("dev", "d1")]);
    expect(found.map((g) => g.mergeHash)).toEqual(["M"]);
  });

  it("ignores octopus merges, root commits, and a second parent already in the first parent's history", () => {
    const odd: CommitInfo[] = [
      c("O", ["a", "b", "d"], "2026-10-05T00:00:00Z", "Merge feature/o: octopus"),
      c("S", ["a2", "a1"], "2026-10-04T00:00:00Z", "Merge feature/s: nothing new"),
      c("a2", ["a1"], "2026-10-03T00:00:00Z"),
      c("d", ["a"], "2026-10-02T00:00:00Z"),
      c("b", ["a"], "2026-10-02T00:00:00Z"),
      c("a1", ["a"], "2026-10-01T12:00:00Z"),
      c("a", [], "2026-10-01T00:00:00Z"),
    ];
    expect(find(odd, [tip("main", "O")])).toEqual([]);
  });

  it("nests a merge of a deleted branch inside the deleted branch that carried it", () => {
    // feature/x merged into dev (MF), dev merged into main (MD); both names deleted.
    const nested: CommitInfo[] = [
      c("MD", ["m1", "d2"], "2026-10-10T00:00:00Z", "Merge dev: go live"),
      c("d2", ["MF"], "2026-10-09T00:00:00Z"),
      c("MF", ["d1", "f1"], "2026-10-08T00:00:00Z", "Merge feature/x: add x"),
      c("f1", ["b1"], "2026-10-07T00:00:00Z"),
      c("d1", ["b1"], "2026-10-06T00:00:00Z"),
      c("m1", ["b1"], "2026-10-05T00:00:00Z"),
      c("b1", [], "2026-10-01T00:00:00Z"),
    ];
    const found = find(nested, [tip("main", "MD")]);
    expect(found.map((g) => g.name)).toEqual(["dev"]);
    const dev = found[0];
    expect(dev.commits.map((x) => x.hash).sort()).toEqual(["MF", "d1", "d2", "f1"]);
    expect(dev.nested.map((g) => g.name)).toEqual(["feature/x"]);
    expect(dev.nested[0].commits.map((x) => x.hash)).toEqual(["f1"]);
  });

  it("only checks the newest merges when there are more than the limit", () => {
    const chain: CommitInfo[] = [
      c("M3", ["M2", "g3"], "2026-10-09T00:00:00Z", "Merge three: c"),
      c("g3", ["M1"], "2026-10-08T00:00:00Z"),
      c("M2", ["M1", "g2"], "2026-10-07T00:00:00Z", "Merge two: b"),
      c("g2", ["M0"], "2026-10-06T00:00:00Z"),
      c("M1", ["M0", "g1"], "2026-10-05T00:00:00Z", "Merge one: a"),
      c("g1", ["M0"], "2026-10-04T00:00:00Z"),
      c("M0", [], "2026-10-01T00:00:00Z"),
    ];
    expect(find(chain, [tip("main", "M3")], [], { maxMerges: 2 }).map((g) => g.name)).toEqual(["three", "two"]);
    expect(MAX_MERGES_SCANNED).toBe(300);
  });
});
```

- [ ] **Step 2: Run the tests to confirm they fail**

Run: `npx vitest run test/graph/ghost-branches.test.ts`
Expected: FAIL, `Failed to resolve import "../../src/graph/ghost-branches"`.

- [ ] **Step 3: Write the implementation**

Create `src/graph/ghost-branches.ts`:

```ts
import type { BranchTip, CommitInfo } from "../types";

/** Only the newest merges are checked, so a big repo stays quick on every refresh. */
export const MAX_MERGES_SCANNED = 300;

export interface GhostCommit {
  hash: string;
  authorDate: string;
}

/** A branch that was merged with a merge commit and then deleted, rebuilt from that merge commit. */
export interface GhostBranch {
  /** The merge commit; the marker sits on it. */
  mergeHash: string;
  mergedAt: string;
  name: string;
  /** Commits that came in with the merge: reachable from its second parent, not its first. Oldest first. */
  commits: GhostCommit[];
  /** The last commit of the branch (the merge's second parent). */
  tipHash: string;
  /** The commit the branch left from, when it can be told. */
  fork: GhostCommit | null;
  /** Merges of other deleted branches among `commits`, one level down. */
  nested: GhostBranch[];
}

export interface FindGhostsInput {
  commits: CommitInfo[];
  localTips: BranchTip[];
  remoteTips: BranchTip[];
  trunkName: string;
  maxMerges?: number;
}

/** The branch name a merge message carries, or "unnamed branch". */
export function parseBranchName(message: string): string {
  const pull = /^Merge pull request #\d+ from [^/\s]+\/(\S+)/.exec(message);
  if (pull) return pull[1];
  const quoted = /^Merge (?:remote-tracking )?branch '([^']+)'/.exec(message);
  if (quoted) return quoted[1];
  const named = /^Merge ([^\s:]+):/.exec(message);
  if (named) return named[1];
  const bare = /^Merge (\S+)$/.exec(message);
  if (bare) return bare[1];
  return "unnamed branch";
}

function reachFrom(byHash: Map<string, CommitInfo>, starts: string[]): Set<string> {
  const seen = new Set<string>();
  const stack = [...starts];
  while (stack.length > 0) {
    const hash = stack.pop()!;
    if (seen.has(hash)) continue;
    seen.add(hash);
    for (const parent of byHash.get(hash)?.parents ?? []) stack.push(parent);
  }
  return seen;
}

/**
 * Merge commits whose branch name is gone. A merge `M` with parents `(p1, p2)` brought in the commits
 * reachable from `p2` and not from `p1`. It is a ghost unless some live branch other than the trunk
 * still holds that work: reaches `p2` without having taken in `M` itself. Only top-level ghosts are
 * returned; a ghost inside another ghost's commits is in that ghost's `nested`.
 */
export function findGhostBranches(input: FindGhostsInput): GhostBranch[] {
  const { commits, localTips, remoteTips, trunkName } = input;
  const maxMerges = input.maxMerges ?? MAX_MERGES_SCANNED;
  const byHash = new Map(commits.map((commit) => [commit.hash, commit]));
  const logIndex = new Map(commits.map((commit, i) => [commit.hash, i])); // 0 = newest
  const liveReach = [...localTips, ...remoteTips]
    .filter((t) => t.name !== trunkName)
    .map((t) => reachFrom(byHash, [t.tipHash, ...(t.extraTipHashes ?? [])]));

  const reachCache = new Map<string, Set<string>>();
  const reachOf = (hash: string): Set<string> => {
    let reach = reachCache.get(hash);
    if (!reach) {
      reach = reachFrom(byHash, [hash]);
      reachCache.set(hash, reach);
    }
    return reach;
  };

  const found: Array<{ ghost: GhostBranch; inside: Set<string> }> = [];
  for (const merge of commits.filter((commit) => commit.parents.length === 2).slice(0, maxMerges)) {
    const [first, second] = merge.parents;
    if (liveReach.some((reach) => reach.has(second) && !reach.has(merge.hash))) continue;
    const base = reachOf(first);
    const branch = [...reachOf(second)].filter((hash) => !base.has(hash) && byHash.has(hash));
    if (branch.length === 0) continue;
    branch.sort((a, b) => (logIndex.get(b) ?? 0) - (logIndex.get(a) ?? 0)); // oldest first
    const inside = new Set(branch);

    let fork: GhostCommit | null = null;
    for (const hash of branch) {
      for (const parentHash of byHash.get(hash)!.parents) {
        const parent = byHash.get(parentHash);
        if (!parent || inside.has(parentHash)) continue;
        if (!fork || (logIndex.get(parentHash) ?? Infinity) < (logIndex.get(fork.hash) ?? Infinity)) fork = { hash: parentHash, authorDate: parent.authorDate };
      }
    }

    found.push({
      ghost: {
        mergeHash: merge.hash,
        mergedAt: merge.authorDate,
        name: parseBranchName(merge.message),
        commits: branch.map((hash) => ({ hash, authorDate: byHash.get(hash)!.authorDate })),
        tipHash: second,
        fork,
        nested: [],
      },
      inside,
    });
  }

  const containing = (of: { ghost: GhostBranch }) => found.filter((f) => f.ghost !== of.ghost && f.inside.has(of.ghost.mergeHash));
  for (const f of found) {
    const holders = containing(f);
    if (holders.length === 0) continue;
    const direct = holders.reduce((a, b) => (a.inside.size <= b.inside.size ? a : b));
    direct.ghost.nested.push(f.ghost);
  }
  return found.filter((f) => containing(f).length === 0).map((f) => f.ghost);
}
```

- [ ] **Step 4: Run the tests to confirm they pass**

Run: `npx vitest run test/graph/ghost-branches.test.ts`
Expected: PASS, all tests in the file.

- [ ] **Step 5: Commit**

```bash
git add src/graph/ghost-branches.ts test/graph/ghost-branches.test.ts
git commit -m "feat: find merged branches whose name has been deleted

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Markers and strand geometry

**Files:**
- Create: `src/graph/ghost-scene.ts`
- Test: `test/graph/ghost-scene.test.ts`

**Interfaces:**
- Consumes: `GhostBranch` (Task 1); `LedgerScene` (`rows: LedgerRowGeom[]` with `id`, `y`; `xOfHash(hash)`; `trunk: Scene` with `left`, `right`) from `src/graph/ledger-scene.ts`; `Ledger` (`branches[].id`, `branches[].commitHashes`) from `src/graph/ledger-model.ts`; `CommitGraph` (`commits[].hash`, `.lane`); `formatShortDate` from `src/format.ts`.
- Produces (used by Tasks 3, 4):
  - `GHOST_LIFT_PX = 22`
  - `interface GhostMarker { id: string; x: number; y: number; rowId: string; name: string; commitCount: number; colorSlot: number; tooltip: string; ghost: GhostBranch }`
  - `interface GhostStrand { y: number; x0: number; x1: number; forkX: number | null; mergeX: number; ticks: number[]; label: string; nested: GhostMarker[] }`
  - `interface GhostWindow { left: number; right: number; xOfMs: (ms: number) => number }`
  - `ghostColorSlot(name: string): number` (1 to 7)
  - `ghostTooltip(ghost: GhostBranch): string`
  - `buildGhostMarkers(i: { ghosts: GhostBranch[]; scene: LedgerScene; ledger: Ledger; graph: CommitGraph }): GhostMarker[]`
  - `buildGhostStrand(marker: GhostMarker, w: GhostWindow): GhostStrand`

- [ ] **Step 1: Write the failing tests**

Create `test/graph/ghost-scene.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { buildGhostMarkers, buildGhostStrand, ghostColorSlot, ghostTooltip, GHOST_LIFT_PX } from "../../src/graph/ghost-scene";
import type { GhostBranch } from "../../src/graph/ghost-branches";
import type { LedgerScene } from "../../src/graph/ledger-scene";
import type { Ledger } from "../../src/graph/ledger-model";
import type { CommitGraph } from "../../src/types";

const DAY = 86_400_000;
const T0 = Date.parse("2026-10-01T00:00:00Z");
const xOfMs = (ms: number) => 100 + ((ms - T0) / DAY) * 50; // 50 px per day, Oct 1 at x = 100

const ghost = (over: Partial<GhostBranch> = {}): GhostBranch => ({
  mergeHash: "M",
  mergedAt: "2026-10-05T00:00:00Z",
  name: "feature/x",
  commits: [
    { hash: "f1", authorDate: "2026-10-02T00:00:00Z" },
    { hash: "f2", authorDate: "2026-10-03T00:00:00Z" },
  ],
  tipHash: "f2",
  fork: { hash: "m1", authorDate: "2026-10-01T00:00:00Z" },
  nested: [],
  ...over,
});

const scene = (xs: Record<string, number | undefined> = { M: 300 }, left = 100, right = 700): LedgerScene =>
  ({
    rows: [
      { id: "main", kind: "main", top: 40, height: 50, y: 60 },
      { id: "lane:2", kind: "branch", top: 90, height: 44, y: 112 },
    ],
    xOfHash: (hash: string) => xs[hash],
    trunk: { left, right },
  }) as unknown as LedgerScene;
const ledger = { branches: [{ id: "lane:2", commitHashes: ["d1", "M"] }] } as unknown as Ledger;
const graph = (lane = 0): CommitGraph => ({ lanes: [], commits: [{ hash: "M", message: "m", authorDate: "2026-10-05T00:00:00Z", lane, x: 0, isMerge: true }] });

describe("buildGhostMarkers", () => {
  it("puts a marker on the merge commit, in main's row", () => {
    const [m] = buildGhostMarkers({ ghosts: [ghost()], scene: scene(), ledger, graph: graph() });
    expect(m).toMatchObject({ id: "M", x: 300, y: 60, rowId: "main", name: "feature/x", commitCount: 2 });
    // The dates are formatted in local time, so only their shape is checked.
    expect(m.tooltip).toMatch(/^feature\/x · merged and deleted · 2 commits · [A-Z][a-z]{2} \d{1,2} to [A-Z][a-z]{2} \d{1,2}$/);
  });

  it("uses the branch's row when the merge sits on a branch", () => {
    const [m] = buildGhostMarkers({ ghosts: [ghost()], scene: scene(), ledger, graph: graph(2) });
    expect(m).toMatchObject({ rowId: "lane:2", y: 112 });
  });

  it("draws nothing when the merge commit is not in the graph or has no x", () => {
    expect(buildGhostMarkers({ ghosts: [ghost()], scene: scene({}), ledger, graph: graph() })).toEqual([]);
    expect(buildGhostMarkers({ ghosts: [ghost()], scene: scene(), ledger, graph: { lanes: [], commits: [] } })).toEqual([]);
  });

  it("draws nothing when the merge is outside the visible window", () => {
    expect(buildGhostMarkers({ ghosts: [ghost()], scene: scene({ M: 900 }), ledger, graph: graph() })).toEqual([]);
    expect(buildGhostMarkers({ ghosts: [ghost()], scene: scene({ M: 20 }), ledger, graph: graph() })).toEqual([]);
  });

  it("draws nothing when a branch-lane merge has no row", () => {
    expect(buildGhostMarkers({ ghosts: [ghost()], scene: scene(), ledger: { branches: [] } as unknown as Ledger, graph: graph(2) })).toEqual([]);
  });

  it("says one commit in the singular", () => {
    expect(ghostTooltip(ghost({ commits: [{ hash: "f1", authorDate: "2026-10-02T00:00:00Z" }] }))).toContain("1 commit ·");
  });
});

describe("ghostColorSlot", () => {
  it("is stable per name and always one of the seven branch colours", () => {
    expect(ghostColorSlot("feature/x")).toBe(ghostColorSlot("feature/x"));
    for (const name of ["a", "feature/x", "dev", "unnamed branch", ""]) {
      const slot = ghostColorSlot(name);
      expect(slot).toBeGreaterThanOrEqual(1);
      expect(slot).toBeLessThanOrEqual(7);
    }
  });
});

describe("buildGhostStrand", () => {
  const marker = () => buildGhostMarkers({ ghosts: [ghost()], scene: scene(), ledger, graph: graph() })[0];
  const win = { left: 100, right: 700, xOfMs };

  it("runs from the fork to the merge, one lift above the marker, with a tick per commit", () => {
    const s = buildGhostStrand(marker(), win);
    expect(s.y).toBe(60 - GHOST_LIFT_PX);
    expect(s).toMatchObject({ forkX: 100, x0: 100, x1: 300, mergeX: 300, ticks: [150, 200], label: "feature/x · deleted" });
    expect(s.nested).toEqual([]);
  });

  it("starts at the left edge, with no fork leg, when the fork is left of the window", () => {
    const s = buildGhostStrand(marker(), { left: 160, right: 700, xOfMs });
    expect(s.forkX).toBeNull();
    expect(s.x0).toBe(160);
    expect(s.ticks).toEqual([200]); // the commit at x = 150 is off the left edge
    for (const x of [s.x0, s.x1, s.mergeX, ...s.ticks]) expect(x).toBeGreaterThanOrEqual(160);
  });

  it("falls back to the first commit when the fork is unknown", () => {
    const m = buildGhostMarkers({ ghosts: [ghost({ fork: null })], scene: scene(), ledger, graph: graph() })[0];
    expect(buildGhostStrand(m, win).x0).toBe(150);
  });

  it("puts a marker for each nested merge on the strand, at the strand's height", () => {
    const inner = ghost({ mergeHash: "MF", name: "feature/y", mergedAt: "2026-10-03T00:00:00Z", commits: [{ hash: "y1", authorDate: "2026-10-02T12:00:00Z" }] });
    const m = buildGhostMarkers({ ghosts: [ghost({ nested: [inner] })], scene: scene(), ledger, graph: graph() })[0];
    const s = buildGhostStrand(m, win);
    expect(s.nested).toHaveLength(1);
    expect(s.nested[0]).toMatchObject({ id: "MF", x: 200, y: s.y, rowId: "main", name: "feature/y" });
  });

  it("leaves out a nested merge that is outside the window", () => {
    const inner = ghost({ mergeHash: "MF", mergedAt: "2026-10-03T00:00:00Z" });
    const m = buildGhostMarkers({ ghosts: [ghost({ nested: [inner] })], scene: scene(), ledger, graph: graph() })[0];
    expect(buildGhostStrand(m, { left: 250, right: 700, xOfMs }).nested).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the tests to confirm they fail**

Run: `npx vitest run test/graph/ghost-scene.test.ts`
Expected: FAIL, `Failed to resolve import "../../src/graph/ghost-scene"`.

- [ ] **Step 3: Write the implementation**

Create `src/graph/ghost-scene.ts`:

```ts
import type { CommitGraph } from "../types";
import { formatShortDate } from "../format";
import type { Ledger } from "./ledger-model";
import type { LedgerScene } from "./ledger-scene";
import type { GhostBranch } from "./ghost-branches";

/** How far above its host line (or above its parent strand) a ghost strand is drawn. */
export const GHOST_LIFT_PX = 22;
const COLOR_SLOTS = 7;
const WINDOW_MARGIN_PX = 12;

/** A hollow square on the merge commit of a merged, deleted branch. */
export interface GhostMarker {
  /** The merge commit's hash. */
  id: string;
  x: number;
  y: number;
  rowId: string;
  name: string;
  commitCount: number;
  colorSlot: number;
  tooltip: string;
  ghost: GhostBranch;
}

/** The deleted branch drawn above its marker, from where it forked to where it merged. */
export interface GhostStrand {
  y: number;
  x0: number;
  x1: number;
  /** Where the branch left its row; null when that is left of the window. */
  forkX: number | null;
  mergeX: number;
  ticks: number[];
  label: string;
  nested: GhostMarker[];
}

export interface GhostWindow {
  left: number;
  right: number;
  xOfMs: (ms: number) => number;
}

/** Deleted names are no longer in the branch list, so a colour comes from the name itself. */
export function ghostColorSlot(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return (h % COLOR_SLOTS) + 1;
}

export function ghostTooltip(ghost: GhostBranch): string {
  const n = ghost.commits.length;
  const from = formatShortDate(ghost.commits[0]?.authorDate ?? ghost.mergedAt);
  return `${ghost.name} · merged and deleted · ${n} commit${n === 1 ? "" : "s"} · ${from} to ${formatShortDate(ghost.mergedAt)}`;
}

function markerFor(ghost: GhostBranch, x: number, y: number, rowId: string): GhostMarker {
  return { id: ghost.mergeHash, x, y, rowId, name: ghost.name, commitCount: ghost.commits.length, colorSlot: ghostColorSlot(ghost.name), tooltip: ghostTooltip(ghost), ghost };
}

/** One marker per ghost whose merge commit is drawn: in main's row, or in the row of the branch that holds it. */
export function buildGhostMarkers(i: { ghosts: GhostBranch[]; scene: LedgerScene; ledger: Ledger; graph: CommitGraph }): GhostMarker[] {
  const byHash = new Map(i.graph.commits.map((c) => [c.hash, c]));
  const rowY = new Map(i.scene.rows.map((r) => [r.id, r.y]));
  const { left, right } = i.scene.trunk;
  const out: GhostMarker[] = [];
  for (const ghost of i.ghosts) {
    const commit = byHash.get(ghost.mergeHash);
    const x = i.scene.xOfHash(ghost.mergeHash);
    if (!commit || x === undefined || x < left - WINDOW_MARGIN_PX || x > right + WINDOW_MARGIN_PX) continue;
    const rowId = commit.lane === 0 ? "main" : i.ledger.branches.find((r) => r.commitHashes.includes(ghost.mergeHash))?.id;
    const y = rowId === undefined ? undefined : rowY.get(rowId);
    if (rowId === undefined || y === undefined) continue;
    out.push(markerFor(ghost, x, y, rowId));
  }
  return out;
}

/** Where the ghost's strand, ticks and nested markers go. Anything left of the window is clipped to its edge. */
export function buildGhostStrand(marker: GhostMarker, w: GhostWindow): GhostStrand {
  const ghost = marker.ghost;
  const y = marker.y - GHOST_LIFT_PX;
  const xOf = (iso: string): number => w.xOfMs(Date.parse(iso));
  const forkRaw = xOf(ghost.fork?.authorDate ?? ghost.commits[0]?.authorDate ?? ghost.mergedAt);
  const x0 = Math.max(forkRaw, w.left);
  const nested: GhostMarker[] = [];
  for (const inner of ghost.nested) {
    const x = xOf(inner.mergedAt);
    if (x >= w.left && x <= w.right) nested.push(markerFor(inner, x, y, marker.rowId));
  }
  return {
    y,
    x0,
    x1: Math.max(marker.x, x0),
    forkX: forkRaw >= w.left ? forkRaw : null,
    mergeX: marker.x,
    ticks: ghost.commits.map((c) => xOf(c.authorDate)).filter((x) => x >= w.left && x <= w.right),
    label: `${ghost.name} · deleted`,
    nested,
  };
}
```

- [ ] **Step 4: Run the tests to confirm they pass**

Run: `npx vitest run test/graph/ghost-scene.test.ts`
Expected: PASS, all tests in the file.

- [ ] **Step 5: Commit**

```bash
git add src/graph/ghost-scene.ts test/graph/ghost-scene.test.ts
git commit -m "feat: markers and strand geometry for ghost branches

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Drawing, hover, pin, keyboard, styles

**Files:**
- Create: `src/views/ghost-draw.ts`
- Modify: `styles.css` (append after the `.cd-gas-*` block, before the next unrelated rule; find the line `.cd-gas-note { ... }` and add after it)
- Modify: `test/views/styles-contract.test.ts` (new test)
- Test: `test/views/ghost-draw.test.ts`

**Interfaces:**
- Consumes: `GhostMarker`, `GhostWindow`, `buildGhostStrand` (Task 2); `GhostBranch` (Task 1, for the pin-path check).
- Produces (used by Task 4):
  - `interface GhostUi { pinned: string[] }` (ids of the pinned path, outermost first; lives across redraws)
  - `interface GhostEnv { hover: { show(event: MouseEvent, text: string): void; hide(): void }; window: GhostWindow }`
  - `drawGhosts(svg: SVGSVGElement, markers: GhostMarker[], ui: GhostUi, env: GhostEnv): void`
- DOM contract (tests and CSS rely on it): `g.cd-ghost-marks` > per ghost `g.cd-ghost.cd-lane-N[data-ghost=id]` > optional `g.cd-ghost-strand` (children `rect.cd-ghost-hit`, `line.cd-ghost-line`, `line.cd-ghost-leg`, `line.cd-ghost-tick`, `text.cd-ghost-label`, nested `g.cd-ghost`) and `g.cd-ghost-marker[role=button]` (children `line.cd-ghost-stem`, `rect.cd-ghost-square`).

- [ ] **Step 1: Write the failing tests**

Create `test/views/ghost-draw.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import { drawGhosts, type GhostUi } from "../../src/views/ghost-draw";
import type { GhostMarker } from "../../src/graph/ghost-scene";
import { GHOST_LIFT_PX } from "../../src/graph/ghost-scene";
import type { GhostBranch } from "../../src/graph/ghost-branches";

const NS = "http://www.w3.org/2000/svg";
const DAY = 86_400_000;
const T0 = Date.parse("2026-10-01T00:00:00Z");
const xOfMs = (ms: number) => 100 + ((ms - T0) / DAY) * 50;

const branch = (over: Partial<GhostBranch> = {}): GhostBranch => ({
  mergeHash: "M",
  mergedAt: "2026-10-05T00:00:00Z",
  name: "feature/x",
  commits: [
    { hash: "f1", authorDate: "2026-10-02T00:00:00Z" },
    { hash: "f2", authorDate: "2026-10-03T00:00:00Z" },
  ],
  tipHash: "f2",
  fork: { hash: "m1", authorDate: "2026-10-01T00:00:00Z" },
  nested: [],
  ...over,
});
const markerOf = (g: GhostBranch, x = 300, y = 60): GhostMarker => ({
  id: g.mergeHash, x, y, rowId: "main", name: g.name, commitCount: g.commits.length, colorSlot: 3, tooltip: `${g.name} tip`, ghost: g,
});
const newSvg = () => document.createElementNS(NS, "svg") as SVGSVGElement;
const hover = () => ({ show: vi.fn(), hide: vi.fn() });
const envOf = (over = {}) => ({ hover: hover(), window: { left: 100, right: 700, xOfMs }, ...over });
const fire = (el: Element, type: string, init: object = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: type === "click", ...init }));
const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
const wrap = (svg: SVGSVGElement, id: string) => svg.querySelector(`g.cd-ghost[data-ghost="${id}"]`)!;
const markerEl = (svg: SVGSVGElement, id: string) => Array.from(wrap(svg, id).children).find((child) => child.classList.contains("cd-ghost-marker"))!;
const strands = (svg: SVGSVGElement) => svg.querySelectorAll("g.cd-ghost-strand");
const ui = (pinned: string[] = []): GhostUi => ({ pinned });

describe("drawGhosts at rest", () => {
  it("draws a focusable square on the merge commit and no strand", () => {
    const svg = newSvg();
    drawGhosts(svg, [markerOf(branch())], ui(), envOf());
    const m = markerEl(svg, "M");
    expect(m.getAttribute("role")).toBe("button");
    expect(m.getAttribute("tabindex")).toBe("0");
    expect(m.getAttribute("aria-label")).toContain("feature/x");
    const square = m.querySelector("rect.cd-ghost-square")!;
    expect(Number(square.getAttribute("x")) + 6).toBe(300);
    expect(Number(square.getAttribute("y"))).toBeLessThan(60);
    expect(wrap(svg, "M").classList.contains("cd-lane-3")).toBe(true);
    expect(strands(svg)).toHaveLength(0);
  });

  it("draws nothing at all when there are no markers", () => {
    const svg = newSvg();
    drawGhosts(svg, [], ui(["M"]), envOf());
    expect(svg.querySelector("g.cd-ghost-marks")).toBeNull();
  });

  it("shows the tooltip when the marker is pointed at, and hides it on leaving", () => {
    const svg = newSvg();
    const env = envOf();
    drawGhosts(svg, [markerOf(branch())], ui(), env);
    fire(markerEl(svg, "M"), "mouseenter");
    expect(env.hover.show).toHaveBeenCalledWith(expect.anything(), "feature/x tip");
    fire(markerEl(svg, "M"), "mouseleave");
    expect(env.hover.hide).toHaveBeenCalled();
  });
});

describe("hover preview", () => {
  it("draws the branch above the marker while pointed at, and removes it on leaving", () => {
    const svg = newSvg();
    drawGhosts(svg, [markerOf(branch())], ui(), envOf());
    fire(wrap(svg, "M"), "mouseenter");
    expect(strands(svg)).toHaveLength(1);
    const line = svg.querySelector("line.cd-ghost-line")!;
    expect(Number(line.getAttribute("y1"))).toBe(60 - GHOST_LIFT_PX);
    expect(Number(line.getAttribute("x1"))).toBe(100);
    expect(Number(line.getAttribute("x2"))).toBe(300);
    expect(svg.querySelectorAll("line.cd-ghost-tick")).toHaveLength(2);
    expect(svg.querySelector("text.cd-ghost-label")!.textContent).toBe("feature/x · deleted");
    fire(wrap(svg, "M"), "mouseleave");
    expect(strands(svg)).toHaveLength(0);
  });
});

describe("pinning", () => {
  it("keeps the branch open after the pointer leaves, and a second click closes it", () => {
    const svg = newSvg();
    const state = ui();
    drawGhosts(svg, [markerOf(branch())], state, envOf());
    fire(markerEl(svg, "M"), "click");
    expect(state.pinned).toEqual(["M"]);
    fire(wrap(svg, "M"), "mouseleave");
    expect(strands(svg)).toHaveLength(1);
    fire(markerEl(svg, "M"), "click");
    expect(state.pinned).toEqual([]);
    expect(strands(svg)).toHaveLength(0);
  });

  it("opens a pinned ghost straight away on a fresh draw, so a refresh keeps it", () => {
    const svg = newSvg();
    drawGhosts(svg, [markerOf(branch())], ui(["M"]), envOf());
    expect(strands(svg)).toHaveLength(1);
    expect(markerEl(svg, "M").getAttribute("aria-pressed")).toBe("true");
  });

  it("drops a pin whose branch is no longer a ghost", () => {
    const svg = newSvg();
    const state = ui(["gone"]);
    drawGhosts(svg, [markerOf(branch())], state, envOf());
    expect(state.pinned).toEqual([]);
    expect(strands(svg)).toHaveLength(0);
  });

  it("pins with Enter and Space", () => {
    const svg = newSvg();
    const state = ui();
    drawGhosts(svg, [markerOf(branch())], state, envOf());
    key(markerEl(svg, "M"), "Enter");
    expect(state.pinned).toEqual(["M"]);
    key(markerEl(svg, "M"), " ");
    expect(state.pinned).toEqual([]);
  });

  it("unpins on Escape and on a click on empty graph, but not on a click on a marker", () => {
    const svg = newSvg();
    const state = ui(["M"]);
    drawGhosts(svg, [markerOf(branch())], state, envOf());
    key(svg, "Escape");
    expect(state.pinned).toEqual([]);
    expect(strands(svg)).toHaveLength(0);

    state.pinned = ["M"];
    drawGhosts(svg, [markerOf(branch())], state, envOf());
    fire(svg, "click");
    expect(state.pinned).toEqual([]);

    drawGhosts(svg, [markerOf(branch())], state, envOf());
    fire(markerEl(svg, "M"), "click");
    expect(state.pinned).toEqual(["M"]);
  });
});

describe("clipping", () => {
  it("starts at the left edge with no fork leg when the fork is left of the window", () => {
    const svg = newSvg();
    drawGhosts(svg, [markerOf(branch())], ui(["M"]), envOf({ window: { left: 160, right: 700, xOfMs } }));
    const line = svg.querySelector("line.cd-ghost-line")!;
    expect(Number(line.getAttribute("x1"))).toBe(160);
    expect(svg.querySelector("line.cd-ghost-leg[data-leg='fork']")).toBeNull();
    expect(svg.querySelector("line.cd-ghost-leg[data-leg='merge']")).not.toBeNull();
    for (const el of svg.querySelectorAll("g.cd-ghost-strand line")) {
      expect(Number(el.getAttribute("x1"))).toBeGreaterThanOrEqual(160);
      expect(Number(el.getAttribute("x2"))).toBeGreaterThanOrEqual(160);
    }
  });
});

describe("nested ghosts", () => {
  const inner = branch({ mergeHash: "MF", name: "feature/y", mergedAt: "2026-10-03T00:00:00Z", commits: [{ hash: "y1", authorDate: "2026-10-02T12:00:00Z" }] });
  const outer = branch({ mergeHash: "MD", name: "dev", nested: [inner] });

  it("shows the inner marker on the open strand, and opens one level per interaction", () => {
    const svg = newSvg();
    const state = ui();
    drawGhosts(svg, [markerOf(outer)], state, envOf());
    expect(wrap(svg, "MF")).toBeNull();
    fire(markerEl(svg, "MD"), "click");
    expect(wrap(svg, "MF")).not.toBeNull();
    expect(strands(svg)).toHaveLength(1); // only the outer level is open
    fire(markerEl(svg, "MF"), "click");
    expect(state.pinned).toEqual(["MD", "MF"]);
    expect(strands(svg)).toHaveLength(2);
    const ys = [...svg.querySelectorAll("line.cd-ghost-line")].map((l) => Number(l.getAttribute("y1")));
    expect(ys).toEqual([60 - GHOST_LIFT_PX, 60 - 2 * GHOST_LIFT_PX]);
  });

  it("hovering the inner marker previews it without pinning, and leaving it keeps the outer open", () => {
    const svg = newSvg();
    drawGhosts(svg, [markerOf(outer)], ui(["MD"]), envOf());
    fire(wrap(svg, "MF"), "mouseenter");
    expect(strands(svg)).toHaveLength(2);
    fire(wrap(svg, "MF"), "mouseleave");
    expect(strands(svg)).toHaveLength(1);
  });

  it("closes every level when the outer marker is clicked while open", () => {
    const svg = newSvg();
    const state = ui(["MD", "MF"]);
    drawGhosts(svg, [markerOf(outer)], state, envOf());
    fire(markerEl(svg, "MD"), "click");
    expect(state.pinned).toEqual([]);
    expect(strands(svg)).toHaveLength(0);
  });
});
```

Append this test to `test/views/styles-contract.test.ts`, inside the existing top-level `describe`, after the `styles every class the grouped dashboard emits` test (before `no longer styles the old repo cards`). The `css` variable is already defined there:

```ts
  it("styles every class the ghost branch markers emit", () => {
    for (const live of ["cd-ghost-marks", "cd-ghost-marker", "cd-ghost-square", "cd-ghost-stem", "cd-ghost-strand", "cd-ghost-line", "cd-ghost-leg", "cd-ghost-tick", "cd-ghost-label", "cd-ghost-hit"]) {
      expect(css, live).toContain(`.${live}`);
    }
  });
```

- [ ] **Step 2: Run the tests to confirm they fail**

Run: `npx vitest run test/views/ghost-draw.test.ts test/views/styles-contract.test.ts`
Expected: FAIL: `Failed to resolve import "../../src/views/ghost-draw"` and the styles-contract test fails with `cd-ghost-marks`.

- [ ] **Step 3: Write the implementation**

Create `src/views/ghost-draw.ts`:

```ts
import { buildGhostStrand, type GhostMarker, type GhostWindow } from "../graph/ghost-scene";
import type { GhostBranch } from "../graph/ghost-branches";

const SVG_NS = "http://www.w3.org/2000/svg";
const SQUARE_PX = 12;
const HALF = SQUARE_PX / 2;
const STEM_PX = 9;

/** The ghosts pinned open, outermost first. Kept by the caller so it survives the graph being redrawn. */
export interface GhostUi {
  pinned: string[];
}
export interface GhostEnv {
  hover: { show(event: MouseEvent, text: string): void; hide(): void };
  window: GhostWindow;
}

function el(parent: Element, tag: string, attrs: Record<string, string | number> = {}, className?: string): SVGElement {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) e.setAttribute(name, String(value));
  if (className) e.setAttribute("class", className);
  parent.appendChild(e);
  return e as SVGElement;
}

/** Is `path` the start of `of`? */
const startsWith = (of: string[], path: string[]): boolean => path.length <= of.length && path.every((id, i) => of[i] === id);

/** The longest part of `pinned` that still names ghosts that exist. */
function validPath(markers: GhostMarker[], pinned: string[]): string[] {
  const out: string[] = [];
  let level: GhostBranch[] = markers.map((m) => m.ghost);
  for (const id of pinned) {
    const hit = level.find((g) => g.mergeHash === id);
    if (!hit) break;
    out.push(id);
    level = hit.nested;
  }
  return out;
}

type Wired = SVGSVGElement & { _cdGhost?: { ui: GhostUi; paint: () => void }; _cdGhostWired?: boolean };

/** Escape and a click on empty graph close what is pinned. Listeners go on once; each draw swaps in its own paint. */
function wireDismiss(svg: Wired): void {
  if (svg._cdGhostWired) return;
  svg._cdGhostWired = true;
  const dismiss = (): void => {
    const live = svg._cdGhost;
    if (!live || live.ui.pinned.length === 0) return;
    live.ui.pinned = [];
    live.paint();
  };
  svg.addEventListener("keydown", (e) => {
    if ((e as KeyboardEvent).key === "Escape") dismiss();
  });
  svg.addEventListener("click", (e) => {
    const target = e.target as Element | null;
    if (!target?.closest?.(".cd-ghost")) dismiss();
  });
}

/**
 * A hollow square on the merge commit of each merged, deleted branch. Pointing at it previews the branch
 * just above, clicking (or Enter) keeps it open, and merges inside it get their own squares that open
 * one level further up.
 */
export function drawGhosts(svg: SVGSVGElement, markers: GhostMarker[], ui: GhostUi, env: GhostEnv): void {
  Array.from(svg.children).find((child) => child.classList.contains("cd-ghost-marks"))?.remove();
  ui.pinned = validPath(markers, ui.pinned);
  if (markers.length === 0) return;
  const group = el(svg, "g", {}, "cd-ghost-marks");
  let hovered: string[] = [];
  const isOpen = (path: string[]): boolean => startsWith(ui.pinned, path) || startsWith(hovered, path);

  function paint(refocus?: string[]): void {
    group.replaceChildren();
    for (const marker of markers) paintGhost(group, marker, [marker.id]);
    if (refocus) {
      const wrap = Array.from(group.querySelectorAll("g.cd-ghost")).find((g) => g.getAttribute("data-path") === refocus.join(">"));
      const marker = wrap ? Array.from(wrap.children).find((child) => child.classList.contains("cd-ghost-marker")) : undefined;
      (marker as unknown as { focus?: () => void } | undefined)?.focus?.();
    }
  }

  function setHover(path: string[]): void {
    if (path.join(">") === hovered.join(">")) return;
    hovered = path;
    paint();
  }

  function toggle(path: string[], refocus: boolean): void {
    ui.pinned = startsWith(ui.pinned, path) ? path.slice(0, -1) : path;
    paint(refocus ? path : undefined);
  }

  function paintGhost(parent: Element, marker: GhostMarker, path: string[]): void {
    const wrap = el(parent, "g", { "data-ghost": marker.id, "data-path": path.join(">") }, `cd-ghost cd-lane-${marker.colorSlot}`);
    wrap.addEventListener("mouseenter", () => setHover(path));
    wrap.addEventListener("mouseleave", () => setHover(path.slice(0, -1)));
    if (isOpen(path)) paintStrand(wrap, marker, path);
    paintMarker(wrap, marker, path);
  }

  function paintStrand(parent: Element, marker: GhostMarker, path: string[]): void {
    const s = buildGhostStrand(marker, env.window);
    const g = el(parent, "g", {}, "cd-ghost-strand");
    // Invisible, so the pointer can travel from the marker up to the strand without the preview closing.
    el(g, "rect", { x: s.x0 - 6, y: s.y - 10, width: Math.max(s.x1 - s.x0, 0) + 12, height: marker.y - s.y - 2, fill: "none", "pointer-events": "all" }, "cd-ghost-hit");
    if (s.forkX !== null) el(g, "line", { x1: s.forkX, x2: s.forkX, y1: marker.y, y2: s.y, "data-leg": "fork" }, "cd-ghost-leg");
    el(g, "line", { x1: s.x0, x2: s.x1, y1: s.y, y2: s.y }, "cd-ghost-line");
    el(g, "line", { x1: s.mergeX, x2: s.mergeX, y1: s.y, y2: marker.y - HALF * 2, "data-leg": "merge" }, "cd-ghost-leg");
    for (const x of s.ticks) el(g, "line", { x1: x, x2: x, y1: s.y - 5, y2: s.y + 5 }, "cd-ghost-tick");
    el(g, "text", { x: s.x0 + 6, y: s.y - 9 }, "cd-ghost-label").textContent = s.label;
    for (const inner of s.nested) paintGhost(g, inner, [...path, inner.id]);
  }

  function paintMarker(parent: Element, marker: GhostMarker, path: string[]): void {
    const g = el(
      parent,
      "g",
      { role: "button", tabindex: 0, "aria-label": `${marker.tooltip}. Press Enter to keep it open.`, "aria-pressed": String(startsWith(ui.pinned, path)) },
      "cd-ghost-marker"
    );
    el(g, "line", { x1: marker.x, x2: marker.x, y1: marker.y - STEM_PX, y2: marker.y }, "cd-ghost-stem");
    el(g, "rect", { x: marker.x - HALF, y: marker.y - STEM_PX - HALF - 1, width: SQUARE_PX, height: SQUARE_PX, rx: 2 }, "cd-ghost-square");
    for (const type of ["mouseenter", "mousemove"]) g.addEventListener(type, (e) => env.hover.show(e as MouseEvent, marker.tooltip));
    g.addEventListener("mouseleave", () => env.hover.hide());
    g.addEventListener("click", () => toggle(path, false));
    g.addEventListener("keydown", (e) => {
      const k = (e as KeyboardEvent).key;
      if (k !== "Enter" && k !== " ") return;
      e.preventDefault();
      e.stopPropagation();
      toggle(path, true);
    });
  }

  const wired = svg as Wired;
  wired._cdGhost = { ui, paint: () => paint() };
  wireDismiss(wired);
  paint();
}
```

Append to `styles.css`, directly after the `.cd-gas-note { ... }` line:

```css
/* Ghost branches: a merged, deleted branch is a hollow square on its merge commit; hover or click draws it above. */
.cd-graph-svg g.cd-ghost-marks g.cd-ghost-marker { outline: none; cursor: pointer; }
.cd-graph-svg g.cd-ghost-marks .cd-ghost-square { fill: var(--background-primary); stroke: var(--cd-lane-color, var(--text-normal)); stroke-width: 2; }
.cd-graph-svg g.cd-ghost-marks g.cd-ghost-marker:focus-visible .cd-ghost-square { stroke: var(--interactive-accent); stroke-width: 3; }
.cd-graph-svg g.cd-ghost-marks .cd-ghost-stem { stroke: var(--cd-lane-color, var(--text-normal)); stroke-width: 1.5; pointer-events: none; }
.cd-graph-svg g.cd-ghost-marks .cd-ghost-hit { fill: none; pointer-events: all; }
.cd-graph-svg g.cd-ghost-marks .cd-ghost-line { stroke: var(--cd-lane-color, var(--text-normal)); stroke-width: 3; stroke-dasharray: 6 4; opacity: 0.65; pointer-events: none; }
.cd-graph-svg g.cd-ghost-marks .cd-ghost-leg { stroke: var(--cd-lane-color, var(--text-normal)); stroke-width: 1.5; stroke-dasharray: 3 3; opacity: 0.7; pointer-events: none; }
.cd-graph-svg g.cd-ghost-marks .cd-ghost-tick { stroke: var(--cd-lane-color, var(--text-normal)); stroke-width: 2; opacity: 0.8; pointer-events: none; }
.cd-graph-svg g.cd-ghost-marks text.cd-ghost-label { font-size: 11px; font-family: var(--font-monospace); fill: var(--cd-lane-color, var(--text-normal)); pointer-events: none; }
```

- [ ] **Step 4: Run the tests to confirm they pass**

Run: `npx vitest run test/views/ghost-draw.test.ts test/views/styles-contract.test.ts`
Expected: PASS. If a test fails because happy-dom lacks a DOM feature the code uses (for example `closest` on SVG elements or keyboard events not reaching the svg), read the failure message and fix the actual cause before moving on.

- [ ] **Step 5: Commit**

```bash
git add src/views/ghost-draw.ts styles.css test/views/ghost-draw.test.ts test/views/styles-contract.test.ts
git commit -m "feat: draw ghost branch markers with hover, pin and keyboard

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Wire into the view and the render

**Files:**
- Modify: `src/views/repo-detail-view.ts` (import and the `lastLocalData` block near line 233)
- Modify: `src/views/repo-detail-render.ts` (imports; `RepoDetailData`; `repoDetailRenderKey`; module-level pin store; the draw call after `drawGasMarks`, near line 1032)
- Test: `test/views/repo-detail-render.test.ts`

**Interfaces:**
- Consumes: `findGhostBranches`, `GhostBranch` (Task 1); `buildGhostMarkers` (Task 2); `drawGhosts`, `GhostUi` (Task 3); existing `showTooltip`, `hideTooltip`, `xOfMs`, `graphLeftPx`, `containerWidth`, `graphRightPx`, `ledgerScene`, `ledger`, `data` inside `renderGraphContent`.
- Produces: `RepoDetailData.ghosts?: GhostBranch[]`.

- [ ] **Step 1: Write the failing tests**

Add to `test/views/repo-detail-render.test.ts` at the end of the top-level `describe("renderRepoDetail", ...)` block (the file's existing `data`, `graph`, `fileTree` fixtures are in scope; `c2` is a commit on main in `graph`):

```ts
  describe("ghost branches", () => {
    const ghost = {
      mergeHash: "c2",
      mergedAt: "2026-01-02T00:00:00Z",
      name: "feature/gone",
      commits: [{ hash: "g1", authorDate: "2026-01-01T12:00:00Z" }],
      tipHash: "g1",
      fork: { hash: "c1", authorDate: "2026-01-01T00:00:00Z" },
      nested: [],
    };
    const mount = (over: Partial<RepoDetailData> = {}) => {
      const container = document.createElement("div");
      renderRepoDetail(container, { ...data, repoPath: `/repo-ghost-${Math.random()}`, ...over }, {
        onStartClaudeCode: () => {},
        loadFileContent: async () => ({ isBinary: false, content: "" }),
        highlight: (code) => code,
      });
      return container;
    };

    it("draws no markers when there are no ghosts", () => {
      expect(mount().querySelector(".cd-ghost-marker")).toBeNull();
      expect(mount({ ghosts: [] }).querySelector(".cd-ghost-marker")).toBeNull();
    });

    it("draws a square on the merge commit and opens the branch when clicked", () => {
      const container = mount({ ghosts: [ghost] });
      const marker = container.querySelector("g.cd-ghost-marker")!;
      expect(marker.getAttribute("aria-label")).toContain("feature/gone");
      expect(container.querySelectorAll("g.cd-ghost-strand")).toHaveLength(0);
      marker.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(container.querySelectorAll("g.cd-ghost-strand")).toHaveLength(1);
    });

    it("draws nothing for a ghost whose merge commit is not in the graph", () => {
      expect(mount({ ghosts: [{ ...ghost, mergeHash: "elsewhere" }] }).querySelector(".cd-ghost-marker")).toBeNull();
    });

    it("counts ghosts in the render key, so a deleted branch causes a redraw", () => {
      expect(repoDetailRenderKey({ ...data, ghosts: [ghost] })).not.toBe(repoDetailRenderKey(data));
    });

    it("keeps a pinned ghost open when the same repo is drawn again", () => {
      const repoPath = "/repo-ghost-pinned";
      const first = mount({ repoPath, ghosts: [ghost] });
      first.querySelector("g.cd-ghost-marker")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      const second = mount({ repoPath, ghosts: [ghost] });
      expect(second.querySelectorAll("g.cd-ghost-strand")).toHaveLength(1);
    });
  });
```

- [ ] **Step 2: Run the tests to confirm they fail**

Run: `npx vitest run test/views/repo-detail-render.test.ts -t "ghost branches"`
Expected: FAIL (`ghosts` is not a known field; no `.cd-ghost-marker` rendered; the render key test fails).

- [ ] **Step 3: Write the implementation**

In `src/views/repo-detail-render.ts`:

1. Add imports next to the `drawGasMarks` import (line 21):

```ts
import { drawGhosts, type GhostUi } from "./ghost-draw";
import { buildGhostMarkers } from "../graph/ghost-scene";
import type { GhostBranch } from "../graph/ghost-branches";
```

2. Add to `RepoDetailData` after the `gas?: GasView;` field:

```ts
  /** Merged branches whose name is gone, rebuilt from their merge commits. */
  ghosts?: GhostBranch[];
```

3. Add to `repoDetailRenderKey`'s object, after `gas: data.gas,`:

```ts
    ghosts: data.ghosts,
```

4. Next to the module-level `const legacyShown = new Set<string>();` (line ~103) add:

```ts
// Ghost branches pinned open per repo, kept here because every redraw rebuilds the svg.
const ghostPins = new Map<string, GhostUi>();
function ghostUiFor(repoPath: string): GhostUi {
  let ui = ghostPins.get(repoPath);
  if (!ui) {
    ui = { pinned: [] };
    ghostPins.set(repoPath, ui);
  }
  return ui;
}
```

5. Directly after the `drawGasMarks(svg, gasMarkers, gasBounds, { ... });` line (~1032) add:

```ts
    drawGhosts(
      svg,
      buildGhostMarkers({ ghosts: data.ghosts ?? [], scene: ledgerScene, ledger, graph: data.graph }),
      ghostUiFor(data.repoPath),
      { hover: { show: showTooltip, hide: hideTooltip }, window: { left: graphLeftPx, right: containerWidth - graphRightPx, xOfMs } }
    );
```

In `src/views/repo-detail-view.ts`:

1. Add the import with the other graph imports:

```ts
import { findGhostBranches } from "../graph/ghost-branches";
```

2. In the `this.lastLocalData = { ... }` block that contains `branchSync,` (near line 233), add after `branchSync,`:

```ts
        ghosts: findGhostBranches({ commits, localTips: branchTips, remoteTips, trunkName }),
```

- [ ] **Step 4: Run the tests, the type check and the whole suite**

Run: `npx vitest run test/views/repo-detail-render.test.ts -t "ghost branches"`
Expected: PASS.

Run: `npx tsc --noEmit`
Expected: no output.

Run: `npx vitest run`
Expected: all test files pass (the count was 776 before this plan plus the new tests).

- [ ] **Step 5: Commit**

```bash
git add src/views/repo-detail-view.ts src/views/repo-detail-render.ts test/views/repo-detail-render.test.ts
git commit -m "feat: show merged, deleted branches as ghost markers on the graph

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Documentation, spec correction and real-history check

**Files:**
- Modify: `docs/superpowers/specs/2026-10-15-ghost-branches-design.md`
- Modify: `README.md`

**Interfaces:** none.

- [ ] **Step 1: Correct the spec**

In the spec, replace section "### 2. Scene: marker and strand geometry" and "### 3. Drawing and interaction" and "### 4. Data flow" so they describe the real pipeline. Use these replacements:

- In section 1's `GhostBranch` block, replace the interface with:

```ts
interface GhostCommit { hash: string; authorDate: string }
interface GhostBranch {
  mergeHash: string;       // the merge commit M; the marker sits on it
  mergedAt: string;        // M's author date
  name: string;            // parsed from the merge message
  commits: GhostCommit[];  // the branch's commits, oldest first
  tipHash: string;         // p2
  fork: GhostCommit | null;// the newest commit outside the branch that it grew from
  nested: GhostBranch[];   // ghosts found inside `commits`, one level down
}
findGhostBranches({ commits, localTips, remoteTips, trunkName, maxMerges? }): GhostBranch[]
```

- Replace "### 2. Scene" body with: "`src/graph/ghost-scene.ts`, pure. Like the gas markers it reads the ledger scene: a marker sits at `scene.xOfHash(merge)` and the `y` of the ledger row that holds the merge (main's row when the commit is on lane 0, otherwise the branch row whose `commitHashes` contain it). `buildGhostStrand` computes the strand on demand, one `GHOST_LIFT_PX` (22) above its marker. Ghost commits are not in the graph, so their x comes from `xOfMs(Date.parse(authorDate))`, the same time scale the graph uses; the scale does not change, and anything left of the window is clipped."
- Replace "### 3" body with: "`src/views/ghost-draw.ts` paints `g.cd-ghost-marks` after `drawGasMarks` in `repo-detail-render.ts`. Pinned state is a module-level map keyed by repo path (the same pattern as `legacyShown`), because every refresh rebuilds the svg."
- Replace "### 4. Data flow" body with: "`getCommitLog` (`git log --all`) → `findGhostBranches` in `repo-detail-view.ts` → `RepoDetailData.ghosts` → `buildGhostMarkers` with the ledger scene → `drawGhosts`."
- In "Testing", replace "Fixture from real history…" bullet with: "Synthetic fixtures with the shape of the real Parent-Teacher merge (`2dece03`: 14 branch commits, fork Jul 29), plus a manual check against a copy of that repo with the branch deleted."
- Add to "Known limit" list: "Only the newest 300 merge commits are checked."

- [ ] **Step 2: Document the limits in the README**

Find the README section that describes the branch graph (search for "worktree" or "graph"); if there is none, add a section at the end:

```markdown
## Deleted branches

A branch that was merged with a merge commit and then deleted still shows on the graph as a hollow square on its merge commit. Point at it to preview the branch above the line it merged into, click it (or press Enter) to keep it open, and press Esc or click empty graph to close it. The branch's name comes from the merge message (`Merge <name>: …`, `Merge branch '<name>'` or a GitHub pull request merge).

This needs a merge commit. Fast-forward, squash and rebase merges leave nothing to recover, so deleted branches merged that way do not appear. Only the newest 300 merges in a repo are checked.
```

- [ ] **Step 3: Check against real history**

Run (builds a throwaway copy with the branch deleted, then runs the real detector on it):

```bash
T=$(mktemp -d) && cp -R "$HOME/dev/Coding/Parent-Teacher Conference Scheduling" "$T/pt" \
  && git -C "$T/pt" worktree prune \
  && git -C "$T/pt" branch -D feature/hcs-sso-handoff \
  && git -C "$T/pt" update-ref -d refs/remotes/origin/feature/hcs-sso-handoff \
  && cat > "$T/check.ts" <<EOF
import { getCommitLog, getBranchTips, getRemoteBranchTips, pickTrunkBranch } from "$PWD/src/scanner/git-log";
import { findGhostBranches } from "$PWD/src/graph/ghost-branches";
(async () => {
  const dir = "$T/pt";
  const commits = await getCommitLog(dir);
  const localTips = await getBranchTips(dir);
  const remoteTips = await getRemoteBranchTips(dir);
  const ghosts = findGhostBranches({ commits, localTips, remoteTips, trunkName: pickTrunkBranch(localTips) });
  console.log(JSON.stringify(ghosts.map((g) => ({ name: g.name, merge: g.mergeHash.slice(0, 7), commits: g.commits.length, fork: g.fork?.hash.slice(0, 7), forkDate: g.fork?.authorDate.slice(0, 10) }))));
})();
EOF
npx esbuild "$T/check.ts" --bundle --platform=node --format=cjs --outfile="$T/check.cjs" --log-level=error && node "$T/check.cjs"
```

Expected output: `[{"name":"feature/hcs-sso-handoff","merge":"2dece03","commits":14,"fork":"f5c8909","forkDate":"2026-07-29"}]`

If the output differs, stop and report the difference before continuing.

- [ ] **Step 4: Run everything and rebuild**

Run: `npx tsc --noEmit && npx vitest run && npm run build`
Expected: no type errors, all tests pass, the build completes.

- [ ] **Step 5: Commit**

```bash
git add docs/superpowers/specs/2026-10-15-ghost-branches-design.md README.md
git commit -m "docs: ghost branches README section; spec matches the ledger pipeline

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 6: Finish the branch**

Per the global rules, with no `dev` branch in this repo: merge `worktree-ghost-branches` into `main` locally with `git merge --no-ff worktree-ghost-branches -m "Merge worktree-ghost-branches: ghost markers for merged, deleted branches"`, remove the worktree and delete the local branch, rebuild `main.js` in the main checkout (`npm run build`), and report what was checked. Do not push. Then ask the user to reload the plugin and look at the marker on a repo with a deleted merged branch; this cannot be tested here.
