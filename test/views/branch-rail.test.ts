// test/views/branch-rail.test.ts
import { describe, it, expect } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import { formatCommitDate } from "../../src/format";
import type { CommitGraph, RepoDetailData } from "../../src/views/repo-detail-render";

// Two commits far enough apart in time to stay separate dots.
const graph: CommitGraph = {
  lanes: [
    { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null, onMachine: true, onGithub: true },
    { index: 1, branchName: "feature/a-rather-long-branch-name-that-keeps-going", merged: false, branchPointHash: "c1", mergeCommitHash: null, onMachine: true, onGithub: false },
    { index: 2, branchName: "gh-only", merged: false, branchPointHash: "c1", mergeCommitHash: null, onMachine: false, onGithub: true },
  ],
  commits: [
    { hash: "c1", message: "init", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
    { hash: "c2", message: "second", authorDate: "2026-01-10T00:00:00Z", lane: 0, x: 1, isMerge: false },
    { hash: "f1", message: "feature", authorDate: "2026-01-20T00:00:00Z", lane: 1, x: 2, isMerge: false },
    { hash: "g1", message: "github only", authorDate: "2026-01-25T00:00:00Z", lane: 2, x: 3, isMerge: false },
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

function render(g: CommitGraph = graph): HTMLElement {
  const container = document.createElement("div");
  renderRepoDetail(container, { ...baseData, graph: g }, deps);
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

describe("branch name rail", () => {
  it("has one row per lane, named for its branch", () => {
    const c = render();
    expect(rows(c).map((r) => r.getAttribute("data-branch"))).toEqual([
      "main",
      "feature/a-rather-long-branch-name-that-keeps-going",
      "gh-only",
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
    const row = rowFor(c, "feature/a-rather-long-branch-name-that-keeps-going");
    const shown = row.querySelector(".cd-rail-name")!.textContent!;
    expect(shown.endsWith("…")).toBe(true);
    expect(tip(c, row)).toContain("feature/a-rather-long-branch-name-that-keeps-going");
  });

  it("lights the laptop for a branch on this machine and the cloud for one on GitHub", () => {
    const c = render();
    const lit = (name: string, icon: "laptop" | "cloud") =>
      rowFor(c, name).querySelector(`.cd-rail-${icon}`)!.classList.contains("cd-rail-icon-on");
    expect([lit("main", "laptop"), lit("main", "cloud")]).toEqual([true, true]);
    expect([lit("feature/a-rather-long-branch-name-that-keeps-going", "laptop"), lit("feature/a-rather-long-branch-name-that-keeps-going", "cloud")]).toEqual([true, false]);
    expect([lit("gh-only", "laptop"), lit("gh-only", "cloud")]).toEqual([false, true]);
  });

  it("spells the state out in words for people who can't see the icons", () => {
    const c = render();
    expect(tip(c, rowFor(c, "main"))).toContain("on your machine and on GitHub");
    expect(tip(c, rowFor(c, "gh-only"))).toContain("only on GitHub");
    expect(tip(c, rowFor(c, "feature/a-rather-long-branch-name-that-keeps-going"))).toContain("only on your machine");
  });

  it("says when the two copies are on different commits", () => {
    const differ: CommitGraph = {
      ...graph,
      lanes: graph.lanes.map((l) => (l.index === 0 ? { ...l, pointersDiffer: true } : l)),
    };
    const c = render(differ);
    expect(tip(c, rowFor(c, "main"))).toContain("different commits");
  });

  it("keeps the graph clear of the rail", () => {
    const c = render();
    const railBg = c.querySelector(".cd-rail-bg") as SVGRectElement;
    const railRight = Number(railBg.getAttribute("x")) + Number(railBg.getAttribute("width"));
    const nodes = Array.from(c.querySelectorAll(".cd-node")) as SVGElement[];
    expect(Math.min(...nodes.map((n) => Number(n.getAttribute("cx"))))).toBeGreaterThan(railRight);
  });

  it("paints the rail on top of the graph", () => {
    const c = render();
    const lastNode = Array.from(c.querySelectorAll(".cd-node")).pop() as Element;
    const rail = c.querySelector(".cd-rail") as Element;
    expect(lastNode.compareDocumentPosition(rail) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("draws no rail for an empty graph", () => {
    const c = render({ lanes: [], commits: [] });
    expect(c.querySelector(".cd-rail")).toBeNull();
  });

  it("no longer floats name pills over the graph", () => {
    const c = render({ ...graph, branchTags: [{ name: "main", hash: "c2" }] });
    expect(c.querySelectorAll(".cd-branch-tag")).toHaveLength(0);
  });
});

describe("connector focus", () => {
  const FEATURE = "feature/a-rather-long-branch-name-that-keeps-going";
  const connectors = (c: HTMLElement, lane: number) =>
    Array.from(c.querySelectorAll(`.cd-branch-edge[data-lane='${lane}'], .cd-merge-edge[data-lane='${lane}']`));

  it("tags each branch-off connector with the lane it belongs to", () => {
    const c = render();
    expect(connectors(c, 1).length).toBeGreaterThan(0);
  });

  it("lights up a branch's connectors while its rail row is hovered, and only that branch's", () => {
    const c = render();
    const other = Array.from(c.querySelectorAll(".cd-branch-edge, .cd-merge-edge")).filter(
      (e) => e.getAttribute("data-lane") !== "1"
    );
    rowFor(c, FEATURE).dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
    expect(connectors(c, 1).length).toBeGreaterThan(0);
    expect(connectors(c, 1).every((e) => e.classList.contains("cd-connector-focus"))).toBe(true);
    expect(other.some((e) => e.classList.contains("cd-connector-focus"))).toBe(false);
  });

  it("puts them back when the pointer leaves the row", () => {
    const c = render();
    const row = rowFor(c, FEATURE);
    row.dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
    expect(c.querySelectorAll(".cd-connector-focus").length).toBeGreaterThan(0);
    row.dispatchEvent(new MouseEvent("mouseleave"));
    expect(c.querySelectorAll(".cd-connector-focus")).toHaveLength(0);
  });
});

describe("finding a branch's flag from its name", () => {
  const withTags = (branchTags: CommitGraph["branchTags"]) => render({ ...graph, branchTags });
  const FEATURE = "feature/a-rather-long-branch-name-that-keeps-going";

  it("draws a leader line from the hovered row to that branch's flag, and removes it on leave", () => {
    const c = withTags([{ name: FEATURE, hash: "f1" }]);
    const row = rowFor(c, FEATURE);
    expect(c.querySelectorAll(".cd-flag-leader")).toHaveLength(0);
    row.dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
    const leader = c.querySelector(".cd-flag-leader") as SVGLineElement;
    expect(leader).not.toBeNull();
    const railBg = c.querySelector(".cd-rail-bg") as SVGRectElement;
    const railRight = Number(railBg.getAttribute("x")) + Number(railBg.getAttribute("width"));
    expect(Number(leader.getAttribute("x1"))).toBeCloseTo(railRight, 0);
    const node = c.querySelector(".cd-node[data-hash='f1']") as SVGElement;
    expect(Number(leader.getAttribute("x2"))).toBeCloseTo(Number(node.getAttribute("cx")), 0);
    row.dispatchEvent(new MouseEvent("mouseleave"));
    expect(c.querySelectorAll(".cd-flag-leader")).toHaveLength(0);
  });

  it("enlarges that branch's flag while its row is hovered", () => {
    const c = withTags([{ name: FEATURE, hash: "f1" }, { name: "main", hash: "c2" }]);
    rowFor(c, FEATURE).dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
    const flags = Array.from(c.querySelectorAll(".cd-tip-flag"));
    expect(flags.map((f) => f.classList.contains("cd-tip-flag-focus"))).toEqual([true, false]);
  });

  it("points a branch with no commits of its own at the lane its tip sits on", () => {
    const c = withTags([{ name: "gh-only", hash: "c2" }]); // gh-only's tip is a main commit
    const row = rowFor(c, "gh-only");
    row.dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
    expect((c.querySelector(".cd-tooltip") as HTMLElement).textContent).toContain("tip is on main");
  });

  it("leaves enough room in the rail for the longest name before the icons", () => {
    const c = render();
    const bg = c.querySelector(".cd-rail-bg") as SVGRectElement;
    const longestShown = Math.max(...rows(c).map((r) => r.querySelector(".cd-rail-name")!.textContent!.length));
    const laptop = rows(c)[0].querySelector(".cd-rail-laptop") as SVGElement;
    const laptopX = Number(/translate\(([\d.]+)/.exec(laptop.getAttribute("transform")!)![1]);
    expect(laptopX - 22).toBeGreaterThanOrEqual(longestShown * 7);
    expect(Number(bg.getAttribute("width"))).toBeGreaterThan(laptopX);
  });
});

const FEATURE_NAME = "feature/a-rather-long-branch-name-that-keeps-going";

describe("room for the top lane's flag", () => {
  it("leaves enough space above the top lane for a tip flag to be drawn in full", () => {
    const c = render({ ...graph, branchTags: [{ name: "main", hash: "c2" }] });
    const svg = c.querySelector(".cd-graph-svg") as SVGElement;
    const viewBoxTop = Number(svg.getAttribute("viewBox")!.split(" ")[1]);
    const topNodeY = Math.min(...Array.from(c.querySelectorAll(".cd-node")).map((n) => Number(n.getAttribute("cy"))));
    const flag = c.querySelector(".cd-tip-flag") as SVGElement;
    const badge = flag.querySelector(".cd-tip-badge") as SVGRectElement;
    // The flag's badge sits above the node; it must start inside the viewBox with room to spare.
    expect(Number(badge.getAttribute("y"))).toBeGreaterThanOrEqual(viewBoxTop + 8);
    expect(topNodeY - viewBoxTop).toBeGreaterThanOrEqual(60);
  });
});

describe("tip flags", () => {
  const withTags = (branchTags: CommitGraph["branchTags"]) => render({ ...graph, branchTags });

  it("plants a flag on the commit each lane's branch ends at, in that lane's color", () => {
    const c = withTags([{ name: "main", hash: "c2" }]);
    const flag = c.querySelector(".cd-tip-flag") as SVGElement;
    expect(flag).not.toBeNull();
    expect(flag.classList.contains("cd-lane-0")).toBe(true);
    const node = c.querySelector(".cd-node[data-hash='c2']") as SVGElement;
    expect(flag.getAttribute("data-hash")).toBe("c2");
    expect(node).not.toBeNull();
  });

  it("says in icons whose pointer a flag is: laptop = your machine, cloud = GitHub, both = same commit", () => {
    const c = withTags([
      { name: "main", hash: "c1" },
      { name: "origin/main", hash: "c2", remote: true },
      { name: FEATURE_NAME, hash: "f1", both: true },
    ]);
    const kinds = Array.from(c.querySelectorAll(".cd-tip-flag")).map((f) => [
      f.querySelector(".cd-tip-icon-laptop") !== null,
      f.querySelector(".cd-tip-icon-cloud") !== null,
    ]);
    expect(kinds).toEqual([
      [true, false],
      [false, true],
      [true, true],
    ]);
  });

  it("keeps the GitHub-only marker visibly different from a local one", () => {
    const c = withTags([
      { name: "main", hash: "c1" },
      { name: "origin/main", hash: "c2", remote: true },
    ]);
    const flags = Array.from(c.querySelectorAll(".cd-tip-flag"));
    expect(flags.map((f) => f.classList.contains("cd-tip-flag-remote"))).toEqual([false, true]);
  });

  it("explains each flag in words on hover", () => {
    const c = withTags([
      { name: "main", hash: "c1" },
      { name: "origin/main", hash: "c2", remote: true },
      { name: FEATURE_NAME, hash: "f1", both: true },
    ]);
    const flags = Array.from(c.querySelectorAll(".cd-tip-flag"));
    expect(tip(c, flags[0])).toBe("main (your machine)");
    expect(tip(c, flags[1])).toBe("origin/main (GitHub)");
    expect(tip(c, flags[2])).toBe(`${FEATURE_NAME} (your machine and GitHub, same commit)`);
  });

  it("skips a flag whose commit is not drawn", () => {
    expect(withTags([{ name: "ghost", hash: "nope" }]).querySelectorAll(".cd-tip-flag")).toHaveLength(0);
  });

  it("collects branches that have no lane of their own onto the row of the lane they sit on", () => {
    const c = withTags([
      { name: "main", hash: "c2" },
      { name: "Josiah", hash: "c2" },
      { name: "form-contexts", hash: "c2" },
    ]);
    const more = rowFor(c, "main").querySelector(".cd-rail-more") as SVGElement;
    expect(more.querySelector("text")!.textContent).toBe("+2");
    expect(tip(c, more)).toBe("Also at this branch's tip: Josiah, form-contexts");
    expect(c.querySelectorAll(".cd-tip-flag")).toHaveLength(1); // only main has a lane
  });
});

describe("branch tips that are off screen", () => {
  const FEATURE = "feature/a-rather-long-branch-name-that-keeps-going";
  const zoomedIn = (tags: CommitGraph["branchTags"]) => {
    const c = render({ ...graph, branchTags: tags });
    const zoomIn = c.querySelector(".cd-zoom-in") as HTMLElement;
    for (let i = 0; i < 60; i++) zoomIn.click();
    return c;
  };
  const hoverRow = (c: HTMLElement, name: string) =>
    rowFor(c, name).dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));

  it("still points at a tip that is off the right edge, and says when it is", () => {
    const c = zoomedIn([{ name: FEATURE, hash: "f1" }]); // f1 is Jan 20, window is around Jan 13
    expect(c.querySelector(".cd-node[data-hash='f1']")).toBeNull(); // confirms it is off screen
    hoverRow(c, FEATURE);
    const leader = c.querySelector(".cd-flag-leader") as SVGLineElement;
    expect(leader).not.toBeNull();
    const chip = c.querySelector(".cd-flag-offscreen") as SVGElement;
    expect(chip.textContent).toContain(formatCommitDate("2026-01-20T00:00:00Z"));
    expect(chip.classList.contains("cd-flag-offscreen-right")).toBe(true);
    const svg = c.querySelector(".cd-graph-svg") as SVGElement;
    const width = Number(svg.getAttribute("width"));
    expect(Number(leader.getAttribute("x2"))).toBeGreaterThan(width - 40);
  });

  it("points left for a tip before the window", () => {
    const c = zoomedIn([{ name: "main", hash: "c1" }]); // Jan 1
    hoverRow(c, "main");
    const chip = c.querySelector(".cd-flag-offscreen") as SVGElement;
    expect(chip.classList.contains("cd-flag-offscreen-left")).toBe(true);
    const rail = c.querySelector(".cd-rail-bg") as SVGRectElement;
    const railRight = Number(rail.getAttribute("x")) + Number(rail.getAttribute("width"));
    expect(Number((c.querySelector(".cd-flag-leader") as SVGLineElement).getAttribute("x2"))).toBeLessThan(railRight + 60);
  });

  it("removes the off-screen marker when the pointer leaves", () => {
    const c = zoomedIn([{ name: FEATURE, hash: "f1" }]);
    hoverRow(c, FEATURE);
    expect(c.querySelectorAll(".cd-flag-offscreen").length).toBeGreaterThan(0);
    rowFor(c, FEATURE).dispatchEvent(new MouseEvent("mouseleave"));
    expect(c.querySelectorAll(".cd-flag-offscreen, .cd-flag-leader")).toHaveLength(0);
  });

  it("clicking a branch name pans the graph to its tip", () => {
    const c = zoomedIn([{ name: FEATURE, hash: "f1" }]);
    expect(c.querySelector(".cd-node[data-hash='f1']")).toBeNull();
    (rowFor(c, FEATURE) as unknown as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(c.querySelector(".cd-node[data-hash='f1']")).not.toBeNull();
  });

  it("makes the rows reachable and operable from the keyboard", () => {
    const c = zoomedIn([{ name: FEATURE, hash: "f1" }]);
    const row = rowFor(c, FEATURE);
    expect(row.getAttribute("role")).toBe("button");
    expect(row.getAttribute("tabindex")).toBe("0");
    row.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(c.querySelector(".cd-node[data-hash='f1']")).not.toBeNull();
  });
});
