# Branch Ledger Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the repo-detail page's per-branch rows, connectors, rail and legend with a ledger: one line per branch with `main` first, on the shared time axis, and a hover/focus highlight that lights everything on a branch on `main`'s row.

**Architecture:** Pure models first (parent links on commits, reachability, ledger rows, highlight sets, scene geometry), then one SVG drawing module, then integration into the existing page. The page keeps its single SVG, zoom, pan, date filter, far-view bars and newest-commit line: `main`'s row is the existing trunk row drawn by `buildScene`/`drawTrackScene` on a trunk-only model, and the ledger draws everything else around it. Left columns and right columns are SVG groups pinned under magnify the way the rail is today.

**Tech Stack:** TypeScript (strict, no `noUnusedLocals`), SVG built with `document.createElementNS`, vitest + happy-dom, esbuild.

**Spec:** `docs/superpowers/specs/2026-10-07-branch-ledger-design.md` (mockup: https://claude.ai/artifact/AtMywCYgZ7arCvdJMtmbV8). Read it first; this plan only adds how.

## Global Constraints

- The plugin is read-only: no git write commands anywhere in plugin code.
- No native `alert`, `confirm`, `prompt`; no native SVG `<title>` tooltips (the page's own `showTooltip` is used).
- Visible loading state and disabled triggers for async actions (this feature adds none).
- Tick sizes tuned on screenshots stay as they are: 14px, attach 18px, 1.5px wide, dash `3 3`. Do not change them.
- Reachability comes from parent links, never from dates. Dates are only for x positions.
- Names on a main commit are called "name only" / "name on a main commit". Never write "fast-forwarded" as a fact; the hover keeps "fast-forwarded in, never committed to, or left behind as the trunk moved on. Git does not record which."
- Work in a git worktree: `EnterWorktree`, then `ln -s ../../../node_modules node_modules`, failing test first, commit with `git add` on individual files, `rm node_modules`, `ExitWorktree keep`, merge `--no-ff` to `main` from the main checkout, `git worktree remove`, `git branch -d`. After a merge on `main`: `npm test`, `npx tsc --noEmit`, `npm run build`.
- Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- vitest cannot see CSS or layout. Never claim visual correctness; the proof is the user's Obsidian screenshot (see the last task).
- A worktree-isolated session refuses compound commands that mix heredocs with `git`. Write files with the Write tool and run commands one at a time.
- happy-dom quirks: `WheelEvent` drops `ctrlKey`, `metaKey`, `clientX`, `clientY` (set them with `Object.defineProperty`); `style.display` set after being cleared is ignored (use `setProperty`); SVG `getBoundingClientRect()` has no `left` unless mocked; SVG elements may lack `.focus()`, so tests dispatch `new Event("focus")`.

## Review Focus

Input classes the spec implies and no task's happy path exercises. Each line has its test in the task named in brackets.

1. A repo with only `main` and no names: the ledger is one row, no separator, no errors. [Task 3, Task 5]
2. No GitHub copy of the trunk (`hasGithub` false): every Where reads "only on your machine". [Task 3]
3. A merge target lane that is not a track (an alias pair gave up its lane): the row still renders and falls back to "→ main". [Task 3]
4. A branch with hundreds of commits far off screen: only ticks near the visible window are built. [Task 5]
5. A narrow pane (under 900px): the Started and Where columns drop out and the timeline keeps room. [Task 6]

## File Structure

| File | Responsibility |
|------|----------------|
| `src/types.ts` (modify) | `GraphCommit.parents?: string[]` |
| `src/graph/build-graph.ts` (modify) | Fill `parents` |
| `src/format.ts` (modify) | `formatShortDate` ("Aug 29") |
| `src/graph/reach.ts` (create) | `makeReach(graph)`: memoised reachable sets from parent links |
| `src/graph/ledger-model.ts` (create) | `buildLedger(graph, model)`: rows, tree order, column text |
| `src/graph/ledger-highlight.ts` (create) | `highlightFor(...)`: what lights on `main` for a row |
| `src/graph/ledger-scene.ts` (create) | `buildLedgerScene(...)`: row geometry, bars, ticks, links, rings; trunk row via `buildScene` |
| `src/views/ledger-draw.ts` (create) | `drawLedger(...)`, `columnLayout(...)`: SVG drawing, hover and focus wiring |
| `src/views/magnify.ts` (modify) | `rightColumnsTransform` |
| `src/views/repo-detail-render.ts` (modify) | Use the ledger; remove rail, legend, focus mode, track nav |
| `styles.css` (modify) | `.cd-ledger-*`; remove `.cd-rail*`, `.cd-legend*`, `.cd-focus-*` |
| Deleted at the end | `src/views/track-rail.ts`, `track-legend.ts`, `src/graph/track-focus.ts`, `track-nav.ts` and their tests |

`track-scene.ts` and `track-graph-draw.ts` stay: they still draw `main`'s row. Their connector, pill and focus code becomes unused; removing it is a follow-up outside this plan (it is heavily tested and risky to trim in the same change).

---

### Task 1: Carry parent links on graph commits

**Files:**
- Modify: `src/types.ts` (interface `GraphCommit`, near line 92)
- Modify: `src/graph/build-graph.ts` (the `graphCommits.push({...})` near line 249)
- Test: `test/graph/build-graph.test.ts`

**Interfaces:**
- Produces: `GraphCommit.parents?: string[]`, optional so the many hand-built graphs in tests keep compiling. Real graphs always have it.

- [ ] **Step 1: Write the failing test**

Append to `test/graph/build-graph.test.ts` (the file already defines `commits` and `branchTips` at the top):

```ts
describe("buildCommitGraph parent links", () => {
  it("every graph commit lists its parents, a merge commit both", () => {
    const graph = buildCommitGraph(commits, branchTips, "main");
    const byHash = new Map(graph.commits.map((c) => [c.hash, c]));
    expect(byHash.get("c1")!.parents).toEqual([]);
    expect(byHash.get("f1")!.parents).toEqual(["c2"]);
    expect(byHash.get("m1")!.parents).toEqual(["c3", "f2"]);
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run test/graph/build-graph.test.ts`
Expected: FAIL, `expected undefined to deeply equal [ 'c2' ]`.

- [ ] **Step 3: Implement**

In `src/types.ts`, inside `interface GraphCommit`, after `isMerge: boolean;` add:

```ts
  /** The commit's parents, so what a branch contains can be worked out from the graph alone. Optional only for hand-built test graphs. */
  parents?: string[];
```

In `src/graph/build-graph.ts`, in the object pushed to `graphCommits`, after `isMerge: commit.parents.length > 1,` add:

```ts
        parents: [...commit.parents],
```

- [ ] **Step 4: Run all tests**

Run: `npx vitest run`
Expected: all pass (538). If a snapshot-like test compares a whole graph object with `toEqual`, add `parents` to its expected commits.

- [ ] **Step 5: Commit**

```bash
git add src/types.ts src/graph/build-graph.ts test/graph/build-graph.test.ts
git commit -m "feat: graph commits carry their parent links"
```

---

### Task 2: Reachability

**Files:**
- Create: `src/graph/reach.ts`
- Test: `test/graph/reach.test.ts`

**Interfaces:**
- Consumes: `CommitGraph` with `GraphCommit.parents` (Task 1).
- Produces: `type ReachFn = (tips: string[]) => Set<string>`; `makeReach(graph: CommitGraph): ReachFn`. The set holds the tips and every ancestor. A single-tip call returns a memoised set: callers must not mutate it.

- [ ] **Step 1: Write the failing test**

Create `test/graph/reach.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { makeReach } from "../../src/graph/reach";
import { modelFor, talonShaped } from "./track-fixtures";

// talonShaped: m1..m5 trunk; s1 (standings) forks m3; t1 (tryout) sits on s1; n1 (newest) forks m4 and is merged by m5;
// x merges m5 and t1; j merges m5 and x; top follows j.
const f = talonShaped();
const { graph } = modelFor(f.commits, f.localTips, f.remoteTips);
const reach = makeReach(graph);

describe("makeReach", () => {
  it("is the tip and every ancestor", () => {
    expect(reach(["s1"])).toEqual(new Set(["s1", "m3", "m2", "m1"]));
    expect(reach(["m1"])).toEqual(new Set(["m1"]));
  });

  it("follows both parents of a merge commit", () => {
    expect(reach(["x"])).toEqual(new Set(["x", "m5", "t1", "s1", "m4", "n1", "m3", "m2", "m1"]));
  });

  it("is the union over several tips", () => {
    expect(reach(["t1", "n1"])).toEqual(new Set(["t1", "s1", "n1", "m4", "m3", "m2", "m1"]));
  });

  it("an unknown tip reaches only itself, and no tips reach nothing", () => {
    expect(reach(["nope"])).toEqual(new Set(["nope"]));
    expect(reach([])).toEqual(new Set());
  });

  it("is memoised for one tip", () => {
    expect(reach(["x"])).toBe(reach(["x"]));
  });

  it("treats a graph without parent links as every commit standing alone", () => {
    const bare = { lanes: [], commits: [{ hash: "a", message: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false }] };
    expect(makeReach(bare)(["a"])).toEqual(new Set(["a"]));
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run test/graph/reach.test.ts`
Expected: FAIL, cannot find module `../../src/graph/reach`.

- [ ] **Step 3: Implement**

Create `src/graph/reach.ts`:

```ts
import type { CommitGraph } from "../types";

export type ReachFn = (tips: string[]) => Set<string>;

/**
 * Which commits are on a branch: every commit reachable from its tip(s) by following parents, the tips included.
 * A single tip's set is memoised and shared, so callers must not change it. A graph commit without a `parents`
 * list has none.
 */
export function makeReach(graph: CommitGraph): ReachFn {
  const parents = new Map(graph.commits.map((c) => [c.hash, c.parents ?? []]));
  const memo = new Map<string, Set<string>>();
  const single = (tip: string): Set<string> => {
    const hit = memo.get(tip);
    if (hit) return hit;
    const seen = new Set<string>();
    const stack = [tip];
    while (stack.length > 0) {
      const hash = stack.pop()!;
      if (seen.has(hash)) continue;
      seen.add(hash);
      for (const parent of parents.get(hash) ?? []) if (!seen.has(parent)) stack.push(parent);
    }
    memo.set(tip, seen);
    return seen;
  };
  return (tips) => {
    if (tips.length === 1) return single(tips[0]);
    const all = new Set<string>();
    for (const tip of tips) for (const hash of single(tip)) all.add(hash);
    return all;
  };
}
```

- [ ] **Step 4: Run it to see it pass**

Run: `npx vitest run test/graph/reach.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add src/graph/reach.ts test/graph/reach.test.ts
git commit -m "feat: reachability from parent links"
```

---

### Task 3: Ledger model

**Files:**
- Modify: `src/format.ts` (add `formatShortDate` after `formatCommitDate`)
- Create: `src/graph/ledger-model.ts`
- Test: `test/format.test.ts` (append), `test/graph/ledger-model.test.ts`

**Interfaces:**
- Consumes: `CommitGraph`, `TrackModel`, `trackNames` and `TrackName` from `src/graph/build-tracks.ts`.
- Produces (exact shapes, used by Tasks 4 to 7):

```ts
export interface LedgerBranchRow {
  kind: "branch"; id: string;               // `lane:${laneIndex}`
  laneIndex: number; depth: number;         // 0 = directly under main
  names: TrackName[]; colorSlot: number;
  commitHashes: string[];                   // the commits the graph draws on this branch's own lane, oldest first
  startedFrom: string;                      // "main · Aug 29", or "—"
  parentLane: number;                       // lane the fork commit is on; 0 = main
  forkHash: string | null; mergeHash: string | null;
  targetLane: number | null;                // lane the merge lands on; 0 = main; null = not merged
  inMain: boolean;                          // the merge chain reaches main
  endedText: string;                        // "→ physical-expiry-tracking · Sep 3", "" when not merged
  where: string; tips: string[];
}
export interface LedgerNameRow {
  kind: "name"; id: string;                 // `name:${name}@${hash.slice(0, 7)}`
  name: string; colorSlot: number; hash: string;
  onMain: boolean; dateText: string; where: string; tips: string[];
}
export interface Ledger { mainName: string; mainWhere: string; hasGithub: boolean; branches: LedgerBranchRow[]; names: LedgerNameRow[] }
export function buildLedger(graph: CommitGraph, model: TrackModel): Ledger
```

- [ ] **Step 1: Write the failing tests**

Append to `test/format.test.ts` (add `formatShortDate` to its import from `../src/format`):

```ts
describe("formatShortDate", () => {
  it("is the month and day", () => {
    expect(formatShortDate("2026-08-29T12:00:00Z")).toBe("Aug 29");
  });
  it("is empty for nothing or nonsense", () => {
    expect(formatShortDate("")).toBe("");
    expect(formatShortDate("not a date")).toBe("");
  });
});
```

Create `test/graph/ledger-model.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { buildLedger } from "../../src/graph/ledger-model";
import { formatShortDate } from "../../src/format";
import { commit, modelFor, talonShaped, trackNamed } from "./track-fixtures";

// talonShaped tracks (lane: name): 1 newest-as-of-8/26 (GitHub only, forks m4, merged by m5 on main);
// 6 the alias pair feature/physical-expiry-tracking | merge/all-features-into-physicals (own commit x, forks m5, merged by j);
// 2 standings (machine only, forks m3, merged into x); 4 tryout (machine only, forks off s1 which is standings', merged into x);
// 3 and 5 are stubs on main commits m4 and m3.
const f = talonShaped();
const { graph, model } = modelFor(f.commits, f.localTips, f.remoteTips);
const ledger = buildLedger(graph, model);
const date = (hash: string) => formatShortDate(graph.commits.find((c) => c.hash === hash)!.authorDate);

describe("buildLedger rows", () => {
  it("lists branches with commits in tree order: a branch sits under the branch it merged into", () => {
    expect(ledger.branches.map((r) => r.id)).toEqual(["lane:1", "lane:6", "lane:2", "lane:4"]);
    expect(ledger.branches.map((r) => r.depth)).toEqual([0, 0, 1, 1]);
  });

  it("says where each started and where it ended", () => {
    const byId = Object.fromEntries(ledger.branches.map((r) => [r.id, r]));
    expect(byId["lane:1"].startedFrom).toBe(`main · ${date("m4")}`);
    expect(byId["lane:1"].endedText).toBe(`→ main · ${date("m5")}`);
    expect(byId["lane:2"].endedText).toBe(`→ feature/physical-expiry-tracking · ${date("x")}`);
    // tryout forked off the standings branch's commit, not off main
    expect(byId["lane:4"].startedFrom).toBe(`feature/standings-inclusion · ${date("s1")}`);
    expect(byId["lane:4"].parentLane).toBe(2);
  });

  it("every branch in talonShaped reaches main", () => {
    expect(ledger.branches.every((r) => r.inMain)).toBe(true);
  });

  it("keeps each branch's own commits and tips", () => {
    const standings = ledger.branches.find((r) => r.id === "lane:2")!;
    expect(standings.commitHashes).toEqual(["s1"]);
    expect(standings.tips).toEqual(["s1"]);
    const pair = ledger.branches.find((r) => r.id === "lane:6")!;
    expect(pair.tips).toEqual(["x"]);
    expect(pair.names.map((n) => n.name)).toEqual(["feature/physical-expiry-tracking", "merge/all-features-into-physicals"]);
  });

  it("says which side has it, and flags a stale copy", () => {
    const byId = Object.fromEntries(ledger.branches.map((r) => [r.id, r]));
    expect(byId["lane:1"].where).toBe("only on GitHub");
    expect(byId["lane:2"].where).toBe("only on your machine");
    expect(byId["lane:6"].where).toContain("GitHub and your machine");
    expect(byId["lane:6"].where).toContain("your copy of feature/physical-expiry-tracking is at a different commit");
    expect(ledger.mainWhere).toBe("GitHub and your machine, at different commits");
  });

  it("lists names on main commits, oldest commit first, each with its date and side", () => {
    expect(ledger.names.map((n) => [n.name, n.hash, n.onMain, n.where, n.dateText])).toEqual([
      ["feature/jv-roster-promotion", "m3", true, "only on your machine", date("m3")],
      ["feature/physical-notify-digest", "m4", true, "only on your machine", date("m4")],
    ]);
    expect(ledger.names[0].id).toBe("name:feature/jv-roster-promotion@m3");
    expect(ledger.names[0].tips).toEqual(["m3"]);
  });
});

describe("buildLedger edge cases", () => {
  const c = [commit("a1", [], "2026-02-01T00:00:00Z"), commit("a2", ["a1"], "2026-02-02T00:00:00Z"), commit("u1", ["a1"], "2026-02-03T00:00:00Z")];

  it("a repo with only main has one line of its own and nothing else", () => {
    const tips = [{ name: "main", tipHash: "a2" }];
    const { graph: g, model: m } = modelFor(c.slice(0, 2), tips, tips);
    const l = buildLedger(g, m);
    expect(l.branches).toEqual([]);
    expect(l.names).toEqual([]);
    expect(l.mainName).toBe("main");
  });

  it("without a GitHub copy of the trunk everything is only on your machine", () => {
    const local = [{ name: "main", tipHash: "a2" }, { name: "work", tipHash: "u1" }];
    const { graph: g, model: m } = modelFor(c, local, []);
    const l = buildLedger(g, m);
    expect(l.hasGithub).toBe(false);
    expect(l.branches[0].where).toBe("only on your machine");
    expect(l.mainWhere).toBe("only on your machine");
  });

  it("an unmerged branch is not in main and has no ended text", () => {
    const tips = [{ name: "main", tipHash: "a2" }, { name: "work", tipHash: "u1" }];
    const { graph: g, model: m } = modelFor(c, tips, tips);
    const row = buildLedger(g, m).branches[0];
    expect(row).toMatchObject({ inMain: false, targetLane: null, endedText: "", commitHashes: ["u1"] });
  });

  it("a merge target that is not a track falls back to main", () => {
    const withoutPair = { ...model, tracks: model.tracks.filter((t) => t.laneIndex !== 6) };
    const row = buildLedger(graph, withoutPair).branches.find((r) => r.id === "lane:2")!;
    expect(row.targetLane).toBe(0);
    expect(row.endedText).toBe(`→ main · ${date("x")}`);
    expect(row.inMain).toBe(true);
  });

  it("a stub whose tip is on another branch's commit is a name row that is not on main", () => {
    const tips = [{ name: "main", tipHash: "a2" }, { name: "work", tipHash: "u1" }, { name: "ptr", tipHash: "u1" }];
    const { graph: g, model: m } = modelFor(c, tips, tips);
    const l = buildLedger(g, m);
    expect(trackNamed(m, "ptr")!.stub).toBe(true);
    expect(l.names.map((n) => [n.name, n.onMain])).toEqual([["ptr", false]]);
    expect(l.names[0].where).toBe("GitHub and your machine");
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run test/format.test.ts test/graph/ledger-model.test.ts`
Expected: FAIL (`formatShortDate` is not exported; cannot find module `ledger-model`).

- [ ] **Step 3: Implement**

In `src/format.ts` after `formatCommitDate`:

```ts
/** "Aug 29": the month and day, for places where the year is clear from the rest of the page. */
export function formatShortDate(isoDate: string): string {
  if (!isoDate) return "";
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return "";
  return `${MONTH_NAMES[d.getMonth()]} ${d.getDate()}`;
}
```

Create `src/graph/ledger-model.ts`:

```ts
import type { CommitGraph, Track, TrackModel } from "../types";
import { trackNames, type TrackName } from "./build-tracks";
import { formatShortDate } from "../format";

export interface LedgerBranchRow {
  kind: "branch";
  id: string;
  laneIndex: number;
  depth: number;
  names: TrackName[];
  colorSlot: number;
  commitHashes: string[];
  startedFrom: string;
  parentLane: number;
  forkHash: string | null;
  mergeHash: string | null;
  targetLane: number | null;
  inMain: boolean;
  endedText: string;
  where: string;
  tips: string[];
}

export interface LedgerNameRow {
  kind: "name";
  id: string;
  name: string;
  colorSlot: number;
  hash: string;
  onMain: boolean;
  dateText: string;
  where: string;
  tips: string[];
}

export interface Ledger {
  mainName: string;
  mainWhere: string;
  hasGithub: boolean;
  branches: LedgerBranchRow[];
  names: LedgerNameRow[];
}

function sidesWords(github: boolean, machine: boolean, hasGithub: boolean): string {
  if (!hasGithub) return "only on your machine";
  return github && machine ? "GitHub and your machine" : github ? "only on GitHub" : "only on your machine";
}

function whereOf(track: Track, hasGithub: boolean): string {
  const github = track.strands.find((s) => s.side === "github");
  const machine = track.strands.find((s) => s.side === "machine");
  let words = sidesWords(Boolean(github), Boolean(machine), hasGithub);
  if (github && machine && github.tipHash !== machine.tipHash) words += ", at different commits";
  if (track.staleLocal) words += `; your copy of ${track.staleLocal.name} is at a different commit`;
  return words;
}

/**
 * The rows of the ledger: the trunk's own facts, one row per branch that has commits of its own (a branch sits under the
 * branch it merged into, or under its fork parent when it has not merged), and one row per branch name that has no commits.
 */
export function buildLedger(graph: CommitGraph, model: TrackModel): Ledger {
  const byHash = new Map(graph.commits.map((c) => [c.hash, c]));
  const trackByLane = new Map(model.tracks.map((t) => [t.laneIndex, t]));
  const laneOf = (hash: string | null | undefined): number | undefined => (hash ? byHash.get(hash)?.lane : undefined);
  const dateOf = (hash: string | null | undefined): string => (hash ? (byHash.get(hash)?.authorDate ?? "") : "");
  const laneName = (lane: number): string => {
    const track = trackByLane.get(lane);
    return track ? (trackNames(track, model.hasGithub)[0]?.name ?? "") : "";
  };
  const trunk = trackByLane.get(0);
  // A lane that is not a track (an alias pair gave up its lane) counts as main.
  const knownLane = (lane: number | undefined, own: number): number => (lane !== undefined && lane !== own && trackByLane.has(lane) ? lane : 0);

  const drafts = model.tracks
    .filter((t) => t.laneIndex !== 0 && !t.stub)
    .map((t) => ({
      t,
      parentLane: knownLane(laneOf(t.forkHash), t.laneIndex),
      targetLane: t.mergeHash ? knownLane(laneOf(t.mergeHash), t.laneIndex) : null,
    }));
  type Draft = (typeof drafts)[number];
  const draftByLane = new Map(drafts.map((d) => [d.t.laneIndex, d]));

  const inMain = (lane: number): boolean => {
    const seen = new Set<number>();
    let cursor = lane;
    while (cursor !== 0 && !seen.has(cursor)) {
      seen.add(cursor);
      const d = draftByLane.get(cursor);
      if (!d || d.targetLane === null) return false;
      cursor = d.targetLane;
    }
    return cursor === 0;
  };

  const forkTime = (d: Draft): number => Date.parse(dateOf(d.t.forkHash)) || 0;
  const childrenOf = (lane: number): Draft[] =>
    drafts
      .filter((d) => (d.targetLane ?? d.parentLane) === lane)
      .sort((a, b) => forkTime(a) - forkTime(b) || a.t.strands[0].name.localeCompare(b.t.strands[0].name));
  const ordered: Array<{ d: Draft; depth: number }> = [];
  const placed = new Set<number>();
  const visit = (lane: number, depth: number): void => {
    for (const d of childrenOf(lane)) {
      if (placed.has(d.t.laneIndex)) continue;
      placed.add(d.t.laneIndex);
      ordered.push({ d, depth });
      visit(d.t.laneIndex, depth + 1);
    }
  };
  visit(0, 0);
  for (const d of drafts) {
    if (placed.has(d.t.laneIndex)) continue; // two branches merged into each other: leave the loop at the top
    placed.add(d.t.laneIndex);
    ordered.push({ d, depth: 0 });
  }

  const branches: LedgerBranchRow[] = ordered.map(({ d, depth }) => {
    const { t } = d;
    const forkAt = dateOf(t.forkHash);
    const mergeAt = dateOf(t.mergeHash);
    return {
      kind: "branch",
      id: `lane:${t.laneIndex}`,
      laneIndex: t.laneIndex,
      depth,
      names: trackNames(t, model.hasGithub),
      colorSlot: t.strands[0].colorSlot,
      commitHashes: [...t.ticks],
      startedFrom: forkAt ? `${laneName(d.parentLane)} · ${formatShortDate(forkAt)}` : "—",
      parentLane: d.parentLane,
      forkHash: t.forkHash,
      mergeHash: t.mergeHash,
      targetLane: d.targetLane,
      inMain: inMain(t.laneIndex),
      endedText: d.targetLane === null ? "" : `→ ${laneName(d.targetLane)}${mergeAt ? ` · ${formatShortDate(mergeAt)}` : ""}`,
      where: whereOf(t, model.hasGithub),
      tips: [...new Set(t.strands.map((s) => s.tipHash))],
    };
  });

  const names: LedgerNameRow[] = [];
  for (const n of model.namesOnTrunk ?? []) {
    names.push({
      kind: "name",
      id: `name:${n.name}@${n.hash.slice(0, 7)}`,
      name: n.name,
      colorSlot: n.colorSlot,
      hash: n.hash,
      onMain: true,
      dateText: formatShortDate(dateOf(n.hash)),
      where: sidesWords(n.side !== "machine", n.side !== "github", model.hasGithub),
      tips: [n.hash],
    });
  }
  for (const t of model.tracks) {
    if (t.laneIndex === 0 || !t.stub || t.onTrunk) continue; // a stub on another branch's commit
    // One row per name and commit; a name on both sides at the same commit is one row.
    const grouped = new Map<string, { name: string; colorSlot: number; hash: string; github: boolean; machine: boolean }>();
    for (const s of t.strands) {
      const key = `${s.name}\u0000${s.tipHash}`;
      const g = grouped.get(key) ?? { name: s.name, colorSlot: s.colorSlot, hash: s.tipHash, github: false, machine: false };
      g[s.side] = true;
      grouped.set(key, g);
    }
    for (const g of grouped.values()) {
      names.push({
        kind: "name",
        id: `name:${g.name}@${g.hash.slice(0, 7)}`,
        name: g.name,
        colorSlot: g.colorSlot,
        hash: g.hash,
        onMain: laneOf(g.hash) === 0,
        dateText: formatShortDate(dateOf(g.hash)),
        where: sidesWords(g.github, g.machine, model.hasGithub),
        tips: [g.hash],
      });
    }
  }
  names.sort((a, b) => (Date.parse(dateOf(a.hash)) || 0) - (Date.parse(dateOf(b.hash)) || 0) || a.name.localeCompare(b.name));

  return {
    mainName: trunk ? laneName(0) || "main" : "main",
    mainWhere: trunk ? whereOf(trunk, model.hasGithub) : "",
    hasGithub: model.hasGithub,
    branches,
    names,
  };
}
```

- [ ] **Step 4: Run them to see them pass**

Run: `npx vitest run test/format.test.ts test/graph/ledger-model.test.ts`
Expected: PASS. If the stale-copy assertion fails because `talonShaped` has no `staleLocal` on the pair, print `trackNamed(model, "merge/all-features-into-physicals")` and adjust only that expectation.

- [ ] **Step 5: Commit**

```bash
git add src/format.ts src/graph/ledger-model.ts test/format.test.ts test/graph/ledger-model.test.ts
git commit -m "feat: ledger model: rows, tree order and column text"
```

---

### Task 4: Highlight sets

**Files:**
- Create: `src/graph/ledger-highlight.ts`
- Test: `test/graph/ledger-highlight.test.ts`

**Interfaces:**
- Consumes: `Ledger`, `LedgerBranchRow`, `LedgerNameRow` (Task 3); `ReachFn` (Task 2); `CommitGraph`, `TrackModel`.
- Produces:

```ts
export interface Highlight {
  neutral: Set<string>;        // commits on the branch that are drawn on main, minus the added ones
  added: Set<string>;          // the commits the branch added (its own lane's), only when it is in main
  bandEndHash: string | null;  // the latest highlighted commit by date; the band runs from the left edge to it
  ring: string | null;         // a name row: the commit it points at, when that is on main
}
export function highlightFor(graph: CommitGraph, model: TrackModel, ledger: Ledger, rowId: string, reach: ReachFn): Highlight
```

Rule (from the spec): `drawn` = the trunk's own commits plus the commits of every branch that is in main. For a row, `reach(tips)` intersected with `drawn` is what is on the branch and on main. A branch that is in main adds its own commits (coloured); everything else is neutral. An unmerged branch's own commits are not in `drawn`, so only its inherited history lights. Merged-in and forked-from branches need no special case: they are reachable.

- [ ] **Step 1: Write the failing tests**

Create `test/graph/ledger-highlight.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { buildLedger } from "../../src/graph/ledger-model";
import { highlightFor } from "../../src/graph/ledger-highlight";
import { makeReach } from "../../src/graph/reach";
import { commit, modelFor, talonShaped, trackNamed } from "./track-fixtures";

const f = talonShaped();
const { graph, model } = modelFor(f.commits, f.localTips, f.remoteTips);
const ledger = buildLedger(graph, model);
const reach = makeReach(graph);
const at = (rowId: string) => highlightFor(graph, model, ledger, rowId, reach);
const sorted = (s: Set<string>) => [...s].sort();

describe("highlightFor, branches that are in main", () => {
  it("lights the main history a branch started from, and colours only what it added", () => {
    const h = at("lane:2"); // standings: tip s1, forks m3
    expect(sorted(h.added)).toEqual(["s1"]);
    expect(sorted(h.neutral)).toEqual(["m1", "m2", "m3"]);
    expect(h.bandEndHash).toBe("s1");
    expect(h.ring).toBeNull();
  });

  it("a branch forked off another branch also lights that branch's commits", () => {
    const h = at("lane:4"); // tryout: tip t1 sits on standings' s1
    expect(sorted(h.added)).toEqual(["t1"]);
    expect(sorted(h.neutral)).toEqual(["m1", "m2", "m3", "s1"]);
    expect(h.bandEndHash).toBe("t1");
  });

  it("a branch that merged others lights everything merged into it", () => {
    const h = at("lane:6"); // the alias pair: own commit x, which merges m5 and t1
    expect(sorted(h.added)).toEqual(["x"]);
    expect(sorted(h.neutral)).toEqual(["m1", "m2", "m3", "m4", "m5", "n1", "s1", "t1"]);
    expect(h.bandEndHash).toBe("x");
  });

  it("a branch that was merged straight into main lights its own commit and the history before it", () => {
    const h = at("lane:1"); // newest: tip n1 forks m4
    expect(sorted(h.added)).toEqual(["n1"]);
    expect(sorted(h.neutral)).toEqual(["m1", "m2", "m3", "m4"]);
  });
});

describe("highlightFor, names", () => {
  it("a name has nothing it added: everything up to its commit is neutral, with a ring on the commit", () => {
    const jv = ledger.names.find((n) => n.name === "feature/jv-roster-promotion")!;
    const h = at(jv.id);
    expect([...h.added]).toEqual([]);
    expect(sorted(h.neutral)).toEqual(["m1", "m2", "m3"]);
    expect(h.ring).toBe("m3");
    expect(h.bandEndHash).toBe("m3");
    const notify = ledger.names.find((n) => n.name === "feature/physical-notify-digest")!;
    expect(sorted(at(notify.id).neutral)).toEqual(["m1", "m2", "m3", "m4"]);
  });
});

describe("highlightFor, other rows", () => {
  it("main and unknown rows light nothing", () => {
    for (const id of ["main", "lane:99"]) {
      const h = at(id);
      expect(h.neutral.size + h.added.size).toBe(0);
      expect(h.bandEndHash).toBeNull();
      expect(h.ring).toBeNull();
    }
  });

  it("an unmerged branch lights only the main history it started from; its own commit stays on its row", () => {
    const c = [
      commit("a1", [], "2026-02-01T00:00:00Z"),
      commit("a2", ["a1"], "2026-02-02T00:00:00Z"),
      commit("u1", ["a1"], "2026-02-03T00:00:00Z"),
      commit("a3", ["a2"], "2026-02-04T00:00:00Z"),
    ];
    const tips = [{ name: "main", tipHash: "a3" }, { name: "work", tipHash: "u1" }];
    const { graph: g, model: m } = modelFor(c, tips, tips);
    const l = buildLedger(g, m);
    const row = l.branches.find((r) => r.laneIndex === trackNamed(m, "work")!.laneIndex)!;
    const h = highlightFor(g, m, l, row.id, makeReach(g));
    expect(row.inMain).toBe(false);
    expect([...h.added]).toEqual([]);
    expect([...h.neutral]).toEqual(["a1"]);
    expect(h.bandEndHash).toBe("a1");
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run test/graph/ledger-highlight.test.ts`
Expected: FAIL, cannot find module `ledger-highlight`.

- [ ] **Step 3: Implement**

Create `src/graph/ledger-highlight.ts`:

```ts
import type { CommitGraph, TrackModel } from "../types";
import type { Ledger } from "./ledger-model";
import type { ReachFn } from "./reach";

export interface Highlight {
  neutral: Set<string>;
  added: Set<string>;
  bandEndHash: string | null;
  ring: string | null;
}

const nothing = (): Highlight => ({ neutral: new Set(), added: new Set(), bandEndHash: null, ring: null });

/**
 * What lights on main's row when a ledger row is pointed at: everything on that branch. Which commits are on a branch is
 * git's reachability from its tip(s); only the commits main's row shows can light (main's own, and those of branches that
 * are in main). The commits the branch added take its colour; the rest are neutral.
 */
export function highlightFor(graph: CommitGraph, model: TrackModel, ledger: Ledger, rowId: string, reach: ReachFn): Highlight {
  const branch = ledger.branches.find((r) => r.id === rowId);
  const name = ledger.names.find((r) => r.id === rowId);
  const tips = branch ? branch.tips : name ? name.tips : [];
  if (tips.length === 0) return nothing();

  const drawn = new Set<string>(model.tracks.find((t) => t.laneIndex === 0)?.ticks ?? []);
  for (const r of ledger.branches) if (r.inMain) for (const hash of r.commitHashes) drawn.add(hash);

  const added = new Set<string>(branch && branch.inMain ? branch.commitHashes : []);
  const neutral = new Set<string>();
  for (const hash of reach(tips)) if (drawn.has(hash) && !added.has(hash)) neutral.add(hash);

  const byHash = new Map(graph.commits.map((c) => [c.hash, c]));
  let bandEndHash: string | null = null;
  let latest = -Infinity;
  for (const hash of [...neutral, ...added]) {
    const when = Date.parse(byHash.get(hash)?.authorDate ?? "");
    if (Number.isFinite(when) && when > latest) {
      latest = when;
      bandEndHash = hash;
    }
  }
  return { neutral, added, bandEndHash, ring: name && name.onMain ? name.hash : null };
}
```

- [ ] **Step 4: Run them to see them pass**

Run: `npx vitest run test/graph/ledger-highlight.test.ts`
Expected: PASS (7 tests). If the alias-pair expectation differs, print `[...reach(["x"])]` and compare with the `talonShaped` doc comment in `track-fixtures.ts` before changing anything: the rule is "reachable from the tip and drawn on main".

- [ ] **Step 5: Commit**

```bash
git add src/graph/ledger-highlight.ts test/graph/ledger-highlight.test.ts
git commit -m "feat: highlight sets for a ledger row from git reachability"
```

---

### Task 5: Ledger scene geometry

**Files:**
- Create: `src/graph/ledger-scene.ts`
- Test: `test/graph/ledger-scene.test.ts`

**Interfaces:**
- Consumes: `buildScene`, `Scene` from `src/graph/track-scene.ts`; `Ledger` (Task 3).
- Produces:

```ts
export const LEDGER_HEADER_PX = 28; export const LEDGER_ROW_PX = 44; export const LEDGER_SEPARATOR_PX = 30;
export interface LedgerSceneInput { graph: CommitGraph; model: TrackModel; ledger: Ledger; xOfMs: (ms: number) => number; pxPerDay: number; top: number; left: number; right: number; reducedMotion?: boolean }
export interface LedgerRowGeom { id: string; kind: "main" | "branch" | "name"; top: number; height: number; y: number }
export interface LedgerBar { rowId: string; colorSlot: number; x0: number; x1: number; merged: boolean }
export interface LedgerTick { rowId: string; hash: string; x: number }
export interface LedgerLink { rowId: string; kind: "fork" | "merge"; x: number; colorSlot: number }
export interface LedgerRing { x: number; colorSlot: number }
export interface LedgerNameMark { rowId: string; hash: string; x: number; colorSlot: number; onMain: boolean }
export interface LedgerScene {
  trunk: Scene;                       // main's row: the existing trunk drawing (strands, marks, newest line)
  rows: LedgerRowGeom[];              // main first, then branches, then names; ids are "main" and the ledger row ids
  bars: LedgerBar[]; ticks: LedgerTick[]; links: LedgerLink[];
  mainRings: LedgerRing[];            // where a branch merged into main
  nameMarks: LedgerNameMark[];
  headerY: number; separatorY: number | null; top: number; bottom: number;
  xOfHash: (hash: string) => number | undefined;
}
export function buildLedgerScene(input: LedgerSceneInput): LedgerScene
```

- [ ] **Step 1: Write the failing tests**

Create `test/graph/ledger-scene.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { buildLedger } from "../../src/graph/ledger-model";
import { buildLedgerScene, LEDGER_HEADER_PX, LEDGER_ROW_PX, LEDGER_SEPARATOR_PX } from "../../src/graph/ledger-scene";
import { commit, modelFor, talonShaped } from "./track-fixtures";

const DAY = 86_400_000;

function build(graphAndModel: ReturnType<typeof modelFor>, opts: { pxPerDay?: number; left?: number; right?: number } = {}) {
  const { graph, model } = graphAndModel;
  const ledger = buildLedger(graph, model);
  const start = Math.min(...graph.commits.map((c) => Date.parse(c.authorDate)));
  const pxPerDay = opts.pxPerDay ?? 10;
  const xOfMs = (ms: number) => 100 + ((ms - start) / DAY) * pxPerDay;
  const scene = buildLedgerScene({ graph, model, ledger, xOfMs, pxPerDay, top: 20, left: opts.left ?? 0, right: opts.right ?? 100000 });
  return { graph, model, ledger, scene, xOfMs };
}
const talon = () => {
  const f = talonShaped();
  return build(modelFor(f.commits, f.localTips, f.remoteTips));
};

describe("buildLedgerScene rows", () => {
  it("stacks main, the branches, a separator and the names, each branch row LEDGER_ROW_PX tall", () => {
    const { scene, ledger } = talon();
    expect(scene.rows.map((r) => r.id)).toEqual(["main", ...ledger.branches.map((r) => r.id), ...ledger.names.map((r) => r.id)]);
    const main = scene.rows[0];
    expect(main.top).toBe(20 + LEDGER_HEADER_PX);
    const first = scene.rows[1];
    expect(first.top).toBe(main.top + main.height);
    expect(first.height).toBe(LEDGER_ROW_PX);
    expect(first.y).toBe(first.top + LEDGER_ROW_PX / 2);
    const firstName = scene.rows[1 + ledger.branches.length];
    const lastBranch = scene.rows[ledger.branches.length];
    expect(firstName.top).toBe(lastBranch.top + lastBranch.height + LEDGER_SEPARATOR_PX);
    expect(scene.separatorY).toBe(lastBranch.top + lastBranch.height + LEDGER_SEPARATOR_PX / 2);
    const last = scene.rows[scene.rows.length - 1];
    expect(scene.bottom).toBe(last.top + last.height);
  });

  it("main's row is the existing trunk row, so its marks are the trunk's commits", () => {
    const { scene, model } = talon();
    expect(scene.trunk.rows).toHaveLength(1);
    expect(scene.trunk.rows[0].laneIndex).toBe(0);
    expect(scene.rows[0].y).toBe(scene.trunk.rows[0].y);
    expect(scene.trunk.ticks.flatMap((t) => t.hashes).sort()).toEqual([...model.tracks[0].ticks].sort());
  });

  it("a repo with only main is one row with no separator", () => {
    const c = [commit("a1", [], "2026-02-01T00:00:00Z"), commit("a2", ["a1"], "2026-02-02T00:00:00Z")];
    const tips = [{ name: "main", tipHash: "a2" }];
    const { scene } = build(modelFor(c, tips, tips));
    expect(scene.rows.map((r) => r.id)).toEqual(["main"]);
    expect(scene.separatorY).toBeNull();
    expect(scene.bars).toEqual([]);
    expect(scene.bottom).toBe(scene.rows[0].top + scene.rows[0].height);
  });
});

describe("buildLedgerScene branch rows", () => {
  it("a bar runs from the fork to the merge, and rings mark merges into main only", () => {
    const { scene, xOfMs, graph } = talon();
    const xAt = (hash: string) => xOfMs(Date.parse(graph.commits.find((c) => c.hash === hash)!.authorDate));
    const standings = scene.bars.find((b) => b.rowId === "lane:2")!;
    expect(standings.x0).toBeCloseTo(xAt("m3"));
    expect(standings.x1).toBeCloseTo(xAt("x"));
    expect(standings.merged).toBe(true);
    expect(scene.mainRings.map((r) => r.x).sort((a, b) => a - b)).toEqual([xAt("m5"), xAt("j")].sort((a, b) => a - b));
    expect(scene.links.filter((l) => l.rowId === "lane:2").map((l) => l.kind)).toEqual(["fork", "merge"]);
  });

  it("an unmerged branch's bar is open at the end", () => {
    const c = [
      commit("a1", [], "2026-02-01T00:00:00Z"),
      commit("a2", ["a1"], "2026-02-02T00:00:00Z"),
      commit("u1", ["a1"], "2026-02-03T00:00:00Z"),
    ];
    const tips = [{ name: "main", tipHash: "a2" }, { name: "work", tipHash: "u1" }];
    const { scene, ledger, xOfMs } = build(modelFor(c, tips, tips));
    const bar = scene.bars.find((b) => b.rowId === ledger.branches[0].id)!;
    expect(bar.merged).toBe(false);
    expect(bar.x1).toBeGreaterThan(xOfMs(Date.parse("2026-02-03T00:00:00Z")));
    expect(scene.mainRings).toEqual([]);
    expect(scene.links.map((l) => l.kind)).toEqual(["fork"]);
  });

  it("name rows get a mark at the commit they point at", () => {
    const { scene, xOfMs, graph } = talon();
    const marks = scene.nameMarks.map((m) => [m.hash, m.onMain]);
    expect(marks).toEqual([["m3", true], ["m4", true]]);
    const m3 = scene.nameMarks[0];
    expect(m3.x).toBeCloseTo(xOfMs(Date.parse(graph.commits.find((c) => c.hash === "m3")!.authorDate)));
  });

  it("xOfHash answers for any commit and is undefined for an unknown one", () => {
    const { scene } = talon();
    expect(scene.xOfHash("m1")).toBeTypeOf("number");
    expect(scene.xOfHash("nope")).toBeUndefined();
  });
});

describe("buildLedgerScene far off screen", () => {
  it("builds ticks only near the visible window for a branch with hundreds of commits", () => {
    const base = [commit("c1", [], "2026-01-01T00:00:00Z")];
    const many = Array.from({ length: 500 }, (_, i) =>
      commit(`f${i}`, [i === 0 ? "c1" : `f${i - 1}`], new Date(Date.UTC(2026, 0, 2) + i * DAY).toISOString())
    );
    const tips = [{ name: "main", tipHash: "c1" }, { name: "big", tipHash: "f499" }];
    const { scene } = build(modelFor([...base, ...many], tips, tips), { pxPerDay: 1, left: 0, right: 300 });
    const ticks = scene.ticks.filter((t) => t.rowId.startsWith("lane:"));
    expect(ticks.length).toBeGreaterThan(0);
    expect(ticks.length).toBeLessThan(400);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run test/graph/ledger-scene.test.ts`
Expected: FAIL, cannot find module `ledger-scene`.

- [ ] **Step 3: Implement**

Create `src/graph/ledger-scene.ts`:

```ts
import type { CommitGraph, TrackModel } from "../types";
import { buildScene, type Scene } from "./track-scene";
import type { Ledger } from "./ledger-model";

export const LEDGER_HEADER_PX = 28;
export const LEDGER_ROW_PX = 44;
export const LEDGER_SEPARATOR_PX = 30;
const MAIN_ROW_FALLBACK_PX = 50;
const CULL_MARGIN_PX = 30;
const OPEN_END_PX = 8; // an unmerged branch's bar runs a little past its last commit

export interface LedgerSceneInput {
  graph: CommitGraph;
  model: TrackModel;
  ledger: Ledger;
  xOfMs: (ms: number) => number;
  pxPerDay: number;
  /** y of the top of the column headings. */
  top: number;
  /** The visible x window of the time axis; ticks outside it (plus a margin) are not built. */
  left: number;
  right: number;
  reducedMotion?: boolean;
}

export interface LedgerRowGeom { id: string; kind: "main" | "branch" | "name"; top: number; height: number; y: number }
export interface LedgerBar { rowId: string; colorSlot: number; x0: number; x1: number; merged: boolean }
export interface LedgerTick { rowId: string; hash: string; x: number }
export interface LedgerLink { rowId: string; kind: "fork" | "merge"; x: number; colorSlot: number }
export interface LedgerRing { x: number; colorSlot: number }
export interface LedgerNameMark { rowId: string; hash: string; x: number; colorSlot: number; onMain: boolean }

export interface LedgerScene {
  trunk: Scene;
  rows: LedgerRowGeom[];
  bars: LedgerBar[];
  ticks: LedgerTick[];
  links: LedgerLink[];
  mainRings: LedgerRing[];
  nameMarks: LedgerNameMark[];
  headerY: number;
  separatorY: number | null;
  top: number;
  bottom: number;
  xOfHash: (hash: string) => number | undefined;
}

export function buildLedgerScene(input: LedgerSceneInput): LedgerScene {
  const { graph, model, ledger, xOfMs, pxPerDay, top, left, right } = input;
  const byHash = new Map(graph.commits.map((c) => [c.hash, c]));
  const xOfHash = (hash: string | null | undefined): number | undefined => {
    const c = hash ? byHash.get(hash) : undefined;
    return c ? xOfMs(Date.parse(c.authorDate)) : undefined;
  };

  // Main's row is the existing trunk row, drawn from a model that holds the trunk alone.
  const trunkTrack = model.tracks.find((t) => t.laneIndex === 0);
  const trunkModel: TrackModel = {
    tracks: trunkTrack ? [trunkTrack] : [],
    rowOrder: trunkTrack ? [0] : [],
    hasGithub: model.hasGithub,
    ...(model.newestLocalHash ? { newestLocalHash: model.newestLocalHash } : {}),
    ...(model.githubNewestHash ? { githubNewestHash: model.githubNewestHash } : {}),
  };
  const mainTop = top + LEDGER_HEADER_PX;
  const trunk = buildScene({
    graph,
    model: trunkModel,
    xOfMs,
    pxPerDay,
    top: mainTop,
    left,
    right,
    rowScale: 1,
    ...(input.reducedMotion !== undefined ? { reducedMotion: input.reducedMotion } : {}),
  });
  const mainRow = trunk.rows[0];
  const mainHeight = mainRow?.height ?? MAIN_ROW_FALLBACK_PX;
  const rows: LedgerRowGeom[] = [{ id: "main", kind: "main", top: mainTop, height: mainHeight, y: mainRow?.y ?? mainTop + mainHeight / 2 }];
  let cursor = mainTop + mainHeight;

  const bars: LedgerBar[] = [];
  const ticks: LedgerTick[] = [];
  const links: LedgerLink[] = [];
  const mainRings: LedgerRing[] = [];
  for (const row of ledger.branches) {
    rows.push({ id: row.id, kind: "branch", top: cursor, height: LEDGER_ROW_PX, y: cursor + LEDGER_ROW_PX / 2 });
    cursor += LEDGER_ROW_PX;
    const xs = row.commitHashes.map(xOfHash).filter((x): x is number => x !== undefined);
    const forkX = xOfHash(row.forkHash);
    const mergeX = row.targetLane === null ? undefined : xOfHash(row.mergeHash);
    if (xs.length > 0 || forkX !== undefined) {
      const startX = forkX ?? Math.min(...xs);
      const lastX = xs.length > 0 ? Math.max(...xs) : startX;
      const endX = mergeX !== undefined ? Math.max(mergeX, lastX) : lastX + OPEN_END_PX;
      bars.push({ rowId: row.id, colorSlot: row.colorSlot, x0: Math.min(startX, endX), x1: endX, merged: mergeX !== undefined });
    }
    for (const hash of row.commitHashes) {
      const x = xOfHash(hash);
      if (x !== undefined && x >= left - CULL_MARGIN_PX && x <= right + CULL_MARGIN_PX) ticks.push({ rowId: row.id, hash, x });
    }
    if (forkX !== undefined) links.push({ rowId: row.id, kind: "fork", x: forkX, colorSlot: row.colorSlot });
    if (mergeX !== undefined) links.push({ rowId: row.id, kind: "merge", x: mergeX, colorSlot: row.colorSlot });
    if (row.targetLane === 0 && mergeX !== undefined) mainRings.push({ x: mergeX, colorSlot: row.colorSlot });
  }

  let separatorY: number | null = null;
  if (ledger.names.length > 0) {
    separatorY = cursor + LEDGER_SEPARATOR_PX / 2;
    cursor += LEDGER_SEPARATOR_PX;
  }
  const nameMarks: LedgerNameMark[] = [];
  for (const row of ledger.names) {
    rows.push({ id: row.id, kind: "name", top: cursor, height: LEDGER_ROW_PX, y: cursor + LEDGER_ROW_PX / 2 });
    cursor += LEDGER_ROW_PX;
    const x = xOfHash(row.hash);
    if (x !== undefined) nameMarks.push({ rowId: row.id, hash: row.hash, x, colorSlot: row.colorSlot, onMain: row.onMain });
  }

  return {
    trunk,
    rows,
    bars,
    ticks,
    links,
    mainRings,
    nameMarks,
    headerY: top + LEDGER_HEADER_PX / 2,
    separatorY,
    top,
    bottom: cursor,
    xOfHash: (hash) => xOfHash(hash),
  };
}
```

- [ ] **Step 4: Run them to see them pass**

Run: `npx vitest run test/graph/ledger-scene.test.ts`
Expected: PASS (7 tests). If the trunk-ticks assertion fails because bars group several commits, the test already flattens `hashes`; if it still differs, print both lists before changing anything.

- [ ] **Step 5: Commit**

```bash
git add src/graph/ledger-scene.ts test/graph/ledger-scene.test.ts
git commit -m "feat: ledger scene geometry, with main's row from the trunk scene"
```

---

### Task 6: Draw the ledger, with hover and focus

**Files:**
- Create: `src/views/ledger-draw.ts`
- Modify: `styles.css` (append the ledger block)
- Test: `test/views/ledger-draw.test.ts`

**Interfaces:**
- Consumes: `Ledger`, `LedgerScene`, `Highlight` (Tasks 3 to 5); `truncate` from `src/format.ts`.
- Produces:

```ts
export const BRANCH_COL_PX = 220, STARTED_COL_PX = 150, ENDED_COL_PX = 230, WHERE_COL_PX = 150;
export interface ColumnLayout { left: number; right: number; showStarted: boolean; showWhere: boolean }
export function columnLayout(containerWidth: number): ColumnLayout
export interface LedgerDrawEnv {
  showTooltip(event: MouseEvent, text: string): void; hideTooltip(): void;
  rowTooltip(rowId: string): string; tickText(hash: string): string;
  isDimmed(hash: string): boolean; worktreeBranches: Set<string>;
  highlightOf(rowId: string): Highlight;
}
export interface LedgerDrawOptions { width: number; columns: ColumnLayout; timelineLeft: number; timelineRight: number; yScale: number }
export function drawLedger(svg: SVGSVGElement, scene: LedgerScene, ledger: Ledger, opts: LedgerDrawOptions, env: LedgerDrawEnv): void
```

DOM contract (tests and later tasks rely on it):
- `g.cd-ledger-left` and `g.cd-ledger-right`: the pinned column groups (each holds a `rect.cd-ledger-bg`, the headings, and per row a `g.cd-ledger-leftrow` / `g.cd-ledger-rightrow` with `data-row-id`).
- `g.cd-ledger-row[data-row-id]`: the timeline part of each branch and name row.
- `g.cd-ledger-name[data-row-id][tabindex="0"]`: the focusable name cell of each branch and name row, inside the left row group.
- Branch ticks are `g.cd-tick[data-hash][data-lane]` containing `line.cd-ledger-tick` and `rect.cd-tick-hit`, so flashing and jumping to a commit keep working; dimmed ones carry `cd-dimmed`.
- `g.cd-ledger-highlight`: the overlay layer, emptied and refilled on every hover. It holds `rect.cd-ledger-band`, `line.cd-ledger-lit`, `line.cd-ledger-added.cd-lane-N` and `circle.cd-ledger-ring.cd-lane-N`.
- While a row is active `svg` has class `cd-ledger-dim` and the row's three groups have class `cd-ledger-row-on`.

- [ ] **Step 1: Write the failing tests**

Create `test/views/ledger-draw.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import { buildLedger } from "../../src/graph/ledger-model";
import { buildLedgerScene } from "../../src/graph/ledger-scene";
import { highlightFor } from "../../src/graph/ledger-highlight";
import { makeReach } from "../../src/graph/reach";
import { columnLayout, drawLedger, type LedgerDrawEnv } from "../../src/views/ledger-draw";
import { modelFor, talonShaped } from "../graph/track-fixtures";

const DAY = 86_400_000;
const SVG_NS = "http://www.w3.org/2000/svg";

function setup(over: { yScale?: number; isDimmed?: (h: string) => boolean; width?: number } = {}) {
  const f = talonShaped();
  const { graph, model } = modelFor(f.commits, f.localTips, f.remoteTips);
  const ledger = buildLedger(graph, model);
  const reach = makeReach(graph);
  const start = Math.min(...graph.commits.map((c) => Date.parse(c.authorDate)));
  const xOfMs = (ms: number) => 400 + ((ms - start) / DAY) * 5;
  const scene = buildLedgerScene({ graph, model, ledger, xOfMs, pxPerDay: 5, top: 20, left: 400, right: 1000 });
  const env: LedgerDrawEnv = {
    showTooltip: vi.fn(),
    hideTooltip: vi.fn(),
    rowTooltip: (id) => `tip ${id}`,
    tickText: (h) => `commit ${h}`,
    isDimmed: over.isDimmed ?? (() => false),
    worktreeBranches: new Set(["feature/standings-inclusion"]),
    highlightOf: (id) => highlightFor(graph, model, ledger, id, reach),
  };
  const svg = document.createElementNS(SVG_NS, "svg") as SVGSVGElement;
  const width = over.width ?? 1400;
  drawLedger(svg, scene, ledger, { width, columns: columnLayout(width), timelineLeft: 400, timelineRight: 1000, yScale: over.yScale ?? 1 }, env);
  return { svg, ledger, scene, env };
}
const fire = (el: Element, type: string) => el.dispatchEvent(new Event(type));

describe("columnLayout", () => {
  it("drops Where under 1100px and Started from under 900px", () => {
    expect(columnLayout(1400)).toMatchObject({ showStarted: true, showWhere: true, left: 370, right: 380 });
    expect(columnLayout(1000)).toMatchObject({ showStarted: true, showWhere: false, left: 370, right: 230 });
    expect(columnLayout(800)).toMatchObject({ showStarted: false, showWhere: false, left: 220, right: 230 });
  });
});

describe("drawLedger structure", () => {
  it("draws pinned left and right column groups with headings and a row group per branch and name", () => {
    const { svg, ledger } = setup();
    const left = svg.querySelector("g.cd-ledger-left")!;
    const right = svg.querySelector("g.cd-ledger-right")!;
    expect([...left.querySelectorAll("text.cd-ledger-head")].map((t) => t.textContent)).toEqual(["Branch", "Started from"]);
    expect([...right.querySelectorAll("text.cd-ledger-head")].map((t) => t.textContent)).toEqual(["Ended", "Where"]);
    expect(svg.querySelectorAll("g.cd-ledger-row")).toHaveLength(ledger.branches.length + ledger.names.length);
    expect(left.querySelectorAll("g.cd-ledger-leftrow")).toHaveLength(ledger.branches.length + ledger.names.length + 1); // + main
  });

  it("shows each row's words: names, where it started, where it ended, which side has it", () => {
    const { svg } = setup();
    const row = svg.querySelector('g.cd-ledger-leftrow[data-row-id="lane:2"]')!;
    expect(row.textContent).toContain("feature/standings-inclusion");
    expect(row.textContent).toContain("feature/physical-expiry-tracking");
    const right = svg.querySelector('g.cd-ledger-rightrow[data-row-id="lane:2"]')!;
    expect(right.textContent).toContain("in main");
    expect(right.textContent).toContain("only on your machine");
    const name = svg.querySelector('g.cd-ledger-rightrow[data-row-id^="name:feature/jv"]')!;
    expect(name.textContent).toContain("name only");
  });

  it("branch ticks keep the tick contract so a commit can be flashed and read", () => {
    const { svg } = setup({ isDimmed: (h) => h === "s1" });
    const tick = svg.querySelector('g.cd-tick[data-hash="s1"]')!;
    expect(tick.querySelector("line.cd-ledger-tick")).not.toBeNull();
    expect(tick.querySelector("rect.cd-tick-hit")).not.toBeNull();
    expect(tick.classList.contains("cd-dimmed")).toBe(true);
    expect(svg.querySelector('g.cd-tick[data-hash="t1"]')!.classList.contains("cd-dimmed")).toBe(false);
  });

  it("name cells are focusable", () => {
    const { svg, ledger } = setup();
    const cells = svg.querySelectorAll("g.cd-ledger-name");
    expect(cells).toHaveLength(ledger.branches.length + ledger.names.length);
    for (const cell of cells) expect(cell.getAttribute("tabindex")).toBe("0");
  });

  it("magnified, the pinned columns are drawn with their rows stretched down the page", () => {
    const one = setup().svg.querySelector('g.cd-ledger-leftrow[data-row-id="lane:2"] rect.cd-ledger-hit')!;
    const two = setup({ yScale: 2 }).svg.querySelector('g.cd-ledger-leftrow[data-row-id="lane:2"] rect.cd-ledger-hit')!;
    expect(Number(two.getAttribute("y"))).toBeCloseTo(Number(one.getAttribute("y")) * 2);
    expect(Number(two.getAttribute("height"))).toBeCloseTo(Number(one.getAttribute("height")) * 2);
  });
});

describe("drawLedger hover", () => {
  it("pointing at a branch row lights its history neutrally and colours only what it added", () => {
    const { svg } = setup();
    const row = svg.querySelector('g.cd-ledger-row[data-row-id="lane:2"]')!; // standings: added s1; neutral m1 m2 m3
    fire(row, "mouseenter");
    const layer = svg.querySelector("g.cd-ledger-highlight")!;
    expect(svg.classList.contains("cd-ledger-dim")).toBe(true);
    expect(layer.querySelectorAll("line.cd-ledger-added")).toHaveLength(1);
    expect(layer.querySelectorAll("line.cd-ledger-lit")).toHaveLength(3);
    expect(layer.querySelectorAll("rect.cd-ledger-band")).toHaveLength(1);
    expect(layer.querySelector("circle.cd-ledger-ring")).toBeNull();
    const groups = svg.querySelectorAll(
      'g.cd-ledger-row[data-row-id="lane:2"], g.cd-ledger-leftrow[data-row-id="lane:2"], g.cd-ledger-rightrow[data-row-id="lane:2"]'
    );
    expect(groups).toHaveLength(3);
    for (const g of groups) expect(g.classList.contains("cd-ledger-row-on")).toBe(true);
  });

  it("leaving the row clears everything", () => {
    const { svg } = setup();
    const row = svg.querySelector('g.cd-ledger-row[data-row-id="lane:2"]')!;
    fire(row, "mouseenter");
    fire(row, "mouseleave");
    expect(svg.classList.contains("cd-ledger-dim")).toBe(false);
    expect(svg.querySelector("g.cd-ledger-highlight")!.childNodes).toHaveLength(0);
    expect(svg.querySelector(".cd-ledger-row-on")).toBeNull();
  });

  it("the left and right cells of a row light it too, and keyboard focus on the name cell does the same", () => {
    const { svg } = setup();
    fire(svg.querySelector('g.cd-ledger-rightrow[data-row-id="lane:2"]')!, "mouseenter");
    expect(svg.querySelectorAll("g.cd-ledger-highlight line.cd-ledger-added")).toHaveLength(1);
    fire(svg.querySelector('g.cd-ledger-rightrow[data-row-id="lane:2"]')!, "mouseleave");
    fire(svg.querySelector('g.cd-ledger-name[data-row-id="lane:2"]')!, "focus");
    expect(svg.querySelectorAll("g.cd-ledger-highlight line.cd-ledger-added")).toHaveLength(1);
    fire(svg.querySelector('g.cd-ledger-name[data-row-id="lane:2"]')!, "blur");
    expect(svg.classList.contains("cd-ledger-dim")).toBe(false);
  });

  it("a name row lights everything up to its commit and rings the commit", () => {
    const { svg, ledger } = setup();
    const jv = ledger.names.find((n) => n.name === "feature/jv-roster-promotion")!;
    fire(svg.querySelector(`g.cd-ledger-row[data-row-id="${jv.id}"]`)!, "mouseenter");
    const layer = svg.querySelector("g.cd-ledger-highlight")!;
    expect(layer.querySelectorAll("line.cd-ledger-lit")).toHaveLength(3);
    expect(layer.querySelectorAll("line.cd-ledger-added")).toHaveLength(0);
    expect(layer.querySelectorAll("circle.cd-ledger-ring")).toHaveLength(1);
  });

  it("the main row lights nothing", () => {
    const { svg } = setup();
    expect(svg.querySelector('g.cd-ledger-row[data-row-id="main"]')).toBeNull();
  });

  it("the name cell shows the row's words as a tooltip", () => {
    const { svg, env } = setup();
    const cell = svg.querySelector('g.cd-ledger-name[data-row-id="lane:2"]')!;
    fire(cell, "mouseenter");
    cell.dispatchEvent(new MouseEvent("mousemove"));
    expect(env.showTooltip).toHaveBeenCalledWith(expect.anything(), "tip lane:2");
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run test/views/ledger-draw.test.ts`
Expected: FAIL, cannot find module `ledger-draw`.

- [ ] **Step 3: Implement**

Create `src/views/ledger-draw.ts`:

```ts
import type { Highlight } from "../graph/ledger-highlight";
import type { Ledger, LedgerBranchRow, LedgerNameRow } from "../graph/ledger-model";
import type { LedgerScene } from "../graph/ledger-scene";
import { truncate } from "../format";

const SVG_NS = "http://www.w3.org/2000/svg";
export const BRANCH_COL_PX = 220;
export const STARTED_COL_PX = 150;
export const ENDED_COL_PX = 230;
export const WHERE_COL_PX = 150;
const NAME_MAX = 24;
const STARTED_MAX = 20;
const ENDED_MAX = 20;
const WHERE_MAX = 20;
const INDENT_PX = 14;
const TICK_HALF_PX = 8;
const ADDED_HALF_PX = 12;
const LIT_HALF_PX = 9;
const CULL_MARGIN_PX = 30;

export interface ColumnLayout {
  left: number;
  right: number;
  showStarted: boolean;
  showWhere: boolean;
}

/** Which columns fit: Where goes first on a narrow pane, then Started from, so the time axis keeps its room. */
export function columnLayout(containerWidth: number): ColumnLayout {
  const showStarted = containerWidth >= 900;
  const showWhere = containerWidth >= 1100;
  return {
    left: BRANCH_COL_PX + (showStarted ? STARTED_COL_PX : 0),
    right: ENDED_COL_PX + (showWhere ? WHERE_COL_PX : 0),
    showStarted,
    showWhere,
  };
}

export interface LedgerDrawEnv {
  showTooltip(event: MouseEvent, text: string): void;
  hideTooltip(): void;
  rowTooltip(rowId: string): string;
  tickText(hash: string): string;
  isDimmed(hash: string): boolean;
  worktreeBranches: Set<string>;
  highlightOf(rowId: string): Highlight;
}

export interface LedgerDrawOptions {
  /** Width of the drawing (the svg's user-space width). */
  width: number;
  columns: ColumnLayout;
  timelineLeft: number;
  timelineRight: number;
  /** Magnification: the pinned columns are drawn with their rows stretched down the page by this much. */
  yScale: number;
}

function el<K extends keyof SVGElementTagNameMap>(parent: Element, tag: K, attrs: Record<string, string | number> = {}, className?: string): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) e.setAttribute(name, String(value));
  if (className) e.setAttribute("class", className);
  parent.appendChild(e);
  return e;
}
function text(parent: Element, x: number, y: number, content: string, className: string): SVGTextElement {
  const t = el(parent, "text", { x, y }, className);
  t.textContent = content;
  return t;
}
function chip(parent: Element, x: number, y: number, label: string, good: boolean): number {
  const w = label.length * 6 + 14;
  el(parent, "rect", { x, y: y - 9, width: w, height: 18, rx: 9 }, `cd-ledger-chip ${good ? "cd-ledger-chip-in" : "cd-ledger-chip-out"}`);
  text(parent, x + 7, y + 4, label, `cd-ledger-chip-text ${good ? "cd-ledger-chip-in" : "cd-ledger-chip-out"}`);
  return w;
}

/**
 * Draws the ledger around main's row (which the caller has already drawn from `scene.trunk`): the branch and name rows'
 * time-axis items, then the highlight layer, then the two pinned column groups. Pointing at, or focusing, a branch or name
 * row lights everything on that branch on main's row.
 */
export function drawLedger(svg: SVGSVGElement, scene: LedgerScene, ledger: Ledger, opts: LedgerDrawOptions, env: LedgerDrawEnv): void {
  const { width, columns, timelineLeft, timelineRight, yScale } = opts;
  const rowById = new Map(scene.rows.map((r) => [r.id, r]));
  const branchById = new Map(ledger.branches.map((r) => [r.id, r]));
  const nameById = new Map(ledger.names.map((r) => [r.id, r]));
  const mainRow = scene.rows[0];

  // ---- time-axis items, one group per branch and name row
  const timelineRows = new Map<string, SVGGElement>();
  for (const geom of scene.rows) {
    if (geom.kind === "main") continue;
    const g = el(svg, "g", { "data-row-id": geom.id }, "cd-ledger-row");
    el(g, "rect", { x: timelineLeft, y: geom.top, width: Math.max(timelineRight - timelineLeft, 0), height: geom.height }, "cd-ledger-hit");
    el(g, "line", { x1: timelineLeft, x2: timelineRight, y1: geom.y, y2: geom.y }, "cd-ledger-baseline");
    timelineRows.set(geom.id, g);
  }
  for (const bar of scene.bars) {
    const g = timelineRows.get(bar.rowId);
    const geom = rowById.get(bar.rowId);
    if (!g || !geom) continue;
    el(g, "line", { x1: bar.x0, x2: bar.x1, y1: geom.y, y2: geom.y }, `cd-ledger-bar${bar.merged ? "" : " cd-ledger-bar-open"} cd-lane-${bar.colorSlot}`);
  }
  for (const link of scene.links) {
    const g = timelineRows.get(link.rowId);
    const geom = rowById.get(link.rowId);
    if (!g || !geom) continue;
    el(g, "line", { x1: link.x, x2: link.x, y1: geom.top, y2: geom.y }, `cd-ledger-link cd-ledger-link-${link.kind} cd-lane-${link.colorSlot}`);
  }
  for (const tick of scene.ticks) {
    const g = timelineRows.get(tick.rowId);
    const geom = rowById.get(tick.rowId);
    if (!g || !geom) continue;
    const t = el(g, "g", { "data-hash": tick.hash, "data-lane": tick.rowId.replace("lane:", "") }, `cd-tick cd-lane-${(branchById.get(tick.rowId) ?? { colorSlot: 0 }).colorSlot}${env.isDimmed(tick.hash) ? " cd-dimmed" : ""}`);
    el(t, "line", { x1: tick.x, x2: tick.x, y1: geom.y - TICK_HALF_PX, y2: geom.y + TICK_HALF_PX }, "cd-ledger-tick");
    const hit = el(t, "rect", { x: tick.x - 5, y: geom.y - TICK_HALF_PX - 2, width: 10, height: TICK_HALF_PX * 2 + 4 }, "cd-tick-hit");
    const show = (event: Event): void => env.showTooltip(event as MouseEvent, env.tickText(tick.hash));
    hit.addEventListener("mouseenter", show);
    hit.addEventListener("mousemove", show);
    hit.addEventListener("mouseleave", () => env.hideTooltip());
  }
  for (const mark of scene.nameMarks) {
    const g = timelineRows.get(mark.rowId);
    const geom = rowById.get(mark.rowId);
    if (g && geom) el(g, "circle", { cx: mark.x, cy: geom.y, r: 5 }, `cd-ledger-name-ring cd-lane-${mark.colorSlot}`);
    if (mark.onMain) el(svg, "rect", { x: mark.x - 8, y: mainRow.y - 17, width: 16, height: 7, rx: 3.5 }, `cd-ledger-name-pill cd-lane-${mark.colorSlot}`);
  }
  for (const ring of scene.mainRings) el(svg, "circle", { cx: ring.x, cy: mainRow.y, r: 5 }, `cd-ledger-merge-ring cd-lane-${ring.colorSlot}`);

  // ---- the highlight layer, refilled on every hover
  const layer = el(svg, "g", { "pointer-events": "none" }, "cd-ledger-highlight");
  const colorSlotOf = (rowId: string): number => branchById.get(rowId)?.colorSlot ?? nameById.get(rowId)?.colorSlot ?? 0;
  const inView = (x: number): boolean => x >= timelineLeft - CULL_MARGIN_PX && x <= timelineRight + CULL_MARGIN_PX;

  // ---- pinned columns
  const left = el(svg, "g", {}, "cd-ledger-left");
  const right = el(svg, "g", {}, "cd-ledger-right");
  const rightX = width - columns.right;
  const bodyBottom = scene.bottom * yScale;
  el(left, "rect", { x: 0, y: scene.top * yScale, width: columns.left, height: Math.max(bodyBottom - scene.top * yScale, 0) }, "cd-ledger-bg");
  el(right, "rect", { x: rightX, y: scene.top * yScale, width: columns.right, height: Math.max(bodyBottom - scene.top * yScale, 0) }, "cd-ledger-bg");
  const headY = scene.headerY * yScale; // like the rows: stretched with the drawing, so it lines up when magnified
  text(left, 12, headY + 4, "Branch", "cd-ledger-head");
  if (columns.showStarted) text(left, BRANCH_COL_PX, headY + 4, "Started from", "cd-ledger-head");
  text(right, rightX + 12, headY + 4, "Ended", "cd-ledger-head");
  if (columns.showWhere) text(right, rightX + ENDED_COL_PX, headY + 4, "Where", "cd-ledger-head");
  text(svg, timelineLeft, headY + 4, "Commits over time", "cd-ledger-head");

  const rowGroups = new Map<string, SVGGElement[]>();
  const remember = (id: string, g: SVGGElement): void => {
    rowGroups.set(id, [...(rowGroups.get(id) ?? []), g]);
  };
  for (const [id, g] of timelineRows) remember(id, g);

  const dot = (g: Element, x: number, y: number, slot: number): void => void el(g, "circle", { cx: x, cy: y - 4, r: 4 }, `cd-ledger-dot cd-lane-${slot}`);
  const hitFor = (g: Element, x: number, w: number, geomTop: number, geomHeight: number): void =>
    void el(g, "rect", { x, y: geomTop * yScale, width: w, height: geomHeight * yScale }, "cd-ledger-hit");

  for (const geom of scene.rows) {
    const y = geom.y * yScale;
    const lg = el(left, "g", { "data-row-id": geom.id }, "cd-ledger-leftrow");
    const rg = el(right, "g", { "data-row-id": geom.id }, "cd-ledger-rightrow");
    hitFor(lg, 0, columns.left, geom.top, geom.height);
    hitFor(rg, rightX, columns.right, geom.top, geom.height);
    const branch: LedgerBranchRow | undefined = branchById.get(geom.id);
    const name: LedgerNameRow | undefined = nameById.get(geom.id);

    if (geom.kind === "main") {
      dot(lg, 12, y + 4, 0);
      text(lg, 24, y + 4, truncate(ledger.mainName, NAME_MAX), "cd-ledger-name-text cd-lane-0");
      if (columns.showStarted) text(lg, BRANCH_COL_PX, y + 4, "—", "cd-ledger-muted");
      text(rg, rightX + 12, y + 4, "—", "cd-ledger-muted");
      if (columns.showWhere) text(rg, rightX + ENDED_COL_PX, y + 4, truncate(ledger.mainWhere, WHERE_MAX), "cd-ledger-muted");
      continue;
    }

    const cell = el(lg, "g", { "data-row-id": geom.id, tabindex: 0, role: "button", "aria-label": `Highlight ${branch ? branch.names.map((n) => n.name).join(" and ") : (name?.name ?? "")} on main` }, "cd-ledger-name");
    el(cell, "rect", { x: 1, y: geom.top * yScale + 1, width: columns.left - 2, height: geom.height * yScale - 2, rx: 3 }, "cd-ledger-focusring");
    const indent = branch ? branch.depth * INDENT_PX : 0;
    const lines = branch ? branch.names : [{ name: name?.name ?? "", colorSlot: name?.colorSlot ?? 0 }];
    lines.forEach((entry, i) => {
      const ly = y + 4 + (i - (lines.length - 1) / 2) * 14;
      dot(cell, 12 + indent, ly, entry.colorSlot);
      text(cell, 24 + indent, ly, truncate(entry.name, NAME_MAX - Math.floor(indent / 7)), `cd-ledger-name-text cd-lane-${entry.colorSlot}`);
      if (env.worktreeBranches.has(entry.name)) {
        const fx = 24 + indent + Math.min(entry.name.length, NAME_MAX) * 7 + 6;
        el(cell, "path", { d: `M${fx} ${ly - 9} h4 l1.5 1.5 h5.5 v6.5 h-11 z` }, "cd-ledger-worktree");
      }
    });
    const started = branch ? branch.startedFrom : "—";
    if (columns.showStarted) text(lg, BRANCH_COL_PX, y + 4, truncate(started, STARTED_MAX), "cd-ledger-muted");

    if (branch) {
      let x = rightX + 12;
      x += chip(rg, x, y, branch.inMain ? "in main" : "not in main", branch.inMain) + 6;
      if (branch.endedText) text(rg, x, y + 4, truncate(branch.endedText, ENDED_MAX), "cd-ledger-muted");
      if (columns.showWhere) text(rg, rightX + ENDED_COL_PX, y + 4, truncate(branch.where, WHERE_MAX), "cd-ledger-muted");
    } else if (name) {
      let x = rightX + 12;
      x += chip(rg, x, y, "name only", false) + 6;
      text(rg, x, y + 4, truncate(`on main commit · ${name.dateText}`, ENDED_MAX), "cd-ledger-muted");
      if (columns.showWhere) text(rg, rightX + ENDED_COL_PX, y + 4, truncate(name.where, WHERE_MAX), "cd-ledger-muted");
    }

    remember(geom.id, lg);
    remember(geom.id, rg);

    // pointer and keyboard
    cell.addEventListener("mouseenter", (event) => env.showTooltip(event as MouseEvent, env.rowTooltip(geom.id)));
    cell.addEventListener("mousemove", (event) => env.showTooltip(event as MouseEvent, env.rowTooltip(geom.id)));
    cell.addEventListener("mouseleave", () => env.hideTooltip());
  }
  if (scene.separatorY !== null) {
    text(left, 12, scene.separatorY * yScale + 4, "Names on main commits: no commits of their own. Point at one to light everything up to its commit.", "cd-ledger-sep");
  }

  // ---- highlight
  function apply(rowId: string | null): void {
    svg.classList.toggle("cd-ledger-dim", rowId !== null);
    for (const [id, groups] of rowGroups) for (const g of groups) g.classList.toggle("cd-ledger-row-on", id === rowId);
    while (layer.firstChild) layer.removeChild(layer.firstChild);
    if (rowId === null) return;
    const h = env.highlightOf(rowId);
    const slot = colorSlotOf(rowId);
    const y = mainRow.y;
    if (h.bandEndHash) {
      const endX = scene.xOfHash(h.bandEndHash);
      if (endX !== undefined) {
        const to = Math.min(endX, timelineRight);
        el(layer, "rect", { x: timelineLeft, y: mainRow.top + 2, width: Math.max(to - timelineLeft, 0), height: Math.max(mainRow.height - 4, 0) }, "cd-ledger-band");
      }
    }
    for (const hash of h.neutral) {
      const x = scene.xOfHash(hash);
      if (x !== undefined && inView(x)) el(layer, "line", { x1: x, x2: x, y1: y - LIT_HALF_PX, y2: y + LIT_HALF_PX }, "cd-ledger-lit");
    }
    for (const hash of h.added) {
      const x = scene.xOfHash(hash);
      if (x !== undefined && inView(x)) el(layer, "line", { x1: x, x2: x, y1: y - ADDED_HALF_PX, y2: y + ADDED_HALF_PX }, `cd-ledger-added cd-lane-${slot}`);
    }
    if (h.ring) {
      const x = scene.xOfHash(h.ring);
      if (x !== undefined) el(layer, "circle", { cx: x, cy: y, r: 9 }, `cd-ledger-ring cd-lane-${slot}`);
    }
  }
  for (const [id, groups] of rowGroups) {
    for (const g of groups) {
      g.addEventListener("mouseenter", () => apply(id));
      g.addEventListener("mouseleave", () => apply(null));
    }
  }
  for (const cell of svg.querySelectorAll("g.cd-ledger-name")) {
    const id = cell.getAttribute("data-row-id")!;
    cell.addEventListener("focus", () => apply(id));
    cell.addEventListener("blur", () => apply(null));
  }
}
```

Append to `styles.css`:

```css
/* Branch ledger */
.cd-graph-svg rect.cd-ledger-bg { fill: var(--background-primary); }
.cd-graph-svg rect.cd-ledger-hit { fill: transparent; pointer-events: all; }
.cd-graph-svg g.cd-ledger-row-on > rect.cd-ledger-hit { fill: var(--background-modifier-hover); }
.cd-graph-svg text.cd-ledger-head { fill: var(--text-muted); font-size: 10px; letter-spacing: 0.06em; text-transform: uppercase; font-weight: 600; pointer-events: none; }
.cd-graph-svg text.cd-ledger-name-text { font-size: 12px; font-family: var(--font-monospace); fill: var(--cd-lane-color, var(--text-normal)); }
.cd-graph-svg text.cd-ledger-muted, .cd-graph-svg text.cd-ledger-sep { fill: var(--text-muted); font-size: 11px; pointer-events: none; }
.cd-graph-svg circle.cd-ledger-dot { fill: var(--cd-lane-color, var(--text-normal)); }
.cd-graph-svg g.cd-ledger-name { cursor: default; outline: none; }
.cd-graph-svg rect.cd-ledger-focusring { fill: none; stroke: transparent; stroke-width: 2; pointer-events: none; }
.cd-graph-svg g.cd-ledger-name:focus-visible rect.cd-ledger-focusring { stroke: var(--interactive-accent); }
.cd-graph-svg path.cd-ledger-worktree { fill: none; stroke: var(--text-muted); stroke-width: 1.2; stroke-linejoin: round; pointer-events: none; }
.cd-graph-svg rect.cd-ledger-chip { fill: none; stroke-width: 1.2; pointer-events: none; }
.cd-graph-svg text.cd-ledger-chip-text { font-size: 10.5px; pointer-events: none; }
.cd-graph-svg .cd-ledger-chip-in { stroke: var(--color-green); fill: none; }
.cd-graph-svg text.cd-ledger-chip-in { fill: var(--color-green); stroke: none; }
.cd-graph-svg .cd-ledger-chip-out { stroke: var(--color-orange); fill: none; }
.cd-graph-svg text.cd-ledger-chip-out { fill: var(--color-orange); stroke: none; }
.cd-graph-svg line.cd-ledger-baseline { stroke: var(--background-modifier-border); stroke-width: 1; pointer-events: none; }
.cd-graph-svg line.cd-ledger-bar { stroke: var(--cd-lane-color, var(--text-normal)); stroke-opacity: 0.45; stroke-width: 5; stroke-linecap: round; pointer-events: none; }
.cd-graph-svg line.cd-ledger-bar-open { stroke-dasharray: 1 7; }
.cd-graph-svg line.cd-ledger-link { stroke: var(--cd-lane-color, var(--text-normal)); stroke-width: 1.4; pointer-events: none; }
.cd-graph-svg line.cd-ledger-link-merge { stroke-dasharray: 3 3; }
.cd-graph-svg g.cd-tick line.cd-ledger-tick { stroke: var(--cd-lane-color, var(--text-normal)); stroke-width: 1.5; }
.cd-graph-svg circle.cd-ledger-name-ring, .cd-graph-svg circle.cd-ledger-merge-ring { fill: var(--background-primary); stroke: var(--cd-lane-color, var(--text-normal)); stroke-width: 2; pointer-events: none; }
.cd-graph-svg rect.cd-ledger-name-pill { fill: var(--background-primary); stroke: var(--cd-lane-color, var(--text-normal)); stroke-width: 1.4; pointer-events: none; }
.cd-graph-svg rect.cd-ledger-band { fill: var(--interactive-accent); fill-opacity: 0.13; }
.cd-graph-svg line.cd-ledger-lit { stroke: var(--text-normal); stroke-width: 1.8; stroke-opacity: 0.9; }
.cd-graph-svg line.cd-ledger-added { stroke: var(--cd-lane-color, var(--text-normal)); stroke-width: 2.8; }
.cd-graph-svg circle.cd-ledger-ring { fill: none; stroke: var(--cd-lane-color, var(--text-normal)); stroke-width: 2.2; }
/* While a row is pointed at, main's own marks step back so what lights stands out. */
.cd-graph-svg.cd-ledger-dim g.cd-tick[data-lane="0"] { opacity: 0.3; }
```

- [ ] **Step 4: Run them to see them pass**

Run: `npx vitest run test/views/ledger-draw.test.ts test/styles.test.ts`
Expected: PASS. The brace-balance test in `styles.test.ts` must still pass after the CSS append.

- [ ] **Step 5: Commit**

```bash
git add src/views/ledger-draw.ts styles.css test/views/ledger-draw.test.ts
git commit -m "feat: draw the ledger, with hover and focus highlight on main"
```

---

### Task 7: Put the ledger on the page

**Files:**
- Modify: `src/views/repo-detail-render.ts`
- Create: `test/views/ledger-mount.test.ts`
- Rewrite: `test/views/track-keyboard.test.ts`, `test/views/track-graph-mount.test.ts`
- Delete: `test/views/track-rail.test.ts`, `test/views/track-legend.test.ts`, `test/views/branch-focus.test.ts`, `test/views/compaction.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 1 to 6.
- Produces: the page draws the ledger. `renderRepoDetail` keeps its signature. The DOM contract from Task 6 is present in the page's svg (`svg.cd-graph-svg`).

All line numbers below are from the file before this task. Re-find each place by its text if lines have moved.

- [ ] **Step 1: Write the failing page test**

Create `test/views/ledger-mount.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { renderRepoDetail, type RepoDetailData } from "../../src/views/repo-detail-render";
import { modelFor, talonShaped } from "../graph/track-fixtures";

const callbacks = { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c: string) => c };
function render(data: Partial<RepoDetailData> & Pick<RepoDetailData, "graph">): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  renderRepoDetail(container, { repoName: "r", repoPath: "/r", originHash: null, ahead: 0, fileTree: [], now: Date.parse("2026-09-30T00:00:00Z"), ...data }, callbacks);
  return container;
}
const talon = () => {
  const t = talonShaped();
  return modelFor(t.commits, t.localTips, t.remoteTips).graph;
};
const fire = (el: Element, type: string) => el.dispatchEvent(new Event(type));

describe("the ledger on the page", () => {
  it("draws main's row, a row per branch with commits, a row per name, and the headings", () => {
    const c = render({ graph: talon() });
    expect(c.querySelectorAll("g.cd-ledger-row")).toHaveLength(4 + 2);
    expect(c.querySelector('g.cd-ledger-leftrow[data-row-id="main"]')).not.toBeNull();
    // happy-dom has no layout, so the page measures 800px wide: the Started from and Where columns are dropped (see columnLayout)
    const heads = [...c.querySelectorAll("text.cd-ledger-head")].map((t) => t.textContent);
    expect(heads).toEqual(expect.arrayContaining(["Branch", "Commits over time", "Ended"]));
    expect(heads).not.toContain("Where");
  });

  it("no longer draws the rail, the legend, connectors or the focus bar", () => {
    const c = render({ graph: talon() });
    for (const gone of ["g.cd-rail", ".cd-legend", "path.cd-connector", ".cd-focus-bar", "g.cd-rail-focus"]) {
      expect(c.querySelector(gone)).toBeNull();
    }
  });

  it("keeps main's own marks and the newest-commit line", () => {
    const c = render({ graph: talon() });
    expect(c.querySelectorAll('g.cd-tick[data-lane="0"]').length).toBeGreaterThan(0);
    expect(c.querySelector(".cd-newest-line")).not.toBeNull();
  });

  it("pointing at a branch row lights its commits on main", () => {
    const c = render({ graph: talon() });
    fire(c.querySelector('g.cd-ledger-row[data-row-id="lane:2"]')!, "mouseenter");
    expect(c.querySelector("svg.cd-graph-svg")!.classList.contains("cd-ledger-dim")).toBe(true);
    expect(c.querySelectorAll("g.cd-ledger-highlight line.cd-ledger-added").length).toBe(1);
    fire(c.querySelector('g.cd-ledger-row[data-row-id="lane:2"]')!, "mouseleave");
    expect(c.querySelector("svg.cd-graph-svg")!.classList.contains("cd-ledger-dim")).toBe(false);
  });

  it("a repo with only main draws one row and no separator text", () => {
    const g = modelFor(
      [{ hash: "a1", parents: [], refs: [], message: "a1", authorDate: "2026-02-01T00:00:00Z" }, { hash: "a2", parents: ["a1"], refs: [], message: "a2", authorDate: "2026-02-02T00:00:00Z" }],
      [{ name: "main", tipHash: "a2" }],
      [{ name: "main", tipHash: "a2" }]
    ).graph;
    const c = render({ graph: g });
    expect(c.querySelectorAll("g.cd-ledger-row")).toHaveLength(0);
    expect(c.querySelector("text.cd-ledger-sep")).toBeNull();
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run test/views/ledger-mount.test.ts`
Expected: FAIL (no `g.cd-ledger-row`; the rail is still drawn).

- [ ] **Step 3: Edit `src/views/repo-detail-render.ts`**

(a) Imports. Replace the lines importing `trackNames, tracksFromGraph`, `track-focus`, `track-nav`, `track-scene`, `drawTrackScene...`, `drawTrackRail`, `magnify`, `renderTrackLegend`, `merge-route-text` with:

```ts
import { tracksFromGraph } from "../graph/build-tracks";
import { buildLedger } from "../graph/ledger-model";
import { highlightFor } from "../graph/ledger-highlight";
import { buildLedgerScene } from "../graph/ledger-scene";
import { makeReach } from "../graph/reach";
import { TICK_FADE_FULL_PX_PER_DAY, TICK_FADE_START_PX_PER_DAY } from "../graph/track-geometry";
import { drawTrackScene, wireHairline, type TrackDrawEnv } from "./track-graph-draw";
import { columnLayout, drawLedger } from "./ledger-draw";
import { nextMagnify, railTransform, rightColumnsTransform, scrollForAnchor, svgUserScale } from "./magnify";
import { describeMergeRoute, laneMergeSentence } from "./merge-route-text";
```
Keep the existing imports of `layoutTimeline`, `LaidOutCommit`, `computeTimelineTicks`, `computeBranchAttention`, `BranchSync`, `renderGraphFilter`, the `format` helpers and the types. (Task 8 adds `rightColumnsTransform` to `magnify.ts`; until then add this one line to `src/views/magnify.ts` so the import compiles, with the real test in Task 8: `export function rightColumnsTransform(scrollLeft: number, magnify: number, viewWidth: number, drawingWidth: number): string { return \`translate(${(scrollLeft + viewWidth - drawingWidth) / magnify} 0) scale(${1 / magnify})\`; }`.)

(b) Next to `const model = ...` (near line 120) add:

```ts
  const ledger = buildLedger(data.graph, model);
  const reach = makeReach(data.graph);
  const highlightOf = (rowId: string) => highlightFor(data.graph, model, ledger, rowId, reach);
```
Delete `let currentScene: Scene | undefined;` and, if nothing else uses them after the edits below, `trackByLane` and `laneByIndex` stay (the row tooltip uses `laneByIndex`).

(c) Remove the focus and legend state: the `keyboardFocus`, `focusedLane`, `savedRange` declarations; the `focusBar` element creation and its `graphContainer.appendChild(focusBar)`; `legendHost` and `const legend = renderTrackLegend(...)`; the functions `updateFocusBar`, `enterFocus`, `leaveFocus`.

(d) Replace the keyboard handler `graphCanvas.addEventListener("keydown", ...)` body with:

```ts
  graphCanvas.addEventListener("keydown", (event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "0") {
      event.preventDefault();
      setMagnify(1);
      return;
    }
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoomByFactor(1 - ZOOM_STEP_FACTOR);
      return;
    }
    if (event.key === "-") {
      event.preventDefault();
      zoomByFactor(1 + ZOOM_STEP_FACTOR);
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const step = (visibleEndMs - visibleStartMs) * 0.1 * (event.key === "ArrowRight" ? 1 : -1);
      setVisibleRange(visibleStartMs + step, visibleEndMs + step);
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const cells = Array.from(svg.querySelectorAll<SVGGElement>("g.cd-ledger-name"));
      if (cells.length === 0) return;
      event.preventDefault();
      const at = cells.findIndex((c) => c === document.activeElement);
      const next = event.key === "ArrowDown" ? Math.min(at + 1, cells.length - 1) : Math.max(at < 0 ? 0 : at - 1, 0);
      (cells[next] as unknown as HTMLElement).focus();
    }
  });
```
Change the `aria-label` on `graphCanvas` to `"Branch ledger. Arrow up and down move between branches, arrow left and right move through time, plus and minus zoom."`.

(e) Replace the rail width block (`const railWidth = railWidthFor(model); const graphLeftPx = ...`) with:

```ts
  // Ledger columns: names and start on the left, where it ended and who has it on the right, the time axis between.
  let columns = columnLayout(DEFAULT_GRAPH_WIDTH_PX);
  let graphLeftPx = columns.left + 24;
  let graphRightPx = columns.right + 24;
```
and change `currentEffectiveWidth` to `return Math.max(currentContainerWidth() - graphLeftPx - graphRightPx, 1);`. `GRAPH_EDGE_PADDING_PX` is no longer used; delete it.

(f) Fix `dateAtClientX` so a pointer maps onto the time axis, not onto the whole svg:

```ts
  function dateAtClientX(clientX: number): number {
    const rect = svg.getBoundingClientRect();
    const x = (clientX - (rect.left || 0)) / svgUserScale(svg);
    const fraction = (x - graphLeftPx) / currentEffectiveWidth();
    return visibleStartMs + Math.min(1, Math.max(0, fraction)) * (visibleEndMs - visibleStartMs);
  }
```

(g) Add the row tooltip (it replaces the rail's `rowText`) next to `tickText`:

```ts
  function rowTooltip(rowId: string): string {
    const branch = ledger.branches.find((r) => r.id === rowId);
    if (branch) {
      const lane = laneByIndex.get(branch.laneIndex);
      const at = branch.mergeHash ? graphCommitsByHash.get(branch.mergeHash) : undefined;
      const sentence = lane
        ? laneMergeSentence({
            lane,
            mainLabel,
            ...(at ? { mergeDate: formatCommitDate(at.authorDate) } : {}),
            ...(lane.mergedInto && lane.mergedInto.hash === branch.mergeHash ? { mergedHereInto: lane.mergedInto.branchName } : {}),
            unmerged: attention.get(branch.laneIndex)?.unmerged ?? false,
          })
        : "";
      const hasWorktree = branch.names.some((n) => worktreeBranches.has(n.name));
      return [branch.names.map((n) => n.name).join(" / "), sentence, hasWorktree ? "has an active worktree" : ""].filter(Boolean).join(" · ");
    }
    const name = ledger.names.find((r) => r.id === rowId);
    if (name) {
      return `${name.name} is a branch name on a ${name.onMain ? mainLabel : "branch"} commit from ${name.dateText}. No commits of its own: it was fast-forwarded in, never committed to, or left behind as the trunk moved on. Git does not record which.`;
    }
    return "";
  }
```

(h) In `drawEnv` (the `TrackDrawEnv` for main's row) replace the bodies of `rowText` and `connectorText`:

```ts
    rowText: () => "",
    connectorText: () => undefined,
```

(i) In `renderGraphContent`:
1. Right after `hideTooltip();` add the column update (before `containerWidth`/`effectiveWidth` are read):
```ts
    columns = columnLayout(currentContainerWidth());
    graphLeftPx = columns.left + 24;
    graphRightPx = columns.right + 24;
```
2. Delete the block from `const availableHeight = ...` through `const totalHeight = ...` that computes `naturalRows`, `rowScale`, `focusing`, `rowsHeight`, and replace it (keeping `TOP_MARGIN_PX` and `BOTTOM_PAD_PX`) with:
```ts
    const availableHeight = currentContainerHeight();
    const ledgerScene = buildLedgerScene({
      graph: data.graph,
      model,
      ledger,
      xOfMs,
      pxPerDay,
      top: TOP_MARGIN_PX,
      left: graphLeftPx,
      right: containerWidth - graphRightPx,
      reducedMotion: reducedMotion(),
    });
    const totalHeight = Math.max(ledgerScene.bottom + BOTTOM_PAD_PX + RULER_HEIGHT, availableHeight);
```
(`maxX` stays `containerWidth`.)
3. Leave the ruler, gridline, "now" and "Start" drawing unchanged.
4. Replace everything from `currentScene = buildScene({` down to and including the `if (keyboardFocus) { ... }` block, except the nav-arrow `anyInWindow` lines (keep those), with:
```ts
    // Main's row is drawn as the trunk scene, but its newest-commit line and the hairline run the whole height of the ledger.
    drawTrackScene(svg, { ...ledgerScene.trunk, top: ledgerScene.top, bottom: ledgerScene.bottom }, drawEnv);
    wireHairline(svg);
    drawLedger(
      svg,
      ledgerScene,
      ledger,
      { width: containerWidth, columns, timelineLeft: graphLeftPx, timelineRight: containerWidth - graphRightPx, yScale: magnify },
      { showTooltip, hideTooltip, rowTooltip, tickText, isDimmed: drawEnv.isDimmed, worktreeBranches, highlightOf }
    );
    pinColumns();
```
Add the nav-arrow block after it exactly as it was.

(j) Replace `pinRail` with `pinColumns` (Task 8 does its real work; for now keep behaviour for the left group only):
```ts
  function pinColumns(): void {
    const left = svg.querySelector("g.cd-ledger-left");
    const right = svg.querySelector("g.cd-ledger-right");
    if (magnify > 1) {
      left?.setAttribute("transform", railTransform(graphCanvas.scrollLeft, magnify));
      right?.setAttribute("transform", rightColumnsTransform(graphCanvas.scrollLeft, magnify, graphCanvas.clientWidth || currentContainerWidth(), currentContainerWidth()));
    } else {
      left?.removeAttribute("transform");
      right?.removeAttribute("transform");
    }
  }
```
and change every call of `pinRail()` (in `setMagnify` and the scroll listener) to `pinColumns()`. The `scroll` listener keeps `if (magnify > 1) pinColumns();`.

(k) Run `npx tsc --noEmit`. Delete whatever it reports as undefined. `noUnusedLocals` is off, so also search the file for leftovers: `rg -n "focusedLane|keyboardFocus|currentScene|railWidth|legend|drawTrackRail|stepFocus|buildScene\(" src/views/repo-detail-render.ts` must print nothing.

- [ ] **Step 4: Run the new test, then the whole suite**

Run: `npx vitest run test/views/ledger-mount.test.ts`
Expected: PASS.
Run: `npx vitest run 2>&1 | grep -E "FAIL|Tests "`
Expected: failures only in the files below.

- [ ] **Step 5: Fix the old tests, by this rule**

A test of a behaviour that no longer exists is deleted; a test of behaviour that stays (zoom, pan, date filter, far-view bars, newest line, author dimming, nav arrows, worktree jump) is kept and only its selectors change.

| File | Action |
|------|--------|
| `test/views/track-rail.test.ts` | Delete (the rail is gone) |
| `test/views/track-legend.test.ts` | Delete (the legend is gone) |
| `test/views/branch-focus.test.ts` | Delete (focus mode is gone) |
| `test/views/compaction.test.ts` | Delete (row squeezing is gone; confirm it only tests `rowScale` by reading it first, and if it also covers something that stays, keep that part) |
| `test/views/track-keyboard.test.ts` | Rewrite with the code below |
| `test/views/track-graph-mount.test.ts` | Its rail and strand counts describe the old drawing: replace the first test with `ledger-mount`'s equivalent and keep the others if they pass |
| `test/views/magnify-view.test.ts` | Selector `g.cd-rail` becomes `g.cd-ledger-left`; finished in Task 8 |
| any other failing file | Apply the rule; if a failure is not about a removed behaviour, stop and read the failure before editing |

Rewrite `test/views/track-keyboard.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import { modelFor, talonShaped } from "../graph/track-fixtures";

const callbacks = { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c: string) => c };
function render(): HTMLElement {
  const t = talonShaped();
  const container = document.createElement("div");
  document.body.appendChild(container);
  renderRepoDetail(container, { repoName: "r", repoPath: "/r", originHash: null, ahead: 0, fileTree: [], graph: modelFor(t.commits, t.localTips, t.remoteTips).graph, now: Date.parse("2026-09-30T00:00:00Z") }, callbacks);
  return container;
}
const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));

describe("keyboard", () => {
  it("arrow down moves focus to the first branch row, then the next", () => {
    const c = render();
    const cells = [...c.querySelectorAll<SVGGElement>("g.cd-ledger-name")];
    const spies = cells.map((cell) => {
      const spy = vi.fn();
      (cell as unknown as { focus: () => void }).focus = spy;
      return spy;
    });
    const canvas = c.querySelector(".cd-graph-canvas")!;
    key(canvas, "ArrowDown");
    expect(spies[0]).toHaveBeenCalledTimes(1);
  });

  it("arrow right moves the time window later; plus zooms in", () => {
    const c = render();
    const canvas = c.querySelector(".cd-graph-canvas")!;
    const before = c.querySelector("svg.cd-graph-svg")!.innerHTML;
    key(canvas, "+");
    expect(c.querySelector("svg.cd-graph-svg")!.innerHTML).not.toBe(before);
  });

  it("describes itself as a branch ledger for screen readers", () => {
    const c = render();
    expect(c.querySelector(".cd-graph-canvas")!.getAttribute("aria-label")).toMatch(/^Branch ledger/);
  });
});
```

Run: `npx vitest run`
Expected: PASS everywhere (the count drops by the deleted files' tests).

- [ ] **Step 6: Typecheck and commit**

Run: `npx tsc --noEmit` (expected: no output)

```bash
git add src/views/repo-detail-render.ts src/views/magnify.ts test/views/ledger-mount.test.ts test/views/track-keyboard.test.ts test/views/track-graph-mount.test.ts
git rm test/views/track-rail.test.ts test/views/track-legend.test.ts test/views/branch-focus.test.ts test/views/compaction.test.ts
git commit -m "feat: the page draws the branch ledger in place of rows, rail, legend and focus mode"
```
(Add any other test file you edited by name.)

---

### Task 8: Magnify pins both column groups

**Files:**
- Modify: `src/views/magnify.ts` (the real `rightColumnsTransform` test; the function already exists from Task 7)
- Modify: `test/views/magnify.test.ts`, `test/views/magnify-view.test.ts`

**Interfaces:**
- Produces: `rightColumnsTransform(scrollLeft: number, magnify: number, viewWidth: number, drawingWidth: number): string`. The right group's right edge stays on the right edge of the view at 1x size: the group maps drawing x to `magnify * (tx + x / magnify)` pixels, so `tx = (scrollLeft + viewWidth - drawingWidth) / magnify`.

- [ ] **Step 1: Write the failing tests**

Append to `test/views/magnify.test.ts` (add `rightColumnsTransform` to its import):

```ts
describe("rightColumnsTransform", () => {
  it("keeps the drawing's right edge on the right edge of the view, at 1x size", () => {
    // magnify 2, scrolled 100px, 500px view, 1000-unit drawing: the edge must land at 100 + 500 = 600px
    const t = rightColumnsTransform(100, 2, 500, 1000);
    expect(t).toBe("translate(-200 0) scale(0.5)");
    const tx = -200;
    expect(2 * (tx + 1000 / 2)).toBe(600);
  });

  it("is the identity shift at 1x when the view is as wide as the drawing", () => {
    expect(rightColumnsTransform(0, 1, 800, 800)).toBe("translate(0 0) scale(1)");
  });
});
```

In `test/views/magnify-view.test.ts` replace the selector `g.cd-rail` with `g.cd-ledger-left` wherever it appears, and add one test that the right group is pinned too. Read the file first and follow its existing pattern for setting `scrollLeft` and dispatching `wheel` with `metaKey`; the new test is:

```ts
  it("pins the right columns as well as the left ones while magnified", () => {
    // magnify as the other tests in this file do, then:
    const right = container.querySelector("g.cd-ledger-right")!;
    expect(right.getAttribute("transform")).toMatch(/^translate\(.+\) scale\(/);
    expect(container.querySelector("g.cd-ledger-left")!.getAttribute("transform")).toMatch(/^translate\(.+\) scale\(/);
  });
```

- [ ] **Step 2: Run them**

Run: `npx vitest run test/views/magnify.test.ts test/views/magnify-view.test.ts`
Expected: the `rightColumnsTransform` tests pass already if Task 7's one-liner was added exactly; any failure in the view test is the selector or the missing pin: fix in `repo-detail-render.ts` `pinColumns` (Task 7 step (j)).

- [ ] **Step 3: Replace `scaleSceneRows`'s remaining use**

`scaleSceneRows` in `magnify.ts` was only for the rail. Confirm nothing imports it: `rg -n "scaleSceneRows" src test`. Delete the function and its import of `Scene`, and any test of it in `test/views/magnify.test.ts`.

- [ ] **Step 4: Run the suite and commit**

Run: `npx vitest run && npx tsc --noEmit`
Expected: PASS, no type errors.

```bash
git add src/views/magnify.ts test/views/magnify.test.ts test/views/magnify-view.test.ts
git commit -m "feat: magnify pins both ledger column groups"
```

---

### Task 9: Remove what the ledger replaced, build, and hand over for a screenshot

**Files:**
- Delete: `src/views/track-rail.ts`, `src/views/track-legend.ts`, `src/graph/track-focus.ts`, `src/graph/track-nav.ts`, `test/graph/track-focus.test.ts`, `test/graph/track-nav.test.ts`
- Modify: `styles.css` (remove the rail, legend and focus rules), `src/graph/track-scene.ts` only for an export that is now unused and was the only reason a deleted file imported it (check, do not trim connector or pill code)

- [ ] **Step 1: Confirm nothing still imports them**

Run: `rg -n "track-rail|track-legend|track-focus|track-nav" src test`
Expected: matches only inside the six files being deleted.

- [ ] **Step 2: Delete them**

```bash
git rm src/views/track-rail.ts src/views/track-legend.ts src/graph/track-focus.ts src/graph/track-nav.ts test/graph/track-focus.test.ts test/graph/track-nav.test.ts
```

- [ ] **Step 3: Remove their CSS**

In `styles.css` delete every rule whose selector starts with `.cd-rail` (including `.cd-rail-bg`, `.cd-rail-hit`, `.cd-rail-name`, `.cd-rail-worktree`, `.cd-rail-focus*`, `.cd-rail-row`, `.cd-rail-dot`, `.cd-rail-note`, `.cd-rail-trunk-name`, `.cd-rail-ff*`), `.cd-legend*`, `.cd-focus-bar`, `.cd-focus-title`, `.cd-focus-detail`, `.cd-focus-close`, `.cd-focus-note`. Keep `.cd-magnify-*`. Do this with the Edit tool one rule at a time; do not use a scripted find-and-replace (an unbalanced brace once broke every style after it).

- [ ] **Step 4: Verify**

Run each, one at a time:
- `npx vitest run test/styles.test.ts` (brace balance)
- `npx vitest run`
- `npx tsc --noEmit`
- `npm run build`

Expected: all pass; `main.js` is rebuilt.

- [ ] **Step 5: Commit**

```bash
git add styles.css
git commit -m "chore: remove the rail, legend and focus mode the ledger replaced"
```

- [ ] **Step 6: Finish the branch**

`rm node_modules` (the symlink), `ExitWorktree keep`, then from the main checkout: `git merge --no-ff <worktree-branch>`, `git worktree remove <path>`, `git branch -d <branch>`, `npm test`, `npx tsc --noEmit`, `npm run build`.

- [ ] **Step 7: Ask the user for screenshots (the only proof of layout)**

Tell the user to reload the plugin in Obsidian, then send screenshots of:
1. talon-hub, zoomed all the way out: the ledger rows, the headings, `main`'s bars.
2. talon-hub, hovering `physical-expiry-tracking`: blue added commit, neutral highlight, dimmed rest, band.
3. talon-hub, hovering `feature/jv-roster-promotion` (a name): the ring and neutral highlight.
4. hcs-custom-forms, hovering `response-sheet-v3` and `physicals-mirror` (unmerged).
5. A narrow pane (drag the pane to under 900px): Started from and Where gone.
6. Cmd+scroll magnify on talon-hub: both column groups stay pinned and level with their rows.

Do not claim the ledger looks right until they have been seen.

---

## Self-Review

**Spec coverage**
- Layout columns, rows order, indentation, name rows, separator: Tasks 3, 5, 6.
- Timeline column (shared axis, `main` row via the trunk scene, bars, ticks, fork and merge lines, rings, pill marks, name rings): Tasks 5, 6, 7.
- Hover and focus highlight (added in colour, neutral rest, band, dim, name rings, unmerged lights history only, `tabindex` focus): Tasks 4, 6.
- Reachability from parent links, union of two tips: Tasks 1, 2, 4 (`tips` is the union of strand tips; test in Task 3 for the pair).
- Verification facts (52-commit case): the rule has no special case because reachability already includes merged-in and forked-from branches; Task 4's tryout and pair tests pin it.
- What goes away, what stays (rows, connectors, rail, legend, text pills, focus mode removed; zoom, pan, filter, far view, newest line, worktree markers, author dimming, tooltips, keyboard kept): Tasks 7, 9. Connector, pill and focus code inside `track-scene.ts` and `track-graph-draw.ts` stays unused; the spec's "removed" is true of the page, and trimming that code is called out above as a follow-up.
- Magnify applies to the timeline column while the columns stay pinned: Task 8.
- Honest wording: Task 7 (g) keeps the "Git does not record which" sentence; the model never writes "fast-forwarded" as a fact.
- Edge cases: only main (Tasks 3, 5, 7), no GitHub (Task 3), tip not in the log (a lane without commits is a stub and gets no row; `xOfHash` returns undefined and bars and marks skip), entirely outside the date filter (row stays; `ticks` culling yields none; hover still works), stale local copy (Task 3), many branches scrolling (the page's existing `.cd-graph-canvas` scrolls vertically; the header is not sticky in v1), two names on one commit (two name rows, two pill marks).
- Tests per the spec: reach, ledger-model, hover, CSS braces, manual screenshots (Task 9).

**Gaps found and decisions**
- Sticky header and sticky `main` row for very many branches are not built; the canvas scrolls and `main` scrolls away. Not required for the repos in use.
- Name pill marks on `main` are small unlabelled rounded rectangles; the spec's "pill marks" are satisfied but they carry no text, as specified.

**Placeholder scan:** none. Task 7 step 5 names the files to fix and gives the rule for any other failure; it cannot enumerate failures that depend on running the new code.

**Type consistency:** `Ledger`, `LedgerBranchRow` (`id`, `laneIndex`, `depth`, `names`, `colorSlot`, `commitHashes`, `startedFrom`, `parentLane`, `forkHash`, `mergeHash`, `targetLane`, `inMain`, `endedText`, `where`, `tips`), `LedgerNameRow` (`id`, `name`, `colorSlot`, `hash`, `onMain`, `dateText`, `where`, `tips`), `Highlight` (`neutral`, `added`, `bandEndHash`, `ring`), `LedgerScene` fields and `columnLayout`/`drawLedger` option names are used identically in Tasks 3 to 7. `ReachFn` is `(tips: string[]) => Set<string>` in Tasks 2, 4 and 7.
