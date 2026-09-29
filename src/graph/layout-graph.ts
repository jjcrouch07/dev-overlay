import type { CommitGraph, GraphCommit } from "../types";

export interface LaidOutCommit extends GraphCommit {
  px: number;
  py: number;
}

const BASELINE_Y = 110;
const LANE_HEIGHT = 70;
const ORIGIN_X = 40;
const COMMIT_SPACING = 150; // wide enough for a truncated message label under each node

export function layoutGraph(graph: CommitGraph): LaidOutCommit[] {
  return graph.commits.map((commit) => {
    const laneGroup = Math.ceil(commit.lane / 2);
    const direction = commit.lane === 0 ? 0 : commit.lane % 2 === 1 ? -1 : 1;
    return {
      ...commit,
      px: ORIGIN_X + commit.x * COMMIT_SPACING,
      py: BASELINE_Y + direction * laneGroup * LANE_HEIGHT,
    };
  });
}
