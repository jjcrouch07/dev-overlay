import { describe, it, expect, vi } from "vitest";
import { buildLedger } from "../../src/graph/ledger-model";
import { buildLedgerScene } from "../../src/graph/ledger-scene";
import { highlightFor } from "../../src/graph/ledger-highlight";
import { makeReach } from "../../src/graph/reach";
import { columnLayout, drawLedger, type LedgerDrawEnv } from "../../src/views/ledger-draw";
import { drawTicks } from "../../src/views/track-graph-draw";
import { buildGraphForView } from "../../src/graph/graph-view";
import { ancestors, commit, modelFor } from "./track-fixtures";

const DAY = 86_400_000;
const SVG_NS = "http://www.w3.org/2000/svg";

// pink: p1 p2 were merged into main by M; p3 p4 were added to pink afterwards.
const commits = [
  commit("t1", [], "2026-07-01T12:00:00Z"),
  commit("p1", ["t1"], "2026-07-02T12:00:00Z"),
  commit("p2", ["p1"], "2026-07-03T12:00:00Z"),
  commit("t2", ["t1"], "2026-07-03T13:00:00Z"),
  commit("M", ["t2", "p2"], "2026-07-05T12:00:00Z"),
  commit("p3", ["p2"], "2026-07-08T12:00:00Z"),
  commit("p4", ["p3"], "2026-07-09T12:00:00Z"),
];
const tips = (pink: string) => [{ name: "main", tipHash: "M" }, { name: "pink", tipHash: pink }];

describe("a branch that merged and then kept going", () => {
  it("remembers where it merged and which commits came after, without counting as merged", () => {
    const { graph } = modelFor(commits, tips("p4"), tips("p4"));
    const lane = graph.lanes.find((l) => l.branchName === "pink")!;
    expect(lane.merged).toBe(false);
    expect(lane.partialMerge).toEqual({ mergeCommitHash: "M", aheadHashes: ["p3", "p4"] });
  });

  it("is absent for a branch never merged, and for one merged right up to its tip", () => {
    const never = [commit("t1", [], "2026-07-01T12:00:00Z"), commit("q1", ["t1"], "2026-07-02T12:00:00Z"), commit("t2", ["t1"], "2026-07-03T12:00:00Z")];
    const t = [{ name: "main", tipHash: "t2" }, { name: "pink", tipHash: "q1" }];
    expect(modelFor(never, t, t).graph.lanes.find((l) => l.branchName === "pink")!.partialMerge).toBeUndefined();
    const done = modelFor(commits, tips("p2"), tips("p2")).graph.lanes.find((l) => l.branchName === "pink")!;
    expect(done.merged).toBe(true);
    expect(done.partialMerge).toBeUndefined();
  });

  it("grows with every commit added after the merge", () => {
    const { graph } = modelFor(commits, tips("p3"), tips("p3"));
    expect(graph.lanes.find((l) => l.branchName === "pink")!.partialMerge!.aheadHashes).toEqual(["p3"]);
  });

  function drawn(pxPerDay = 40) {
    const { graph, model } = modelFor(commits, tips("p4"), tips("p4"));
    const ledger = buildLedger(graph, model);
    const start = Math.min(...graph.commits.map((c) => Date.parse(c.authorDate)));
    const xOfMs = (ms: number) => 400 + ((ms - start) / DAY) * pxPerDay;
    const scene = buildLedgerScene({ graph, model, ledger, xOfMs, pxPerDay, top: 20, left: 400, right: 1000 });
    const xAt = (hash: string) => scene.xOfHash(hash)!;
    return { graph, model, ledger, scene, xAt };
  }

  it("carries the merge and the later commits through the track and the ledger row", () => {
    const { model, ledger } = drawn();
    expect(model.tracks.find((t) => t.partialMerge)!.partialMerge).toEqual({ hash: "M", aheadHashes: ["p3", "p4"] });
    expect(ledger.branches[0].partial).toEqual({ mergeHash: "M", aheadHashes: ["p3", "p4"], targetName: "main", targetRowId: "main", dateText: "Jul 5" });
  });

  it("puts a merge link at the merge, thins the line after it and marks the later ticks", () => {
    const { scene, ledger, xAt } = drawn();
    const row = ledger.branches[0].id;
    const merge = scene.links.find((l) => l.rowId === row && l.kind === "merge")!;
    expect(merge.x).toBeCloseTo(xAt("M"));
    for (const s of scene.strands.filter((l) => l.rowId === row)) expect(s.aheadFromX).toBeCloseTo(xAt("M"));
    expect(scene.ticks.filter((t) => t.rowId === row && t.ahead).map((t) => t.hash)).toEqual(["p3", "p4"]);
    expect(scene.ticks.filter((t) => t.rowId === row && !t.ahead).map((t) => t.hash)).toEqual(["p1", "p2"]);
    expect(scene.mainRings).toEqual([]); // it did not merge in full, so no ring on main
  });

  it("draws the line after the merge as its own thinner line, and the later ticks in their own style", () => {
    const { graph, model, ledger, scene, xAt } = drawn();
    const env: LedgerDrawEnv = {
      showTooltip: vi.fn(), hideTooltip: vi.fn(), rowTooltip: (id) => id, tickText: (h) => h, isDimmed: () => false,
      worktreeBranches: new Set(), highlightOf: (id) => highlightFor(graph, model, ledger, id, makeReach(graph)),
    };
    const svg = document.createElementNS(SVG_NS, "svg") as SVGSVGElement;
    drawTicks(svg, scene.trunk, { showTooltip: vi.fn(), hideTooltip: vi.fn(), tickText: () => "", rowText: () => "", connectorText: () => undefined, isDimmed: () => false, isWorktreeTip: () => false, status: () => undefined });
    drawLedger(svg, scene, ledger, { width: 1400, columns: columnLayout(1400), timelineLeft: 400, timelineRight: 1000, yScale: 1 }, env);
    const ahead = svg.querySelector("line.cd-ledger-strand-ahead")!;
    expect(Number(ahead.getAttribute("x1"))).toBeCloseTo(xAt("M"));
    expect(Number(ahead.getAttribute("x2"))).toBeCloseTo(xAt("p4"));
    expect([...svg.querySelectorAll("g.cd-tick.cd-tick-ahead")].map((t) => t.getAttribute("data-hash")).sort()).toEqual(["p3", "p4"]);
    expect(svg.querySelectorAll("line.cd-ledger-link-merge").length).toBe(1);
  });

  it("says which row the merge landed on, so a link can reach it", () => {
    const { scene, ledger } = drawn();
    const link = scene.links.find((l) => l.rowId === ledger.branches[0].id && l.kind === "merge")!;
    expect(link.toRowId).toBe("main");
  });

  it("runs the merge link down to the row it merged into, rings the landing, and caps the later work with a hollow dot and a count", () => {
    const { graph, model, ledger, scene, xAt } = drawn();
    const env: LedgerDrawEnv = {
      showTooltip: vi.fn(), hideTooltip: vi.fn(), rowTooltip: (id) => id, tickText: (h) => h, isDimmed: () => false,
      worktreeBranches: new Set(), highlightOf: (id) => highlightFor(graph, model, ledger, id, makeReach(graph)),
    };
    const svg = document.createElementNS(SVG_NS, "svg") as SVGSVGElement;
    drawTicks(svg, scene.trunk, { showTooltip: vi.fn(), hideTooltip: vi.fn(), tickText: () => "", rowText: () => "", connectorText: () => undefined, isDimmed: () => false, isWorktreeTip: () => false, status: () => undefined });
    drawLedger(svg, scene, ledger, { width: 1400, columns: columnLayout(1400), timelineLeft: 400, timelineRight: 1000, yScale: 1 }, env);
    const own = scene.rows.find((r) => r.id === ledger.branches[0].id)!;
    const target = scene.rows.find((r) => r.id === "main")!;
    const link = svg.querySelector("line.cd-ledger-link-merge")!;
    expect(Number(link.getAttribute("x1"))).toBeCloseTo(xAt("M"));
    expect([Number(link.getAttribute("y1")), Number(link.getAttribute("y2"))].sort((a, b) => a - b)).toEqual([target.y, own.y].sort((a, b) => a - b));
    const landing = svg.querySelector("circle.cd-ledger-merge-landing")!;
    expect([Number(landing.getAttribute("cx")), Number(landing.getAttribute("cy"))]).toEqual([xAt("M"), target.y]);
    const dot = svg.querySelector("circle.cd-ledger-ahead-dot")!;
    expect(Math.abs(Number(dot.getAttribute("cy")) - own.y)).toBeLessThan(10); // on the branch's own line
    expect(Number(dot.getAttribute("cx"))).toBeCloseTo(xAt("p4"));
    expect(svg.querySelectorAll("circle.cd-ledger-ahead-dot")).toHaveLength(1); // only the newest commit is capped
    expect(svg.querySelector("text.cd-ledger-ahead-label")!.textContent).toBe("2 commits not in main");
  });

  it("says in the left list when the branch merged and how much it gained since", () => {
    const { graph, model, ledger, scene } = drawn();
    const env: LedgerDrawEnv = {
      showTooltip: vi.fn(), hideTooltip: vi.fn(), rowTooltip: (id) => id, tickText: (h) => h, isDimmed: () => false,
      worktreeBranches: new Set(), highlightOf: (id) => highlightFor(graph, model, ledger, id, makeReach(graph)),
    };
    const svg = document.createElementNS(SVG_NS, "svg") as SVGSVGElement;
    drawTicks(svg, scene.trunk, { showTooltip: vi.fn(), hideTooltip: vi.fn(), tickText: () => "", rowText: () => "", connectorText: () => undefined, isDimmed: () => false, isWorktreeTip: () => false, status: () => undefined });
    drawLedger(svg, scene, ledger, { width: 1400, columns: columnLayout(1400), timelineLeft: 400, timelineRight: 1000, yScale: 1 }, env);
    expect(svg.querySelector("text.cd-ledger-partial-text")!.textContent).toBe("merged Jul 5, +2 since");
  });

  describe("with a merge target picked that is not the trunk", () => {
    // main: t1 t2. dev: d1, then M which took in pink's p1 p2. pink kept going with p3. dev never reached main.
    const c = [
      commit("t1", [], "2026-07-01T12:00:00Z"),
      commit("t2", ["t1"], "2026-07-02T12:00:00Z"),
      commit("d1", ["t1"], "2026-07-03T12:00:00Z"),
      commit("p1", ["t1"], "2026-07-03T13:00:00Z"),
      commit("p2", ["p1"], "2026-07-04T12:00:00Z"),
      commit("M", ["d1", "p2"], "2026-07-05T12:00:00Z"),
      commit("p3", ["p2"], "2026-07-08T12:00:00Z"),
    ];
    const t = [{ name: "main", tipHash: "t2" }, { name: "dev", tipHash: "M" }, { name: "pink", tipHash: "p3" }];
    const build = () => {
      const graph = buildGraphForView({ commits: c, localTips: t, remoteTips: t, trunkName: "main", mergeTarget: "dev", localReach: ancestors(c, t), remoteReach: ancestors(c, t) });
      return { graph, ledger: buildLedger(graph, graph.tracks!) };
    };

    it("measures what pink gained against dev, not against main", () => {
      const { graph } = build();
      expect(graph.lanes.find((l) => l.branchName === "pink")!.partialMerge).toEqual({ mergeCommitHash: "M", aheadHashes: ["p3"] });
      expect(graph.lanes.find((l) => l.branchName === "dev")!.partialMerge).toBeUndefined(); // dev never reached main
    });

    it("names dev as where it merged, and links to dev's row", () => {
      const { graph, ledger } = build();
      const pink = ledger.branches.find((b) => b.names[0].name === "pink")!;
      const dev = ledger.branches.find((b) => b.names[0].name === "dev")!;
      expect(pink.partial).toMatchObject({ targetName: "dev", targetRowId: dev.id });
      expect(graph.lanes.some((l) => l.isMergeTarget)).toBe(true);
    });
  });

  describe("when the merge went into the trunk and the picked target was made from it afterwards", () => {
    // pink's p1 p2 went into main at M2; dev was created from M2 later. The merge happened on main, not on dev.
    const c = [
      commit("t1", [], "2026-07-01T12:00:00Z"),
      commit("p1", ["t1"], "2026-07-02T12:00:00Z"),
      commit("p2", ["p1"], "2026-07-03T12:00:00Z"),
      commit("M2", ["t1", "p2"], "2026-07-05T12:00:00Z"),
      commit("d1", ["M2"], "2026-07-07T12:00:00Z"),
      commit("p3", ["p2"], "2026-07-08T12:00:00Z"),
    ];
    const t = [{ name: "main", tipHash: "M2" }, { name: "dev", tipHash: "d1" }, { name: "pink", tipHash: "p3" }];

    it("names dev as the target but lands the link on main, where the merge is", () => {
      const graph = buildGraphForView({ commits: c, localTips: t, remoteTips: t, trunkName: "main", mergeTarget: "dev", localReach: ancestors(c, t), remoteReach: ancestors(c, t) });
      const pink = buildLedger(graph, graph.tracks!).branches.find((b) => b.names[0].name === "pink")!;
      expect(pink.partial).toMatchObject({ mergeHash: "M2", targetName: "dev", targetRowId: "main" });
    });
  });

  describe("the branch picked as the trunk", () => {
    // dev was merged into main at M3 and then kept going with d2. dev is the picked trunk, so it gets no merged-then-continued marks.
    const c = [
      commit("t1", [], "2026-07-01T12:00:00Z"),
      commit("t2", ["t1"], "2026-07-02T12:00:00Z"),
      commit("d1", ["t1"], "2026-07-03T12:00:00Z"),
      commit("M3", ["t2", "d1"], "2026-07-05T12:00:00Z"),
      commit("d2", ["d1"], "2026-07-08T12:00:00Z"),
    ];
    const t = [{ name: "main", tipHash: "M3" }, { name: "dev", tipHash: "d2" }];
    const build = (mergeTarget?: string) => {
      const graph = buildGraphForView({ commits: c, localTips: t, remoteTips: t, trunkName: "main", ...(mergeTarget ? { mergeTarget } : {}), localReach: ancestors(c, t), remoteReach: ancestors(c, t) });
      return { graph, ledger: buildLedger(graph, graph.tracks!) };
    };

    it("has no merged-then-continued marks when it is the picked trunk", () => {
      const { graph, ledger } = build("dev");
      expect(graph.lanes.find((l) => l.branchName === "dev")!.partialMerge).toBeUndefined();
      expect(ledger.branches.find((b) => b.names[0].name === "dev")!.partial).toBeUndefined();
    });

    it("still has them when nothing is picked and it is just another branch", () => {
      const { graph } = build();
      expect(graph.lanes.find((l) => l.branchName === "dev")!.partialMerge).toEqual({ mergeCommitHash: "M3", aheadHashes: ["d2"] });
    });
  });
});

