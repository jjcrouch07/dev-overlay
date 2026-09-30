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
