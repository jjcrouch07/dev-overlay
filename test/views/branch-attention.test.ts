// test/views/branch-attention.test.ts
import { describe, it, expect } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import type { CommitGraph, RepoDetailData } from "../../src/views/repo-detail-render";

const graph: CommitGraph = {
  lanes: [
    { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null, onMachine: true, onGithub: true },
    { index: 1, branchName: "open-work", merged: false, branchPointHash: "c1", mergeCommitHash: null, onMachine: true, onGithub: false },
    { index: 2, branchName: "shipped", merged: true, branchPointHash: "c1", mergeCommitHash: "c2", onMachine: true, onGithub: true },
  ],
  commits: [
    { hash: "c1", message: "init", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
    { hash: "o1", message: "open", authorDate: "2026-01-05T00:00:00Z", lane: 1, x: 1, isMerge: false },
    { hash: "s1", message: "shipped", authorDate: "2026-01-06T00:00:00Z", lane: 2, x: 2, isMerge: false },
    { hash: "c2", message: "merge", authorDate: "2026-01-10T00:00:00Z", lane: 0, x: 3, isMerge: true },
  ],
};
const deps = {
  onStartClaudeCode: () => {},
  loadFileContent: async () => ({ isBinary: false as const, content: "" }),
  highlight: (c: string) => c,
};
const base: RepoDetailData = { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [] };

function render(branchSync?: RepoDetailData["branchSync"], g: CommitGraph = graph): HTMLElement {
  const c = document.createElement("div");
  renderRepoDetail(c, { ...base, graph: g, branchSync }, deps);
  return c;
}
const rowFor = (c: HTMLElement, name: string) =>
  Array.from(c.querySelectorAll(".cd-rail-row")).find((r) => r.getAttribute("data-branch") === name) as SVGElement;
const unpublishedSync = [
  { name: "open-work", state: "noUpstream" as const, ahead: 0, behind: 0, notOnGithub: 3, originHash: null, baseHash: null },
];

describe("rail row status for a branch not merged into main", () => {
  it("prints it in words on the branch's own row", () => {
    const row = rowFor(render(), "open-work");
    expect(row.querySelector(".cd-rail-flag-unmerged")?.textContent).toBe("NOT MERGED INTO MAIN");
  });

  it("prints nothing on a merged branch or on main", () => {
    const c = render();
    expect(rowFor(c, "shipped").querySelector(".cd-rail-flag")).toBeNull();
    expect(rowFor(c, "main").querySelector(".cd-rail-flag")).toBeNull();
  });

  it("marks the row with an amber edge bar", () => {
    const row = rowFor(render(), "open-work");
    expect(row.querySelector(".cd-rail-stripe-unmerged")).not.toBeNull();
    expect(row.classList.contains("cd-rail-row-attention")).toBe(true);
  });
});

describe("rail row status for work that is not on GitHub", () => {
  it("prints how many commits are missing from GitHub", () => {
    const row = rowFor(render(unpublishedSync), "open-work");
    expect(row.querySelector(".cd-rail-flag-unpublished")?.textContent).toBe("3 COMMITS NOT ON GITHUB");
  });

  it("shows both statuses when a branch is both unmerged and unpublished", () => {
    const row = rowFor(render(unpublishedSync), "open-work");
    const texts = Array.from(row.querySelectorAll(".cd-rail-flag")).map((f) => f.textContent);
    expect(texts).toEqual(["NOT MERGED INTO MAIN", "3 COMMITS NOT ON GITHUB"]);
  });

  it("uses the red bar when work is missing from GitHub, even if also unmerged", () => {
    const row = rowFor(render(unpublishedSync), "open-work");
    expect(row.querySelector(".cd-rail-stripe-unpublished")).not.toBeNull();
    expect(row.querySelector(".cd-rail-stripe-unmerged")).toBeNull();
  });

  it("prints nothing when a branch's commits are all on GitHub already", () => {
    const quiet = [{ ...unpublishedSync[0], notOnGithub: 0 }];
    const row = rowFor(render(quiet), "open-work");
    expect(row.querySelector(".cd-rail-flag-unpublished")).toBeNull();
  });

  it("keeps the rail wide enough for the longest status line", () => {
    const c = render(unpublishedSync);
    const bg = c.querySelector(".cd-rail-bg") as SVGRectElement;
    const longest = Math.max(...Array.from(c.querySelectorAll(".cd-rail-flag")).map((f) => f.textContent!.length));
    expect(Number(bg.getAttribute("width"))).toBeGreaterThan(22 + longest * 6.2);
  });
});

describe("which main 'not merged' means, in each view", () => {
  const withLabel = (trunkLabel: string) => render(undefined, { ...graph, trunkLabel });
  const pill = (c: HTMLElement) => rowFor(c, "open-work").querySelector(".cd-rail-flag-unmerged")?.textContent;

  it("says YOUR main in the My machine view", () => {
    expect(pill(withLabel("your main"))).toBe("NOT MERGED INTO YOUR MAIN");
  });
  it("says GITHUB'S main in the GitHub view", () => {
    expect(pill(withLabel("GitHub's main"))).toBe("NOT MERGED INTO GITHUB'S MAIN");
  });
  it("says plain MAIN in Compare, where it means neither main has it", () => {
    expect(pill(withLabel("main (yours or GitHub's)"))).toBe("NOT MERGED INTO MAIN");
  });
  it("names the main in the banner too", () => {
    const line = withLabel("your main").querySelector(".cd-attention-unmerged") as HTMLElement;
    expect(line.textContent).toContain("Not merged into your main");
  });
});

describe("attention banner above the graph", () => {
  const banner = (c: HTMLElement) => c.querySelector(".cd-attention-bar") as HTMLElement | null;

  it("is absent when every branch is merged and on GitHub", () => {
    const allDone: CommitGraph = { ...graph, lanes: graph.lanes.map((l) => ({ ...l, merged: true })) };
    expect(banner(render(undefined, allDone))).toBeNull();
  });

  it("lists the branches that are not merged into main, by name", () => {
    const line = banner(render())!.querySelector(".cd-attention-unmerged") as HTMLElement;
    expect(line.textContent).toContain("Not merged into main");
    expect(line.textContent).toContain("open-work");
    expect(line.textContent).not.toContain("shipped");
  });

  it("lists the branches with work that is not on GitHub, with the commit counts", () => {
    const line = banner(render(unpublishedSync))!.querySelector(".cd-attention-unpublished") as HTMLElement;
    expect(line.textContent).toContain("Not on GitHub");
    expect(line.textContent).toContain("open-work");
    expect(line.textContent).toContain("3");
  });

  it("omits a line that has nothing to say", () => {
    const b = banner(render())!;
    expect(b.querySelector(".cd-attention-unpublished")).toBeNull();
  });

  it("is announced to screen readers", () => {
    expect(banner(render())!.getAttribute("role")).toBe("status");
  });
});
