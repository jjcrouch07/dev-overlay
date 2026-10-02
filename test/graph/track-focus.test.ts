import { describe, it, expect } from "vitest";
import { fitRangeToFilter, focusLanes, focusRange, focusRowsHeight, FOCUS_ROW_PX, DIM_ROW_PX, FOCUS_NOTE_PX } from "../../src/graph/track-focus";
import { buildScene } from "../../src/graph/track-scene";
import { commit, modelFor } from "./track-fixtures";

const DAY = 86_400_000;
const T = (iso: string) => Date.parse(iso);

// main c1 c2 c3 m4; f from c2 merged by m4; g from c1 never merged.
export function threeBranches() {
  const commits = [
    commit("c1", [], "2026-01-01T00:00:00Z"),
    commit("g1", ["c1"], "2026-01-01T12:00:00Z"),
    commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
    commit("f1", ["c2"], "2026-01-02T12:00:00Z"),
    commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
    commit("m4", ["c3", "f1"], "2026-01-04T00:00:00Z"),
  ];
  const tips = [{ name: "main", tipHash: "m4" }, { name: "f", tipHash: "f1" }, { name: "g", tipHash: "g1" }];
  return modelFor(commits, tips, tips);
}
const laneOf = (f: ReturnType<typeof modelFor>, name: string) =>
  f.model.tracks.find((t) => t.strands.some((s) => s.name === name))!.laneIndex;

describe("focusLanes", () => {
  it("is the focused branch plus the rows its fork and merge attach to", () => {
    const f = threeBranches();
    const lanes = focusLanes(f.graph, f.model, laneOf(f, "f"));
    expect(lanes).toContain(laneOf(f, "f"));
    expect(lanes).toContain(laneOf(f, "main"));
    expect(lanes).not.toContain(laneOf(f, "g"));
    expect(lanes).toHaveLength(2);
  });
  it("is empty for a lane that is not a track", () => {
    const f = threeBranches();
    expect(focusLanes(f.graph, f.model, 999)).toEqual([]);
  });
});

describe("focusRange", () => {
  it("spans fork to merge with a little padding", () => {
    const f = threeBranches();
    const range = focusRange(f.graph, f.model, laneOf(f, "f"))!;
    expect(range.startMs).toBeLessThan(T("2026-01-02T00:00:00Z"));
    expect(range.startMs).toBeGreaterThan(T("2026-01-02T00:00:00Z") - DAY);
    expect(range.endMs).toBeGreaterThan(T("2026-01-04T00:00:00Z"));
  });
  it("never collapses to zero width for a one-commit branch", () => {
    const f = threeBranches();
    const range = focusRange(f.graph, f.model, laneOf(f, "g"))!;
    expect(range.endMs - range.startMs).toBeGreaterThanOrEqual(DAY);
  });
  it("is null for a lane that is not a track", () => {
    const f = threeBranches();
    expect(focusRange(f.graph, f.model, 999)).toBeNull();
  });
  it("is null for a stub: a branch with no commits of its own has nothing to blow up", () => {
    const commits = [commit("c1", [], "2026-01-01T00:00:00Z"), commit("c2", ["c1"], "2026-01-02T00:00:00Z")];
    const tips = [{ name: "main", tipHash: "c2" }, { name: "s", tipHash: "c1" }];
    const f = modelFor(commits, tips, tips);
    const stub = f.model.tracks.find((t) => t.strands.some((s) => s.name === "s"))!;
    expect(stub.stub).toBe(true);
    expect(focusRange(f.graph, f.model, stub.laneIndex)).toBeNull();
  });
});

describe("fitRangeToFilter", () => {
  const range = { startMs: 10 * DAY, endMs: 20 * DAY };
  it("leaves a range inside the filter alone", () => {
    expect(fitRangeToFilter(range, 0, 30 * DAY)).toEqual(range);
  });
  it("cuts a range to the part the filter still shows", () => {
    expect(fitRangeToFilter(range, 15 * DAY, 40 * DAY)).toEqual({ startMs: 15 * DAY, endMs: 20 * DAY });
  });
  it("is null when the filter shows none of it", () => {
    expect(fitRangeToFilter(range, 30 * DAY, 40 * DAY)).toBeNull();
    expect(fitRangeToFilter(range, 0, 5 * DAY)).toBeNull();
  });
});

describe("focusRowsHeight", () => {
  it("adds room for the hidden-branches note only when rows are hidden", () => {
    const f = threeBranches();
    expect(focusRowsHeight(f.graph, f.model, laneOf(f, "f"))).toBe(FOCUS_ROW_PX + DIM_ROW_PX + FOCUS_NOTE_PX);
  });
});

function focusScene(name: string, pxPerDay = 1) {
  const f = threeBranches();
  const start = Date.parse("2026-01-01T00:00:00Z");
  const lane = laneOf(f, name);
  const scene = buildScene({
    graph: f.graph,
    model: f.model,
    xOfMs: (ms) => 100 + ((ms - start) / DAY) * pxPerDay,
    pxPerDay,
    top: 40,
    left: 0,
    right: 100000,
    focusLane: lane,
  });
  return { f, scene, lane };
}

describe("buildScene with a focus", () => {
  it("builds only the focused row and its anchor rows, and counts the rest", () => {
    const { f, scene, lane } = focusScene("f");
    expect(scene.rows.map((r) => r.laneIndex).sort()).toEqual([lane, laneOf(f, "main")].sort());
    expect(scene.hiddenRows).toBe(1);
    expect(scene.focusLane).toBe(lane);
  });

  it("draws the focused row tall and the anchor row thin and dim", () => {
    const { scene, lane } = focusScene("f");
    const focused = scene.rows.find((r) => r.laneIndex === lane)!;
    const anchor = scene.rows.find((r) => r.laneIndex !== lane)!;
    expect(focused).toMatchObject({ height: FOCUS_ROW_PX, dim: false });
    expect(anchor).toMatchObject({ height: DIM_ROW_PX, dim: true });
    expect(anchor.names).toHaveLength(1);
  });

  it("shows the focused branch's ticks at any zoom, with labels, and no others", () => {
    const { scene, lane } = focusScene("f", 1); // 1 px/day: far below the normal tick threshold
    expect(scene.tickOpacity).toBe(1);
    expect(scene.ticks.length).toBeGreaterThan(0);
    expect(scene.ticks.every((t) => t.laneIndex === lane)).toBe(true);
    expect(scene.ticks[0].label).toMatch(/^f1/);
  });

  it("keeps the fork and merge connectors that join the built rows", () => {
    const { scene, lane } = focusScene("f");
    const kinds = scene.connectors.filter((c) => c.laneIndex === lane).map((c) => c.kind).sort();
    expect(kinds).toEqual(["fork", "merge"]);
    expect(scene.connectors.every((c) => c.laneIndex === lane)).toBe(true);
  });

  it("without a focus nothing is hidden and no row is dim", () => {
    const f = threeBranches();
    const scene = buildScene({ graph: f.graph, model: f.model, xOfMs: (ms) => ms / DAY, pxPerDay: 10, top: 0, left: 0, right: 100000 });
    expect(scene.hiddenRows).toBe(0);
    expect(scene.rows.every((r) => !r.dim)).toBe(true);
    expect(scene.focusLane).toBeUndefined();
  });

  it("ignores a focus lane that is not a track", () => {
    const f = threeBranches();
    const scene = buildScene({ graph: f.graph, model: f.model, xOfMs: (ms) => ms / DAY, pxPerDay: 10, top: 0, left: 0, right: 100000, focusLane: 999 });
    expect(scene.rows).toHaveLength(3);
    expect(scene.focusLane).toBeUndefined();
  });
});
