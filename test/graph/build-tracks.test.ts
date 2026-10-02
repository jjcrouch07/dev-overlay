import { describe, it, expect } from "vitest";
import { commit, modelFor, trackNamed } from "./track-fixtures";

// main: c1 - c2. Branch "feat" forks from c2.
const base = [
  commit("c1", [], "2026-01-01T00:00:00Z"),
  commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
  commit("f1", ["c2"], "2026-01-03T00:00:00Z"),
];

describe("buildTracks: strands follow branch names", () => {
  it("a name on both sides gets a GitHub strand and a machine strand in the same colour", () => {
    const { model } = modelFor(
      base,
      [{ name: "main", tipHash: "c2" }, { name: "feat", tipHash: "f1" }],
      [{ name: "main", tipHash: "c2" }, { name: "feat", tipHash: "f1" }]
    );
    const feat = trackNamed(model, "feat")!;
    expect(feat.strands.map((s) => s.side)).toEqual(["github", "machine"]);
    expect(feat.strands.map((s) => s.tipHash)).toEqual(["f1", "f1"]);
    expect(feat.strands[0].colorSlot).toBe(feat.strands[1].colorSlot);
    expect(feat.strands[0].colorSlot).toBeGreaterThan(0);
    expect(feat.strands[0].fromHash).toBe("c2");
    expect(feat.stub).toBe(false);
    expect(feat.ticks).toEqual(["f1"]);
  });

  it("a name only GitHub has gets a top strand and nothing else", () => {
    const { model } = modelFor(
      base,
      [{ name: "main", tipHash: "c2" }],
      [{ name: "main", tipHash: "c2" }, { name: "feat", tipHash: "f1" }]
    );
    expect(trackNamed(model, "feat")!.strands.map((s) => s.side)).toEqual(["github"]);
  });

  it("a name only your machine has gets a bottom strand and nothing else", () => {
    const { model } = modelFor(
      base,
      [{ name: "main", tipHash: "c2" }, { name: "feat", tipHash: "f1" }],
      [{ name: "main", tipHash: "c2" }]
    );
    expect(trackNamed(model, "feat")!.strands.map((s) => s.side)).toEqual(["machine"]);
  });

  it("the trunk's machine strand ends at your local main even when you hold newer commits", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("g1", ["c2"], "2026-01-03T00:00:00Z"),
      commit("g2", ["g1"], "2026-01-04T00:00:00Z"),
    ];
    const { model } = modelFor(commits, [{ name: "main", tipHash: "c2" }], [{ name: "main", tipHash: "g2" }]);
    const trunk = trackNamed(model, "main")!;
    expect(trunk.strands.find((s) => s.side === "github")!.tipHash).toBe("g2");
    expect(trunk.strands.find((s) => s.side === "machine")!.tipHash).toBe("c2");
    expect(trunk.strands[0].fromHash).toBeNull();
    expect(trunk.ticks).toEqual(["c1", "c2", "g1", "g2"]);
  });

  it("a branch whose two sides point at unrelated commits gets two strands that end at their own tips", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("l1", ["c1"], "2026-01-03T00:00:00Z"),
      commit("g1", ["c1"], "2026-01-04T00:00:00Z"),
    ];
    const { model } = modelFor(
      commits,
      [{ name: "main", tipHash: "c1" }, { name: "feat", tipHash: "l1" }],
      [{ name: "main", tipHash: "c1" }, { name: "feat", tipHash: "g1" }]
    );
    const feat = trackNamed(model, "feat")!;
    expect(feat.strands.find((s) => s.side === "github")!.tipHash).toBe("g1");
    expect(feat.strands.find((s) => s.side === "machine")!.tipHash).toBe("l1");
    expect(feat.ticks.sort()).toEqual(["g1", "l1"]);
  });
});

describe("buildTracks: stubs", () => {
  const commits = [
    commit("c1", [], "2026-01-01T00:00:00Z"),
    commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
    commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
  ];
  const { model } = modelFor(
    commits,
    [{ name: "main", tipHash: "c3" }, { name: "old", tipHash: "c2" }],
    [{ name: "main", tipHash: "c3" }]
  );

  it("a branch with no commits of its own is a stub that hangs from the commit it points to", () => {
    const old = trackNamed(model, "old")!;
    expect(old.stub).toBe(true);
    expect(old.ticks).toEqual([]);
    expect(old.forkHash).toBe("c2");
    expect(old.mergeHash).toBeNull();
    expect(old.strands).toHaveLength(1);
    expect(old.strands[0]).toMatchObject({ side: "machine", tipHash: "c2", fromHash: "c2" });
  });
});

describe("buildTracks: merge connectors", () => {
  // f1 is merged into main by m3, a commit only GitHub has.
  const commits = [
    commit("c1", [], "2026-01-01T00:00:00Z"),
    commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
    commit("f1", ["c2"], "2026-01-03T00:00:00Z"),
    commit("m3", ["c2", "f1"], "2026-01-05T00:00:00Z"),
  ];
  const { model } = modelFor(
    commits,
    [{ name: "main", tipHash: "c2" }, { name: "feat", tipHash: "f1" }],
    [{ name: "main", tipHash: "m3" }, { name: "feat", tipHash: "f1" }]
  );

  it("lands the merge connector on the merge commit", () => {
    expect(trackNamed(model, "feat")!.mergeHash).toBe("m3");
  });

  it("lets the GitHub strand run on to a merge only GitHub has, while the machine strand stops at its tip", () => {
    const feat = trackNamed(model, "feat")!;
    expect(feat.strands.find((s) => s.side === "github")!.runsOnTo).toBe("m3");
    expect(feat.strands.find((s) => s.side === "machine")!.runsOnTo).toBeUndefined();
  });
});

describe("buildTracks: newest commits and the remote", () => {
  it("newest local is the latest commit not only on GitHub; GitHub's newest ignores your local-only commits", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("l1", ["c2"], "2026-01-03T00:00:00Z"),
      commit("g1", ["c2"], "2026-01-04T00:00:00Z"),
    ];
    const { model } = modelFor(
      commits,
      [{ name: "main", tipHash: "c2" }, { name: "wip", tipHash: "l1" }],
      [{ name: "main", tipHash: "g1" }]
    );
    expect(model.hasGithub).toBe(true);
    expect(model.newestLocalHash).toBe("l1");
    expect(model.githubNewestHash).toBe("g1");
  });

  it("without a GitHub copy of the trunk there are only machine strands and no GitHub newest", () => {
    const { model } = modelFor(base, [{ name: "main", tipHash: "c2" }, { name: "feat", tipHash: "f1" }], []);
    expect(model.hasGithub).toBe(false);
    expect(model.tracks.every((t) => t.strands.every((s) => s.side === "machine"))).toBe(true);
    expect(model.githubNewestHash).toBeUndefined();
  });

  it("an empty graph builds an empty model", () => {
    const { model } = modelFor([], [], []);
    expect(model.tracks).toEqual([]);
    expect(model.rowOrder).toEqual([]);
  });
});
