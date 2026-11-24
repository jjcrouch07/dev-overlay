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

  it("a file added or removed does not change the render key in glance (the tree is not shown), but still does without it", () => {
    const base = { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree } as RepoDetailData;
    const more: FileTreeNode[] = [...fileTree, { name: "b.txt", path: "/r/b.txt", relativePath: "b.txt", isDirectory: false }];
    expect(repoDetailRenderKey({ ...base, glance: true, fileTree: more })).toBe(repoDetailRenderKey({ ...base, glance: true }));
    expect(repoDetailRenderKey({ ...base, fileTree: more })).not.toBe(repoDetailRenderKey(base));
  });

  it("the render key changes with glance, so a poll still redraws when it flips", () => {
    const base = { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree } as RepoDetailData;
    expect(repoDetailRenderKey({ ...base, glance: true })).not.toBe(repoDetailRenderKey(base));
  });
});

describe("glance summary boxes", () => {
  const lane = (index: number, branchName: string, merged = false) => ({ index, branchName, merged, branchPointHash: null, mergeCommitHash: null });
  const commit = (hash: string, laneIndex: number, authorDate: string) => ({ hash, message: hash, authorDate, lane: laneIndex, x: laneIndex, isMerge: false });
  const busy: CommitGraph = {
    lanes: [lane(0, "main"), lane(1, "feat/a"), lane(2, "feat/b")],
    commits: [commit("m1", 0, "2026-01-01T00:00:00Z"), commit("a1", 1, "2026-01-09T23:30:00Z"), commit("b1", 2, "2026-01-03T00:00:00Z")],
  };
  const sync = (name: string, ahead: number) => ({ name, state: "ahead", ahead, behind: 0, originHash: null, baseHash: null }) as never;
  const boxes = (c: HTMLElement) => [...c.querySelectorAll(".cd-summary-box")].map((b) => b.textContent);

  it("shows three boxes, and no attention banner", () => {
    const c = render({ glance: true, graph: busy, branchSync: [sync("feat/a", 2)] });
    expect(c.querySelectorAll(".cd-summary .cd-summary-box")).toHaveLength(3);
    expect(c.querySelector(".cd-attention-bar")).toBeNull();
  });

  it("says how many branches have work only on this machine, how many wait to merge, and the newest commit's age", () => {
    const t = boxes(render({ glance: true, graph: busy, branchSync: [sync("feat/a", 2)] }));
    expect(t[0]).toContain("1 branch has work only on this machine");
    expect(t[1]).toContain("2 branches waiting to merge");
    expect(t[2]).toContain("Last commit");
    expect(t[2]).toContain("30m ago"); // newest commit a1 is 30 minutes before `now`
  });

  it("uses singular wording for one", () => {
    const one: CommitGraph = { lanes: [lane(0, "main"), lane(1, "feat/a")], commits: [commit("m1", 0, "2026-01-01T00:00:00Z"), commit("a1", 1, "2026-01-02T00:00:00Z")] };
    const t = boxes(render({ glance: true, graph: one, branchSync: [sync("feat/a", 1)] }));
    expect(t[0]).toContain("1 branch has work only on this machine");
    expect(t[1]).toContain("1 branch waiting to merge");
  });

  it("uses plural wording for several, and counts a branch once however many commits it has", () => {
    const t = boxes(render({ glance: true, graph: busy, branchSync: [sync("feat/a", 2), sync("feat/b", 40)] }));
    expect(t[0]).toContain("2 branches have work only on this machine");
  });

  it("says so when nothing needs attention, naming the remote", () => {
    const quiet: CommitGraph = { lanes: [lane(0, "main")], commits: [commit("m1", 0, "2026-01-01T00:00:00Z")] };
    expect(boxes(render({ glance: true, graph: quiet }))[0]).toContain("Everything is on GitHub");
    expect(boxes(render({ glance: true, graph: quiet, remoteName: "origin" }))[0]).toContain("Everything is on origin");
    expect(boxes(render({ glance: true, graph: quiet }))[1]).toContain("Nothing waiting to merge");
  });

  it("an empty graph shows 'No commits yet' and does not throw or print NaN", () => {
    const t = boxes(render({ glance: true, graph: { lanes: [], commits: [] } }));
    expect(t[2]).toContain("No commits yet");
    expect(t.join("")).not.toContain("NaN");
  });

  it("a commit dated after now reads 'just now'", () => {
    const future: CommitGraph = { lanes: [lane(0, "main")], commits: [commit("m1", 0, "2026-02-01T00:00:00Z")] };
    expect(boxes(render({ glance: true, graph: future }))[2]).toContain("just now");
  });

  it("the boxes are display-only: no buttons", () => {
    expect(render({ glance: true, graph: busy }).querySelectorAll(".cd-summary button")).toHaveLength(0);
  });

  it("every toned box carries its own icon, including the all-clear ones", () => {
    const c = render({ glance: true, graph: busy });
    const toned = [...c.querySelectorAll(".cd-summary-box")].filter((b) => /cd-summary-(bad|warn|ok)/.test(b.className));
    expect(toned.length).toBeGreaterThan(0);
    for (const b of toned) expect(b.querySelector("svg.cd-summary-icon")).not.toBeNull();
  });

  it("without glance the attention banner is unchanged and no boxes render", () => {
    const c = render({ graph: busy, branchSync: [sync("feat/a", 2)] });
    expect(c.querySelector(".cd-summary")).toBeNull();
    expect(c.querySelector(".cd-attention-bar")).not.toBeNull();
  });
});
