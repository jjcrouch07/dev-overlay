import { describe, it, expect } from "vitest";
import { summarize } from "../../src/graph/glance-summary";
import type { CommitGraph } from "../../src/types";
import type { BranchSync } from "../../src/scanner/git-log";

const lane = (index: number, branchName: string, merged = false) => ({ index, branchName, merged, branchPointHash: null, mergeCommitHash: null });
const c = (hash: string, lane: number, authorDate: string) => ({ hash, message: hash, authorDate, lane, x: 0, isMerge: false });
const sync = (name: string, over: Partial<BranchSync>): BranchSync =>
  ({ name, state: "sync", ahead: 0, behind: 0, originHash: null, baseHash: null, ...over }) as BranchSync;

const graph: CommitGraph = {
  lanes: [lane(0, "main"), lane(1, "feat/a"), lane(2, "feat/b"), lane(3, "old", true)],
  commits: [c("m1", 0, "2026-01-01T00:00:00Z"), c("a1", 1, "2026-01-05T00:00:00Z"), c("b1", 2, "2026-01-03T00:00:00Z"), c("o1", 3, "2026-01-02T00:00:00Z")],
};

describe("summarize", () => {
  it("counts branches that have commits on no GitHub branch, whether or not the commit count is known", () => {
    const s = summarize(graph, [sync("feat/a", { state: "ahead", ahead: 2 }), sync("feat/b", { state: "noUpstream" })], "GitHub");
    expect(s.unpublishedBranches).toBe(2);
  });

  it("does not report a commit total: per-branch counts overlap when branches share history", () => {
    const s = summarize(graph, [sync("feat/a", { state: "ahead", ahead: 5 }), sync("feat/b", { state: "ahead", ahead: 5 })], "GitHub");
    expect(s).not.toHaveProperty("unpublishedCommits");
  });

  it("counts branches waiting to merge (not the trunk, not already merged)", () => {
    expect(summarize(graph, [], "GitHub").waitingToMerge).toBe(2);
  });

  it("reports the newest commit's date", () => {
    expect(summarize(graph, [], "GitHub").newestCommitIso).toBe("2026-01-05T00:00:00Z");
  });

  it("an empty graph is all zeros and no date, without throwing", () => {
    expect(summarize({ lanes: [], commits: [] }, [], "GitHub")).toEqual({ unpublishedBranches: 0, waitingToMerge: 0, newestCommitIso: null });
  });
});
