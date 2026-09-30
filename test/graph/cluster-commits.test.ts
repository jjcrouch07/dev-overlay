import { describe, it, expect } from "vitest";
import { findSessions, SESSION_GAP_MINUTES, MIN_CLUSTER_SIZE } from "../../src/graph/cluster-commits";
import type { CommitGraph, GraphCommit } from "../../src/types";

function commit(hash: string, lane: number, isoDate: string): GraphCommit {
  return { hash, message: hash, authorDate: isoDate, lane, x: 0, isMerge: false };
}

describe("findSessions", () => {
  it("collapses a dense burst on one lane into a single session", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("a", 0, "2026-01-01T09:00:00Z"),
        commit("b", 0, "2026-01-01T09:05:00Z"),
        commit("c", 0, "2026-01-01T09:10:00Z"),
      ],
    };
    const sessions = findSessions(graph);
    expect(sessions).toEqual([{ laneIndex: 0, hashes: ["a", "b", "c"] }]);
  });

  it("does not merge commits farther apart than SESSION_GAP_MINUTES", () => {
    expect(SESSION_GAP_MINUTES).toBe(20);
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("a", 0, "2026-01-01T09:00:00Z"),
        commit("b", 0, "2026-01-01T09:05:00Z"),
        commit("c", 0, "2026-01-01T09:10:00Z"),
        // 30 minutes after c — starts a new run, and this run only has 2 members
        commit("d", 0, "2026-01-01T09:40:00Z"),
        commit("e", 0, "2026-01-01T09:45:00Z"),
      ],
    };
    const sessions = findSessions(graph);
    expect(sessions).toEqual([{ laneIndex: 0, hashes: ["a", "b", "c"] }]);
  });

  it("drops a run shorter than MIN_CLUSTER_SIZE", () => {
    expect(MIN_CLUSTER_SIZE).toBe(3);
    const graph: CommitGraph = {
      lanes: [],
      commits: [commit("a", 0, "2026-01-01T09:00:00Z"), commit("b", 0, "2026-01-01T09:05:00Z")],
    };
    expect(findSessions(graph)).toEqual([]);
  });

  it("keeps sessions independent per lane even when their timestamps overlap", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("t1", 0, "2026-01-01T09:00:00Z"),
        commit("t2", 0, "2026-01-01T09:05:00Z"),
        commit("t3", 0, "2026-01-01T09:10:00Z"),
        commit("f1", 1, "2026-01-01T09:01:00Z"),
        commit("f2", 1, "2026-01-01T09:06:00Z"),
        commit("f3", 1, "2026-01-01T09:11:00Z"),
      ],
    };
    const sessions = findSessions(graph);
    expect(sessions).toHaveLength(2);
    expect(sessions.find((s) => s.laneIndex === 0)?.hashes).toEqual(["t1", "t2", "t3"]);
    expect(sessions.find((s) => s.laneIndex === 1)?.hashes).toEqual(["f1", "f2", "f3"]);
  });
});
