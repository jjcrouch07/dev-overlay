import type { CommitInfo, BranchTip, CommitGraph, GraphLane, GraphCommit, MergeRoute, RouteCommit } from "../types";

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
  trunkName: string,
  /**
   * The branch the user picked to measure merging against, when it isn't the trunk. It keeps the history it
   * shares with any other branch (git cannot say which was first, and the picked one is the integration branch),
   * so another name on one of its commits reads as sitting there, and a branch that split off reads as forked from it.
   */
  pickedName?: string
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

  const routeCommit = (hash: string): RouteCommit => {
    const commit = byHash.get(hash);
    return {
      hash,
      message: commit?.message ?? "",
      ...(commit?.authorName ? { authorName: commit.authorName } : {}),
      authorDate: commit?.authorDate ?? "",
    };
  };

  // The actual chain of containment from a branch tip up to the trunk commit it first entered at:
  // the shortest path through the commit graph, listing the merge commits along it (tip side
  // first). Every commit on it really does contain the one before, so the chain is true even where
  // other routes exist.
  function routeIntoTrunk(tip: string, entry: string): MergeRoute {
    const steps: string[] = [];
    if (tip !== entry) {
      const next = new Map<string, string>(); // commit -> the commit above it on the path
      const seen = new Set([entry]);
      const queue = [entry];
      while (queue.length > 0) {
        const hash = queue.shift()!;
        if (hash === tip) break;
        for (const parent of byHash.get(hash)?.parents ?? []) {
          if (seen.has(parent)) continue;
          seen.add(parent);
          next.set(parent, hash);
          queue.push(parent);
        }
      }
      let cursor = next.get(tip);
      while (cursor !== undefined && cursor !== entry) {
        if ((byHash.get(cursor)?.parents.length ?? 0) > 1) steps.push(cursor);
        cursor = next.get(cursor);
      }
    }
    return { entry: routeCommit(entry), steps: steps.map(routeCommit) };
  }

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

  const reachFrom = (tips: string[]): Set<string> => {
    const seen = new Set<string>();
    const pending = [...tips];
    while (pending.length > 0) {
      const hash = pending.pop()!;
      if (seen.has(hash)) continue;
      seen.add(hash);
      pending.push(...(byHash.get(hash)?.parents ?? []));
    }
    return seen;
  };
  const trunkReach = reachFrom(tipHashesOf(trunkTip));
  const ownCommits = new Map<string, { tips: string[]; reach: Set<string>; own: Set<string> }>();
  for (const branch of branchTips) {
    if (branch.name === trunkName) continue;
    const tips = tipHashesOf(branch);
    const reach = reachFrom(tips);
    ownCommits.set(branch.name, { tips, reach, own: new Set([...reach].filter((h) => !trunkReach.has(h))) });
  }

  // Branches are walked oldest tip first, and the first to reach a commit keeps it. Two exceptions,
  // where git cannot say which branch came first and the date guess goes wrong:
  //  - a branch whose tip another branch already contains goes first (the other one is built on it);
  //  - two branches that split after sharing commits: the bigger one keeps the shared commits,
  //    so the smaller one reads as forked from it. Without this, whichever tip happens to be older
  //    takes every shared commit, even when the other branch is the original that kept growing.
  const walksBefore = (a: BranchTip, b: BranchTip): boolean => {
    const ia = ownCommits.get(a.name)!;
    const ib = ownCommits.get(b.name)!;
    const aInB = ia.tips.every((t) => ib.reach.has(t));
    const bInA = ib.tips.every((t) => ia.reach.has(t));
    // The picked branch goes first against any branch it shares commits with, so it keeps them and the other
    // branch reads as forked from it. That covers a branch whose tip it contains (the same commit counts).
    if (pickedName !== undefined && (a.name === pickedName || b.name === pickedName)) {
      const related = aInB || bInA || [...ia.own].some((h) => ib.own.has(h));
      if (related) return a.name === pickedName;
    }
    if (aInB !== bInA) return aInB;
    if (aInB) return false; // the same commits: keep the date order
    if (ia.own.size === ib.own.size) return false;
    const shares = [...ia.own].some((h) => ib.own.has(h));
    return shares && ia.own.size > ib.own.size;
  };
  const byTipDate = branchTips
    .filter((b) => b.name !== trunkName)
    .sort((a, b) => {
      const ca = byHash.get(a.tipHash)?.authorDate ?? "";
      const cb = byHash.get(b.tipHash)?.authorDate ?? "";
      return ca.localeCompare(cb);
    });
  // Each branch goes in date order, but ahead of the first branch it should be walked before (which
  // can be several places back: unrelated branches in between don't stop it).
  const otherBranches: BranchTip[] = [];
  for (const branch of byTipDate) {
    const at = otherBranches.findIndex((placed) => walksBefore(branch, placed));
    otherBranches.splice(at === -1 ? otherBranches.length : at, 0, branch);
  }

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
    // A branch is merged when its newest work is reachable from the trunk, whichever way it got
    // there. trunkContaining already holds, for every commit reachable from the trunk, the OLDEST
    // trunk-line commit that reaches it (a tip that is itself on the trunk's line maps to itself).
    // A branch with two copies (local and GitHub, when they differ) is merged only when BOTH are,
    // and "where" is where its newest copy got in: a copy merged weeks ago doesn't make a GitHub
    // copy that kept going "merged there".
    const entries = branchTipHashes.map((tip) => trunkContaining.get(tip));
    const mergeCommit = entries.every((entry) => entry !== undefined)
      ? (entries as string[]).reduce((latest, entry) =>
          (byHash.get(entry)?.authorDate ?? "") > (byHash.get(latest)?.authorDate ?? "") ? entry : latest
        )
      : undefined;
    const route = mergeCommit
      ? routeIntoTrunk(branchTipHashes[entries.indexOf(mergeCommit)], mergeCommit)
      : undefined;
    // Not merged, but some of its own commits may already be in the trunk (merged earlier, then it kept going).
    let partialMerge: GraphLane["partialMerge"];
    if (!mergeCommit) {
      const newestMerged = [...spine].reverse().findIndex((hash) => trunkContaining.has(hash));
      if (newestMerged > 0) {
        const at = spine.length - 1 - newestMerged;
        partialMerge = { mergeCommitHash: trunkContaining.get(spine[at])!, aheadHashes: spine.slice(at + 1) };
      }
    }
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
      ...(route ? { route } : {}),
      ...(partialMerge ? { partialMerge } : {}),
    });
  });

  // A branch that reached main through another branch is marked where it joined that branch: the
  // last merge on its route before main, as long as that merge sits on another branch's lane.
  const laneNameByWalkIndex = new Map(lanes.map((lane) => [lane.index, lane.branchName]));
  for (const lane of lanes) {
    const last = lane.route?.steps[lane.route.steps.length - 1];
    if (!last) continue;
    const owner = claimed.get(last.hash);
    if (owner === undefined || owner === 0 || owner === lane.index) continue;
    lane.mergedInto = { hash: last.hash, branchName: laneNameByWalkIndex.get(owner)! };
  }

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
        parents: [...commit.parents],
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
