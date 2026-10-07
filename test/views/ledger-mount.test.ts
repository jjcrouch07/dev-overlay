import { describe, it, expect } from "vitest";
import { renderRepoDetail, type RepoDetailData } from "../../src/views/repo-detail-render";
import { modelFor, talonShaped } from "../graph/track-fixtures";

const callbacks = { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c: string) => c };
function render(data: Partial<RepoDetailData> & Pick<RepoDetailData, "graph">): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  renderRepoDetail(container, { repoName: "r", repoPath: "/r", originHash: null, ahead: 0, fileTree: [], now: Date.parse("2026-09-30T00:00:00Z"), ...data }, callbacks);
  return container;
}
const talon = () => {
  const t = talonShaped();
  return modelFor(t.commits, t.localTips, t.remoteTips).graph;
};
const fire = (el: Element, type: string) => el.dispatchEvent(new Event(type));

describe("the ledger on the page", () => {
  it("draws main's row, a row per branch with commits, a row per name, and the headings", () => {
    const c = render({ graph: talon() });
    expect(c.querySelectorAll("g.cd-ledger-row")).toHaveLength(4 + 2);
    expect(c.querySelector('g.cd-ledger-leftrow[data-row-id="main"]')).not.toBeNull();
    // happy-dom has no layout, so the page measures 800px wide: the Started from and Where columns are dropped (see columnLayout)
    const heads = [...c.querySelectorAll("text.cd-ledger-head")].map((t) => t.textContent);
    expect(heads).toEqual(expect.arrayContaining(["Branch", "Commits over time", "Ended"]));
    expect(heads).not.toContain("Where");
  });

  it("no longer draws the rail, the legend, connectors or the focus bar", () => {
    const c = render({ graph: talon() });
    for (const gone of ["g.cd-rail", ".cd-legend", "path.cd-connector", ".cd-focus-bar", "g.cd-rail-focus"]) {
      expect(c.querySelector(gone)).toBeNull();
    }
  });

  it("keeps main's own marks and the newest-commit line", () => {
    const c = render({ graph: talon() });
    expect(c.querySelectorAll('g.cd-tick[data-lane="0"]').length).toBeGreaterThan(0);
    expect(c.querySelector(".cd-newest-line")).not.toBeNull();
  });

  it("pointing at a branch row lights its commits on main", () => {
    const c = render({ graph: talon() });
    fire(c.querySelector('g.cd-ledger-row[data-row-id="lane:2"]')!, "mouseenter");
    expect(c.querySelector("svg.cd-graph-svg")!.classList.contains("cd-ledger-dim")).toBe(true);
    expect(c.querySelectorAll("g.cd-ledger-highlight g.cd-tick").length).toBe(1); // what standings added, as one of main's own ticks
    expect(c.querySelectorAll('g.cd-tick.cd-lit[data-lane="0"]').length).toBeGreaterThan(0); // main's ticks on the branch
    fire(c.querySelector('g.cd-ledger-row[data-row-id="lane:2"]')!, "mouseleave");
    expect(c.querySelector("svg.cd-graph-svg")!.classList.contains("cd-ledger-dim")).toBe(false);
  });

  it("a row's tooltip says which side has it, including a stale local copy (the Where column cannot fit it)", () => {
    const c = render({ graph: talon() });
    const cell = c.querySelector('g.cd-ledger-name[data-row-id="lane:6"]')!;
    cell.dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
    const words = (c.querySelector(".cd-tooltip") as HTMLElement).textContent!;
    expect(words).toContain("GitHub and your machine");
    expect(words).toContain("your copy of feature/physical-expiry-tracking is at a different commit");
    const name = c.querySelector('g.cd-ledger-name[data-row-id^="name:feature/jv"]')!;
    name.dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
    expect((c.querySelector(".cd-tooltip") as HTMLElement).textContent).toContain("only on your machine");
  });

  it("draws as wide as the canvas inside the page's padding, not the padded container, so the right columns are not clipped", () => {
    const c = render({ graph: talon() });
    Object.defineProperty(c.querySelector(".cd-graph")!, "clientWidth", { value: 900, configurable: true });
    Object.defineProperty(c.querySelector(".cd-graph-canvas")!, "clientWidth", { value: 840, configurable: true });
    (c.querySelector(".cd-zoom-reset") as HTMLElement).click();
    expect(Number(c.querySelector("svg.cd-graph-svg")!.getAttribute("width"))).toBe(840);
  });

  it("a repo with only main draws one row and no separator text", () => {
    const g = modelFor(
      [{ hash: "a1", parents: [], refs: [], message: "a1", authorDate: "2026-02-01T00:00:00Z" }, { hash: "a2", parents: ["a1"], refs: [], message: "a2", authorDate: "2026-02-02T00:00:00Z" }],
      [{ name: "main", tipHash: "a2" }],
      [{ name: "main", tipHash: "a2" }]
    ).graph;
    const c = render({ graph: g });
    expect(c.querySelectorAll("g.cd-ledger-row")).toHaveLength(0);
    expect(c.querySelector("text.cd-ledger-sep")).toBeNull();
  });
});
