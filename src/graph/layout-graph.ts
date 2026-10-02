import type { CommitGraph, GraphCommit } from "../types";

export const PX_PER_MINUTE_BASE = 1;
export const BUBBLE_RADIUS_PX = 14;

const BASELINE_Y = 110;
export const LANE_HEIGHT = 70;
export const VIEWBOX_MARGIN = 30;
// Room for the message + meta text below each node — a long message now wraps onto a second
// line instead of just truncating, so the worst case (two message lines + the meta line) needs
// more room than a single-line label did.
export const LABEL_HEIGHT = 56;

export interface LaidOutCommit extends GraphCommit {
  kind: "commit";
  x: number; // minutes since epochStartMs * PX_PER_MINUTE_BASE — real position, no clustering
  y: number;
}

export interface TimelineLayout {
  commits: LaidOutCommit[]; // sorted by x ascending
  epochStartMs: number;
  epochEndMs: number;
}

export function laneY(laneIndex: number): number {
  const laneGroup = Math.ceil(laneIndex / 2);
  const direction = laneIndex === 0 ? 0 : laneIndex % 2 === 1 ? -1 : 1;
  return BASELINE_Y + direction * laneGroup * LANE_HEIGHT;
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
    return { ...commit, kind: "commit", x, y: laneY(commit.lane) };
  });
  commits.sort((a, b) => a.x - b.x);

  return { commits, epochStartMs, epochEndMs };
}
