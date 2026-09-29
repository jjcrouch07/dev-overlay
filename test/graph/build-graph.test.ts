// test/graph/build-graph.test.ts
import { describe, it, expect } from "vitest";
import { buildCommitGraph } from "../../src/graph/build-graph";
import type { CommitInfo, BranchTip } from "../../src/types";

const commits: CommitInfo[] = [
  { hash: "c1", parents: [], refs: [], message: "init", authorDate: "2026-01-01T00:00:00Z" },
  { hash: "c2", parents: ["c1"], refs: [], message: "branch point", authorDate: "2026-01-02T00:00:00Z" },
  { hash: "f1", parents: ["c2"], refs: [], message: "feature work 1", authorDate: "2026-01-03T00:00:00Z" },
  { hash: "f2", parents: ["f1"], refs: [], message: "feature work 2", authorDate: "2026-01-04T00:00:00Z" },
  { hash: "c3", parents: ["c2"], refs: [], message: "trunk continues", authorDate: "2026-01-03T12:00:00Z" },
  { hash: "m1", parents: ["c3", "f2"], refs: [], message: "merge feature", authorDate: "2026-01-05T00:00:00Z" },
  { hash: "c4", parents: ["m1"], refs: [], message: "after merge", authorDate: "2026-01-06T00:00:00Z" },
];
const branchTips: BranchTip[] = [
  { name: "main", tipHash: "c4" },
  { name: "feature", tipHash: "f2" },
];

describe("buildCommitGraph", () => {
  it("puts trunk first-parent history on lane 0", () => {
    const graph = buildCommitGraph(commits, branchTips, "main");
    const trunkHashes = graph.commits.filter((c) => c.lane === 0).map((c) => c.hash);
    expect(trunkHashes).toEqual(["c1", "c2", "c3", "m1", "c4"]);
  });

  it("puts the feature branch on its own lane, branching from the shared commit", () => {
    const graph = buildCommitGraph(commits, branchTips, "main");
    const featureLane = graph.lanes.find((l) => l.branchName === "feature");
    expect(featureLane?.index).toBe(1);
    expect(featureLane?.branchPointHash).toBe("c2");
    const featureHashes = graph.commits.filter((c) => c.lane === 1).map((c) => c.hash);
    expect(featureHashes).toEqual(["f1", "f2"]);
  });

  it("marks a branch merged when its tip is a parent of a trunk commit", () => {
    const graph = buildCommitGraph(commits, branchTips, "main");
    const featureLane = graph.lanes.find((l) => l.branchName === "feature");
    expect(featureLane?.merged).toBe(true);
    expect(featureLane?.mergeCommitHash).toBe("m1");
  });

  it("marks a branch open when its tip never merges into trunk", () => {
    const openBranchTips: BranchTip[] = [
      { name: "main", tipHash: "c3" },
      { name: "wip", tipHash: "f2" },
    ];
    const openCommits = commits.filter((c) => c.hash !== "m1" && c.hash !== "c4");
    const graph = buildCommitGraph(openCommits, openBranchTips, "main");
    const wipLane = graph.lanes.find((l) => l.branchName === "wip");
    expect(wipLane?.merged).toBe(false);
    expect(wipLane?.mergeCommitHash).toBeNull();
  });
});
