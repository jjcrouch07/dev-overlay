import { buildCommitGraph } from "./build-graph";
import type { BranchTip, CommitGraph, CommitInfo, CommitSide } from "../types";

/** Which copy of the history to draw: your branches, GitHub's, or both at once. */
export type GraphView = "mine" | "gh" | "compare";

/** The view switch only makes sense when GitHub has a copy of the trunk to compare against. */
export function hasRemoteTrunk(remoteTips: BranchTip[], trunkName: string): boolean {
  return remoteTips.some((tip) => tip.name === trunkName);
}

export interface GraphViewInput {
  commits: CommitInfo[];
  /** Tips of local branches (refs/heads). */
  localTips: BranchTip[];
  /** Tips of origin's branches (refs/remotes/origin), named without the "origin/" prefix. */
  remoteTips: BranchTip[];
  trunkName: string;
  view: GraphView;
  /** Hashes reachable from local / origin tips; needed to tag sides in the compare view. */
  localReach?: Set<string>;
  remoteReach?: Set<string>;
}

function unionTips(localTips: BranchTip[], remoteTips: BranchTip[]): BranchTip[] {
  const remoteByName = new Map(remoteTips.map((tip) => [tip.name, tip]));
  const localNames = new Set(localTips.map((tip) => tip.name));
  const merged = localTips.map((local): BranchTip => {
    const remote = remoteByName.get(local.name);
    return remote && remote.tipHash !== local.tipHash
      ? { ...local, extraTipHashes: [remote.tipHash] }
      : local;
  });
  for (const remote of remoteTips) if (!localNames.has(remote.name)) merged.push(remote);
  return merged;
}

export function buildGraphForView(input: GraphViewInput): CommitGraph {
  const { commits, localTips, remoteTips, trunkName, view, localReach, remoteReach } = input;
  const canUseRemote = hasRemoteTrunk(remoteTips, trunkName);

  if (view === "mine" || !canUseRemote) return buildCommitGraph(commits, localTips, trunkName);
  if (view === "gh") return buildCommitGraph(commits, remoteTips, trunkName);

  const graph = buildCommitGraph(commits, unionTips(localTips, remoteTips), trunkName);
  if (!localReach || !remoteReach) return graph;
  return {
    lanes: graph.lanes,
    commits: graph.commits.map((commit) => {
      const side: CommitSide = !remoteReach.has(commit.hash)
        ? "local"
        : !localReach.has(commit.hash)
          ? "github"
          : "shared";
      return { ...commit, side };
    }),
  };
}
