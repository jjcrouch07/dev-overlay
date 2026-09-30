# Clustered time-aware commit graph — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace fixed-index commit spacing with elapsed-time-based spacing, collapse genuine
commit bursts into per-lane session capsules, and expand those capsules back into individual,
clickable commits when the user zooms in past a threshold (and force-expand on any jump that
targets a commit hidden inside one).

**Architecture:** A new pure module (`cluster-commits.ts`) detects per-lane sessions from a
`CommitGraph`. `layout-graph.ts` is rewritten to place nodes by real elapsed time (a
clamp(min,max, k·sqrt(minutes)) formula) instead of index, and returns two full layouts —
`collapsed` (sessions replaced by one capsule node each) and `expanded` (every commit
individually positioned) — each with its own `viewBox`. `repo-detail-render.ts`'s zoom
mechanism, today a pure CSS scale over one fixed layout, gains a threshold: crossing it swaps
which of the two precomputed layouts is drawn (positions and `viewBox` both), while the
existing width/height zoom-scale keeps applying on top of whichever is active.

**Tech Stack:** TypeScript, Vitest + happy-dom (existing test setup, no new dependencies).

**Spec:** `docs/superpowers/specs/2026-09-30-clustered-time-graph-design.md`

## Global Constraints

- Spacing formula: `gapPx = clamp(SPACING_MIN_PX=40, SPACING_MAX_PX=220, SPACING_K=26 * sqrt(elapsedMinutes))`.
- Session = consecutive same-lane commits with gaps ≤ `SESSION_GAP_MINUTES=20`; collapses into a
  capsule only if the run has ≥ `MIN_CLUSTER_SIZE=3` commits.
- Capsule width is fixed: `CAPSULE_WIDTH_PX=150`, regardless of member count.
- Capsule label is a commit count only (e.g. `"5 commits"`) — never a duration.
- `ZOOM_EXPAND_THRESHOLD=2.0`. Crossing it swaps the *entire* rendered layout (positions +
  `viewBox`), not just the CSS zoom scale. Expansion is global — every capsule in the graph
  flips at once, never per-viewport or per-capsule.
- A jump (`jumpToCommitHash`, worktree-row click, `scrollToHash`) targeting a hash inside a
  still-collapsed capsule force-expands the whole graph (raises `zoom` to at least the
  threshold) before scrolling/flashing the real commit.
- `build-graph.ts`'s lane-assignment algorithm and `GraphCommit`/`GraphLane` shapes are
  untouched. `GraphCommit.x` stays in the type (unused by the new layout, not removed) — no
  changes to `build-graph.ts` or its tests in this plan.

## Review Focus

- **Zoom exactly at the threshold boundary** — `zoom === ZOOM_EXPAND_THRESHOLD` must count as
  expanded (`>=`, not `>`), or a user landing exactly on 2.0× sees capsules instead of commits.
- **A session whose last member is the branch's own merge commit** — the merge curve must
  originate from the capsule's right edge, not from a commit that no longer has its own node in
  collapsed mode.
- **`jumpToCommitHash` called while already expanded** — must not toggle back to collapsed or
  throw when the target commit already has its own node.
- **A repo with no sessions anywhere** (every gap either too short to cluster or too sparse) —
  `collapsed` and `expanded` layouts must be structurally identical, so existing small-repo
  behavior doesn't regress now that spacing itself has changed.
- **GitHub status aggregation with mixed member statuses** — a session with one failing and one
  passing commit must show `failing` (worst-of), and a PR head buried in the *middle* of a
  session (not first or last member) must still surface its pill on the capsule.

---

### Task 1: Session detection (`cluster-commits.ts`)

**Files:**
- Create: `src/graph/cluster-commits.ts`
- Test: `test/graph/cluster-commits.test.ts`

**Interfaces:**
- Consumes: `CommitGraph`, `GraphCommit` from `src/types.ts` (existing, unchanged).
- Produces: `SESSION_GAP_MINUTES: number`, `MIN_CLUSTER_SIZE: number`,
  `CommitSession { laneIndex: number; hashes: string[] }`, `findSessions(graph: CommitGraph): CommitSession[]`
  — consumed by Task 2's `layout-graph.ts`.

- [ ] **Step 1: Write the failing tests**

```typescript
// test/graph/cluster-commits.test.ts
import { describe, it, expect } from "vitest";
import { findSessions, SESSION_GAP_MINUTES, MIN_CLUSTER_SIZE } from "../../src/graph/cluster-commits";
import type { CommitGraph, GraphCommit } from "../../src/types";

function commit(hash: string, lane: number, isoDate: string): GraphCommit {
  return { hash, message: hash, authorDate: isoDate, lane, x: 0, isMerge: false };
}

describe("findSessions", () => {
  it("collapses a dense burst on one lane into a single session", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("a", 0, "2026-01-01T09:00:00Z"),
        commit("b", 0, "2026-01-01T09:05:00Z"),
        commit("c", 0, "2026-01-01T09:10:00Z"),
      ],
    };
    const sessions = findSessions(graph);
    expect(sessions).toEqual([{ laneIndex: 0, hashes: ["a", "b", "c"] }]);
  });

  it("does not merge commits farther apart than SESSION_GAP_MINUTES", () => {
    expect(SESSION_GAP_MINUTES).toBe(20);
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("a", 0, "2026-01-01T09:00:00Z"),
        commit("b", 0, "2026-01-01T09:05:00Z"),
        commit("c", 0, "2026-01-01T09:10:00Z"),
        // 30 minutes after c — starts a new run, and this run only has 2 members
        commit("d", 0, "2026-01-01T09:40:00Z"),
        commit("e", 0, "2026-01-01T09:45:00Z"),
      ],
    };
    const sessions = findSessions(graph);
    expect(sessions).toEqual([{ laneIndex: 0, hashes: ["a", "b", "c"] }]);
  });

  it("drops a run shorter than MIN_CLUSTER_SIZE", () => {
    expect(MIN_CLUSTER_SIZE).toBe(3);
    const graph: CommitGraph = {
      lanes: [],
      commits: [commit("a", 0, "2026-01-01T09:00:00Z"), commit("b", 0, "2026-01-01T09:05:00Z")],
    };
    expect(findSessions(graph)).toEqual([]);
  });

  it("keeps sessions independent per lane even when their timestamps overlap", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("t1", 0, "2026-01-01T09:00:00Z"),
        commit("t2", 0, "2026-01-01T09:05:00Z"),
        commit("t3", 0, "2026-01-01T09:10:00Z"),
        commit("f1", 1, "2026-01-01T09:01:00Z"),
        commit("f2", 1, "2026-01-01T09:06:00Z"),
        commit("f3", 1, "2026-01-01T09:11:00Z"),
      ],
    };
    const sessions = findSessions(graph);
    expect(sessions).toHaveLength(2);
    expect(sessions.find((s) => s.laneIndex === 0)?.hashes).toEqual(["t1", "t2", "t3"]);
    expect(sessions.find((s) => s.laneIndex === 1)?.hashes).toEqual(["f1", "f2", "f3"]);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/graph/cluster-commits.test.ts`
Expected: FAIL — `Cannot find module '../../src/graph/cluster-commits'`

- [ ] **Step 3: Implement `cluster-commits.ts`**

```typescript
// src/graph/cluster-commits.ts
import type { CommitGraph, GraphCommit } from "../types";

export const SESSION_GAP_MINUTES = 20;
export const MIN_CLUSTER_SIZE = 3;

export interface CommitSession {
  laneIndex: number;
  hashes: string[]; // chronological, oldest first
}

export function findSessions(graph: CommitGraph): CommitSession[] {
  const byLane = new Map<number, GraphCommit[]>();
  for (const commit of graph.commits) {
    if (!byLane.has(commit.lane)) byLane.set(commit.lane, []);
    byLane.get(commit.lane)!.push(commit);
  }

  const sessions: CommitSession[] = [];
  for (const [laneIndex, laneCommits] of byLane) {
    const sorted = [...laneCommits].sort(
      (a, b) => Date.parse(a.authorDate) - Date.parse(b.authorDate)
    );
    let run: string[] = [];
    const flush = (): void => {
      if (run.length >= MIN_CLUSTER_SIZE) sessions.push({ laneIndex, hashes: run });
      run = [];
    };
    for (let i = 0; i < sorted.length; i++) {
      if (i === 0) {
        run = [sorted[i].hash];
        continue;
      }
      const gapMinutes =
        (Date.parse(sorted[i].authorDate) - Date.parse(sorted[i - 1].authorDate)) / 60000;
      if (gapMinutes <= SESSION_GAP_MINUTES) {
        run.push(sorted[i].hash);
      } else {
        flush();
        run = [sorted[i].hash];
      }
    }
    flush();
  }
  return sessions;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run test/graph/cluster-commits.test.ts`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add src/graph/cluster-commits.ts test/graph/cluster-commits.test.ts
git commit -m "feat: detect per-lane commit sessions for graph clustering"
```

---

### Task 2: Time-scale layout with capsules (`layout-graph.ts` rewrite)

**Files:**
- Modify: `src/graph/layout-graph.ts` (full rewrite)
- Modify: `src/views/repo-detail-render.ts:210-227` (wire the new API, no capsule UI yet)
- Test: `test/graph/layout-graph.test.ts` (full rewrite)

**Interfaces:**
- Consumes: `findSessions` from Task 1; `CommitGraph`, `GraphCommit` from `src/types.ts`.
- Produces (consumed by Task 3 onward):
  `SPACING_MIN_PX=40, SPACING_MAX_PX=220, SPACING_K=26, CAPSULE_WIDTH_PX=150, ZOOM_EXPAND_THRESHOLD=2.0`;
  `LaidOutCommit { ...GraphCommit; kind: "commit"; px: number; py: number }`;
  `LaidOutCapsule { kind: "capsule"; laneIndex: number; hashes: string[]; count: number; px: number; py: number; width: number }`;
  `LaidOutNode = LaidOutCommit | LaidOutCapsule`;
  `ViewBox { minX: number; minY: number; width: number; height: number }`;
  `GraphLayout { nodes: LaidOutNode[]; viewBox: ViewBox }`;
  `ClusteredLayout { collapsed: GraphLayout; expanded: GraphLayout }`;
  `layoutGraph(graph: CommitGraph): ClusteredLayout`.

- [ ] **Step 1: Write the failing tests (full replacement of the old file)**

```typescript
// test/graph/layout-graph.test.ts
import { describe, it, expect } from "vitest";
import { layoutGraph, ZOOM_EXPAND_THRESHOLD, CAPSULE_WIDTH_PX } from "../../src/graph/layout-graph";
import type { CommitGraph, GraphCommit } from "../../src/types";
import type { LaidOutCommit, LaidOutCapsule } from "../../src/graph/layout-graph";

function commit(hash: string, lane: number, isoDate: string): GraphCommit {
  return { hash, message: hash, authorDate: isoDate, lane, x: 0, isMerge: false };
}

describe("layoutGraph", () => {
  it("places lane 0 on the baseline, odd lanes above it, even lanes below it", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("a", 0, "2026-01-01T00:00:00Z"),
        commit("b", 1, "2026-01-01T00:00:00Z"),
        commit("c", 2, "2026-01-01T00:00:00Z"),
      ],
    };
    const { expanded } = layoutGraph(graph);
    const byHash = new Map(expanded.nodes.map((n) => [(n as LaidOutCommit).hash, n]));
    const baseline = byHash.get("a")!.py;
    expect(byHash.get("b")!.py).toBeLessThan(baseline);
    expect(byHash.get("c")!.py).toBeGreaterThan(baseline);
  });

  it("spaces two commits further apart in time further apart on the x axis, up to the clamp", () => {
    const closeGraph: CommitGraph = {
      lanes: [],
      commits: [commit("a", 0, "2026-01-01T09:00:00Z"), commit("b", 0, "2026-01-01T09:01:00Z")],
    };
    const farGraph: CommitGraph = {
      lanes: [],
      commits: [commit("a", 0, "2026-01-01T09:00:00Z"), commit("b", 0, "2026-02-01T09:00:00Z")],
    };
    const closeGap =
      (layoutGraph(closeGraph).expanded.nodes[1] as LaidOutCommit).px -
      (layoutGraph(closeGraph).expanded.nodes[0] as LaidOutCommit).px;
    const farGap =
      (layoutGraph(farGraph).expanded.nodes[1] as LaidOutCommit).px -
      (layoutGraph(farGraph).expanded.nodes[0] as LaidOutCommit).px;
    expect(farGap).toBeGreaterThan(closeGap);
    expect(closeGap).toBe(40); // SPACING_MIN_PX clamp
    expect(farGap).toBe(220); // SPACING_MAX_PX clamp
  });

  it("collapses a qualifying session into one capsule in the collapsed layout, but not in expanded", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("a", 0, "2026-01-01T09:00:00Z"),
        commit("b", 0, "2026-01-01T09:05:00Z"),
        commit("c", 0, "2026-01-01T09:10:00Z"),
      ],
    };
    const { collapsed, expanded } = layoutGraph(graph);
    expect(collapsed.nodes).toHaveLength(1);
    const capsule = collapsed.nodes[0] as LaidOutCapsule;
    expect(capsule.kind).toBe("capsule");
    expect(capsule.count).toBe(3);
    expect(capsule.width).toBe(CAPSULE_WIDTH_PX);
    expect(capsule.hashes).toEqual(["a", "b", "c"]);
    expect(expanded.nodes).toHaveLength(3);
    expect(expanded.nodes.every((n) => n.kind === "commit")).toBe(true);
  });

  it("produces an identical collapsed and expanded layout when there are no sessions", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [commit("a", 0, "2026-01-01T09:00:00Z"), commit("b", 0, "2026-03-01T09:00:00Z")],
    };
    const { collapsed, expanded } = layoutGraph(graph);
    expect(collapsed).toEqual(expanded);
  });

  it("every node fits within its own layout's viewBox", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("a", 0, "2026-01-01T09:00:00Z"),
        commit("b", 0, "2026-01-01T09:05:00Z"),
        commit("c", 0, "2026-01-01T09:10:00Z"),
        commit("d", 0, "2026-03-01T09:00:00Z"),
      ],
    };
    const { collapsed } = layoutGraph(graph);
    const { minX, minY, width, height } = collapsed.viewBox;
    for (const node of collapsed.nodes) {
      const rightEdge = node.kind === "capsule" ? node.px + node.width : node.px;
      expect(node.px).toBeGreaterThanOrEqual(minX);
      expect(rightEdge).toBeLessThanOrEqual(minX + width);
      expect(node.py).toBeGreaterThanOrEqual(minY);
      expect(node.py).toBeLessThanOrEqual(minY + height);
    }
  });

  it("exports the zoom-expand threshold used by the render layer", () => {
    expect(ZOOM_EXPAND_THRESHOLD).toBe(2.0);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/graph/layout-graph.test.ts`
Expected: FAIL — old `layoutGraph` returns a flat array, not `{ collapsed, expanded }`; missing exports.

- [ ] **Step 3: Rewrite `layout-graph.ts`**

```typescript
// src/graph/layout-graph.ts
import type { CommitGraph, GraphCommit } from "../types";
import { findSessions, type CommitSession } from "./cluster-commits";

export const SPACING_MIN_PX = 40;
export const SPACING_MAX_PX = 220;
export const SPACING_K = 26;
export const CAPSULE_WIDTH_PX = 150;
export const ZOOM_EXPAND_THRESHOLD = 2.0;

const BASELINE_Y = 110;
const LANE_HEIGHT = 70;
const VIEWBOX_MARGIN = 30;
const LABEL_HEIGHT = 40; // room for the message + meta text below each node

export interface LaidOutCommit extends GraphCommit {
  kind: "commit";
  px: number;
  py: number;
}

export interface LaidOutCapsule {
  kind: "capsule";
  laneIndex: number;
  hashes: string[]; // chronological, oldest first
  count: number;
  px: number; // left edge
  py: number;
  width: number;
}

export type LaidOutNode = LaidOutCommit | LaidOutCapsule;

export interface ViewBox {
  minX: number;
  minY: number;
  width: number;
  height: number;
}

export interface GraphLayout {
  nodes: LaidOutNode[];
  viewBox: ViewBox;
}

export interface ClusteredLayout {
  collapsed: GraphLayout;
  expanded: GraphLayout;
}

function laneY(laneIndex: number): number {
  const laneGroup = Math.ceil(laneIndex / 2);
  const direction = laneIndex === 0 ? 0 : laneIndex % 2 === 1 ? -1 : 1;
  return BASELINE_Y + direction * laneGroup * LANE_HEIGHT;
}

function gapPxFor(gapMinutes: number): number {
  const raw = SPACING_K * Math.sqrt(Math.max(0, gapMinutes));
  return Math.min(SPACING_MAX_PX, Math.max(SPACING_MIN_PX, raw));
}

interface CommitUnit {
  type: "commit";
  commit: GraphCommit;
  startMs: number;
}
interface CapsuleUnit {
  type: "capsule";
  laneIndex: number;
  hashes: string[];
  startMs: number;
  endMs: number;
}
type Unit = CommitUnit | CapsuleUnit;

function buildLayout(graph: CommitGraph, sessions: CommitSession[]): GraphLayout {
  const byHash = new Map(graph.commits.map((c) => [c.hash, c]));
  const sessionByHash = new Map<string, CommitSession>();
  for (const session of sessions) {
    for (const hash of session.hashes) sessionByHash.set(hash, session);
  }

  const units: Unit[] = [];
  const placedSessions = new Set<CommitSession>();
  for (const commit of graph.commits) {
    const session = sessionByHash.get(commit.hash);
    if (!session) {
      units.push({ type: "commit", commit, startMs: Date.parse(commit.authorDate) });
      continue;
    }
    if (placedSessions.has(session)) continue; // a later member of an already-placed session
    placedSessions.add(session);
    const memberDates = session.hashes.map((h) => Date.parse(byHash.get(h)!.authorDate));
    units.push({
      type: "capsule",
      laneIndex: session.laneIndex,
      hashes: session.hashes,
      startMs: Math.min(...memberDates),
      endMs: Math.max(...memberDates),
    });
  }
  units.sort((a, b) => a.startMs - b.startMs);

  const nodes: LaidOutNode[] = [];
  let cursorPx = 0;
  let prevEndMs: number | null = null;
  for (const unit of units) {
    if (prevEndMs !== null) {
      cursorPx += gapPxFor((unit.startMs - prevEndMs) / 60000);
    }
    if (unit.type === "commit") {
      nodes.push({ ...unit.commit, kind: "commit", px: cursorPx, py: laneY(unit.commit.lane) });
      prevEndMs = unit.startMs;
    } else {
      nodes.push({
        kind: "capsule",
        laneIndex: unit.laneIndex,
        hashes: unit.hashes,
        count: unit.hashes.length,
        px: cursorPx,
        py: laneY(unit.laneIndex),
        width: CAPSULE_WIDTH_PX,
      });
      cursorPx += CAPSULE_WIDTH_PX;
      prevEndMs = unit.endMs;
    }
  }

  const rightEdges = nodes.map((n) => (n.kind === "capsule" ? n.px + n.width : n.px));
  const xs = nodes.map((n) => n.px);
  const ys = nodes.map((n) => n.py);
  const minX = (xs.length ? Math.min(...xs) : 0) - VIEWBOX_MARGIN;
  const maxX = (rightEdges.length ? Math.max(...rightEdges) : 0) + VIEWBOX_MARGIN;
  const minY = (ys.length ? Math.min(...ys) : 0) - VIEWBOX_MARGIN;
  const maxY = (ys.length ? Math.max(...ys) : 0) + VIEWBOX_MARGIN + LABEL_HEIGHT;

  return { nodes, viewBox: { minX, minY, width: maxX - minX, height: maxY - minY } };
}

export function layoutGraph(graph: CommitGraph): ClusteredLayout {
  const sessions = findSessions(graph);
  return {
    collapsed: buildLayout(graph, sessions),
    expanded: buildLayout(graph, []),
  };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run test/graph/layout-graph.test.ts`
Expected: PASS (6 tests)

- [ ] **Step 5: Wire `repo-detail-render.ts` to the new API (no capsule UI yet — expanded-only for now)**

Replace `src/views/repo-detail-render.ts:210-227` (the `layoutGraph` call and the manual
viewBox/width/height computation) with:

```typescript
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "cd-graph-svg");
  const layout = layoutGraph(data.graph);
  const laidOut = layout.expanded.nodes.filter(
    (n): n is LaidOutCommit => n.kind === "commit"
  );

  const NODE_RADIUS = 6;
  const { minX, minY, width: baseWidth, height: baseHeight } = layout.expanded.viewBox;
  svg.setAttribute("viewBox", `${minX} ${minY} ${baseWidth} ${baseHeight}`);
  svg.setAttribute("width", String(baseWidth));
  svg.setAttribute("height", String(baseHeight));
```

Add `LaidOutCommit` to the existing `import { layoutGraph } from "../graph/layout-graph";` line
(becomes `import { layoutGraph, type LaidOutCommit } from "../graph/layout-graph";`). Every other
reference to `laidOut` later in the file (`byLane`, edge drawing, node drawing, `originCommit`,
`jumpToCommitHash`) is unchanged — `LaidOutCommit` still carries every field (`px`, `py`, `hash`,
`lane`, `message`, `authorDate`, `isMerge`) the rest of the file already reads.

- [ ] **Step 6: Run the full test suite to confirm no regression**

Run: `npx vitest run`
Expected: PASS — all existing `repo-detail-render.test.ts` tests still pass unchanged (the
fixture graph in that file has only 2 commits, below `MIN_CLUSTER_SIZE`, so `collapsed` and
`expanded` are identical for it; spacing values changed but no test asserts exact old pixel
values).

- [ ] **Step 7: Run `tsc` to confirm no type errors**

Run: `npx tsc --noEmit`
Expected: no output

- [ ] **Step 8: Commit**

```bash
git add src/graph/layout-graph.ts test/graph/layout-graph.test.ts src/views/repo-detail-render.ts
git commit -m "feat: time-scale commit spacing with collapsed/expanded layouts"
```

---

### Task 3: Capsule rendering + zoom-threshold layout swap

**Files:**
- Modify: `src/views/repo-detail-render.ts`
- Modify: `styles.css` (capsule visual styles — not test-covered, verified manually per this
  repo's established CSS pattern)
- Test: `test/views/repo-detail-render.test.ts`

**Interfaces:**
- Consumes: `GraphLayout`, `LaidOutNode`, `LaidOutCapsule`, `LaidOutCommit`,
  `ZOOM_EXPAND_THRESHOLD` from Task 2's `layout-graph.ts`.
- Produces: capsule DOM nodes with class `cd-capsule cd-lane-{laneIndex}` and a child
  `<text class="cd-capsule-label">` reading `"{count} commits"`; the graph swaps between
  `layout.collapsed` and `layout.expanded` when `zoom` crosses `ZOOM_EXPAND_THRESHOLD`.

- [ ] **Step 1: Write the failing tests**

Add to `test/views/repo-detail-render.test.ts` (a new `describe` block; keep the existing
`graph`/`data` fixtures at the top of the file as-is):

```typescript
describe("session clustering + zoom expand", () => {
  const sessionGraph: CommitGraph = {
    lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
    commits: [
      { hash: "a", message: "a", authorDate: "2026-01-01T09:00:00Z", lane: 0, x: 0, isMerge: false },
      { hash: "b", message: "b", authorDate: "2026-01-01T09:05:00Z", lane: 0, x: 1, isMerge: false },
      { hash: "c", message: "c", authorDate: "2026-01-01T09:10:00Z", lane: 0, x: 2, isMerge: false },
    ],
  };

  function renderSession() {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: sessionGraph, originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    return container;
  }

  it("renders a session as one capsule labeled with a count only, no individual commit nodes", () => {
    const container = renderSession();
    const capsules = container.querySelectorAll(".cd-capsule");
    expect(capsules).toHaveLength(1);
    expect(capsules[0].querySelector(".cd-capsule-label")?.textContent).toBe("3 commits");
    expect(container.querySelectorAll(".cd-node")).toHaveLength(0);
  });

  it("expands the capsule into individual commit nodes once zoom crosses the threshold", () => {
    const container = renderSession();
    const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
    // ZOOM_STEP is 0.2, starting at 1 — 5 clicks lands exactly at 2.0 (ZOOM_EXPAND_THRESHOLD)
    for (let i = 0; i < 5; i++) zoomIn.click();
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(0);
    expect(container.querySelectorAll(".cd-node")).toHaveLength(3);
  });

  it("re-collapses back into a capsule when zooming back out below the threshold", () => {
    const container = renderSession();
    const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
    const zoomOut = container.querySelector(".cd-zoom-out") as HTMLElement;
    for (let i = 0; i < 5; i++) zoomIn.click();
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(0);
    zoomOut.click();
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(1);
    expect(container.querySelectorAll(".cd-node")).toHaveLength(0);
  });

  it("draws a branch-off curve into a capsule's left edge and a merge-back curve from its right edge", () => {
    const multiLaneSessionGraph: CommitGraph = {
      lanes: [
        { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null },
        { index: 1, branchName: "feature", merged: true, branchPointHash: "root", mergeCommitHash: "merge" },
      ],
      commits: [
        { hash: "root", message: "root", authorDate: "2026-01-01T08:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "f1", message: "f1", authorDate: "2026-01-01T09:00:00Z", lane: 1, x: 1, isMerge: false },
        { hash: "f2", message: "f2", authorDate: "2026-01-01T09:05:00Z", lane: 1, x: 2, isMerge: false },
        { hash: "f3", message: "f3", authorDate: "2026-01-01T09:10:00Z", lane: 1, x: 3, isMerge: false },
        { hash: "merge", message: "merge", authorDate: "2026-01-01T10:00:00Z", lane: 0, x: 4, isMerge: true },
      ],
    };
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: multiLaneSessionGraph, originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    const capsule = container.querySelector(".cd-capsule") as SVGGraphicsElement;
    const capsuleX = Number(capsule.getAttribute("x"));
    const capsuleWidth = Number(capsule.getAttribute("width"));
    const branchEdge = container.querySelector(".cd-branch-edge") as SVGPathElement;
    const mergeEdge = container.querySelector(".cd-merge-edge") as SVGPathElement;
    // branch-off curve ends at the capsule's left edge
    expect(branchEdge.getAttribute("d")).toContain(`${capsuleX} `);
    // merge-back curve starts at the capsule's right edge
    expect(mergeEdge.getAttribute("d")).toContain(`${capsuleX + capsuleWidth} `);
  });

  it("resolves a branch point and merge commit that are themselves inside a trunk capsule to that capsule's edges", () => {
    // trunk's own burst (x1, x2, x3) collapses into one capsule; x3 is both the last
    // member of that session AND the commit the feature branch merges back into.
    const trunkBurstGraph: CommitGraph = {
      lanes: [
        { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null },
        { index: 1, branchName: "feature", merged: true, branchPointHash: "x1", mergeCommitHash: "x3" },
      ],
      commits: [
        { hash: "x1", message: "x1", authorDate: "2026-01-01T09:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "f1", message: "f1", authorDate: "2026-01-01T09:02:00Z", lane: 1, x: 1, isMerge: false },
        { hash: "x2", message: "x2", authorDate: "2026-01-01T09:05:00Z", lane: 0, x: 2, isMerge: false },
        { hash: "x3", message: "x3", authorDate: "2026-01-01T09:10:00Z", lane: 0, x: 3, isMerge: true },
      ],
    };
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: trunkBurstGraph, originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    const capsule = container.querySelector(".cd-capsule") as SVGGraphicsElement;
    expect(capsule).not.toBeNull(); // x1, x2, x3 collapsed into trunk's own capsule
    const capsuleX = Number(capsule.getAttribute("x"));
    const capsuleWidth = Number(capsule.getAttribute("width"));
    const branchEdge = container.querySelector(".cd-branch-edge") as SVGPathElement;
    const mergeEdge = container.querySelector(".cd-merge-edge") as SVGPathElement;
    // x1 (branch point) is hidden inside the capsule — branch-off sources from its right edge
    expect(branchEdge.getAttribute("d")).toContain(`M ${capsuleX + capsuleWidth} `);
    // x3 (merge commit) is hidden inside the same capsule — merge-back targets its left edge
    expect(mergeEdge.getAttribute("d")).toContain(`${capsuleX} `);
    expect(container.querySelectorAll(".cd-node")).toHaveLength(1); // only f1 has its own node
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/views/repo-detail-render.test.ts`
Expected: FAIL — no `.cd-capsule` elements exist yet; zoom doesn't swap layouts.

- [ ] **Step 3: Restructure the drawing code into a redrawable function**

Replace `src/views/repo-detail-render.ts:210-283` (SVG setup, `layoutGraph` call, zoom state
and `applyZoom`) with:

```typescript
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "cd-graph-svg");
  const layout = layoutGraph(data.graph);

  const NODE_RADIUS = 6;
  const CAPSULE_HEIGHT = 28;
  const ZOOM_STEP = 0.2;
  const ZOOM_MIN = 0.4;
  const ZOOM_MAX = 3;
  let zoom = 1;
  let usingExpanded = zoom >= ZOOM_EXPAND_THRESHOLD;

  function activeLayout(): GraphLayout {
    return usingExpanded ? layout.expanded : layout.collapsed;
  }

  function setSvgSize(): void {
    const vb = activeLayout().viewBox;
    svg.setAttribute("viewBox", `${vb.minX} ${vb.minY} ${vb.width} ${vb.height}`);
    svg.setAttribute("width", String(vb.width * zoom));
    svg.setAttribute("height", String(vb.height * zoom));
  }

  function applyZoom(): void {
    const wasExpanded = usingExpanded;
    usingExpanded = zoom >= ZOOM_EXPAND_THRESHOLD;
    if (usingExpanded !== wasExpanded) {
      renderGraphContent();
    } else {
      setSvgSize();
    }
  }
  zoomInButton.addEventListener("click", () => {
    zoom = Math.min(ZOOM_MAX, zoom + ZOOM_STEP);
    applyZoom();
  });
  zoomOutButton.addEventListener("click", () => {
    zoom = Math.max(ZOOM_MIN, zoom - ZOOM_STEP);
    applyZoom();
  });
  zoomResetButton.addEventListener("click", () => {
    zoom = 1;
    applyZoom();
  });
```

(This drops the old `baseWidth`/`baseHeight`/`xs`/`ys`/`minX`/`maxX`/`minY`/`maxY`/`PADDING`/
`LABEL_HEIGHT` block entirely — that math now lives in `layout-graph.ts`'s `buildLayout`. Also
remove the now-redundant `import { layoutGraph, type LaidOutCommit } from "../graph/layout-graph"`
line's old shape and replace with:
`import { layoutGraph, ZOOM_EXPAND_THRESHOLD, type LaidOutCommit, type LaidOutCapsule, type GraphLayout } from "../graph/layout-graph";`)

Update the trackpad-pinch wheel handler (originally at what is now further down the file) to
call `applyZoom()` after clamping `zoom`, exactly as the button handlers do — it already does
(`zoom = Math.min(...); applyZoom();`), so no further change needed there beyond `applyZoom`
now being the smarter function defined above.

The existing `jumpToCommitHash` function sits between this block and `drawEdge`/`drawCurve` and
references two identifiers this step just removed (`laidOut`, the old flat array; `minX`, the
old bare local). Update its two broken lines so the file keeps compiling — this step only makes
it valid against the new API, **not** force-expand-aware yet (that's Task 4):

```typescript
  function jumpToCommitHash(hash: string): void {
    const target = activeLayout().nodes.find(
      (n): n is LaidOutCommit => n.kind === "commit" && n.hash === hash
    );
    if (!target) return;
    const targetScrollLeft = (target.px - activeLayout().viewBox.minX) * zoom - graphContainer.clientWidth / 2;
    graphContainer.scrollLeft = Math.max(0, targetScrollLeft);

    const flash = document.createElementNS(SVG_NS, "circle");
    flash.setAttribute("cx", String(target.px));
    flash.setAttribute("cy", String(target.py));
    flash.setAttribute("r", String(NODE_RADIUS));
    flash.setAttribute("class", "cd-node-jump-flash");
    flash.addEventListener("animationend", () => flash.remove());
    svg.appendChild(flash);
  }
```

(A hash inside a still-collapsed capsule simply won't be found by this version — the jump
silently no-ops for it, same as the existing "commit not present in the visible graph" case.
Task 4 adds the force-expand branch on top of this.)

- [ ] **Step 4: Add a capsule-aware edge-point resolver**

Directly below `drawCurve` (existing function, unchanged), add:

```typescript
  function capsuleContaining(hash: string, capsules: LaidOutCapsule[]): LaidOutCapsule | undefined {
    return capsules.find((c) => c.hashes.includes(hash));
  }

  // Resolves a commit hash to a drawable point for an edge endpoint. `edge` picks which side of
  // a capsule to use when the hash is hidden inside one: "right" for a point flow exits from
  // (already happened — a branch point, a branch's own last commit), "left" for a point flow
  // enters (a branch's first commit, a merge target). Ignored for a plain commit node.
  function resolveEdgePoint(
    hash: string,
    commitsByHash: Map<string, LaidOutCommit>,
    capsules: LaidOutCapsule[],
    edge: "left" | "right" | "center"
  ): { px: number; py: number } | undefined {
    const commit = commitsByHash.get(hash);
    if (commit) return { px: commit.px, py: commit.py };
    const capsule = capsuleContaining(hash, capsules);
    if (!capsule) return undefined;
    const px =
      edge === "left" ? capsule.px : edge === "right" ? capsule.px + capsule.width : capsule.px + capsule.width / 2;
    return { px, py: capsule.py };
  }
```

- [ ] **Step 5: Wrap all remaining drawing (edges, nodes, origin tick) in `renderGraphContent()`, called on initial render and on every threshold crossing**

Replace everything from the current `const byLane = new Map...` line through the origin-tick
block (originally lines 317–452) with a single function definition, then a call to it:

```typescript
  function renderGraphContent(): void {
    setSvgSize();
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    const { nodes } = activeLayout();
    const commitNodes = nodes.filter((n): n is LaidOutCommit => n.kind === "commit");
    const capsuleNodes = nodes.filter((n): n is LaidOutCapsule => n.kind === "capsule");
    const commitsByHash = new Map(commitNodes.map((c) => [c.hash, c]));

    function laneOf(n: LaidOutCommit | LaidOutCapsule): number {
      return n.kind === "commit" ? n.lane : n.laneIndex;
    }
    const byLane = new Map<number, (LaidOutCommit | LaidOutCapsule)[]>();
    for (const n of [...commitNodes, ...capsuleNodes]) {
      const lane = laneOf(n);
      if (!byLane.has(lane)) byLane.set(lane, []);
      byLane.get(lane)!.push(n);
    }
    for (const laneItems of byLane.values()) laneItems.sort((a, b) => a.px - b.px);

    // edges within each lane, oldest to newest — capsule ends use their edge, not their center
    for (const [laneIndex, laneItems] of byLane) {
      for (let i = 1; i < laneItems.length; i++) {
        const from = laneItems[i - 1];
        const to = laneItems[i];
        const fromPoint = { px: from.kind === "capsule" ? from.px + from.width : from.px, py: from.py };
        // entering a capsule always uses its left edge, which is just `to.px` either way
        const toPoint = { px: to.px, py: to.py };
        drawEdge(fromPoint, toPoint, `cd-edge cd-lane-${laneIndex}`);
      }
    }

    // branch-off and merge-back edges connecting a lane to its parent lane
    for (const lane of data.graph.lanes) {
      if (lane.index === 0) continue;
      const laneItems = byLane.get(lane.index);
      if (!laneItems || laneItems.length === 0) continue;
      const first = laneItems[0];
      const last = laneItems[laneItems.length - 1];
      const firstEntry = { px: first.px, py: first.py }; // entering a capsule uses its left edge (= px) either way
      const lastExit = { px: last.kind === "capsule" ? last.px + last.width : last.px, py: last.py };

      if (lane.branchPointHash) {
        const branchPoint = resolveEdgePoint(lane.branchPointHash, commitsByHash, capsuleNodes, "right");
        if (branchPoint) drawCurve(branchPoint, firstEntry, `cd-branch-edge cd-lane-${lane.index}`);
      }
      if (lane.merged && lane.mergeCommitHash) {
        const mergeCommit = resolveEdgePoint(lane.mergeCommitHash, commitsByHash, capsuleNodes, "left");
        if (mergeCommit) drawCurve(lastExit, mergeCommit, `cd-merge-edge cd-lane-${lane.index}`);
      }
    }

    let originPoint: { px: number; py: number } | undefined;
    if (data.originHash) {
      originPoint = resolveEdgePoint(data.originHash, commitsByHash, capsuleNodes, "right");
    }
    if (originPoint && data.ahead > 0) {
      const trunkItems = byLane.get(0) ?? [];
      const trunkTip = trunkItems[trunkItems.length - 1];
      if (trunkTip) {
        const trunkTipHash = trunkTip.kind === "commit" ? trunkTip.hash : undefined;
        // the trunk's current tip is its rightmost point — a capsule's right edge, not its left
        const tipPoint = { px: trunkTip.kind === "capsule" ? trunkTip.px + trunkTip.width : trunkTip.px, py: trunkTip.py };
        if (trunkTipHash !== data.originHash) drawEdge(originPoint, tipPoint, "cd-ahead-edge");
      }
    }

    const MAX_MESSAGE_CHARS = 20;

    for (const commit of commitNodes) {
      const isWorktreeTip = worktreeTipsByHash.has(commit.hash);
      const nodeClass = commit.isMerge
        ? `cd-node cd-node-merge cd-lane-${commit.lane}`
        : `cd-node cd-lane-${commit.lane}`;

      let nodeEl: SVGElement;
      if (isWorktreeTip) {
        const side = NODE_RADIUS * 2.2;
        const rect = document.createElementNS(SVG_NS, "rect");
        rect.setAttribute("x", String(commit.px - side / 2));
        rect.setAttribute("y", String(commit.py - side / 2));
        rect.setAttribute("width", String(side));
        rect.setAttribute("height", String(side));
        rect.setAttribute("transform", `rotate(45 ${commit.px} ${commit.py})`);
        nodeEl = rect;
      } else {
        const circle = document.createElementNS(SVG_NS, "circle");
        circle.setAttribute("cx", String(commit.px));
        circle.setAttribute("cy", String(commit.py));
        circle.setAttribute("r", String(NODE_RADIUS));
        nodeEl = circle;
      }
      nodeEl.setAttribute("class", nodeClass);
      nodeEl.dataset.hash = commit.hash;
      nodeEl.addEventListener("mouseenter", (event) => showTooltip(event as MouseEvent, commit.message));
      nodeEl.addEventListener("mousemove", (event) => showTooltip(event as MouseEvent, commit.message));
      nodeEl.addEventListener("mouseleave", hideTooltip);
      svg.appendChild(nodeEl);

      const messageText = document.createElementNS(SVG_NS, "text");
      messageText.setAttribute("class", "cd-node-message");
      messageText.setAttribute("x", String(commit.px));
      messageText.setAttribute("y", String(commit.py + NODE_RADIUS + 16));
      messageText.setAttribute("text-anchor", "middle");
      messageText.textContent = truncate(commit.message, MAX_MESSAGE_CHARS);
      messageText.addEventListener("mouseenter", (event) => showTooltip(event, commit.message));
      messageText.addEventListener("mousemove", (event) => showTooltip(event, commit.message));
      messageText.addEventListener("mouseleave", hideTooltip);
      svg.appendChild(messageText);

      const metaText = document.createElementNS(SVG_NS, "text");
      metaText.setAttribute("class", "cd-node-meta");
      metaText.setAttribute("x", String(commit.px));
      metaText.setAttribute("y", String(commit.py + NODE_RADIUS + 30));
      metaText.setAttribute("text-anchor", "middle");
      metaText.textContent = `${formatRelativeTime(commit.authorDate, now)} · ${shortHash(commit.hash)}`;
      svg.appendChild(metaText);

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
    }

    for (const capsule of capsuleNodes) {
      const rect = document.createElementNS(SVG_NS, "rect");
      rect.setAttribute("class", `cd-capsule cd-lane-${capsule.laneIndex}`);
      rect.setAttribute("x", String(capsule.px));
      rect.setAttribute("y", String(capsule.py - CAPSULE_HEIGHT / 2));
      rect.setAttribute("width", String(capsule.width));
      rect.setAttribute("height", String(CAPSULE_HEIGHT));
      rect.setAttribute("rx", String(CAPSULE_HEIGHT / 2));
      const tooltipText = `${capsule.count} commits on ${data.graph.lanes.find((l) => l.index === capsule.laneIndex)?.branchName ?? "this branch"}`;
      rect.addEventListener("mouseenter", (event) => showTooltip(event as MouseEvent, tooltipText));
      rect.addEventListener("mousemove", (event) => showTooltip(event as MouseEvent, tooltipText));
      rect.addEventListener("mouseleave", hideTooltip);
      svg.appendChild(rect);

      const label = document.createElementNS(SVG_NS, "text");
      label.setAttribute("class", "cd-capsule-label");
      label.setAttribute("x", String(capsule.px + capsule.width / 2));
      label.setAttribute("y", String(capsule.py + 4));
      label.setAttribute("text-anchor", "middle");
      label.textContent = `${capsule.count} commits`;
      svg.appendChild(label);
    }

    if (originPoint) {
      const tick = document.createElementNS(SVG_NS, "line");
      tick.setAttribute("class", "cd-origin-tick");
      tick.setAttribute("x1", String(originPoint.px));
      tick.setAttribute("x2", String(originPoint.px));
      tick.setAttribute("y1", String(originPoint.py + NODE_RADIUS));
      tick.setAttribute("y2", String(originPoint.py + NODE_RADIUS + 24));
      svg.appendChild(tick);
    }
  }

  renderGraphContent();
```

Note: `drawEdge` and `drawCurve` (existing functions just above this block) are unchanged.
`worktreeTipsByHash` (existing, built earlier in the file) is still in scope and used as-is.

- [ ] **Step 6: Run tests to verify they pass**

Run: `npx vitest run test/views/repo-detail-render.test.ts`
Expected: PASS, including the 4 new tests.

- [ ] **Step 7: Run the full suite and `tsc`**

Run: `npx vitest run && npx tsc --noEmit`
Expected: PASS, no type errors.

- [ ] **Step 8: Add capsule styles**

Append to `styles.css`:

```css
.cd-capsule {
  fill: var(--background-secondary);
  stroke-width: 2;
}
.cd-capsule-label {
  font-size: 12px;
  font-weight: 600;
  fill: var(--text-normal);
  pointer-events: none;
}
```

(Matches the existing per-lane color rules already in `styles.css` — `.cd-lane-1`..`6` set
`stroke` on `.cd-capsule` the same way they already do for `.cd-node`.) This step is not
test-covered (no CSS test harness, per this repo's established pattern) — verify visually in
Obsidian after `npm run build` once this task and Task 4 are both done.

- [ ] **Step 9: Commit**

```bash
git add src/views/repo-detail-render.ts styles.css test/views/repo-detail-render.test.ts
git commit -m "feat: render session capsules, expand on zoom past threshold"
```

---

### Task 4: Force-expand on jump, worktree-tip marker on a capsule

**Files:**
- Modify: `src/views/repo-detail-render.ts` (`jumpToCommitHash`, worktree-tip marker)
- Test: `test/views/repo-detail-render.test.ts`

**Interfaces:**
- Consumes: `usingExpanded`, `renderGraphContent()`, `activeLayout()`, `zoom`, `ZOOM_EXPAND_THRESHOLD` (all from Task 3, same closure).
- Produces: `jumpToCommitHash(hash)` force-expands before scrolling when needed; capsule nodes
  gain class `cd-capsule-worktree-marker` presence (a child element) when any member is a
  worktree tip.

- [ ] **Step 1: Write the failing tests**

Add to `test/views/repo-detail-render.test.ts`:

```typescript
describe("jumping into a collapsed session", () => {
  const sessionGraph: CommitGraph = {
    lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
    commits: [
      { hash: "a", message: "a", authorDate: "2026-01-01T09:00:00Z", lane: 0, x: 0, isMerge: false },
      { hash: "b", message: "b", authorDate: "2026-01-01T09:05:00Z", lane: 0, x: 1, isMerge: false },
      { hash: "c", message: "c", authorDate: "2026-01-01T09:10:00Z", lane: 0, x: 2, isMerge: false },
    ],
  };
  const worktrees: WorktreeInfo[] = [
    { path: "/repo", branch: "main", isMain: true, lastCommitHash: "c", lastCommitMessage: "c", lastCommitDate: "2026-01-01T09:10:00Z" },
    { path: "/repo/.claude/worktrees/feat-x", branch: "feat-x", isMain: false, lastCommitHash: "b", lastCommitMessage: "b", lastCommitDate: "2026-01-01T09:05:00Z" },
  ];

  it("force-expands the graph when scrollToHash targets a commit inside a collapsed capsule", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: sessionGraph, originHash: null, ahead: 0, fileTree: [], worktrees, selectedWorktreePath: "/repo/.claude/worktrees/feat-x", scrollToHash: "b" },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(0);
    expect(container.querySelector('.cd-node[data-hash="b"]')).not.toBeNull();
  });

  it("marks a capsule with a worktree marker when a member commit is a worktree's current HEAD", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: sessionGraph, originHash: null, ahead: 0, fileTree: [], worktrees, selectedWorktreePath: "/repo" },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    expect(container.querySelector(".cd-capsule-worktree-marker")).not.toBeNull();
  });

  it("clicking an already-visible worktree row's commit again (already expanded) still scrolls without error", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: sessionGraph, originHash: null, ahead: 0, fileTree: [], worktrees, scrollToHash: "b" },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    // already expanded from the first render's scrollToHash — re-triggering the same jump
    // must not throw or re-collapse
    const worktreeRow = Array.from(container.querySelectorAll(".cd-worktree-row")).find(
      (el) => el.textContent === "feat-x"
    ) as HTMLElement;
    expect(() => worktreeRow.click()).not.toThrow();
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/views/repo-detail-render.test.ts`
Expected: FAIL — `scrollToHash`/worktree-jump on a capsule member currently no-ops (the old
`jumpToCommitHash` only searches commit nodes, none of which exist for "b" in collapsed mode);
no worktree marker exists yet.

- [ ] **Step 3: Implement force-expand and the worktree marker**

Task 3 left `jumpToCommitHash` working against `activeLayout()` but with no force-expand
behavior. Add a `forceExpand` function right above it (after `applyZoom`, before
`jumpToCommitHash`):

```typescript
  function forceExpand(): void {
    if (usingExpanded) return;
    zoom = Math.max(zoom, ZOOM_EXPAND_THRESHOLD);
    usingExpanded = true;
    renderGraphContent();
  }
```

Then add one branch at the top of `jumpToCommitHash`'s body, before the `const target = ...`
line Task 3 wrote:

```typescript
  function jumpToCommitHash(hash: string): void {
    if (!usingExpanded) {
      const capsule = layout.collapsed.nodes.find(
        (n): n is LaidOutCapsule => n.kind === "capsule" && n.hashes.includes(hash)
      );
      if (capsule) forceExpand();
    }
    const target = activeLayout().nodes.find(
      (n): n is LaidOutCommit => n.kind === "commit" && n.hash === hash
    );
    // ...rest of the function is unchanged from Task 3
```

In `renderGraphContent()`'s capsule-drawing loop (Task 3, Step 5), add the worktree marker right
after the capsule's `label` element is appended:

```typescript
      if (capsule.hashes.some((h) => worktreeTipsByHash.has(h))) {
        const side = 8;
        const cx = capsule.px + capsule.width - side / 2 - 4;
        const cy = capsule.py - CAPSULE_HEIGHT / 2 + side / 2 + 4;
        const marker = document.createElementNS(SVG_NS, "rect");
        marker.setAttribute("x", String(cx - side / 2));
        marker.setAttribute("y", String(cy - side / 2));
        marker.setAttribute("width", String(side));
        marker.setAttribute("height", String(side));
        marker.setAttribute("transform", `rotate(45 ${cx} ${cy})`);
        marker.setAttribute("class", "cd-capsule-worktree-marker");
        svg.appendChild(marker);
      }
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run test/views/repo-detail-render.test.ts`
Expected: PASS, including the 3 new tests.

- [ ] **Step 5: Run the full suite and `tsc`**

Run: `npx vitest run && npx tsc --noEmit`
Expected: PASS, no type errors.

- [ ] **Step 6: Commit**

```bash
git add src/views/repo-detail-render.ts test/views/repo-detail-render.test.ts
git commit -m "feat: force-expand on jump into a collapsed session, mark worktree tips on capsules"
```

---

### Task 5: GitHub CI/PR status aggregation onto capsules

**Files:**
- Modify: `src/views/repo-detail-render.ts` (capsule-drawing block in `renderGraphContent`)
- Test: `test/views/repo-detail-render.test.ts`

**Interfaces:**
- Consumes: `data.githubStatus` (existing `GithubStatusMap`, unchanged shape), `LaidOutCapsule.hashes`.
- Produces: a capsule shows the worst-of CI glyph (`failing` > `running` > `passing` > none) and
  a PR pill from any member commit that's a PR head, positioned the same way an individual
  commit's glyph/pill are today.

- [ ] **Step 1: Write the failing tests**

Add to `test/views/repo-detail-render.test.ts`:

```typescript
describe("GitHub status on a capsule", () => {
  const sessionGraph: CommitGraph = {
    lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
    commits: [
      { hash: "a", message: "a", authorDate: "2026-01-01T09:00:00Z", lane: 0, x: 0, isMerge: false },
      { hash: "b", message: "b", authorDate: "2026-01-01T09:05:00Z", lane: 0, x: 1, isMerge: false },
      { hash: "c", message: "c", authorDate: "2026-01-01T09:10:00Z", lane: 0, x: 2, isMerge: false },
    ],
  };

  it("shows the worst-of CI status across session members", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      {
        repoName: "r", repoPath: "/r", graph: sessionGraph, originHash: null, ahead: 0, fileTree: [],
        githubStatus: { a: { ciStatus: "passing" }, b: { ciStatus: "failing" }, c: { ciStatus: "running" } },
      },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    expect(container.querySelector(".cd-node-ci")?.textContent).toBe("✗");
  });

  it("surfaces a PR pill from a member buried in the middle of the session", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      {
        repoName: "r", repoPath: "/r", graph: sessionGraph, originHash: null, ahead: 0, fileTree: [],
        githubStatus: { a: { ciStatus: "none" }, b: { ciStatus: "none", prNumber: 42 }, c: { ciStatus: "none" } },
      },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    expect(container.querySelector(".cd-node-pr")?.textContent).toBe("#42");
  });

  it("shows no glyph or pill when no member has any GitHub status", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: sessionGraph, originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    expect(container.querySelector(".cd-node-ci")).toBeNull();
    expect(container.querySelector(".cd-node-pr")).toBeNull();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/views/repo-detail-render.test.ts`
Expected: FAIL — capsules currently render no CI/PR elements at all.

- [ ] **Step 3: Implement aggregation**

In `renderGraphContent()`'s capsule loop (Task 3/4), right after the worktree-marker block, add:

```typescript
      const CI_RANK: Record<string, number> = { failing: 3, running: 2, passing: 1, none: 0 };
      let worstCi: string = "none";
      let prNumber: number | undefined;
      for (const h of capsule.hashes) {
        const status = data.githubStatus?.[h];
        if (!status) continue;
        if (CI_RANK[status.ciStatus] > CI_RANK[worstCi]) worstCi = status.ciStatus;
        if (status.prNumber !== undefined && prNumber === undefined) prNumber = status.prNumber;
      }
      if (worstCi !== "none") {
        const glyphText = worstCi === "passing" ? "✓" : worstCi === "failing" ? "✗" : "◐";
        const ciGlyph = document.createElementNS(SVG_NS, "text");
        ciGlyph.setAttribute("class", "cd-node-ci");
        ciGlyph.setAttribute("x", String(capsule.px + capsule.width / 2));
        ciGlyph.setAttribute("y", String(capsule.py + CAPSULE_HEIGHT / 2 + 16));
        ciGlyph.setAttribute("text-anchor", "middle");
        ciGlyph.textContent = glyphText;
        svg.appendChild(ciGlyph);
      }
      if (prNumber !== undefined) {
        const prPill = document.createElementNS(SVG_NS, "text");
        prPill.setAttribute("class", "cd-node-pr");
        prPill.setAttribute("x", String(capsule.px + capsule.width / 2));
        prPill.setAttribute("y", String(capsule.py - CAPSULE_HEIGHT / 2 - 8));
        prPill.setAttribute("text-anchor", "middle");
        prPill.textContent = `#${prNumber}`;
        svg.appendChild(prPill);
      }
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run test/views/repo-detail-render.test.ts`
Expected: PASS, including the 3 new tests.

- [ ] **Step 5: Run the full suite, `tsc`, and build**

Run: `npx vitest run && npx tsc --noEmit && npm run build`
Expected: all pass; `main.js` written cleanly.

- [ ] **Step 6: Commit**

```bash
git add src/views/repo-detail-render.ts test/views/repo-detail-render.test.ts
git commit -m "feat: aggregate GitHub CI/PR status onto session capsules"
```

---

### Task 6: Manual verification in Obsidian

**Files:** none (verification only, per this repo's established no-headless-UI-test pattern)

- [ ] **Step 1: Reload the plugin**

Toggle Coding Dashboard off/on in Obsidian's Community Plugins (or Cmd+R), after `npm run build`.

- [ ] **Step 2: Verify against `hcs-custom-forms` (has real nested worktrees and enough commit
  volume to likely contain a real burst)**

Open its repo-detail view. Confirm: any dense burst of commits renders as a capsule at normal
zoom; zooming in (buttons, pinch, or wheel+ctrl) past roughly 2× swaps every capsule in the
graph for its individual commits at once; zooming back out re-collapses them; clicking a
worktree row whose HEAD is inside a capsule force-expands and scrolls/flashes the real commit.

- [ ] **Step 3: Verify GitHub status on a capsule (if a token is set and the repo has qualifying
  bursts with CI/PR activity)**

Open `campus-control` or another GitHub-connected repo with a burst. Confirm a capsule shows a
CI glyph/PR pill when at least one member commit has one.

- [ ] **Step 4: Verify a repo with no bursts looks unchanged in structure (spacing may differ,
  node count must not)**

Open a slow-moving repo (or this plugin's own `obsidian-coding-dashboard` repo). Confirm every
commit still gets its own node — no unexpected capsules.
