import type { CommitInfo, BranchTip, CommitGraph, GraphLane, GraphCommit } from "../types";

/**
 * Old lane index -> new lane index. Rows alternate above/below the trunk (odd = above, even =
 * below, further out as the number grows), so numbers are handed out from the trunk outward.
 *
 * Rows read in time order, top to bottom, with the trunk in the middle: branches are ranked by
 * when they landed on the trunk, then by when they were last touched (so branches that were active
 * together sit together), and never-landed branches come last. Branches that landed in the same
 * commit stay on the same side of the trunk.
 */
function displayLaneOrder(
  lanes: GraphLane[],
  byHash: Map<string, CommitInfo>,
  landedAt: Map<number, string | null>,
  tippedAt: Map<number, string>
): Map<number, number> {
  const dateOf = (hash: string | null | undefined) => (hash ? (byHash.get(hash)?.authorDate ?? "") : "");
  const keyed = lanes
    .filter((lane) => lane.index !== 0)
    .map((lane) => {
      const landed = landedAt.get(lane.index) ?? null;
      return {
        lane,
        landed,
        landedDate: landed ? dateOf(landed) : "\uffff", // never landed: last
        tipped: tippedAt.get(lane.index) ?? "",
      };
    })
    .sort(
      (a, b) =>
        a.landedDate.localeCompare(b.landedDate) ||
        a.tipped.localeCompare(b.tipped) ||
        a.lane.branchName.localeCompare(b.lane.branchName)
    );

  const n = keyed.length;
  // Split between the two halves near the middle, but never between two branches that landed in
  // the same commit.
  const splitsAGroup = (at: number) =>
    at > 0 && at < n && keyed[at - 1].landed !== null && keyed[at - 1].landed === keyed[at].landed;
  const middle = Math.ceil(n / 2);
  let above = middle;
  for (let step = 0; step <= n; step++) {
    const later = middle + step;
    const earlier = middle - step;
    if (later <= n && !splitsAGroup(later)) {
      above = later;
      break;
    }
    if (earlier >= 0 && !splitsAGroup(earlier)) {
      above = earlier;
      break;
    }
  }

  const remap = new Map<number, number>();
  keyed.forEach((entry, i) => {
    // Above: the last of the upper half is nearest the trunk (index 1), so the half reads
    // earliest-first downward. Below: the first of the lower half is nearest the trunk (index 2),
    // so it keeps reading earliest-first downward.
    remap.set(entry.lane.index, i < above ? 2 * (above - i) - 1 : 2 * (i - above + 1));
  });
  return remap;
}

export function buildCommitGraph(
  commits: CommitInfo[],
  branchTips: BranchTip[],
  trunkName: string
): CommitGraph {
  const byHash = new Map(commits.map((c) => [c.hash, c]));

  function walkFirstParents(tipHash: string, stopAt: Set<string>): string[] {
    const spine: string[] = [];
    let cursor: string | undefined = tipHash;
    while (cursor && !stopAt.has(cursor)) {
      spine.push(cursor);
      cursor = byHash.get(cursor)?.parents[0];
    }
    return spine; // tip-first order
  }

  // A lane normally has one tip. When a branch has moved apart from its origin counterpart it
  // has two, and the lane is the union of both first-parent chains, newest first.
  function firstParentSpine(tipHashes: string[], stopAt: Set<string>): string[] {
    const walks = tipHashes.map((tip) => walkFirstParents(tip, stopAt));
    if (walks.length === 1) return walks[0];
    const union = [...new Set(walks.flat())];
    const dateOf = (hash: string) => byHash.get(hash)?.authorDate ?? "";
    return union.sort((a, b) => dateOf(b).localeCompare(dateOf(a)));
  }

  const tipHashesOf = (tip: BranchTip) => [tip.tipHash, ...(tip.extraTipHashes ?? [])];

  const trunkTip = branchTips.find((b) => b.name === trunkName);
  if (!trunkTip) {
    throw new Error(`trunk branch "${trunkName}" not found among branch tips`);
  }

  const trunkSpine = firstParentSpine(tipHashesOf(trunkTip), new Set()).reverse(); // oldest -> newest
  const claimed = new Map<string, number>();
  trunkSpine.forEach((hash) => claimed.set(hash, 0));

  // For every commit, the OLDEST trunk commit that contains it (through any parent, not just
  // the first). A branch merged straight into the trunk is a direct parent of that commit, but
  // one merged through another branch only shows up here: that branch's own merge reaches the
  // trunk, and this finds where. Walking the spine oldest-first means each commit is claimed by
  // the earliest trunk commit that reaches it.
  const trunkContaining = new Map<string, string>();
  for (const spineHash of trunkSpine) {
    const pending = [spineHash];
    while (pending.length > 0) {
      const hash = pending.pop()!;
      if (trunkContaining.has(hash)) continue;
      trunkContaining.set(hash, spineHash);
      pending.push(...(byHash.get(hash)?.parents ?? []));
    }
  }

  const lanes: GraphLane[] = [
    { index: 0, branchName: trunkName, merged: true, branchPointHash: null, mergeCommitHash: null },
  ];
  const laneCommits = new Map<number, string[]>([[0, trunkSpine]]);
  const landedAt = new Map<number, string | null>(); // lane index -> commit it merged into the trunk at
  const tippedAt = new Map<number, string>(); // lane index -> date of its newest tip commit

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
    const spineTipFirst = firstParentSpine(tipHashesOf(branch), stopAt);
    const spine = [...spineTipFirst].reverse(); // oldest -> newest, excludes branch point

    const lastOwnHash = spineTipFirst[spineTipFirst.length - 1];
    const branchPointHash = lastOwnHash ? byHash.get(lastOwnHash)?.parents[0] ?? null : null;

    spine.forEach((hash) => claimed.set(hash, laneIndex));
    laneCommits.set(laneIndex, spine);

    const branchTipHashes = tipHashesOf(branch);
    // Where each copy of the branch (its local tip and its GitHub tip, when they differ) joined the
    // trunk: the trunk commit that has it as a direct parent, or else the oldest trunk commit that
    // reaches it through another branch. A tip that IS a trunk commit is the trunk itself, not a
    // merge.
    const mergeOfTip = (tip: string): string | undefined => {
      const direct = trunkSpine.find((hash) => byHash.get(hash)?.parents.includes(tip));
      if (direct) return direct;
      const containing = trunkContaining.get(tip);
      return containing !== undefined && containing !== tip ? containing : undefined;
    };
    // The branch has merged only when ALL its copies have, and it merged where its newest work did:
    // a local copy merged weeks ago doesn't make a GitHub copy that kept going "merged there".
    const tipMerges = branchTipHashes.map(mergeOfTip);
    const mergeCommit = tipMerges.every((m) => m !== undefined)
      ? (tipMerges as string[]).reduce((latest, m) =>
          (byHash.get(m)?.authorDate ?? "") > (byHash.get(latest)?.authorDate ?? "") ? m : latest
        )
      : undefined;
    landedAt.set(laneIndex, mergeCommit ?? null);
    tippedAt.set(
      laneIndex,
      branchTipHashes
        .map((tip) => byHash.get(tip)?.authorDate ?? "")
        .reduce((latest, date) => (date > latest ? date : latest), "")
    );

    lanes.push({
      index: laneIndex,
      branchName: branch.name,
      merged: Boolean(mergeCommit),
      branchPointHash,
      mergeCommitHash: mergeCommit ?? null,
    });
  });

  // Lanes above were numbered in the order they were walked (oldest tip first), which only matters
  // for deciding which branch owns a shared commit. The number also picks the row, so renumber
  // for reading: branches that merged into the same commit sit next to each other, blocks are in
  // the order they merged, and never-merged branches come last.
  const remap = displayLaneOrder(lanes, byHash, landedAt, tippedAt);
  lanes.forEach((lane) => {
    lane.index = remap.get(lane.index) ?? lane.index;
  });
  lanes.sort((a, b) => a.index - b.index);

  const graphCommits: GraphCommit[] = [];
  for (const [oldLaneIndex, hashes] of laneCommits) {
    const laneIndex = remap.get(oldLaneIndex) ?? oldLaneIndex;
    for (const hash of hashes) {
      const commit = byHash.get(hash);
      if (!commit) continue;
      graphCommits.push({
        hash,
        message: commit.message,
        authorDate: commit.authorDate,
        ...(commit.authorName ? { authorName: commit.authorName } : {}),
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
