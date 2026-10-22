import { describe, it, expect } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import type { CommitGraph, RepoDetailCallbacks, RepoDetailData } from "../../src/views/repo-detail-render";

const graph: CommitGraph = {
  lanes: [{ index: 0, branchName: "Development", merged: true, branchPointHash: null, mergeCommitHash: null }],
  commits: [{ hash: "a", message: "first", authorDate: "2026-01-01T12:00:00", lane: 0, x: 0, isMerge: false }],
};
const deps: RepoDetailCallbacks = { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false as const, content: "" }), highlight: (c: string) => c };
const base: RepoDetailData = { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [] };

const select = (c: HTMLElement) => c.querySelector(".cd-detail-header .cd-trunk-select") as HTMLSelectElement | null;
function render(data: Partial<RepoDetailData>, callbacks: Partial<RepoDetailCallbacks> = {}): HTMLElement {
  const c = document.createElement("div");
  renderRepoDetail(c, { ...base, ...data }, { ...deps, ...callbacks });
  return c;
}

describe("the trunk picker", () => {
  it("is not drawn when the view gives no trunk choices", () => {
    expect(select(render({}))).toBeNull();
  });

  it("lists the branches and shows the current trunk", () => {
    const s = select(render({ trunk: { current: "Development", options: ["Development", "main", "User_Input"] } }, { onChangeTrunk: () => {} }))!;
    const values = [...s.options].map((o) => o.value);
    expect(values).toEqual(["", "Development", "main", "User_Input"]);
    expect(s.value).toBe("Development");
  });

  it("says Automatic is a choice and tells which branch it picked", () => {
    const s = select(render({ trunk: { current: "main", options: ["main", "dev"], chosen: false } }, { onChangeTrunk: () => {} }))!;
    expect(s.value).toBe("");
    expect(s.options[0].textContent).toContain("main");
  });

  it("reports the branch picked", () => {
    const picked: Array<string | null> = [];
    const s = select(render({ trunk: { current: "main", options: ["main", "Development"], chosen: true } }, { onChangeTrunk: (b) => picked.push(b) }))!;
    s.value = "Development";
    s.dispatchEvent(new Event("change"));
    expect(picked).toEqual(["Development"]);
  });

  it("reports null when Automatic is picked", () => {
    const picked: Array<string | null> = [];
    const s = select(render({ trunk: { current: "Development", options: ["main", "Development"], chosen: true } }, { onChangeTrunk: (b) => picked.push(b) }))!;
    s.value = "";
    s.dispatchEvent(new Event("change"));
    expect(picked).toEqual([null]);
  });

  it("is disabled while the choice is being applied", () => {
    let calls = 0;
    const s = select(render({ trunk: { current: "main", options: ["main", "Development"], chosen: true } }, { onChangeTrunk: () => { calls++; } }))!;
    s.value = "Development";
    s.dispatchEvent(new Event("change"));
    expect(s.disabled).toBe(true);
    s.dispatchEvent(new Event("change"));
    expect(calls).toBe(1);
  });
});
