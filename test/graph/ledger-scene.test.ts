import { describe, it, expect } from "vitest";
import { buildLedger } from "../../src/graph/ledger-model";
import { buildLedgerScene, LEDGER_HEADER_PX, LEDGER_ROW_PX, LEDGER_SEPARATOR_PX } from "../../src/graph/ledger-scene";
import { commit, modelFor, talonShaped } from "./track-fixtures";

const DAY = 86_400_000;

function build(graphAndModel: ReturnType<typeof modelFor>, opts: { pxPerDay?: number; left?: number; right?: number } = {}) {
  const { graph, model } = graphAndModel;
  const ledger = buildLedger(graph, model);
  const start = Math.min(...graph.commits.map((c) => Date.parse(c.authorDate)));
  const pxPerDay = opts.pxPerDay ?? 10;
  const xOfMs = (ms: number) => 100 + ((ms - start) / DAY) * pxPerDay;
  const scene = buildLedgerScene({ graph, model, ledger, xOfMs, pxPerDay, top: 20, left: opts.left ?? 0, right: opts.right ?? 100000 });
  return { graph, model, ledger, scene, xOfMs };
}
const talon = () => {
  const f = talonShaped();
  return build(modelFor(f.commits, f.localTips, f.remoteTips));
};

describe("buildLedgerScene rows", () => {
  it("stacks main, the branches, a separator and the names, each branch row LEDGER_ROW_PX tall", () => {
    const { scene, ledger } = talon();
    expect(scene.rows.map((r) => r.id)).toEqual(["main", ...ledger.branches.map((r) => r.id), ...ledger.names.map((r) => r.id)]);
    const main = scene.rows[0];
    expect(main.top).toBe(20 + LEDGER_HEADER_PX);
    const first = scene.rows[1];
    expect(first.top).toBe(main.top + main.height);
    expect(first.height).toBe(LEDGER_ROW_PX);
    expect(first.y).toBe(first.top + LEDGER_ROW_PX / 2);
    const firstName = scene.rows[1 + ledger.branches.length];
    const lastBranch = scene.rows[ledger.branches.length];
    expect(firstName.top).toBe(lastBranch.top + lastBranch.height + LEDGER_SEPARATOR_PX);
    expect(scene.separatorY).toBe(lastBranch.top + lastBranch.height + LEDGER_SEPARATOR_PX / 2);
    const last = scene.rows[scene.rows.length - 1];
    expect(scene.bottom).toBe(last.top + last.height);
  });

  it("main's row is the existing trunk row, so its marks are the trunk's commits", () => {
    const { scene, model } = talon();
    expect(scene.trunk.rows).toHaveLength(1);
    expect(scene.trunk.rows[0].laneIndex).toBe(0);
    expect(scene.rows[0].y).toBe(scene.trunk.rows[0].y);
    expect(scene.trunk.ticks.flatMap((t) => t.hashes).sort()).toEqual([...model.tracks[0].ticks].sort());
  });

  it("a repo with only main is one row with no separator", () => {
    const c = [commit("a1", [], "2026-02-01T00:00:00Z"), commit("a2", ["a1"], "2026-02-02T00:00:00Z")];
    const tips = [{ name: "main", tipHash: "a2" }];
    const { scene } = build(modelFor(c, tips, tips));
    expect(scene.rows.map((r) => r.id)).toEqual(["main"]);
    expect(scene.separatorY).toBeNull();
    expect(scene.bars).toEqual([]);
    expect(scene.bottom).toBe(scene.rows[0].top + scene.rows[0].height);
  });
});

describe("buildLedgerScene branch rows", () => {
  it("a bar runs from the fork to the merge, and rings mark merges into main only", () => {
    const { scene, xOfMs, graph } = talon();
    const xAt = (hash: string) => xOfMs(Date.parse(graph.commits.find((c) => c.hash === hash)!.authorDate));
    const standings = scene.bars.find((b) => b.rowId === "lane:2")!;
    expect(standings.x0).toBeCloseTo(xAt("m3"));
    expect(standings.x1).toBeCloseTo(xAt("x"));
    expect(standings.merged).toBe(true);
    expect(scene.mainRings.map((r) => r.x).sort((a, b) => a - b)).toEqual([xAt("m5"), xAt("j")].sort((a, b) => a - b));
    expect(scene.links.filter((l) => l.rowId === "lane:2").map((l) => l.kind)).toEqual(["fork", "merge"]);
  });

  it("an unmerged branch's bar is open at the end", () => {
    const c = [
      commit("a1", [], "2026-02-01T00:00:00Z"),
      commit("a2", ["a1"], "2026-02-02T00:00:00Z"),
      commit("u1", ["a1"], "2026-02-03T00:00:00Z"),
    ];
    const tips = [{ name: "main", tipHash: "a2" }, { name: "work", tipHash: "u1" }];
    const { scene, ledger, xOfMs } = build(modelFor(c, tips, tips));
    const bar = scene.bars.find((b) => b.rowId === ledger.branches[0].id)!;
    expect(bar.merged).toBe(false);
    expect(bar.x1).toBeGreaterThan(xOfMs(Date.parse("2026-02-03T00:00:00Z")));
    expect(scene.mainRings).toEqual([]);
    expect(scene.links.map((l) => l.kind)).toEqual(["fork"]);
  });

  it("name rows get a mark at the commit they point at", () => {
    const { scene, xOfMs, graph } = talon();
    const marks = scene.nameMarks.map((m) => [m.hash, m.onMain]);
    expect(marks).toEqual([["m3", true], ["m4", true]]);
    const m3 = scene.nameMarks[0];
    expect(m3.x).toBeCloseTo(xOfMs(Date.parse(graph.commits.find((c) => c.hash === "m3")!.authorDate)));
  });

  it("xOfHash answers for any commit and is undefined for an unknown one", () => {
    const { scene } = talon();
    expect(scene.xOfHash("m1")).toBeTypeOf("number");
    expect(scene.xOfHash("nope")).toBeUndefined();
  });
});

describe("buildLedgerScene ghost ticks", () => {
  it("draws commits that are not on main's row as main's own kind of tick, on main's row", () => {
    const { scene, xOfMs, graph } = talon();
    const ghost = scene.ghost(["s1", "t1"]);
    expect(ghost.rows).toHaveLength(1);
    expect(ghost.rows[0].y).toBe(scene.rows[0].y);
    expect(ghost.ticks.flatMap((t) => t.hashes).sort()).toEqual(["s1", "t1"]);
    const s1 = ghost.ticks.find((t) => t.hashes.includes("s1"))!;
    expect(s1.laneIndex).toBe(0);
    expect(s1.x).toBeCloseTo(xOfMs(Date.parse(graph.commits.find((c) => c.hash === "s1")!.authorDate)));
  });

  it("is empty for nothing", () => {
    expect(talon().scene.ghost([]).ticks).toEqual([]);
  });
});

describe("buildLedgerScene far off screen", () => {
  it("builds ticks only near the visible window for a branch with hundreds of commits", () => {
    const base = [commit("c1", [], "2026-01-01T00:00:00Z")];
    const many = Array.from({ length: 500 }, (_, i) =>
      commit(`f${i}`, [i === 0 ? "c1" : `f${i - 1}`], new Date(Date.UTC(2026, 0, 2) + i * DAY).toISOString())
    );
    const tips = [{ name: "main", tipHash: "c1" }, { name: "big", tipHash: "f499" }];
    const { scene } = build(modelFor([...base, ...many], tips, tips), { pxPerDay: 1, left: 0, right: 300 });
    const ticks = scene.ticks.filter((t) => t.rowId.startsWith("lane:"));
    expect(ticks.length).toBeGreaterThan(0);
    expect(ticks.length).toBeLessThan(400);
  });
});
