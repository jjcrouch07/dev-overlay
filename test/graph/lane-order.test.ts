// test/graph/lane-order.test.ts
import { describe, it, expect } from "vitest";
import { buildCommitGraph } from "../../src/graph/build-graph";
import type { CommitInfo, BranchTip } from "../../src/types";

// The display index alternates above/below the trunk (odd above, even below), further out as it grows.
function laneY(laneIndex: number): number {
  const group = Math.ceil(laneIndex / 2);
  const direction = laneIndex === 0 ? 0 : laneIndex % 2 === 1 ? -1 : 1;
  return 110 + direction * group * 70;
}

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

  describe("reads in time order, top to bottom", () => {
    // P,Q merge together first; R,S merge together later. Rows run earliest to latest down the
    // page with main in the middle, so a branch is never out of sequence with its neighbours.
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

    it("runs P, Q above main and R, S below it, each side earliest first", () => {
      const graph = buildCommitGraph(mirrored, mirroredTips, "main");
      expect(yOf(graph, "P")).toBeLessThan(yOf(graph, "Q"));
      expect(yOf(graph, "Q")).toBeLessThan(0);
      expect(yOf(graph, "R")).toBeGreaterThan(0);
      expect(yOf(graph, "R")).toBeLessThan(yOf(graph, "S"));
    });
  });

  describe("branches that merged into the same commit", () => {
    // X started first but was last touched late (Jan 9); Y started late but was last touched
    // early (Jan 4). Both merge in M. They are ordered by when they were last touched, so
    // branches that were active at the same time end up side by side.
    const together: CommitInfo[] = [
      c("c1", [], "2026-01-01T00:00:00Z"),
      c("c2", ["c1"], "2026-01-02T00:00:00Z"),
      c("c3", ["c2"], "2026-01-03T00:00:00Z"),
      c("y1", ["c3"], "2026-01-04T00:00:00Z"),
      c("x1", ["c1"], "2026-01-09T00:00:00Z"),
      c("M", ["c3", "x1", "y1"], "2026-01-12T00:00:00Z"),
    ];
    const togetherTips: BranchTip[] = [
      { name: "main", tipHash: "M" },
      { name: "X", tipHash: "x1" },
      { name: "Y", tipHash: "y1" },
    ];

    it("orders them by their last commit, not by when they started", () => {
      const graph = buildCommitGraph(together, togetherTips, "main");
      expect(yOf(graph, "Y")).toBeLessThan(yOf(graph, "X"));
    });
  });

  it("puts a lone branch on the first row above main", () => {
    const graph = buildCommitGraph(commits, [tips[0], tips[1]], "main");
    expect(graph.lanes.find((l) => l.branchName === "A")!.index).toBe(1);
  });
});
