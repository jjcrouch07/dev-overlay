import { buildGraphForView } from "../../src/graph/graph-view";
import { buildTracks } from "../../src/graph/build-tracks";
import type { BranchTip, CommitGraph, CommitInfo, Track, TrackModel } from "../../src/types";

export function commit(hash: string, parents: string[], authorDate: string, message = hash): CommitInfo {
  return { hash, parents, refs: [], message, authorDate };
}

export function ancestors(commits: CommitInfo[], tips: BranchTip[]): Set<string> {
  const byHash = new Map(commits.map((c) => [c.hash, c]));
  const seen = new Set<string>();
  const stack = tips.map((t) => t.tipHash);
  while (stack.length > 0) {
    const hash = stack.pop()!;
    if (seen.has(hash)) continue;
    seen.add(hash);
    stack.push(...(byHash.get(hash)?.parents ?? []));
  }
  return seen;
}

/** The union graph the app draws, plus the track model built from it. */
export function modelFor(
  commits: CommitInfo[],
  localTips: BranchTip[],
  remoteTips: BranchTip[],
  trunkName = "main"
): { graph: CommitGraph; model: TrackModel } {
  if (localTips.length === 0 && remoteTips.length === 0) {
    const graph: CommitGraph = { lanes: [], commits: [] };
    return { graph, model: buildTracks({ graph, localTips, remoteTips, trunkName }) };
  }
  const graph = buildGraphForView({
    commits,
    localTips,
    remoteTips,
    trunkName,
    view: "compare",
    localReach: ancestors(commits, localTips),
    remoteReach: ancestors(commits, remoteTips),
  });
  return { graph, model: buildTracks({ graph, localTips, remoteTips, trunkName }) };
}

/** The track that has a strand with this branch name. */
export function trackNamed(model: TrackModel, name: string): Track | undefined {
  return model.tracks.find((t) => t.strands.some((s) => s.name === name));
}
