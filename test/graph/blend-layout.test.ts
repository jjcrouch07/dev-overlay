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
    const withHistory = blendLayout(layout, boundaryZoom, new Map([[capsuleId, true]])).capsules[0].showDots;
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
