import { describe, it, expect } from "vitest";
import { renderRepoDetail, repoDetailRenderKey } from "../../src/views/repo-detail-render";
import type { CommitGraph, RepoDetailData } from "../../src/views/repo-detail-render";
import type { FileTreeNode, WorktreeInfo } from "../../src/types";

const callbacks = {
  onStartClaudeCode: () => {},
  loadFileContent: async () => ({ isBinary: false, content: "" }),
  highlight: (c: string) => c,
};

const graph: CommitGraph = {
  lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
  commits: [{ hash: "c1", message: "first", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false }],
};
const fileTree: FileTreeNode[] = [{ name: "a.txt", path: "/r/a.txt", relativePath: "a.txt", isDirectory: false }];
const wt = (path: string, branch: string): WorktreeInfo => ({ path, branch, isMain: path === "/r", lastCommitHash: "c1", lastCommitMessage: "first", lastCommitDate: "2026-01-01T00:00:00Z" });

function render(extra: Partial<RepoDetailData> = {}): HTMLElement {
  const container = document.createElement("div");
  renderRepoDetail(
    container,
    { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree, worktrees: [wt("/r", "main"), wt("/r/.claude/worktrees/x", "feat")], selectedWorktreePath: "/r", now: Date.parse("2026-01-10T00:00:00Z"), ...extra },
    callbacks
  );
  return container;
}

describe("glance layout", () => {
  it("keeps the worktree list but drops the file tree and viewer", () => {
    const c = render({ glance: true });
    expect(c.querySelectorAll(".cd-worktree-panel .cd-worktree-row")).toHaveLength(2);
    expect(c.querySelector(".cd-tree-panel")).toBeNull();
    expect(c.querySelector(".cd-content-panel")).toBeNull();
    expect(c.textContent).not.toContain("Files");
  });

  it("without glance the file tree and viewer render as before", () => {
    const c = render();
    expect(c.querySelector(".cd-tree-panel")).not.toBeNull();
    expect(c.querySelector(".cd-content-panel")).not.toBeNull();
  });

  it("with no worktree list (the caller omits it for a single-worktree repo) nothing renders under the timeline in glance", () => {
    const c = render({ glance: true, worktrees: undefined });
    expect(c.querySelector(".cd-worktree-panel")).toBeNull();
    expect(c.querySelector(".cd-tree-panel")).toBeNull();
  });

  it("the render key changes with glance, so a poll still redraws when it flips", () => {
    const base = { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree } as RepoDetailData;
    expect(repoDetailRenderKey({ ...base, glance: true })).not.toBe(repoDetailRenderKey(base));
  });
});
