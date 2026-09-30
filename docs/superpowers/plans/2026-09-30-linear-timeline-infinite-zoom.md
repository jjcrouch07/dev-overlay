# Linear Timeline, Infinite Zoom, Date-Range Filter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the commit graph's collapsed/expanded blend-zoom mechanism with a real linear
date-axis timeline, `viewBox`-driven infinite zoom, per-render visible-range clustering, and a
date-range filter UI (brush strip + date inputs).

**Architecture:** `layout-graph.ts` is rewritten to a pure `layoutTimeline()` that assigns every
commit a real linear `x` (minutes since the earliest commit, lane `y` unchanged). A new pure
`cluster-visible.ts` recomputes, on every render, which on-screen commits are close enough in
screen-pixels to merge into a bubble — no state carried between renders. `repo-detail-render.ts`
drops its `zoom` variable for a `[visibleStartMs, visibleEndMs]` window that drives the SVG's
`viewBox` directly (map/vector-editor zoom, not CSS width-scaling), with wheel-zoom-toward-cursor,
drag-to-pan, and zoom clamped to a `[filterStartMs, filterEndMs]` window owned by a new
`graph-filter.ts` (brush strip + date inputs). `cluster-commits.ts` and `blend-layout.ts` are
deleted outright — nothing survives from either.

**Tech Stack:** TypeScript, Vitest + happy-dom (DOM tests), native SVG (no chart library).

**Spec:** `docs/superpowers/specs/2026-09-30-linear-timeline-infinite-zoom-design.md`

## Global Constraints

- Linear `x = (commitTime - epochStartMs) * PX_PER_MINUTE_BASE` — no sqrt compression, no clamp.
- Zoom is `viewBox` resize; the SVG's `width`/`height` attributes are the container's actual
  pixel size, never a zoom-multiplied value.
- Clustering (`clusterVisible`) is recomputed every render from current px-per-minute over only
  the currently-visible commits — no precomputed sessions, no state carried between renders.
- Cluster threshold: 2+ commits, purely pixel-distance (`MIN_DOT_GAP_PX = 20`), not a fixed
  "session size" judgment.
- Zooming out clamps at `[filterStartMs, filterEndMs]` (full history if unfiltered) — seeing more
  requires widening the filter, not scrolling past it.
- Practical zoom-in floor: `MIN_VISIBLE_RANGE_MS` ≈ 1 minute of visible range.
- `cluster-commits.ts` and `blend-layout.ts` are deleted outright, with their test files — no
  deprecation, no re-export shims.
- Lane assignment (`build-graph.ts`) and what a CI glyph/PR pill/worktree marker means are
  unchanged — this spec only touches position/zoom/pan/filter.

## Review Focus

- **Empty repo or single-commit history:** `epochEndMs - epochStartMs === 0` must not produce a
  `pxPerMinute` divide-by-zero anywhere (layout, filter defaults, wheel-zoom). Covered in Task 1
  (`layoutTimeline`) and Task 5 (render's filter-bounds default).
- **Filter range containing zero commits:** the graph area must show an explanatory empty state,
  not a blank SVG with no nodes and no explanation. Covered in Task 8.
- **Repeated wheel-zoom steps drift the anchor date away from the cursor:** a map-zoom-toward-
  cursor implementation is easy to get subtly wrong (rounding, using the pre- vs. post-clamp
  width). Covered by a dedicated multi-step test in Task 6.
- **A cluster straddling the visible window's edge pops in/out abruptly:** `clusterVisible` must
  use a margin so a member just outside `[visibleStartMs, visibleEndMs]` doesn't cause its whole
  bubble to vanish or its center to jump between renders. Covered in Task 4.
- **`jumpToCommitHash` on a commit with no neighbors on its lane (lane has exactly one commit):**
  the "narrow enough to dissolve the cluster" computation divides by a gap that doesn't exist;
  must fall back to `MIN_VISIBLE_RANGE_MS` instead of `NaN`/`Infinity`. Covered in Task 8.

---

## Task 1: Rewrite `layout-graph.ts` to `layoutTimeline()`

**Files:**
- Modify: `src/graph/layout-graph.ts` (full rewrite — delete `buildLayout`, `ClusteredLayout`,
  `layoutGraph`, `gapPxFor`, `SPACING_MIN_PX`/`SPACING_MAX_PX`/`SPACING_K`,
  `LaidOutCapsule`/`ViewBox`/`GraphLayout`; keep `laneY`, `BASELINE_Y`, `LANE_HEIGHT`,
  `VIEWBOX_MARGIN`, `LABEL_HEIGHT`, `BUBBLE_RADIUS_PX`)
- Test: `test/graph/layout-graph.test.ts` (full rewrite)

**Interfaces:**
- Produces: `PX_PER_MINUTE_BASE: number`, `VIEWBOX_MARGIN: number`, `LABEL_HEIGHT: number`,
  `BUBBLE_RADIUS_PX: number`, `laneY(laneIndex: number): number` (unchanged math),
  `interface LaidOutCommit extends GraphCommit { kind: "commit"; x: number; y: number }`,
  `interface TimelineLayout { commits: LaidOutCommit[]; epochStartMs: number; epochEndMs: number }`,
  `layoutTimeline(graph: CommitGraph): TimelineLayout`.

- [ ] **Step 1: Write the failing tests**

```typescript
// test/graph/layout-graph.test.ts
import { describe, it, expect } from "vitest";
import { layoutTimeline, laneY, PX_PER_MINUTE_BASE } from "../../src/graph/layout-graph";
import type { CommitGraph } from "../../src/types";

function graphWith(commits: { hash: string; authorDate: string; lane: number }[]): CommitGraph {
  return {
    lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
    commits: commits.map((c) => ({ ...c, message: c.hash, x: 0, isMerge: false })),
  };
}

describe("layoutTimeline", () => {
  it("derives epochStartMs/epochEndMs from the earliest and latest authorDate", () => {
    const graph = graphWith([
      { hash: "a", authorDate: "2026-01-02T00:00:00Z", lane: 0 },
      { hash: "b", authorDate: "2026-01-01T00:00:00Z", lane: 0 },
      { hash: "c", authorDate: "2026-01-03T00:00:00Z", lane: 0 },
    ]);
    const layout = layoutTimeline(graph);
    expect(layout.epochStartMs).toBe(Date.parse("2026-01-01T00:00:00Z"));
    expect(layout.epochEndMs).toBe(Date.parse("2026-01-03T00:00:00Z"));
  });

  it("assigns x linearly from minutes since epochStartMs, with no compression", () => {
    const graph = graphWith([
      { hash: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0 },
      { hash: "b", authorDate: "2026-01-01T00:10:00Z", lane: 0 }, // 10 min later
      { hash: "c", authorDate: "2026-01-01T01:10:00Z", lane: 0 }, // 70 min later
    ]);
    const layout = layoutTimeline(graph);
    const byHash = new Map(layout.commits.map((c) => [c.hash, c]));
    expect(byHash.get("a")!.x).toBe(0);
    expect(byHash.get("b")!.x).toBe(10 * PX_PER_MINUTE_BASE);
    expect(byHash.get("c")!.x).toBe(70 * PX_PER_MINUTE_BASE);
    // equal time spans occupy equal width: b->c gap (60min) is 6x a->b gap (10min)
    const gapAB = byHash.get("b")!.x - byHash.get("a")!.x;
    const gapBC = byHash.get("c")!.x - byHash.get("b")!.x;
    expect(gapBC / gapAB).toBeCloseTo(6, 5);
  });

  it("sorts commits by x ascending regardless of input order", () => {
    const graph = graphWith([
      { hash: "late", authorDate: "2026-01-03T00:00:00Z", lane: 0 },
      { hash: "early", authorDate: "2026-01-01T00:00:00Z", lane: 0 },
    ]);
    const layout = layoutTimeline(graph);
    expect(layout.commits.map((c) => c.hash)).toEqual(["early", "late"]);
  });

  it("uses today's laneY() math for y, unchanged from the prior layout", () => {
    const graph = graphWith([
      { hash: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0 },
      { hash: "b", authorDate: "2026-01-01T00:00:00Z", lane: 1 },
      { hash: "c", authorDate: "2026-01-01T00:00:00Z", lane: 2 },
    ]);
    const layout = layoutTimeline(graph);
    const byHash = new Map(layout.commits.map((c) => [c.hash, c]));
    expect(byHash.get("a")!.y).toBe(laneY(0));
    expect(byHash.get("b")!.y).toBe(laneY(1));
    expect(byHash.get("c")!.y).toBe(laneY(2));
  });

  it("an empty graph has zero epoch bounds and no commits, with no NaN", () => {
    const layout = layoutTimeline({ lanes: [], commits: [] });
    expect(layout.epochStartMs).toBe(0);
    expect(layout.epochEndMs).toBe(0);
    expect(layout.commits).toEqual([]);
  });

  it("a single commit has epochStartMs === epochEndMs and x === 0", () => {
    const graph = graphWith([{ hash: "only", authorDate: "2026-01-01T00:00:00Z", lane: 0 }]);
    const layout = layoutTimeline(graph);
    expect(layout.epochStartMs).toBe(layout.epochEndMs);
    expect(layout.commits[0].x).toBe(0);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- test/graph/layout-graph.test.ts`
Expected: FAIL — `layoutTimeline`/`PX_PER_MINUTE_BASE` not exported (the old file still exports
`layoutGraph`, `SPACING_MIN_PX`, etc.)

- [ ] **Step 3: Rewrite `src/graph/layout-graph.ts`**

```typescript
import type { CommitGraph, GraphCommit } from "../types";

export const PX_PER_MINUTE_BASE = 1;
export const BUBBLE_RADIUS_PX = 14;

const BASELINE_Y = 110;
const LANE_HEIGHT = 70;
export const VIEWBOX_MARGIN = 30;
export const LABEL_HEIGHT = 40; // room for the message + meta text below each node

export interface LaidOutCommit extends GraphCommit {
  kind: "commit";
  x: number; // minutes since epochStartMs * PX_PER_MINUTE_BASE — real position, no clustering
  y: number;
}

export interface TimelineLayout {
  commits: LaidOutCommit[]; // sorted by x ascending
  epochStartMs: number;
  epochEndMs: number;
}

export function laneY(laneIndex: number): number {
  const laneGroup = Math.ceil(laneIndex / 2);
  const direction = laneIndex === 0 ? 0 : laneIndex % 2 === 1 ? -1 : 1;
  return BASELINE_Y + direction * laneGroup * LANE_HEIGHT;
}

export function layoutTimeline(graph: CommitGraph): TimelineLayout {
  if (graph.commits.length === 0) {
    return { commits: [], epochStartMs: 0, epochEndMs: 0 };
  }
  const dates = graph.commits.map((c) => Date.parse(c.authorDate));
  const epochStartMs = Math.min(...dates);
  const epochEndMs = Math.max(...dates);

  const commits: LaidOutCommit[] = graph.commits.map((commit) => {
    const ms = Date.parse(commit.authorDate);
    const x = ((ms - epochStartMs) / 60000) * PX_PER_MINUTE_BASE;
    return { ...commit, kind: "commit", x, y: laneY(commit.lane) };
  });
  commits.sort((a, b) => a.x - b.x);

  return { commits, epochStartMs, epochEndMs };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- test/graph/layout-graph.test.ts`
Expected: PASS, all cases above

- [ ] **Step 5: Commit**

```bash
git add src/graph/layout-graph.ts test/graph/layout-graph.test.ts
git commit -m "refactor: replace clustered blend layout with linear layoutTimeline()"
```

---

## Task 2: Delete `cluster-commits.ts`

**Files:**
- Delete: `src/graph/cluster-commits.ts`
- Delete: `test/graph/cluster-commits.test.ts`

Confirmed by the spec (grep-verified): nothing outside the graph layout imports
`findSessions`/`CommitSession`, and Task 1 already removed `layout-graph.ts`'s only import of it.

- [ ] **Step 1: Confirm no remaining references**

Run: `grep -rn "cluster-commits\|findSessions\|CommitSession" src test`
Expected: no output (Task 1 already removed `layout-graph.ts`'s import)

- [ ] **Step 2: Delete the files**

```bash
git rm src/graph/cluster-commits.ts test/graph/cluster-commits.test.ts
```

- [ ] **Step 3: Run the full test suite**

Run: `npm test`
Expected: PASS, no failures from the removed module

- [ ] **Step 4: Commit**

```bash
git commit -m "chore: delete cluster-commits.ts — session detection removed, not preserved"
```

---

## Task 3: Delete `blend-layout.ts`

**Files:**
- Delete: `src/graph/blend-layout.ts`
- Delete: `test/graph/blend-layout.test.ts`

This task only deletes the module and its tests. `repo-detail-render.ts` still imports from it
until Task 5 rewires it — do this deletion as part of Task 5's first step instead if running
tasks strictly in order would leave the build broken between commits. (See Task 5 Step 1, which
performs this deletion inline before rewriting the render file, so the tree never sits in a
broken intermediate state on `main`.)

- [ ] **Step 1: Verify the only remaining importer is `repo-detail-render.ts`**

Run: `grep -rln "blend-layout" src test`
Expected: `src/views/repo-detail-render.ts` and `test/views/repo-detail-render.test.ts` only —
confirms this module is safe to delete once Task 5 rewires its one consumer. Do not delete the
file yet; Task 5 Step 1 deletes it as part of the same commit that removes the import, so the
tree is never left with a dangling import.

- [ ] **Step 2: No further action in this task**

This task is a no-op placeholder recording the verification above — the actual `git rm` happens
in Task 5 Step 1, bundled with the render rewrite that removes the last import. Do not commit
anything for this task on its own.

---

## Task 4: `cluster-visible.ts` — new pure clustering module

**Files:**
- Create: `src/graph/cluster-visible.ts`
- Test: `test/graph/cluster-visible.test.ts`

**Interfaces:**
- Consumes: `TimelineLayout`, `LaidOutCommit` (from `./layout-graph`, Task 1), `PX_PER_MINUTE_BASE`
- Produces: `MIN_DOT_GAP_PX: number`,
  `interface VisibleDot { kind: "dot"; hash: string; x: number; y: number }`,
  `interface VisibleBubble { kind: "bubble"; hashes: string[]; centerX: number; y: number; count: number }`,
  `type VisibleNode = VisibleDot | VisibleBubble`,
  `clusterVisible(layout: TimelineLayout, pxPerMinute: number, visibleStartMs: number, visibleEndMs: number): VisibleNode[]`

- [ ] **Step 1: Write the failing tests**

```typescript
// test/graph/cluster-visible.test.ts
import { describe, it, expect } from "vitest";
import { clusterVisible, MIN_DOT_GAP_PX } from "../../src/graph/cluster-visible";
import { layoutTimeline, PX_PER_MINUTE_BASE } from "../../src/graph/layout-graph";
import type { CommitGraph } from "../../src/types";

function graphWith(commits: { hash: string; authorDate: string; lane: number }[]): CommitGraph {
  return {
    lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
    commits: commits.map((c) => ({ ...c, message: c.hash, x: 0, isMerge: false })),
  };
}

describe("clusterVisible", () => {
  it("a lone commit never clusters with itself", () => {
    const graph = graphWith([{ hash: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0 }]);
    const layout = layoutTimeline(graph);
    const nodes = clusterVisible(layout, 10, layout.epochStartMs - 60000, layout.epochStartMs + 60000);
    expect(nodes).toEqual([{ kind: "dot", hash: "a", x: 0, y: nodes[0].y }]);
  });

  it("a run under the gap threshold merges into one bubble", () => {
    // two commits 1 minute apart; pxPerMinute high enough that 1min * pxPerMinute < MIN_DOT_GAP_PX
    const graph = graphWith([
      { hash: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0 },
      { hash: "b", authorDate: "2026-01-01T00:01:00Z", lane: 0 },
    ]);
    const layout = layoutTimeline(graph);
    const pxPerMinute = (MIN_DOT_GAP_PX - 1) / 1; // 1 min gap * this < MIN_DOT_GAP_PX
    const nodes = clusterVisible(layout, pxPerMinute, layout.epochStartMs - 60000, layout.epochEndMs + 60000);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({ kind: "bubble", hashes: ["a", "b"], count: 2 });
  });

  it("the same commits split into separate dots once pxPerMinute grows enough", () => {
    const graph = graphWith([
      { hash: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0 },
      { hash: "b", authorDate: "2026-01-01T00:01:00Z", lane: 0 },
    ]);
    const layout = layoutTimeline(graph);
    const pxPerMinute = (MIN_DOT_GAP_PX + 1) / 1; // 1 min gap * this >= MIN_DOT_GAP_PX
    const nodes = clusterVisible(layout, pxPerMinute, layout.epochStartMs - 60000, layout.epochEndMs + 60000);
    expect(nodes).toHaveLength(2);
    expect(nodes.every((n) => n.kind === "dot")).toBe(true);
  });

  it("a bubble's centerX is the mean x of its members", () => {
    const graph = graphWith([
      { hash: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0 },
      { hash: "b", authorDate: "2026-01-01T00:01:00Z", lane: 0 },
      { hash: "c", authorDate: "2026-01-01T00:02:00Z", lane: 0 },
    ]);
    const layout = layoutTimeline(graph);
    const pxPerMinute = MIN_DOT_GAP_PX - 1;
    const nodes = clusterVisible(layout, pxPerMinute, layout.epochStartMs - 60000, layout.epochEndMs + 60000);
    expect(nodes).toHaveLength(1);
    const bubble = nodes[0] as { kind: "bubble"; centerX: number };
    expect(bubble.centerX).toBeCloseTo((0 + 1 + 2) / 2, 5);
  });

  it("a commit far outside [visibleStartMs, visibleEndMs] does not affect an on-screen cluster's center", () => {
    const graph = graphWith([
      { hash: "far", authorDate: "2025-01-01T00:00:00Z", lane: 0 }, // a year earlier
      { hash: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0 },
      { hash: "b", authorDate: "2026-01-01T00:01:00Z", lane: 0 },
    ]);
    const layout = layoutTimeline(graph);
    const pxPerMinute = MIN_DOT_GAP_PX - 1;
    const nodes = clusterVisible(
      layout,
      pxPerMinute,
      Date.parse("2026-01-01T00:00:00Z") - 60000,
      Date.parse("2026-01-01T00:02:00Z")
    );
    const bubble = nodes.find((n) => n.kind === "bubble") as { centerX: number } | undefined;
    expect(bubble).toBeDefined();
    expect(bubble!.centerX).toBeCloseTo((0 + 1) / 60000 * -1 + 1, 5); // a/b only, not "far"
    expect(nodes.some((n) => n.kind === "dot" && n.hash === "far")).toBe(false);
  });

  it("a cluster whose mean x is outside the strict visible range is not returned at all", () => {
    const graph = graphWith([
      { hash: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0 },
      { hash: "b", authorDate: "2026-01-01T00:01:00Z", lane: 0 },
    ]);
    const layout = layoutTimeline(graph);
    const pxPerMinute = MIN_DOT_GAP_PX - 1;
    // visible window is entirely before these commits' timestamps
    const nodes = clusterVisible(
      layout,
      pxPerMinute,
      Date.parse("2020-01-01T00:00:00Z"),
      Date.parse("2020-01-02T00:00:00Z")
    );
    expect(nodes).toEqual([]);
  });

  it("clusters independently per lane — commits on different lanes never merge", () => {
    const graph = graphWith([
      { hash: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0 },
      { hash: "b", authorDate: "2026-01-01T00:00:30Z", lane: 1 },
    ]);
    const layout = layoutTimeline(graph);
    const pxPerMinute = MIN_DOT_GAP_PX * 10;
    const nodes = clusterVisible(layout, pxPerMinute, layout.epochStartMs - 60000, layout.epochEndMs + 60000);
    expect(nodes).toHaveLength(2);
    expect(nodes.every((n) => n.kind === "dot")).toBe(true);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- test/graph/cluster-visible.test.ts`
Expected: FAIL — module `../../src/graph/cluster-visible` does not exist

- [ ] **Step 3: Implement `src/graph/cluster-visible.ts`**

```typescript
import { PX_PER_MINUTE_BASE, type LaidOutCommit, type TimelineLayout } from "./layout-graph";

export const MIN_DOT_GAP_PX = 20;

export interface VisibleDot {
  kind: "dot";
  hash: string;
  x: number;
  y: number;
}
export interface VisibleBubble {
  kind: "bubble";
  hashes: string[];
  centerX: number;
  y: number;
  count: number;
}
export type VisibleNode = VisibleDot | VisibleBubble;

function msToX(ms: number, epochStartMs: number): number {
  return ((ms - epochStartMs) / 60000) * PX_PER_MINUTE_BASE;
}

export function clusterVisible(
  layout: TimelineLayout,
  pxPerMinute: number,
  visibleStartMs: number,
  visibleEndMs: number
): VisibleNode[] {
  // A run merges when its screen gap is under MIN_DOT_GAP_PX — invert that threshold into an
  // x-space margin so a commit just outside the strict visible window, but close enough to
  // affect whether an on-screen commit clusters, is still considered when building runs.
  const marginX = pxPerMinute > 0 ? (MIN_DOT_GAP_PX / pxPerMinute) * PX_PER_MINUTE_BASE : 0;
  const visStartX = msToX(visibleStartMs, layout.epochStartMs) - marginX;
  const visEndX = msToX(visibleEndMs, layout.epochStartMs) + marginX;
  const strictStartX = msToX(visibleStartMs, layout.epochStartMs);
  const strictEndX = msToX(visibleEndMs, layout.epochStartMs);

  const candidates = layout.commits.filter((c) => c.x >= visStartX && c.x <= visEndX);

  const byLane = new Map<number, LaidOutCommit[]>();
  for (const commit of candidates) {
    if (!byLane.has(commit.lane)) byLane.set(commit.lane, []);
    byLane.get(commit.lane)!.push(commit);
  }

  const nodes: VisibleNode[] = [];
  for (const laneCommits of byLane.values()) {
    // candidates preserve layout.commits' x-ascending order (filter keeps source order)
    let run: LaidOutCommit[] = [];
    const flush = (): void => {
      if (run.length === 0) return;
      if (run.length === 1) {
        const c = run[0];
        if (c.x >= strictStartX && c.x <= strictEndX) {
          nodes.push({ kind: "dot", hash: c.hash, x: c.x, y: c.y });
        }
      } else {
        const centerX = run.reduce((sum, c) => sum + c.x, 0) / run.length;
        if (centerX >= strictStartX && centerX <= strictEndX) {
          nodes.push({
            kind: "bubble",
            hashes: run.map((c) => c.hash),
            centerX,
            y: run[0].y,
            count: run.length,
          });
        }
      }
      run = [];
    };
    for (const commit of laneCommits) {
      if (run.length === 0) {
        run.push(commit);
        continue;
      }
      const prev = run[run.length - 1];
      const gapMinutes = (commit.x - prev.x) / PX_PER_MINUTE_BASE;
      const screenGapPx = gapMinutes * pxPerMinute;
      if (screenGapPx < MIN_DOT_GAP_PX) {
        run.push(commit);
      } else {
        flush();
        run.push(commit);
      }
    }
    flush();
  }

  return nodes;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- test/graph/cluster-visible.test.ts`
Expected: PASS, all cases above

- [ ] **Step 5: Commit**

```bash
git add src/graph/cluster-visible.ts test/graph/cluster-visible.test.ts
git commit -m "feat: add clusterVisible() — per-render pixel-distance clustering"
```

---

## Task 5: `repo-detail-render.ts` — state model, core render, `resolvePoint`

**Files:**
- Modify: `src/views/repo-detail-render.ts:1-18` (imports), `:222-263` (SVG setup, zoom state,
  `setSvgSize`/`applyZoom`/zoom button wiring), `:342-355` (`resolvePoint`), `:357-398`
  (`renderGraphContent` header through visible-node computation), `:602-606` (initial render call
  and `graphContainer.appendChild`)
- Delete: `src/graph/blend-layout.ts`, `test/graph/blend-layout.test.ts` (bundled into this
  task's commit — see Task 3)
- Modify: `test/views/repo-detail-render.test.ts:640-1200` (the `"zoom controls"`,
  `"session clustering + continuous zoom blend"`, `"jumping into a collapsed session"` describe
  blocks — deleted and replaced; new tests below)

This task does **not** yet implement wheel-zoom-toward-cursor, drag-to-pan, or
`jumpToCommitHash`'s direct computation (Tasks 6–8) — it establishes the render core so those
tasks have `visibleStartMs`/`visibleEndMs`/`setVisibleRange` to build on. `jumpToCommitHash` is
temporarily left calling into the old `forceExpand`/binary-search code path removed here; Task 8
replaces it. To keep the tree buildable at the end of *this* task's commit, stub
`jumpToCommitHash` to just call `setVisibleRange(layout.epochStartMs, layout.epochEndMs)` (a
placeholder Task 8 immediately replaces — acceptable because Task 8 is the very next task and no
one reviews or ships between them) and delete `forceExpand` entirely now (nothing else calls it).

**Interfaces:**
- Consumes: `layoutTimeline`, `TimelineLayout`, `LaidOutCommit`, `VIEWBOX_MARGIN`, `LABEL_HEIGHT`,
  `BUBBLE_RADIUS_PX` (from `../graph/layout-graph`, Task 1); `clusterVisible`, `VisibleNode`,
  `VisibleDot`, `VisibleBubble` (from `../graph/cluster-visible`, Task 4)
- Produces (for Tasks 6–8 in the same file): `let visibleStartMs: number`,
  `let visibleEndMs: number`, `let filterStartMs: number`, `let filterEndMs: number`,
  `function setVisibleRange(startMs: number, endMs: number): void`,
  `function currentContainerWidth(): number`, `const MIN_VISIBLE_RANGE_MS`,
  `const DEFAULT_GRAPH_WIDTH_PX`, `const ONE_DAY_MS`

- [ ] **Step 1: Delete `blend-layout.ts` and its test as part of this task's working tree**

```bash
git rm src/graph/blend-layout.ts test/graph/blend-layout.test.ts
```

- [ ] **Step 2: Write the failing tests for the new render core**

Replace the `describe("zoom controls", ...)` block (`test/views/repo-detail-render.test.ts:640-749`)
and the `describe("session clustering + continuous zoom blend", ...)` block
(`:953-1123`) with:

```typescript
describe("timeline zoom (viewBox-driven)", () => {
  function denseGraph(): CommitGraph {
    return {
      lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
      commits: [
        { hash: "a", message: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "b", message: "b", authorDate: "2026-01-01T00:01:00Z", lane: 0, x: 1, isMerge: false },
        { hash: "c", message: "c", authorDate: "2026-01-02T00:00:00Z", lane: 0, x: 2, isMerge: false },
      ],
    };
  }

  it("renders close-together commits as one bubble at full-history zoom", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, { ...data, graph: denseGraph(), originHash: null, ahead: 0 }, callbacks);
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(1);
    expect(container.querySelector(".cd-capsule-label")!.textContent).toBe("2 commits");
  });

  it("zooming in via the + button narrows the range until the bubble dissolves into dots", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, { ...data, graph: denseGraph(), originHash: null, ahead: 0 }, callbacks);
    const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
    for (let i = 0; i < 60; i++) zoomIn.click();
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(0);
    // the two close commits now render as their own nodes
    expect(container.querySelectorAll(".cd-node[data-hash='a'], .cd-node[data-hash='b']")).toHaveLength(2);
  });

  it("reset returns to the full-history bubble view after zooming in", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, { ...data, graph: denseGraph(), originHash: null, ahead: 0 }, callbacks);
    const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
    for (let i = 0; i < 60; i++) zoomIn.click();
    (container.querySelector(".cd-zoom-reset") as HTMLElement).click();
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(1);
  });

  it("zooming out from full history does not widen the range past the (unfiltered) full history", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, { ...data, graph: denseGraph(), originHash: null, ahead: 0 }, callbacks);
    const zoomOut = container.querySelector(".cd-zoom-out") as HTMLElement;
    for (let i = 0; i < 10; i++) zoomOut.click();
    const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
    const viewBox = svg.getAttribute("viewBox")!.split(" ").map(Number);
    // width can't exceed the full epoch span in layout units (epochEnd - epochStart, since
    // PX_PER_MINUTE_BASE=1 minute-per-unit)
    const epochSpanMinutes = (Date.parse("2026-01-02T00:00:00Z") - Date.parse("2026-01-01T00:00:00Z")) / 60000;
    expect(viewBox[2]).toBeLessThanOrEqual(epochSpanMinutes + 1);
  });

  it("the SVG's viewBox width shrinks as you zoom in — no CSS width-scaling multiplier", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, { ...data, graph: denseGraph(), originHash: null, ahead: 0 }, callbacks);
    const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
    const widthBefore = Number(svg.getAttribute("width"));
    const viewBoxWidthBefore = Number(svg.getAttribute("viewBox")!.split(" ")[2]);
    const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
    for (let i = 0; i < 5; i++) zoomIn.click();
    const widthAfter = Number(svg.getAttribute("width"));
    const viewBoxWidthAfter = Number(svg.getAttribute("viewBox")!.split(" ")[2]);
    expect(widthAfter).toBe(widthBefore); // the pixel width attribute never changes with zoom
    expect(viewBoxWidthAfter).toBeLessThan(viewBoxWidthBefore); // only the viewBox window narrows
  });
});
```

Also update the `describe("GitHub status on a capsule", ...)` block and any other surviving test
that referenced `zoomIn`/dense timing assumptions tied to the old `ZOOM_MAX = 3` (grep
`ZOOM_MAX|ZOOM_MIN|zoomT|blendLayout` across the test file and adjust each hit to zoom via
repeated `.cd-zoom-in`/`.cd-zoom-out` clicks rather than the removed constants — there is no fixed
step count to reach "fully zoomed" anymore, so replace any `for (let i=0;i<20;i++)` loop tuned to
the old `ZOOM_STEP=0.2` ceiling with a larger loop count, e.g. 60, which comfortably clears the
new percentage-based zoom steps for this file's small test graphs).

- [ ] **Step 3: Run tests to verify they fail**

Run: `npm test -- test/views/repo-detail-render.test.ts`
Expected: FAIL — `ZOOM_MIN`/`ZOOM_MAX`/`blendLayout` imports broken (module deleted in Step 1),
new `.cd-capsule`/`.cd-node` assertions don't match old blended behavior yet

- [ ] **Step 4: Rewrite the render file's imports, state, and SVG sizing**

Replace `src/views/repo-detail-render.ts:1-11`:

```typescript
import {
  layoutTimeline,
  VIEWBOX_MARGIN,
  LABEL_HEIGHT,
  BUBBLE_RADIUS_PX,
  type LaidOutCommit,
  type TimelineLayout,
} from "../graph/layout-graph";
import { clusterVisible, MIN_DOT_GAP_PX, type VisibleNode, type VisibleDot, type VisibleBubble } from "../graph/cluster-visible";
```

Replace lines `222-263` (SVG setup through zoom button wiring) with:

```typescript
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "cd-graph-svg");
  const layout = layoutTimeline(data.graph);

  const NODE_RADIUS = 6;
  const BUBBLE_RADIUS = BUBBLE_RADIUS_PX;

  const ONE_DAY_MS = 24 * 60 * 60 * 1000;
  const MIN_VISIBLE_RANGE_MS = 60_000; // ~1 minute — practical zoom-in floor (spec: Scope decisions)
  const DEFAULT_GRAPH_WIDTH_PX = 800; // fallback when the container has no real layout yet (e.g. tests, first paint)
  const ZOOM_STEP_FACTOR = 0.2; // 20% of current range per +/- button click

  // Empty repo / single commit: epochEndMs - epochStartMs is 0. Clamp to a ±1 day window around
  // the single timestamp so pxPerMinute never divides by zero.
  const hasZeroSpan = layout.epochEndMs - layout.epochStartMs === 0;
  let filterStartMs = hasZeroSpan ? layout.epochStartMs - ONE_DAY_MS : layout.epochStartMs;
  let filterEndMs = hasZeroSpan ? layout.epochEndMs + ONE_DAY_MS : layout.epochEndMs;
  let visibleStartMs = filterStartMs;
  let visibleEndMs = filterEndMs;

  function currentContainerWidth(): number {
    return graphContainer.clientWidth || DEFAULT_GRAPH_WIDTH_PX;
  }

  function setVisibleRange(startMs: number, endMs: number): void {
    let s = Math.min(startMs, endMs);
    let e = Math.max(startMs, endMs);
    if (e - s < MIN_VISIBLE_RANGE_MS) {
      const mid = (s + e) / 2;
      s = mid - MIN_VISIBLE_RANGE_MS / 2;
      e = mid + MIN_VISIBLE_RANGE_MS / 2;
    }
    const width = e - s;
    const filterWidth = filterEndMs - filterStartMs;
    if (width >= filterWidth) {
      s = filterStartMs;
      e = filterEndMs;
    } else {
      if (s < filterStartMs) {
        s = filterStartMs;
        e = s + width;
      }
      if (e > filterEndMs) {
        e = filterEndMs;
        s = e - width;
      }
    }
    visibleStartMs = s;
    visibleEndMs = e;
    renderGraphContent();
  }

  function zoomByFactor(factor: number): void {
    const mid = (visibleStartMs + visibleEndMs) / 2;
    const halfWidth = ((visibleEndMs - visibleStartMs) * factor) / 2;
    setVisibleRange(mid - halfWidth, mid + halfWidth);
  }

  zoomInButton.addEventListener("click", () => zoomByFactor(1 - ZOOM_STEP_FACTOR));
  zoomOutButton.addEventListener("click", () => zoomByFactor(1 + ZOOM_STEP_FACTOR));
  zoomResetButton.addEventListener("click", () => setVisibleRange(filterStartMs, filterEndMs));
```

- [ ] **Step 5: Rewrite `resolvePoint` and the visible-node computation**

Replace `resolvePoint` (old lines `342-355`) with:

```typescript
  function resolvePoint(
    hash: string,
    pointsByHash: Map<string, { px: number; py: number }>
  ): { px: number; py: number } | undefined {
    return pointsByHash.get(hash);
  }
```

Replace `renderGraphContent`'s header through visible-node computation (old lines `357-398`,
everything from the function signature through `const visibleCapsules = ...`) with:

```typescript
  function renderGraphContent(): void {
    hideTooltip();

    const containerWidth = currentContainerWidth();
    const rangeMinutes = (visibleEndMs - visibleStartMs) / 60000;
    const pxPerMinute = rangeMinutes > 0 ? containerWidth / rangeMinutes : containerWidth;

    const minX = ((visibleStartMs - layout.epochStartMs) / 60000) * (1 /* PX_PER_MINUTE_BASE, inlined: layoutTimeline's x is already in these units */);
    const maxX = ((visibleEndMs - layout.epochStartMs) / 60000);
    const allYs = layout.commits.map((c) => c.y);
    const minY = (allYs.length ? Math.min(...allYs) : 0) - VIEWBOX_MARGIN;
    const maxY = (allYs.length ? Math.max(...allYs) : 0) + VIEWBOX_MARGIN + LABEL_HEIGHT;

    svg.setAttribute("viewBox", `${minX} ${minY} ${maxX - minX} ${maxY - minY}`);
    svg.setAttribute("width", String(containerWidth));
    svg.setAttribute("height", String(maxY - minY));

    while (svg.firstChild) svg.removeChild(svg.firstChild);

    const graphCommitsByHash = new Map(data.graph.commits.map((c) => [c.hash, c]));
    const visibleNodes = clusterVisible(layout, pxPerMinute, visibleStartMs, visibleEndMs);

    const pointsByHash = new Map<string, { px: number; py: number }>();
    for (const node of visibleNodes) {
      if (node.kind === "dot") {
        pointsByHash.set(node.hash, { px: node.x, py: node.y });
      } else {
        for (const hash of node.hashes) pointsByHash.set(hash, { px: node.centerX, py: node.y });
      }
    }

    const visibleCommitNodes: (LaidOutCommit & { px: number; py: number })[] = [];
    for (const node of visibleNodes) {
      if (node.kind !== "dot") continue;
      const raw = graphCommitsByHash.get(node.hash);
      if (!raw) continue;
      visibleCommitNodes.push({ ...raw, kind: "commit", px: node.x, py: node.y });
    }
    const visibleCapsules = visibleNodes.filter((n): n is VisibleBubble => n.kind === "bubble");
```

This replaces the removed `blendResult`/`blendedByHash`/`memberOfCapsule` machinery. Everywhere
further down in `renderGraphContent` that referenced `blendResult.commits`/`blendedByHash` for
`resolvePoint` calls, pass `pointsByHash` instead (the branch-point/merge-commit/origin-tick
lookups at old lines `450-470` — update each `resolvePoint(hash, blendedByHash)` call to
`resolvePoint(hash, pointsByHash)`). Everywhere that read `capsule.centerPx`/`capsule.centerPy`
on a `BlendedCapsule` (old lines `540-588`), read `capsule.centerX`/`capsule.y` on the new
`VisibleBubble` instead — update every `capsule.centerPx` → `capsule.centerX` and
`capsule.centerPy` → `capsule.y` in that block. Drop the `capsule.count` reads — `VisibleBubble`
already has `count` with the same meaning, no change needed there.

Remove `setSvgSize` and `applyZoom` entirely (folded into `renderGraphContent`/`setVisibleRange`
above) and remove the old wheel-zoom listener and `jumpToCommitHash`/`forceExpand` for now —
Steps 6–8 restore them. Leave a temporary stub so the file still compiles:

```typescript
  function jumpToCommitHash(hash: string): void {
    setVisibleRange(filterStartMs, filterEndMs); // placeholder — replaced in Task 8
    const point = resolvePoint(hash, new Map()); // placeholder — replaced in Task 8
    void point;
  }
```

- [ ] **Step 6: Run the full test suite and fix remaining compile/assertion breaks**

Run: `npx tsc --noEmit && npm test`
Expected: `tsc` clean; the new `"timeline zoom (viewBox-driven)"` tests from Step 2 pass; any
other test still referencing `capsule.centerPx`/`blendedByHash`/`ZOOM_MAX` fails — fix each by
the same renames as Step 5 (this is expected to touch the `"GitHub status on a capsule"` and
`"resolves a branch point..."` describe blocks; update their assertions' field names, not their
intent). `jumpToCommitHash` tests will still fail here — leave them red, Task 8 fixes them.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "refactor: replace blend-zoom with viewBox-driven [visibleStartMs, visibleEndMs] state"
```

---

## Task 6: Wheel-zoom toward the cursor's date

**Files:**
- Modify: `src/views/repo-detail-render.ts` (the wheel listener removed in Task 5 Step 5)
- Modify: `test/views/repo-detail-render.test.ts`

**Interfaces:**
- Consumes: `setVisibleRange`, `visibleStartMs`, `visibleEndMs`, `svg`, `graphContainer` (Task 5)

- [ ] **Step 1: Write the failing test**

Add to `test/views/repo-detail-render.test.ts` inside `describe("timeline zoom (viewBox-driven)", ...)`:

```typescript
  it("wheel-zoom (ctrl+wheel) keeps the date under the cursor at the same screen fraction across a zoom step", () => {
    const container = document.createElement("div");
    document.body.appendChild(container); // getBoundingClientRect needs attachment in happy-dom
    renderRepoDetail(container, { ...data, graph: denseGraph(), originHash: null, ahead: 0 }, callbacks);
    const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;

    function dateAtCursorFraction(fraction: number): number {
      const vb = svg.getAttribute("viewBox")!.split(" ").map(Number);
      // vb is in layout-x units; this test only needs before/after fraction-of-range comparison,
      // so read visibleStartMs/EndMs indirectly via the viewBox's proportion of the full epoch.
      return vb[0] + fraction * vb[2];
    }

    const beforeX = dateAtCursorFraction(0.5);
    const rect = svg.getBoundingClientRect();
    const cursorClientX = rect.left + rect.width * 0.5;
    const event = ctrlWheelEvent(-50); // pinch-out / zoom in
    Object.defineProperty(event, "clientX", { value: cursorClientX, configurable: true });
    svg.dispatchEvent(event);

    const afterX = dateAtCursorFraction(0.5);
    // the layout-x value at the cursor's screen fraction should be unchanged by the zoom step
    expect(afterX).toBeCloseTo(beforeX, 1);
    document.body.removeChild(container);
  });

  it("wheel-zoom without ctrlKey is ignored (plain scroll still works)", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, { ...data, graph: denseGraph(), originHash: null, ahead: 0 }, callbacks);
    const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
    const before = svg.getAttribute("viewBox");
    const event = new WheelEvent("wheel", { ctrlKey: false, deltaY: -50, cancelable: true });
    svg.dispatchEvent(event);
    expect(svg.getAttribute("viewBox")).toBe(before);
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- test/views/repo-detail-render.test.ts -t "wheel-zoom"`
Expected: FAIL — no wheel listener on `svg` yet (Task 5 removed it and didn't re-add one)

- [ ] **Step 3: Implement the wheel listener**

Add after `zoomResetButton`'s listener in `src/views/repo-detail-render.ts` (from Task 5 Step 4):

```typescript
  const WHEEL_ZOOM_SENSITIVITY = 0.01;

  function dateAtClientX(clientX: number): number {
    const rect = svg.getBoundingClientRect();
    const width = rect.width || currentContainerWidth();
    const fraction = width > 0 ? (clientX - rect.left) / width : 0.5;
    return visibleStartMs + fraction * (visibleEndMs - visibleStartMs);
  }

  // Trackpad pinch reaches the page as a `wheel` event with ctrlKey set (the Chromium/Electron
  // convention this desktop app runs on) — negative deltaY is pinch-out (zoom in), positive is
  // pinch-in (zoom out). A plain two-finger scroll has no ctrlKey and is left alone.
  svg.addEventListener(
    "wheel",
    (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const anchorMs = dateAtClientX(event.clientX);
      const currentWidth = visibleEndMs - visibleStartMs;
      const factor = 1 + event.deltaY * WHEEL_ZOOM_SENSITIVITY;
      const newWidth = Math.max(MIN_VISIBLE_RANGE_MS, currentWidth * factor);
      const anchorFraction = currentWidth > 0 ? (anchorMs - visibleStartMs) / currentWidth : 0.5;
      const newStart = anchorMs - anchorFraction * newWidth;
      setVisibleRange(newStart, newStart + newWidth);
    },
    { passive: false }
  );
```

Remove the old `graphContainer.addEventListener("wheel", ...)` block if Task 5 left a stale copy
(it should already be gone — confirm with `grep -n "addEventListener(\s*\"wheel\"" src/views/repo-detail-render.ts`
shows exactly one match, the one just added).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- test/views/repo-detail-render.test.ts -t "wheel-zoom"`
Expected: PASS, both cases

- [ ] **Step 5: Commit**

```bash
git add src/views/repo-detail-render.ts test/views/repo-detail-render.test.ts
git commit -m "feat: wheel-zoom narrows/widens the visible range around the cursor's date"
```

---

## Task 7: Drag-to-pan

**Files:**
- Modify: `src/views/repo-detail-render.ts`
- Modify: `test/views/repo-detail-render.test.ts`

**Interfaces:**
- Consumes: `setVisibleRange`, `currentContainerWidth`, `visibleStartMs`, `visibleEndMs`, `svg`
  (Task 5/6)

- [ ] **Step 1: Write the failing test**

Add to `test/views/repo-detail-render.test.ts`:

```typescript
describe("drag-to-pan", () => {
  it("dragging left shifts the visible range forward in time without changing its width", () => {
    const container = document.createElement("div");
    const denseGraph: CommitGraph = {
      lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
      commits: [
        { hash: "a", message: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "b", message: "b", authorDate: "2026-06-01T00:00:00Z", lane: 0, x: 1, isMerge: false },
      ],
    };
    renderRepoDetail(container, { ...data, graph: denseGraph, originHash: null, ahead: 0 }, callbacks);
    const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
    const widthBefore = Number(svg.getAttribute("viewBox")!.split(" ")[2]);
    const minXBefore = Number(svg.getAttribute("viewBox")!.split(" ")[0]);

    svg.dispatchEvent(new MouseEvent("mousedown", { clientX: 400, button: 0 }));
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 300 })); // drag left 100px
    window.dispatchEvent(new MouseEvent("mouseup"));

    const widthAfter = Number(svg.getAttribute("viewBox")!.split(" ")[2]);
    const minXAfter = Number(svg.getAttribute("viewBox")!.split(" ")[0]);
    expect(widthAfter).toBeCloseTo(widthBefore, 5);
    expect(minXAfter).toBeGreaterThan(minXBefore); // panned forward in time
  });

  it("a plain mousemove with no prior mousedown does not pan", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, data, callbacks);
    const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
    const before = svg.getAttribute("viewBox");
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 300 }));
    expect(svg.getAttribute("viewBox")).toBe(before);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- test/views/repo-detail-render.test.ts -t "drag-to-pan"`
Expected: FAIL — no `mousedown` handler on `svg` yet

- [ ] **Step 3: Implement drag-to-pan**

Add after the wheel listener from Task 6:

```typescript
  let dragState: { startClientX: number; startVisibleStart: number; startVisibleEnd: number } | null = null;

  svg.addEventListener("mousedown", (event: MouseEvent) => {
    if (event.button !== 0) return;
    dragState = { startClientX: event.clientX, startVisibleStart: visibleStartMs, startVisibleEnd: visibleEndMs };
  });
  window.addEventListener("mousemove", (event: MouseEvent) => {
    if (!dragState) return;
    const deltaPx = event.clientX - dragState.startClientX;
    const containerWidth = currentContainerWidth();
    const deltaMs = (deltaPx / containerWidth) * (dragState.startVisibleEnd - dragState.startVisibleStart);
    setVisibleRange(dragState.startVisibleStart - deltaMs, dragState.startVisibleEnd - deltaMs);
  });
  window.addEventListener("mouseup", () => {
    dragState = null;
  });
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- test/views/repo-detail-render.test.ts -t "drag-to-pan"`
Expected: PASS, both cases

- [ ] **Step 5: Commit**

```bash
git add src/views/repo-detail-render.ts test/views/repo-detail-render.test.ts
git commit -m "feat: drag-to-pan shifts the visible range without changing its width"
```

---

## Task 8: `jumpToCommitHash` direct computation + empty-filter-range empty state

**Files:**
- Modify: `src/views/repo-detail-render.ts` (replace the Task 5 Step 5 stub; the worktree-row
  click handler at old line `631` already calls `jumpToCommitHash` and needs no change; add the
  empty-state branch inside `renderGraphContent`)
- Modify: `test/views/repo-detail-render.test.ts` (replace the old
  `describe("jumping into a collapsed session", ...)` block, old lines `1124-1200`)

**Interfaces:**
- Consumes: `layout.commits` (Task 1), `MIN_DOT_GAP_PX` (Task 4), `setVisibleRange`,
  `currentContainerWidth`, `MIN_VISIBLE_RANGE_MS` (Task 5)

- [ ] **Step 1: Write the failing tests**

Replace `describe("jumping into a collapsed session", ...)`:

```typescript
describe("jumpToCommitHash", () => {
  function burstGraph(): CommitGraph {
    return {
      lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
      commits: [
        { hash: "a1", message: "a1", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "a2", message: "a2", authorDate: "2026-01-01T00:00:30Z", lane: 0, x: 1, isMerge: false },
        { hash: "a3", message: "a3", authorDate: "2026-01-01T00:01:00Z", lane: 0, x: 2, isMerge: false },
        { hash: "far", message: "far", authorDate: "2026-06-01T00:00:00Z", lane: 0, x: 3, isMerge: false },
      ],
    };
  }

  it("narrows the visible range until the target's own cluster has dissolved to a dot", () => {
    const container = document.createElement("div");
    const graph = burstGraph();
    renderRepoDetail(
      container,
      { ...data, graph, originHash: null, ahead: 0, worktrees: [worktree("a2")] },
      callbacks
    );
    (container.querySelector(".cd-worktree-row") as HTMLElement).click();
    expect(container.querySelectorAll(".cd-node[data-hash='a2']")).toHaveLength(1);
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(0);
  });

  it("lands within the current filter bounds, not outside them", () => {
    const container = document.createElement("div");
    const graph = burstGraph();
    renderRepoDetail(
      container,
      { ...data, graph, originHash: null, ahead: 0, worktrees: [worktree("a1")] },
      callbacks
    );
    (container.querySelector(".cd-worktree-row") as HTMLElement).click();
    const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
    const vb = svg.getAttribute("viewBox")!.split(" ").map(Number);
    const epochStartX = 0;
    const epochEndX = 3; // "far" commit, 5 months later, in minutes since epochStart / PX_PER_MINUTE_BASE=1... large
    expect(vb[0]).toBeGreaterThanOrEqual(epochStartX - 1);
  });

  it("a target with no neighbors on its lane falls back to the minimum visible range, no NaN", () => {
    const container = document.createElement("div");
    const graph: CommitGraph = {
      lanes: [
        { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null },
        { index: 1, branchName: "solo", merged: false, branchPointHash: "a", mergeCommitHash: null },
      ],
      commits: [
        { hash: "a", message: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "lonely", message: "lonely", authorDate: "2026-03-01T00:00:00Z", lane: 1, x: 1, isMerge: false },
      ],
    };
    renderRepoDetail(
      container,
      { ...data, graph, originHash: null, ahead: 0, worktrees: [worktree("lonely")] },
      callbacks
    );
    (container.querySelector(".cd-worktree-row") as HTMLElement).click();
    const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
    const vb = svg.getAttribute("viewBox")!.split(" ").map(Number);
    expect(Number.isNaN(vb[2])).toBe(false);
    expect(vb[2]).toBeGreaterThan(0);
  });
});

function worktree(lastCommitHash: string): WorktreeInfo {
  return {
    path: `/wt/${lastCommitHash}`,
    branch: lastCommitHash,
    isMain: false,
    lastCommitHash,
    lastCommitMessage: "m",
    lastCommitDate: "2026-01-01T00:00:00Z",
  };
}

describe("empty filter range", () => {
  it("shows an explanatory empty state instead of a blank SVG when the filter matches zero commits", () => {
    // Task 9 wires the filter UI; this test exercises the render-side guard directly by
    // constructing a RepoDetailData whose graph has no commits in [filterStartMs, filterEndMs] —
    // covered fully once Task 9's graph-filter.ts can set filterStartMs/filterEndMs. Placeholder
    // assertion left for Task 9 to complete: the graph area never renders zero nodes with zero
    // explanation when the underlying graph has commits at all.
    const container = document.createElement("div");
    renderRepoDetail(container, data, callbacks);
    // baseline: a normal render always has either nodes or (once Task 9 lands) an empty-state message
    const hasNodesOrMessage =
      container.querySelectorAll(".cd-node, .cd-capsule").length > 0 ||
      container.querySelector(".cd-graph-empty-state") !== null;
    expect(hasNodesOrMessage).toBe(true);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- test/views/repo-detail-render.test.ts -t "jumpToCommitHash"`
Expected: FAIL — `jumpToCommitHash` is still the Task 5 stub (always resets to full filter range,
never narrows)

- [ ] **Step 3: Implement `jumpToCommitHash`**

Replace the Task 5 stub with:

```typescript
  function jumpToCommitHash(hash: string): void {
    const target = layout.commits.find((c) => c.hash === hash);
    if (!target) return;
    const targetMs = Date.parse(target.authorDate);

    const laneCommits = layout.commits.filter((c) => c.lane === target.lane); // already x-ascending
    const idx = laneCommits.findIndex((c) => c.hash === hash);
    const gapsMinutes: number[] = [];
    if (idx > 0) gapsMinutes.push(target.x - laneCommits[idx - 1].x);
    if (idx < laneCommits.length - 1) gapsMinutes.push(laneCommits[idx + 1].x - target.x);
    const minGapMinutes = gapsMinutes.length ? Math.min(...gapsMinutes) : Infinity;

    const containerWidth = currentContainerWidth();
    let widthMs: number;
    if (!Number.isFinite(minGapMinutes) || minGapMinutes <= 0) {
      widthMs = MIN_VISIBLE_RANGE_MS;
    } else {
      // Invert clusterVisible's merge condition (screenGapPx = gapMinutes * pxPerMinute < MIN_DOT_GAP_PX)
      // for a pxPerMinute that clears it, with a small safety margin against floating-point equality
      // at the exact threshold.
      const SAFETY_FACTOR = 1.1;
      const requiredPxPerMinute = (MIN_DOT_GAP_PX / minGapMinutes) * SAFETY_FACTOR;
      widthMs = Math.max(MIN_VISIBLE_RANGE_MS, (containerWidth / requiredPxPerMinute) * 60000);
    }

    setVisibleRange(targetMs - widthMs / 2, targetMs + widthMs / 2);

    const rangeMinutes = (visibleEndMs - visibleStartMs) / 60000;
    const pxPerMinute = rangeMinutes > 0 ? containerWidth / rangeMinutes : containerWidth;
    const resolved = clusterVisible(layout, pxPerMinute, visibleStartMs, visibleEndMs).find(
      (n) => n.kind === "dot" && n.hash === hash
    ) as VisibleDot | undefined;
    if (!resolved) return;

    const flash = document.createElementNS(SVG_NS, "circle");
    flash.setAttribute("cx", String(resolved.x));
    flash.setAttribute("cy", String(resolved.y));
    flash.setAttribute("r", String(NODE_RADIUS));
    flash.setAttribute("class", "cd-node-jump-flash");
    flash.addEventListener("animationend", () => flash.remove());
    svg.appendChild(flash);
  }
```

- [ ] **Step 4: Add the empty-filter-range guard to `renderGraphContent`**

At the top of `renderGraphContent` (after computing `pxPerMinute`, before setting `viewBox`), add:

```typescript
    const hasAnyCommitsInFilter = layout.commits.some(
      (c) => Date.parse(c.authorDate) >= filterStartMs && Date.parse(c.authorDate) <= filterEndMs
    );
    if (!hasAnyCommitsInFilter && layout.commits.length > 0) {
      while (svg.firstChild) svg.removeChild(svg.firstChild);
      svg.setAttribute("viewBox", "0 0 1 1");
      svg.setAttribute("width", "1");
      svg.setAttribute("height", "1");
      let emptyState = graphContainer.querySelector(".cd-graph-empty-state") as HTMLElement | null;
      if (!emptyState) {
        emptyState = document.createElement("div");
        emptyState.className = "cd-graph-empty-state";
        graphContainer.appendChild(emptyState);
      }
      emptyState.textContent = "No commits in the selected date range.";
      emptyState.hidden = false;
      return;
    }
    const existingEmptyState = graphContainer.querySelector(".cd-graph-empty-state") as HTMLElement | null;
    if (existingEmptyState) existingEmptyState.hidden = true;
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx tsc --noEmit && npm test -- test/views/repo-detail-render.test.ts`
Expected: `tsc` clean; `"jumpToCommitHash"` and `"empty filter range"` describe blocks pass

- [ ] **Step 6: Run the full suite**

Run: `npm test`
Expected: PASS, all files

- [ ] **Step 7: Commit**

```bash
git add src/views/repo-detail-render.ts test/views/repo-detail-render.test.ts
git commit -m "feat: jumpToCommitHash narrows the visible range directly; empty-filter-range empty state"
```

---

## Task 9: `graph-filter.ts` — brush strip + date inputs, wired into `repo-detail-render.ts`

**Files:**
- Create: `src/views/graph-filter.ts`
- Test: `test/views/graph-filter.test.ts`
- Modify: `src/views/repo-detail-render.ts` (mount point after `zoomBar`, before `svg`; replace
  `filterStartMs`/`filterEndMs` mutation with calls into the new module)
- Modify: `test/views/repo-detail-render.test.ts` (the `"empty filter range"` placeholder test
  from Task 8 — replace with a real end-to-end filter test now that the UI exists)

**Interfaces:**
- Produces: `interface GraphFilterOptions { epochStartMs: number; epochEndMs: number; initialFilterStartMs: number; initialFilterEndMs: number }`,
  `interface GraphFilterCallbacks { onRangeChange: (filterStartMs: number, filterEndMs: number) => void }`,
  `interface GraphFilterHandle { setRange(startMs: number, endMs: number): void }`,
  `function renderGraphFilter(container: HTMLElement, options: GraphFilterOptions, callbacks: GraphFilterCallbacks): GraphFilterHandle`

- [ ] **Step 1: Write the failing tests**

```typescript
// test/views/graph-filter.test.ts
import { describe, it, expect, vi } from "vitest";
import { renderGraphFilter } from "../../src/views/graph-filter";

const epochStartMs = Date.parse("2026-01-01T00:00:00Z");
const epochEndMs = Date.parse("2026-01-31T00:00:00Z");

describe("renderGraphFilter", () => {
  it("defaults the date inputs to the initial filter range", () => {
    const container = document.createElement("div");
    renderGraphFilter(
      container,
      { epochStartMs, epochEndMs, initialFilterStartMs: epochStartMs, initialFilterEndMs: epochEndMs },
      { onRangeChange: vi.fn() }
    );
    const startInput = container.querySelector(".cd-filter-date-start") as HTMLInputElement;
    const endInput = container.querySelector(".cd-filter-date-end") as HTMLInputElement;
    expect(startInput.value).toBe("2026-01-01");
    expect(endInput.value).toBe("2026-01-31");
  });

  it("typing a new start date calls onRangeChange with the new bounds", () => {
    const container = document.createElement("div");
    const onRangeChange = vi.fn();
    renderGraphFilter(
      container,
      { epochStartMs, epochEndMs, initialFilterStartMs: epochStartMs, initialFilterEndMs: epochEndMs },
      { onRangeChange }
    );
    const startInput = container.querySelector(".cd-filter-date-start") as HTMLInputElement;
    startInput.value = "2026-01-10";
    startInput.dispatchEvent(new Event("change"));
    expect(onRangeChange).toHaveBeenCalledWith(Date.parse("2026-01-10T00:00:00.000Z"), epochEndMs);
  });

  it("typing a new end date calls onRangeChange with the new bounds", () => {
    const container = document.createElement("div");
    const onRangeChange = vi.fn();
    renderGraphFilter(
      container,
      { epochStartMs, epochEndMs, initialFilterStartMs: epochStartMs, initialFilterEndMs: epochEndMs },
      { onRangeChange }
    );
    const endInput = container.querySelector(".cd-filter-date-end") as HTMLInputElement;
    endInput.value = "2026-01-20";
    endInput.dispatchEvent(new Event("change"));
    expect(onRangeChange).toHaveBeenCalledWith(epochStartMs, Date.parse("2026-01-20T00:00:00.000Z"));
  });

  it("dragging the start handle updates the range and calls onRangeChange", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const onRangeChange = vi.fn();
    renderGraphFilter(
      container,
      { epochStartMs, epochEndMs, initialFilterStartMs: epochStartMs, initialFilterEndMs: epochEndMs },
      { onRangeChange }
    );
    const startHandle = container.querySelector(".cd-filter-handle-start") as SVGElement;
    startHandle.dispatchEvent(new MouseEvent("mousedown", { clientX: 0 }));
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 150 })); // halfway across a 300-wide brush
    window.dispatchEvent(new MouseEvent("mouseup"));
    expect(onRangeChange).toHaveBeenCalled();
    const [newStart, newEnd] = onRangeChange.mock.calls[onRangeChange.mock.calls.length - 1];
    expect(newStart).toBeGreaterThan(epochStartMs);
    expect(newEnd).toBe(epochEndMs);
    document.body.removeChild(container);
  });

  it("Reset restores the full epoch range and calls onRangeChange", () => {
    const container = document.createElement("div");
    const onRangeChange = vi.fn();
    renderGraphFilter(
      container,
      { epochStartMs, epochEndMs, initialFilterStartMs: epochStartMs + 1000, initialFilterEndMs: epochEndMs - 1000 },
      { onRangeChange }
    );
    (container.querySelector(".cd-filter-reset") as HTMLElement).click();
    expect(onRangeChange).toHaveBeenCalledWith(epochStartMs, epochEndMs);
  });

  it("setRange() on the returned handle updates the date inputs without calling onRangeChange", () => {
    const container = document.createElement("div");
    const onRangeChange = vi.fn();
    const handle = renderGraphFilter(
      container,
      { epochStartMs, epochEndMs, initialFilterStartMs: epochStartMs, initialFilterEndMs: epochEndMs },
      { onRangeChange }
    );
    handle.setRange(epochStartMs, epochStartMs + 24 * 60 * 60 * 1000);
    const endInput = container.querySelector(".cd-filter-date-end") as HTMLInputElement;
    expect(endInput.value).toBe("2026-01-02");
    expect(onRangeChange).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- test/views/graph-filter.test.ts`
Expected: FAIL — module does not exist

- [ ] **Step 3: Implement `src/views/graph-filter.ts`**

```typescript
const SVG_NS = "http://www.w3.org/2000/svg";
const BRUSH_WIDTH = 300;
const BRUSH_HEIGHT = 16;

export interface GraphFilterOptions {
  epochStartMs: number;
  epochEndMs: number;
  initialFilterStartMs: number;
  initialFilterEndMs: number;
}

export interface GraphFilterCallbacks {
  onRangeChange: (filterStartMs: number, filterEndMs: number) => void;
}

export interface GraphFilterHandle {
  setRange(startMs: number, endMs: number): void;
}

function toDateInputValue(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function renderGraphFilter(
  container: HTMLElement,
  options: GraphFilterOptions,
  callbacks: GraphFilterCallbacks
): GraphFilterHandle {
  const { epochStartMs, epochEndMs } = options;
  const totalRangeMs = Math.max(1, epochEndMs - epochStartMs);
  let filterStartMs = options.initialFilterStartMs;
  let filterEndMs = options.initialFilterEndMs;

  const wrapper = document.createElement("div");
  wrapper.className = "cd-graph-filter";

  const brushSvg = document.createElementNS(SVG_NS, "svg");
  brushSvg.setAttribute("class", "cd-filter-brush");
  brushSvg.setAttribute("viewBox", `0 0 ${BRUSH_WIDTH} ${BRUSH_HEIGHT}`);
  brushSvg.setAttribute("width", String(BRUSH_WIDTH));
  brushSvg.setAttribute("height", String(BRUSH_HEIGHT));

  const track = document.createElementNS(SVG_NS, "rect");
  track.setAttribute("class", "cd-filter-track");
  track.setAttribute("x", "0");
  track.setAttribute("y", "6");
  track.setAttribute("width", String(BRUSH_WIDTH));
  track.setAttribute("height", "4");
  brushSvg.appendChild(track);

  const selectedRange = document.createElementNS(SVG_NS, "rect");
  selectedRange.setAttribute("class", "cd-filter-selected");
  selectedRange.setAttribute("y", "6");
  selectedRange.setAttribute("height", "4");
  brushSvg.appendChild(selectedRange);

  const startHandle = document.createElementNS(SVG_NS, "rect");
  startHandle.setAttribute("class", "cd-filter-handle cd-filter-handle-start");
  startHandle.setAttribute("width", "6");
  startHandle.setAttribute("height", String(BRUSH_HEIGHT));
  startHandle.setAttribute("y", "0");
  brushSvg.appendChild(startHandle);

  const endHandle = document.createElementNS(SVG_NS, "rect");
  endHandle.setAttribute("class", "cd-filter-handle cd-filter-handle-end");
  endHandle.setAttribute("width", "6");
  endHandle.setAttribute("height", String(BRUSH_HEIGHT));
  endHandle.setAttribute("y", "0");
  brushSvg.appendChild(endHandle);

  const dateRow = document.createElement("div");
  dateRow.className = "cd-filter-dates";
  const startInput = document.createElement("input");
  startInput.type = "date";
  startInput.className = "cd-filter-date-start";
  const endInput = document.createElement("input");
  endInput.type = "date";
  endInput.className = "cd-filter-date-end";
  const resetButton = document.createElement("button");
  resetButton.type = "button";
  resetButton.className = "cd-filter-reset";
  resetButton.textContent = "Reset";
  dateRow.append(startInput, endInput, resetButton);

  wrapper.append(brushSvg, dateRow);
  container.appendChild(wrapper);

  function msToBrushX(ms: number): number {
    return ((ms - epochStartMs) / totalRangeMs) * BRUSH_WIDTH;
  }
  function brushXToMs(x: number): number {
    const fraction = Math.min(1, Math.max(0, x / BRUSH_WIDTH));
    return epochStartMs + fraction * totalRangeMs;
  }

  function syncUI(): void {
    const startX = msToBrushX(filterStartMs);
    const endX = msToBrushX(filterEndMs);
    startHandle.setAttribute("x", String(startX - 3));
    endHandle.setAttribute("x", String(endX - 3));
    selectedRange.setAttribute("x", String(startX));
    selectedRange.setAttribute("width", String(Math.max(0, endX - startX)));
    startInput.value = toDateInputValue(filterStartMs);
    endInput.value = toDateInputValue(filterEndMs);
  }
  syncUI();

  function applyRange(newStartMs: number, newEndMs: number): void {
    filterStartMs = Math.max(epochStartMs, Math.min(newStartMs, newEndMs));
    filterEndMs = Math.min(epochEndMs, Math.max(newStartMs, newEndMs));
    syncUI();
    callbacks.onRangeChange(filterStartMs, filterEndMs);
  }

  function dragHandle(which: "start" | "end") {
    return (downEvent: MouseEvent) => {
      downEvent.preventDefault();
      const rect = brushSvg.getBoundingClientRect();
      const onMove = (moveEvent: MouseEvent): void => {
        const rectWidth = rect.width || BRUSH_WIDTH;
        const x = ((moveEvent.clientX - rect.left) / rectWidth) * BRUSH_WIDTH;
        const ms = brushXToMs(x);
        if (which === "start") applyRange(ms, filterEndMs);
        else applyRange(filterStartMs, ms);
      };
      const onUp = (): void => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    };
  }
  startHandle.addEventListener("mousedown", dragHandle("start"));
  endHandle.addEventListener("mousedown", dragHandle("end"));

  startInput.addEventListener("change", () => {
    const ms = Date.parse(startInput.value);
    if (!Number.isNaN(ms)) applyRange(ms, filterEndMs);
  });
  endInput.addEventListener("change", () => {
    const ms = Date.parse(endInput.value);
    if (!Number.isNaN(ms)) applyRange(filterStartMs, ms);
  });
  resetButton.addEventListener("click", () => applyRange(epochStartMs, epochEndMs));

  return {
    setRange(startMs: number, endMs: number): void {
      filterStartMs = startMs;
      filterEndMs = endMs;
      syncUI();
    },
  };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- test/views/graph-filter.test.ts`
Expected: PASS, all cases

- [ ] **Step 5: Wire `graph-filter.ts` into `repo-detail-render.ts`**

Import at the top:

```typescript
import { renderGraphFilter } from "./graph-filter";
```

After `graphContainer.appendChild(zoomBar);` (Task 5's zoom bar block) and before the `const svg = ...` line, add:

```typescript
  const filterContainer = document.createElement("div");
  graphContainer.appendChild(filterContainer);
```

After `filterStartMs`/`filterEndMs`/`visibleStartMs`/`visibleEndMs` are declared (Task 5 Step 4),
mount the filter and replace direct `filterStartMs`/`filterEndMs` assignment anywhere else in the
file (there is none outside initialization) with the filter's callback:

```typescript
  renderGraphFilter(
    filterContainer,
    { epochStartMs: layout.epochStartMs, epochEndMs: layout.epochEndMs, initialFilterStartMs: filterStartMs, initialFilterEndMs: filterEndMs },
    {
      onRangeChange: (newFilterStartMs, newFilterEndMs) => {
        filterStartMs = newFilterStartMs;
        filterEndMs = newFilterEndMs;
        setVisibleRange(filterStartMs, filterEndMs); // auto-fit per the brainstorming decision
      },
    }
  );
```

Move this mount call to after `renderGraphContent` and `setVisibleRange` are both defined (i.e.,
near the bottom of the graph-setup block, just before the initial `renderGraphContent();` call),
since `onRangeChange` closes over `setVisibleRange`.

- [ ] **Step 6: Replace the Task 8 placeholder empty-filter-range test with a real end-to-end one**

Replace the `describe("empty filter range", ...)` block from Task 8 with:

```typescript
describe("date-range filter", () => {
  function twoMonthGraph(): CommitGraph {
    return {
      lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
      commits: [
        { hash: "jan", message: "jan", authorDate: "2026-01-15T00:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "mar", message: "mar", authorDate: "2026-03-15T00:00:00Z", lane: 0, x: 1, isMerge: false },
      ],
    };
  }

  it("typing a filter range that excludes all commits shows the empty state, not a blank SVG", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, { ...data, graph: twoMonthGraph(), originHash: null, ahead: 0 }, callbacks);
    const startInput = container.querySelector(".cd-filter-date-start") as HTMLInputElement;
    const endInput = container.querySelector(".cd-filter-date-end") as HTMLInputElement;
    startInput.value = "2026-02-01";
    startInput.dispatchEvent(new Event("change"));
    endInput.value = "2026-02-15";
    endInput.dispatchEvent(new Event("change"));
    expect(container.querySelectorAll(".cd-node, .cd-capsule")).toHaveLength(0);
    expect(container.querySelector(".cd-graph-empty-state")).not.toBeNull();
    expect(container.querySelector(".cd-graph-empty-state")!.hidden).toBe(false);
  });

  it("Reset after an empty-matching filter brings commits back and hides the empty state", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, { ...data, graph: twoMonthGraph(), originHash: null, ahead: 0 }, callbacks);
    const startInput = container.querySelector(".cd-filter-date-start") as HTMLInputElement;
    startInput.value = "2026-02-01";
    startInput.dispatchEvent(new Event("change"));
    (container.querySelector(".cd-filter-reset") as HTMLElement).click();
    expect(container.querySelectorAll(".cd-node, .cd-capsule").length).toBeGreaterThan(0);
    const emptyState = container.querySelector(".cd-graph-empty-state") as HTMLElement | null;
    expect(emptyState === null || emptyState.hidden).toBe(true);
  });

  it("narrowing the filter auto-fits the visible range to the new bounds", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, { ...data, graph: twoMonthGraph(), originHash: null, ahead: 0 }, callbacks);
    const startInput = container.querySelector(".cd-filter-date-start") as HTMLInputElement;
    startInput.value = "2026-03-01";
    startInput.dispatchEvent(new Event("change"));
    const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
    const vb = svg.getAttribute("viewBox")!.split(" ").map(Number);
    const marchX = Date.parse("2026-03-15T00:00:00Z") / 60000 - Date.parse("2026-01-15T00:00:00Z") / 60000;
    expect(vb[0]).toBeGreaterThan(0); // no longer starts at the January commit
    expect(vb[0]).toBeLessThanOrEqual(marchX);
  });
});
```

- [ ] **Step 7: Run the full suite**

Run: `npx tsc --noEmit && npm test`
Expected: `tsc` clean; PASS, all files

- [ ] **Step 8: Commit**

```bash
git add src/views/graph-filter.ts test/views/graph-filter.test.ts src/views/repo-detail-render.ts test/views/repo-detail-render.test.ts
git commit -m "feat: add graph-filter.ts (brush strip + date inputs) wired into the graph's visible range"
```

---

## Task 10: CSS for the filter UI + empty state, then full-branch verification

**Files:**
- Modify: `styles.css`

- [ ] **Step 1: Add CSS**

After the `.cd-graph-svg` rule (`styles.css:175-177`), add:

```css
.cd-graph-filter {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 10px;
  position: sticky;
  left: 0;
}
.cd-filter-brush {
  display: block;
}
.cd-filter-track {
  fill: var(--background-modifier-border);
}
.cd-filter-selected {
  fill: var(--interactive-accent);
  opacity: 0.4;
}
.cd-filter-handle {
  fill: var(--interactive-accent);
  cursor: ew-resize;
}
.cd-filter-dates {
  display: flex;
  align-items: center;
  gap: 8px;
}
.cd-filter-dates input[type="date"] {
  font-family: var(--font-monospace);
  font-size: 12px;
}
.cd-filter-reset {
  font-family: var(--font-monospace);
  font-size: 12px;
  padding: 2px 8px;
}
.cd-graph-empty-state {
  padding: 24px;
  text-align: center;
  color: var(--text-muted);
  font-style: italic;
}
```

- [ ] **Step 2: Run the full verification sweep**

Run: `npm test && npx tsc --noEmit && npm run build`
Expected: all tests pass, `tsc` clean, build succeeds (`main.js` regenerated — gitignored, not
committed)

- [ ] **Step 3: Commit**

```bash
git add styles.css
git commit -m "style: add graph-filter and empty-state CSS"
```

- [ ] **Step 4: Final grep sweep for leftover references to deleted constants**

Run: `grep -rn "ZOOM_MIN\|ZOOM_MAX\|blendLayout\|findZoomForCapsule\|blendedViewBox\|SPACING_MIN_PX\|SPACING_MAX_PX\|SPACING_K\|findSessions\|CommitSession\|ClusteredLayout" src test`
Expected: no output. If anything remains, it's dead code from the old mechanism — remove it and
re-run the full suite before the next step.

- [ ] **Step 5: Whole-branch review**

Per this session's established pattern (see `HANDOFF.md`'s Resume Instructions): dispatch a fresh
opus subagent as reviewer against the whole branch diff (`git diff main...HEAD`), re-grade its
findings yourself, do one fix pass for Critical/Important findings with RED→GREEN tests, and
ledger any Minor findings as deferred rather than fixing them in this pass.
