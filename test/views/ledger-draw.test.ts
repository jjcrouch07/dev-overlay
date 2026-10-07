import { describe, it, expect, vi } from "vitest";
import { buildLedger } from "../../src/graph/ledger-model";
import { buildLedgerScene } from "../../src/graph/ledger-scene";
import { highlightFor } from "../../src/graph/ledger-highlight";
import { makeReach } from "../../src/graph/reach";
import { columnLayout, drawLedger, type LedgerDrawEnv } from "../../src/views/ledger-draw";
import { modelFor, talonShaped } from "../graph/track-fixtures";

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
  drawLedger(svg, scene, ledger, { width, columns: columnLayout(width), timelineLeft: 400, timelineRight: 1000, yScale: over.yScale ?? 1 }, env);
  return { svg, ledger, scene, env };
}
const fire = (el: Element, type: string) => el.dispatchEvent(new Event(type));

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
    expect(row.textContent).toContain("feature/standings-inclusion");
    expect(row.textContent).toContain("main · Aug");
    const right = svg.querySelector('g.cd-ledger-rightrow[data-row-id="lane:2"]')!;
    expect(right.textContent).toContain("in main");
    expect(right.textContent).toContain("→ feature/physical");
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
    const { svg } = setup();
    const row = svg.querySelector('g.cd-ledger-row[data-row-id="lane:2"]')!; // standings: added s1; neutral m1 m2 m3
    fire(row, "mouseenter");
    const layer = svg.querySelector("g.cd-ledger-highlight")!;
    expect(svg.classList.contains("cd-ledger-dim")).toBe(true);
    expect(layer.querySelectorAll("line.cd-ledger-added")).toHaveLength(1);
    expect(layer.querySelectorAll("line.cd-ledger-lit")).toHaveLength(3);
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
  });

  it("the left and right cells of a row light it too, and keyboard focus on the name cell does the same", () => {
    const { svg } = setup();
    fire(svg.querySelector('g.cd-ledger-rightrow[data-row-id="lane:2"]')!, "mouseenter");
    expect(svg.querySelectorAll("g.cd-ledger-highlight line.cd-ledger-added")).toHaveLength(1);
    fire(svg.querySelector('g.cd-ledger-rightrow[data-row-id="lane:2"]')!, "mouseleave");
    fire(svg.querySelector('g.cd-ledger-name[data-row-id="lane:2"]')!, "focus");
    expect(svg.querySelectorAll("g.cd-ledger-highlight line.cd-ledger-added")).toHaveLength(1);
    fire(svg.querySelector('g.cd-ledger-name[data-row-id="lane:2"]')!, "blur");
    expect(svg.classList.contains("cd-ledger-dim")).toBe(false);
  });

  it("a name row lights everything up to its commit and rings the commit", () => {
    const { svg, ledger } = setup();
    const jv = ledger.names.find((n) => n.name === "feature/jv-roster-promotion")!;
    fire(svg.querySelector(`g.cd-ledger-row[data-row-id="${jv.id}"]`)!, "mouseenter");
    const layer = svg.querySelector("g.cd-ledger-highlight")!;
    expect(layer.querySelectorAll("line.cd-ledger-lit")).toHaveLength(3);
    expect(layer.querySelectorAll("line.cd-ledger-added")).toHaveLength(0);
    expect(layer.querySelectorAll("circle.cd-ledger-ring")).toHaveLength(1);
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
