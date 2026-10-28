// test/views/compaction.test.ts
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import type { CommitGraph } from "../../src/views/repo-detail-render";

const manyLanes: CommitGraph = {
  lanes: Array.from({ length: 8 }, (_, i) => ({
    index: i,
    branchName: `branch-${i}`,
    merged: i !== 0,
    branchPointHash: i === 0 ? null : "c0",
    mergeCommitHash: null,
  })),
  commits: Array.from({ length: 8 }, (_, i) => ({
    hash: `c${i}`,
    message: `c${i}`,
    authorDate: "2026-01-01T00:00:00Z",
    lane: i,
    x: 0,
    isMerge: false,
  })),
};
const deps = {
  onStartClaudeCode: () => {},
  loadFileContent: async () => ({ isBinary: false as const, content: "" }),
  highlight: (c: string) => c,
};
const base = { repoName: "r", repoPath: "/r", originHash: null, ahead: 0, fileTree: [] };

type Callback = () => void;
let observers: { callback: Callback; observed: Element[]; disconnected: boolean }[] = [];
class FakeResizeObserver {
  record: { callback: Callback; observed: Element[]; disconnected: boolean };
  constructor(callback: Callback) {
    this.record = { callback, observed: [], disconnected: false };
    observers.push(this.record);
  }
  observe(el: Element) { this.record.observed.push(el); }
  unobserve() {}
  disconnect() { this.record.disconnected = true; }
}

afterEach(() => {
  vi.unstubAllGlobals();
  observers = [];
});

function renderIn(container: HTMLElement): void {
  renderRepoDetail(container, { ...base, graph: manyLanes }, deps);
}
const setCanvasHeight = (c: HTMLElement, h: number) =>
  Object.defineProperty(c.querySelector(".cd-graph-canvas"), "clientHeight", { value: h, configurable: true });

describe("fitting the graph into the space that is there", () => {
  it("re-fits when the graph's area changes size, instead of only measuring once", () => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    const c = document.createElement("div");
    renderIn(c);
    const naturalHeight = Number((c.querySelector(".cd-graph-svg") as Element).getAttribute("height"));
    expect(observers).toHaveLength(1);
    expect(observers[0].observed).toContain(c.querySelector(".cd-graph-canvas"));

    setCanvasHeight(c, naturalHeight + 200); // the pane turned out bigger than first measured
    observers[0].callback();

    expect(Number((c.querySelector(".cd-graph-svg") as Element).getAttribute("height"))).toBeCloseTo(naturalHeight + 200, 5);
  });

  it("grows the graph's area to hold every branch row when the pane is too short, instead of clipping the rows below", () => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    const c = document.createElement("div");
    renderIn(c);
    const canvas = c.querySelector(".cd-graph-canvas") as HTMLElement;
    const svgHeight = Number((c.querySelector(".cd-graph-svg") as Element).getAttribute("height"));
    expect(svgHeight).toBeGreaterThan(100);
    expect(canvas.style.minHeight).toBe(`${svgHeight}px`); // pane height reads 0 here: shorter than the rows
    expect((c.querySelector(".cd-graph") as HTMLElement).style.minHeight).toBe("min-content");

    setCanvasHeight(c, svgHeight + 300); // a roomy pane: nothing to force
    observers[0].callback();
    expect(canvas.style.minHeight).toBe("");
    expect((c.querySelector(".cd-graph") as HTMLElement).style.minHeight).toBe("");
  });

  it("stops watching the old graph area when the view is drawn again", () => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    const c = document.createElement("div");
    renderIn(c);
    renderIn(c);
    expect(observers).toHaveLength(2);
    expect(observers[0].disconnected).toBe(true);
    expect(observers[1].disconnected).toBe(false);
  });

  it("still draws when the browser has no ResizeObserver", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    const c = document.createElement("div");
    expect(() => renderIn(c)).not.toThrow();
    expect(c.querySelectorAll("g.cd-ledger-leftrow").length).toBeGreaterThan(1);
  });
});
