// test/views/branch-rail.test.ts
import { describe, it, expect } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import { formatCommitDate } from "../../src/format";
import type { CommitGraph, RepoDetailData } from "../../src/views/repo-detail-render";

const LONG = "feature/a-rather-long-branch-name-that-keeps-going";
const both = { onMachine: true, onGithub: true };
const entryM1 = { hash: "m1", message: "merge both", authorName: "Josh May", authorDate: "2026-01-10T00:00:00Z" };

// main: c1, c2, m1 (where "shipped" and "also-shipped" merged); "early" merged at c2.
// LONG never merged and is only on this machine; "gh-only" is only on GitHub.
const graph: CommitGraph = {
  trunkLabel: "main (yours or GitHub's)",
  lanes: [
    { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null, ...both },
    { index: 1, branchName: LONG, merged: false, branchPointHash: "c1", mergeCommitHash: null, onMachine: true, onGithub: false },
    {
      index: 2, branchName: "shipped", merged: true, branchPointHash: "c1", mergeCommitHash: "m1", ...both,
      route: {
        entry: { ...entryM1, onYourMain: false, onGithubMain: true },
        steps: [{ hash: "x1", message: "Merge shipped into the combined branch", authorName: "Jane", authorDate: "2026-01-08T00:00:00Z" }],
      },
    },
    {
      index: 3, branchName: "also-shipped", merged: true, branchPointHash: "c1", mergeCommitHash: "m1", ...both,
      route: { entry: { ...entryM1, onYourMain: true, onGithubMain: true }, steps: [] },
    },
    { index: 4, branchName: "early", merged: true, branchPointHash: "c1", mergeCommitHash: "c2", ...both },
    { index: 5, branchName: "gh-only", merged: false, branchPointHash: "c1", mergeCommitHash: null, onMachine: false, onGithub: true },
  ],
  commits: [
    { hash: "c1", message: "init", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
    { hash: "c2", message: "second", authorDate: "2026-01-02T00:00:00Z", lane: 0, x: 1, isMerge: true },
    { hash: "e1", message: "early work", authorDate: "2026-01-03T00:00:00Z", lane: 4, x: 2, isMerge: false },
    { hash: "o1", message: "open work", authorDate: "2026-01-05T00:00:00Z", lane: 1, x: 3, isMerge: false },
    { hash: "s1", message: "shipped work", authorDate: "2026-01-06T00:00:00Z", lane: 2, x: 4, isMerge: false },
    { hash: "a1", message: "also shipped", authorDate: "2026-01-07T00:00:00Z", lane: 3, x: 5, isMerge: false },
    { hash: "g1", message: "github only", authorDate: "2026-01-08T00:00:00Z", lane: 5, x: 6, isMerge: false },
    { hash: "m1", message: "merge both", authorDate: "2026-01-10T00:00:00Z", lane: 0, x: 7, isMerge: true },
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

const deps = {
  onStartClaudeCode: () => {},
  loadFileContent: async () => ({ isBinary: false as const, content: "" }),
  highlight: (c: string) => c,
};

function render(g: CommitGraph = graph, branchSync?: RepoDetailData["branchSync"]): HTMLElement {
  const container = document.createElement("div");
  renderRepoDetail(container, { ...baseData, graph: g, branchSync }, deps);
  return container;
}

const hover = (el: Element) => el.dispatchEvent(new MouseEvent("mouseenter", { clientX: 10, clientY: 10 }));
const tip = (c: HTMLElement, el: Element): string => {
  hover(el);
  return (c.querySelector(".cd-tooltip") as HTMLElement).textContent ?? "";
};
const rows = (c: HTMLElement) => Array.from(c.querySelectorAll(".cd-rail-row"));
const rowFor = (c: HTMLElement, name: string) =>
  rows(c).find((r) => r.getAttribute("data-branch") === name) as SVGElement;
const chipText = (c: HTMLElement, name: string) => rowFor(c, name).querySelector(".cd-rail-sync")?.textContent;
const sync = (name: string, state: "sync" | "ahead" | "behind" | "diverged" | "noUpstream", ahead = 0, behind = 0) => ({
  name, state, ahead, behind, originHash: null, baseHash: null,
});
const markers = (c: HTMLElement) => Array.from(c.querySelectorAll(".cd-merge-marker"));
const markerFor = (c: HTMLElement, name: string) =>
  markers(c).find((m) => m.getAttribute("data-branch") === name) as SVGElement;
const railRight = (c: HTMLElement) => {
  const bg = c.querySelector(".cd-rail-bg") as SVGRectElement;
  return Number(bg.getAttribute("x")) + Number(bg.getAttribute("width"));
};

describe("branch name rail", () => {
  it("has one row per lane, named for its branch", () => {
    expect(rows(render()).map((r) => r.getAttribute("data-branch"))).toEqual([
      "main", LONG, "shipped", "also-shipped", "early", "gh-only",
    ]);
  });

  it("lines each row up with its lane", () => {
    const c = render();
    const nodeY = (hash: string) => Number(c.querySelector(`.cd-node[data-hash='${hash}']`)!.getAttribute("cy"));
    const textY = (name: string) => Number(rowFor(c, name).querySelector(".cd-rail-name")!.getAttribute("y"));
    expect(Math.abs(textY("main") - nodeY("c1"))).toBeLessThan(8);
    expect(Math.abs(textY("gh-only") - nodeY("g1"))).toBeLessThan(8);
  });

  it("shortens a very long name but keeps the whole thing in the tooltip", () => {
    const c = render();
    const row = rowFor(c, LONG);
    expect(row.querySelector(".cd-rail-name")!.textContent!.endsWith("…")).toBe(true);
    expect(tip(c, row)).toContain(LONG);
  });

  it("keeps the graph clear of the rail", () => {
    const c = render();
    const nodes = Array.from(c.querySelectorAll(".cd-node")) as SVGElement[];
    expect(Math.min(...nodes.map((n) => Number(n.getAttribute("cx"))))).toBeGreaterThan(railRight(c));
  });

  it("paints the rail on top of the graph", () => {
    const c = render();
    const lastNode = Array.from(c.querySelectorAll(".cd-node")).pop() as Element;
    expect(lastNode.compareDocumentPosition(c.querySelector(".cd-rail") as Element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("draws no rail for an empty graph", () => {
    expect(render({ lanes: [], commits: [] }).querySelector(".cd-rail")).toBeNull();
  });

  it("no longer floats name pills or tip flags over the graph", () => {
    const c = render({ ...graph, branchTags: [{ name: "main", hash: "c2" }] });
    expect(c.querySelectorAll(".cd-branch-tag, .cd-tip-flag")).toHaveLength(0);
  });
});

describe("no separate key above the graph", () => {
  it("leaves the left column as the only list of branches", () => {
    const c = render();
    expect(c.querySelector(".cd-lane-legend")).toBeNull();
    expect(c.querySelectorAll(".cd-legend-item")).toHaveLength(0);
  });
});

describe("sync status on each row, in one plain word", () => {
  it("says SYNCED for a branch that matches GitHub", () => {
    expect(chipText(render(graph, [sync("shipped", "sync")]), "shipped")).toBe("SYNCED");
  });

  it("says how far ahead, behind or diverged", () => {
    const c = render(graph, [sync("main", "ahead", 2), sync("shipped", "behind", 0, 3), sync("also-shipped", "diverged", 1, 1)]);
    expect(chipText(c, "main")).toBe("↑2 AHEAD");
    expect(chipText(c, "shipped")).toBe("↓3 BEHIND");
    expect(chipText(c, "also-shipped")).toBe("⇅ DIVERGED");
  });

  it("says LOCAL ONLY for a branch GitHub doesn't have, and GITHUB ONLY for one this machine doesn't", () => {
    const c = render();
    expect(chipText(c, LONG)).toBe("LOCAL ONLY");
    expect(chipText(c, "gh-only")).toBe("GITHUB ONLY");
  });

  it("says ALL ON GITHUB, not LOCAL ONLY, when the branch name isn't on GitHub but every commit is", () => {
    const c = render(graph, [{ ...sync(LONG, "noUpstream"), notOnGithub: 0 }]);
    expect(chipText(c, LONG)).toBe("ALL ON GITHUB");
    expect(rowFor(c, LONG).querySelector(".cd-rail-sync")!.classList.contains("cd-rail-sync-allongithub")).toBe(true);
  });

  it("still says LOCAL ONLY when some of its commits are on no GitHub branch", () => {
    expect(chipText(render(graph, [{ ...sync(LONG, "noUpstream"), notOnGithub: 2 }]), LONG)).toBe("LOCAL ONLY");
  });

  it("says SYNCED when both have the branch on the same commit and nothing says otherwise", () => {
    expect(chipText(render(), "shipped")).toBe("SYNCED");
  });

  it("says DIFFERS when both have it but on different commits and there is no sync detail", () => {
    const differ: CommitGraph = { ...graph, lanes: graph.lanes.map((l) => (l.index === 2 ? { ...l, pointersDiffer: true } : l)) };
    expect(chipText(render(differ), "shipped")).toBe("DIFFERS");
  });

  it("carries the state as a class too, so it can be styled", () => {
    const c = render(graph, [sync("main", "ahead", 2)]);
    expect(rowFor(c, "main").querySelector(".cd-rail-sync")!.classList.contains("cd-rail-sync-ahead")).toBe(true);
    expect(rowFor(c, LONG).querySelector(".cd-rail-sync")!.classList.contains("cd-rail-sync-localonly")).toBe(true);
  });
});

describe("merge markers", () => {
  it("puts one on the main commit for each branch that merged, and none for the rest", () => {
    const c = render();
    expect(markers(c).map((m) => m.getAttribute("data-branch")).sort()).toEqual(["also-shipped", "early", "shipped"]);
    expect(markerFor(c, LONG)).toBeUndefined();
    expect(markerFor(c, "gh-only")).toBeUndefined();
    expect(markerFor(c, "main")).toBeUndefined();
  });

  it("sits just above the commit the branch merged at, in the branch's color", () => {
    const c = render();
    const node = c.querySelector(".cd-node[data-hash='m1']") as SVGElement;
    const marker = markerFor(c, "shipped");
    const circle = marker.querySelector("circle") as SVGCircleElement;
    expect(Number(circle.getAttribute("cy"))).toBeLessThan(Number(node.getAttribute("cy")));
    expect(Math.abs(Number(circle.getAttribute("cx")) - Number(node.getAttribute("cx")))).toBeLessThan(30);
    expect(marker.classList.contains("cd-lane-2")).toBe(true);
  });

  it("spaces out branches that merged into the same commit so none hides another", () => {
    const c = render();
    const x = (name: string) => Number((markerFor(c, name).querySelector("circle") as SVGCircleElement).getAttribute("cx"));
    expect(Math.abs(x("shipped") - x("also-shipped"))).toBeGreaterThanOrEqual(14);
  });

  it("tells the whole route in the tooltip: the commit it entered main at, who made it, which main has it, and each merge on the way", () => {
    const c = render();
    expect(tip(c, markerFor(c, "shipped"))).toBe(
      `shipped is in main (yours or GitHub's). It entered at "merge both" (Josh May, ${formatCommitDate("2026-01-10T00:00:00Z")}), which is only on GitHub (you haven't pulled it). ` +
        `Route: "Merge shipped into the combined branch" (Jane, ${formatCommitDate("2026-01-08T00:00:00Z")}) → entered.`
    );
  });

  it("is shorter when the branch merged straight in, and says the commit is on both mains", () => {
    const c = render();
    expect(tip(c, markerFor(c, "also-shipped"))).toBe(
      `also-shipped is in main (yours or GitHub's). It entered at "merge both" (Josh May, ${formatCommitDate("2026-01-10T00:00:00Z")}), which is on your machine and on GitHub.`
    );
  });

  it("says when the entry commit is only on your machine", () => {
    const yours: CommitGraph = {
      ...graph,
      lanes: graph.lanes.map((l) =>
        l.index === 3 ? { ...l, route: { entry: { ...entryM1, onYourMain: true, onGithubMain: false }, steps: [] } } : l
      ),
    };
    const c = render(yours);
    expect(tip(c, markerFor(c, "also-shipped"))).toContain("which is only on your machine (not pushed)");
  });

  it("leaves out the author when git has none", () => {
    const anon: CommitGraph = {
      ...graph,
      lanes: graph.lanes.map((l) =>
        l.index === 3
          ? { ...l, route: { entry: { hash: "m1", message: "merge both", authorDate: "2026-01-10T00:00:00Z" }, steps: [] } }
          : l
      ),
    };
    const c = render(anon);
    expect(tip(c, markerFor(c, "also-shipped"))).toContain(`"merge both" (${formatCommitDate("2026-01-10T00:00:00Z")})`);
  });

  it("draws a merge marker without a flag pole or tip badge", () => {
    expect(render().querySelectorAll(".cd-tip-badge, .cd-tip-pole")).toHaveLength(0);
  });
});

describe("what the row says about merging", () => {
  it("names which main the branch is in and the day it entered", () => {
    const c = render();
    expect(tip(c, rowFor(c, "shipped"))).toContain(`in main (yours or GitHub's), entered ${formatCommitDate("2026-01-10T00:00:00Z")}`);
  });

  it("says plainly when a branch has not merged, and into which main", () => {
    const c = render();
    expect(tip(c, rowFor(c, LONG))).toContain("not merged into main (yours or GitHub's)");
  });
});

describe("finding a branch's merge from its name", () => {
  const hoverRow = (c: HTMLElement, name: string) =>
    rowFor(c, name).dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
  const zoomedIn = () => {
    const c = render();
    const zoomIn = c.querySelector(".cd-zoom-in") as HTMLElement;
    for (let i = 0; i < 60; i++) zoomIn.click();
    return c;
  };

  it("draws a line from the hovered row to its merge marker, enlarges it, and removes both on leave", () => {
    const c = render();
    hoverRow(c, "shipped");
    const leader = c.querySelector(".cd-flag-leader") as SVGLineElement;
    expect(leader).not.toBeNull();
    expect(Number(leader.getAttribute("x1"))).toBeCloseTo(railRight(c), 0);
    const circle = markerFor(c, "shipped").querySelector("circle") as SVGCircleElement;
    expect(Number(leader.getAttribute("x2"))).toBeCloseTo(Number(circle.getAttribute("cx")), 0);
    expect(markerFor(c, "shipped").classList.contains("cd-merge-marker-focus")).toBe(true);
    expect(markerFor(c, "also-shipped").classList.contains("cd-merge-marker-focus")).toBe(false);
    rowFor(c, "shipped").dispatchEvent(new MouseEvent("mouseleave"));
    expect(c.querySelectorAll(".cd-flag-leader, .cd-merge-marker-focus")).toHaveLength(0);
  });

  it("still points at a merge scrolled off the right edge, with its date", () => {
    const c = zoomedIn();
    expect(c.querySelector(".cd-node[data-hash='m1']")).toBeNull(); // confirms it is off screen
    hoverRow(c, "shipped");
    expect(c.querySelector(".cd-flag-leader")).not.toBeNull();
    const chip = c.querySelector(".cd-flag-offscreen") as SVGElement;
    expect(chip.classList.contains("cd-flag-offscreen-right")).toBe(true);
    expect(chip.textContent).toContain(formatCommitDate("2026-01-10T00:00:00Z"));
    rowFor(c, "shipped").dispatchEvent(new MouseEvent("mouseleave"));
    expect(c.querySelectorAll(".cd-flag-offscreen, .cd-flag-leader")).toHaveLength(0);
  });

  it("points left for a merge before the window", () => {
    const c = zoomedIn();
    hoverRow(c, "early"); // merged at c2, Jan 2
    expect((c.querySelector(".cd-flag-offscreen") as SVGElement).classList.contains("cd-flag-offscreen-left")).toBe(true);
  });

  it("clicking a merged branch's name pans to where it merged", () => {
    const c = zoomedIn();
    expect(c.querySelector(".cd-node[data-hash='m1']")).toBeNull();
    rowFor(c, "shipped").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(c.querySelector(".cd-node[data-hash='m1']")).not.toBeNull();
  });

  it("makes merged rows operable from the keyboard", () => {
    const c = zoomedIn();
    const row = rowFor(c, "shipped");
    expect(row.getAttribute("role")).toBe("button");
    expect(row.getAttribute("tabindex")).toBe("0");
    row.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(c.querySelector(".cd-node[data-hash='m1']")).not.toBeNull();
  });

  it("does not turn a row into a button when the branch has nowhere to go", () => {
    expect(rowFor(render(), LONG).getAttribute("role")).toBeNull();
  });
});

describe("connector focus", () => {
  const connectors = (c: HTMLElement, lane: number) =>
    Array.from(c.querySelectorAll(`.cd-branch-edge[data-lane='${lane}'], .cd-merge-edge[data-lane='${lane}']`));

  it("tags each branch-off connector with the lane it belongs to", () => {
    expect(connectors(render(), 1).length).toBeGreaterThan(0);
  });

  it("lights up a branch's connectors while its rail row is hovered, and only that branch's", () => {
    const c = render();
    const other = Array.from(c.querySelectorAll(".cd-branch-edge, .cd-merge-edge")).filter(
      (e) => e.getAttribute("data-lane") !== "1"
    );
    rowFor(c, LONG).dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
    expect(connectors(c, 1).length).toBeGreaterThan(0);
    expect(connectors(c, 1).every((e) => e.classList.contains("cd-connector-focus"))).toBe(true);
    expect(other.some((e) => e.classList.contains("cd-connector-focus"))).toBe(false);
  });

  it("puts them back when the pointer leaves the row", () => {
    const c = render();
    const row = rowFor(c, LONG);
    row.dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
    expect(c.querySelectorAll(".cd-connector-focus").length).toBeGreaterThan(0);
    row.dispatchEvent(new MouseEvent("mouseleave"));
    expect(c.querySelectorAll(".cd-connector-focus")).toHaveLength(0);
  });
});

describe("room above the top lane", () => {
  it("leaves enough space above the top row for a merge marker to be drawn in full", () => {
    const c = render();
    const svg = c.querySelector(".cd-graph-svg") as SVGElement;
    const viewBoxTop = Number(svg.getAttribute("viewBox")!.split(" ")[1]);
    const topNodeY = Math.min(...Array.from(c.querySelectorAll(".cd-node")).map((n) => Number(n.getAttribute("cy"))));
    const topMarker = Math.min(...markers(c).map((m) => Number((m.querySelector("circle") as SVGCircleElement).getAttribute("cy"))));
    expect(topMarker).toBeGreaterThanOrEqual(viewBoxTop + 8);
    expect(topNodeY - viewBoxTop).toBeGreaterThanOrEqual(60);
  });
});

describe("branches that have no row of their own", () => {
  it("collects them onto the row of the lane they sit on", () => {
    const c = render({
      ...graph,
      branchTags: [
        { name: "main", hash: "c2" },
        { name: "Josiah", hash: "c2" },
        { name: "form-contexts", hash: "c2" },
      ],
    });
    const more = rowFor(c, "main").querySelector(".cd-rail-more") as SVGElement;
    expect(more.querySelector("text")!.textContent).toBe("+2");
    expect(tip(c, more)).toBe("Also at this branch's tip: Josiah, form-contexts");
  });
});
