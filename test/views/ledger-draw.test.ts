import { describe, it, expect, vi } from "vitest";
import { buildLedger } from "../../src/graph/ledger-model";
import { buildLedgerScene } from "../../src/graph/ledger-scene";
import { highlightFor } from "../../src/graph/ledger-highlight";
import { makeReach } from "../../src/graph/reach";
import { columnLayout, drawLedger, type LedgerDrawEnv } from "../../src/views/ledger-draw";
import { drawTicks } from "../../src/views/track-graph-draw";
import { commit, modelFor, talonShaped, trackNamed } from "../graph/track-fixtures";

const DAY = 86_400_000;
const SVG_NS = "http://www.w3.org/2000/svg";

function setup(over: { yScale?: number; isDimmed?: (h: string) => boolean; width?: number; pxPerDay?: number } = {}) {
  const f = talonShaped();
  const { graph, model } = modelFor(f.commits, f.localTips, f.remoteTips);
  const ledger = buildLedger(graph, model);
  const reach = makeReach(graph);
  const start = Math.min(...graph.commits.map((c) => Date.parse(c.authorDate)));
  const xOfMs = (ms: number) => 400 + ((ms - start) / DAY) * (over.pxPerDay ?? 5);
  const scene = buildLedgerScene({ graph, model, ledger, xOfMs, pxPerDay: over.pxPerDay ?? 5, top: 20, left: 400, right: 1000 });
  const env: LedgerDrawEnv = {
    showTooltip: vi.fn(),
    hideTooltip: vi.fn(),
    rowTooltip: (id) => `tip ${id}`,
    tickText: (h) => `commit ${h}`,
    isDimmed: over.isDimmed ?? (() => false),
    worktreeBranches: new Set(["feature/standings-inclusion"]),
    highlightOf: (id) => highlightFor(graph, model, ledger, id, reach),
  };
  const svg = document.createElementNS(SVG_NS, "svg") as SVGSVGElement;
  const width = over.width ?? 1400;
  // main's own ticks, drawn by the page before the ledger
  drawTicks(svg, scene.trunk, { showTooltip: vi.fn(), hideTooltip: vi.fn(), tickText: () => "", rowText: () => "", connectorText: () => undefined, isDimmed: () => false, isWorktreeTip: () => false, status: () => undefined });
  drawLedger(svg, scene, ledger, { width, columns: columnLayout(width), timelineLeft: 400, timelineRight: 1000, yScale: over.yScale ?? 1 }, env);
  return { svg, ledger, scene, env, graph };
}
const fire = (el: Element, type: string) => el.dispatchEvent(new Event(type));
// main's ticks that carry the lit class, and the ones that should, by the commits they stand for
const litHashes = (svg: Element) => [...svg.querySelectorAll('g.cd-tick.cd-lit[data-lane="0"]')].map((t) => t.getAttribute("data-hash")!).sort();
const partHashes = (svg: Element) => [...svg.querySelectorAll('g.cd-tick.cd-part[data-lane="0"]')].map((t) => t.getAttribute("data-hash")!).sort();
// a tick is lit when every commit it stands for is on the branch, partly lit when only some are
const expectedLit = (scene: ReturnType<typeof setup>["scene"], hashes: string[]) =>
  scene.trunk.ticks.filter((t) => t.hashes.every((h) => hashes.includes(h))).map((t) => t.hash).sort();
const expectedPart = (scene: ReturnType<typeof setup>["scene"], hashes: string[]) =>
  scene.trunk.ticks.filter((t) => t.hashes.some((h) => hashes.includes(h)) && !t.hashes.every((h) => hashes.includes(h))).map((t) => t.hash).sort();

describe("fit in the columns", () => {
  const CHAR_PX = 6.6;
  it("no branch name, nor its worktree folder, reaches into the Started column", () => {
    const { svg } = setup();
    for (const cell of Array.from(svg.querySelectorAll("g.cd-ledger-name"))) {
      const t = Array.from(cell.querySelectorAll("text.cd-ledger-name-text"));
      for (const label of t) {
        const right = Number(label.getAttribute("x")) + label.textContent!.length * CHAR_PX;
        const hasFolder = cell.querySelector("path.cd-ledger-worktree") !== null;
        expect(right + (hasFolder ? 18 : 0), label.textContent!).toBeLessThanOrEqual(220 - 8 + 0.5);
      }
    }
  });

  it("the separator sentence is short enough to stay inside the Branch column", () => {
    const { svg } = setup();
    expect(svg.querySelector("text.cd-ledger-sep")!.textContent!.length * 5.6).toBeLessThanOrEqual(200);
  });
});

describe("review fixes", () => {
  it("there is no Ended or Where column at any width, so the timeline keeps the room", () => {
    for (const w of [600, 800, 1000, 1400]) expect(columnLayout(w).right, String(w)).toBe(0);
    const { svg } = setup({ width: 600 });
    expect(svg.querySelector("g.cd-ledger-right")).toBeNull();
    expect(svg.textContent).not.toMatch(/Ended|Where/);
    expect(svg.querySelectorAll("g.cd-ledger-row")).toHaveLength(6); // rows and hover still work
  });

  it("a long Started text is cut in the name, never in the date", () => {
    const { svg } = setup();
    const started = svg.querySelector('g.cd-ledger-leftrow[data-row-id="lane:4"]')!.textContent!;
    expect(started).toMatch(/… · [A-Z][a-z]{2} \d+/);
  });

  it("a name on a main commit says so, with the date", () => {
    const { svg } = setup();
    const jv = svg.querySelector('g.cd-ledger-leftrow[data-row-id^="name:feature/jv"]')!.textContent!;
    expect(jv).toContain("main commit · ");
    expect(jv).toMatch(/[A-Z][a-z]{2} \d+/);
  });

  it("a name on another branch's commit does not claim to be on main", () => {
    const c = [commit("a1", [], "2026-02-01T00:00:00Z"), commit("a2", ["a1"], "2026-02-02T00:00:00Z"), commit("u1", ["a1"], "2026-02-03T00:00:00Z")];
    const tips = [{ name: "main", tipHash: "a2" }, { name: "work", tipHash: "u1" }, { name: "ptr", tipHash: "u1" }];
    const { graph, model } = modelFor(c, tips, tips);
    const ledger = buildLedger(graph, model);
    const start = Date.parse("2026-02-01T00:00:00Z");
    const scene = buildLedgerScene({ graph, model, ledger, xOfMs: (ms) => 400 + ((ms - start) / DAY) * 50, pxPerDay: 50, top: 20, left: 400, right: 1000 });
    const svg = document.createElementNS(SVG_NS, "svg") as SVGSVGElement;
    const env: LedgerDrawEnv = { showTooltip: vi.fn(), hideTooltip: vi.fn(), rowTooltip: () => "", tickText: () => "", isDimmed: () => false, worktreeBranches: new Set(), highlightOf: () => ({ neutral: new Set(), added: new Set(), bandEndHash: null, ring: null, route: { feeders: [], exit: [] }, carried: [] }) };
    drawLedger(svg, scene, ledger, { width: 1400, columns: columnLayout(1400), timelineLeft: 400, timelineRight: 1000, yScale: 1 }, env);
    const row = svg.querySelector('g.cd-ledger-leftrow[data-row-id^="name:ptr"]')!.textContent!;
    expect(row).not.toContain("main commit");
    expect(row).toContain("branch commit · ");
  });

  it("the Commits over time heading sits at the same height magnified or not (the svg scales it already)", () => {
    const y = (yScale: number) => {
      const { svg } = setup({ yScale });
      const head = [...svg.querySelectorAll("text.cd-ledger-head")].find((t) => t.textContent === "Commits over time")!;
      return Number(head.getAttribute("y"));
    };
    expect(y(2)).toBe(y(1));
  });
});

describe("columnLayout", () => {
  it("drops Started from under 900px, and never has a right column", () => {
    expect(columnLayout(1400)).toMatchObject({ showStarted: true, left: 370, right: 0 });
    expect(columnLayout(800)).toMatchObject({ showStarted: false, left: 220, right: 0 });
  });
});

describe("drawLedger structure", () => {
  it("draws pinned left and right column groups with headings and a row group per branch and name", () => {
    const { svg, ledger } = setup();
    const left = svg.querySelector("g.cd-ledger-left")!;
    expect([...left.querySelectorAll("text.cd-ledger-head")].map((t) => t.textContent)).toEqual(["Branch", "Started from"]);
    expect(svg.querySelectorAll("g.cd-ledger-row")).toHaveLength(ledger.branches.length + ledger.names.length);
    expect(left.querySelectorAll("g.cd-ledger-leftrow")).toHaveLength(ledger.branches.length + ledger.names.length + 1); // + main
  });

  it("shows each row's words: names, where it started, where it ended, which side has it", () => {
    const { svg } = setup();
    const row = svg.querySelector('g.cd-ledger-leftrow[data-row-id="lane:2"]')!;
    expect(row.textContent).toContain("feature/standings-"); // cut to fit the column at depth 1; the tooltip has the full name
    expect(row.textContent).toContain("main · Aug");
    const started = svg.querySelector('g.cd-ledger-leftrow[data-row-id="lane:4"]')!;
    expect(started.textContent).toMatch(/feature\/sta.*… · [A-Z][a-z]{2} \d+/); // tryout started off standings' commit (named, cut to fit, with its date)
  });

  it("branch ticks keep the tick contract so a commit can be flashed and read", () => {
    const { svg } = setup({ isDimmed: (h) => h === "s1" });
    const tick = svg.querySelector('g.cd-tick[data-hash="s1"]')!;
    expect(tick.querySelector("line.cd-ledger-tick")).not.toBeNull();
    expect(tick.querySelector("rect.cd-tick-hit")).not.toBeNull();
    expect(tick.classList.contains("cd-dimmed")).toBe(true);
    expect(svg.querySelector('g.cd-tick[data-hash="t1"]')!.classList.contains("cd-dimmed")).toBe(false);
  });

  it("name cells are focusable", () => {
    const { svg, ledger } = setup();
    const cells = svg.querySelectorAll("g.cd-ledger-name");
    expect(cells).toHaveLength(ledger.branches.length + ledger.names.length);
    for (const cell of cells) expect(cell.getAttribute("tabindex")).toBe("0");
  });

  it("magnified, the pinned columns are drawn with their rows stretched down the page", () => {
    const one = setup().svg.querySelector('g.cd-ledger-leftrow[data-row-id="lane:2"] rect.cd-ledger-hit')!;
    const two = setup({ yScale: 2 }).svg.querySelector('g.cd-ledger-leftrow[data-row-id="lane:2"] rect.cd-ledger-hit')!;
    expect(Number(two.getAttribute("y"))).toBeCloseTo(Number(one.getAttribute("y")) * 2);
    expect(Number(two.getAttribute("height"))).toBeCloseTo(Number(one.getAttribute("height")) * 2);
  });
});

describe("drawLedger hover", () => {
  it("pointing at a branch row lights only main's own ticks that are on the branch, and adds nothing to main", () => {
    const { svg, scene } = setup();
    const row = svg.querySelector('g.cd-ledger-row[data-row-id="lane:2"]')!; // standings: neutral m1 m2 m3
    fire(row, "mouseenter");
    const layer = svg.querySelector("g.cd-ledger-highlight")!;
    expect(svg.classList.contains("cd-ledger-dim")).toBe(true);
    // no artificial ticks on main: the branch's own commit is not drawn there
    expect(layer.querySelectorAll("g.cd-tick")).toHaveLength(0);
    expect(svg.querySelectorAll('g.cd-tick[data-lane="0"]')).toHaveLength(scene.trunk.ticks.length);
    // main's real ticks that are wholly on the branch stay as they are; the rest are dimmed by the stylesheet
    expect(litHashes(svg)).toEqual(expectedLit(scene, ["m1", "m2", "m3"]));
    expect(partHashes(svg)).toEqual(expectedPart(scene, ["m1", "m2", "m3"]));
    // a soft column behind each lit tick, not a band over everything between
    // (ticks close together share one column, so the tint does not pile up into a solid block)
    const cols = [...layer.querySelectorAll("rect.cd-ledger-litcol")].map((r) => [Number(r.getAttribute("x")), Number(r.getAttribute("x")) + Number(r.getAttribute("width"))]);
    expect(cols.length).toBeGreaterThan(0);
    for (const t of scene.trunk.ticks.filter((tk) => [...litHashes(svg), ...partHashes(svg)].includes(tk.hash))) {
      expect(cols.some(([a, b]) => a <= t.x && t.x <= b), t.hash).toBe(true);
    }
    for (let i = 1; i < cols.length; i++) expect(cols[i][0]).toBeGreaterThan(cols[i - 1][1]); // none overlap
    expect(layer.querySelector("rect.cd-ledger-band")).toBeNull();
    expect(layer.querySelector("circle.cd-ledger-ring")).toBeNull();
    const groups = svg.querySelectorAll(
      'g.cd-ledger-row[data-row-id="lane:2"], g.cd-ledger-leftrow[data-row-id="lane:2"]'
    );
    expect(groups).toHaveLength(2);
    for (const g of groups) expect(g.classList.contains("cd-ledger-row-on")).toBe(true);
  });

  it("a bar that stands for commits only some of which are on the branch is marked partly lit, not fully", () => {
    const { svg, scene, env } = setup({ pxPerDay: 0.2 }); // zoomed far out: commits close in time are one bar
    const bar =scene.trunk.ticks.find((t) => t.hashes.length > 1)!;
    expect(bar).toBeDefined();
    env.highlightOf = () => ({ neutral: new Set([bar.hashes[0]]), added: new Set(), bandEndHash: null, ring: null, route: { feeders: [], exit: [] }, carried: [] });
    fire(svg.querySelector('g.cd-ledger-row[data-row-id="lane:2"]')!, "mouseenter");
    const g = svg.querySelector(`g.cd-tick[data-lane="0"][data-hash="${bar.hash}"]`)!;
    expect(g.classList.contains("cd-part")).toBe(true);
    expect(g.classList.contains("cd-lit")).toBe(false);
    env.highlightOf = () => ({ neutral: new Set(bar.hashes), added: new Set(), bandEndHash: null, ring: null, route: { feeders: [], exit: [] }, carried: [] });
    fire(svg.querySelector('g.cd-ledger-row[data-row-id="lane:2"]')!, "mouseleave");
    fire(svg.querySelector('g.cd-ledger-row[data-row-id="lane:2"]')!, "mouseenter");
    expect(svg.querySelector(`g.cd-tick[data-lane="0"][data-hash="${bar.hash}"]`)!.classList.contains("cd-lit")).toBe(true);
  });

  it("leaving the row clears everything", () => {
    const { svg } = setup();
    const row = svg.querySelector('g.cd-ledger-row[data-row-id="lane:2"]')!;
    fire(row, "mouseenter");
    fire(row, "mouseleave");
    expect(svg.classList.contains("cd-ledger-dim")).toBe(false);
    expect(svg.querySelector("g.cd-ledger-highlight")!.childNodes).toHaveLength(0);
    expect(svg.querySelector(".cd-ledger-row-on")).toBeNull();
    expect(svg.querySelector("g.cd-tick.cd-lit, g.cd-tick.cd-part")).toBeNull();
  });

  it("the left and right cells of a row light it too, and keyboard focus on the name cell does the same", () => {
    const { svg } = setup();
    fire(svg.querySelector('g.cd-ledger-leftrow[data-row-id="lane:2"]')!, "mouseenter");
    expect(svg.querySelectorAll("g.cd-ledger-highlight rect.cd-ledger-litcol").length).toBeGreaterThan(0);
    fire(svg.querySelector('g.cd-ledger-leftrow[data-row-id="lane:2"]')!, "mouseleave");
    fire(svg.querySelector('g.cd-ledger-name[data-row-id="lane:2"]')!, "focus");
    expect(svg.querySelectorAll("g.cd-ledger-highlight rect.cd-ledger-litcol").length).toBeGreaterThan(0);
    fire(svg.querySelector('g.cd-ledger-name[data-row-id="lane:2"]')!, "blur");
    expect(svg.classList.contains("cd-ledger-dim")).toBe(false);
  });

  it("a name row lights everything up to its commit and rings the commit", () => {
    const { svg, ledger, scene } = setup();
    const jv = ledger.names.find((n) => n.name === "feature/jv-roster-promotion")!;
    fire(svg.querySelector(`g.cd-ledger-row[data-row-id="${jv.id}"]`)!, "mouseenter");
    const layer = svg.querySelector("g.cd-ledger-highlight")!;
    expect(litHashes(svg)).toEqual(expectedLit(scene, ["m1", "m2", "m3"]));
    expect(layer.querySelectorAll("g.cd-tick")).toHaveLength(0);
    expect(layer.querySelectorAll("circle.cd-ledger-ring")).toHaveLength(1);
  });

  it("the row's hover area runs edge to edge, from the left column to the edge", () => {
    const { svg } = setup();
    const hit = svg.querySelector('g.cd-ledger-row[data-row-id="lane:2"] rect.cd-ledger-hit')!;
    expect(Number(hit.getAttribute("x"))).toBe(370);
    expect(Number(hit.getAttribute("x")) + Number(hit.getAttribute("width"))).toBe(1400);
  });

  it("the main row lights nothing", () => {
    const { svg } = setup();
    expect(svg.querySelector('g.cd-ledger-row[data-row-id="main"]')).toBeNull();
  });

  it("the name cell shows the row's words as a tooltip", () => {
    const { svg, env } = setup();
    const cell = svg.querySelector('g.cd-ledger-name[data-row-id="lane:2"]')!;
    fire(cell, "mouseenter");
    cell.dispatchEvent(new MouseEvent("mousemove"));
    expect(env.showTooltip).toHaveBeenCalledWith(expect.anything(), "tip lane:2");
  });
});

describe("rings where a branch merged into main", () => {
  it("say what they are when pointed at", () => {
    const { svg, env } = setup();
    const ring = svg.querySelector('circle.cd-ledger-merge-ring[data-row-id="lane:1"]')!; // newest, merged straight into main
    expect(ring).not.toBeNull();
    fire(ring, "mouseenter");
    expect(env.showTooltip).toHaveBeenCalledWith(expect.anything(), expect.stringContaining("newest-as-of-8/26 merged into main"));
    fire(ring, "mouseleave");
    expect(env.hideTooltip).toHaveBeenCalled();
  });
});

describe("drawLedger route (option D)", () => {
  // main m1..m4, m5 merges newest. newest forks m1, n2 merges standings (forked m3): m2 and m3 reached newest through standings.
  function routeSetup() {
    const c = [
      commit("m1", [], "2026-02-01T00:00:00Z"),
      commit("m2", ["m1"], "2026-02-02T00:00:00Z"),
      commit("m3", ["m2"], "2026-02-03T00:00:00Z"),
      commit("m4", ["m3"], "2026-02-06T00:00:00Z"),
      commit("n1", ["m1"], "2026-02-02T12:00:00Z"),
      commit("s1", ["m3"], "2026-02-04T00:00:00Z"),
      commit("n2", ["n1", "s1"], "2026-02-05T00:00:00Z"),
      commit("m5", ["m4", "n2"], "2026-02-07T00:00:00Z"),
    ];
    const tips = [{ name: "main", tipHash: "m5" }, { name: "newest", tipHash: "n2" }, { name: "standings", tipHash: "s1" }];
    const { graph, model } = modelFor(c, tips, tips);
    const ledger = buildLedger(graph, model);
    const reach = makeReach(graph);
    const start = Date.parse("2026-02-01T00:00:00Z");
    const xOfMs = (ms: number) => 400 + ((ms - start) / DAY) * 120;
    const scene = buildLedgerScene({ graph, model, ledger, xOfMs, pxPerDay: 120, top: 20, left: 400, right: 1300 });
    const onRoute = vi.fn();
    const env: LedgerDrawEnv = {
      showTooltip: vi.fn(), hideTooltip: vi.fn(), rowTooltip: () => "", tickText: () => "", isDimmed: () => false, worktreeBranches: new Set(),
      highlightOf: (id) => highlightFor(graph, model, ledger, id, reach), onRoute,
    };
    const svg = document.createElementNS(SVG_NS, "svg") as SVGSVGElement;
    drawTicks(svg, scene.trunk, { showTooltip: vi.fn(), hideTooltip: vi.fn(), tickText: () => "", rowText: () => "", connectorText: () => undefined, isDimmed: () => false, isWorktreeTip: () => false, status: () => undefined });
    drawLedger(svg, scene, ledger, { width: 1500, columns: columnLayout(1500), timelineLeft: 400, timelineRight: 1300, yScale: 1 }, env);
    const idOf = (name: string) => `lane:${trackNamed(model, name)!.laneIndex}`;
    const slotOf = (name: string) => ledger.branches.find((r) => r.id === idOf(name))!.colorSlot;
    const rowY = (id: string) => scene.rows.find((r) => r.id === id)!.y;
    return { svg, scene, env, onRoute, idOf, slotOf, rowY };
  }
  const tickOf = (svg: Element, hash: string) => svg.querySelector(`g.cd-tick[data-lane="0"][data-hash="${hash}"]`)!;

  it("colours the main ticks a merged-in branch carried in that branch's colour, and leaves the fork-point ones plain", () => {
    const { svg, idOf, slotOf } = routeSetup();
    fire(svg.querySelector(`g.cd-ledger-row[data-row-id="${idOf("newest")}"]`)!, "mouseenter");
    const slot = slotOf("standings");
    for (const h of ["m2", "m3"]) {
      expect(tickOf(svg, h).classList.contains(`cd-lane-${slot}`), h).toBe(true);
      expect(tickOf(svg, h).classList.contains("cd-lane-0"), h).toBe(false);
      expect(tickOf(svg, h).classList.contains("cd-lit"), h).toBe(true);
    }
    expect(tickOf(svg, "m1").classList.contains("cd-lane-0")).toBe(true);
    expect(tickOf(svg, "m4").classList.contains(`cd-lane-${slot}`)).toBe(false);
  });

  it("puts a bracket under the carried stretch, named for the branch that carried it", () => {
    const { svg, idOf, slotOf, scene } = routeSetup();
    fire(svg.querySelector(`g.cd-ledger-row[data-row-id="${idOf("newest")}"]`)!, "mouseenter");
    const layer = svg.querySelector("g.cd-ledger-highlight")!;
    const bracket = layer.querySelector("path.cd-ledger-bracket")!;
    expect(bracket.classList.contains(`cd-lane-${slotOf("standings")}`)).toBe(true);
    expect(layer.querySelector("text.cd-ledger-pill-text")!.textContent).toContain("via standings");
    // from the first carried tick to the last
    const d = bracket.getAttribute("d")!;
    expect(d).toContain(String(scene.xOfHash("m2")));
    expect(d).toContain(String(scene.xOfHash("m3")));
  });

  it("says on the graph that the pointed-at branch is merged: a ring where it landed and a label naming where", () => {
    const { svg, idOf, rowY, scene, slotOf } = routeSetup();
    fire(svg.querySelector(`g.cd-ledger-row[data-row-id="${idOf("newest")}"]`)!, "mouseenter");
    const layer = svg.querySelector("g.cd-ledger-highlight")!;
    const ring = layer.querySelector("circle.cd-ledger-landed")!;
    expect(Number(ring.getAttribute("cx"))).toBe(scene.xOfHash("m5"));
    expect(Number(ring.getAttribute("cy"))).toBe(rowY("main"));
    expect(ring.classList.contains(`cd-lane-${slotOf("newest")}`)).toBe(true);
    const labels = [...layer.querySelectorAll("text.cd-ledger-pill-merged")].map((t) => t.textContent);
    expect(labels).toEqual(["merged into main"]);
    expect(layer.querySelector("text.cd-ledger-pill-unmerged")).toBeNull();
  });

  it("names the branch it went into when that is not main, and only draws its own landing, not the onward ones", () => {
    const { svg, idOf, rowY, scene } = routeSetup();
    fire(svg.querySelector(`g.cd-ledger-row[data-row-id="${idOf("standings")}"]`)!, "mouseenter");
    const layer = svg.querySelector("g.cd-ledger-highlight")!;
    expect([...layer.querySelectorAll("text.cd-ledger-pill-merged")].map((t) => t.textContent)).toEqual(["merged into newest"]);
    const rings = layer.querySelectorAll("circle.cd-ledger-landed");
    expect(rings).toHaveLength(1);
    expect(Number(rings[0].getAttribute("cx"))).toBe(scene.xOfHash("n2"));
    expect(Number(rings[0].getAttribute("cy"))).toBe(rowY(idOf("newest")));
  });

  it("says a branch that went nowhere is not merged, beside its newest commit", () => {
    const c = [
      commit("m1", [], "2026-02-01T00:00:00Z"),
      commit("m2", ["m1"], "2026-02-02T00:00:00Z"),
      commit("w1", ["m1"], "2026-02-03T00:00:00Z"),
    ];
    const tips = [{ name: "main", tipHash: "m2" }, { name: "wip", tipHash: "w1" }];
    const { graph, model } = modelFor(c, tips, tips);
    const ledger = buildLedger(graph, model);
    const reach = makeReach(graph);
    const start = Date.parse("2026-02-01T00:00:00Z");
    const scene = buildLedgerScene({ graph, model, ledger, xOfMs: (ms) => 400 + ((ms - start) / DAY) * 120, pxPerDay: 120, top: 20, left: 400, right: 1300 });
    const env: LedgerDrawEnv = {
      showTooltip: vi.fn(), hideTooltip: vi.fn(), rowTooltip: () => "", tickText: () => "", isDimmed: () => false, worktreeBranches: new Set(),
      highlightOf: (id) => highlightFor(graph, model, ledger, id, reach),
    };
    const svg = document.createElementNS(SVG_NS, "svg") as SVGSVGElement;
    drawTicks(svg, scene.trunk, { showTooltip: vi.fn(), hideTooltip: vi.fn(), tickText: () => "", rowText: () => "", connectorText: () => undefined, isDimmed: () => false, isWorktreeTip: () => false, status: () => undefined });
    drawLedger(svg, scene, ledger, { width: 1500, columns: columnLayout(1500), timelineLeft: 400, timelineRight: 1300, yScale: 1 }, env);
    const wipId = `lane:${trackNamed(model, "wip")!.laneIndex}`;
    fire(svg.querySelector(`g.cd-ledger-row[data-row-id="${wipId}"]`)!, "mouseenter");
    const layer = svg.querySelector("g.cd-ledger-highlight")!;
    expect([...layer.querySelectorAll("text.cd-ledger-pill-unmerged")].map((t) => t.textContent)).toEqual(["not merged"]);
    expect(layer.querySelector("circle.cd-ledger-landed")).toBeNull();
    fire(svg.querySelector(`g.cd-ledger-row[data-row-id="${wipId}"]`)!, "mouseleave");
    expect(svg.querySelector("g.cd-ledger-highlight")!.children).toHaveLength(0);
  });

  it("draws a dashed line from each branch that fed in to where it joined, and on from this branch to main", () => {
    const { svg, idOf, rowY, scene } = routeSetup();
    fire(svg.querySelector(`g.cd-ledger-row[data-row-id="${idOf("newest")}"]`)!, "mouseenter");
    const lines = [...svg.querySelectorAll("g.cd-ledger-highlight line.cd-ledger-route")];
    expect(lines).toHaveLength(2);
    const feeder = lines.find((l) => Number(l.getAttribute("x1")) === scene.xOfHash("n2"))!;
    expect(Number(feeder.getAttribute("y1"))).toBe(rowY(idOf("standings")));
    const exit = lines.find((l) => Number(l.getAttribute("x1")) === scene.xOfHash("m5"))!;
    expect(Number(exit.getAttribute("y1"))).toBe(rowY(idOf("newest")));
    expect(svg.querySelectorAll("g.cd-ledger-highlight path.cd-ledger-arrow")).toHaveLength(2);
  });

  it("tints the rows that fed in, and says the route to the page", () => {
    const { svg, idOf, onRoute } = routeSetup();
    fire(svg.querySelector(`g.cd-ledger-row[data-row-id="${idOf("newest")}"]`)!, "mouseenter");
    for (const sel of [`g.cd-ledger-row`, `g.cd-ledger-leftrow`]) {
      expect(svg.querySelector(`${sel}[data-row-id="${idOf("standings")}"]`)!.classList.contains("cd-ledger-row-feed")).toBe(true);
      expect(svg.querySelector(`${sel}[data-row-id="${idOf("newest")}"]`)!.classList.contains("cd-ledger-row-feed")).toBe(false);
    }
    expect(onRoute).toHaveBeenLastCalledWith(idOf("newest"));
  });

  it("leaving the row puts everything back", () => {
    const { svg, idOf, slotOf, onRoute } = routeSetup();
    const row = svg.querySelector(`g.cd-ledger-row[data-row-id="${idOf("newest")}"]`)!;
    fire(row, "mouseenter");
    fire(row, "mouseleave");
    expect(svg.querySelector("g.cd-ledger-highlight")!.childNodes).toHaveLength(0);
    expect(svg.querySelector(".cd-ledger-row-feed")).toBeNull();
    expect(tickOf(svg, "m2").classList.contains("cd-lane-0")).toBe(true);
    expect(tickOf(svg, "m2").classList.contains(`cd-lane-${slotOf("standings")}`)).toBe(false);
    expect(onRoute).toHaveBeenLastCalledWith(null);
  });
});

describe("the side tag (local only / <remote> only)", () => {
  type Tip = { name: string; tipHash: string };
  function draw(localTips: Tip[], remoteTips: Tip[], opts: { width?: number; remoteName?: string } = {}) {
    const c = [
      commit("m1", [], "2026-02-01T00:00:00Z"),
      commit("m2", ["m1"], "2026-02-02T00:00:00Z"),
      commit("m3", ["m2"], "2026-02-04T00:00:00Z"),
      commit("a1", ["m1"], "2026-02-03T00:00:00Z"),
      commit("b1", ["m2"], "2026-02-03T06:00:00Z"),
      commit("c1", ["m2"], "2026-02-03T12:00:00Z"),
    ];
    const { graph, model } = modelFor(c, localTips, remoteTips);
    const ledger = buildLedger(graph, model);
    const start = Date.parse("2026-02-01T00:00:00Z");
    const scene = buildLedgerScene({ graph, model, ledger, xOfMs: (ms) => 400 + ((ms - start) / DAY) * 50, pxPerDay: 50, top: 20, left: 400, right: 1000 });
    const svg = document.createElementNS(SVG_NS, "svg") as SVGSVGElement;
    const env: LedgerDrawEnv = { showTooltip: vi.fn(), hideTooltip: vi.fn(), rowTooltip: () => "", tickText: () => "", isDimmed: () => false, worktreeBranches: new Set(), highlightOf: () => ({ neutral: new Set(), added: new Set(), bandEndHash: null, ring: null, route: { feeders: [], exit: [] }, carried: [] }) };
    const width = opts.width ?? 1400;
    const columns = columnLayout(width);
    drawLedger(svg, scene, ledger, { width, columns, timelineLeft: 400, timelineRight: 1000, yScale: 1, remoteName: opts.remoteName }, env);
    const rowOf = (name: string) => svg.querySelector(`g.cd-ledger-leftrow[data-row-id="lane:${trackNamed(model, name)!.laneIndex}"]`)!;
    return { svg, ledger, scene, columns, rowOf };
  }
  // local: main, mine (a1, only here), both (c1); remote: main, theirs (b1, only there), both
  const local = [{ name: "main", tipHash: "m3" }, { name: "mine", tipHash: "a1" }, { name: "both", tipHash: "c1" }];
  const remote = [{ name: "main", tipHash: "m3" }, { name: "theirs", tipHash: "b1" }, { name: "both", tipHash: "c1" }];
  const tagOf = (row: Element) => row.querySelector("g.cd-ledger-side-tag");

  it("a branch only on this machine gets a local only tag that says why", () => {
    const { rowOf } = draw(local, remote);
    const tag = tagOf(rowOf("mine"))!;
    expect(tag).not.toBeNull();
    expect(tag.classList.contains("cd-ledger-side-tag-local")).toBe(true);
    expect(tag.querySelector("text")!.textContent).toBe("local only");
    expect(tag.getAttribute("aria-label")).toBe("This branch is not on GitHub: it only exists on this machine");
    expect(tag.querySelector("title")!.textContent).toBe("This branch is not on GitHub: it only exists on this machine");
  });

  it("a branch only on the remote gets a tag with the remote's name", () => {
    const { rowOf } = draw(local, remote, { remoteName: "origin" });
    const tag = tagOf(rowOf("theirs"))!;
    expect(tag).not.toBeNull();
    expect(tag.classList.contains("cd-ledger-side-tag-remote")).toBe(true);
    expect(tag.querySelector("text")!.textContent).toBe("origin only");
    expect(tag.getAttribute("aria-label")).toBe("This branch is only on origin: it is not checked out on this machine");
    expect(tagOf(rowOf("mine"))!.getAttribute("aria-label")).toContain("not on origin");
  });

  it("the remote is called GitHub when no name is given", () => {
    const { rowOf } = draw(local, remote);
    expect(tagOf(rowOf("theirs"))!.querySelector("text")!.textContent).toBe("GitHub only");
  });

  it("a branch on both sides gets no tag", () => {
    const { rowOf, svg } = draw(local, remote);
    expect(tagOf(rowOf("both"))).toBeNull();
    expect(svg.querySelectorAll("g.cd-ledger-side-tag")).toHaveLength(2);
  });

  it("a repo with no remote gets no tags", () => {
    const { svg, ledger } = draw(local, []);
    expect(ledger.hasGithub).toBe(false);
    expect(ledger.branches.length).toBeGreaterThan(0);
    expect(svg.querySelectorAll("g.cd-ledger-side-tag")).toHaveLength(0);
  });

  for (const width of [1400, 800]) {
    it(`sits on a second line inside its row and the left column (${width}px wide)`, () => {
      const { svg, scene, columns } = draw(local, remote, { width });
      const tags = [...svg.querySelectorAll("g.cd-ledger-side-tag")];
      expect(tags).toHaveLength(2);
      for (const tag of tags) {
        const rowId = tag.closest("g.cd-ledger-leftrow")!.getAttribute("data-row-id")!;
        const geom = scene.rows.find((r) => r.id === rowId)!;
        const rect = tag.querySelector("rect")!;
        const x = Number(rect.getAttribute("x"));
        const y = Number(rect.getAttribute("y"));
        const w = Number(rect.getAttribute("width"));
        const h = Number(rect.getAttribute("height"));
        expect(x).toBe(columns.showStarted ? 220 : 24);
        expect(x + w).toBeLessThanOrEqual(columns.left - 4);
        // under the first line's text (baseline at the row's middle + 4), inside the row
        expect(y).toBeGreaterThan(geom.y + 4);
        expect(y + h).toBeLessThanOrEqual(geom.top + geom.height);
      }
    });
  }
});
