import { describe, it, expect } from "vitest";
import { buildGraphForView } from "../../src/graph/graph-view";
import { computeBranchAttention } from "../../src/graph/branch-attention";
import type { CommitInfo, BranchTip, GraphLane, CommitGraph } from "../../src/types";

const c = (hash: string, parents: string[], day: string): CommitInfo => ({ hash, parents, refs: [], message: hash, authorDate: `2026-10-${day}T12:00:00Z` });

// main stays at "base". The team merges into Development: feat-a is merged there, feat-b is not.
const commits: CommitInfo[] = [
  c("base", [], "04"),
  c("D1", ["base"], "10"),
  c("A1", ["base"], "11"),
  c("M", ["D1", "A1"], "12"),
  c("B1", ["base"], "13"),
];
const localTips: BranchTip[] = [
  { name: "main", tipHash: "base" },
  { name: "Development", tipHash: "M" },
  { name: "feat-a", tipHash: "A1" },
  { name: "feat-b", tipHash: "B1" },
];
const input = { commits, localTips, remoteTips: [] as BranchTip[], trunkName: "main" };
const lane = (g: CommitGraph, name: string): GraphLane => g.lanes.find((l) => l.branchName === name)!;

describe("the branch things are merged into", () => {
  it("keeps main as the top lane", () => {
    const g = buildGraphForView({ ...input, mergeTarget: "Development" });
    expect(g.lanes[0].branchName).toBe("main");
  });

  it("marks which branches have reached it, and which one it is", () => {
    const g = buildGraphForView({ ...input, mergeTarget: "Development" });
    expect(lane(g, "feat-a").mergedIntoTarget).toBe(true);
    expect(lane(g, "feat-b").mergedIntoTarget).toBe(false);
    expect(lane(g, "main").mergedIntoTarget).toBe(true);
    expect(lane(g, "Development").isMergeTarget).toBe(true);
    expect(lane(g, "feat-a").isMergeTarget).toBeFalsy();
  });

  it("marks nothing when no other branch is chosen", () => {
    const g = buildGraphForView(input);
    expect(g.lanes.every((l) => l.mergedIntoTarget === undefined && l.isMergeTarget === undefined)).toBe(true);
  });

  it("changes which branches are called unmerged, without moving any lane", () => {
    const before = buildGraphForView(input);
    const after = buildGraphForView({ ...input, mergeTarget: "Development" });
    expect(after.lanes.map((l) => l.branchName)).toEqual(before.lanes.map((l) => l.branchName));
    const unmerged = (g: CommitGraph) =>
      g.lanes.filter((l) => computeBranchAttention(g, []).get(l.index)?.unmerged).map((l) => l.branchName).sort();
    expect(unmerged(before)).toEqual(["Development", "feat-a", "feat-b"]); // measured against main
    expect(unmerged(after)).toEqual(["feat-b"]); // measured against Development
  });
});
