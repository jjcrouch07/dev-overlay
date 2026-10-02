import { describe, it, expect } from "vitest";
import { focusLanes, focusRange, focusRowsHeight, FOCUS_ROW_PX, DIM_ROW_PX, FOCUS_NOTE_PX } from "../../src/graph/track-focus";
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
});

describe("focusRowsHeight", () => {
  it("adds room for the hidden-branches note only when rows are hidden", () => {
    const f = threeBranches();
    expect(focusRowsHeight(f.graph, f.model, laneOf(f, "f"))).toBe(FOCUS_ROW_PX + DIM_ROW_PX + FOCUS_NOTE_PX);
  });
});
