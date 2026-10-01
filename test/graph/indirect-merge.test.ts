// test/graph/indirect-merge.test.ts
import { describe, it, expect } from "vitest";
import { buildCommitGraph } from "../../src/graph/build-graph";
import type { CommitInfo, BranchTip } from "../../src/types";

function commit(hash: string, parents: string[], authorDate: string): CommitInfo {
  return { hash, parents, refs: [], message: hash, authorDate };
}

// main merges "g"; "g" had earlier merged "f". So f reaches main only through g.
//   c1 - c2 ---------- c3 (main)
//    \                /
//     g1 ---- g2 ----+   (g)
//      \     /
//       f1 --+           (f)
const commits: CommitInfo[] = [
  commit("c1", [], "2026-01-01T00:00:00Z"),
  commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
  commit("f1", ["c1"], "2026-01-03T00:00:00Z"),
  commit("g1", ["c1"], "2026-01-03T06:00:00Z"),
  commit("g2", ["g1", "f1"], "2026-01-04T00:00:00Z"),
  commit("c3", ["c2", "g2"], "2026-01-05T00:00:00Z"),
  commit("w1", ["c2"], "2026-01-03T12:00:00Z"), // never merged anywhere
];
const tips: BranchTip[] = [
  { name: "main", tipHash: "c3" },
  { name: "f", tipHash: "f1" },
  { name: "g", tipHash: "g2" },
  { name: "wip", tipHash: "w1" },
];

describe("merge detection", () => {
  const graph = buildCommitGraph(commits, tips, "main");
  const lane = (name: string) => graph.lanes.find((l) => l.branchName === name)!;

  it("still connects a branch whose tip is a direct parent of a trunk commit", () => {
    expect(lane("g").merged).toBe(true);
    expect(lane("g").mergeCommitHash).toBe("c3");
  });

  it("connects a branch that reached the trunk by way of another branch", () => {
    expect(lane("f").merged).toBe(true);
    expect(lane("f").mergeCommitHash).toBe("c3");
  });

  it("leaves a branch that never reached the trunk unmerged", () => {
    expect(lane("wip").merged).toBe(false);
    expect(lane("wip").mergeCommitHash).toBeNull();
  });
});
