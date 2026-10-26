import { buildCommitGraph } from "./build-graph";
import { buildTracks } from "./build-tracks";
import type { BranchTag, BranchTip, CommitGraph, CommitInfo, CommitSide, GraphCommit } from "../types";

/** Comparing with GitHub only makes sense when GitHub has a copy of the trunk. */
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
  /** A branch other than the trunk that work is merged into (e.g. Development). Only changes what counts as merged. */
  mergeTarget?: string;
  /** Hashes reachable from local / origin tips; needed to tag which side each commit is on. */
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

// One tag per branch tip. Where a branch's local and origin pointers differ (a stale local
// `main`, say) both are tagged so the gap is visible; where they agree there is one tag.
function compareTags(localTips: BranchTip[], remoteTips: BranchTip[]): BranchTag[] {
  const remoteByName = new Map(remoteTips.map((tip) => [tip.name, tip]));
  const localNames = new Set(localTips.map((tip) => tip.name));
  const tags: BranchTag[] = [];
  for (const local of localTips) {
    const remote = remoteByName.get(local.name);
    const same = remote !== undefined && remote.tipHash === local.tipHash;
    tags.push(same ? { name: local.name, hash: local.tipHash, both: true } : { name: local.name, hash: local.tipHash });
    if (remote && !same) {
      tags.push({ name: `origin/${local.name}`, hash: remote.tipHash, remote: true });
    }
  }
  for (const remote of remoteTips) {
    if (!localNames.has(remote.name)) {
      tags.push({ name: `origin/${remote.name}`, hash: remote.tipHash, remote: true });
    }
  }
  return tags;
}

const BRANCH_COLOR_COUNT = 7;

/** Slot 1..7 per non-trunk branch name, by alphabetical position among every local and GitHub branch. */
function branchColorSlots(localTips: BranchTip[], remoteTips: BranchTip[], trunkName: string): Map<string, number> {
  const names = [...new Set([...localTips, ...remoteTips].map((tip) => tip.name))]
    .filter((name) => name !== trunkName)
    .sort();
  return new Map(names.map((name, i) => [name, (i % BRANCH_COLOR_COUNT) + 1]));
}

/**
 * The graph the app draws. With a GitHub copy of the trunk it is the union of your branches and
 * GitHub's (each commit tagged with which side it is on, when the reach sets are given); without one
 * it is just your branches.
 */
export function buildGraphForView(input: GraphViewInput): CommitGraph {
  const { commits, localTips, remoteTips, trunkName, mergeTarget, localReach, remoteReach } = input;
  const canUseRemote = hasRemoteTrunk(remoteTips, trunkName);

  // Is a merge commit in your main's history, in GitHub's main's, or both? Worked out from the
  // two main branches themselves.
  const byHash = new Map(commits.map((c) => [c.hash, c]));
  const ancestorsOf = (tipHashes: Array<string | undefined>): Set<string> => {
    const seen = new Set<string>();
    const stack = tipHashes.filter((hash): hash is string => hash !== undefined);
    while (stack.length > 0) {
      const hash = stack.pop()!;
      if (seen.has(hash)) continue;
      seen.add(hash);
      stack.push(...(byHash.get(hash)?.parents ?? []));
    }
    return seen;
  };
  const yourMain = ancestorsOf([localTips.find((t) => t.name === trunkName)?.tipHash]);
  const githubMain = ancestorsOf([remoteTips.find((t) => t.name === trunkName)?.tipHash]);
  const pickedName = mergeTarget && mergeTarget !== trunkName ? mergeTarget : undefined;
  let graph: CommitGraph = canUseRemote
    ? buildCommitGraph(commits, unionTips(localTips, remoteTips), trunkName, pickedName)
    : buildCommitGraph(commits, localTips, trunkName, pickedName);
  if (canUseRemote && localReach && remoteReach) {
    graph = {
      ...graph,
      commits: graph.commits.map((commit) => {
        // A commit on main's own line is judged by the two mains, not by every branch: a commit that sits on some
        // other local branch is still not on your machine's main.
        if (commit.lane === 0 && (yourMain.has(commit.hash) || githubMain.has(commit.hash))) {
          const mainSide: CommitSide = !githubMain.has(commit.hash) ? "local" : !yourMain.has(commit.hash) ? "github" : "shared";
          return { ...commit, side: mainSide };
        }
        const side: CommitSide = !remoteReach.has(commit.hash)
          ? "local"
          : !localReach.has(commit.hash)
            ? "github"
            : "shared";
        return { ...commit, side };
      }),
    };
  }
  const tags = compareTags(localTips, remoteTips);

  // Colors come from the whole repo's branch names, not from the lanes this graph happens to draw.
  const slots = branchColorSlots(localTips, remoteTips, trunkName);
  // Is a commit anywhere in this machine's branches, or in GitHub's? Only worked out when a route
  // has a merge on it to describe.
  const needsReach = graph.lanes.some((lane) => (lane.route?.steps.length ?? 0) > 0);
  const onYourBranches = needsReach ? ancestorsOf(localTips.map((t) => t.tipHash)) : new Set<string>();
  const onGithubBranches = needsReach ? ancestorsOf(remoteTips.map((t) => t.tipHash)) : new Set<string>();
  const localByName = new Map(localTips.map((tip) => [tip.name, tip]));
  const remoteByName = new Map(remoteTips.map((tip) => [tip.name, tip]));
  // Merged into the chosen target: every copy of the branch (yours and origin's) is inside the target's history.
  const targetName = mergeTarget && mergeTarget !== trunkName ? mergeTarget : undefined;
  const targetReach = targetName
    ? ancestorsOf([...localTips, ...remoteTips].filter((t) => t.name === targetName).flatMap((t) => [t.tipHash, ...(t.extraTipHashes ?? [])]))
    : undefined;
  const reachedTarget = (name: string): boolean =>
    [...localTips, ...remoteTips].filter((t) => t.name === name).every((t) => [t.tipHash, ...(t.extraTipHashes ?? [])].every((h) => targetReach!.has(h)));
  // A branch that is not merged into the picked target but has work in it: where that work went in, and what came after.
  const targetLaneIndex = targetName ? graph.lanes.find((l) => l.branchName === targetName)?.index : undefined;
  const childrenOf = new Map<string, string[]>();
  if (targetReach) for (const c of commits) for (const parent of c.parents) childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), c.hash]);
  const graphByHash = new Map(graph.commits.map((c) => [c.hash, c]));
  const partialAgainstTarget = (lane: (typeof graph.lanes)[number]): CommitGraph["lanes"][number]["partialMerge"] => {
    const own = graph.commits.filter((c) => c.lane === lane.index).sort((a, b) => a.authorDate.localeCompare(b.authorDate) || a.x - b.x);
    let last = -1;
    own.forEach((c, i) => {
      if (targetReach!.has(c.hash)) last = i;
    });
    if (last < 0 || last === own.length - 1) return undefined;
    const ahead = own.slice(last + 1).filter((c) => !targetReach!.has(c.hash)).map((c) => c.hash);
    if (ahead.length === 0) return undefined;
    // The first commit on the target's line (or the trunk's, which it may have merged into) that took the work in.
    const seen = new Set<string>();
    const queue = [own[last].hash];
    let landed: GraphCommit | undefined;
    while (queue.length > 0) {
      const hash = queue.shift()!;
      if (seen.has(hash)) continue;
      seen.add(hash);
      const c = graphByHash.get(hash);
      if (c && hash !== own[last].hash && targetReach!.has(hash) && (c.lane === targetLaneIndex || c.lane === 0) && (!landed || c.authorDate < landed.authorDate)) landed = c;
      queue.push(...(childrenOf.get(hash) ?? []).filter((child) => targetReach!.has(child)));
    }
    return landed ? { mergeCommitHash: landed.hash, aheadHashes: ahead } : undefined;
  };
  const lanes = graph.lanes.map((lane) => {
    const local = localByName.get(lane.branchName);
    const remote = remoteByName.get(lane.branchName);
    return {
      ...lane,
      ...(targetReach ? (lane.branchName === targetName ? { isMergeTarget: true } : { mergedIntoTarget: reachedTarget(lane.branchName) }) : {}),
      // With a target picked, what a branch gained since merging is measured against that target, not against the trunk.
      ...(targetReach && lane.branchName !== targetName && lane.index !== 0 ? { partialMerge: partialAgainstTarget(lane) } : {}),
      // The branch picked as the trunk is where work is meant to land, so it is never shown as "merged, then kept going".
      ...(targetReach && lane.branchName === targetName ? { partialMerge: undefined } : {}),
      colorSlot: lane.branchName === trunkName ? 0 : (slots.get(lane.branchName) ?? lane.index),
      onMachine: local !== undefined,
      onGithub: remote !== undefined,
      ...(local && remote && local.tipHash !== remote.tipHash ? { pointersDiffer: true } : {}),
      ...(lane.route
        ? {
            route: {
              ...lane.route,
              entry: {
                ...lane.route.entry,
                onYourMain: yourMain.has(lane.route.entry.hash),
                onGithubMain: githubMain.has(lane.route.entry.hash),
              },
              steps: lane.route.steps.map((step) => ({
                ...step,
                onMachine: onYourBranches.has(step.hash),
                onGithub: onGithubBranches.has(step.hash),
              })),
            },
          }
        : {}),
    };
  });

  // A tag can only sit on a commit that is actually in the graph.
  const drawn = new Set(graph.commits.map((c) => c.hash));
  const withLanes: CommitGraph = {
    ...graph,
    lanes,
    branchTags: tags.filter((tag) => drawn.has(tag.hash)),
  };
  return { ...withLanes, tracks: buildTracks({ graph: withLanes, localTips, remoteTips, trunkName }) };
}
