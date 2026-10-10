import { describe, it, expect, vi } from "vitest";
import * as drawModule from "../../src/views/gas-draw";
import { drawGasMarks, markTip, type GasBounds } from "../../src/views/gas-draw";
import type { GasMarkers, GasMark } from "../../src/graph/gas-markers";

const NS = "http://www.w3.org/2000/svg";
const b: GasBounds = { top: 40, bottom: 200, left: 100, right: 700, headerY: 20, mainY: 60 };
const mark = (over: Partial<GasMark> = {}): GasMark => ({ hash: "abc1234x", shortHash: "abc1234", rowId: "main", x: 300, y: 60, label: "v97", ver: "97", project: "", onMain: true, notLive: 0, color: "#4f9df0", legacy: false, ...over });
const markers = (...marks: GasMark[]): GasMarkers => ({ marks: marks.length ? marks : [mark()], noMatch: [] });
const newSvg = () => document.createElementNS(NS, "svg") as SVGSVGElement;
const hover = () => ({ show: vi.fn(), hide: vi.fn() });
const opts = (over = {}) => ({ showLegacy: false, hover: hover(), ...over });
const dots = (svg: SVGSVGElement) => [...svg.querySelectorAll<SVGCircleElement>("circle.cd-gas-dot")];

describe("the old zone bracket", () => {
  it("is gone", () => {
    expect((drawModule as Record<string, unknown>).drawGasZone).toBeUndefined();
  });
});

describe("drawGasMarks", () => {
  it("draws a dot in the app's colour just above main, with a short stem down to the commit", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers(mark({ project: "fan", color: "#e377b5" })), b, opts());
    const [dot] = dots(svg);
    expect(dot.getAttribute("cx")).toBe("300");
    expect(Number(dot.getAttribute("cy"))).toBeLessThan(b.mainY);
    expect(dot.getAttribute("fill")).toBe("#e377b5");
    expect(dot.getAttribute("data-app")).toBe("fan");
    const stem = svg.querySelector("line.cd-gas-stem")!;
    expect(stem.getAttribute("x1")).toBe("300");
    expect(Number(stem.getAttribute("y2"))).toBeLessThanOrEqual(b.mainY);
  });
  it("draws no pills and no text", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers(), b, opts());
    expect(svg.querySelector(".cd-gas-pill")).toBeNull();
    expect(svg.querySelector("text")).toBeNull();
  });
  it("spreads apps that share a commit side by side, centred on it, one dot each", () => {
    const svg = newSvg();
    const four = ["fan", "parent", "student", "tryout"].map((p, i) => mark({ project: p, ver: String(i), color: `#00000${i}` }));
    drawGasMarks(svg, markers(...four), b, opts());
    const ds = dots(svg);
    expect(ds).toHaveLength(4);
    const xs = ds.map((d) => Number(d.getAttribute("cx")));
    expect(new Set(xs).size).toBe(4);
    expect(xs.reduce((a, c) => a + c, 0) / 4).toBeCloseTo(300);
    expect(new Set(ds.map((d) => d.getAttribute("cy"))).size).toBe(1);
  });
  it("draws a hollow diamond for pushed code that is not the live commit", () => {
    const svg = newSvg();
    const marks = [mark({ project: "chooser", ver: "9", hash: "live" }), mark({ project: "chooser", ver: "HEAD", label: "pushed", hash: "head", x: 500, color: "#e377b5" })];
    drawGasMarks(svg, markers(...marks), b, opts());
    const diamond = svg.querySelector("rect.cd-gas-pushed")!;
    expect(diamond.getAttribute("data-app")).toBe("chooser");
    expect(diamond.getAttribute("stroke")).toBe("#e377b5");
    expect(dots(svg)).toHaveLength(1);
  });
  it("draws nothing for pushed code that is the same commit as the app's live version", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers(mark({ project: "fan", ver: "42" }), mark({ project: "fan", ver: "HEAD" })), b, opts());
    expect(svg.querySelector("rect.cd-gas-pushed")).toBeNull();
    expect(dots(svg)).toHaveLength(1);
  });
  it("keeps pushed code of an app that is not live on that commit", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers(mark({ project: "fan", ver: "42" }), mark({ project: "parent", ver: "HEAD" })), b, opts());
    expect(svg.querySelectorAll("rect.cd-gas-pushed")).toHaveLength(1);
  });
  it("hides the legacy script unless asked, then draws it grey and dashed", () => {
    const hidden = newSvg();
    drawGasMarks(hidden, markers(mark({ legacy: true, color: "#7d8390" })), b, opts());
    expect(hidden.querySelector("g.cd-gas-marks")).toBeNull();
    const shown = newSvg();
    drawGasMarks(shown, markers(mark({ legacy: true, color: "#7d8390" })), b, opts({ showLegacy: true }));
    expect(dots(shown)[0].classList.contains("cd-gas-legacy")).toBe(true);
  });
  it("skips marks outside the visible area", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers(mark({ x: 50 }), mark({ x: 900 })), b, opts());
    expect(dots(svg)).toHaveLength(0);
  });
  it("draws nothing for versions that match no commit; the chips say so", () => {
    const svg = newSvg();
    drawGasMarks(svg, { marks: [], noMatch: [{ label: "v7", ver: "7", differing: ["Code.js"] }] }, b, opts());
    expect(svg.querySelector("g.cd-gas-marks")).toBeNull();
  });
  it("inserts before the pinned left column so it never paints over it", () => {
    const svg = newSvg();
    const left = document.createElementNS(NS, "g");
    left.setAttribute("class", "cd-ledger-left");
    svg.appendChild(left);
    drawGasMarks(svg, markers(), b, opts());
    expect(svg.lastElementChild).toBe(left);
    expect(left.previousElementSibling!.getAttribute("class")).toBe("cd-gas-marks");
  });
});

describe("hovering a dot", () => {
  const fire = (node: Element, type: string) => node.dispatchEvent(new MouseEvent(type, { clientX: 5, clientY: 6, bubbles: true }));
  it("shows what it is and hides again on leave", () => {
    const svg = newSvg();
    const h = hover();
    drawGasMarks(svg, markers(mark({ project: "chooser", ver: "9", relevant: 3, notLive: 9 })), b, { showLegacy: false, hover: h });
    const [dot] = dots(svg);
    fire(dot, "mouseenter");
    expect(h.show).toHaveBeenCalledWith(expect.any(MouseEvent), "chooser · v9 · 3 behind");
    fire(dot, "mouseleave");
    expect(h.hide).toHaveBeenCalled();
  });
  it("follows the pointer", () => {
    const svg = newSvg();
    const h = hover();
    drawGasMarks(svg, markers(), b, { showLegacy: false, hover: h });
    fire(dots(svg)[0], "mousemove");
    expect(h.show).toHaveBeenCalled();
  });
  it("dims every other app's marks while pointing at one, and restores them", () => {
    const svg = newSvg();
    drawGasMarks(svg, markers(mark({ project: "fan" }), mark({ project: "parent" })), b, opts());
    const [fan, parent] = dots(svg);
    fire(fan, "mouseenter");
    expect(parent.classList.contains("cd-gas-dim")).toBe(true);
    expect(fan.classList.contains("cd-gas-dim")).toBe(false);
    fire(fan, "mouseleave");
    expect(svg.querySelector(".cd-gas-dim")).toBeNull();
  });
});

describe("markTip", () => {
  it("up to date", () => {
    expect(markTip(mark({ project: "builder", ver: "144" }))).toBe("builder · v144 · up to date");
  });
  it("counts only commits that touched the app, else every commit on main", () => {
    expect(markTip(mark({ project: "fan", ver: "42", notLive: 6, relevant: 2 }))).toBe("fan · v42 · 2 behind");
    expect(markTip(mark({ project: "fan", ver: "42", notLive: 6 }))).toBe("fan · v42 · 6 behind");
    expect(markTip(mark({ project: "fan", ver: "42", notLive: 1 }))).toBe("fan · v42 · 1 behind");
  });
  it("names the root script", () => {
    expect(markTip(mark({ project: "", ver: "97", legacy: true }))).toBe("root script · v97 · up to date");
  });
  it("a commit on a branch", () => {
    expect(markTip(mark({ project: "door-automation", ver: "158", onMain: false, branchName: "backup-before-rebase-2026" }))).toBe("door-automation · v158 · on branch backup-before-rebase-2026");
    expect(markTip(mark({ project: "x", ver: "1", onMain: false }))).toBe("x · v1 · on a branch");
  });
  it("pushed code", () => {
    expect(markTip(mark({ project: "chooser", ver: "HEAD", label: "pushed" }))).toBe("chooser · pushed, not deployed");
  });
});
