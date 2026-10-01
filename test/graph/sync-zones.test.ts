// test/graph/sync-zones.test.ts
import { describe, it, expect } from "vitest";
import { computeSyncZones } from "../../src/graph/sync-zones";
import type { CommitGraph } from "../../src/types";
import type { BranchSync } from "../../src/scanner/git-log";

function commit(hash: string, lane: number, x: number) {
  return { hash, message: hash, authorDate: "2026-01-01T00:00:00Z", lane, x, isMerge: false };
}

const graph: CommitGraph = {
  lanes: [
    { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null },
    { index: 1, branchName: "feat", merged: false, branchPointHash: "m1", mergeCommitHash: null },
    { index: 2, branchName: "done", merged: true, branchPointHash: "m1", mergeCommitHash: "m3" },
    { index: 3, branchName: "wip", merged: false, branchPointHash: "m2", mergeCommitHash: null },
  ],
  commits: [
    commit("m1", 0, 1),
    commit("m2", 0, 2),
    commit("m3", 0, 3),
    commit("f1", 1, 2),
    commit("f2", 1, 3),
    commit("d1", 2, 2),
    commit("w1", 3, 3),
  ],
};

function sync(name: string, state: BranchSync["state"], baseHash: string | null, ahead = 0, behind = 0): BranchSync {
  return { name, state, ahead, behind, originHash: baseHash, baseHash };
}

describe("computeSyncZones", () => {
  it("returns no zones when every branch is in sync", () => {
    const zones = computeSyncZones(graph, [
      sync("main", "sync", "m3"),
      sync("feat", "sync", "f2"),
      sync("wip", "sync", "w1"),
    ]);
    expect(zones).toEqual([]);
  });

  it("anchors an out-of-sync lane at its boundary commit and keeps the counts", () => {
    const zones = computeSyncZones(graph, [sync("main", "ahead", "m2", 1, 0), sync("feat", "sync", "f2")]);
    expect(zones).toEqual([
      { laneIndex: 0, branchName: "main", state: "ahead", ahead: 1, behind: 0, anchorHash: "m2" },
    ]);
  });

  it("skips a branch that has already merged back, but never the trunk", () => {
    const zones = computeSyncZones(graph, [
      sync("main", "behind", "m3", 0, 2),
      sync("done", "ahead", "d1", 1, 0),
    ]);
    expect(zones.map((z) => z.branchName)).toEqual(["main"]);
  });

  it("anchors a branch with no upstream at its branch-off point", () => {
    const zones = computeSyncZones(graph, [sync("wip", "noUpstream", null)]);
    expect(zones).toEqual([
      { laneIndex: 3, branchName: "wip", state: "noUpstream", ahead: 0, behind: 0, anchorHash: "m2" },
    ]);
  });

  it("falls back to the lane's earliest commit when a no-upstream branch has no branch point", () => {
    const zones = computeSyncZones(graph, [sync("main", "noUpstream", null)]);
    expect(zones[0].anchorHash).toBe("m1");
  });

  it("ignores branch-sync entries that match no lane", () => {
    expect(computeSyncZones(graph, [sync("ghost", "ahead", "m1", 1, 0)])).toEqual([]);
  });
});
