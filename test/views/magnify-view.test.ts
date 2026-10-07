import { describe, it, expect } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import { commit, modelFor } from "../graph/track-fixtures";

function mount() {
  const commits = [
    commit("c1", [], "2026-01-01T00:00:00Z"),
    commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
    commit("f1", ["c2"], "2026-01-02T12:00:00Z"),
    commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
    commit("m4", ["c3", "f1"], "2026-01-04T00:00:00Z"),
  ];
  const tips = [{ name: "main", tipHash: "m4" }, { name: "f", tipHash: "f1" }];
  const container = document.createElement("div");
  document.body.appendChild(container);
  renderRepoDetail(
    container,
    { repoName: "r", repoPath: "/r", graph: modelFor(commits, tips, tips).graph, originHash: null, ahead: 0, fileTree: [], now: Date.parse("2026-01-10T00:00:00Z") },
    { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
  );
  return container;
}

// happy-dom's WheelEvent constructor drops modifier keys and the pointer position, so they are set after construction.
function wheel(deltaY: number, mods: { metaKey?: boolean; ctrlKey?: boolean } = {}, deltaX = 0): WheelEvent {
  const event = new WheelEvent("wheel", { deltaY, deltaX, cancelable: true });
  for (const [key, value] of Object.entries({ clientX: 300, clientY: 80, ...mods })) Object.defineProperty(event, key, { value, configurable: true });
  return event;
}
const svgOf = (c: Element) => c.querySelector<SVGSVGElement>(".cd-graph-canvas svg")!;
const size = (c: Element) => [Number(svgOf(c).getAttribute("width")), Number(svgOf(c).getAttribute("height"))];
const bar = (c: Element) => c.querySelector<HTMLElement>(".cd-magnify-bar")!;
const rulerLabels = (c: Element) => [...c.querySelectorAll(".cd-ruler-label")].map((l) => l.textContent).join("|");
const press = (el: Element, key: string, mods: { metaKey?: boolean; ctrlKey?: boolean } = {}) =>
  el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...mods }));

describe("magnify", () => {
  it("starts at 1x with the bar hidden", () => {
    const c = mount();
    expect(bar(c).hidden).toBe(true);
    expect(c.querySelector(".cd-graph-canvas")!.classList.contains("cd-magnified")).toBe(false);
  });

  it("Cmd + scroll up scales the drawing, not the time range", () => {
    const c = mount();
    const [w, h] = size(c);
    const viewBox = svgOf(c).getAttribute("viewBox");
    const labels = rulerLabels(c);
    const event = wheel(-100, { metaKey: true });
    svgOf(c).dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(size(c)).toEqual([w * 2, h * 2]);
    expect(svgOf(c).getAttribute("viewBox")).toBe(viewBox);
    expect(rulerLabels(c)).toBe(labels);
    expect(bar(c).hidden).toBe(false);
    expect(bar(c).textContent).toContain("200%");
    expect(c.querySelector(".cd-graph-canvas")!.classList.contains("cd-magnified")).toBe(true);
  });

  it("Cmd + scroll down never goes below 1x", () => {
    const c = mount();
    const [w, h] = size(c);
    svgOf(c).dispatchEvent(wheel(500, { metaKey: true }));
    expect(size(c)).toEqual([w, h]);
    expect(bar(c).hidden).toBe(true);
  });

  it("Ctrl + scroll still zooms time and does not magnify", () => {
    const c = mount();
    const [w, h] = size(c);
    const labels = rulerLabels(c);
    svgOf(c).dispatchEvent(wheel(-100, { ctrlKey: true }));
    expect(size(c)).toEqual([w, h]);
    expect(rulerLabels(c)).not.toBe(labels);
  });

  it("Cmd+0 and the reset button go back to 1x", () => {
    const c = mount();
    const [w, h] = size(c);
    svgOf(c).dispatchEvent(wheel(-100, { metaKey: true }));
    press(c.querySelector(".cd-graph-canvas")!, "0", { metaKey: true });
    expect(size(c)).toEqual([w, h]);
    expect(bar(c).hidden).toBe(true);

    svgOf(c).dispatchEvent(wheel(-100, { metaKey: true }));
    c.querySelector<HTMLButtonElement>(".cd-magnify-reset")!.click();
    expect(size(c)).toEqual([w, h]);
    expect(bar(c).hidden).toBe(true);
  });

  it("while magnified, plain scroll moves around the drawing instead of panning time", () => {
    const c = mount();
    svgOf(c).dispatchEvent(wheel(-100, { metaKey: true }));
    const labels = rulerLabels(c);
    const event = wheel(0, {}, 120);
    svgOf(c).dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(rulerLabels(c)).toBe(labels);
  });

  it("at 1x plain scroll still pans time", () => {
    const c = mount();
    svgOf(c).dispatchEvent(wheel(-50, { ctrlKey: true })); // halve the visible range first so there is room to pan
    const labels = rulerLabels(c);
    svgOf(c).dispatchEvent(wheel(0, {}, 300));
    expect(rulerLabels(c)).not.toBe(labels);
  });

  it("the left columns stay normal size and pinned: counter-scaled, with their rows stretched to match", () => {
    const c = mount();
    const hit = () => Number(c.querySelector("g.cd-ledger-left rect.cd-ledger-hit")!.getAttribute("height"));
    const before = hit();
    expect(c.querySelector("g.cd-ledger-left")!.getAttribute("transform")).toBeNull();
    svgOf(c).dispatchEvent(wheel(-100, { metaKey: true }));
    const left = c.querySelector("g.cd-ledger-left")!;
    expect(left.getAttribute("transform")).toMatch(/scale\(0\.5\)$/);
    expect(hit()).toBe(before * 2);
  });

  it("pins the right columns as well as the left ones while magnified", () => {
    const c = mount();
    expect(c.querySelector("g.cd-ledger-right")!.getAttribute("transform")).toBeNull();
    svgOf(c).dispatchEvent(wheel(-100, { metaKey: true }));
    expect(c.querySelector("g.cd-ledger-right")!.getAttribute("transform")).toMatch(/^translate\(.+\) scale\(0\.5\)$/);
    expect(c.querySelector("g.cd-ledger-left")!.getAttribute("transform")).toMatch(/^translate\(.+\) scale\(0\.5\)$/);
  });
});
