import { describe, it, expect } from "vitest";
import { buildLedger } from "../../src/graph/ledger-model";
import { highlightFor } from "../../src/graph/ledger-highlight";
import { makeReach } from "../../src/graph/reach";
import { commit, modelFor, talonShaped, trackNamed } from "./track-fixtures";

const f = talonShaped();
const { graph, model } = modelFor(f.commits, f.localTips, f.remoteTips);
const ledger = buildLedger(graph, model);
const reach = makeReach(graph);
const at = (rowId: string) => highlightFor(graph, model, ledger, rowId, reach);
const sorted = (s: Set<string>) => [...s].sort();

describe("highlightFor, branches that are in main", () => {
  it("lights the main history a branch started from, and colours only what it added", () => {
    const h = at("lane:2"); // standings: tip s1, forks m3
    expect(sorted(h.added)).toEqual(["s1"]);
    expect(sorted(h.neutral)).toEqual(["m1", "m2", "m3"]);
    expect(h.bandEndHash).toBe("s1");
    expect(h.ring).toBeNull();
  });

  it("a branch forked off another branch also lights that branch's commits", () => {
    const h = at("lane:4"); // tryout: tip t1 sits on standings' s1
    expect(sorted(h.added)).toEqual(["t1"]);
    expect(sorted(h.neutral)).toEqual(["m1", "m2", "m3", "s1"]);
    expect(h.bandEndHash).toBe("t1");
  });

  it("a branch that merged others lights everything merged into it", () => {
    const h = at("lane:6"); // the alias pair: own commit x, which merges m5 and t1
    expect(sorted(h.added)).toEqual(["x"]);
    expect(sorted(h.neutral)).toEqual(["m1", "m2", "m3", "m4", "m5", "n1", "s1", "t1"]);
    expect(h.bandEndHash).toBe("x");
  });

  it("a branch that was merged straight into main lights its own commit and the history before it", () => {
    const h = at("lane:1"); // newest: tip n1 forks m4
    expect(sorted(h.added)).toEqual(["n1"]);
    expect(sorted(h.neutral)).toEqual(["m1", "m2", "m3", "m4"]);
  });
});

describe("highlightFor, names", () => {
  it("a name has nothing it added: everything up to its commit is neutral, with a ring on the commit", () => {
    const jv = ledger.names.find((n) => n.name === "feature/jv-roster-promotion")!;
    const h = at(jv.id);
    expect([...h.added]).toEqual([]);
    expect(sorted(h.neutral)).toEqual(["m1", "m2", "m3"]);
    expect(h.ring).toBe("m3");
    expect(h.bandEndHash).toBe("m3");
    const notify = ledger.names.find((n) => n.name === "feature/physical-notify-digest")!;
    expect(sorted(at(notify.id).neutral)).toEqual(["m1", "m2", "m3", "m4"]);
  });
});

describe("highlightFor, other rows", () => {
  it("main and unknown rows light nothing", () => {
    for (const id of ["main", "lane:99"]) {
      const h = at(id);
      expect(h.neutral.size + h.added.size).toBe(0);
      expect(h.bandEndHash).toBeNull();
      expect(h.ring).toBeNull();
    }
  });

  it("an unmerged branch lights only the main history it started from; its own commit stays on its row", () => {
    const c = [
      commit("a1", [], "2026-02-01T00:00:00Z"),
      commit("a2", ["a1"], "2026-02-02T00:00:00Z"),
      commit("u1", ["a1"], "2026-02-03T00:00:00Z"),
      commit("a3", ["a2"], "2026-02-04T00:00:00Z"),
    ];
    const tips = [{ name: "main", tipHash: "a3" }, { name: "work", tipHash: "u1" }];
    const { graph: g, model: m } = modelFor(c, tips, tips);
    const l = buildLedger(g, m);
    const row = l.branches.find((r) => r.laneIndex === trackNamed(m, "work")!.laneIndex)!;
    const h = highlightFor(g, m, l, row.id, makeReach(g));
    expect(row.inMain).toBe(false);
    expect([...h.added]).toEqual([]);
    expect([...h.neutral]).toEqual(["a1"]);
    expect(h.bandEndHash).toBe("a1");
  });
});

describe("highlightFor, how commits reached a branch", () => {
  // main: m1 m2 m3 m4, m5 (merges newest). newest forks m1: n1, then n2 merges standings (s1, forked m3). So the main
  // commits m2 and m3 reached newest through standings, not through newest's own fork point.
  const c = [
    commit("m1", [], "2026-02-01T00:00:00Z"),
    commit("m2", ["m1"], "2026-02-02T00:00:00Z"),
    commit("m3", ["m2"], "2026-02-03T00:00:00Z"),
    commit("m4", ["m3"], "2026-02-06T00:00:00Z"),
    commit("n1", ["m1"], "2026-02-02T12:00:00Z"),
    commit("s1", ["m3"], "2026-02-04T00:00:00Z"),
    commit("n2", ["n1", "s1"], "2026-02-05T00:00:00Z"),
    commit("m5", ["m4", "n2"], "2026-02-07T00:00:00Z"),
  ];
  const tips = [{ name: "main", tipHash: "m5" }, { name: "newest", tipHash: "n2" }, { name: "standings", tipHash: "s1" }];
  const { graph: g, model: m } = modelFor(c, tips, tips);
  const l = buildLedger(g, m);
  const r = makeReach(g);
  const idOf = (name: string) => `lane:${trackNamed(m, name)!.laneIndex}`;
  const at = (id: string) => highlightFor(g, m, l, id, r);

  it("splits the main commits on a branch into the ones it forked from and the ones a merged-in branch carried", () => {
    const h = at(idOf("newest"));
    expect([...h.neutral].filter((x) => x.startsWith("m")).sort()).toEqual(["m1", "m2", "m3"]);
    expect(h.carried).toHaveLength(1);
    expect(h.carried[0].rowId).toBe(idOf("standings"));
    expect([...h.carried[0].hashes].sort()).toEqual(["m2", "m3"]);
  });

  it("lists what fed the branch and where it went on to, each with the merge commit", () => {
    const h = at(idOf("newest"));
    expect(h.route.feeders).toEqual([{ rowId: idOf("standings"), intoRowId: idOf("newest"), hash: "n2" }]);
    expect(h.route.exit).toEqual([{ rowId: idOf("newest"), intoRowId: "main", hash: "m5" }]);
  });

  it("the route of a branch that merged into another goes on through it to main", () => {
    const h = at(idOf("standings"));
    expect(h.route.feeders).toEqual([]);
    expect(h.route.exit).toEqual([
      { rowId: idOf("standings"), intoRowId: idOf("newest"), hash: "n2" },
      { rowId: idOf("newest"), intoRowId: "main", hash: "m5" },
    ]);
    expect(h.carried).toEqual([]);
  });

  it("joins a branch to the nearest branch it went into, not the one the model picked as its single merge", () => {
    // like talon-hub: standings went into newest, newest into exp, exp into main; exp's own merge also contains standings
    const d = [
      commit("m1", [], "2026-02-01T00:00:00Z"),
      commit("m2", ["m1"], "2026-02-02T00:00:00Z"),
      commit("m3", ["m2"], "2026-02-03T00:00:00Z"),
      commit("m4", ["m3"], "2026-02-06T00:00:00Z"),
      commit("n1", ["m1"], "2026-02-02T12:00:00Z"),
      commit("s1", ["m3"], "2026-02-04T00:00:00Z"),
      commit("n2", ["n1", "s1"], "2026-02-05T00:00:00Z"),
      commit("e1", ["m4"], "2026-02-06T12:00:00Z"),
      commit("x", ["e1", "n2"], "2026-02-07T00:00:00Z"),
      commit("m5", ["m4", "x"], "2026-02-08T00:00:00Z"),
    ];
    const t = [{ name: "main", tipHash: "m5" }, { name: "exp", tipHash: "x" }, { name: "newest", tipHash: "n2" }, { name: "standings", tipHash: "s1" }];
    const { graph: g2, model: m2 } = modelFor(d, t, t);
    const l2 = buildLedger(g2, m2);
    const r2 = makeReach(g2);
    const id = (name: string) => `lane:${trackNamed(m2, name)!.laneIndex}`;
    const h = highlightFor(g2, m2, l2, id("standings"), r2);
    expect(h.route.exit).toEqual([
      { rowId: id("standings"), intoRowId: id("newest"), hash: "n2" },
      { rowId: id("newest"), intoRowId: id("exp"), hash: "x" },
      { rowId: id("exp"), intoRowId: "main", hash: "m5" },
    ]);
    const e = highlightFor(g2, m2, l2, id("exp"), r2);
    expect(e.route.feeders).toEqual([
      { rowId: id("newest"), intoRowId: id("exp"), hash: "x" },
      { rowId: id("standings"), intoRowId: id("newest"), hash: "n2" },
    ]);
  });

  it("a branch that went into main and also into a branch that never reached main goes on to main", () => {
    // like hcs response-sheet-v3: main merged it (m4), and an unmerged mirror branch merged it later (mr)
    const d = [
      commit("m1", [], "2026-02-01T00:00:00Z"),
      commit("m2", ["m1"], "2026-02-02T00:00:00Z"),
      commit("m3", ["m2"], "2026-02-03T00:00:00Z"),
      commit("v1", ["m1"], "2026-02-02T12:00:00Z"),
      commit("p1", ["m1"], "2026-02-04T00:00:00Z"),
      commit("m4", ["m3", "v1"], "2026-02-05T00:00:00Z"),
      commit("mr", ["p1", "v1"], "2026-02-06T00:00:00Z"),
    ];
    const t = [{ name: "main", tipHash: "m4" }, { name: "v3", tipHash: "v1" }, { name: "mirror", tipHash: "mr" }];
    const { graph: g2, model: m2 } = modelFor(d, t, t);
    const l2 = buildLedger(g2, m2);
    const r2 = makeReach(g2);
    const id = (name: string) => `lane:${trackNamed(m2, name)!.laneIndex}`;
    expect(highlightFor(g2, m2, l2, id("v3"), r2).route.exit).toEqual([{ rowId: id("v3"), intoRowId: "main", hash: "m4" }]);
    // the mirror branch did take it in, and says so as something that fed it
    expect(highlightFor(g2, m2, l2, id("mirror"), r2).route.feeders).toEqual([{ rowId: id("v3"), intoRowId: id("mirror"), hash: "mr" }]);
    expect(highlightFor(g2, m2, l2, id("mirror"), r2).route.exit).toEqual([]);
  });

  it("a branch that was only forked off another one did not join it", () => {
    const d = [
      commit("m1", [], "2026-02-01T00:00:00Z"),
      commit("a1", ["m1"], "2026-02-02T00:00:00Z"),
      commit("b1", ["a1"], "2026-02-03T00:00:00Z"), // b forks off a's tip
    ];
    const t = [{ name: "main", tipHash: "m1" }, { name: "a", tipHash: "a1" }, { name: "b", tipHash: "b1" }];
    const { graph: g2, model: m2 } = modelFor(d, t, t);
    const l2 = buildLedger(g2, m2);
    const r2 = makeReach(g2);
    const id = (name: string) => `lane:${trackNamed(m2, name)!.laneIndex}`;
    expect(highlightFor(g2, m2, l2, id("b"), r2).route).toEqual({ feeders: [], exit: [] });
    expect(highlightFor(g2, m2, l2, id("a"), r2).route.feeders).toEqual([]);
  });

  it("a branch that went into dev goes straight into dev, not through a later branch that only inherited dev's history", () => {
    // dev merges design (g1), then plan forks off dev afterwards and is merged too. plan's history holds the merge of design,
    // but plan did not take design in: it was created after that merge.
    const d = [
      commit("m1", [], "2026-02-01T00:00:00Z"),
      commit("d1", ["m1"], "2026-02-02T00:00:00Z"),
      commit("d2", ["d1"], "2026-02-02T06:00:00Z"),
      commit("d3", ["d2"], "2026-02-02T12:00:00Z"),
      commit("g1", ["d3"], "2026-02-03T00:00:00Z"),
      commit("D1", ["d3", "g1"], "2026-02-04T00:00:00Z"), // dev merges design
      commit("p1", ["D1"], "2026-02-05T00:00:00Z"), // plan forks off dev after that
      commit("D2", ["D1", "p1"], "2026-02-06T00:00:00Z"), // dev merges plan
    ];
    const t = [
      { name: "main", tipHash: "m1" },
      { name: "dev", tipHash: "D2" },
      { name: "design", tipHash: "g1" },
      { name: "plan", tipHash: "p1" },
    ];
    const { graph: g3, model: m3 } = modelFor(d, t, t);
    const l3 = buildLedger(g3, m3);
    const r3 = makeReach(g3);
    const id = (name: string) => `lane:${trackNamed(m3, name)!.laneIndex}`;
    const exit = (name: string) => highlightFor(g3, m3, l3, id(name), r3).route.exit.map((s) => [s.rowId, s.intoRowId, s.hash]);
    expect(exit("design")).toEqual([[id("design"), id("dev"), "D1"]]);
    expect(exit("plan")).toEqual([[id("plan"), id("dev"), "D2"]]);
  });

  it("names and unknown rows have no route and nothing carried", () => {
    for (const id of ["main", "lane:99"]) {
      const h = at(id);
      expect(h.route).toEqual({ feeders: [], exit: [] });
      expect(h.carried).toEqual([]);
    }
  });
});
