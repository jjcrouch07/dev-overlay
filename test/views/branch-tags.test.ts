// test/views/branch-tags.test.ts
import { describe, it, expect } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import type { CommitGraph, RepoDetailData } from "../../src/views/repo-detail-render";

// Two commits far enough apart in time to stay separate dots.
const graph: CommitGraph = {
  lanes: [
    { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null },
    { index: 1, branchName: "feat", merged: false, branchPointHash: "c1", mergeCommitHash: null },
  ],
  commits: [
    { hash: "c1", message: "init", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
    { hash: "c2", message: "second", authorDate: "2026-01-10T00:00:00Z", lane: 0, x: 1, isMerge: false },
    { hash: "f1", message: "feature", authorDate: "2026-01-20T00:00:00Z", lane: 1, x: 2, isMerge: false },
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

function render(branchTags: CommitGraph["branchTags"]): HTMLElement {
  const container = document.createElement("div");
  renderRepoDetail(
    container,
    { ...baseData, graph: { ...graph, branchTags } },
    {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (c) => c,
    }
  );
  return container;
}

const tagTexts = (c: HTMLElement) =>
  Array.from(c.querySelectorAll(".cd-branch-tag-text")).map((t) => t.textContent);

describe("branch tags", () => {
  it("draws nothing when the graph has no tags", () => {
    expect(render(undefined).querySelectorAll(".cd-branch-tag")).toHaveLength(0);
  });

  it("draws one tag per branch, named for the branch", () => {
    const container = render([
      { name: "main", hash: "c2" },
      { name: "feat", hash: "f1" },
    ]);
    expect(tagTexts(container)).toEqual(["main", "feat"]);
  });

  it("sits beside the commit its branch tip is on", () => {
    const container = render([{ name: "main", hash: "c2" }]);
    const nodes = Array.from(container.querySelectorAll(".cd-node")) as SVGElement[];
    const node = nodes[1]; // c2
    const box = container.querySelector(".cd-branch-tag-box") as SVGRectElement;
    expect(Number(box.getAttribute("x"))).toBeGreaterThan(Number(node.getAttribute("cx")));
    const boxMiddle = Number(box.getAttribute("y")) + Number(box.getAttribute("height")) / 2;
    expect(boxMiddle).toBeCloseTo(Number(node.getAttribute("cy")), 0);
  });

  it("takes the color of the lane the commit is on", () => {
    const container = render([{ name: "feat", hash: "f1" }]);
    expect(container.querySelector(".cd-branch-tag-box")?.classList.contains("cd-lane-1")).toBe(true);
  });

  it("colors a lane by its color slot, not by its position in the lane list", () => {
    const slotted: CommitGraph = {
      ...graph,
      lanes: graph.lanes.map((l) => (l.index === 1 ? { ...l, colorSlot: 4 } : l)),
      branchTags: [{ name: "feat", hash: "f1" }],
    };
    const container = document.createElement("div");
    renderRepoDetail(container, { ...baseData, graph: slotted }, {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (c) => c,
    });
    expect(container.querySelector(".cd-node[data-hash='f1']")?.classList.contains("cd-lane-4")).toBe(true);
    expect(container.querySelector(".cd-branch-tag-box")?.classList.contains("cd-lane-4")).toBe(true);
    expect(container.querySelector(".cd-legend-swatch.cd-lane-4")).not.toBeNull();
  });

  it("marks a pointer on GitHub differently from a local branch", () => {
    const container = render([
      { name: "main", hash: "c1" },
      { name: "origin/main", hash: "c2", remote: true },
    ]);
    const tags = Array.from(container.querySelectorAll(".cd-branch-tag"));
    expect(tags.map((t) => t.classList.contains("cd-branch-tag-remote"))).toEqual([false, true]);
  });

  it("prefixes a GitHub-only pointer with a cloud and drops the origin/ prefix", () => {
    const container = render([{ name: "origin/feature/x", hash: "c2", remote: true }]);
    expect(tagTexts(container)).toEqual(["☁ feature/x"]);
    expect(container.querySelector(".cd-branch-tag title")?.textContent).toBe("origin/feature/x (only on GitHub)");
  });

  it("suffixes a local branch that GitHub has at the same commit with a cloud", () => {
    const container = render([{ name: "main", hash: "c2", both: true }]);
    expect(tagTexts(container)).toEqual(["main ☁"]);
    expect(container.querySelector(".cd-branch-tag title")?.textContent).toBe("main (local and on GitHub)");
  });

  it("leaves a local-only branch plain and says so", () => {
    const container = render([{ name: "feat", hash: "f1" }]);
    expect(tagTexts(container)).toEqual(["feat"]);
    expect(container.querySelector(".cd-branch-tag title")?.textContent).toBe("feat");
  });

  it("never lets tags on neighbouring commits overlap", () => {
    const close: CommitGraph = {
      lanes: graph.lanes,
      commits: [
        { hash: "c1", message: "init", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "c2", message: "a", authorDate: "2026-01-10T00:00:00Z", lane: 0, x: 1, isMerge: false },
        { hash: "c3", message: "b", authorDate: "2026-01-10T01:00:00Z", lane: 0, x: 2, isMerge: false },
        { hash: "f1", message: "feature", authorDate: "2026-01-20T00:00:00Z", lane: 1, x: 3, isMerge: false },
      ],
      branchTags: [
        { name: "feature/a-fairly-long-branch-name", hash: "c2" },
        { name: "feature/another-long-branch-name", hash: "c3" },
      ],
    };
    const container = document.createElement("div");
    renderRepoDetail(container, { ...baseData, graph: close }, {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (c) => c,
    });
    const rects = Array.from(container.querySelectorAll(".cd-branch-tag-box")).map((b) => ({
      x: Number(b.getAttribute("x")),
      y: Number(b.getAttribute("y")),
      w: Number(b.getAttribute("width")),
      h: Number(b.getAttribute("height")),
    }));
    expect(rects).toHaveLength(2);
    const [a, b] = rects;
    const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    expect(overlap).toBe(false);
  });

  it("stacks several tags on the same commit instead of overlapping them", () => {
    const container = render([
      { name: "Josiah", hash: "c2" },
      { name: "form-contexts", hash: "c2" },
      { name: "main", hash: "c2" },
    ]);
    const tops = Array.from(container.querySelectorAll(".cd-branch-tag-box")).map((b) =>
      Number(b.getAttribute("y"))
    );
    expect(new Set(tops).size).toBe(3);
  });

  it("paints tags on top of the commits", () => {
    const container = render([{ name: "main", hash: "c2" }]);
    const lastNode = Array.from(container.querySelectorAll(".cd-node")).pop() as Element;
    const tag = container.querySelector(".cd-branch-tag") as Element;
    expect(lastNode.compareDocumentPosition(tag) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("skips a tag whose commit is not in the graph", () => {
    expect(tagTexts(render([{ name: "ghost", hash: "nope" }]))).toEqual([]);
  });

  it("shortens a very long branch name", () => {
    const long = "feature/an-extremely-long-branch-name-that-keeps-going";
    const [text] = tagTexts(render([{ name: long, hash: "c2" }]));
    expect(text!.length).toBeLessThan(long.length);
    expect(text!.endsWith("…")).toBe(true);
  });
});
