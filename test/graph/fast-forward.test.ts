import { describe, it, expect } from "vitest";
import { commit, modelFor, trackNamed } from "./track-fixtures";

const commits = [
  commit("c1", [], "2026-01-01T00:00:00Z"),
  commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
  commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
  commit("f1", ["c2"], "2026-01-04T00:00:00Z"),
];

describe("buildTracks: fast-forwarded names", () => {
  const { model } = modelFor(
    commits,
    [{ name: "main", tipHash: "c3" }, { name: "done", tipHash: "c2" }, { name: "work", tipHash: "f1" }],
    [{ name: "main", tipHash: "c3" }, { name: "done", tipHash: "c2" }]
  );

  it("a stub whose tip is on the trunk is a fast-forward: no row, a pill entry on that commit", () => {
    const done = trackNamed(model, "done")!;
    expect(done.fastForward).toBe(true);
    expect(model.rowOrder).not.toContain(done.laneIndex);
    expect(model.fastForwards).toMatchObject([{ name: "done", colorSlot: done.strands[0].colorSlot, hash: "c2", side: "both" }]);
  });

  it("a branch with its own commits keeps its row", () => {
    const work = trackNamed(model, "work")!;
    expect(work.fastForward).toBeUndefined();
    expect(model.rowOrder).toContain(work.laneIndex);
  });

  it("a name on one side only says which side", () => {
    const { model: m } = modelFor(commits, [{ name: "main", tipHash: "c3" }, { name: "mine", tipHash: "c2" }], [{ name: "main", tipHash: "c3" }]);
    expect(m.fastForwards![0]).toMatchObject({ name: "mine", side: "machine" });
  });

  it("the trunk is never a fast-forward", () => {
    expect(model.fastForwards!.map((f) => f.name)).not.toContain("main");
    expect(model.rowOrder[0]).toBe(0);
  });
});

describe("buildTracks: estimated commits of a fast-forwarded name", () => {
  const day = (n: number) => `2026-02-${String(n).padStart(2, "0")}T12:00:00Z`;
  const run = [
    commit("a", [], day(1)),
    commit("b", ["a"], day(2)),
    commit("c", ["b"], day(3)),
    commit("d", ["c"], day(4)),
    commit("e", ["d"], day(5)),
    commit("f", ["e"], day(6)),
  ];
  const tips = (extra: Array<{ name: string; tipHash: string }>) => [{ name: "main", tipHash: "f" }, ...extra];

  it("is the trunk commits since the previous fast-forward name, up to the name's own commit", () => {
    const t = tips([{ name: "one", tipHash: "c" }, { name: "two", tipHash: "e" }]);
    const { model } = modelFor(run, t, t);
    const byName = Object.fromEntries(model.fastForwards!.map((f) => [f.name, f.estimate]));
    expect(byName.one).toEqual(["a", "b", "c"]);
    expect(byName.two).toEqual(["d", "e"]);
  });

  it("names on one commit share one span", () => {
    const t = tips([{ name: "one", tipHash: "c" }, { name: "uno", tipHash: "c" }]);
    const { model } = modelFor(run, t, t);
    expect(model.fastForwards!.map((f) => f.estimate)).toEqual([["a", "b", "c"], ["a", "b", "c"]]);
  });

  it("reaches back no further than 21 days", () => {
    const long = [
      commit("a", [], "2026-01-01T12:00:00Z"),
      commit("b", ["a"], "2026-02-10T12:00:00Z"),
      commit("c", ["b"], "2026-02-20T12:00:00Z"),
      commit("d", ["c"], "2026-02-25T12:00:00Z"),
    ];
    const t = [{ name: "main", tipHash: "d" }, { name: "late", tipHash: "d" }];
    const { model } = modelFor(long, t, t);
    // d is Feb 25; 21 days earlier is Feb 4, so a (Jan 1) is out and b, c, d are in
    expect(model.fastForwards![0].estimate).toEqual(["b", "c", "d"]);
  });
});
