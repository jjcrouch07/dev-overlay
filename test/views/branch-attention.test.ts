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
const unpublishedSync = [
  { name: "open-work", state: "noUpstream" as const, ahead: 0, behind: 0, notOnGithub: 3, originHash: null, baseHash: null },
];

describe("what a branch's ledger row says about merging", () => {
  const rowTip = (c: HTMLElement, name: string): string => {
    const cell = Array.from(c.querySelectorAll("g.cd-ledger-name")).find((r) => r.textContent!.includes(name))!;
    cell.dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
    return (c.querySelector(".cd-tooltip") as HTMLElement).textContent ?? "";
  };

  it("says plainly that an unmerged branch has not merged into main", () => {
    expect(rowTip(render(), "open-work")).toContain("not merged into main");
  });

  it("says in the route line under the ledger that an unmerged branch went nowhere yet", () => {
    const c = render();
    const cell = Array.from(c.querySelectorAll("g.cd-ledger-name")).find((r) => r.textContent!.includes("open-work"))!;
    cell.dispatchEvent(new Event("mouseenter"));
    cell.dispatchEvent(new Event("focus"));
    expect((c.querySelector(".cd-route-bar") as HTMLElement).textContent).toContain("nowhere yet");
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

  it("says how many commits a merged branch has gained since it merged", () => {
    const g: CommitGraph = { ...graph, lanes: graph.lanes.map((l) => (l.branchName === "open-work" ? { ...l, partialMerge: { mergeCommitHash: "c2", aheadHashes: ["o1", "o2"] } } : l)) };
    const line = banner(render(undefined, g))!.querySelector(".cd-attention-unmerged") as HTMLElement;
    expect(line.textContent).toContain("open-work (2 commits)");
  });

  it("lists the branches with work that is not on GitHub, with the commit counts", () => {
    const line = banner(render(unpublishedSync))!.querySelector(".cd-attention-unpublished") as HTMLElement;
    expect(line.textContent).toContain("Not on GitHub");
    expect(line.textContent).toContain("open-work");
    expect(line.textContent).toContain("3");
  });

  it("says origin, not GitHub, when the remote isn't GitHub", () => {
    const c = document.createElement("div");
    renderRepoDetail(c, { ...base, branchSync: unpublishedSync, remoteName: "origin" }, deps);
    const line = banner(c)!.querySelector(".cd-attention-unpublished") as HTMLElement;
    expect(line.textContent).toContain("Not on origin");
    expect(line.textContent).not.toContain("GitHub");
  });

  it("omits a line that has nothing to say", () => {
    const b = banner(render())!;
    expect(b.querySelector(".cd-attention-unpublished")).toBeNull();
  });

  it("is announced to screen readers", () => {
    expect(banner(render())!.getAttribute("role")).toBe("status");
  });
});

describe("attention banner against a chosen merge target", () => {
  const targetGraph: CommitGraph = {
    lanes: [
      { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null, mergedIntoTarget: true },
      { index: 1, branchName: "Development", merged: false, branchPointHash: "c1", mergeCommitHash: null, isMergeTarget: true },
      { index: 2, branchName: "feat-a", merged: false, branchPointHash: "c1", mergeCommitHash: null, mergedIntoTarget: true },
      { index: 3, branchName: "feat-b", merged: false, branchPointHash: "c1", mergeCommitHash: null, mergedIntoTarget: false },
    ],
    commits: [
      { hash: "c1", message: "init", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
      { hash: "d1", message: "d", authorDate: "2026-01-02T00:00:00Z", lane: 1, x: 1, isMerge: false },
      { hash: "a1", message: "a", authorDate: "2026-01-03T00:00:00Z", lane: 2, x: 2, isMerge: false },
      { hash: "b1", message: "b", authorDate: "2026-01-04T00:00:00Z", lane: 3, x: 3, isMerge: false },
    ],
  };

  it("names the target and leaves out the target itself and what has reached it", () => {
    const c = document.createElement("div");
    renderRepoDetail(c, { ...base, graph: targetGraph, mergeTarget: "Development" }, deps);
    const line = c.querySelector(".cd-attention-unmerged") as HTMLElement;
    expect(line.textContent).toContain("Not merged into Development");
    expect(line.textContent).toContain("feat-b");
    expect(line.textContent).not.toContain("feat-a");
    expect(line.textContent).not.toMatch(/Development ·|· Development/);
  });

  it("still lists main first in the graph", () => {
    const c = document.createElement("div");
    renderRepoDetail(c, { ...base, graph: targetGraph, mergeTarget: "Development" }, deps);
    expect(c.textContent).toContain("main");
  });
});
