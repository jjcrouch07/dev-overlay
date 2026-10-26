import { describe, it, expect, vi } from "vitest";
import { buildLedger } from "../../src/graph/ledger-model";
import { buildLedgerScene } from "../../src/graph/ledger-scene";
import { highlightFor } from "../../src/graph/ledger-highlight";
import { makeReach } from "../../src/graph/reach";
import { columnLayout, drawLedger, type LedgerDrawEnv } from "../../src/views/ledger-draw";
import { drawTicks } from "../../src/views/track-graph-draw";
import { commit, modelFor } from "./track-fixtures";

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

  function drawn() {
    const { graph, model } = modelFor(commits, tips("p4"), tips("p4"));
    const ledger = buildLedger(graph, model);
    const start = Math.min(...graph.commits.map((c) => Date.parse(c.authorDate)));
    const xOfMs = (ms: number) => 400 + ((ms - start) / DAY) * 40;
    const scene = buildLedgerScene({ graph, model, ledger, xOfMs, pxPerDay: 40, top: 20, left: 400, right: 1000 });
    const xAt = (hash: string) => scene.xOfHash(hash)!;
    return { graph, model, ledger, scene, xAt };
  }

  it("carries the merge and the later commits through the track and the ledger row", () => {
    const { model, ledger } = drawn();
    expect(model.tracks.find((t) => t.partialMerge)!.partialMerge).toEqual({ hash: "M", aheadHashes: ["p3", "p4"] });
    expect(ledger.branches[0].partial).toEqual({ mergeHash: "M", aheadHashes: ["p3", "p4"] });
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
});
