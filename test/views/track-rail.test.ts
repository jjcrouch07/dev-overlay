import { describe, it, expect, vi } from "vitest";
import { buildScene } from "../../src/graph/track-scene";
import { drawTrackRail, railWidthFor, type RailEnv } from "../../src/views/track-rail";
import { truncate } from "../../src/format";
import { commit, modelFor, talonShaped } from "../graph/track-fixtures";

const DAY = 86_400_000;
const SVG_NS = "http://www.w3.org/2000/svg";

function sceneOf(f: ReturnType<typeof modelFor>) {
  const start = Math.min(...f.graph.commits.map((c) => Date.parse(c.authorDate)));
  return buildScene({ graph: f.graph, model: f.model, xOfMs: (ms) => 300 + ((ms - start) / DAY) * 10, pxPerDay: 10, top: 40, left: 0, right: 2000 });
}
const env = (width: number, over: Partial<RailEnv> = {}): RailEnv => ({
  width,
  top: 40,
  bottom: 400,
  worktreeBranches: new Set(),
  showTooltip: () => {},
  hideTooltip: () => {},
  rowText: (l) => `lane ${l}`,
  focusLane: () => {},
  canGoTo: () => false,
  goTo: () => {},
  ...over,
});
function draw(f: ReturnType<typeof modelFor>, over: Partial<RailEnv> = {}) {
  const svg = document.createElementNS(SVG_NS, "svg") as SVGSVGElement;
  drawTrackRail(svg, sceneOf(f), env(railWidthFor(f.model), over));
  return svg;
}
const talon = () => {
  const t = talonShaped();
  return modelFor(t.commits, t.localTips, t.remoteTips);
};

describe("rail", () => {
  it("has one row per track, level with it, trunk first", () => {
    const svg = draw(talon());
    const rows = [...svg.querySelectorAll(".cd-rail-row")];
    expect(rows).toHaveLength(7);
    expect(rows[0].getAttribute("data-branch")).toBe("main");
  });

  it("lists both names of a two-name track, each in its own colour", () => {
    const svg = draw(talon());
    const pair = svg.querySelector('.cd-rail-row[data-branch="feature/physical-expiry-tracking"]')!;
    const names = [...pair.querySelectorAll("text.cd-rail-name")];
    // Both names are over the 30-character cap, so the rail shows them shortened.
    expect(names.map((n) => n.textContent)).toEqual([
      truncate("feature/physical-expiry-tracking", 30),
      truncate("merge/all-features-into-physicals", 30),
    ]);
    expect(names[0].getAttribute("class")).not.toBe(names[1].getAttribute("class"));
  });

  it("writes where a one-sided name exists, under the name, and nowhere else", () => {
    const svg = draw(talon());
    const notes = [...svg.querySelectorAll("text.cd-rail-note")].map((n) => n.textContent);
    expect(notes).toContain("name only on your machine");
    expect(notes).toContain("name only on GitHub");
    expect(svg.querySelector('.cd-rail-row[data-branch="main"] text.cd-rail-note')).toBeNull();
  });

  it("writes no notes without a GitHub copy of the trunk", () => {
    const commits = [commit("c1", [], "2026-01-01T00:00:00Z")];
    const svg = draw(modelFor(commits, [{ name: "main", tipHash: "c1" }], []));
    expect(svg.querySelectorAll("text.cd-rail-note")).toHaveLength(0);
  });

  it("is wide enough for the longest name or note, and zero for an empty model", () => {
    expect(railWidthFor(talon().model)).toBeGreaterThan(22 + "merge/all-features-into-physicals".length * 7 - 40);
    expect(railWidthFor({ tracks: [], rowOrder: [], hasGithub: false })).toBe(0);
  });

  it("shortens a very long name but keeps the whole thing in the tooltip", () => {
    const long = "feature/" + "x".repeat(60);
    const commits = [commit("c1", [], "2026-01-01T00:00:00Z"), commit("f1", ["c1"], "2026-01-02T00:00:00Z")];
    const tips = [{ name: "main", tipHash: "c1" }, { name: long, tipHash: "f1" }];
    const show = vi.fn();
    const svg = draw(modelFor(commits, tips, tips), { showTooltip: show, rowText: (l) => `row for ${l}` });
    const row = svg.querySelector(`.cd-rail-row[data-branch="${long}"]`)!;
    expect(row.querySelector("text.cd-rail-name")!.textContent!.length).toBeLessThan(long.length);
    row.dispatchEvent(new MouseEvent("mouseenter"));
    expect(show).toHaveBeenCalled();
  });

  it("lights a track's connectors while its row is hovered and puts them back after", () => {
    const focus = vi.fn();
    const svg = draw(talon(), { focusLane: focus });
    const row = svg.querySelector('.cd-rail-row[data-branch="feature/standings-inclusion"]')!;
    row.dispatchEvent(new MouseEvent("mouseenter"));
    row.dispatchEvent(new MouseEvent("mouseleave"));
    expect(focus.mock.calls.map(([, on]) => on)).toEqual([true, false]);
  });

  it("makes a merged row a keyboard-operable button that goes to where it merged", () => {
    const goTo = vi.fn();
    const svg = draw(talon(), { canGoTo: () => true, goTo });
    const row = svg.querySelector('.cd-rail-row[data-branch="feature/standings-inclusion"]')!;
    expect(row.getAttribute("role")).toBe("button");
    expect(row.getAttribute("tabindex")).toBe("0");
    row.dispatchEvent(new MouseEvent("click"));
    row.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(goTo).toHaveBeenCalledTimes(2);
  });

  it("does not turn a row into a button when there is nowhere to go", () => {
    const svg = draw(talon());
    expect(svg.querySelector('.cd-rail-row[data-branch="main"]')!.getAttribute("role")).toBeNull();
  });

  it("marks a branch that has an active worktree with a folder", () => {
    const svg = draw(talon(), { worktreeBranches: new Set(["feature/standings-inclusion"]) });
    expect(svg.querySelectorAll(".cd-rail-worktree")).toHaveLength(1);
  });

  it("is painted last so it hides anything panned underneath it: one group with a background", () => {
    const svg = draw(talon());
    expect(svg.querySelectorAll("g.cd-rail")).toHaveLength(1);
    expect(svg.querySelector("g.cd-rail rect.cd-rail-bg")).not.toBeNull();
  });
});
