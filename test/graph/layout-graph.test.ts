import { describe, it, expect } from "vitest";
import {
  layoutTimeline,
  laneY,
  PX_PER_MINUTE_BASE,
  LANE_HEIGHT,
  LABEL_HEIGHT,
  BUBBLE_RADIUS_PX,
} from "../../src/graph/layout-graph";
import type { CommitGraph } from "../../src/types";

function graphWith(commits: { hash: string; authorDate: string; lane: number }[]): CommitGraph {
  return {
    lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
    commits: commits.map((c) => ({ ...c, message: c.hash, x: 0, isMerge: false })),
  };
}

describe("layoutTimeline", () => {
  it("derives epochStartMs/epochEndMs from the earliest and latest authorDate", () => {
    const graph = graphWith([
      { hash: "a", authorDate: "2026-01-02T00:00:00Z", lane: 0 },
      { hash: "b", authorDate: "2026-01-01T00:00:00Z", lane: 0 },
      { hash: "c", authorDate: "2026-01-03T00:00:00Z", lane: 0 },
    ]);
    const layout = layoutTimeline(graph);
    expect(layout.epochStartMs).toBe(Date.parse("2026-01-01T00:00:00Z"));
    expect(layout.epochEndMs).toBe(Date.parse("2026-01-03T00:00:00Z"));
  });

  it("assigns x linearly from minutes since epochStartMs, with no compression", () => {
    const graph = graphWith([
      { hash: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0 },
      { hash: "b", authorDate: "2026-01-01T00:10:00Z", lane: 0 }, // 10 min later
      { hash: "c", authorDate: "2026-01-01T01:10:00Z", lane: 0 }, // 70 min later
    ]);
    const layout = layoutTimeline(graph);
    const byHash = new Map(layout.commits.map((c) => [c.hash, c]));
    expect(byHash.get("a")!.x).toBe(0);
    expect(byHash.get("b")!.x).toBe(10 * PX_PER_MINUTE_BASE);
    expect(byHash.get("c")!.x).toBe(70 * PX_PER_MINUTE_BASE);
    const gapAB = byHash.get("b")!.x - byHash.get("a")!.x;
    const gapBC = byHash.get("c")!.x - byHash.get("b")!.x;
    expect(gapBC / gapAB).toBeCloseTo(6, 5);
  });

  it("sorts commits by x ascending regardless of input order", () => {
    const graph = graphWith([
      { hash: "late", authorDate: "2026-01-03T00:00:00Z", lane: 0 },
      { hash: "early", authorDate: "2026-01-01T00:00:00Z", lane: 0 },
    ]);
    const layout = layoutTimeline(graph);
    expect(layout.commits.map((c) => c.hash)).toEqual(["early", "late"]);
  });

  it("uses today's laneY() math for y, unchanged from the prior layout", () => {
    const graph = graphWith([
      { hash: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0 },
      { hash: "b", authorDate: "2026-01-01T00:00:00Z", lane: 1 },
      { hash: "c", authorDate: "2026-01-01T00:00:00Z", lane: 2 },
    ]);
    const layout = layoutTimeline(graph);
    const byHash = new Map(layout.commits.map((c) => [c.hash, c]));
    expect(byHash.get("a")!.y).toBe(laneY(0));
    expect(byHash.get("b")!.y).toBe(laneY(1));
    expect(byHash.get("c")!.y).toBe(laneY(2));
  });

  it("an empty graph has zero epoch bounds and no commits, with no NaN", () => {
    const layout = layoutTimeline({ lanes: [], commits: [] });
    expect(layout.epochStartMs).toBe(0);
    expect(layout.epochEndMs).toBe(0);
    expect(layout.commits).toEqual([]);
  });

  it("a single commit has epochStartMs === epochEndMs and x === 0", () => {
    const graph = graphWith([{ hash: "only", authorDate: "2026-01-01T00:00:00Z", lane: 0 }]);
    const layout = layoutTimeline(graph);
    expect(layout.epochStartMs).toBe(layout.epochEndMs);
    expect(layout.commits[0].x).toBe(0);
  });

  it("leaves enough room between adjacent lanes for a full node label, not just the bare node", () => {
    // A busy multi-branch repo had adjacent lanes close enough that one node's message/date
    // label visually crowded (and sometimes overlapped) the next lane's own node — LANE_HEIGHT
    // must clear LABEL_HEIGHT plus the node's own radius on both sides, with some margin to spare.
    const gap = Math.abs(laneY(2) - laneY(0));
    expect(gap).toBe(LANE_HEIGHT);
    expect(gap).toBeGreaterThanOrEqual(LABEL_HEIGHT + BUBBLE_RADIUS_PX * 2 + 20);
  });
});
