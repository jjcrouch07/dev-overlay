// test/views/graph-view-switch.test.ts
import { describe, it, expect, vi } from "vitest";
import { renderRepoDetail, repoDetailRenderKey } from "../../src/views/repo-detail-render";
import type { CommitGraph, RepoDetailData } from "../../src/views/repo-detail-render";

const graph: CommitGraph = {
  lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
  commits: [
    { hash: "c1", message: "shared", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false, side: "shared" },
    { hash: "c2", message: "mine", authorDate: "2026-01-10T00:00:00Z", lane: 0, x: 1, isMerge: false, side: "local" },
    { hash: "c3", message: "theirs", authorDate: "2026-01-20T00:00:00Z", lane: 0, x: 2, isMerge: false, side: "github" },
  ],
};

const baseData: RepoDetailData = {
  repoName: "sample-repo",
  repoPath: "/repo",
  graph,
  originHash: null,
  ahead: 0,
  fileTree: [],
};

function render(data: Partial<RepoDetailData>, onSelectGraphView?: (v: string) => void): HTMLElement {
  const container = document.createElement("div");
  renderRepoDetail(
    container,
    { ...baseData, ...data },
    {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (c) => c,
      onSelectGraphView: onSelectGraphView as never,
    }
  );
  return container;
}

describe("graph view switch", () => {
  it("is absent unless GitHub has a copy to compare with", () => {
    expect(render({}).querySelector(".cd-view-switch")).toBeNull();
    expect(render({ canSwitchGraphView: false }).querySelector(".cd-view-switch")).toBeNull();
  });

  it("offers My machine, GitHub and Compare, with the current view pressed", () => {
    const container = render({ canSwitchGraphView: true, graphView: "gh" });
    const buttons = Array.from(container.querySelectorAll(".cd-view-switch button"));
    expect(buttons.map((b) => b.textContent)).toEqual(["My machine", "GitHub", "Compare"]);
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
  });

  it("defaults to My machine", () => {
    const container = render({ canSwitchGraphView: true });
    expect(container.querySelector(".cd-view-mine")?.getAttribute("aria-pressed")).toBe("true");
  });

  it("reports the chosen view when a button is clicked", () => {
    const onSelect = vi.fn();
    const container = render({ canSwitchGraphView: true }, onSelect);
    (container.querySelector(".cd-view-compare") as HTMLButtonElement).click();
    expect(onSelect).toHaveBeenCalledWith("compare");
  });

  it("styles commits by side, so GitHub-only and local-only ones stand apart", () => {
    const container = render({ canSwitchGraphView: true, graphView: "compare" });
    expect(container.querySelectorAll(".cd-node.cd-side-github")).toHaveLength(1);
    expect(container.querySelectorAll(".cd-node.cd-side-local")).toHaveLength(1);
    expect(container.querySelectorAll(".cd-node")).toHaveLength(3);
  });

  it("does not style by side outside the compare view", () => {
    const container = render({ canSwitchGraphView: true, graphView: "mine" });
    expect(container.querySelectorAll(".cd-side-github, .cd-side-local")).toHaveLength(0);
  });

  it("re-renders when the view changes", () => {
    const a = repoDetailRenderKey({ ...baseData, canSwitchGraphView: true, graphView: "mine" });
    const b = repoDetailRenderKey({ ...baseData, canSwitchGraphView: true, graphView: "gh" });
    expect(a).not.toBe(b);
  });
});
