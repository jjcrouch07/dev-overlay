import { describe, it, expect } from "vitest";
import { renderRepoDetail, type RepoDetailData } from "../../src/views/repo-detail-render";
import { commit, modelFor, talonShaped } from "../graph/track-fixtures";

const callbacks = { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c: string) => c };
function render(data: Partial<RepoDetailData> & Pick<RepoDetailData, "graph">): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  renderRepoDetail(container, { repoName: "r", repoPath: "/r", originHash: null, ahead: 0, fileTree: [], now: Date.parse("2026-09-30T00:00:00Z"), ...data }, callbacks);
  (container.querySelector(".cd-zoom-reset") as HTMLElement).click(); // these tests are about the whole history; the page opens on a week
  return container;
}
const talon = () => {
  const t = talonShaped();
  return modelFor(t.commits, t.localTips, t.remoteTips).graph;
};

describe("the tracks graph in the page", () => {
  it("draws main's two strands, and a ledger row for main, each branch with commits, and each name", () => {
    const c = render({ graph: talon() });
    // only main keeps strands (GitHub's and your machine's); every other branch is a ledger row with a bar
    expect(c.querySelectorAll("path.cd-strand:not(.cd-strand-stale)")).toHaveLength(2);
    // main, newest, the alias pair, standings, tryout, and the two names on main commits
    expect(c.querySelectorAll("g.cd-ledger-leftrow")).toHaveLength(7);
  });

  it("draws the vertical newest-commit line and no sync bands, bubbles or view switch", () => {
    const c = render({ graph: talon() });
    expect(c.querySelector(".cd-newest-line")).not.toBeNull();
    for (const gone of [".cd-sync-zone", ".cd-capsule", ".cd-view-switch", ".cd-newest-local", ".cd-cluster-popup"]) {
      expect(c.querySelector(gone)).toBeNull();
    }
  });

  it("draws bars, not ticks, on main's row at the whole-timeline zoom", () => {
    const c = render({ graph: talon() });
    expect(c.querySelectorAll('g.cd-tick[data-lane="0"]').length).toBeGreaterThan(0);
    // ticks are 1.5px wide; far out the marks are still wider bars
    const widths = [...c.querySelectorAll<SVGLineElement>('g.cd-tick[data-lane="0"] line')].map((l) => l.style.getPropertyValue("stroke-width"));
    expect(widths.length).toBeGreaterThan(0);
    expect(widths.every((w) => w !== "1.5")).toBe(true);
  });

  it("draws ticks once zoomed in on a short history", () => {
    const commits = [commit("c1", [], "2026-09-28T00:00:00Z"), commit("c2", ["c1"], "2026-09-29T00:00:00Z")];
    const tips = [{ name: "main", tipHash: "c2" }];
    const c = render({ graph: modelFor(commits, tips, tips).graph });
    expect(c.querySelectorAll("g.cd-tick")).toHaveLength(2);
  });

  it("draws a one-commit repo without throwing and without NaN", () => {
    const commits = [commit("c1", [], "2026-09-29T00:00:00Z")];
    const tips = [{ name: "main", tipHash: "c1" }];
    const c = render({ graph: modelFor(commits, tips, tips).graph });
    expect(c.querySelector("svg")!.outerHTML).not.toContain("NaN");
  });

  it("draws a hand-built graph that carries no track model", () => {
    const c = render({
      graph: {
        lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
        commits: [{ hash: "a", message: "a", authorDate: "2026-09-28T00:00:00Z", lane: 0, x: 0, isMerge: false }],
      },
    });
    expect(c.querySelectorAll("path.cd-strand")).toHaveLength(1);
  });

  it("draws no GitHub strands and no newest line without a GitHub copy of the trunk", () => {
    const commits = [commit("c1", [], "2026-09-28T00:00:00Z"), commit("c2", ["c1"], "2026-09-29T00:00:00Z")];
    const c = render({ graph: modelFor(commits, [{ name: "main", tipHash: "c2" }], []).graph });
    expect(c.querySelector(".cd-strand-github")).toBeNull();
    expect(c.querySelector(".cd-newest-line")).toBeNull();
    expect(c.querySelector("g.cd-ledger-left")!.textContent).not.toMatch(/github/i);
  });

  it("keeps the first strand clear of the left columns", () => {
    const c = render({ graph: talon() });
    const leftWidth = Number(c.querySelector("g.cd-ledger-left rect.cd-ledger-bg")!.getAttribute("width"));
    const firstStrandX = Number(c.querySelector("path.cd-strand")!.getAttribute("d")!.split(" ")[1]);
    expect(firstStrandX).toBeGreaterThanOrEqual(leftWidth);
  });
});
