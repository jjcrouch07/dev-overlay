import { describe, it, expect } from "vitest";
import { drawGasZone, drawGasMarks, type GasBounds } from "../../src/views/gas-draw";
import type { GasMarkers } from "../../src/graph/gas-markers";

const NS = "http://www.w3.org/2000/svg";
const b: GasBounds = { top: 40, bottom: 200, left: 100, right: 700, headerY: 20, mainY: 60 };
const mark = (over = {}) => ({ hash: "abc1234x", shortHash: "abc1234", rowId: "main", x: 300, y: 60, label: "v97", ver: "97", onMain: true, notLive: 4, ...over });
const markers = (over: Partial<GasMarkers> = {}): GasMarkers => ({ marks: [mark()], zone: { x: 300, notLive: 4 }, noMatch: [], ...over });
const newSvg = () => document.createElementNS(NS, "svg") as SVGSVGElement;

describe("drawGasZone", () => {
  it("draws a hatched zone from the marker to the right edge with its count", () => {
    const svg = newSvg();
    drawGasZone(svg, markers(), b);
    const rect = svg.querySelector("g.cd-gas-zone rect.cd-gas-zone-fill")!;
    expect(rect.getAttribute("x")).toBe("300");
    expect(rect.getAttribute("width")).toBe("400");
    expect(svg.querySelector("g.cd-gas-zone text")!.textContent).toBe("4 commits not live");
  });
  it("says 'commit' for one", () => {
    const svg = newSvg();
    drawGasZone(svg, markers({ zone: { x: 300, notLive: 1 } }), b);
    expect(svg.querySelector("g.cd-gas-zone text")!.textContent).toBe("1 commit not live");
  });
  it("draws nothing without a zone, or when the zone starts past the right edge", () => {
    const a = newSvg();
    drawGasZone(a, markers({ zone: null }), b);
    expect(a.querySelector(".cd-gas-zone")).toBeNull();
    const c = newSvg();
    drawGasZone(c, markers({ zone: { x: 900, notLive: 2 } }), b);
    expect(c.querySelector(".cd-gas-zone")).toBeNull();
  });
  it("gives each zone its own hatch pattern id, so two open tabs never share one", () => {
    const a = newSvg();
    const c = newSvg();
    drawGasZone(a, markers(), b);
    drawGasZone(c, markers(), b);
    const idA = a.querySelector("pattern")!.getAttribute("id")!;
    const idC = c.querySelector("pattern")!.getAttribute("id")!;
    expect(idA).not.toBe(idC);
    expect(a.querySelector("rect.cd-gas-zone-fill")!.getAttribute("fill")).toBe(`url(#${idA})`);
  });
  it("clamps a zone that starts left of the visible area", () => {
    const svg = newSvg();
    drawGasZone(svg, markers({ zone: { x: 10, notLive: 2 } }), b);
    expect(svg.querySelector("rect.cd-gas-zone-fill")!.getAttribute("x")).toBe("100");
  });
});

describe("drawGasMarks", () => {
  it("draws a line, a ring and a LIVE pill for a mark", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers(), b);
    const g = svg.querySelector("g.cd-gas-marks")!;
    expect(g.querySelector("line.cd-gas-line")!.getAttribute("x1")).toBe("300");
    expect(g.querySelector("circle.cd-gas-ring")!.getAttribute("cy")).toBe("60");
    expect(g.querySelector("text.cd-gas-pill-text")!.textContent).toBe("LIVE v97");
  });
  it("labels @HEAD as 'pushed' without LIVE", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers({ marks: [mark({ ver: "HEAD", label: "pushed" })] }), b);
    expect(svg.querySelector("text.cd-gas-pill-text")!.textContent).toBe("pushed");
  });
  it("draws one pill, not overlapping ones, when pushed code and a numbered version sit on the same commit", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers({ marks: [mark(), mark({ ver: "HEAD", label: "pushed" })] }), b);
    const pills = svg.querySelectorAll("text.cd-gas-pill-text");
    expect(pills).toHaveLength(1);
    expect(pills[0].textContent).toBe("LIVE v97 · pushed");
    expect(svg.querySelectorAll("circle.cd-gas-ring")).toHaveLength(1);
  });
  it("skips marks outside the visible area", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers({ marks: [mark({ x: 50 }), mark({ x: 900 })] }), b);
    expect(svg.querySelectorAll("circle.cd-gas-ring")).toHaveLength(0);
  });
  it("draws a dashed ? ring at the right edge for a version that matches no commit", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers({ marks: [], zone: null, noMatch: [{ label: "v7", ver: "7", differing: ["Code.js"] }] }), b);
    expect(svg.querySelector("circle.cd-gas-nomatch")).not.toBeNull();
    expect(svg.querySelector("text.cd-gas-nomatch-text")!.textContent).toBe("live v7 ≠ any commit");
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
