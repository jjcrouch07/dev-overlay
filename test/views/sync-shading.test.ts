// test/views/sync-shading.test.ts
import { describe, it, expect } from "vitest";
import { renderRepoDetail, repoDetailRenderKey } from "../../src/views/repo-detail-render";
import type { CommitGraph, RepoDetailData } from "../../src/views/repo-detail-render";

const twoLaneGraph: CommitGraph = {
  lanes: [
    { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null },
    { index: 1, branchName: "feat", merged: false, branchPointHash: "c1", mergeCommitHash: null },
  ],
  commits: [
    { hash: "c1", message: "init", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
    { hash: "c2", message: "second", authorDate: "2026-01-02T00:00:00Z", lane: 0, x: 1, isMerge: false },
    { hash: "f1", message: "feature", authorDate: "2026-01-02T12:00:00Z", lane: 1, x: 1, isMerge: false },
  ],
};

const baseData: RepoDetailData = {
  repoName: "sample-repo",
  repoPath: "/repo",
  graph: twoLaneGraph,
  originHash: "c1",
  ahead: 1,
  fileTree: [],
};

const deps = {
  onStartClaudeCode: () => {},
  loadFileContent: async () => ({ isBinary: false as const, content: "" }),
  highlight: (c: string) => c,
};

function render(branchSync: RepoDetailData["branchSync"], graph = twoLaneGraph): HTMLElement {
  const container = document.createElement("div");
  renderRepoDetail(container, { ...baseData, graph, branchSync }, deps);
  return container;
}

const hoverRowTip = (container: HTMLElement, name: string): string => {
  const row = Array.from(container.querySelectorAll(".cd-rail-row")).find((r) => r.getAttribute("data-branch") === name)!;
  row.dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
  return (container.querySelector(".cd-tooltip") as HTMLElement).textContent ?? "";
};

const mainAhead = { name: "main", state: "ahead" as const, ahead: 1, behind: 0, originHash: "c1", baseHash: "c1" };

describe("sync shading", () => {
  it("draws no sync zones when branchSync is omitted or every branch is in sync", () => {
    expect(render(undefined).querySelectorAll(".cd-sync-zone")).toHaveLength(0);
    const inSync = render([
      { name: "main", state: "sync", ahead: 0, behind: 0, originHash: "c2", baseHash: "c2" },
    ]);
    expect(inSync.querySelectorAll(".cd-sync-zone")).toHaveLength(0);
  });

  it("draws one zone rect per out-of-sync lane, classed by state", () => {
    const container = render([
      mainAhead,
      { name: "feat", state: "noUpstream", ahead: 0, behind: 0, originHash: null, baseHash: null },
    ]);
    expect(container.querySelectorAll("rect.cd-sync-zone")).toHaveLength(2);
    expect(container.querySelector("rect.cd-sync-zone.cd-sync-ahead")).not.toBeNull();
    expect(container.querySelector("rect.cd-sync-zone.cd-sync-noUpstream")).not.toBeNull();
  });

  it("paints the zones behind edges and nodes", () => {
    const container = render([mainAhead]);
    const zone = container.querySelector(".cd-sync-zone") as Element;
    const node = container.querySelector(".cd-node") as Element;
    const edge = container.querySelector(".cd-edge") as Element;
    expect(zone.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(zone.compareDocumentPosition(edge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("starts the zone to the right of its anchor commit and runs to the right edge", () => {
    const container = render([mainAhead]);
    const zone = container.querySelector(".cd-sync-zone") as SVGRectElement;
    const svg = container.querySelector("svg.cd-graph-svg") as SVGElement;
    const anchorNode = container.querySelectorAll(".cd-node")[0] as SVGElement;
    const zoneX = Number(zone.getAttribute("x"));
    const zoneWidth = Number(zone.getAttribute("width"));
    expect(zoneX).toBeGreaterThan(Number(anchorNode.getAttribute("cx")));
    expect(zoneX + zoneWidth).toBe(Number(svg.getAttribute("width")));
  });

  it("labels each zone in plain words with the commit count", () => {
    expect(render([mainAhead]).querySelector(".cd-sync-label")?.textContent).toBe(
      "↑ 1 ONLY ON YOUR MACHINE"
    );
  });

  it("words behind and diverged zones differently from ahead", () => {
    const behind = render([
      { name: "main", state: "behind", ahead: 0, behind: 2, originHash: "c2", baseHash: "c2" },
    ]);
    expect(behind.querySelector(".cd-sync-label")?.textContent).toBe("↓ 2 ONLY ON GITHUB");
    const diverged = render([
      { name: "main", state: "diverged", ahead: 3, behind: 2, originHash: "c2", baseHash: "c1" },
    ]);
    expect(diverged.querySelector(".cd-sync-label")?.textContent).toBe("↑3 YOURS · ↓2 GITHUB’S");
  });

  it("says push / pull / merge as one word at the right of each row", () => {
    const container = render([
      mainAhead,
      { name: "feat", state: "diverged", ahead: 2, behind: 1, originHash: "f1", baseHash: "c1" },
    ]);
    const chips = Array.from(container.querySelectorAll(".cd-rail-sync")).map((c) => c.textContent);
    expect(chips).toEqual(["↑1 AHEAD", "⇅ DIVERGED"]);
  });

  describe("a lane that has already merged back", () => {
    const merged: CommitGraph = {
      ...twoLaneGraph,
      lanes: [twoLaneGraph.lanes[0], { ...twoLaneGraph.lanes[1], merged: true, mergeCommitHash: "c2" }],
    };
    const featBehind = { name: "feat", state: "behind" as const, ahead: 0, behind: 2, behindNew: 2, originHash: "f1", baseHash: "c1" };

    it("is shaded too, faintly", () => {
      const zone = render([featBehind], merged).querySelector("rect.cd-sync-zone") as SVGRectElement;
      expect(zone).not.toBeNull();
      expect(zone.classList.contains("cd-sync-faint")).toBe(true);
    });

    it("stops where its own commits stop instead of running to the right edge", () => {
      const container = render([featBehind], merged);
      const zone = container.querySelector("rect.cd-sync-zone") as SVGRectElement;
      const tip = container.querySelector(".cd-node[data-hash='f1']") as SVGElement;
      const svg = container.querySelector("svg.cd-graph-svg") as SVGElement;
      const right = Number(zone.getAttribute("x")) + Number(zone.getAttribute("width"));
      expect(right).toBeGreaterThan(Number(tip.getAttribute("cx")));
      expect(right).toBeLessThan(Number(svg.getAttribute("width")));
    });

    it("prints no words on the band; they are in its tooltip", () => {
      const container = render([featBehind], merged);
      expect(container.querySelector(".cd-sync-label")).toBeNull();
      const zone = container.querySelector("rect.cd-sync-zone")!;
      zone.dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
      expect((container.querySelector(".cd-tooltip") as HTMLElement).textContent).toBe("↓ 2 only on github");
    });

    it("uses the neutral 'you already have these' shade when nothing it is behind by is new to you", () => {
      const container = render([{ ...featBehind, behindNew: 0 }], merged);
      expect(container.querySelector("rect.cd-sync-zone.cd-sync-behind")).toBeNull();
      const held = container.querySelector("rect.cd-sync-held.cd-sync-faint") as SVGRectElement;
      expect(held).not.toBeNull();
      held.dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
      expect((container.querySelector(".cd-tooltip") as HTMLElement).textContent).toBe(
        "↓ 2 behind origin · all on your other branches"
      );
    });

    it("keeps the orange shade when some of what it is behind by is new to you", () => {
      const container = render([{ ...featBehind, behindNew: 1 }], merged);
      expect(container.querySelector("rect.cd-sync-zone.cd-sync-behind.cd-sync-faint")).not.toBeNull();
    });

    it("still runs an unmerged lane to the right edge at full strength, with its words", () => {
      const container = render([featBehind]);
      const zone = container.querySelector("rect.cd-sync-zone") as SVGRectElement;
      const svg = container.querySelector("svg.cd-graph-svg") as SVGElement;
      expect(zone.classList.contains("cd-sync-faint")).toBe(false);
      expect(Number(zone.getAttribute("x")) + Number(zone.getAttribute("width"))).toBe(Number(svg.getAttribute("width")));
      expect(container.querySelector(".cd-sync-label")).not.toBeNull();
    });
  });

  it("leaves a visible gap between bands on neighbouring lanes so they read as separate", () => {
    const container = render([
      mainAhead,
      { name: "feat", state: "behind", ahead: 0, behind: 2, originHash: "f1", baseHash: "f1" },
    ]);
    const rects = Array.from(container.querySelectorAll("rect.cd-sync-zone")).map((r) => ({
      top: Number(r.getAttribute("y")),
      height: Number(r.getAttribute("height")),
    }));
    expect(rects).toHaveLength(2);
    rects.sort((a, b) => a.top - b.top);
    expect(rects[0].top + rects[0].height).toBeLessThan(rects[1].top);
  });

  it("keeps a band's label inside the graph when its boundary sits near the right edge", () => {
    // f1 is the newest commit in the fixture, so a boundary anchored there sits at the far right
    const nearEdge = render([{ ...mainAhead, baseHash: "f1" }]);
    const label = nearEdge.querySelector(".cd-sync-label") as SVGTextElement;
    const svg = nearEdge.querySelector("svg.cd-graph-svg") as SVGElement;
    expect(label.getAttribute("text-anchor")).toBe("end");
    expect(Number(label.getAttribute("x"))).toBeLessThanOrEqual(Number(svg.getAttribute("width")));
    const roomy = render([mainAhead]).querySelector(".cd-sync-label") as SVGTextElement;
    expect(roomy.getAttribute("text-anchor")).not.toBe("end");
  });

  it("says how much of a 'behind' count is actually new to this machine", () => {
    const container = render([
      { name: "main", state: "behind", ahead: 0, behind: 174, behindNew: 16, originHash: "c2", baseHash: "c2" },
    ]);
    expect(container.querySelector(".cd-sync-label")?.textContent).toBe(
      "↓ 174 BEHIND ORIGIN · 16 NEW TO YOUR MACHINE"
    );
    expect(hoverRowTip(container, "main")).toContain("174 to pull (16 new to your machine)");
  });

  it("prints the band's words on top of the commits so they stay readable", () => {
    const container = render([mainAhead]);
    const lastNode = Array.from(container.querySelectorAll(".cd-node")).pop() as Element;
    const label = container.querySelector(".cd-sync-label") as Element;
    expect(lastNode.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(label.classList.contains("cd-sync-label")).toBe(true);
  });

  describe("a behind band split by what you already have", () => {
    const compareGraph: CommitGraph = {
      lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
      commits: [
        { hash: "c1", message: "one", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false, side: "shared" },
        { hash: "c2", message: "two", authorDate: "2026-01-10T00:00:00Z", lane: 0, x: 1, isMerge: false, side: "shared" },
        { hash: "c3", message: "three", authorDate: "2026-01-20T00:00:00Z", lane: 0, x: 2, isMerge: false, side: "github" },
        { hash: "c4", message: "four", authorDate: "2026-01-30T00:00:00Z", lane: 0, x: 3, isMerge: false, side: "github" },
      ],
    };
    const behind = { name: "main", state: "behind" as const, ahead: 0, behind: 275, behindNew: 114, originHash: "c4", baseHash: "c1" };

    it("shades the stretch you already have darker and labels it", () => {
      const container = render([behind], compareGraph);
      expect(container.querySelectorAll("rect.cd-sync-held")).toHaveLength(1);
      // The words are always in the tooltip; they are printed on the band only when they fit.
      container.querySelector("rect.cd-sync-held")!.dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
      expect((container.querySelector(".cd-tooltip") as HTMLElement).textContent).toBe(
        "161 already on your other branches"
      );
    });

    it("labels the orange part with just the commits that are new to you", () => {
      const container = render([behind], compareGraph);
      const labels = Array.from(container.querySelectorAll(".cd-sync-label")).map((l) => l.textContent);
      expect(labels).toContain("↓ 114 NEW TO YOUR MACHINE");
      expect(labels.some((t) => t?.includes("275"))).toBe(false);
    });

    it("puts the darker stretch to the left of the orange band, touching it", () => {
      const container = render([behind], compareGraph);
      const held = container.querySelector("rect.cd-sync-held") as SVGRectElement;
      const orange = container.querySelector("rect.cd-sync-zone.cd-sync-behind") as SVGRectElement;
      expect(Number(held.getAttribute("x")) + Number(held.getAttribute("width"))).toBeCloseTo(
        Number(orange.getAttribute("x")),
        0
      );
    });

    it("draws no darker stretch when no GitHub-only commit is on screen", () => {
      const noSides: CommitGraph = {
        ...compareGraph,
        commits: compareGraph.commits.map(({ side: _side, ...c }) => c),
      };
      const container = render([behind], noSides);
      expect(container.querySelectorAll("rect.cd-sync-held")).toHaveLength(0);
      expect(container.querySelector(".cd-sync-label")?.textContent).toBe(
        "↓ 275 BEHIND ORIGIN · 114 NEW TO YOUR MACHINE"
      );
    });
  });

  it("says so when everything to pull is already on another local branch", () => {
    const container = render([
      { name: "main", state: "behind", ahead: 0, behind: 3, behindNew: 0, originHash: "c2", baseHash: "c2" },
    ]);
    expect(container.querySelector(".cd-sync-label")?.textContent).toBe(
      "↓ 3 BEHIND ORIGIN · ALL ON YOUR OTHER BRANCHES"
    );
  });

  it("says how much of an 'ahead' count is on no GitHub branch at all", () => {
    const container = render([
      { name: "main", state: "ahead", ahead: 3, aheadNew: 1, behind: 0, originHash: "c1", baseHash: "c1" },
    ]);
    expect(container.querySelector(".cd-sync-label")?.textContent).toBe("↑ 3 AHEAD OF ORIGIN · 1 NOT ON GITHUB");
    expect(hoverRowTip(container, "main")).toContain("3 to push (1 not on GitHub at all)");
  });

  it("keeps the plain wording when every commit in the count is new", () => {
    const container = render([
      { name: "main", state: "behind", ahead: 0, behind: 2, behindNew: 2, originHash: "c2", baseHash: "c2" },
    ]);
    expect(container.querySelector(".cd-sync-label")?.textContent).toBe("↓ 2 ONLY ON GITHUB");
    expect(hoverRowTip(container, "main")).toContain("2 to pull");
    expect(hoverRowTip(container, "main")).not.toContain("new to your machine");
  });

  it("does not raise an alarm for a branch with no remote twin whose commits are all on GitHub", () => {
    const container = render([
      { name: "feat", state: "noUpstream", ahead: 0, behind: 0, notOnGithub: 0, originHash: null, baseHash: null },
    ]);
    expect(container.querySelectorAll(".cd-sync-zone")).toHaveLength(0);
    expect(container.querySelector(".cd-sync-label")).toBeNull();
  });

  it("marks that quiet case with a faint hatch only, saying in its tooltip that the work is on GitHub", () => {
    const container = render([
      { name: "feat", state: "noUpstream", ahead: 0, behind: 0, notOnGithub: 0, originHash: null, baseHash: null },
    ]);
    const band = container.querySelector("rect.cd-sync-quiet-band") as SVGRectElement;
    expect(band).not.toBeNull();
    band.dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
    expect((container.querySelector(".cd-tooltip") as HTMLElement).textContent).toBe(
      "no branch by this name on github, but every commit is there"
    );
  });

  it("counts the commits that are really missing from GitHub on a branch with no remote twin", () => {
    const container = render([
      { name: "feat", state: "noUpstream", ahead: 0, behind: 0, notOnGithub: 3, originHash: null, baseHash: null },
    ]);
    expect(container.querySelector(".cd-sync-zone.cd-sync-noUpstream")).not.toBeNull();
    expect(container.querySelector(".cd-sync-label")?.textContent).toBe("3 NOT ON GITHUB AT ALL");
  });

  it("keeps the plain no-upstream wording when the count is unknown", () => {
    const container = render([
      { name: "feat", state: "noUpstream", ahead: 0, behind: 0, originHash: null, baseHash: null },
    ]);
    expect(container.querySelector(".cd-sync-label")?.textContent).toBe("NOT ON GITHUB");
  });

  it("re-renders when sync state changes", () => {
    const a = repoDetailRenderKey({ ...baseData, branchSync: [] });
    const b = repoDetailRenderKey({ ...baseData, branchSync: [mainAhead] });
    expect(a).not.toBe(b);
  });
});
