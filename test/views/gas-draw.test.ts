import { describe, it, expect } from "vitest";
import { drawGasZone, drawGasMarks, type GasBounds } from "../../src/views/gas-draw";
import type { GasMarkers } from "../../src/graph/gas-markers";

const NS = "http://www.w3.org/2000/svg";
const b: GasBounds = { top: 40, bottom: 200, left: 100, right: 700, headerY: 20, mainY: 60 };
const mark = (over = {}) => ({ hash: "abc1234x", shortHash: "abc1234", rowId: "main", x: 300, y: 60, label: "v97", ver: "97", project: "", onMain: true, notLive: 4, ...over });
const markers = (over: Partial<GasMarkers> = {}): GasMarkers => ({ marks: [mark()], zone: { x: 300, x1: 500, notLive: 4 }, noMatch: [], ...over });
const newSvg = () => document.createElementNS(NS, "svg") as SVGSVGElement;

describe("drawGasZone", () => {
  it("draws a bracket under main from the live marker to the newest commit, with its count, and no stripes", () => {
    const svg = newSvg();
    drawGasZone(svg, markers(), b);
    const path = svg.querySelector("g.cd-gas-zone path.cd-gas-zone-bracket")!;
    expect(path.getAttribute("d")).toContain("M300 ");
    expect(path.getAttribute("d")).toContain("H500");
    expect(svg.querySelector("g.cd-gas-zone text")!.textContent).toBe("4 commits not live");
    expect(svg.querySelector("pattern")).toBeNull();
    expect(svg.querySelector("rect")).toBeNull();
  });
  it("sits on main's own row, never down through the branch rows", () => {
    const svg = newSvg();
    drawGasZone(svg, markers(), b);
    const d = svg.querySelector("path.cd-gas-zone-bracket")!.getAttribute("d")!;
    const ys = [...d.matchAll(/[MV]\S*? (\d+)|v(\d+)/g)];
    expect(ys.length).toBeGreaterThan(0);
    const labelY = Number(svg.querySelector("text.cd-gas-zone-text")!.getAttribute("y"));
    expect(labelY).toBeLessThan(b.mainY + 40);
  });
  it("says 'commit' for one", () => {
    const svg = newSvg();
    drawGasZone(svg, markers({ zone: { x: 300, x1: 500, notLive: 1 } }), b);
    expect(svg.querySelector("g.cd-gas-zone text")!.textContent).toBe("1 commit not live");
  });
  it("draws nothing without a zone, or when the zone starts past the right edge", () => {
    const a = newSvg();
    drawGasZone(a, markers({ zone: null }), b);
    expect(a.querySelector(".cd-gas-zone")).toBeNull();
    const c = newSvg();
    drawGasZone(c, markers({ zone: { x: 900, x1: 950, notLive: 2 } }), b);
    expect(c.querySelector(".cd-gas-zone")).toBeNull();
  });
  it("clamps a zone that starts left of the visible area", () => {
    const svg = newSvg();
    drawGasZone(svg, markers({ zone: { x: 10, x1: 500, notLive: 2 } }), b);
    expect(svg.querySelector("path.cd-gas-zone-bracket")!.getAttribute("d")).toContain("M100 ");
  });
});

describe("drawGasMarks", () => {
  it("draws a short stem to main, a ring and a LIVE pill for a mark", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers(), b);
    const g = svg.querySelector("g.cd-gas-marks")!;
    const stem = g.querySelector("line.cd-gas-line")!;
    expect(stem.getAttribute("x1")).toBe("300");
    expect(Number(stem.getAttribute("y2"))).toBeLessThanOrEqual(b.mainY);
    expect(g.querySelector("circle.cd-gas-ring")!.getAttribute("cy")).toBe("60");
    expect(g.querySelector("text.cd-gas-pill-text")!.textContent).toBe("LIVE v97");
  });
  it("labels @HEAD as 'pushed' without LIVE", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers({ marks: [mark({ ver: "HEAD", label: "pushed" })] }), b);
    expect(svg.querySelector("text.cd-gas-pill-text")!.textContent).toBe("pushed");
  });
  it("one pill 'LIVE ×4' when four apps share a commit, with the apps in the tooltip", () => {
    const svg = newSvg();
    const four = ["fan", "parent", "student", "tryout"].map((p, i) => mark({ project: p, label: `v${i} · ${p}`, ver: String(i) }));
    drawGasMarks(svg, markers({ marks: four }), b);
    expect(svg.querySelectorAll("text.cd-gas-pill-text")).toHaveLength(1);
    expect(svg.querySelector("text.cd-gas-pill-text")!.textContent).toBe("LIVE ×4");
    expect(svg.querySelector("title")!.textContent).toContain("parent");
    expect(svg.querySelectorAll("circle.cd-gas-ring")).toHaveLength(1);
  });
  it("does not add a 'pushed' pill for an app whose pushed code is the same commit as its live version", () => {
    const svg = newSvg();
    const marks = [mark({ project: "fan", ver: "42", label: "v42 · fan" }), mark({ project: "fan", ver: "HEAD", label: "pushed · fan" })];
    drawGasMarks(svg, markers({ marks }), b);
    expect(svg.querySelector("text.cd-gas-pill-text")!.textContent).toBe("LIVE v42 · fan");
  });
  it("keeps a lone pushed pill when no numbered version of that app is on the commit", () => {
    const svg = newSvg();
    const marks = [mark({ project: "fan", ver: "42", label: "v42 · fan" }), mark({ project: "parent", ver: "HEAD", label: "pushed · parent" })];
    drawGasMarks(svg, markers({ marks }), b);
    expect(svg.querySelector("text.cd-gas-pill-text")!.textContent).toBe("LIVE v42 · fan · pushed · parent");
  });
  it("puts pills of nearby commits on different rows so they never overprint", () => {
    const svg = newSvg();
    const marks = [mark({ hash: "h1", x: 300 }), mark({ hash: "h2", x: 340 }), mark({ hash: "h3", x: 600 })];
    drawGasMarks(svg, markers({ marks }), b);
    const ys = [...svg.querySelectorAll("rect.cd-gas-pill")].map((r) => r.getAttribute("y"));
    expect(ys[0]).not.toBe(ys[1]);
    expect(ys[2]).toBe(ys[0]);
  });
  it("skips marks outside the visible area", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers({ marks: [mark({ x: 50 }), mark({ x: 900 })] }), b);
    expect(svg.querySelectorAll("circle.cd-gas-ring")).toHaveLength(0);
  });
  it("draws nothing for versions that match no commit; the chips under the graph say so", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers({ marks: [], zone: null, noMatch: [{ label: "v7", ver: "7", differing: ["Code.js"] }] }), b);
    expect(svg.querySelector("g.cd-gas-marks")).toBeNull();
    expect(svg.querySelector("circle")).toBeNull();
  });
  it("inserts before the pinned left column so it never paints over it", () => {
    const svg = newSvg();
    const left = document.createElementNS(NS, "g");
    left.setAttribute("class", "cd-ledger-left");
    svg.appendChild(left);
    drawGasMarks(svg, markers(), b);
    expect(svg.lastElementChild).toBe(left);
    expect(left.previousElementSibling!.getAttribute("class")).toBe("cd-gas-marks");
  });
});
