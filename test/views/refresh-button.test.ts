import { describe, it, expect } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import type { CommitGraph, RepoDetailCallbacks } from "../../src/views/repo-detail-render";
import { createManualRefresh } from "../../src/views/manual-refresh";

const graph: CommitGraph = {
  lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
  commits: [{ hash: "a", message: "first", authorDate: "2026-01-01T12:00:00", lane: 0, x: 0, isMerge: false }],
};
const base: RepoDetailCallbacks = { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false as const, content: "" }), highlight: (c: string) => c };

function render(callbacks: RepoDetailCallbacks): HTMLElement {
  const c = document.createElement("div");
  renderRepoDetail(c, { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [], now: Date.UTC(2026, 0, 2) }, callbacks);
  return c;
}
const button = (c: HTMLElement) => c.querySelector(".cd-zoom-bar .cd-refresh") as HTMLButtonElement;
const gate = () => {
  let open!: () => void;
  const promise = new Promise<void>((r) => (open = r));
  return { promise, open };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("the refresh button", () => {
  it("is in the zoom bar and calls onRefresh once per click", () => {
    let calls = 0;
    const c = render({ ...base, onRefresh: async () => { calls++; } });
    button(c).click();
    expect(calls).toBe(1);
  });

  it("is not drawn when the view gives no onRefresh", () => {
    expect(button(render(base))).toBeNull();
  });

  it("is disabled with a spinner while refreshing, and ignores a second click", async () => {
    const g = gate();
    let calls = 0;
    const c = render({ ...base, onRefresh: () => { calls++; return g.promise; } });
    const b = button(c);
    b.click();
    expect(b.disabled).toBe(true);
    expect(b.classList.contains("cd-refreshing")).toBe(true);
    expect(b.getAttribute("aria-busy")).toBe("true");
    b.click();
    expect(calls).toBe(1);
    g.open();
    await tick();
    expect(b.disabled).toBe(false);
    expect(b.classList.contains("cd-refreshing")).toBe(false);
  });

  it("comes back to normal when the refresh throws", async () => {
    const c = render({ ...base, onRefresh: async () => { throw new Error("boom"); } });
    const b = button(c);
    b.click();
    await tick();
    expect(b.disabled).toBe(false);
  });
});

describe("manual refresh", () => {
  it("fetches origin and then refreshes, in that order", async () => {
    const order: string[] = [];
    const run = createManualRefresh({ fetchOrigin: async () => { order.push("fetch"); return true; }, refresh: async () => { order.push("refresh"); } });
    await run();
    expect(order).toEqual(["fetch", "refresh"]);
  });

  it("still refreshes locally when the fetch fails", async () => {
    let refreshed = false;
    const run = createManualRefresh({ fetchOrigin: async () => false, refresh: async () => { refreshed = true; } });
    await run();
    expect(refreshed).toBe(true);
  });

  it("ignores a second call while the first is running", async () => {
    const g = gate();
    let fetches = 0;
    const run = createManualRefresh({ fetchOrigin: async () => { fetches++; await g.promise; return true; }, refresh: async () => {} });
    const first = run();
    await run();
    g.open();
    await first;
    expect(fetches).toBe(1);
  });

  it("can run again after it finishes", async () => {
    let fetches = 0;
    const run = createManualRefresh({ fetchOrigin: async () => { fetches++; return true; }, refresh: async () => {} });
    await run();
    await run();
    expect(fetches).toBe(2);
  });
});
