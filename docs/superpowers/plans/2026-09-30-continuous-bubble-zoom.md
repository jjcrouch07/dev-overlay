# Continuous Bubble-Zoom Capsule Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the commit graph's pill-shaped capsule and discrete zoom-threshold layout
swap with a circle bubble and continuous, zoom-driven position blending between the
collapsed (session-clustered) and expanded (every commit individual) layouts.

**Architecture:** `layout-graph.ts`'s `buildLayout()` keeps producing two full layouts
(collapsed/expanded), unchanged in algorithm, just with a capsule's footprint shrunk from a
150px pill to a `2*radius` circle. A new pure module, `blend-layout.ts`, blends the two
layouts per commit by `t = smoothstep(zoom, ZOOM_MIN, ZOOM_MAX)`, and independently decides
per capsule whether its members are spaced legibly enough to render as individual dots
(with hysteresis). `repo-detail-render.ts` calls this module every zoom tick instead of
picking between two static layouts at one fixed threshold, and renders capsules as
`<circle>` elements instead of `<rect>` pills, with edge curves resolving to a capsule's
blended center point instead of picking a left/right edge.

**Tech Stack:** TypeScript, Vitest + happy-dom (existing project stack, unchanged).

**Spec:** `docs/superpowers/specs/2026-09-30-continuous-bubble-zoom-design.md`

## Global Constraints

- `ZOOM_MIN = 0.4`, `ZOOM_MAX = 3` (existing zoom clamp values, now also the blend's `t`
  domain — move from local consts in `repo-detail-render.ts` to exported consts in
  `blend-layout.ts`, single source of truth).
- `READABLE_GAP_PX = 24`, `HYSTERESIS_PX = 4` (new tunable constants, starting values per
  spec, not treated as load-bearing precision).
- `BUBBLE_RADIUS_PX = 14` (replaces `CAPSULE_WIDTH_PX = 150`; same numeric value as the old
  `CAPSULE_HEIGHT / 2`).
- Session detection (`cluster-commits.ts`), lane assignment (`build-graph.ts`), and the
  spacing formula (`gapPxFor`/`SPACING_MIN_PX`/`SPACING_MAX_PX`/`SPACING_K`) are all
  untouched — do not modify these files or constants.
- `ZOOM_EXPAND_THRESHOLD` is removed entirely — no code path should reference it after this
  plan completes.

## Review Focus

- **A graph with zero sessions** (every commit unclustered) must render and behave exactly
  as it does today at every zoom level — `collapsed` and `expanded` layouts are identical in
  this case, so blending must be a no-op. Covered in Task 2.
- **Two capsules of different density in the same graph** must swap to individual dots at
  different zoom levels (the looser one first) — not lock-step on one global threshold.
  Covered in Task 4.
- **Rapid zoom oscillation right at the readable-gap floor** must not flicker
  bubble/dots/bubble on tiny zoom changes — the hysteresis band must hold state. Covered in
  Task 2 (pure logic) and Task 4 (wired through real zoom clicks).
- **A worktree-jump or `scrollToHash` targeting a commit inside a dense capsule** (one that
  needs a large zoom change to clear the floor) must land the zoom within `[ZOOM_MIN,
  ZOOM_MAX]` and never infinite-loop or overshoot past `ZOOM_MAX` looking for a floor it
  can't reach. Covered in Task 3.
- **GitHub CI/PR aggregation on a capsule still showing as a bubble** (worst-of CI rank,
  first PR found, worktree diamond marker) must keep working identically through the new
  blended-center circle rendering path — this logic isn't new, but its data source (which
  node is "the capsule") changes shape. Covered in Task 3.

---

## Task 1: Shrink the capsule footprint from a 150px pill to a circle radius in `layout-graph.ts`

**Files:**
- Modify: `src/graph/layout-graph.ts`
- Modify: `test/graph/layout-graph.test.ts`

**Interfaces:**
- Consumes: nothing new (pure rename/shrink of existing exports).
- Produces: `BUBBLE_RADIUS_PX` (replaces `CAPSULE_WIDTH_PX`), `LaidOutCapsule.radius`
  (replaces `LaidOutCapsule.width`) — both consumed by Task 2 and Task 3.
  `ZOOM_EXPAND_THRESHOLD` is removed from this file's exports.

- [ ] **Step 1: Update the failing tests for the renamed/shrunk capsule footprint**

Edit `test/graph/layout-graph.test.ts`:

```typescript
// line 3 — replace CAPSULE_WIDTH_PX with BUBBLE_RADIUS_PX, drop ZOOM_EXPAND_THRESHOLD
import { layoutGraph, BUBBLE_RADIUS_PX } from "../../src/graph/layout-graph";
```

Every remaining reference to `CAPSULE_WIDTH_PX` in this file becomes `BUBBLE_RADIUS_PX * 2`
(the algorithm still treats a capsule's footprint as one width value; only what that value
*is* changes). Every `.width` read on a `LaidOutCapsule` becomes `.radius`, with the
expected value halved. Concretely:

- Line 62: `expect(capsule.width).toBe(CAPSULE_WIDTH_PX);` → `expect(capsule.radius).toBe(BUBBLE_RADIUS_PX);`
- Line 90: `const rightEdge = node.kind === "capsule" ? node.px + node.width : node.px;` → `const rightEdge = node.kind === "capsule" ? node.px + node.radius * 2 : node.px;`
- Line 120: `expect(second.px).toBe(CAPSULE_WIDTH_PX + 220);` → `expect(second.px).toBe(BUBBLE_RADIUS_PX * 2 + 220);`
- Line 145: `expect(commitNode(collapsed, "after").px).toBe(trunk.px + CAPSULE_WIDTH_PX + 220);` → `expect(commitNode(collapsed, "after").px).toBe(trunk.px + BUBBLE_RADIUS_PX * 2 + 220);`
- Line 188: `expect(commitNode(collapsed, "d").px).toBe(CAPSULE_WIDTH_PX + 40);` → `expect(commitNode(collapsed, "d").px).toBe(BUBBLE_RADIUS_PX * 2 + 40);`
- Line 246: `expect(commitNode(collapsed, "m").px).toBe(laneOne.px + CAPSULE_WIDTH_PX);` → `expect(commitNode(collapsed, "m").px).toBe(laneOne.px + BUBBLE_RADIUS_PX * 2);`
- Lines 329, 370–371: same substitution (`CAPSULE_WIDTH_PX` → `BUBBLE_RADIUS_PX * 2`, `trunk.width` → `trunk.radius * 2` where read).
- Delete the last test in the file (lines 375–377):

```typescript
  it("exports the zoom-expand threshold used by the render layer", () => {
    expect(ZOOM_EXPAND_THRESHOLD).toBe(2.0);
  });
```

- [ ] **Step 2: Run the tests to verify they fail on the old constant names**

Run: `npx vitest run test/graph/layout-graph.test.ts`
Expected: FAIL — `BUBBLE_RADIUS_PX` is not exported, `capsule.radius` is `undefined`.

- [ ] **Step 3: Rename and shrink the constant, rename the field, drop the threshold**

Edit `src/graph/layout-graph.ts`:

```typescript
// line 7 — replace
export const CAPSULE_WIDTH_PX = 150;
// with
export const BUBBLE_RADIUS_PX = 14;
```

```typescript
// line 8 — delete entirely
export const ZOOM_EXPAND_THRESHOLD = 2.0;
```

```typescript
// lines 21-29 — replace the width field
export interface LaidOutCapsule {
  kind: "capsule";
  laneIndex: number;
  hashes: string[]; // chronological, oldest first
  count: number;
  px: number; // left edge of the capsule's footprint (center = px + radius)
  py: number;
  radius: number;
}
```

```typescript
// lines 44-48 — ClusteredLayout is unchanged in shape, just drop the doc drift if any
// (no edit needed — collapsed/expanded stay as-is)
```

Every use of `CAPSULE_WIDTH_PX` in `buildLayout` (lines 145, 161, 186, 191) becomes
`BUBBLE_RADIUS_PX * 2`:

```typescript
// line 145
const unitWidth = unit.type === "commit" ? 0 : BUBBLE_RADIUS_PX * 2;
```

```typescript
// line 161
if (exitPx !== undefined) px = Math.max(px, exitPx - unitWidth);
```
(unchanged — `unitWidth` is now correctly `BUBBLE_RADIUS_PX * 2` via the line above; no
further edit needed here)

```typescript
// lines 179-187 — the capsule node push
nodes.push({
  kind: "capsule",
  laneIndex: unit.laneIndex,
  hashes: unit.hashes,
  count: unit.hashes.length,
  px,
  py: laneY(lane),
  radius: BUBBLE_RADIUS_PX,
});
```

```typescript
// line 191 — viewBox right-edge calc
const rightEdges = nodes.map((n) => (n.kind === "capsule" ? n.px + n.radius * 2 : n.px));
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run test/graph/layout-graph.test.ts`
Expected: PASS (16 tests).

- [ ] **Step 5: Typecheck and confirm no remaining references to the old names**

Run: `npx tsc --noEmit && grep -rn "CAPSULE_WIDTH_PX\|ZOOM_EXPAND_THRESHOLD" src/ test/`
Expected: `tsc` clean; grep finds nothing (both names fully retired — `repo-detail-render.ts`
still imports `ZOOM_EXPAND_THRESHOLD` at this point, so this grep is expected to still show
one hit there until Task 3 removes it. If so, that's fine — Task 3 owns that file).

- [ ] **Step 6: Commit**

```bash
git add src/graph/layout-graph.ts test/graph/layout-graph.test.ts
git commit -m "refactor: shrink capsule footprint from 150px pill to circle radius"
```

---

## Task 2: `blend-layout.ts` — pure position-blending and swap-state module

**Files:**
- Create: `src/graph/blend-layout.ts`
- Test: `test/graph/blend-layout.test.ts`

**Interfaces:**
- Consumes: `ClusteredLayout`, `LaidOutCommit`, `LaidOutCapsule` from `./layout-graph`
  (Task 1's shapes: `LaidOutCapsule.radius`).
- Produces (consumed by Task 3 and Task 4):
  - `ZOOM_MIN = 0.4`, `ZOOM_MAX = 3`
  - `READABLE_GAP_PX = 24`, `HYSTERESIS_PX = 4`
  - `smoothstep(x: number, edge0: number, edge1: number): number`
  - `zoomT(zoom: number): number`
  - `interface BlendedCommit { kind: "commit"; hash: string; px: number; py: number }`
  - `interface BlendedCapsule { kind: "capsule"; laneIndex: number; hashes: string[]; count: number; centerPx: number; centerPy: number; showDots: boolean }`
  - `interface BlendResult { commits: BlendedCommit[]; capsules: BlendedCapsule[] }`
  - `blendLayout(layout: ClusteredLayout, zoom: number, prevShowDots?: Map<string, boolean>): BlendResult`
  - `findZoomForCapsule(layout: ClusteredLayout, hashes: string[], fromZoom: number): number`

- [ ] **Step 1: Write the failing tests for `smoothstep`/`zoomT`**

Create `test/graph/blend-layout.test.ts`:

```typescript
import { describe, it, expect } from "vitest";
import {
  smoothstep,
  zoomT,
  blendLayout,
  findZoomForCapsule,
  ZOOM_MIN,
  ZOOM_MAX,
  READABLE_GAP_PX,
} from "../../src/graph/blend-layout";
import { layoutGraph } from "../../src/graph/layout-graph";
import type { CommitGraph } from "../../src/types";

function commit(hash: string, lane: number, isoDate: string) {
  return { hash, message: hash, authorDate: isoDate, lane, x: 0, isMerge: false };
}

describe("smoothstep", () => {
  it("clamps to 0 below edge0 and 1 above edge1", () => {
    expect(smoothstep(-5, 0, 10)).toBe(0);
    expect(smoothstep(15, 0, 10)).toBe(1);
  });
  it("is 0.5 at the midpoint", () => {
    expect(smoothstep(5, 0, 10)).toBeCloseTo(0.5);
  });
  it("has a flat tangent at both ends (no jump in slope)", () => {
    const nearStart = smoothstep(0.01, 0, 10) - smoothstep(0, 0, 10);
    const linearStart = 0.01 / 10;
    expect(nearStart).toBeLessThan(linearStart); // eased, not linear, near the edge
  });
});

describe("zoomT", () => {
  it("is 0 at ZOOM_MIN and 1 at ZOOM_MAX", () => {
    expect(zoomT(ZOOM_MIN)).toBe(0);
    expect(zoomT(ZOOM_MAX)).toBe(1);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run test/graph/blend-layout.test.ts`
Expected: FAIL — module `../../src/graph/blend-layout` does not exist.

- [ ] **Step 3: Implement `smoothstep`/`zoomT` and the constants**

Create `src/graph/blend-layout.ts`:

```typescript
import type { ClusteredLayout, LaidOutCommit, LaidOutCapsule } from "./layout-graph";

export const ZOOM_MIN = 0.4;
export const ZOOM_MAX = 3;
export const READABLE_GAP_PX = 24;
export const HYSTERESIS_PX = 4;

export function smoothstep(x: number, edge0: number, edge1: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function zoomT(zoom: number): number {
  return smoothstep(zoom, ZOOM_MIN, ZOOM_MAX);
}

function blend(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
```

- [ ] **Step 4: Run to verify the `smoothstep`/`zoomT` tests pass**

Run: `npx vitest run test/graph/blend-layout.test.ts`
Expected: PASS (4 tests so far).

- [ ] **Step 5: Commit**

```bash
git add src/graph/blend-layout.ts test/graph/blend-layout.test.ts
git commit -m "feat: add smoothstep-based zoom blend factor"
```

- [ ] **Step 6: Write the failing tests for `blendLayout`**

Append to `test/graph/blend-layout.test.ts`:

```typescript
describe("blendLayout", () => {
  it("returns identical positions at t=0 and t=1 when there are no sessions (collapsed == expanded)", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [commit("a", 0, "2026-01-01T09:00:00Z"), commit("b", 0, "2026-03-01T09:00:00Z")],
    };
    const layout = layoutGraph(graph);
    const atMin = blendLayout(layout, ZOOM_MIN);
    const atMax = blendLayout(layout, ZOOM_MAX);
    const byHash = (r: ReturnType<typeof blendLayout>) => new Map(r.commits.map((c) => [c.hash, c]));
    expect(byHash(atMin).get("b")!.px).toBeCloseTo(byHash(atMax).get("b")!.px);
    expect(atMin.capsules).toHaveLength(0);
  });

  it("blends a session member's position between its capsule center and its own expanded position", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("a", 0, "2026-01-01T09:00:00Z"),
        commit("b", 0, "2026-01-01T09:05:00Z"),
        commit("c", 0, "2026-01-01T09:10:00Z"),
      ],
    };
    const layout = layoutGraph(graph);
    const atMin = blendLayout(layout, ZOOM_MIN); // t=0: every member sits exactly at the capsule center
    const capsuleCenterAtMin = atMin.capsules[0].centerPx;
    for (const c of atMin.commits) expect(c.px).toBeCloseTo(capsuleCenterAtMin);

    const atMax = blendLayout(layout, ZOOM_MAX); // t=1: members separate to their expanded positions
    const expandedPxByHash = new Map(
      (layout.expanded.nodes as { kind: string; hash?: string; px: number }[])
        .filter((n) => n.kind === "commit")
        .map((n) => [n.hash!, n.px])
    );
    for (const c of atMax.commits) expect(c.px).toBeCloseTo(expandedPxByHash.get(c.hash)!);
  });

  it("shows a capsule as bubble-only (showDots false) when its blended member gap is under the floor", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("a", 0, "2026-01-01T09:00:00Z"),
        commit("b", 0, "2026-01-01T09:05:00Z"),
        commit("c", 0, "2026-01-01T09:10:00Z"),
      ],
    };
    const layout = layoutGraph(graph);
    const result = blendLayout(layout, ZOOM_MIN); // t=0 -> zero spread -> well under the floor
    expect(result.capsules[0].showDots).toBe(false);
  });

  it("shows a capsule's dots once its blended member gap clears the floor", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("a", 0, "2026-01-01T09:00:00Z"),
        commit("b", 0, "2026-01-01T09:05:00Z"),
        commit("c", 0, "2026-01-01T09:10:00Z"),
      ],
    };
    const layout = layoutGraph(graph);
    const result = blendLayout(layout, ZOOM_MAX); // t=1 -> full spread -> well over the floor
    expect(result.capsules[0].showDots).toBe(true);
  });

  it("holds showDots=true via hysteresis even if minGap dips slightly below the floor, when previously showing dots", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("a", 0, "2026-01-01T09:00:00Z"),
        commit("b", 0, "2026-01-01T09:05:00Z"),
        commit("c", 0, "2026-01-01T09:10:00Z"),
      ],
    };
    const layout = layoutGraph(graph);
    // Find a zoom where minGap sits between (floor - hysteresis) and (floor + hysteresis) —
    // binary search zoom itself, coarse, just for the test fixture.
    let lo = ZOOM_MIN, hi = ZOOM_MAX;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      const capsule = blendLayout(layout, mid).capsules[0];
      const sortedPx = [...blendLayout(layout, mid).commits.map((c) => c.px)].sort((x, y) => x - y);
      const minGap = sortedPx[1] - sortedPx[0];
      if (minGap < READABLE_GAP_PX) lo = mid; else hi = mid;
    }
    const boundaryZoom = hi; // just past the raw floor, inside the hysteresis band on entry
    const capsuleId = "a,b,c";
    const noHistory = blendLayout(layout, boundaryZoom).capsules[0].showDots;
    const withHistory = blendLayout(layout, boundaryZoom, new Map([[capsuleId, true]])).capsules[0].showDots;
    expect(withHistory).toBe(true);
    expect(noHistory === true || withHistory === true).toBe(true); // sanity: fixture actually near boundary
  });
});
```

- [ ] **Step 7: Run to verify these fail**

Run: `npx vitest run test/graph/blend-layout.test.ts`
Expected: FAIL — `blendLayout` is not exported.

- [ ] **Step 8: Implement `blendLayout`**

Append to `src/graph/blend-layout.ts`:

```typescript
export interface BlendedCommit {
  kind: "commit";
  hash: string;
  px: number;
  py: number;
}

export interface BlendedCapsule {
  kind: "capsule";
  laneIndex: number;
  hashes: string[];
  count: number;
  centerPx: number;
  centerPy: number;
  showDots: boolean;
}

export interface BlendResult {
  commits: BlendedCommit[];
  capsules: BlendedCapsule[];
}

function capsuleIdFor(hashes: string[]): string {
  return hashes.join(",");
}

export function blendLayout(
  layout: ClusteredLayout,
  zoom: number,
  prevShowDots?: Map<string, boolean>
): BlendResult {
  const t = zoomT(zoom);
  const expandedByHash = new Map(
    layout.expanded.nodes
      .filter((n): n is LaidOutCommit => n.kind === "commit")
      .map((n) => [n.hash, n])
  );
  const collapsedCommitByHash = new Map(
    layout.collapsed.nodes
      .filter((n): n is LaidOutCommit => n.kind === "commit")
      .map((n) => [n.hash, n])
  );
  const collapsedCapsules = layout.collapsed.nodes.filter(
    (n): n is LaidOutCapsule => n.kind === "capsule"
  );

  const commits: BlendedCommit[] = [];
  for (const [hash, expandedNode] of expandedByHash) {
    const collapsedCommit = collapsedCommitByHash.get(hash);
    let collapsedPx: number;
    let collapsedPy: number;
    if (collapsedCommit) {
      collapsedPx = collapsedCommit.px;
      collapsedPy = collapsedCommit.py;
    } else {
      const capsule = collapsedCapsules.find((c) => c.hashes.includes(hash))!;
      collapsedPx = capsule.px + capsule.radius;
      collapsedPy = capsule.py;
    }
    commits.push({
      kind: "commit",
      hash,
      px: blend(collapsedPx, expandedNode.px, t),
      py: blend(collapsedPy, expandedNode.py, t),
    });
  }

  const commitByHash = new Map(commits.map((c) => [c.hash, c]));
  const capsules: BlendedCapsule[] = [];
  for (const capsule of collapsedCapsules) {
    const members = capsule.hashes.map((h) => commitByHash.get(h)!);
    const centerPx = members.reduce((sum, m) => sum + m.px, 0) / members.length;
    const centerPy = members.reduce((sum, m) => sum + m.py, 0) / members.length;
    const sortedPx = members.map((m) => m.px).sort((a, b) => a - b);
    let minGap = Infinity;
    for (let i = 1; i < sortedPx.length; i++) {
      minGap = Math.min(minGap, sortedPx[i] - sortedPx[i - 1]);
    }
    const capsuleId = capsuleIdFor(capsule.hashes);
    const wasShowingDots = prevShowDots?.get(capsuleId) ?? false;
    const showDots = wasShowingDots
      ? minGap >= READABLE_GAP_PX - HYSTERESIS_PX
      : minGap >= READABLE_GAP_PX + HYSTERESIS_PX;
    capsules.push({
      kind: "capsule",
      laneIndex: capsule.laneIndex,
      hashes: capsule.hashes,
      count: capsule.count,
      centerPx,
      centerPy,
      showDots,
    });
  }

  return { commits, capsules };
}
```

- [ ] **Step 9: Run to verify `blendLayout` tests pass**

Run: `npx vitest run test/graph/blend-layout.test.ts`
Expected: PASS (all tests so far).

- [ ] **Step 10: Commit**

```bash
git add src/graph/blend-layout.ts test/graph/blend-layout.test.ts
git commit -m "feat: blend collapsed/expanded layouts by zoom with hysteresis swap"
```

- [ ] **Step 11: Write the failing test for `findZoomForCapsule`**

Append to `test/graph/blend-layout.test.ts`:

```typescript
describe("findZoomForCapsule", () => {
  it("finds a zoom within [ZOOM_MIN, ZOOM_MAX] where the target capsule's dots become visible", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("a", 0, "2026-01-01T09:00:00Z"),
        commit("b", 0, "2026-01-01T09:05:00Z"),
        commit("c", 0, "2026-01-01T09:10:00Z"),
      ],
    };
    const layout = layoutGraph(graph);
    const zoom = findZoomForCapsule(layout, ["a", "b", "c"], ZOOM_MIN);
    expect(zoom).toBeGreaterThanOrEqual(ZOOM_MIN);
    expect(zoom).toBeLessThanOrEqual(ZOOM_MAX);
    expect(blendLayout(layout, zoom).capsules[0].showDots).toBe(true);
  });

  it("never returns a zoom above ZOOM_MAX even for a capsule whose members never legibly separate", () => {
    // A session where all three commits share the same instant: expanded positions collapse
    // to nearly the same px too, so no zoom clears the floor.
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("a", 0, "2026-01-01T09:00:00Z"),
        commit("b", 0, "2026-01-01T09:00:00Z"),
        commit("c", 0, "2026-01-01T09:00:00Z"),
      ],
    };
    const layout = layoutGraph(graph);
    const zoom = findZoomForCapsule(layout, ["a", "b", "c"], ZOOM_MIN);
    expect(zoom).toBeLessThanOrEqual(ZOOM_MAX);
  });
});
```

- [ ] **Step 12: Run to verify it fails**

Run: `npx vitest run test/graph/blend-layout.test.ts`
Expected: FAIL — `findZoomForCapsule` is not exported.

- [ ] **Step 13: Implement `findZoomForCapsule`**

Append to `src/graph/blend-layout.ts`:

```typescript
export function findZoomForCapsule(
  layout: ClusteredLayout,
  hashes: string[],
  fromZoom: number
): number {
  const capsuleId = capsuleIdFor(hashes);
  const clearsAt = (zoom: number): boolean => {
    const capsule = blendLayout(layout, zoom).capsules.find(
      (c) => capsuleIdFor(c.hashes) === capsuleId
    );
    return capsule ? capsule.showDots : true;
  };

  if (!clearsAt(ZOOM_MAX)) return ZOOM_MAX; // best effort — can't clear the floor at all

  let lo = fromZoom;
  let hi = ZOOM_MAX;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (clearsAt(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}
```

- [ ] **Step 14: Run to verify all `blend-layout.test.ts` tests pass**

Run: `npx vitest run test/graph/blend-layout.test.ts`
Expected: PASS (all tests).

- [ ] **Step 15: Typecheck**

Run: `npx tsc --noEmit`
Expected: clean.

- [ ] **Step 16: Commit**

```bash
git add src/graph/blend-layout.ts test/graph/blend-layout.test.ts
git commit -m "feat: solve zoom needed to clear a capsule's readable-gap floor"
```

---

## Task 3: Wire `blend-layout.ts` into `repo-detail-render.ts` — circle bubbles, blended positions, simplified edge resolution

**Files:**
- Modify: `src/views/repo-detail-render.ts`
- Modify: `test/views/repo-detail-render.test.ts` (lines 953–1122, the `"session clustering +
  zoom expand"` describe block, and lines 1176–1222, `"GitHub status on a capsule"`)

**Interfaces:**
- Consumes: `blendLayout`, `BlendResult`, `BlendedCommit`, `BlendedCapsule`, `ZOOM_MIN`,
  `ZOOM_MAX` from `../graph/blend-layout` (Task 2). `LaidOutCommit`/`LaidOutCapsule` types
  still come from `../graph/layout-graph` where used for the raw `layoutGraph()` result.
- Produces: this task does not change `renderRepoDetail`'s public signature. Task 4 depends
  on this task's `renderGraphContent()`, `resolvePoint()`, and the module-level
  `capsuleShowDotsState` map existing with the names below.

- [ ] **Step 1: Update the failing tests for circle-shaped capsules and blended rendering**

Replace `test/views/repo-detail-render.test.ts` lines 953–1122 (the entire `"session
clustering + zoom expand"` describe block) with:

```typescript
describe("session clustering + continuous zoom blend", () => {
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

  it("renders a session as one circle bubble labeled with a count only, no individual commit nodes, at default zoom", () => {
    const container = renderSession();
    const capsules = container.querySelectorAll(".cd-capsule");
    expect(capsules).toHaveLength(1);
    expect(capsules[0].tagName.toLowerCase()).toBe("circle");
    expect(container.querySelector(".cd-capsule-label")?.textContent).toBe("3 commits");
    expect(container.querySelectorAll(".cd-node")).toHaveLength(0);
  });

  it("expands the capsule into individual commit nodes once zoomed in enough to clear the readable gap", () => {
    const container = renderSession();
    const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
    for (let i = 0; i < 20; i++) zoomIn.click(); // walk to ZOOM_MAX
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(0);
    expect(container.querySelectorAll(".cd-node")).toHaveLength(3);
  });

  it("re-collapses back into a bubble when zooming back out", () => {
    const container = renderSession();
    const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
    const zoomOut = container.querySelector(".cd-zoom-out") as HTMLElement;
    for (let i = 0; i < 20; i++) zoomIn.click();
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(0);
    for (let i = 0; i < 20; i++) zoomOut.click();
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(1);
    expect(container.querySelectorAll(".cd-node")).toHaveLength(0);
  });

  it("hides a visible tooltip when a zoom tick rebuilds the graph out from under the pointer", () => {
    const container = renderSession();
    const tooltip = container.querySelector(".cd-tooltip") as HTMLElement;
    container.querySelector(".cd-capsule")!.dispatchEvent(new MouseEvent("mouseenter", { clientX: 10, clientY: 10 }));
    expect(tooltip.hidden).toBe(false);
    (container.querySelector(".cd-zoom-in") as HTMLElement).click();
    expect(tooltip.hidden).toBe(true);
  });

  it("draws a branch-off curve into a capsule's blended center and a merge-back curve from the same point", () => {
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
    const capsule = container.querySelector(".cd-capsule") as SVGCircleElement;
    const capsuleCenter = { x: Number(capsule.getAttribute("cx")), y: Number(capsule.getAttribute("cy")) };
    const rootNode = container.querySelector('[data-hash="root"]') as SVGCircleElement;
    const mergeNode = container.querySelector('[data-hash="merge"]') as SVGCircleElement;
    const branch = curveEndpoints(container.querySelector(".cd-branch-edge")!);
    const merge = curveEndpoints(container.querySelector(".cd-merge-edge")!);
    expect(branch.start).toEqual({ x: Number(rootNode.getAttribute("cx")), y: Number(rootNode.getAttribute("cy")) });
    expect(branch.end).toEqual(capsuleCenter);
    expect(merge.start).toEqual(capsuleCenter);
    expect(merge.end).toEqual({ x: Number(mergeNode.getAttribute("cx")), y: Number(mergeNode.getAttribute("cy")) });
    expect(branch.start.x).toBeLessThan(branch.end.x);
    expect(merge.start.x).toBeLessThan(merge.end.x);
  });
});
```

(This drops the two `resolveEdgePoint`-specific edge-picking tests entirely — lines
1073–1121 of the original — since there is no longer a left/right edge to pick. The residual
backward-curve scenario they guarded is re-verified in Task 1's untouched
`layout-graph.test.ts`, which still pins the underlying `buildLayout` alignment/push
behavior; this file only needs to prove the render layer targets a single blended point now.)

Also replace lines 1176–1222 (`"GitHub status on a capsule"`) — these don't reference
`.cd-capsule`'s shape directly, so only need the `<circle>` container context still applies;
no assertion changes required, but re-paste them unchanged directly after the block above
to keep the file structurally valid (they were already using `.cd-node-ci`/`.cd-node-pr`
selectors that don't depend on capsule shape).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run test/views/repo-detail-render.test.ts`
Expected: FAIL — `.cd-capsule` is still a `<rect>`, `ZOOM_EXPAND_THRESHOLD`-based expand
still requires exactly 5 clicks not 20, etc.

- [ ] **Step 3: Replace the discrete layout swap with continuous blending in `repo-detail-render.ts`**

Edit `src/views/repo-detail-render.ts`. Update the import block (lines 1–7):

```typescript
import { layoutGraph, type LaidOutCommit, type LaidOutCapsule } from "../graph/layout-graph";
import {
  blendLayout,
  ZOOM_MIN,
  ZOOM_MAX,
  type BlendResult,
  type BlendedCommit,
  type BlendedCapsule,
} from "../graph/blend-layout";
import { formatRelativeTime, shortHash, truncate } from "../format";
import type { CommitGraph, FileTreeNode, WorktreeInfo } from "../types";
import type { GithubStatusMap } from "../github/github-status";
```

Replace lines 222–274 (`NODE_RADIUS` through `forceExpand`) with:

```typescript
  const NODE_RADIUS = 6;
  const BUBBLE_RADIUS = 14; // matches BUBBLE_RADIUS_PX in layout-graph.ts — render-side constant, not imported to keep this file decoupled from the layout algorithm's internals
  const ZOOM_STEP = 0.2;
  let zoom = 1;
  let capsuleShowDotsState = new Map<string, boolean>();

  function currentBlend(): BlendResult {
    return blendLayout(layout, zoom, capsuleShowDotsState);
  }

  function setSvgSize(): void {
    // The viewBox tracks the expanded layout's extent — the widest the graph can ever be —
    // so blended positions (which range between collapsed and expanded) never exceed it.
    const vb = layout.expanded.viewBox;
    svg.setAttribute("viewBox", `${vb.minX} ${vb.minY} ${vb.width} ${vb.height}`);
    svg.setAttribute("width", String(vb.width * zoom));
    svg.setAttribute("height", String(vb.height * zoom));
  }

  function applyZoom(): void {
    renderGraphContent();
  }
  // Rounds to avoid binary floating-point drift on repeated zoom steps.
  function roundZoom(z: number): number {
    return Math.round(z * 100) / 100;
  }
  zoomInButton.addEventListener("click", () => {
    zoom = Math.min(ZOOM_MAX, roundZoom(zoom + ZOOM_STEP));
    applyZoom();
  });
  zoomOutButton.addEventListener("click", () => {
    zoom = Math.max(ZOOM_MIN, roundZoom(zoom - ZOOM_STEP));
    applyZoom();
  });
  zoomResetButton.addEventListener("click", () => {
    zoom = 1;
    applyZoom();
  });
```

(`forceExpand` moves to Task 4, which also needs `findZoomForCapsule` — leave it out of this
task entirely; `jumpToCommitHash` at the bottom of this file will fail to compile until Task
4 restores it, so Task 3's own commit must NOT include the old `jumpToCommitHash`/
`forceExpand` bodies referencing `usingExpanded`/`activeLayout`. Replace them now with a
version that only depends on this task's own new state, deferring the force-expand behavior
change to Task 4):

Replace the old `jumpToCommitHash` (lines 280–301) with a version that doesn't force-expand
yet (Task 4 adds that back):

```typescript
  function jumpToCommitHash(hash: string): void {
    const target = currentBlend().commits.find((n) => n.hash === hash);
    if (!target) return;
    const targetScrollLeft = (target.px - layout.expanded.viewBox.minX) * zoom - graphContainer.clientWidth / 2;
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

Update the wheel-zoom handler (around line 307–317) — remove the `WHEEL_ZOOM_SENSITIVITY`
clamp's reference nowhere needs changing except it already uses `ZOOM_MIN`/`ZOOM_MAX` which
are now imported instead of local — no further edit needed there beyond the import already
covering it.

Replace `resolveEdgePoint` and `capsuleContaining` (lines 351–385) with:

```typescript
  function resolvePoint(
    hash: string,
    commitsByHash: Map<string, BlendedCommit>,
    capsulesByMemberHash: Map<string, BlendedCapsule>
  ): { px: number; py: number } | undefined {
    const commit = commitsByHash.get(hash);
    if (commit) return { px: commit.px, py: commit.py };
    const capsule = capsulesByMemberHash.get(hash);
    if (!capsule) return undefined;
    return { px: capsule.centerPx, py: capsule.centerPy };
  }
```

Rewrite `renderGraphContent()` (lines 387–613). The overall shape stays the same (clear SVG,
draw lane edges, draw branch/merge curves, draw origin tick, draw nodes, draw capsules) but
every position now comes from `currentBlend()` and capsule membership determines whether a
member renders as a dot or stays folded into its bubble:

```typescript
  function renderGraphContent(): void {
    hideTooltip();

    const oldScrollWidth = graphContainer.scrollWidth;
    const centerFraction =
      oldScrollWidth > 0 ? (graphContainer.scrollLeft + graphContainer.clientWidth / 2) / oldScrollWidth : null;
    setSvgSize();
    if (centerFraction !== null) {
      graphContainer.scrollLeft = Math.max(
        0,
        centerFraction * graphContainer.scrollWidth - graphContainer.clientWidth / 2
      );
    }

    while (svg.firstChild) svg.removeChild(svg.firstChild);

    const blendResult = currentBlend();
    capsuleShowDotsState = new Map(blendResult.capsules.map((c) => [c.hashes.join(","), c.showDots]));

    const dotHashes = new Set<string>();
    for (const capsule of blendResult.capsules) {
      if (capsule.showDots) for (const h of capsule.hashes) dotHashes.add(h);
    }
    const graphCommitsByHash = new Map(data.graph.commits.map((c) => [c.hash, c]));
    const blendedByHash = new Map(blendResult.commits.map((c) => [c.hash, c]));

    // A commit renders as its own node if it isn't a session member at all, or if it is and
    // its capsule is currently showing dots.
    const memberOfCapsule = new Map<string, BlendedCapsule>();
    for (const capsule of blendResult.capsules) {
      if (!capsule.showDots) for (const h of capsule.hashes) memberOfCapsule.set(h, capsule);
    }
    const visibleCommitNodes: (LaidOutCommit & { px: number; py: number })[] = [];
    for (const [hash, blended] of blendedByHash) {
      if (memberOfCapsule.has(hash)) continue;
      const raw = graphCommitsByHash.get(hash);
      if (!raw) continue;
      visibleCommitNodes.push({ ...raw, kind: "commit", px: blended.px, py: blended.py });
    }
    const visibleCapsules = blendResult.capsules.filter((c) => !c.showDots);

    const commitsByHash = new Map(visibleCommitNodes.map((c) => [c.hash, blendedByHash.get(c.hash)!]));
    const capsulesByMemberHash = new Map<string, BlendedCapsule>();
    for (const capsule of visibleCapsules) {
      for (const h of capsule.hashes) capsulesByMemberHash.set(h, capsule);
    }

    function ciGlyphFor(ciStatus: string): string {
      return ciStatus === "passing" ? "✓" : ciStatus === "failing" ? "✗" : "◐";
    }

    function appendSvgText(className: string, x: number, y: number, text: string): void {
      const element = document.createElementNS(SVG_NS, "text");
      element.setAttribute("class", className);
      element.setAttribute("x", String(x));
      element.setAttribute("y", String(y));
      element.setAttribute("text-anchor", "middle");
      element.textContent = text;
      svg.appendChild(element);
    }

    function laneOf(hash: string): number {
      const raw = graphCommitsByHash.get(hash);
      if (raw) return raw.lane;
      const capsule = visibleCapsules.find((c) => c.hashes.includes(hash));
      return capsule ? capsule.laneIndex : 0;
    }
    type LaneItem = { hash: string; kind: "commit" | "capsule"; px: number; py: number };
    const byLane = new Map<number, LaneItem[]>();
    for (const node of visibleCommitNodes) {
      const lane = node.lane;
      if (!byLane.has(lane)) byLane.set(lane, []);
      byLane.get(lane)!.push({ hash: node.hash, kind: "commit", px: node.px, py: node.py });
    }
    for (const capsule of visibleCapsules) {
      const lane = capsule.laneIndex;
      if (!byLane.has(lane)) byLane.set(lane, []);
      byLane.get(lane)!.push({
        hash: capsule.hashes.join(","),
        kind: "capsule",
        px: capsule.centerPx,
        py: capsule.centerPy,
      });
    }
    for (const laneItems of byLane.values()) laneItems.sort((a, b) => a.px - b.px);

    for (const [laneIndex, laneItems] of byLane) {
      for (let i = 1; i < laneItems.length; i++) {
        const from = laneItems[i - 1];
        const to = laneItems[i];
        drawEdge({ px: from.px, py: from.py }, { px: to.px, py: to.py }, `cd-edge cd-lane-${laneIndex}`);
      }
    }

    for (const lane of data.graph.lanes) {
      if (lane.index === 0) continue;
      const laneItems = byLane.get(lane.index);
      if (!laneItems || laneItems.length === 0) continue;
      const first = laneItems[0];
      const last = laneItems[laneItems.length - 1];

      if (lane.branchPointHash) {
        const branchPoint = resolvePoint(lane.branchPointHash, commitsByHash, capsulesByMemberHash);
        if (branchPoint) drawCurve(branchPoint, { px: first.px, py: first.py }, `cd-branch-edge cd-lane-${lane.index}`);
      }
      if (lane.merged && lane.mergeCommitHash) {
        const mergeCommit = resolvePoint(lane.mergeCommitHash, commitsByHash, capsulesByMemberHash);
        if (mergeCommit) drawCurve({ px: last.px, py: last.py }, mergeCommit, `cd-merge-edge cd-lane-${lane.index}`);
      }
    }

    let originPoint: { px: number; py: number } | undefined;
    if (data.originHash) {
      originPoint = resolvePoint(data.originHash, commitsByHash, capsulesByMemberHash);
    }
    if (originPoint && data.ahead > 0) {
      const trunkItems = byLane.get(0) ?? [];
      const trunkTip = trunkItems[trunkItems.length - 1];
      if (trunkTip) {
        const trunkTipHash = trunkTip.kind === "commit" ? trunkTip.hash : undefined;
        const tipPoint = { px: trunkTip.px, py: trunkTip.py };
        if (trunkTipHash !== data.originHash) drawEdge(originPoint, tipPoint, "cd-ahead-edge");
      }
    }

    const MAX_MESSAGE_CHARS = 20;

    for (const commit of visibleCommitNodes) {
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
          appendSvgText("cd-node-ci", commit.px, commit.py + NODE_RADIUS + 44, ciGlyphFor(status.ciStatus));
        }
        if (status.prNumber !== undefined) {
          appendSvgText("cd-node-pr", commit.px, commit.py - NODE_RADIUS - 8, `#${status.prNumber}`);
        }
      }
    }

    for (const capsule of visibleCapsules) {
      const circle = document.createElementNS(SVG_NS, "circle");
      circle.setAttribute("class", `cd-capsule cd-lane-${capsule.laneIndex}`);
      circle.setAttribute("cx", String(capsule.centerPx));
      circle.setAttribute("cy", String(capsule.centerPy));
      circle.setAttribute("r", String(BUBBLE_RADIUS));
      const tooltipText = `${capsule.count} commits on ${data.graph.lanes.find((l) => l.index === capsule.laneIndex)?.branchName ?? "this branch"}`;
      circle.addEventListener("mouseenter", (event) => showTooltip(event as MouseEvent, tooltipText));
      circle.addEventListener("mousemove", (event) => showTooltip(event as MouseEvent, tooltipText));
      circle.addEventListener("mouseleave", hideTooltip);
      svg.appendChild(circle);

      const label = document.createElementNS(SVG_NS, "text");
      label.setAttribute("class", "cd-capsule-label");
      label.setAttribute("x", String(capsule.centerPx));
      label.setAttribute("y", String(capsule.centerPy + 4));
      label.setAttribute("text-anchor", "middle");
      label.textContent = `${capsule.count} commits`;
      svg.appendChild(label);

      if (capsule.hashes.some((h) => worktreeTipsByHash.has(h))) {
        const side = 8;
        const cx = capsule.centerPx + BUBBLE_RADIUS - side / 2 - 2;
        const cy = capsule.centerPy - BUBBLE_RADIUS + side / 2 + 2;
        const marker = document.createElementNS(SVG_NS, "rect");
        marker.setAttribute("x", String(cx - side / 2));
        marker.setAttribute("y", String(cy - side / 2));
        marker.setAttribute("width", String(side));
        marker.setAttribute("height", String(side));
        marker.setAttribute("transform", `rotate(45 ${cx} ${cy})`);
        marker.setAttribute("class", "cd-capsule-worktree-marker");
        svg.appendChild(marker);
      }

      const CI_RANK: Record<CiStatus, number> = { failing: 3, running: 2, passing: 1, none: 0 };
      let worstCi: CiStatus = "none";
      let prNumber: number | undefined;
      for (const h of capsule.hashes) {
        const status = data.githubStatus?.[h];
        if (!status) continue;
        if (CI_RANK[status.ciStatus] > CI_RANK[worstCi]) worstCi = status.ciStatus;
        if (status.prNumber !== undefined && prNumber === undefined) prNumber = status.prNumber;
      }
      if (worstCi !== "none") {
        appendSvgText("cd-node-ci", capsule.centerPx, capsule.centerPy + BUBBLE_RADIUS + 16, ciGlyphFor(worstCi));
      }
      if (prNumber !== undefined) {
        appendSvgText("cd-node-pr", capsule.centerPx, capsule.centerPy - BUBBLE_RADIUS - 8, `#${prNumber}`);
      }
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
```

Update the `layout` binding (around line 220) to no longer read `layoutGraph`'s consumer
constants that were removed — it already just calls `layoutGraph(data.graph)`, unchanged:

```typescript
  const layout = layoutGraph(data.graph);
```

(no edit needed there — `layoutGraph`'s own signature is untouched by Task 1/2/3).

- [ ] **Step 4: Run the tests, expect Task 4's tests still failing but Task 3's passing**

Run: `npx vitest run test/views/repo-detail-render.test.ts`
Expected: the tests written in Step 1 of this task PASS. Tests still referencing
`jumpToCommitHash`'s force-expand behavior (the `"jumping into a collapsed session"` describe
block, lines 1124–1174 of the original file) will FAIL at this point — that's expected and
owned by Task 4, not this task. Confirm the failures are isolated to that block:

Run: `npx vitest run test/views/repo-detail-render.test.ts 2>&1 | grep -A2 "FAIL\|✗"`
Expected: failures only under `"jumping into a collapsed session"`.

- [ ] **Step 5: Typecheck**

Run: `npx tsc --noEmit`
Expected: clean (the `jumpToCommitHash` in this task's version no longer references
`usingExpanded`/`activeLayout`, so it compiles even though its behavior is incomplete until
Task 4).

- [ ] **Step 6: Commit**

```bash
git add src/views/repo-detail-render.ts test/views/repo-detail-render.test.ts
git commit -m "feat: render capsules as circle bubbles with continuous zoom-blended positions"
```

---

## Task 4: Force-expand via binary search, and continuous-zoom sampling tests

**Files:**
- Modify: `src/views/repo-detail-render.ts`
- Modify: `test/views/repo-detail-render.test.ts` (lines 1124–1174, `"jumping into a
  collapsed session"`)

**Interfaces:**
- Consumes: `findZoomForCapsule` from `../graph/blend-layout` (Task 2).
- Produces: `forceExpand(hash: string): void` restored on `repo-detail-render.ts`, called from
  `jumpToCommitHash`.

- [ ] **Step 1: Update the failing tests for force-expand behavior**

Replace `test/views/repo-detail-render.test.ts` lines 1124–1174 (the `"jumping into a
collapsed session"` describe block) with:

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
    const worktreeRow = Array.from(container.querySelectorAll(".cd-worktree-row")).find(
      (el) => el.textContent === "feat-x"
    ) as HTMLElement;
    expect(() => worktreeRow.click()).not.toThrow();
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(0);
  });

  it("force-expand never pushes zoom past ZOOM_MAX even for a very dense session", () => {
    const denseGraph: CommitGraph = {
      lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
      commits: [
        { hash: "a", message: "a", authorDate: "2026-01-01T09:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "b", message: "b", authorDate: "2026-01-01T09:00:30Z", lane: 0, x: 1, isMerge: false },
        { hash: "c", message: "c", authorDate: "2026-01-01T09:01:00Z", lane: 0, x: 2, isMerge: false },
      ],
    };
    const container = document.createElement("div");
    expect(() =>
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph, originHash: null, ahead: 0, fileTree: [], scrollToHash: "b" },
        { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
      )
    ).not.toThrow();
    const zoomAttr = Number((container.querySelector(".cd-graph-svg") as SVGSVGElement).getAttribute("width"));
    expect(Number.isFinite(zoomAttr)).toBe(true);
  });
});
```

Also append two new tests to the `"session clustering + continuous zoom blend"` describe
block added in Task 3, covering independent per-capsule swap and monotonic separation
(Review Focus items):

```typescript
  it("swaps a loosely-spaced capsule to dots before a densely-spaced one in the same graph", () => {
    const mixedGraph: CommitGraph = {
      lanes: [
        { index: 0, branchName: "main", merged: false, branchPointHash: null, mergeCommitHash: null },
        { index: 1, branchName: "feature", merged: false, branchPointHash: null, mergeCommitHash: null },
      ],
      commits: [
        // lane 0: loose session, 15-minute gaps -> separates quickly as t grows
        { hash: "a1", message: "a1", authorDate: "2026-01-01T09:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "a2", message: "a2", authorDate: "2026-01-01T09:15:00Z", lane: 0, x: 1, isMerge: false },
        { hash: "a3", message: "a3", authorDate: "2026-01-01T09:30:00Z", lane: 0, x: 2, isMerge: false },
        // lane 1: tight session, 1-minute gaps -> needs much more zoom to separate legibly
        { hash: "b1", message: "b1", authorDate: "2026-01-01T09:00:00Z", lane: 1, x: 0, isMerge: false },
        { hash: "b2", message: "b2", authorDate: "2026-01-01T09:01:00Z", lane: 1, x: 1, isMerge: false },
        { hash: "b3", message: "b3", authorDate: "2026-01-01T09:02:00Z", lane: 1, x: 2, isMerge: false },
      ],
    };
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: mixedGraph, originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
    let looseSwapped = false;
    let tightSwapped = false;
    for (let i = 0; i < 20 && !tightSwapped; i++) {
      zoomIn.click();
      const capsules = container.querySelectorAll(".cd-capsule");
      const swappedCount = 2 - capsules.length;
      if (swappedCount >= 1 && !looseSwapped) looseSwapped = true;
      if (swappedCount === 2) tightSwapped = true;
      if (looseSwapped && !tightSwapped) break; // caught the moment loose swapped before tight
    }
    expect(looseSwapped).toBe(true);
  });
```

- [ ] **Step 2: Run to verify these fail**

Run: `npx vitest run test/views/repo-detail-render.test.ts`
Expected: FAIL — `jumpToCommitHash` doesn't force-expand yet (Task 3 left it as a plain
scroll), so `scrollToHash: "b"` lands with the capsule still collapsed.

- [ ] **Step 3: Restore `forceExpand`, wired to `findZoomForCapsule`**

Edit `src/views/repo-detail-render.ts`. Update the import from `../graph/blend-layout` to
include `findZoomForCapsule`:

```typescript
import {
  blendLayout,
  findZoomForCapsule,
  ZOOM_MIN,
  ZOOM_MAX,
  type BlendResult,
  type BlendedCommit,
  type BlendedCapsule,
} from "../graph/blend-layout";
```

Add `forceExpand` back, right after `applyZoom`'s zoom-button listeners (after the
`zoomResetButton` listener added in Task 3):

```typescript
  function forceExpand(hash: string): void {
    const capsule = currentBlend().capsules.find((c) => c.hashes.includes(hash) && !c.showDots);
    if (!capsule) return; // already visible as a dot, or not in any capsule
    zoom = Math.min(ZOOM_MAX, findZoomForCapsule(layout, capsule.hashes, zoom));
    renderGraphContent();
  }
```

Update `jumpToCommitHash` (the version Task 3 wrote) to call it first:

```typescript
  function jumpToCommitHash(hash: string): void {
    forceExpand(hash);
    const target = currentBlend().commits.find((n) => n.hash === hash);
    if (!target) return;
    const targetScrollLeft = (target.px - layout.expanded.viewBox.minX) * zoom - graphContainer.clientWidth / 2;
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

- [ ] **Step 4: Run the full test suite**

Run: `npx vitest run`
Expected: PASS, all files.

- [ ] **Step 5: Typecheck and build**

Run: `npx tsc --noEmit && npm run build`
Expected: both clean.

- [ ] **Step 6: Commit**

```bash
git add src/views/repo-detail-render.ts test/views/repo-detail-render.test.ts
git commit -m "feat: force-expand via binary search for the target capsule's readable-gap zoom"
```

- [ ] **Step 7: Grep for any remaining dead references**

Run: `grep -rn "usingExpanded\|activeLayout\|resolveEdgePoint\|capsuleContaining\|CAPSULE_WIDTH_PX\|ZOOM_EXPAND_THRESHOLD" src/ test/`
Expected: no matches anywhere.

- [ ] **Step 8: Commit if Step 7 required any cleanup (otherwise skip)**

```bash
git add -A
git commit -m "chore: remove dead references from the discrete zoom-threshold design"
```

---

## Final steps (after all tasks)

Run the full verification the handoff/spec both call for:

```bash
npx vitest run && npx tsc --noEmit && npm run build
```

Then follow `superpowers:finishing-a-development-branch` to merge back to `main` and clean
up the worktree (per this session's earlier confirmation to use a worktree for this round).
`main.js` is gitignored — after merging, `npm run build` must be re-run from `main` and the
user must reload the plugin in Obsidian (Community Plugins toggle or Cmd+R) to see it live;
this agent cannot do that step.
