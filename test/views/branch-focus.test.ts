import { describe, it, expect } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import { commit, modelFor } from "../graph/track-fixtures";

function mount() {
  const commits = [
    commit("c1", [], "2026-01-01T00:00:00Z"),
    commit("g1", ["c1"], "2026-01-01T12:00:00Z"),
    commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
    commit("f1", ["c2"], "2026-01-02T12:00:00Z", "add the form"),
    commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
    commit("m4", ["c3", "f1"], "2026-01-04T00:00:00Z"),
  ];
  const tips = [{ name: "main", tipHash: "m4" }, { name: "f", tipHash: "f1" }, { name: "g", tipHash: "g1" }];
  const container = document.createElement("div");
  document.body.appendChild(container);
  renderRepoDetail(
    container,
    { repoName: "r", repoPath: "/r", graph: modelFor(commits, tips, tips).graph, originHash: null, ahead: 0, fileTree: [], now: Date.parse("2026-01-10T00:00:00Z") },
    { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
  );
  return container;
}
const press = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
const bar = (c: Element) => c.querySelector<HTMLElement>(".cd-focus-bar")!;
const focusButtonFor = (c: Element, name: string) =>
  [...c.querySelectorAll<SVGGElement>(".cd-rail-row")].find((r) => r.getAttribute("data-branch") === name)!.querySelector("g.cd-rail-focus")!;
const rulerLabels = (c: Element) => [...c.querySelectorAll(".cd-ruler-label")].map((l) => l.textContent).join("|");

describe("branch focus", () => {
  it("starts out of focus: bar hidden, three rows", () => {
    const c = mount();
    expect(bar(c).hidden).toBe(true);
    expect(c.querySelectorAll("rect.cd-track-hit")).toHaveLength(3);
  });

  it("the rail button focuses that branch: bar shows its name, other rows collapse, a note says how many", () => {
    const c = mount();
    focusButtonFor(c, "f").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(bar(c).hidden).toBe(false);
    expect(bar(c).textContent).toContain("f");
    expect(c.querySelectorAll("rect.cd-track-hit")).toHaveLength(2);
    expect(c.querySelector("text.cd-focus-note")!.textContent).toBe("+ 1 more branch");
    expect(c.querySelector("g.cd-rail-focus")).toBeNull();
  });

  it("the close button and Escape leave focus and restore the zoom", () => {
    const c = mount();
    const canvas = c.querySelector(".cd-graph-canvas")!;
    press(canvas, "+"); // start from a zoom the user chose, not the default full view
    press(canvas, "+");
    const full = rulerLabels(c);
    press(canvas, "-");
    press(canvas, "-");
    expect(rulerLabels(c)).not.toBe(full);
    press(canvas, "+");
    press(canvas, "+");
    expect(rulerLabels(c)).toBe(full);
    const before = full;
    focusButtonFor(c, "f").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(rulerLabels(c)).not.toBe(before);
    press(canvas, "Escape");
    expect(bar(c).hidden).toBe(true);
    expect(c.querySelectorAll("rect.cd-track-hit")).toHaveLength(3);
    expect(rulerLabels(c)).toBe(before);

    focusButtonFor(c, "f").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    c.querySelector<HTMLButtonElement>(".cd-focus-close")!.click();
    expect(bar(c).hidden).toBe(true);
  });

  it("Escape and F do nothing when there is nothing to leave or focus", () => {
    const c = mount();
    const canvas = c.querySelector(".cd-graph-canvas")!;
    press(canvas, "Escape");
    press(canvas, "f");
    expect(bar(c).hidden).toBe(true);
  });

  it("F focuses the keyboard-selected branch", () => {
    const c = mount();
    const canvas = c.querySelector(".cd-graph-canvas")!;
    press(canvas, "ArrowLeft"); // selects a commit on the first (trunk) row
    press(canvas, "ArrowDown"); // moves to the next row
    press(canvas, "f");
    expect(bar(c).hidden).toBe(false);
    expect(c.querySelectorAll("rect.cd-track-hit").length).toBeLessThan(3);
  });

  it("while focused, Up and Down keep the focus and Left/Right step through its ticks", () => {
    const c = mount();
    const canvas = c.querySelector(".cd-graph-canvas")!;
    focusButtonFor(c, "f").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    press(canvas, "ArrowDown");
    expect(c.querySelectorAll("rect.cd-track-hit")).toHaveLength(2);
    press(canvas, "ArrowRight");
    expect(c.querySelector("g.cd-tick-focus")!.getAttribute("data-hash")).toBe("f1");
  });
});
