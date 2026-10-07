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
