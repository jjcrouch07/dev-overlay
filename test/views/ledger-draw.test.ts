import { describe, it, expect, vi } from "vitest";
import { buildLedger } from "../../src/graph/ledger-model";
import { buildLedgerScene } from "../../src/graph/ledger-scene";
import { highlightFor } from "../../src/graph/ledger-highlight";
import { makeReach } from "../../src/graph/reach";
import { columnLayout, drawLedger, type LedgerDrawEnv } from "../../src/views/ledger-draw";
import { drawTicks } from "../../src/views/track-graph-draw";
import { commit, modelFor, talonShaped } from "../graph/track-fixtures";

const DAY = 86_400_000;
const SVG_NS = "http://www.w3.org/2000/svg";

function setup(over: { yScale?: number; isDimmed?: (h: string) => boolean; width?: number } = {}) {
  const f = talonShaped();
  const { graph, model } = modelFor(f.commits, f.localTips, f.remoteTips);
  const ledger = buildLedger(graph, model);
  const reach = makeReach(graph);
  const start = Math.min(...graph.commits.map((c) => Date.parse(c.authorDate)));
  const xOfMs = (ms: number) => 400 + ((ms - start) / DAY) * 5;
  const scene = buildLedgerScene({ graph, model, ledger, xOfMs, pxPerDay: 5, top: 20, left: 400, right: 1000 });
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
const expectedLit = (scene: ReturnType<typeof setup>["scene"], hashes: string[]) =>
  scene.trunk.ticks.filter((t) => t.hashes.some((h) => hashes.includes(h))).map((t) => t.hash).sort();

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

  it("Ended text leaves room for its chip inside the column", () => {
    const { svg } = setup();
    for (const row of Array.from(svg.querySelectorAll("g.cd-ledger-rightrow"))) {
      const chip = row.querySelector("rect.cd-ledger-chip");
      const muted = row.querySelector("text.cd-ledger-muted");
      if (!chip || !muted || muted.textContent === "—") continue;
      const rightX = 1400 - 380;
      const right = Number(muted.getAttribute("x")) + muted.textContent!.length * 5.6;
      if (Number(muted.getAttribute("x")) < rightX + 230) expect(right, row.textContent!).toBeLessThanOrEqual(rightX + 230 - 6);
    }
  });
});

describe("review fixes", () => {
  it("a very narrow pane drops the Ended column too, so the timeline keeps room", () => {
    expect(columnLayout(600)).toMatchObject({ showEnded: false, showWhere: false, showStarted: false, left: 220, right: 0 });
    expect(columnLayout(800)).toMatchObject({ showEnded: true, right: 230 });
    const { svg } = setup({ width: 600 });
    expect([...svg.querySelectorAll("g.cd-ledger-right text")].map((t) => t.textContent)).toEqual([]);
    expect(svg.querySelectorAll("g.cd-ledger-row")).toHaveLength(6); // rows and hover still work
  });

  it("the Where column shows its words in full, not cut to 20 characters", () => {
    const { svg } = setup();
    const main = svg.querySelector('g.cd-ledger-rightrow[data-row-id="main"]')!.textContent!;
    expect(main).toContain("GitHub and your machine");
    expect(main).not.toContain("your mac…");
  });

  it("a long Started or Ended text is cut in the name, never in the date", () => {
    const { svg } = setup();
    const ended = svg.querySelector('g.cd-ledger-rightrow[data-row-id="lane:2"]')!.textContent!;
    expect(ended).toMatch(/→ feature\/.*… · [A-Z][a-z]{2} \d+/);
    const started = svg.querySelector('g.cd-ledger-leftrow[data-row-id="lane:4"]')!.textContent!;
    expect(started).toMatch(/… · [A-Z][a-z]{2} \d+/);
  });

  it("a name on a main commit says so, with the date", () => {
    const { svg } = setup();
    const jv = svg.querySelector('g.cd-ledger-rightrow[data-row-id^="name:feature/jv"]')!.textContent!;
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
    const env: LedgerDrawEnv = { showTooltip: vi.fn(), hideTooltip: vi.fn(), rowTooltip: () => "", tickText: () => "", isDimmed: () => false, worktreeBranches: new Set(), highlightOf: () => ({ neutral: new Set(), added: new Set(), bandEndHash: null, ring: null }) };
    drawLedger(svg, scene, ledger, { width: 1400, columns: columnLayout(1400), timelineLeft: 400, timelineRight: 1000, yScale: 1 }, env);
    const row = svg.querySelector('g.cd-ledger-rightrow[data-row-id^="name:ptr"]')!.textContent!;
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
  it("drops Where under 1100px and Started from under 900px", () => {
    expect(columnLayout(1400)).toMatchObject({ showStarted: true, showWhere: true, left: 370, right: 380 });
    expect(columnLayout(1000)).toMatchObject({ showStarted: true, showWhere: false, left: 370, right: 230 });
    expect(columnLayout(800)).toMatchObject({ showStarted: false, showWhere: false, left: 220, right: 230 });
  });
});

describe("drawLedger structure", () => {
  it("draws pinned left and right column groups with headings and a row group per branch and name", () => {
    const { svg, ledger } = setup();
    const left = svg.querySelector("g.cd-ledger-left")!;
    const right = svg.querySelector("g.cd-ledger-right")!;
    expect([...left.querySelectorAll("text.cd-ledger-head")].map((t) => t.textContent)).toEqual(["Branch", "Started from"]);
    expect([...right.querySelectorAll("text.cd-ledger-head")].map((t) => t.textContent)).toEqual(["Ended", "Where"]);
    expect(svg.querySelectorAll("g.cd-ledger-row")).toHaveLength(ledger.branches.length + ledger.names.length);
    expect(left.querySelectorAll("g.cd-ledger-leftrow")).toHaveLength(ledger.branches.length + ledger.names.length + 1); // + main
  });

  it("shows each row's words: names, where it started, where it ended, which side has it", () => {
    const { svg } = setup();
    const row = svg.querySelector('g.cd-ledger-leftrow[data-row-id="lane:2"]')!;
    expect(row.textContent).toContain("feature/standings-"); // cut to fit the column at depth 1; the tooltip has the full name
    expect(row.textContent).toContain("main · Aug");
    const right = svg.querySelector('g.cd-ledger-rightrow[data-row-id="lane:2"]')!;
    expect(right.textContent).toContain("in main");
    expect(right.textContent).toContain("→ feature/physic");
    expect(right.textContent).toContain("only on your machine");
    const name = svg.querySelector('g.cd-ledger-rightrow[data-row-id^="name:feature/jv"]')!;
    expect(name.textContent).toContain("name only");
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
  it("pointing at a branch row lights its history neutrally and colours only what it added", () => {
    const { svg, scene, ledger } = setup();
    const slot = ledger.branches.find((r) => r.id === "lane:2")!.colorSlot;
    const row = svg.querySelector('g.cd-ledger-row[data-row-id="lane:2"]')!; // standings: added s1; neutral m1 m2 m3
    fire(row, "mouseenter");
    const layer = svg.querySelector("g.cd-ledger-highlight")!;
    expect(svg.classList.contains("cd-ledger-dim")).toBe(true);
    // what it added is drawn on main as main's own kind of tick, in the branch's colour; nothing else is drawn over main's ticks
    const added = layer.querySelectorAll("g.cd-tick");
    expect(added).toHaveLength(1);
    expect(added[0].getAttribute("data-hashes")).toBe("s1");
    expect(slot).not.toBe(0);
    expect(added[0].classList.contains(`cd-lane-${slot}`)).toBe(true);
    expect(added[0].classList.contains("cd-lane-0")).toBe(false);
    expect(layer.querySelector("line.cd-ledger-lit, line.cd-ledger-added")).toBeNull();
    // main's own ticks that are on the branch stay as they are; the rest are dimmed by the stylesheet (they lack cd-lit)
    expect(litHashes(svg)).toEqual(expectedLit(scene, ["m1", "m2", "m3"]));
    expect(layer.querySelectorAll("rect.cd-ledger-band")).toHaveLength(1);
    expect(layer.querySelector("circle.cd-ledger-ring")).toBeNull();
    const groups = svg.querySelectorAll(
      'g.cd-ledger-row[data-row-id="lane:2"], g.cd-ledger-leftrow[data-row-id="lane:2"], g.cd-ledger-rightrow[data-row-id="lane:2"]'
    );
    expect(groups).toHaveLength(3);
    for (const g of groups) expect(g.classList.contains("cd-ledger-row-on")).toBe(true);
  });

  it("leaving the row clears everything", () => {
    const { svg } = setup();
    const row = svg.querySelector('g.cd-ledger-row[data-row-id="lane:2"]')!;
    fire(row, "mouseenter");
    fire(row, "mouseleave");
    expect(svg.classList.contains("cd-ledger-dim")).toBe(false);
    expect(svg.querySelector("g.cd-ledger-highlight")!.childNodes).toHaveLength(0);
    expect(svg.querySelector(".cd-ledger-row-on")).toBeNull();
    expect(svg.querySelector("g.cd-tick.cd-lit")).toBeNull();
  });

  it("the left and right cells of a row light it too, and keyboard focus on the name cell does the same", () => {
    const { svg } = setup();
    fire(svg.querySelector('g.cd-ledger-rightrow[data-row-id="lane:2"]')!, "mouseenter");
    expect(svg.querySelectorAll("g.cd-ledger-highlight g.cd-tick")).toHaveLength(1);
    fire(svg.querySelector('g.cd-ledger-rightrow[data-row-id="lane:2"]')!, "mouseleave");
    fire(svg.querySelector('g.cd-ledger-name[data-row-id="lane:2"]')!, "focus");
    expect(svg.querySelectorAll("g.cd-ledger-highlight g.cd-tick")).toHaveLength(1);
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

  it("what a branch added is drawn like main's own ticks: the same halves, your-machine-only commits only below the line", () => {
    const { svg, graph } = setup();
    graph.commits.find((c) => c.hash === "s1")!.side = "local"; // the standings commit is only on your machine
    fire(svg.querySelector('g.cd-ledger-row[data-row-id="lane:2"]')!, "mouseenter");
    const tick = svg.querySelector("g.cd-ledger-highlight g.cd-tick")!;
    expect(tick.querySelector("line.cd-tick-down")).not.toBeNull();
    expect(tick.querySelector("line.cd-tick-up")).toBeNull();
    expect(tick.querySelector("rect.cd-tick-hit")).not.toBeNull(); // the very same markup main's ticks have
  });

  it("the highlight band and the row's hover area run edge to edge, from the left column to the right column", () => {
    const { svg } = setup();
    const row = svg.querySelector('g.cd-ledger-row[data-row-id="lane:2"]')!;
    const hit = row.querySelector("rect.cd-ledger-hit")!;
    expect(Number(hit.getAttribute("x"))).toBe(370);
    expect(Number(hit.getAttribute("x")) + Number(hit.getAttribute("width"))).toBe(1400 - 380);
    fire(row, "mouseenter");
    expect(Number(svg.querySelector("rect.cd-ledger-band")!.getAttribute("x"))).toBe(370);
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
