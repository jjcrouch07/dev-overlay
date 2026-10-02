import { buildCommitGraph } from "./build-graph";
import { buildTracks } from "./build-tracks";
import type { BranchTag, BranchTip, CommitGraph, CommitInfo, CommitSide } from "../types";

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

// Every pointer in the GitHub view is GitHub's, under its plain name.
function githubTags(tips: BranchTip[]): BranchTag[] {
  return tips.map((tip) => ({ name: tip.name, hash: tip.tipHash, remote: true }));
}

export function buildGraphForView(input: GraphViewInput): CommitGraph {
  const { commits, localTips, remoteTips, trunkName, view, localReach, remoteReach } = input;
  const canUseRemote = hasRemoteTrunk(remoteTips, trunkName);

  let graph: CommitGraph;
  let tags: BranchTag[];
  if (view === "mine" || !canUseRemote) {
    graph = buildCommitGraph(commits, localTips, trunkName);
    // Local pointers, plus GitHub's where a copy sits on a commit this graph draws. A GitHub
    // pointer on a commit the graph doesn't contain is dropped below.
    tags = compareTags(localTips, remoteTips);
  } else if (view === "gh") {
    graph = buildCommitGraph(commits, remoteTips, trunkName);
    tags = githubTags(remoteTips);
  } else {
    graph = buildCommitGraph(commits, unionTips(localTips, remoteTips), trunkName);
    tags = compareTags(localTips, remoteTips);
    if (localReach && remoteReach) {
      graph = {
        ...graph,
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
  }

  // Colors come from the whole repo's branch names, not from the lanes this view happens to draw,
  // so a branch keeps its color when the view changes.
  const slots = branchColorSlots(localTips, remoteTips, trunkName);
  // Is a merge commit in your main's history, in GitHub's main's, or both? Worked out from the
  // two main branches themselves, whichever view this is.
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
  // Is a commit anywhere in this machine's branches, or in GitHub's? Only worked out when a route
  // has a merge on it to describe.
  const needsReach = graph.lanes.some((lane) => (lane.route?.steps.length ?? 0) > 0);
  const onYourBranches = needsReach ? ancestorsOf(localTips.map((t) => t.tipHash)) : new Set<string>();
  const onGithubBranches = needsReach ? ancestorsOf(remoteTips.map((t) => t.tipHash)) : new Set<string>();
  const localByName = new Map(localTips.map((tip) => [tip.name, tip]));
  const remoteByName = new Map(remoteTips.map((tip) => [tip.name, tip]));
  const lanes = graph.lanes.map((lane) => {
    const local = localByName.get(lane.branchName);
    const remote = remoteByName.get(lane.branchName);
    return {
      ...lane,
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
  const trunkLabel =
    view === "mine" || !canUseRemote ? "your main" : view === "gh" ? "GitHub's main" : "main (yours or GitHub's)";
  // The newest commit on this machine: the latest of your own branch tips. The GitHub view draws
  // only GitHub's side, so it has none.
  const showsYourSide = view !== "gh" || !canUseRemote;
  const newestLocal = showsYourSide
    ? localTips
        .filter((tip) => drawn.has(tip.tipHash))
        .reduce<BranchTip | undefined>(
          (latest, tip) =>
            !latest || (byHash.get(tip.tipHash)?.authorDate ?? "") > (byHash.get(latest.tipHash)?.authorDate ?? "") ? tip : latest,
          undefined
        )
    : undefined;
  const withLanes: CommitGraph = {
    ...graph,
    lanes,
    trunkLabel,
    branchTags: tags.filter((tag) => drawn.has(tag.hash)),
    ...(newestLocal ? { newestLocalHash: newestLocal.tipHash } : {}),
  };
  return { ...withLanes, tracks: buildTracks({ graph: withLanes, localTips, remoteTips, trunkName }) };
}
