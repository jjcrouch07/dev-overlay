// test/graph/lane-order.test.ts
import { describe, it, expect } from "vitest";
import { buildCommitGraph } from "../../src/graph/build-graph";
import { laneY } from "../../src/graph/layout-graph";
import type { CommitInfo, BranchTip } from "../../src/types";

function c(hash: string, parents: string[], date: string): CommitInfo {
  return { hash, parents, refs: [], message: hash, authorDate: date };
}

// main: c1 - c2 - M1(merges B) - M2(merges A and D together).
// C is never merged. By tip date the branches would be A, B, C, D, which puts A above main and D
// below it even though they merge in the same commit.
const commits: CommitInfo[] = [
  c("c1", [], "2026-01-01T00:00:00Z"),
  c("c2", ["c1"], "2026-01-02T00:00:00Z"),
  c("a1", ["c1"], "2026-01-03T00:00:00Z"),
  c("b1", ["c1"], "2026-01-04T00:00:00Z"),
  c("c9", ["c2"], "2026-01-05T00:00:00Z"),
  c("d1", ["c2"], "2026-01-06T00:00:00Z"),
  c("M1", ["c2", "b1"], "2026-01-10T00:00:00Z"),
  c("M2", ["M1", "a1", "d1"], "2026-01-12T00:00:00Z"),
];
const tips: BranchTip[] = [
  { name: "main", tipHash: "M2" },
  { name: "A", tipHash: "a1" },
  { name: "B", tipHash: "b1" },
  { name: "C", tipHash: "c9" },
  { name: "D", tipHash: "d1" },
];

// Distance above (negative) or below (positive) main's row.
const yOf = (graph: ReturnType<typeof buildCommitGraph>, name: string) =>
  laneY(graph.lanes.find((l) => l.branchName === name)!.index) - laneY(0);

describe("lane order", () => {
  it("puts branches that merge into the same commit next to each other, on the same side of main", () => {
    const graph = buildCommitGraph(commits, tips, "main");
    const a = yOf(graph, "A");
    const d = yOf(graph, "D");
    expect(Math.sign(a)).toBe(Math.sign(d));
    expect(Math.abs(a - d)).toBe(70);
  });

  it("keeps main on its own row between the two blocks", () => {
    const graph = buildCommitGraph(commits, tips, "main");
    const ys = graph.lanes.map((l) => laneY(l.index));
    expect(new Set(ys).size).toBe(ys.length); // no two branches share a row
    expect(graph.lanes[0].branchName).toBe("main");
    expect(graph.lanes[0].index).toBe(0);
  });

  it("orders blocks by when they merged, earliest merge furthest from main's neighbours", () => {
    const graph = buildCommitGraph(commits, tips, "main");
    const sorted = graph.lanes.filter((l) => l.index !== 0).sort((x, y) => laneY(x.index) - laneY(y.index));
    // top to bottom: B (merged first), A, D (merged together), then C (never merged) below main
    expect(sorted.map((l) => l.branchName)).toEqual(["B", "A", "D", "C"]);
  });

  it("keeps every commit on its own branch's row", () => {
    const graph = buildCommitGraph(commits, tips, "main");
    const laneOf = (name: string) => graph.lanes.find((l) => l.branchName === name)!.index;
    expect(graph.commits.find((x) => x.hash === "a1")!.lane).toBe(laneOf("A"));
    expect(graph.commits.find((x) => x.hash === "d1")!.lane).toBe(laneOf("D"));
    expect(graph.commits.find((x) => x.hash === "c9")!.lane).toBe(laneOf("C"));
  });

  describe("mirrored around main", () => {
    // P,Q merge together first; R,S merge together later. Within each pair the later-starting
    // branch (Q, S) should be nearest main: a farther branch's connector then passes the nearer
    // branch's row before that branch begins, instead of cutting across it.
    const mirrored: CommitInfo[] = [
      c("c1", [], "2026-01-01T00:00:00Z"),
      c("c2", ["c1"], "2026-01-02T00:00:00Z"),
      c("c3", ["c2"], "2026-01-03T00:00:00Z"),
      c("p1", ["c1"], "2026-01-04T00:00:00Z"),
      c("q1", ["c2"], "2026-01-05T00:00:00Z"),
      c("r1", ["c1"], "2026-01-06T00:00:00Z"),
      c("s1", ["c3"], "2026-01-07T00:00:00Z"),
      c("M1", ["c3", "p1", "q1"], "2026-01-10T00:00:00Z"),
      c("M2", ["M1", "r1", "s1"], "2026-01-12T00:00:00Z"),
    ];
    const mirroredTips: BranchTip[] = [
      { name: "main", tipHash: "M2" },
      { name: "P", tipHash: "p1" },
      { name: "Q", tipHash: "q1" },
      { name: "R", tipHash: "r1" },
      { name: "S", tipHash: "s1" },
    ];

    it("puts the later-starting branch of each block nearest main, on both sides", () => {
      const graph = buildCommitGraph(mirrored, mirroredTips, "main");
      expect(yOf(graph, "Q")).toBeLessThan(0); // above main
      expect(yOf(graph, "P")).toBeLessThan(yOf(graph, "Q")); // P further up than Q
      expect(yOf(graph, "S")).toBeGreaterThan(0); // below main
      expect(yOf(graph, "R")).toBeGreaterThan(yOf(graph, "S")); // R further down than S
    });

    it("puts the earliest merge on the outside of each block", () => {
      const graph = buildCommitGraph(mirrored, mirroredTips, "main");
      expect(Math.abs(yOf(graph, "P"))).toBeGreaterThan(Math.abs(yOf(graph, "Q")));
      expect(Math.abs(yOf(graph, "R"))).toBeGreaterThan(Math.abs(yOf(graph, "S")));
    });
  });

  it("puts a lone branch on the first row above main", () => {
    const graph = buildCommitGraph(commits, [tips[0], tips[1]], "main");
    expect(graph.lanes.find((l) => l.branchName === "A")!.index).toBe(1);
  });
});
