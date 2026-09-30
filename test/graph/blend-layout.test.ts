import { describe, it, expect } from "vitest";
import {
  smoothstep,
  zoomT,
  blendLayout,
  blendedViewBox,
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
      const sortedPx = [...blendLayout(layout, mid).commits.map((c) => c.px)].sort((x, y) => x - y);
      const minGap = sortedPx[1] - sortedPx[0];
      if (minGap < READABLE_GAP_PX) lo = mid; else hi = mid;
    }
    const boundaryZoom = hi; // just past the raw floor, inside the hysteresis band on entry
    const capsuleId = "a,b,c";
    const noHistory = blendLayout(layout, boundaryZoom).capsules[0].showDots;
    const withHistory = blendLayout(layout, boundaryZoom, new Map([[capsuleId, true]])).capsules[0].showDots;
    // Proves the band actually exists: the same zoom reads differently depending on prior
    // state — without history it's still a bubble (hasn't cleared floor+hysteresis yet), with
    // history it stays dots (hasn't dropped below floor-hysteresis yet).
    expect(noHistory).toBe(false);
    expect(withHistory).toBe(true);
  });
});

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

  it("stays within [ZOOM_MIN, ZOOM_MAX] for a capsule whose members are simultaneous", () => {
    // Three same-instant commits: SPACING_MIN_PX (40) still separates them at full expansion,
    // which clears READABLE_GAP_PX + HYSTERESIS_PX (28) — so this capsule DOES resolve, near
    // the top of the zoom range, rather than exercising the "never clears" early-return below.
    // That branch is not reachable through any real fixture under the current constants
    // (SPACING_MIN_PX > READABLE_GAP_PX + HYSTERESIS_PX): this test instead pins the ordinary
    // bounded-search behavior for the hardest case the real formula can produce.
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
    expect(zoom).toBeGreaterThanOrEqual(ZOOM_MIN);
    expect(zoom).toBeLessThanOrEqual(ZOOM_MAX);
    expect(blendLayout(layout, zoom).capsules[0].showDots).toBe(true);
  });

  it("returns ZOOM_MAX outright when the target capsule can never clear the floor", () => {
    // Directly exercises the early-return branch that the constant relationship above makes
    // unreachable through layoutGraph output: a capsule whose members are already coincident
    // (zero gap at every zoom) can never clear any positive floor.
    const layout = {
      collapsed: { nodes: [{ kind: "capsule" as const, laneIndex: 0, hashes: ["a", "b"], count: 2, px: 0, py: 0, radius: 14 }], viewBox: { minX: 0, minY: 0, width: 0, height: 0 } },
      expanded: {
        nodes: [
          { hash: "a", message: "a", authorDate: "2026-01-01T09:00:00Z", lane: 0, x: 0, isMerge: false, kind: "commit" as const, px: 0, py: 0 },
          { hash: "b", message: "b", authorDate: "2026-01-01T09:00:00Z", lane: 0, x: 0, isMerge: false, kind: "commit" as const, px: 0, py: 0 },
        ],
        viewBox: { minX: 0, minY: 0, width: 0, height: 0 },
      },
    };
    const zoom = findZoomForCapsule(layout, ["a", "b"], ZOOM_MIN);
    expect(zoom).toBe(ZOOM_MAX);
  });
});

describe("blendedViewBox", () => {
  it("shrinks to the actual blended extent at low zoom, well inside the expanded layout's own viewBox", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("a", 0, "2026-01-01T09:00:00Z"),
        commit("b", 0, "2026-01-01T09:05:00Z"),
        commit("c", 0, "2026-01-01T09:10:00Z"),
        commit("d", 0, "2026-03-01T09:00:00Z"),
      ],
    };
    const layout = layoutGraph(graph);
    const result = blendLayout(layout, ZOOM_MIN);
    const vb = blendedViewBox(result);
    expect(vb.width).toBeLessThan(layout.expanded.viewBox.width);
  });

  it("every blended node fits within the returned viewBox", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("a", 0, "2026-01-01T09:00:00Z"),
        commit("b", 0, "2026-01-01T09:05:00Z"),
        commit("c", 0, "2026-01-01T09:10:00Z"),
        commit("d", 0, "2026-03-01T09:00:00Z"),
      ],
    };
    const layout = layoutGraph(graph);
    for (const zoom of [ZOOM_MIN, 1, ZOOM_MAX]) {
      const result = blendLayout(layout, zoom);
      const vb = blendedViewBox(result);
      for (const c of result.commits) {
        expect(c.px).toBeGreaterThanOrEqual(vb.minX);
        expect(c.px).toBeLessThanOrEqual(vb.minX + vb.width);
      }
    }
  });
});
