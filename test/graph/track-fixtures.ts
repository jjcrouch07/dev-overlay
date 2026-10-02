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

/**
 * A trimmed history that reproduces the verified facts about ~/dev/Coding/talon-hub (spec: "Verified
 * facts"). No real messages or authors. Names of commits are the hashes below.
 *   m1..m5  trunk (m2 = your local main, m3 = jv + stale local expiry-tracking, m4 = notify, m5 = merges n1)
 *   s1, t1  standings / tryout, local-only names (t1 sits on s1)
 *   n1      newest-as-of-8/26, a GitHub-only name whose commit you hold
 *   x       your own merge of m5 and t1 (Sep 3): local `merge/all-features-into-physicals`
 *           and GitHub `feature/physical-expiry-tracking`
 *   j       Josh's merge of x into trunk (Sep 6), only on GitHub; top = newest on GitHub
 */
export function talonShaped(): { commits: CommitInfo[]; localTips: BranchTip[]; remoteTips: BranchTip[] } {
  const commits = [
    commit("m1", [], "2026-07-08T12:00:00Z"),
    commit("m2", ["m1"], "2026-08-20T12:00:00Z"),
    commit("m3", ["m2"], "2026-08-21T12:00:00Z"),
    commit("m4", ["m3"], "2026-08-24T09:00:00Z"),
    commit("s1", ["m3"], "2026-08-24T10:00:00Z"),
    commit("t1", ["s1"], "2026-08-25T12:00:00Z"),
    commit("n1", ["m4"], "2026-08-26T12:00:00Z"),
    commit("m5", ["m4", "n1"], "2026-08-29T12:00:00Z"),
    commit("x", ["m5", "t1"], "2026-09-03T12:00:00Z"),
    commit("j", ["m5", "x"], "2026-09-06T12:00:00Z"),
    commit("top", ["j"], "2026-09-22T12:00:00Z"),
  ];
  const localTips: BranchTip[] = [
    { name: "main", tipHash: "m2" },
    { name: "feature/physical-expiry-tracking", tipHash: "m3" },
    { name: "feature/jv-roster-promotion", tipHash: "m3" },
    { name: "feature/physical-notify-digest", tipHash: "m4" },
    { name: "feature/standings-inclusion", tipHash: "s1" },
    { name: "feature/tryout-event-builder", tipHash: "t1" },
    { name: "merge/all-features-into-physicals", tipHash: "x" },
  ];
  const remoteTips: BranchTip[] = [
    { name: "main", tipHash: "top" },
    { name: "feature/physical-expiry-tracking", tipHash: "x" },
    { name: "newest-as-of-8/26", tipHash: "n1" },
  ];
  return { commits, localTips, remoteTips };
}

/** The track that has a strand with this branch name. */
export function trackNamed(model: TrackModel, name: string): Track | undefined {
  return model.tracks.find((t) => t.strands.some((s) => s.name === name));
}
