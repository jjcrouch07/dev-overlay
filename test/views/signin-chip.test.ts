import { describe, it, expect } from "vitest";
import { renderRepoDetail, repoDetailRenderKey } from "../../src/views/repo-detail-render";
import type { CommitGraph, RepoDetailCallbacks, RepoDetailData } from "../../src/views/repo-detail-render";

const graph: CommitGraph = {
  lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
  commits: [{ hash: "a", message: "first", authorDate: "2026-01-01T12:00:00", lane: 0, x: 0, isMerge: false }],
};
const callbacks: RepoDetailCallbacks = {
  onStartClaudeCode: () => {},
  loadFileContent: async () => ({ isBinary: false as const, content: "" }),
  highlight: (c: string) => c,
  onRefresh: async () => {},
};
const data = (over: Partial<RepoDetailData> = {}): RepoDetailData => ({
  repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [], now: Date.UTC(2026, 0, 2), ...over,
});
function render(over: Partial<RepoDetailData> = {}): HTMLElement {
  const c = document.createElement("div");
  renderRepoDetail(c, data(over), callbacks);
  return c;
}
const chip = (c: HTMLElement) => c.querySelector(".cd-zoom-bar .cd-signin-warning") as HTMLElement | null;

describe("the sign-in warning chip", () => {
  it("is not drawn when the sign-in is fine", () => {
    expect(chip(render())).toBeNull();
    expect(chip(render({ signInFailed: false }))).toBeNull();
  });

  it("is drawn in the zoom bar, right before the Refresh button, naming the remote", () => {
    const c = render({ signInFailed: true, remoteName: "GitHub" });
    const el = chip(c)!;
    expect(el.textContent).toContain("GitHub sign-in failed");
    expect(el.nextElementSibling?.classList.contains("cd-refresh")).toBe(true);
  });

  it("says origin for a remote that is not GitHub", () => {
    expect(chip(render({ signInFailed: true, remoteName: "origin" }))!.textContent).toContain("origin sign-in failed");
  });

  it("explains itself on hover and to screen readers, with what to do", () => {
    const el = chip(render({ signInFailed: true, remoteName: "GitHub" }))!;
    expect(el.title).toContain("remote branches may be out of date");
    expect(el.title).toContain("git fetch");
    expect(el.getAttribute("role")).toBe("status");
  });

  it("changes the render key, so the chip appears and clears without a reload", () => {
    expect(repoDetailRenderKey(data({ signInFailed: true }))).not.toBe(repoDetailRenderKey(data()));
  });
});
