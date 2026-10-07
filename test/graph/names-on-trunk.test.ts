import { describe, it, expect } from "vitest";
import { commit, modelFor, trackNamed } from "./track-fixtures";

const commits = [
  commit("c1", [], "2026-01-01T00:00:00Z"),
  commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
  commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
  commit("f1", ["c2"], "2026-01-04T00:00:00Z"),
];

describe("buildTracks: names on trunk commits", () => {
  const { model } = modelFor(
    commits,
    [{ name: "main", tipHash: "c3" }, { name: "done", tipHash: "c2" }, { name: "work", tipHash: "f1" }],
    [{ name: "main", tipHash: "c3" }, { name: "done", tipHash: "c2" }]
  );

  it("a stub whose tip is on the trunk has no row and an entry on that commit", () => {
    const done = trackNamed(model, "done")!;
    expect(done.onTrunk).toBe(true);
    expect(model.rowOrder).not.toContain(done.laneIndex);
    expect(model.namesOnTrunk).toEqual([{ name: "done", colorSlot: done.strands[0].colorSlot, hash: "c2", side: "both" }]);
  });

  it("a branch with its own commits keeps its row", () => {
    const work = trackNamed(model, "work")!;
    expect(work.onTrunk).toBeUndefined();
    expect(model.rowOrder).toContain(work.laneIndex);
  });

  it("a name on one side only says which side", () => {
    const { model: m } = modelFor(commits, [{ name: "main", tipHash: "c3" }, { name: "mine", tipHash: "c2" }], [{ name: "main", tipHash: "c3" }]);
    expect(m.namesOnTrunk![0]).toMatchObject({ name: "mine", side: "machine" });
  });

  it("the trunk is never one, and a stub on another branch's commit keeps its row", () => {
    expect(model.namesOnTrunk!.map((f) => f.name)).not.toContain("main");
    expect(model.rowOrder[0]).toBe(0);
    const tips = [{ name: "main", tipHash: "c3" }, { name: "work", tipHash: "f1" }, { name: "ptr", tipHash: "f1" }];
    const { model: m } = modelFor(commits, tips, tips);
    expect(m.namesOnTrunk).toBeUndefined();
    expect(m.rowOrder).toContain(trackNamed(m, "ptr")!.laneIndex);
  });

  it("claims nothing about estimated commits: entries carry no span", () => {
    expect(Object.keys(model.namesOnTrunk![0]).sort()).toEqual(["colorSlot", "hash", "name", "side"]);
  });
});
