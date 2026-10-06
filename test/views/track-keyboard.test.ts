import { describe, it, expect } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import { commit, modelFor } from "../graph/track-fixtures";

function mount() {
  const commits = [
    commit("c1", [], "2026-09-27T00:00:00Z"),
    commit("c2", ["c1"], "2026-09-28T00:00:00Z"),
    commit("c3", ["c2"], "2026-09-29T00:00:00Z"),
  ];
  const tips = [{ name: "main", tipHash: "c3" }];
  const container = document.createElement("div");
  document.body.appendChild(container);
  renderRepoDetail(
    container,
    { repoName: "r", repoPath: "/r", graph: modelFor(commits, tips, tips).graph, originHash: null, ahead: 0, fileTree: [], now: Date.parse("2026-09-30T00:00:00Z") },
    { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
  );
  return container;
}
const press = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));

describe("graph keyboard", () => {
  it("the graph canvas is focusable and named", () => {
    const canvas = mount().querySelector(".cd-graph-canvas")!;
    expect(canvas.getAttribute("tabindex")).toBe("0");
    expect(canvas.getAttribute("aria-label")).toMatch(/commit graph/i);
  });

  it("arrow keys step through commits and mark the focused tick", () => {
    const c = mount();
    const canvas = c.querySelector(".cd-graph-canvas")!;
    press(canvas, "ArrowLeft");
    expect(c.querySelector("g.cd-tick-focus")!.getAttribute("data-hash")).toBe("c3");
    press(canvas, "ArrowLeft");
    expect(c.querySelector("g.cd-tick-focus")!.getAttribute("data-hash")).toBe("c2");
  });

  it("+ zooms in and - zooms back out", () => {
    const c = mount();
    const canvas = c.querySelector(".cd-graph-canvas")!;
    const labels = () => Array.from(c.querySelectorAll(".cd-ruler-label")).map((l) => l.textContent).join("|");
    const before = labels();
    press(canvas, "+");
    press(canvas, "+");
    const zoomedIn = labels();
    expect(zoomedIn).not.toBe(before);
    press(canvas, "-");
    expect(labels()).not.toBe(zoomedIn); // one step out widens the range again
    for (let i = 0; i < 4; i++) press(canvas, "-"); // zooming out stops at the full history
    expect(labels()).toBe(before);
  });

  it("zoomed out, an arrow key brings the commit into view with a visible focus ring instead of doing nothing", () => {
    // 200 days of history: far below the zoom where ticks are drawn
    const commits = [commit("a", [], "2026-01-01T00:00:00Z"), commit("b", ["a"], "2026-07-19T00:00:00Z")];
    const tips = [{ name: "main", tipHash: "b" }];
    const c = document.createElement("div");
    document.body.appendChild(c);
    renderRepoDetail(
      c,
      { repoName: "r", repoPath: "/r", graph: modelFor(commits, tips, tips).graph, originHash: null, ahead: 0, fileTree: [], now: Date.parse("2026-07-20T00:00:00Z") },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (x) => x }
    );
    expect(c.querySelector("g.cd-tick-focus")).toBeNull(); // far out the commits are bars, so there is no tick to ring yet
    const canvas = c.querySelector(".cd-graph-canvas")!;
    press(canvas, "ArrowLeft");
    expect(c.querySelector("g.cd-tick-focus")!.getAttribute("data-hash")).toBe("b");
    expect(canvas.getAttribute("aria-description")).toContain("b");
  });

  it("ignores keys it does not own", () => {
    const c = mount();
    press(c.querySelector(".cd-graph-canvas")!, "a");
    expect(c.querySelector("g.cd-tick-focus")).toBeNull();
  });
});
