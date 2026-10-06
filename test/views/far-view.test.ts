import { describe, it, expect } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import { commit, modelFor } from "../graph/track-fixtures";

// 480 commits, one every 6 hours for 120 days: you have the first 240, GitHub has all 480. At the pane's
// width that is far below 30 px/day, with several commits in each bar.
function mount() {
  const start = Date.UTC(2026, 0, 1);
  const id = (n: number) => `c${String(n).padStart(3, "0")}`;
  const commits = Array.from({ length: 480 }, (_, i) =>
    commit(id(i + 1), i === 0 ? [] : [id(i)], new Date(start + i * 6 * 3_600_000).toISOString(), `message ${i + 1}`)
  );
  const container = document.createElement("div");
  document.body.appendChild(container);
  const graph = modelFor(commits, [{ name: "main", tipHash: id(240) }], [{ name: "main", tipHash: id(480) }]).graph;
  renderRepoDetail(
    container,
    { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [], now: start + 130 * 86_400_000 },
    { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
  );
  return container;
}
const hoverBar = (c: Element, selector: string) =>
  c.querySelector(selector)!.closest("g.cd-tick")!.querySelector(".cd-tick-hit")!.dispatchEvent(new MouseEvent("mouseenter", { clientX: 10, clientY: 10 }));
const tooltip = (c: Element) => c.querySelector<HTMLElement>(".cd-tooltip")!;

describe("far view in the page", () => {
  it("draws bars that stand for several commits", () => {
    const c = mount();
    const marks = c.querySelectorAll("g.cd-tick").length;
    expect(marks).toBeGreaterThan(0);
    expect(marks).toBeLessThan(480);
  });

  it("hovering a bar of commits only on GitHub says how many, when, and that you do not have them", () => {
    const c = mount();
    hoverBar(c, "line.cd-tick-strong");
    const words = tooltip(c).textContent!;
    expect(tooltip(c).hidden).toBe(false);
    expect(words).toMatch(/\d+ commits/);
    expect(words).toContain("only on GitHub");
    expect(words).toMatch(/message \d+/); // names the first few commits
  });

  it("hovering a bar of commits on both sides says so", () => {
    const c = mount();
    hoverBar(c, "line.cd-tick-up:not(.cd-tick-strong)");
    expect(tooltip(c).textContent).toContain("on both");
  });

  it("lists at most three commits and counts the rest", () => {
    const c = mount();
    hoverBar(c, "line.cd-tick-strong");
    const words = tooltip(c).textContent!;
    expect(words.match(/message \d+/g)!.length).toBeLessThanOrEqual(3);
    expect(words).toMatch(/\+ \d+ more/);
  });

  it("explains the bars in the legend under the graph while zoomed out", () => {
    const c = mount();
    const out = c.querySelector<HTMLElement>(".cd-legend-out")!;
    expect(out.hidden).toBe(false);
    expect(out.textContent!.toLowerCase()).toContain("bar");
  });
});
