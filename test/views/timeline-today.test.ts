// test/views/timeline-today.test.ts
import { describe, it, expect } from "vitest";
import { renderRepoDetail, repoDetailRenderKey } from "../../src/views/repo-detail-render";
import type { CommitGraph, RepoDetailData } from "../../src/views/repo-detail-render";

const graph: CommitGraph = {
  lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
  commits: [
    { hash: "a", message: "first", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
    { hash: "b", message: "last", authorDate: "2026-01-10T00:00:00Z", lane: 0, x: 1, isMerge: false },
  ],
};
const deps = {
  onStartClaudeCode: () => {},
  loadFileContent: async () => ({ isBinary: false as const, content: "" }),
  highlight: (c: string) => c,
};
const base: RepoDetailData = { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [] };

function render(now?: number): HTMLElement {
  const c = document.createElement("div");
  renderRepoDetail(c, { ...base, now }, deps);
  (c.querySelector(".cd-zoom-reset") as HTMLElement).click(); // these tests are about the whole history; the page opens on a week
  return c;
}
// The trunk's line runs from its first commit to its last: "M x0 y L x1 y".
const lastCommitX = (c: HTMLElement) => Number(c.querySelector("path.cd-strand")!.getAttribute("d")!.split(" ")[4]);

describe("the timeline ends today", () => {
  it("leaves a gap after the last commit when today is later", () => {
    const quiet = render(Date.parse("2026-03-01T00:00:00Z"));
    const noNow = render();
    // With today well after the last commit, the last commit is no longer at the right edge.
    expect(lastCommitX(quiet)).toBeLessThan(lastCommitX(noNow));
  });

  it("shows today's date as the end of the date filter", () => {
    const c = render(Date.parse("2026-03-01T12:00:00Z"));
    const dates = Array.from(c.querySelectorAll("input[type='date']")) as HTMLInputElement[];
    expect(dates.length).toBeGreaterThan(1);
    expect(dates[dates.length - 1].value).toBe("2026-03-01");
  });

  it("marks today with the now line", () => {
    const c = render(Date.parse("2026-03-01T00:00:00Z"));
    expect(c.querySelector(".cd-now-line, .cd-now-label")).not.toBeNull();
  });
});

describe("render key and the day", () => {
  it("changes when the day changes, so a view left open overnight redraws", () => {
    const a = repoDetailRenderKey({ ...base, now: Date.parse("2026-03-01T10:00:00") });
    const b = repoDetailRenderKey({ ...base, now: Date.parse("2026-03-02T10:00:00") });
    expect(a).not.toBe(b);
  });

  it("does not change within the same day (so the 15s poll doesn't redraw)", () => {
    const a = repoDetailRenderKey({ ...base, now: Date.parse("2026-03-01T10:00:00") });
    const b = repoDetailRenderKey({ ...base, now: Date.parse("2026-03-01T10:00:15") });
    expect(a).toBe(b);
  });
});
