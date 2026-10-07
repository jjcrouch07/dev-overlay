import { describe, it, expect } from "vitest";
import { buildScene, naturalRowsHeight, ROW_PX } from "../../src/graph/track-scene";
import { commit, modelFor } from "./track-fixtures";

const DAY = 86_400_000;
const day = (n: number) => `2026-02-${String(n).padStart(2, "0")}T12:00:00Z`;
const run = [
  commit("a", [], day(1)),
  commit("b", ["a"], day(2)),
  commit("c", ["b"], day(3)),
  commit("d", ["c"], day(4)),
  commit("e", ["d"], day(5)),
  commit("f", ["e"], day(6)),
];

function sceneFor(names: Array<[string, string]>, opts: { pxPerDay?: number; focusLane?: number } = {}) {
  const tips = [{ name: "main", tipHash: "f" }, ...names.map(([name, tipHash]) => ({ name, tipHash }))];
  const fixture = modelFor(run, tips, tips);
  const start = Date.parse(day(1));
  const pxPerDay = opts.pxPerDay ?? 100;
  const xOfMs = (ms: number) => 200 + ((ms - start) / DAY) * pxPerDay;
  const scene = buildScene({ graph: fixture.graph, model: fixture.model, xOfMs, pxPerDay, top: 40, left: 0, right: 100000, focusLane: opts.focusLane });
  return { ...fixture, scene, xOfMs };
}

describe("buildScene: pills for names on trunk commits", () => {
  it("draws a pill over the commit the name points at, with a stem down to the trunk strand", () => {
    const { scene, xOfMs } = sceneFor([["done", "c"]]);
    expect(scene.rows).toHaveLength(1); // no row for the name
    const [pill] = scene.pills;
    expect(pill.text).toBe("done");
    expect(pill.x).toBeCloseTo(xOfMs(Date.parse(day(3))));
    expect(pill.y).toBeLessThan(scene.rows[0].y - 40); // clear of the tallest bar
    expect(pill.stemTo).toBeGreaterThan(pill.stemFrom);
  });

  it("the hover says only what git knows: a name on a main commit with no commits of its own", () => {
    const { scene } = sceneFor([["done", "c"]]);
    const words = scene.pills[0].hover;
    expect(words).toContain("done is a branch name on main commit");
    expect(words).toContain("Git does not record which");
    expect(words).not.toMatch(/estimate|probably/i);
  });

  it("pills that would touch share one pill: first name and a count", () => {
    const { scene } = sceneFor([["one", "c"], ["two", "d"], ["three", "e"]], { pxPerDay: 5 });
    expect(scene.pills).toHaveLength(1);
    expect(scene.pills[0].text).toBe("one +2");
    expect(scene.pills[0].names).toEqual(["one", "two", "three"]);
  });

  it("pills far apart stay separate", () => {
    const { scene } = sceneFor([["one", "b"], ["two", "e"]], { pxPerDay: 300 });
    expect(scene.pills.map((p) => p.text)).toEqual(["one", "two"]);
  });

  it("the trunk row has room for the pills and for the rail's list of names", () => {
    const withNames = sceneFor([["one", "c"], ["two", "e"]]);
    const without = sceneFor([]);
    expect(withNames.scene.rows[0].height).toBeGreaterThan(ROW_PX);
    expect(withNames.scene.rows[0].height).toBeGreaterThan(without.scene.rows[0].height);
    expect(withNames.scene.rows[0].namesOnTrunk!.entries.map((e) => e.name)).toEqual(["one", "two"]);
    expect(naturalRowsHeight(withNames.model)).toBe(withNames.scene.rows[0].height);
  });

  it("draws no pills while a branch is focused, and no estimate at any time", () => {
    const { scene } = sceneFor([["one", "c"]], { focusLane: 0 });
    expect(scene.pills).toEqual([]);
    expect("estimates" in sceneFor([["one", "c"]]).scene).toBe(false);
  });
});
