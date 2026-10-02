// test/views/newest-local.test.ts
import { describe, it, expect } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import { formatCommitDate } from "../../src/format";
import type { CommitGraph, RepoDetailData } from "../../src/views/repo-detail-render";

const both = { onMachine: true, onGithub: true };
const graph: CommitGraph = {
  trunkLabel: "main (yours or GitHub's)",
  newestLocalHash: "f1",
  lanes: [
    { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null, ...both },
    { index: 1, branchName: "feat", merged: false, branchPointHash: "c1", mergeCommitHash: null, ...both },
  ],
  commits: [
    { hash: "c1", message: "init", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
    { hash: "f1", message: "Merge tryout builder", authorName: "Jo", authorDate: "2026-01-05T00:00:00Z", lane: 1, x: 1, isMerge: true },
    { hash: "g1", message: "later on github", authorDate: "2026-01-08T00:00:00Z", lane: 0, x: 2, isMerge: false },
  ],
};
const data: RepoDetailData = { repoName: "sample-repo", repoPath: "/repo", graph, originHash: null, ahead: 0, fileTree: [] };
const deps = {
  onStartClaudeCode: () => {},
  loadFileContent: async () => ({ isBinary: false as const, content: "" }),
  highlight: (c: string) => c,
};
function render(g: CommitGraph = graph): HTMLElement {
  const container = document.createElement("div");
  renderRepoDetail(container, { ...data, graph: g }, deps);
  return container;
}
const tip = (c: HTMLElement, el: Element): string => {
  el.dispatchEvent(new MouseEvent("mouseenter", { clientX: 10, clientY: 10 }));
  return (c.querySelector(".cd-tooltip") as HTMLElement).textContent ?? "";
};

describe("the newest-local mark", () => {
  it("is drawn once, on that commit, with the words YOUR NEWEST LOCAL", () => {
    const marks = render().querySelectorAll(".cd-newest-local");
    expect(marks).toHaveLength(1);
    expect(marks[0].getAttribute("data-hash")).toBe("f1");
    expect(marks[0].textContent).toContain("YOUR NEWEST LOCAL");
  });

  it("rings the commit's own dot", () => {
    const c = render();
    const node = c.querySelector(".cd-node[data-hash='f1']") as SVGElement;
    const ring = c.querySelector(".cd-newest-local-ring") as SVGCircleElement;
    expect(ring.getAttribute("cx")).toBe(node.getAttribute("cx"));
    expect(ring.getAttribute("cy")).toBe(node.getAttribute("cy"));
  });

  it("explains itself on hover: the commit, who made it and when, and that GitHub's commits are not counted", () => {
    const c = render();
    expect(tip(c, c.querySelector(".cd-newest-local")!)).toBe(
      `The newest commit on your machine: "Merge tryout builder" (Jo, ${formatCommitDate("2026-01-05T00:00:00Z")}). Commits only on GitHub are not counted.`
    );
  });

  it("is absent when the graph names no newest local commit", () => {
    expect(render({ ...graph, newestLocalHash: undefined }).querySelectorAll(".cd-newest-local")).toHaveLength(0);
  });

  it("is absent when that commit is not drawn", () => {
    expect(render({ ...graph, newestLocalHash: "zzz" }).querySelectorAll(".cd-newest-local")).toHaveLength(0);
  });
});
