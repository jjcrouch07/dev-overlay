import { describe, it, expect } from "vitest";
import { buildLedger } from "../../src/graph/ledger-model";
import { formatShortDate } from "../../src/format";
import { commit, modelFor, talonShaped, trackNamed } from "./track-fixtures";

// talonShaped tracks (lane: name): 1 newest-as-of-8/26 (GitHub only, forks m4, merged by m5 on main);
// 6 the alias pair feature/physical-expiry-tracking | merge/all-features-into-physicals (own commit x, forks m5, merged by j);
// 2 standings (machine only, forks m3, merged into x); 4 tryout (machine only, forks off s1 which is standings', merged into x);
// 3 and 5 are stubs on main commits m4 and m3.
const f = talonShaped();
const { graph, model } = modelFor(f.commits, f.localTips, f.remoteTips);
const ledger = buildLedger(graph, model);
const date = (hash: string) => formatShortDate(graph.commits.find((c) => c.hash === hash)!.authorDate);

describe("buildLedger rows", () => {
  it("lists branches with commits in tree order: a branch sits under the branch it merged into", () => {
    expect(ledger.branches.map((r) => r.id)).toEqual(["lane:1", "lane:6", "lane:2", "lane:4"]);
    expect(ledger.branches.map((r) => r.depth)).toEqual([0, 0, 1, 1]);
  });

  it("puts the picked trunk right under main, with its branches below it", () => {
    const picked = { ...graph, lanes: graph.lanes.map((l) => (l.index === 6 ? { ...l, isMergeTarget: true } : l)) };
    const l = buildLedger(picked, model);
    expect(l.branches.map((r) => r.id)).toEqual(["lane:6", "lane:2", "lane:4", "lane:1"]);
    expect(l.branches.map((r) => r.depth)).toEqual([0, 1, 1, 0]);
  });

  it("says where each started and where it ended", () => {
    const byId = Object.fromEntries(ledger.branches.map((r) => [r.id, r]));
    expect(byId["lane:1"].startedFrom).toBe(`main · ${date("m4")}`);
    expect(byId["lane:1"].endedText).toBe(`→ main · ${date("m5")}`);
    expect(byId["lane:2"].endedText).toBe(`→ feature/physical-expiry-tracking · ${date("x")}`);
    // tryout forked off the standings branch's commit, not off main
    expect(byId["lane:4"].startedFrom).toBe(`feature/standings-inclusion · ${date("s1")}`);
    expect(byId["lane:4"].parentLane).toBe(2);
  });

  it("every branch in talonShaped reaches main", () => {
    expect(ledger.branches.every((r) => r.inMain)).toBe(true);
  });

  it("keeps each branch's own commits and tips", () => {
    const standings = ledger.branches.find((r) => r.id === "lane:2")!;
    expect(standings.commitHashes).toEqual(["s1"]);
    expect(standings.tips).toEqual(["s1"]);
    const pair = ledger.branches.find((r) => r.id === "lane:6")!;
    expect(pair.tips).toEqual(["x"]);
    expect(pair.names.map((n) => n.name)).toEqual(["feature/physical-expiry-tracking", "merge/all-features-into-physicals"]);
  });

  it("says which side has it, and flags a stale copy", () => {
    const byId = Object.fromEntries(ledger.branches.map((r) => [r.id, r]));
    expect(byId["lane:1"].where).toBe("only on GitHub");
    expect(byId["lane:2"].where).toBe("only on your machine");
    expect(byId["lane:6"].where).toContain("GitHub and your machine");
    expect(byId["lane:6"].where).toContain("your copy of feature/physical-expiry-tracking is at a different commit");
    expect(ledger.mainWhere).toBe("GitHub and your machine, at different commits");
  });

  it("lists names on main commits, oldest commit first, each with its date and side", () => {
    expect(ledger.names.map((n) => [n.name, n.hash, n.onMain, n.where, n.dateText])).toEqual([
      ["feature/jv-roster-promotion", "m3", true, "only on your machine", date("m3")],
      ["feature/physical-notify-digest", "m4", true, "only on your machine", date("m4")],
    ]);
    expect(ledger.names[0].id).toBe("name:feature/jv-roster-promotion@m3");
    expect(ledger.names[0].tips).toEqual(["m3"]);
  });
});

describe("buildLedger edge cases", () => {
  const c = [commit("a1", [], "2026-02-01T00:00:00Z"), commit("a2", ["a1"], "2026-02-02T00:00:00Z"), commit("u1", ["a1"], "2026-02-03T00:00:00Z")];

  it("a repo with only main has one line of its own and nothing else", () => {
    const tips = [{ name: "main", tipHash: "a2" }];
    const { graph: g, model: m } = modelFor(c.slice(0, 2), tips, tips);
    const l = buildLedger(g, m);
    expect(l.branches).toEqual([]);
    expect(l.names).toEqual([]);
    expect(l.mainName).toBe("main");
  });

  it("without a GitHub copy of the trunk everything is only on your machine", () => {
    const local = [{ name: "main", tipHash: "a2" }, { name: "work", tipHash: "u1" }];
    const { graph: g, model: m } = modelFor(c, local, []);
    const l = buildLedger(g, m);
    expect(l.hasGithub).toBe(false);
    expect(l.branches[0].where).toBe("only on your machine");
    expect(l.mainWhere).toBe("only on your machine");
  });

  it("an unmerged branch is not in main and has no ended text", () => {
    const tips = [{ name: "main", tipHash: "a2" }, { name: "work", tipHash: "u1" }];
    const { graph: g, model: m } = modelFor(c, tips, tips);
    const row = buildLedger(g, m).branches[0];
    expect(row).toMatchObject({ inMain: false, targetLane: null, endedText: "", commitHashes: ["u1"] });
  });

  it("a merge target that is not a track falls back to main", () => {
    const withoutPair = { ...model, tracks: model.tracks.filter((t) => t.laneIndex !== 6) };
    const row = buildLedger(graph, withoutPair).branches.find((r) => r.id === "lane:2")!;
    expect(row.targetLane).toBe(0);
    expect(row.endedText).toBe(`→ main · ${date("x")}`);
    expect(row.inMain).toBe(true);
  });

  it("a stub whose tip is on another branch's commit is a name row that is not on main", () => {
    const tips = [{ name: "main", tipHash: "a2" }, { name: "work", tipHash: "u1" }, { name: "ptr", tipHash: "u1" }];
    const { graph: g, model: m } = modelFor(c, tips, tips);
    const l = buildLedger(g, m);
    expect(trackNamed(m, "ptr")!.stub).toBe(true);
    expect(l.names.map((n) => [n.name, n.onMain])).toEqual([["ptr", false]]);
    expect(l.names[0].where).toBe("GitHub and your machine");
  });
});
