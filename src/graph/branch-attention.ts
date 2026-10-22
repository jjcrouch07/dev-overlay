import type { CommitGraph } from "../types";
import type { BranchSync } from "../scanner/git-log";

export interface BranchAttention {
  /** Has commits of its own that have not been merged into the trunk. */
  unmerged: boolean;
  /** Has commits that exist on no GitHub branch (unpushed, or never published). */
  unpublished: { count: number | null; text: string } | null;
}

function unpublishedFor(sync: BranchSync | undefined, remote: string): BranchAttention["unpublished"] {
  const where = remote.toUpperCase();
  if (!sync) return null;
  if (sync.state === "noUpstream") {
    // The branch NAME isn't on GitHub, but its commits may be (merged into main, or under another
    // branch). Only commits that are on no GitHub branch at all count as missing.
    if (sync.notOnGithub === undefined) return { count: null, text: `NOT ON ${where}` };
    return sync.notOnGithub > 0 ? commitsText(sync.notOnGithub, where) : null;
  }
  if (sync.state === "ahead" || sync.state === "diverged") {
    const missing = sync.aheadNew ?? sync.ahead; // aheadNew: of the ahead commits, on no GitHub branch
    return missing > 0 ? commitsText(missing, where) : null;
  }
  return null;
}

function commitsText(count: number, where: string): { count: number; text: string } {
  return { count, text: `${count} COMMIT${count === 1 ? "" : "S"} NOT ON ${where}` };
}

/**
 * Per lane: is it waiting to be merged into the trunk, and is any of its work missing from GitHub?
 * A branch that adds nothing beyond the trunk has nothing left to merge, so it is never "unmerged".
 */
export function computeBranchAttention(graph: CommitGraph, branchSync: BranchSync[], remote = "GitHub"): Map<number, BranchAttention> {
  const syncByName = new Map(branchSync.map((s) => [s.name, s]));
  const lanesWithCommits = new Set(graph.commits.map((c) => c.lane));
  return new Map(
    graph.lanes.map((lane) => [
      lane.index,
      {
        unmerged: lane.index !== 0 && !lane.merged && lanesWithCommits.has(lane.index),
        unpublished: unpublishedFor(syncByName.get(lane.branchName), remote),
      },
    ])
  );
}
