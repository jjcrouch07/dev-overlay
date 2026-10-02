// test/views/merge-into-branch.test.ts
import { describe, it, expect } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import { tracksFromGraph } from "../../src/graph/build-tracks";
import { formatCommitDate } from "../../src/format";
import type { CommitGraph, RepoDetailData } from "../../src/views/repo-detail-render";

const both = { onMachine: true, onGithub: true };
const entryM1 = { hash: "m1", message: "merge combined", authorName: "Josh May", authorDate: "2026-01-10T00:00:00Z", onYourMain: false, onGithubMain: true };
const stepX1 = { hash: "x1", message: "Merge inner into combined", authorName: "Jane", authorDate: "2026-01-08T00:00:00Z" };

// main: c1, m1 (Josh merged "combined" into main, GitHub only). "combined": x1, where Jane merged "inner" into it.
const graph: CommitGraph = {
  lanes: [
    { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null, ...both },
    {
      index: 1, branchName: "inner", merged: true, branchPointHash: "c1", mergeCommitHash: "m1", ...both,
      mergedInto: { hash: "x1", branchName: "combined" },
      route: { entry: entryM1, steps: [{ ...stepX1, onMachine: true, onGithub: true }] },
    },
    {
      index: 2, branchName: "combined", merged: true, branchPointHash: "c1", mergeCommitHash: "m1", ...both,
      route: { entry: entryM1, steps: [] },
    },
  ],
  commits: [
    { hash: "c1", message: "init", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
    { hash: "i1", message: "inner work", authorDate: "2026-01-03T00:00:00Z", lane: 1, x: 1, isMerge: false },
    { hash: "k1", message: "combined work", authorDate: "2026-01-05T00:00:00Z", lane: 2, x: 2, isMerge: false },
    { hash: "x1", message: "Merge inner into combined", authorDate: "2026-01-08T00:00:00Z", lane: 2, x: 3, isMerge: true },
    { hash: "m1", message: "merge combined", authorDate: "2026-01-10T00:00:00Z", lane: 0, x: 4, isMerge: true },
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
// A merge connector's wide hover area carries the route sentence.
const mergeConnector = (c: HTMLElement, lane: number) => c.querySelector(`path.cd-connector-hit[data-lane='${lane}']`) as Element;
const mergeHash = (g: CommitGraph, branch: string) => {
  const model = tracksFromGraph(g);
  const lane = g.lanes.find((l) => l.branchName === branch)!;
  return model.tracks.find((t) => t.laneIndex === lane.index)!.mergeHash;
};
const tip = (c: HTMLElement, el: Element): string => {
  el.dispatchEvent(new MouseEvent("mouseenter", { clientX: 10, clientY: 10 }));
  return (c.querySelector(".cd-tooltip") as HTMLElement).textContent ?? "";
};

describe("a branch that merged into another branch on its way to main", () => {
  it("lands its merge connector on the merge into that branch, not on the main commit", () => {
    expect(mergeHash(graph, "inner")).toBe("x1");
    expect(render().querySelector("path.cd-connector-merge[data-lane='1']")).not.toBeNull();
  });

  it("leaves the branch that reached main directly landing on the main commit", () => {
    expect(mergeHash(graph, "combined")).toBe("m1");
  });

  it("says which branch it joined, who did it, and that you have it, then how that branch reached main", () => {
    const c = render();
    expect(tip(c, mergeConnector(c, 1))).toBe(
      `inner is in main. It was merged into combined at "Merge inner into combined" (Jane, ${formatCommitDate("2026-01-08T00:00:00Z")}), which is on your machine and on GitHub. ` +
        `combined then entered main at "merge combined" (Josh May, ${formatCommitDate("2026-01-10T00:00:00Z")}), which is only on GitHub (you haven't pulled it).`
    );
  });

  it("says when the merge into the other branch is only on your machine", () => {
    const local: CommitGraph = {
      ...graph,
      lanes: graph.lanes.map((l) =>
        l.index === 1 ? { ...l, route: { entry: entryM1, steps: [{ ...stepX1, onMachine: true, onGithub: false }] } } : l
      ),
    };
    const c = render(local);
    expect(tip(c, mergeConnector(c, 1))).toContain("which is only on your machine (not pushed)");
  });

  it("still reads the same for a branch with no other branch in the way", () => {
    const c = render();
    expect(tip(c, mergeConnector(c, 2))).toBe(
      `combined is in main. It entered at "merge combined" (Josh May, ${formatCommitDate("2026-01-10T00:00:00Z")}), which is only on GitHub (you haven't pulled it).`
    );
  });

  it("says in the branch's row that it is in main through the other branch, not that it entered main that day", () => {
    const c = render();
    const row = Array.from(c.querySelectorAll(".cd-rail-row")).find((r) => r.getAttribute("data-branch") === "inner")!;
    expect(tip(c, row)).toContain(`in main through combined, merged into it ${formatCommitDate("2026-01-08T00:00:00Z")}`);
  });

  it("falls back to the main commit when the merge into the other branch is not drawn", () => {
    const hidden: CommitGraph = { ...graph, commits: graph.commits.filter((x) => x.hash !== "x1") };
    expect(mergeHash(hidden, "inner")).toBe("m1");
  });
});
