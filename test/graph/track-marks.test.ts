import { describe, it, expect } from "vitest";
import { buildScene } from "../../src/graph/track-scene";
import { tracksFromGraph } from "../../src/graph/build-tracks";
import { commit, modelFor } from "./track-fixtures";
import type { CommitGraph } from "../../src/types";

const DAY = 86_400_000;
const START = Date.parse("2026-01-01T00:00:00Z");

// main with 20 daily commits: you have d1..d10, GitHub has all 20 (d11..d20 are only on GitHub).
function runFixture() {
  const commits = Array.from({ length: 20 }, (_, i) =>
    commit(`d${i + 1}`, i === 0 ? [] : [`d${i}`], new Date(START + i * DAY).toISOString(), `commit ${i + 1}`)
  );
  return modelFor(commits, [{ name: "main", tipHash: "d10" }], [{ name: "main", tipHash: "d20" }]);
}

function sceneAt(f: ReturnType<typeof runFixture>, pxPerDay: number, shiftPx = 0, focusLane?: number) {
  return buildScene({
    graph: f.graph,
    model: f.model,
    xOfMs: (ms) => 100 + shiftPx + ((ms - START) / DAY) * pxPerDay,
    pxPerDay,
    top: 40,
    left: 0,
    right: 100000,
    ...(focusLane !== undefined ? { focusLane } : {}),
  });
}

describe("marks when zoomed out", () => {
  it("stand for stretches: fewer marks than commits, every commit in exactly one mark", () => {
    const scene = sceneAt(runFixture(), 2); // 2px apart, 6px stretches
    expect(scene.ticks.length).toBeGreaterThan(0);
    expect(scene.ticks.length).toBeLessThan(20);
    const all = scene.ticks.flatMap((t) => t.hashes);
    expect([...all].sort()).toEqual(Array.from({ length: 20 }, (_, i) => `d${i + 1}`).sort());
  });

  it("count what is only on GitHub, what is on both, and grow the strong bar with the count", () => {
    const scene = sceneAt(runFixture(), 2);
    const total = (key: "shared" | "github" | "local") => scene.ticks.reduce((n, t) => n + t[key], 0);
    expect(total("shared")).toBe(10);
    expect(total("github")).toBe(10);
    expect(total("local")).toBe(0);
    const onlyGithub = scene.ticks.filter((t) => t.github > 0 && t.shared === 0);
    const biggest = onlyGithub.reduce((a, b) => (b.github > a.github ? b : a));
    expect(biggest.github).toBeGreaterThan(1);
    expect(biggest.upStrong!.h).toBeGreaterThan(14);
    expect(biggest.upStrong!.h).toBeLessThanOrEqual(38);
  });

  it("draw commits on both sides faint and short, commits only on GitHub strong", () => {
    const scene = sceneAt(runFixture(), 2);
    const both = scene.ticks.find((t) => t.shared > 0 && t.github === 0)!;
    const gh = scene.ticks.find((t) => t.github > 0 && t.shared === 0)!;
    expect(both.upFaint!.op).toBeCloseTo(0.4, 2);
    expect(both.upStrong).toBeUndefined();
    expect(gh.upStrong!.op).toBe(1);
    expect(gh.upFaint).toBeUndefined();
  });

  it("start faint bars clear of the strands so they do not blur into the double line, and strong bars on it", () => {
    const scene = sceneAt(runFixture(), 2);
    const both = scene.ticks.find((t) => t.shared > 0 && t.github === 0)!;
    const gh = scene.ticks.find((t) => t.github > 0 && t.shared === 0)!;
    expect(both.upFaint!.gap).toBe(3);
    expect(both.downFaint!.gap).toBe(3);
    expect(gh.upStrong!.gap).toBe(0);
    // and the gap closes completely by the time they are ticks
    const near = sceneAt(runFixture(), 60).ticks.find((t) => t.hash === "d1")!;
    expect(near.upFaint!.gap).toBe(0);
    expect(near.downFaint!.gap).toBe(0);
  });

  it("make faint bars tall enough to read: a busy stretch reaches well past the strands", () => {
    const scene = sceneAt(runFixture(), 2);
    const busiest = scene.ticks.filter((t) => t.shared > 0).reduce((a, b) => (b.shared > a.shared ? b : a));
    expect(busiest.shared).toBeGreaterThan(1);
    expect(busiest.upFaint!.h).toBeGreaterThanOrEqual(8);
  });

  it("report how far the bars have resolved into ticks", () => {
    expect(sceneAt(runFixture(), 2).tickOpacity).toBe(0);
    expect(sceneAt(runFixture(), 45).tickOpacity).toBeCloseTo(0.5);
    expect(sceneAt(runFixture(), 60).tickOpacity).toBe(1);
  });
});

describe("marks turn into ticks", () => {
  it("at 60 px/day every commit is its own mark, exactly a tick", () => {
    const scene = sceneAt(runFixture(), 60);
    expect(scene.ticks).toHaveLength(20);
    expect(scene.ticks.every((t) => t.hashes.length === 1)).toBe(true);
    const shared = scene.ticks.find((t) => t.hash === "d1")!;
    expect(shared.upFaint).toMatchObject({ h: 14, w: 1.5, op: 1 });
    expect(shared.downFaint).toMatchObject({ h: 14, w: 1.5, op: 1 });
    const gh = scene.ticks.find((t) => t.hash === "d15")!;
    expect(gh.upStrong).toMatchObject({ h: 14, w: 1.5, op: 1 });
    expect(gh.downFaint).toBeUndefined();
    expect(gh.downStrong).toBeUndefined();
  });

  it("a single commit is the same height at any zoom, and only its width and strength change", () => {
    // 100 days apart so they are never in one stretch
    const commits = [commit("a", [], "2026-01-01T00:00:00Z"), commit("b", ["a"], "2026-04-11T00:00:00Z")];
    const f = modelFor(commits, [{ name: "main", tipHash: "a" }], [{ name: "main", tipHash: "b" }]);
    const far = buildScene({ graph: f.graph, model: f.model, xOfMs: (ms) => 100 + ((ms - START) / DAY) * 2, pxPerDay: 2, top: 0, left: 0, right: 1e6 });
    const near = buildScene({ graph: f.graph, model: f.model, xOfMs: (ms) => 100 + ((ms - START) / DAY) * 60, pxPerDay: 60, top: 0, left: 0, right: 1e6 });
    const farB = far.ticks.find((t) => t.hash === "b")!.upStrong!;
    const nearB = near.ticks.find((t) => t.hash === "b")!.upStrong!;
    expect(farB.h).toBe(14);
    expect(nearB.h).toBe(14);
    expect(farB.w).toBeGreaterThan(nearB.w);
  });

  it("halfway through (45 px/day) the stretches are half as wide, so marks split", () => {
    const far = sceneAt(runFixture(), 25);
    const mid = sceneAt(runFixture(), 45);
    const near = sceneAt(runFixture(), 60);
    expect(far.ticks.length).toBeLessThanOrEqual(mid.ticks.length);
    expect(mid.ticks.length).toBeLessThanOrEqual(near.ticks.length);
  });

  it("group the same commits however far the view is panned", () => {
    const groups = (shift: number) =>
      sceneAt(runFixture(), 2, shift)
        .ticks.map((t) => [...t.hashes].sort().join("+"))
        .sort();
    expect(groups(0)).toEqual(groups(37));
    expect(groups(0)).toEqual(groups(-61));
  });

  it("show every commit on its own when one branch is focused, even zoomed far out", () => {
    const f = runFixture();
    const lane = f.model.tracks[0].laneIndex;
    const scene = sceneAt(f, 1, 0, lane);
    expect(scene.ticks).toHaveLength(20);
    expect(scene.ticks.every((t) => t.hashes.length === 1)).toBe(true);
  });
});

describe("marks stay cheap", () => {
  it("make a few marks, not tens of thousands, for a huge history", () => {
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
    const origin = Date.UTC(2020, 0, 1);
    const scene = buildScene({ graph, model, xOfMs: (ms) => (ms - origin) / DAY, pxPerDay: 1, top: 0, left: 0, right: 1000 });
    expect(scene.ticks.length).toBeGreaterThan(0);
    expect(scene.ticks.length).toBeLessThan(400);
    expect(scene.ticks.reduce((n2, t) => n2 + t.hashes.length, 0)).toBeLessThanOrEqual(n);
  });
});

describe("marks without GitHub", () => {
  it("have no GitHub half, only the faint machine half", () => {
    const commits = [commit("a", [], "2026-01-01T00:00:00Z"), commit("b", ["a"], "2026-01-02T00:00:00Z")];
    const f = modelFor(commits, [{ name: "main", tipHash: "b" }], []);
    const scene = sceneAt(f, 2);
    expect(scene.ticks.length).toBeGreaterThan(0);
    expect(scene.ticks.every((t) => !t.up && t.down)).toBe(true);
    expect(scene.ticks.every((t) => !t.upStrong && !t.upFaint && !t.downStrong)).toBe(true);
    expect(scene.ticks.every((t) => t.downFaint !== undefined)).toBe(true);
  });
});
