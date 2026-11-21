import type { CommitGraph } from "../types";
import type { BranchSync } from "../scanner/git-log";
import { computeBranchAttention } from "./branch-attention";

export interface GlanceSummary {
  /**
   * Branches with work missing from GitHub. A commit total is deliberately not reported: each branch's own
   * count includes history it shares with other branches, so adding them up counts the same commit many times.
   */
  unpublishedBranches: number;
  /** Branches with commits of their own that are not merged into the trunk yet. */
  waitingToMerge: number;
  /** Author date of the newest commit in the graph, or null when there are none. */
  newestCommitIso: string | null;
}

/** The three numbers the glance view leads with. */
export function summarize(graph: CommitGraph, branchSync: BranchSync[], remote: string): GlanceSummary {
  const attention = computeBranchAttention(graph, branchSync, remote);
  let unpublishedBranches = 0;
  let waitingToMerge = 0;
  for (const a of attention.values()) {
    if (a.unmerged) waitingToMerge++;
    if (a.unpublished) unpublishedBranches++;
  }
  let newest: { ms: number; iso: string } | null = null;
  for (const commit of graph.commits) {
    const ms = Date.parse(commit.authorDate);
    if (!Number.isNaN(ms) && (!newest || ms > newest.ms)) newest = { ms, iso: commit.authorDate };
  }
  return { unpublishedBranches, waitingToMerge, newestCommitIso: newest?.iso ?? null };
}
