// test/graph/branch-attention.test.ts
import { describe, it, expect } from "vitest";
import { computeBranchAttention } from "../../src/graph/branch-attention";
import type { CommitGraph } from "../../src/types";
import type { BranchSync } from "../../src/scanner/git-log";

function lane(index: number, branchName: string, merged: boolean) {
  return { index, branchName, merged, branchPointHash: null, mergeCommitHash: null };
}
function commit(hash: string, laneIndex: number, x: number) {
  return { hash, message: hash, authorDate: "2026-01-01T00:00:00Z", lane: laneIndex, x, isMerge: false };
}
function sync(name: string, state: BranchSync["state"], extra: Partial<BranchSync> = {}): BranchSync {
  return { name, state, ahead: 0, behind: 0, originHash: null, baseHash: null, ...extra };
}

const graph: CommitGraph = {
  lanes: [lane(0, "main", true), lane(1, "open", false), lane(2, "done", true), lane(3, "ff", false)],
  commits: [commit("m1", 0, 0), commit("o1", 1, 1), commit("d1", 2, 2)], // "ff" has no commits of its own
};

describe("computeBranchAttention: not merged into main", () => {
  it("flags a branch with its own commits that has not merged into the trunk", () => {
    expect(computeBranchAttention(graph, []).get(1)?.unmerged).toBe(true);
  });

  it("does not flag a merged branch", () => {
    expect(computeBranchAttention(graph, []).get(2)?.unmerged).toBe(false);
  });

  it("does not flag the trunk itself", () => {
    expect(computeBranchAttention(graph, []).get(0)?.unmerged).toBe(false);
  });

  it("does not flag a branch that adds nothing beyond the trunk (nothing left to merge)", () => {
    expect(computeBranchAttention(graph, []).get(3)?.unmerged).toBe(false);
  });
});

describe("computeBranchAttention: not on GitHub", () => {
  const unpublished = (s: BranchSync) => computeBranchAttention(graph, [s]).get(1)?.unpublished;

  it("counts the commits on a never-published branch that are on no GitHub branch", () => {
    expect(unpublished(sync("open", "noUpstream", { notOnGithub: 3 }))).toEqual({ count: 3, text: "3 COMMITS NOT ON GITHUB" });
    expect(unpublished(sync("open", "noUpstream", { notOnGithub: 1 }))).toEqual({ count: 1, text: "1 COMMIT NOT ON GITHUB" });
  });

  it("stays quiet when a branch name isn't on GitHub but all its commits are", () => {
    expect(unpublished(sync("open", "noUpstream", { notOnGithub: 0 }))).toBeNull();
  });

  it("says plainly that it isn't on GitHub when the count is unknown", () => {
    expect(unpublished(sync("open", "noUpstream"))).toEqual({ count: null, text: "NOT ON GITHUB" });
  });

  it("counts unpushed commits on a branch that is ahead of its GitHub copy", () => {
    expect(unpublished(sync("open", "ahead", { ahead: 4, aheadNew: 2 }))).toEqual({ count: 2, text: "2 COMMITS NOT ON GITHUB" });
    expect(unpublished(sync("open", "diverged", { ahead: 3, behind: 1 }))).toEqual({ count: 3, text: "3 COMMITS NOT ON GITHUB" });
  });

  it("stays quiet when everything ahead is already on other GitHub branches", () => {
    expect(unpublished(sync("open", "ahead", { ahead: 4, aheadNew: 0 }))).toBeNull();
  });

  it("stays quiet when in sync or only behind", () => {
    expect(unpublished(sync("open", "sync"))).toBeNull();
    expect(unpublished(sync("open", "behind", { behind: 5 }))).toBeNull();
  });

  it("names the remote it was told about instead of GitHub", () => {
    const r = (s: BranchSync) => computeBranchAttention(graph, [s], "origin").get(1)?.unpublished;
    expect(r(sync("open", "noUpstream"))).toEqual({ count: null, text: "NOT ON ORIGIN" });
    expect(r(sync("open", "noUpstream", { notOnGithub: 3 }))).toEqual({ count: 3, text: "3 COMMITS NOT ON ORIGIN" });
    expect(r(sync("open", "ahead", { ahead: 1, aheadNew: 1 }))).toEqual({ count: 1, text: "1 COMMIT NOT ON ORIGIN" });
  });

  it("applies to the trunk too", () => {
    const r = computeBranchAttention(graph, [sync("main", "ahead", { ahead: 2 })]);
    expect(r.get(0)?.unpublished).toEqual({ count: 2, text: "2 COMMITS NOT ON GITHUB" });
  });
});
