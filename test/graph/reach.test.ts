import { describe, it, expect } from "vitest";
import { makeReach } from "../../src/graph/reach";
import { modelFor, talonShaped } from "./track-fixtures";

// talonShaped: m1..m5 trunk; s1 (standings) forks m3; t1 (tryout) sits on s1; n1 (newest) forks m4 and is merged by m5;
// x merges m5 and t1; j merges m5 and x; top follows j.
const f = talonShaped();
const { graph } = modelFor(f.commits, f.localTips, f.remoteTips);
const reach = makeReach(graph);

describe("makeReach", () => {
  it("is the tip and every ancestor", () => {
    expect(reach(["s1"])).toEqual(new Set(["s1", "m3", "m2", "m1"]));
    expect(reach(["m1"])).toEqual(new Set(["m1"]));
  });

  it("follows both parents of a merge commit", () => {
    expect(reach(["x"])).toEqual(new Set(["x", "m5", "t1", "s1", "m4", "n1", "m3", "m2", "m1"]));
  });

  it("is the union over several tips", () => {
    expect(reach(["t1", "n1"])).toEqual(new Set(["t1", "s1", "n1", "m4", "m3", "m2", "m1"]));
  });

  it("an unknown tip reaches only itself, and no tips reach nothing", () => {
    expect(reach(["nope"])).toEqual(new Set(["nope"]));
    expect(reach([])).toEqual(new Set());
  });

  it("is memoised for one tip", () => {
    expect(reach(["x"])).toBe(reach(["x"]));
  });

  it("treats a graph without parent links as every commit standing alone", () => {
    const bare = { lanes: [], commits: [{ hash: "a", message: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false }] };
    expect(makeReach(bare)(["a"])).toEqual(new Set(["a"]));
  });
});
