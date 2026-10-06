import { describe, it, expect } from "vitest";
import { buildScene, naturalRowsHeight, describeTrackAt, ROW_PX, ROW_TWO_NAMES_PX } from "../../src/graph/track-scene";
import { tracksFromGraph } from "../../src/graph/build-tracks";
import { STRAND_OFFSET_PX } from "../../src/graph/track-geometry";
import { commit, modelFor, talonShaped, trackNamed } from "./track-fixtures";
import type { CommitGraph } from "../../src/types";

const DAY = 86_400_000;

// x = 100 + days since the first commit * pxPerDay, so a commit's x is easy to read in a test.
function sceneFor(
  fixture: ReturnType<typeof modelFor>,
  opts: { pxPerDay?: number; right?: number; rowScale?: number } = {}
) {
  const { graph, model } = fixture;
  const start = Math.min(...graph.commits.map((c) => Date.parse(c.authorDate)));
  const pxPerDay = opts.pxPerDay ?? 10;
  const xOfMs = (ms: number) => 100 + ((ms - start) / DAY) * pxPerDay;
  const scene = buildScene({ graph, model, xOfMs, pxPerDay, top: 40, left: 0, right: opts.right ?? 100000, rowScale: opts.rowScale });
  return { graph, model, scene, xOfMs };
}

// A name pointing at a commit of another branch (not the trunk) is a stub with a row of its own.
const branchStubFixture = () => {
  const commits = [
    commit("c1", [], "2026-01-01T00:00:00Z"),
    commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
    commit("f1", ["c2"], "2026-01-03T00:00:00Z"),
    commit("c3", ["c2"], "2026-01-04T00:00:00Z"),
  ];
  const tips = [{ name: "main", tipHash: "c3" }, { name: "work", tipHash: "f1" }, { name: "ptr", tipHash: "f1" }];
  return modelFor(commits, tips, tips);
};

// main c1 c2 c3 m4; branch f from c2 merged by m4. Both sides everywhere. Days 0,1,2,3 and f1 at 1.5.
const both = (name: string, tip: string) => [{ name, tipHash: tip }];
const mergedFixture = () => {
  const commits = [
    commit("c1", [], "2026-01-01T00:00:00Z"),
    commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
    commit("f1", ["c2"], "2026-01-02T12:00:00Z"),
    commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
    commit("m4", ["c3", "f1"], "2026-01-04T00:00:00Z"),
  ];
  const tips = [...both("main", "m4"), ...both("f", "f1")];
  return modelFor(commits, tips, tips);
};

describe("buildScene rows", () => {
  it("stacks rows from the top margin in model order: trunk first, 50px each", () => {
    const { scene } = sceneFor(mergedFixture());
    expect(scene.rows).toHaveLength(2);
    expect(scene.rows[0]).toMatchObject({ top: 40, height: ROW_PX, y: 65 });
    expect(scene.rows[1]).toMatchObject({ top: 90, height: ROW_PX, y: 115 });
    expect(scene.bottom).toBe(140);
  });

  it("gives a track that carries two names a taller row", () => {
    const f = talonShaped();
    const { scene } = sceneFor(modelFor(f.commits, f.localTips, f.remoteTips));
    const pair = scene.rows.find((r) => r.names.length === 2)!;
    expect(pair.height).toBe(ROW_TWO_NAMES_PX);
  });

  it("scales row heights when asked to squeeze", () => {
    const { scene } = sceneFor(mergedFixture(), { rowScale: 0.8 });
    expect(scene.rows[0].height).toBeCloseTo(40);
  });

  it("naturalRowsHeight sums the unscaled heights", () => {
    expect(naturalRowsHeight(mergedFixture().model)).toBe(100);
  });
});

describe("buildScene strands", () => {
  it("puts the GitHub strand above the row centre and the machine strand below, and starts a branch at its fork", () => {
    const { scene } = sceneFor(mergedFixture());
    const f = scene.rows[1];
    expect(f.strands.map((s) => [s.side, s.y])).toEqual([
      ["github", 113],
      ["machine", 117],
    ]);
    // c2 (the fork) is at x 110 and f1 at 115. The fork connector's 12px corner lands at 122, where the
    // line begins; this branch is shorter than its own corner, so the line is just that point.
    expect(f.strands[0]).toMatchObject({ x0: 122, x1: 122 });
  });

  it("starts a branch's line where the fork connector's corner lands, and makes both strands come out of that one point", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("f1", ["c2"], "2026-01-05T00:00:00Z"),
      commit("c3", ["c2"], "2026-01-06T00:00:00Z"),
    ];
    const tips = [...both("main", "c3"), ...both("f", "f1")];
    const { scene } = sceneFor(modelFor(commits, tips, tips));
    const [github, machine] = scene.rows[1].strands;
    // fork c2 at x 110, corner ends at 122; f1 at x 140
    expect([github.x0, github.x1]).toEqual([122, 140]);
    expect(github.d).toBe("M 122 113 L 140 113");
    // the dashed strand starts where the dashed half of the connector ends: its own height, 4px
    // further left (the connector's dashed copy is shifted by -4, +4), so the two join
    expect(machine.d).toBe("M 118 117 L 140 117");
    const fork = scene.connectors.find((c) => c.kind === "fork")!;
    expect(fork.machineShift).toEqual({ dx: -4, dy: 4 });
    expect(machine.x0).toBe(122 + fork.machineShift!.dx);
  });

  it("starts the trunk at its first commit and ends each side at that side's tip", () => {
    const f = talonShaped();
    const { scene, graph } = sceneFor(modelFor(f.commits, f.localTips, f.remoteTips), { pxPerDay: 1 });
    const trunk = scene.rows[0];
    const start = Date.parse(graph.commits.find((c) => c.hash === "m1")!.authorDate);
    const xOf = (h: string) => 100 + ((Date.parse(graph.commits.find((c) => c.hash === h)!.authorDate) - start) / DAY) * 1;
    expect(trunk.strands.find((s) => s.side === "github")).toMatchObject({ x0: xOf("m1"), x1: xOf("top") });
    expect(trunk.strands.find((s) => s.side === "machine")).toMatchObject({ x0: xOf("m1"), x1: xOf("m2") });
  });

  it("draws a stub 14px long at the commit it points to", () => {
    const { scene, graph } = sceneFor(branchStubFixture());
    const ptr = scene.rows.find((r) => r.names[0].name === "ptr")!;
    expect(ptr.stub).toBe(true);
    expect(ptr.strands).toHaveLength(2);
    expect(ptr.strands[0].x1 - ptr.strands[0].x0).toBe(14);
    const start = Math.min(...graph.commits.map((c) => Date.parse(c.authorDate)));
    // the stub starts after the connector's 12px corner, so all 14px of it show
    expect(ptr.strands[0].x0).toBeCloseTo(100 + ((Date.parse("2026-01-03T00:00:00Z") - start) / DAY) * 10 + 12);
  });

  it("pinches where a branch forks off and both strands exist, clipping the solid strand around the centre", () => {
    const { scene } = sceneFor(mergedFixture());
    const trunk = scene.rows[0];
    expect(trunk.zones).toHaveLength(1);
    expect(trunk.zones[0].centers).toEqual([110]);
    const github = trunk.strands[0];
    expect(github.solidRanges).toEqual([
      [100, 107],
      [113, 130],
    ]);
    expect(trunk.strands[1].d).toContain("C"); // the dashed strand tapers through the pinch
    expect(scene.rows[1].zones).toEqual([]);
    expect(scene.rows[1].strands[0].d).not.toContain("C");
  });

  it("does not pinch where only one strand exists at the attach point", () => {
    const f = talonShaped();
    const { scene } = sceneFor(modelFor(f.commits, f.localTips, f.remoteTips));
    // main's machine strand stops at m2; every branch attaches after that
    expect(scene.rows[0].zones).toEqual([]);
  });

  it("drops a strand whose tip is not in the log instead of throwing", () => {
    const fixture = mergedFixture();
    fixture.model.tracks[1].strands[0].tipHash = "not-in-the-log";
    const { scene } = sceneFor(fixture);
    expect(scene.rows[1].strands.map((s) => s.side)).toEqual(["machine"]);
  });

  it("never lets a strand run backwards when its tip is dated before its fork", () => {
    const commits = [
      commit("c1", [], "2026-01-05T00:00:00Z"),
      commit("f1", ["c1"], "2026-01-01T00:00:00Z"), // dated before its parent (clock skew)
    ];
    const tips = [...both("main", "c1"), ...both("f", "f1")];
    const { scene } = sceneFor(modelFor(commits, tips, tips));
    for (const s of scene.rows[1].strands) expect(s.x1).toBeGreaterThanOrEqual(s.x0);
    expect(JSON.stringify(scene)).not.toContain("NaN");
  });

  it("marks your stale copy of a GitHub name with a short dashed stub on the pair's track", () => {
    const f = talonShaped();
    const { scene } = sceneFor(modelFor(f.commits, f.localTips, f.remoteTips));
    const pair = scene.rows.find((r) => r.names.length === 2)!;
    expect(pair.staleStub).toMatchObject({ name: "feature/physical-expiry-tracking", hash: "m3" });
    expect(pair.staleStub!.x1 - pair.staleStub!.x0).toBe(14);
    expect(scene.connectors.some((c) => c.kind === "stale")).toBe(true);
  });

  it("hangs the stale stub from the commit it points at: the connector drops at that commit's x and its corner lands where the stub starts", () => {
    const f = talonShaped();
    const { scene, xOfMs, graph } = sceneFor(modelFor(f.commits, f.localTips, f.remoteTips));
    const pair = scene.rows.find((r) => r.names.length === 2)!;
    const stub = pair.staleStub!;
    const stale = scene.connectors.find((c) => c.kind === "stale")!;
    const commitX = xOfMs(Date.parse(graph.commits.find((c) => c.hash === stub.hash)!.authorDate));
    const [, startX] = /^M ([\d.-]+) /.exec(stale.d)!;
    const [, endX, endY] = /([\d.-]+) ([\d.-]+)$/.exec(stale.d)!;
    expect(Number(startX)).toBeCloseTo(commitX, 1); // the vertical is at the commit, not 12px to its right
    expect(Number(endX)).toBeCloseTo(stub.x0, 1); // the corner ends exactly where the stub begins
    expect(Number(endY)).toBeCloseTo(stub.y, 1);
  });
});

describe("buildScene connectors", () => {
  it("drops from the parent at the exact x of the fork commit into the child row", () => {
    const { scene } = sceneFor(mergedFixture());
    const fork = scene.connectors.find((c) => c.kind === "fork")!;
    expect(fork.d).toBe("M 110 65 V 101 Q 110 113 122 113");
  });

  it("runs along the child and rises at the exact x of the merge commit", () => {
    const { scene } = sceneFor(mergedFixture());
    const merge = scene.connectors.find((c) => c.kind === "merge")!;
    // the branch's line ends at 122 (where its fork corner lands); the corner at the merge shrinks to the 8px of room
    expect(merge.d).toBe("M 122 113 H 122 Q 130 113 130 105 V 65");
  });

  it("a stub gets a fork connector and no merge connector", () => {
    const fixture = branchStubFixture();
    const { scene } = sceneFor(fixture);
    const lane = trackNamed(fixture.model, "ptr")!.laneIndex;
    expect(scene.connectors.filter((c) => c.laneIndex === lane).map((c) => c.kind)).toEqual(["fork"]);
  });
});

describe("buildScene ticks", () => {
  it("draws bars, not ticks, below 30 px/day: every commit is in a mark, and the marks are not yet ticks", () => {
    const { scene } = sceneFor(mergedFixture(), { pxPerDay: 10 });
    expect(scene.tickOpacity).toBe(0);
    expect(scene.ticks.flatMap((t) => t.hashes).sort()).toEqual(["c1", "c2", "c3", "f1", "m4"]);
  });

  it("draws a tick per commit at full strength from 60 px/day, up and down for a commit on both sides", () => {
    const { scene } = sceneFor(mergedFixture(), { pxPerDay: 60 });
    expect(scene.tickOpacity).toBe(1);
    expect(scene.ticks).toHaveLength(5);
    expect(scene.ticks.every((t) => t.up && t.down)).toBe(true);
  });

  it("makes the commits a branch attaches to thicker (attach)", () => {
    const { scene } = sceneFor(mergedFixture(), { pxPerDay: 60 });
    expect(scene.ticks.filter((t) => t.attach).map((t) => t.hash).sort()).toEqual(["c2", "m4"]);
  });

  it("reaches up only for a commit only GitHub has, down only for one only you have", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("l1", ["c1"], "2026-01-02T00:00:00Z"),
      commit("g1", ["c1"], "2026-01-03T00:00:00Z"),
    ];
    const { scene } = sceneFor(
      modelFor(commits, [{ name: "main", tipHash: "c1" }, { name: "wip", tipHash: "l1" }], [{ name: "main", tipHash: "g1" }]),
      { pxPerDay: 60 }
    );
    const tick = (h: string) => scene.ticks.find((t) => t.hash === h)!;
    expect([tick("g1").up, tick("g1").down]).toEqual([true, false]);
    expect([tick("l1").up, tick("l1").down]).toEqual([false, true]);
    expect([tick("c1").up, tick("c1").down]).toEqual([true, true]);
  });

  it("only draws ticks near the visible window", () => {
    const { scene } = sceneFor(mergedFixture(), { pxPerDay: 60, right: 170 });
    // c1, c2, f1 are at x = 100, 160, 190; c3 and m4 at 220, 280: beyond right + 30 = 200
    expect(scene.ticks.map((t) => t.hash).sort()).toEqual(["c1", "c2", "f1"]);
  });

  it("draws no up ticks at all without a GitHub copy of the trunk", () => {
    const commits = [commit("c1", [], "2026-01-01T00:00:00Z"), commit("c2", ["c1"], "2026-01-02T00:00:00Z")];
    const { scene } = sceneFor(modelFor(commits, [{ name: "main", tipHash: "c2" }], []), { pxPerDay: 60 });
    expect(scene.ticks.every((t) => !t.up && t.down)).toBe(true);
  });
});

describe("buildScene newest line", () => {
  it("sits at your newest commit and says how many commits GitHub has past it", () => {
    const f = talonShaped();
    const { scene } = sceneFor(modelFor(f.commits, f.localTips, f.remoteTips));
    expect(scene.newestLine!.label).toMatch(/^your newest commit · /);
    expect(scene.newestLine!.hover).toContain("2 newer commits"); // j and top
  });

  it("says you are level when GitHub has nothing newer", () => {
    const { scene } = sceneFor(mergedFixture());
    expect(scene.newestLine!.hover).toContain("level with GitHub");
  });

  it("is absent without a GitHub copy of the trunk", () => {
    const commits = [commit("c1", [], "2026-01-01T00:00:00Z")];
    const { scene } = sceneFor(modelFor(commits, [{ name: "main", tipHash: "c1" }], []));
    expect(scene.newestLine).toBeUndefined();
  });
});

describe("review focus", () => {
  it("draws a single commit with no NaN anywhere (zero time span)", () => {
    const commits = [commit("c1", [], "2026-01-01T00:00:00Z")];
    const { scene } = sceneFor(modelFor(commits, [{ name: "main", tipHash: "c1" }], [{ name: "main", tipHash: "c1" }]), {
      pxPerDay: 60,
    });
    expect(scene.rows).toHaveLength(1);
    expect(scene.ticks).toHaveLength(1);
    expect(JSON.stringify(scene)).not.toContain("NaN");
  });

  it("holds no ticks for tens of thousands of commits when zoomed out", () => {
    const n = 20000;
    const graph: CommitGraph = {
      lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
      commits: Array.from({ length: n }, (_, i) => ({
        hash: `h${i}`,
        message: "m",
        authorDate: new Date(Date.UTC(2020, 0, 1) + i * 3_600_000).toISOString(),
        lane: 0,
        x: i,
        isMerge: false,
      })),
    };
    const model = tracksFromGraph(graph);
    const scene = buildScene({ graph, model, xOfMs: (ms) => ms / DAY, pxPerDay: 1, top: 0, left: 0, right: 1000 });
    expect(scene.ticks).toEqual([]);
    expect(scene.rows[0].strands).toHaveLength(1);
  });

  it("draws a merge dated before the branch's last commit without running backwards", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("f1", ["c2"], "2026-01-05T00:00:00Z"),
      commit("m3", ["c2", "f1"], "2026-01-03T00:00:00Z"), // dated before f1
    ];
    const tips = [...both("main", "m3"), ...both("f", "f1")];
    const { scene } = sceneFor(modelFor(commits, tips, tips));
    expect(JSON.stringify(scene.connectors)).not.toContain("NaN");
  });
});

describe("a rebased branch (its commits are dated before the commit it now forks from)", () => {
  // git rebase keeps author dates: f1 and f2 (Jan 2, 3) now sit on c2 (Jan 5).
  const fixture = () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-05T00:00:00Z"),
      commit("c3", ["c2"], "2026-01-06T00:00:00Z"),
      commit("f1", ["c2"], "2026-01-02T00:00:00Z"),
      commit("f2", ["f1"], "2026-01-03T00:00:00Z"),
    ];
    const tips = [...both("main", "c3"), ...both("f", "f2")];
    return modelFor(commits, tips, tips);
  };

  it("still has a line under its commits that reaches the fork connector", () => {
    const { scene } = sceneFor(fixture());
    const f = scene.rows[1];
    // x = 100 + days: f1 110, f2 120, fork c2 140
    for (const s of f.strands) {
      expect(s.x0).toBe(110);
      expect(s.x1).toBe(140);
    }
  });

  it("keeps the trunk's name-based end: a commit past the tip does not stretch the machine strand", () => {
    const f = talonShaped();
    const { scene } = sceneFor(modelFor(f.commits, f.localTips, f.remoteTips), { pxPerDay: 1 });
    const machine = scene.rows[0].strands.find((s) => s.side === "machine")!;
    const github = scene.rows[0].strands.find((s) => s.side === "github")!;
    expect(machine.x1).toBeLessThan(github.x1);
  });
});

describe("describeTrackAt", () => {
  it("says which sides have the branch at a point", () => {
    const { scene } = sceneFor(mergedFixture());
    const trunk = scene.rows[0];
    expect(describeTrackAt(trunk, 120, true)).toBe("on GitHub and your machine");
    expect(describeTrackAt(trunk, 5000, true)).toBe("this branch has no line here");
    expect(describeTrackAt(trunk, 120, false)).toBe("on your machine");
  });
});

describe("connector sides", () => {
  const connectorsOf = (f: ReturnType<typeof modelFor>) => sceneFor(f).scene.connectors;

  it("a branch on both sides gets a both connector with a shifted machine copy", () => {
    const fork = connectorsOf(mergedFixture()).find((c) => c.kind === "fork")!;
    expect(fork.sides).toBe("both");
    expect(fork.machineShift).toEqual({ dx: -4, dy: 4 }); // child row is below the trunk: nested, outer corner on the left
    const merge = connectorsOf(mergedFixture()).find((c) => c.kind === "merge")!;
    expect(merge.sides).toBe("both");
    expect(merge.machineShift).toEqual({ dx: 4, dy: 4 }); // lands on the trunk above: outer corner on the right
  });

  it("a merge dated before its strand's end runs backwards and nests the other way", () => {
    // m3 (Jan 4) is dated before f2's tip (Jan 5): the merge connector runs left, then up.
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("f1", ["c2"], "2026-01-02T12:00:00Z"),
      commit("f2", ["f1"], "2026-01-05T00:00:00Z"),
      commit("m3", ["c2", "f2"], "2026-01-04T00:00:00Z"),
    ];
    const tips = [{ name: "main", tipHash: "m3" }, { name: "f", tipHash: "f2" }];
    const merge = connectorsOf(modelFor(commits, tips, tips)).find((c) => c.kind === "merge")!;
    expect(merge.sides).toBe("both");
    expect(merge.machineShift).toEqual({ dx: -4, dy: 4 });
  });

  it("a branch only on your machine gets a machine connector with no shift", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("f1", ["c2"], "2026-01-02T12:00:00Z"),
    ];
    const main = [{ name: "main", tipHash: "c2" }];
    const fixture = modelFor(commits, [...main, { name: "f", tipHash: "f1" }], main);
    const fork = connectorsOf(fixture).find((c) => c.kind === "fork")!;
    expect(fork.sides).toBe("machine");
    expect(fork.machineShift).toBeUndefined();
  });

  it("a branch only on GitHub gets a github connector", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("f1", ["c2"], "2026-01-02T12:00:00Z"),
    ];
    const main = [{ name: "main", tipHash: "c2" }];
    const fixture = modelFor(commits, main, [...main, { name: "f", tipHash: "f1" }]);
    const fork = connectorsOf(fixture).find((c) => c.kind === "fork")!;
    expect(fork.sides).toBe("github");
  });

  it("with no GitHub at all every connector is machine", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("f1", ["c2"], "2026-01-02T12:00:00Z"),
      commit("m3", ["c2", "f1"], "2026-01-03T00:00:00Z"),
    ];
    const tips = [{ name: "main", tipHash: "m3" }, { name: "f", tipHash: "f1" }];
    const connectors = connectorsOf(modelFor(commits, tips, []));
    expect(connectors.length).toBeGreaterThan(0);
    expect(connectors.every((c) => c.sides === "machine")).toBe(true);
  });

  it("a merge is machine-only when only the machine strand reaches its end", () => {
    // f is on both sides up to f1; f2 and the merge into main exist only on your machine.
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("f1", ["c2"], "2026-01-02T12:00:00Z"),
      commit("f2", ["f1"], "2026-01-03T00:00:00Z"),
      commit("m3", ["c2", "f2"], "2026-01-04T00:00:00Z"),
    ];
    const fixture = modelFor(commits, [{ name: "main", tipHash: "m3" }, { name: "f", tipHash: "f2" }], [{ name: "main", tipHash: "c2" }, { name: "f", tipHash: "f1" }]);
    const merge = connectorsOf(fixture).find((c) => c.kind === "merge");
    expect(merge).toBeDefined();
    expect(merge!.sides).toBe("machine");
  });
});

describe("strand gap", () => {
  it("keeps the GitHub and machine strands 4px apart, centred on the row", () => {
    const { scene } = sceneFor(mergedFixture());
    const row = scene.rows[0];
    const github = row.strands.find((s) => s.side === "github")!;
    const machine = row.strands.find((s) => s.side === "machine")!;
    expect(STRAND_OFFSET_PX).toBe(2);
    expect(machine.y - github.y).toBe(4);
    expect((machine.y + github.y) / 2).toBe(row.y);
  });
});
