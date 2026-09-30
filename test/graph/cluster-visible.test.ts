import { describe, it, expect } from "vitest";
import { clusterVisible, MIN_DOT_GAP_PX } from "../../src/graph/cluster-visible";
import { layoutTimeline } from "../../src/graph/layout-graph";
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
    const graph = graphWith([
      { hash: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0 },
      { hash: "b", authorDate: "2026-01-01T00:01:00Z", lane: 0 },
    ]);
    const layout = layoutTimeline(graph);
    const pxPerMinute = (MIN_DOT_GAP_PX - 1) / 1;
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
    const pxPerMinute = (MIN_DOT_GAP_PX + 1) / 1;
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
    expect(bubble.centerX).toBeCloseTo((0 + 1 + 2) / 3, 5);
  });

  it("a commit far outside [visibleStartMs, visibleEndMs] does not affect an on-screen cluster's center", () => {
    const graph = graphWith([
      { hash: "far", authorDate: "2025-01-01T00:00:00Z", lane: 0 },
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
    expect(nodes.some((n) => n.kind === "dot" && n.hash === "far")).toBe(false);
  });

  it("a cluster whose mean x is outside the strict visible range is not returned at all", () => {
    const graph = graphWith([
      { hash: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0 },
      { hash: "b", authorDate: "2026-01-01T00:01:00Z", lane: 0 },
    ]);
    const layout = layoutTimeline(graph);
    const pxPerMinute = MIN_DOT_GAP_PX - 1;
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
