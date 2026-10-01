import type { CommitGraph, GraphCommit } from "../types";

export const PX_PER_MINUTE_BASE = 1;
export const BUBBLE_RADIUS_PX = 14;

const BASELINE_Y = 150;
// Must clear a node's full label (LABEL_HEIGHT below it) plus its own radius on both sides with
// room to spare — 70px left adjacent-lane commit messages/dates crowding into (or overlapping)
// the next lane's node, as seen on a busy multi-branch repo.
export const LANE_HEIGHT = 110;
export const VIEWBOX_MARGIN = 36;
export const LABEL_HEIGHT = 48; // room for the message + meta text below each node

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

export function layoutTimeline(graph: CommitGraph): TimelineLayout {
  if (graph.commits.length === 0) {
    return { commits: [], epochStartMs: 0, epochEndMs: 0 };
  }
  const dates = graph.commits.map((c) => Date.parse(c.authorDate));
  const epochStartMs = Math.min(...dates);
  const epochEndMs = Math.max(...dates);

  const commits: LaidOutCommit[] = graph.commits.map((commit) => {
    const ms = Date.parse(commit.authorDate);
    const x = ((ms - epochStartMs) / 60000) * PX_PER_MINUTE_BASE;
    return { ...commit, kind: "commit", x, y: laneY(commit.lane) };
  });
  commits.sort((a, b) => a.x - b.x);

  return { commits, epochStartMs, epochEndMs };
}
