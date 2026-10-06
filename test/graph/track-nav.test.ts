import { describe, it, expect } from "vitest";
import { stepFocus } from "../../src/graph/track-nav";
import { commit, modelFor, trackNamed } from "./track-fixtures";

const commits = [
  commit("c1", [], "2026-01-01T00:00:00Z"),
  commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
  commit("f1", ["c2"], "2026-01-02T12:00:00Z"),
  commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
  commit("old", ["c1"], "2026-01-01T06:00:00Z"),
];
const tips = [
  { name: "main", tipHash: "c3" },
  { name: "f", tipHash: "f1" },
  { name: "pointer", tipHash: "f1" }, // on branch f's commit, so it is a stub with a row (a main commit would make it a fast-forward pill)
];
const { graph, model } = modelFor(commits, tips, tips);
const trunk = trackNamed(model, "main")!.laneIndex;

describe("stepFocus", () => {
  it("starts on the trunk's newest commit with Left and its oldest with Right", () => {
    expect(stepFocus(model, graph, null, "ArrowLeft")).toEqual({ laneIndex: trunk, hash: "c3" });
    expect(stepFocus(model, graph, null, "ArrowRight")).toEqual({ laneIndex: trunk, hash: "c1" });
  });

  it("steps along the focused track and stops at its ends", () => {
    expect(stepFocus(model, graph, { laneIndex: trunk, hash: "c1" }, "ArrowRight")).toEqual({ laneIndex: trunk, hash: "c2" });
    expect(stepFocus(model, graph, { laneIndex: trunk, hash: "c3" }, "ArrowRight")).toEqual({ laneIndex: trunk, hash: "c3" });
    expect(stepFocus(model, graph, { laneIndex: trunk, hash: "c1" }, "ArrowLeft")).toEqual({ laneIndex: trunk, hash: "c1" });
  });

  it("moves down a row to the commit nearest in time, and back up", () => {
    const down = stepFocus(model, graph, { laneIndex: trunk, hash: "c2" }, "ArrowDown")!;
    expect(model.rowOrder.indexOf(down.laneIndex)).toBe(model.rowOrder.indexOf(trunk) + 1);
    const back = stepFocus(model, graph, down, "ArrowUp")!;
    expect(back.laneIndex).toBe(trunk);
  });

  it("lands on a stub with no commit", () => {
    const pointer = trackNamed(model, "pointer")!.laneIndex;
    // walk down until the stub's row is reached
    let focus = { laneIndex: trunk, hash: "c1" as string | null };
    for (let i = 0; i < model.rowOrder.length; i++) {
      const next = stepFocus(model, graph, focus, "ArrowDown")!;
      if (next.laneIndex === pointer) {
        expect(next.hash).toBeNull();
        return;
      }
      focus = next;
    }
    throw new Error("never reached the stub row");
  });

  it("stays put at the top and bottom row", () => {
    expect(stepFocus(model, graph, { laneIndex: trunk, hash: "c2" }, "ArrowUp")).toEqual({ laneIndex: trunk, hash: "c2" });
    const last = model.rowOrder[model.rowOrder.length - 1];
    expect(stepFocus(model, graph, { laneIndex: last, hash: null }, "ArrowDown")).toEqual({ laneIndex: last, hash: null });
  });

  it("returns null for an empty model", () => {
    expect(stepFocus({ tracks: [], rowOrder: [], hasGithub: false }, { lanes: [], commits: [] }, null, "ArrowLeft")).toBeNull();
  });
});
