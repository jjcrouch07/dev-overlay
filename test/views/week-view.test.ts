import { describe, it, expect } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import type { CommitGraph } from "../../src/views/repo-detail-render";

const graph: CommitGraph = {
  lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
  commits: [
    { hash: "a", message: "first", authorDate: "2026-01-01T12:00:00", lane: 0, x: 0, isMerge: false }, // Thu, week of Dec 29
    { hash: "b", message: "second", authorDate: "2026-01-10T12:00:00", lane: 0, x: 1, isMerge: false }, // Sat, week of Jan 5
    { hash: "c", message: "third", authorDate: "2026-01-20T12:00:00", lane: 0, x: 2, isMerge: false }, // Tue, week of Jan 19
  ],
};
const deps = { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false as const, content: "" }), highlight: (c: string) => c };

function render(now: number): HTMLElement {
  const c = document.createElement("div");
  renderRepoDetail(c, { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [], now }, deps);
  return c;
}
const shown = (c: HTMLElement) => ["a", "b", "c"].filter((h) => c.querySelector(`g.cd-tick[data-hash='${h}']`));
const click = (c: HTMLElement, cls: string) => (c.querySelector(cls) as HTMLElement).click();

describe("the week views", () => {
  it("opens on this week when it has commits", () => {
    expect(shown(render(new Date(2026, 0, 21).getTime()))).toEqual(["c"]);
  });

  it("opens on the week of the newest commit when this week is empty", () => {
    expect(shown(render(new Date(2026, 1, 20).getTime()))).toEqual(["c"]);
  });

  it("Full shows the whole history", () => {
    const c = render(new Date(2026, 1, 20).getTime());
    click(c, ".cd-zoom-reset");
    expect(shown(c).length).toBeGreaterThan(1);
  });

  it("Last commit jumps back to the newest commit's week from anywhere", () => {
    const c = render(new Date(2026, 1, 20).getTime());
    click(c, ".cd-zoom-reset");
    click(c, ".cd-zoom-last-commit");
    expect(shown(c)).toEqual(["c"]);
  });

  it("Today jumps to today, even when it is empty", () => {
    const c = render(new Date(2026, 1, 20).getTime());
    click(c, ".cd-zoom-today");
    expect(shown(c)).toEqual([]);
  });

  it("Today is tighter than a week: yesterday's commit is in this week but not in today", () => {
    const c = render(new Date(2026, 0, 21, 12).getTime()); // the day after c
    expect(shown(c)).toEqual(["c"]); // opens on the week
    click(c, ".cd-zoom-today");
    expect(shown(c)).toEqual([]);
  });

  it("this week starts on Monday, not seven days back: Tuesday's view leaves out last Sunday's commit", () => {
    const g2: CommitGraph = { ...graph, commits: [
      { hash: "a", message: "sun", authorDate: "2026-01-18T12:00:00", lane: 0, x: 0, isMerge: false }, // Sunday
      { hash: "c", message: "tue", authorDate: "2026-01-20T12:00:00", lane: 0, x: 1, isMerge: false }, // Tuesday
    ] };
    const c = document.createElement("div");
    renderRepoDetail(c, { repoName: "r", repoPath: "/r", graph: g2, originHash: null, ahead: 0, fileTree: [], now: new Date(2026, 0, 20, 18).getTime() }, deps);
    expect(shown(c)).toEqual(["c"]);
  });
});
