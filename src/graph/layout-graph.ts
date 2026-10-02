import type { CommitGraph, GraphCommit } from "../types";

export const PX_PER_MINUTE_BASE = 1;

export interface LaidOutCommit extends GraphCommit {
  kind: "commit";
  x: number; // minutes since epochStartMs * PX_PER_MINUTE_BASE — real position, no clustering
}

export interface TimelineLayout {
  commits: LaidOutCommit[]; // sorted by x ascending
  epochStartMs: number;
  epochEndMs: number;
}

/**
 * `nowMs`, when given, is where the timeline ends if it is later than the last commit: the right
 * edge is always today, so a repo that has been quiet for weeks shows that gap.
 */
export function layoutTimeline(graph: CommitGraph, nowMs?: number): TimelineLayout {
  if (graph.commits.length === 0) {
    return { commits: [], epochStartMs: 0, epochEndMs: 0 };
  }
  const dates = graph.commits.map((c) => Date.parse(c.authorDate));
  const epochStartMs = Math.min(...dates);
  const epochEndMs = Math.max(...dates, nowMs ?? -Infinity);

  const commits: LaidOutCommit[] = graph.commits.map((commit) => {
    const ms = Date.parse(commit.authorDate);
    const x = ((ms - epochStartMs) / 60000) * PX_PER_MINUTE_BASE;
    return { ...commit, kind: "commit", x };
  });
  commits.sort((a, b) => a.x - b.x);

  return { commits, epochStartMs, epochEndMs };
}
