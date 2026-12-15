import { describe, it, expect } from "vitest";
import { trackNames, tracksFromGraph } from "../../src/graph/build-tracks";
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

describe("buildTracks: alias pairs (rule 3)", () => {
  const commits = [
    commit("c1", [], "2026-01-01T00:00:00Z"),
    commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
    commit("a1", ["c2"], "2026-01-03T00:00:00Z"),
  ];

  it("draws a local-only name with the same tip as a GitHub name as that track's bottom strand", () => {
    const { model } = modelFor(
      commits,
      [{ name: "main", tipHash: "c2" }, { name: "local-name", tipHash: "a1" }],
      [{ name: "main", tipHash: "c2" }, { name: "gh-name", tipHash: "a1" }]
    );
    expect(model.tracks).toHaveLength(2); // the alias gets no track of its own
    const pair = trackNamed(model, "gh-name")!;
    expect(pair).toBe(trackNamed(model, "local-name"));
    expect(pair.strands.map((s) => [s.side, s.name])).toEqual([
      ["github", "gh-name"],
      ["machine", "local-name"],
    ]);
    expect(pair.strands[0].colorSlot).not.toBe(pair.strands[1].colorSlot); // two names, two colours
    expect(pair.ticks).toEqual(["a1"]);
    expect(pair.staleLocal).toBeUndefined();
  });

  it("keeps working when the local-only name is the one that claimed the commits", () => {
    // Same tip date on both sides: the local name is walked first and owns a1; gh-name has no lane commits.
    const { model, graph } = modelFor(
      commits,
      [{ name: "main", tipHash: "c2" }, { name: "local-name", tipHash: "a1" }],
      [{ name: "main", tipHash: "c2" }, { name: "gh-name", tipHash: "a1" }]
    );
    const pair = trackNamed(model, "local-name")!;
    expect(pair.ticks).toEqual(["a1"]);
    expect(graph.commits.find((c) => c.hash === "a1")!.lane).toBe(pair.laneIndex);
  });

  it("does not alias when GitHub's name also exists locally at the same commit", () => {
    const { model } = modelFor(
      commits,
      [{ name: "main", tipHash: "c2" }, { name: "gh-name", tipHash: "a1" }, { name: "other", tipHash: "a1" }],
      [{ name: "main", tipHash: "c2" }, { name: "gh-name", tipHash: "a1" }]
    );
    expect(model.tracks).toHaveLength(3);
    expect(trackNamed(model, "other")!.stub).toBe(true);
  });

  it("makes your stale copy of the GitHub name a staleLocal marker", () => {
    const more = [...commits, commit("old", ["c1"], "2026-01-01T12:00:00Z")];
    const { model } = modelFor(
      more,
      [{ name: "main", tipHash: "c2" }, { name: "gh-name", tipHash: "old" }, { name: "local-name", tipHash: "a1" }],
      [{ name: "main", tipHash: "c2" }, { name: "gh-name", tipHash: "a1" }]
    );
    const pair = trackNamed(model, "gh-name")!;
    expect(pair.staleLocal).toEqual({ name: "gh-name", tipHash: "old" });
    expect(pair.strands.find((s) => s.side === "machine")!.name).toBe("local-name");
  });

  it("aliases onto the trunk when a local-only branch sits on GitHub's trunk tip and local main is behind", () => {
    const trunk = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
    ];
    const { model } = modelFor(
      trunk,
      [{ name: "main", tipHash: "c2" }, { name: "Jordan", tipHash: "c3" }],
      [{ name: "main", tipHash: "c3" }]
    );
    expect(model.tracks).toHaveLength(1);
    const t = model.tracks[0];
    expect(t.strands.map((s) => [s.side, s.name, s.tipHash])).toEqual([
      ["github", "main", "c3"],
      ["machine", "Jordan", "c3"],
    ]);
    expect(t.staleLocal).toEqual({ name: "main", tipHash: "c2" });
    expect(model.rowOrder).toEqual([0]);
  });
});

describe("buildTracks: row order", () => {
  it("puts the trunk first, a stub under the track its tip is on, and a branch that merged into another under it", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("a1", ["c2"], "2026-01-03T00:00:00Z"),
      commit("b1", ["a1"], "2026-01-04T00:00:00Z"),
      commit("ma", ["c2", "a1"], "2026-01-05T00:00:00Z"),
      commit("mb", ["ma", "b1"], "2026-01-06T00:00:00Z"),
    ];
    const tips = [
      { name: "main", tipHash: "mb" },
      { name: "alpha", tipHash: "a1" },
      { name: "beta", tipHash: "b1" },
      { name: "pointer", tipHash: "c2" },
    ];
    const { model } = modelFor(commits, tips, tips);
    const names = model.rowOrder.map((i) => model.tracks.find((t) => t.laneIndex === i)!.strands[0].name);
    expect(names[0]).toBe("main");
    // pointer sits on a main commit: a name on a trunk commit, so it has no row
    expect(new Set(names)).toEqual(new Set(["main", "alpha", "beta"]));
    expect(model.namesOnTrunk!.map((f) => f.name)).toEqual(["pointer"]);
    // beta's work went into main through alpha's merge, so it sits right under alpha
    expect(names.indexOf("beta")).toBe(names.indexOf("alpha") + 1);
  });
});

describe("trackNames", () => {
  it("names a name that exists on both sides once, with no note", () => {
    const { model } = modelFor(
      base,
      [{ name: "main", tipHash: "c2" }, { name: "mine", tipHash: "f1" }],
      [{ name: "main", tipHash: "c2" }, { name: "theirs", tipHash: "f1" }]
    );
    expect(trackNames(trackNamed(model, "main")!, true)).toEqual([{ name: "main", colorSlot: 0 }]);
  });

  it("lists both names of an alias pair, each with the note for the side it exists on", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("a1", ["c2"], "2026-01-03T00:00:00Z"),
      commit("old", ["c1"], "2026-01-01T12:00:00Z"),
    ];
    const { model } = modelFor(
      commits,
      [{ name: "main", tipHash: "c2" }, { name: "gh-name", tipHash: "old" }, { name: "local-name", tipHash: "a1" }],
      [{ name: "main", tipHash: "c2" }, { name: "gh-name", tipHash: "a1" }]
    );
    const names = trackNames(trackNamed(model, "gh-name")!, true);
    expect(names.map((n) => n.name)).toEqual(["gh-name", "local-name"]);
    expect(names[0].note).toBeUndefined(); // gh-name exists on both sides (stale copy on your machine)
    expect(names[1].note).toBe("name only on your machine");
  });

  it("writes no notes when there is no GitHub copy to compare with", () => {
    const { model } = modelFor(base, [{ name: "main", tipHash: "c2" }, { name: "feat", tipHash: "f1" }], []);
    expect(model.tracks.flatMap((t) => trackNames(t, model.hasGithub)).every((n) => n.note === undefined)).toBe(true);
  });
});

describe("tracksFromGraph", () => {
  it("builds machine-only tracks for a hand-built graph that carries no tip lists", () => {
    const model = tracksFromGraph({
      lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
      commits: [
        { hash: "a", message: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "b", message: "b", authorDate: "2026-01-02T00:00:00Z", lane: 0, x: 1, isMerge: false },
      ],
    });
    expect(model.hasGithub).toBe(false);
    expect(model.tracks[0].strands).toEqual([
      { side: "machine", name: "main", colorSlot: 0, fromHash: null, tipHash: "b" },
    ]);
    expect(model.tracks[0].ticks).toEqual(["a", "b"]);
  });
});
