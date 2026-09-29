import type { CommitInfo, BranchTip, CommitGraph, GraphLane, GraphCommit } from "../types";

export function buildCommitGraph(
  commits: CommitInfo[],
  branchTips: BranchTip[],
  trunkName: string
): CommitGraph {
  const byHash = new Map(commits.map((c) => [c.hash, c]));

  function firstParentSpine(tipHash: string, stopAt: Set<string>): string[] {
    const spine: string[] = [];
    let cursor: string | undefined = tipHash;
    while (cursor && !stopAt.has(cursor)) {
      spine.push(cursor);
      cursor = byHash.get(cursor)?.parents[0];
    }
    return spine; // tip-first order
  }

  const trunkTip = branchTips.find((b) => b.name === trunkName);
  if (!trunkTip) {
    throw new Error(`trunk branch "${trunkName}" not found among branch tips`);
  }

  const trunkSpine = firstParentSpine(trunkTip.tipHash, new Set()).reverse(); // oldest -> newest
  const claimed = new Map<string, number>();
  trunkSpine.forEach((hash) => claimed.set(hash, 0));

  const lanes: GraphLane[] = [
    { index: 0, branchName: trunkName, merged: true, branchPointHash: null, mergeCommitHash: null },
  ];
  const laneCommits = new Map<number, string[]>([[0, trunkSpine]]);

  const otherBranches = branchTips
    .filter((b) => b.name !== trunkName)
    .sort((a, b) => {
      const ca = byHash.get(a.tipHash)?.authorDate ?? "";
      const cb = byHash.get(b.tipHash)?.authorDate ?? "";
      return ca.localeCompare(cb);
    });

  otherBranches.forEach((branch, i) => {
    const laneIndex = i + 1;
    const stopAt = new Set(claimed.keys());
    const spineTipFirst = firstParentSpine(branch.tipHash, stopAt);
    const spine = [...spineTipFirst].reverse(); // oldest -> newest, excludes branch point

    const lastOwnHash = spineTipFirst[spineTipFirst.length - 1];
    const branchPointHash = lastOwnHash ? byHash.get(lastOwnHash)?.parents[0] ?? null : null;

    spine.forEach((hash) => claimed.set(hash, laneIndex));
    laneCommits.set(laneIndex, spine);

    const mergeCommit = trunkSpine.find((hash) =>
      byHash.get(hash)?.parents.includes(branch.tipHash)
    );

    lanes.push({
      index: laneIndex,
      branchName: branch.name,
      merged: Boolean(mergeCommit),
      branchPointHash,
      mergeCommitHash: mergeCommit ?? null,
    });
  });

  const graphCommits: GraphCommit[] = [];
  for (const [laneIndex, hashes] of laneCommits) {
    for (const hash of hashes) {
      const commit = byHash.get(hash);
      if (!commit) continue;
      graphCommits.push({
        hash,
        message: commit.message,
        authorDate: commit.authorDate,
        lane: laneIndex,
        x: 0, // placeholder, replaced below with a global chronological index
        isMerge: commit.parents.length > 1,
      });
    }
  }
  graphCommits.sort((a, b) => a.authorDate.localeCompare(b.authorDate));
  // x is the commit's position in overall chronological order, not an
  // index within its own lane — a branch's commits must sit at the x
  // position matching when they happened, after their branch point, not
  // reset back to the left edge of the graph.
  graphCommits.forEach((commit, i) => {
    commit.x = i;
  });

  return { lanes, commits: graphCommits };
}
