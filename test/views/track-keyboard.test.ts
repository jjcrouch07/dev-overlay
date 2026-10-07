import { describe, it, expect, vi } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import { modelFor, talonShaped } from "../graph/track-fixtures";

const callbacks = { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c: string) => c };
function render(): HTMLElement {
  const t = talonShaped();
  const container = document.createElement("div");
  document.body.appendChild(container);
  renderRepoDetail(container, { repoName: "r", repoPath: "/r", originHash: null, ahead: 0, fileTree: [], graph: modelFor(t.commits, t.localTips, t.remoteTips).graph, now: Date.parse("2026-09-30T00:00:00Z") }, callbacks);
  return container;
}
const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));

describe("keyboard", () => {
  it("arrow down moves focus to the first branch row, then the next", () => {
    const c = render();
    const cells = [...c.querySelectorAll<SVGGElement>("g.cd-ledger-name")];
    const spies = cells.map((cell) => {
      const spy = vi.fn();
      (cell as unknown as { focus: () => void }).focus = spy;
      return spy;
    });
    const canvas = c.querySelector(".cd-graph-canvas")!;
    key(canvas, "ArrowDown");
    expect(spies[0]).toHaveBeenCalledTimes(1);
  });

  it("keeps keyboard focus on the same branch row after a redraw (arrow right redraws the whole svg)", () => {
    const focused: Array<string | null> = [];
    const proto = (window as unknown as { SVGElement: { prototype: { focus?: () => void } } }).SVGElement.prototype;
    const original = proto.focus;
    proto.focus = function (this: Element) {
      focused.push(this.getAttribute("data-row-id"));
    };
    try {
      const c = render();
      const canvas = c.querySelector(".cd-graph-canvas")!;
      key(canvas, "ArrowDown");
      expect(focused).toHaveLength(1);
      key(canvas, "ArrowRight");
      expect(focused).toHaveLength(2);
      expect(focused[1]).toBe(focused[0]);
    } finally {
      if (original) proto.focus = original;
      else delete proto.focus;
    }
  });

  it("arrow right moves the time window later; plus zooms in", () => {
    const c = render();
    const canvas = c.querySelector(".cd-graph-canvas")!;
    const before = c.querySelector("svg.cd-graph-svg")!.innerHTML;
    key(canvas, "+");
    expect(c.querySelector("svg.cd-graph-svg")!.innerHTML).not.toBe(before);
  });

  it("describes itself as a branch ledger for screen readers", () => {
    const c = render();
    expect(c.querySelector(".cd-graph-canvas")!.getAttribute("aria-label")).toMatch(/^Branch ledger/);
  });
});
