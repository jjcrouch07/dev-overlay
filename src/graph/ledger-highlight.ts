import type { CommitGraph, TrackModel } from "../types";
import type { Ledger } from "./ledger-model";
import type { ReachFn } from "./reach";

/** A merge on the route: `rowId` joined `intoRowId` ("main" for the trunk) at the merge commit `hash`. */
export interface RouteStep {
  rowId: string;
  intoRowId: string;
  hash: string;
}

/** Main commits that reached the branch through a branch that merged into it, not through the branch's own fork point. */
export interface Carried {
  rowId: string;
  hashes: Set<string>;
}

export interface Highlight {
  neutral: Set<string>;
  added: Set<string>;
  bandEndHash: string | null;
  ring: string | null;
  /** What fed the branch (every branch merged into it, and into those) and where it went on to, up to main. */
  route: { feeders: RouteStep[]; exit: RouteStep[] };
  carried: Carried[];
}

const nothing = (): Highlight => ({ neutral: new Set(), added: new Set(), bandEndHash: null, ring: null, route: { feeders: [], exit: [] }, carried: [] });

/**
 * What lights on main's row when a ledger row is pointed at: everything on that branch. Which commits are on a branch is
 * git's reachability from its tip(s); only the commits main's row shows can light (main's own, and those of branches that
 * are in main). The commits the branch added take its colour; the rest are neutral.
 */
export function highlightFor(graph: CommitGraph, model: TrackModel, ledger: Ledger, rowId: string, reach: ReachFn): Highlight {
  const branch = ledger.branches.find((r) => r.id === rowId);
  const name = ledger.names.find((r) => r.id === rowId);
  const tips = branch ? branch.tips : name ? name.tips : [];
  if (tips.length === 0) return nothing();

  const drawn = new Set<string>(model.tracks.find((t) => t.laneIndex === 0)?.ticks ?? []);
  for (const r of ledger.branches) if (r.inMain) for (const hash of r.commitHashes) drawn.add(hash);

  const added = new Set<string>(branch && branch.inMain ? branch.commitHashes : []);
  const neutral = new Set<string>();
  for (const hash of reach(tips)) if (drawn.has(hash) && !added.has(hash)) neutral.add(hash);

  const byHash = new Map(graph.commits.map((c) => [c.hash, c]));
  let bandEndHash: string | null = null;
  let latest = -Infinity;
  for (const hash of [...neutral, ...added]) {
    const when = Date.parse(byHash.get(hash)?.authorDate ?? "");
    if (Number.isFinite(when) && when > latest) {
      latest = when;
      bandEndHash = hash;
    }
  }

  const rowIdOfLane = (lane: number): string => (lane === 0 ? "main" : `lane:${lane}`);
  const route: Highlight["route"] = { feeders: [], exit: [] };
  const carried: Carried[] = [];
  if (branch) {
    const rowOfLane = new Map(ledger.branches.map((r) => [r.laneIndex, r]));
    const seen = new Set<number>([branch.laneIndex]);
    const walk = (lane: number): void => {
      for (const r of ledger.branches) {
        if (r.targetLane !== lane || seen.has(r.laneIndex) || !r.mergeHash) continue;
        seen.add(r.laneIndex);
        route.feeders.push({ rowId: r.id, intoRowId: rowIdOfLane(lane), hash: r.mergeHash });
        walk(r.laneIndex);
      }
    };
    walk(branch.laneIndex);
    const gone = new Set<number>([branch.laneIndex]);
    for (let cur: typeof branch | undefined = branch; cur && cur.targetLane !== null && cur.mergeHash; ) {
      route.exit.push({ rowId: cur.id, intoRowId: rowIdOfLane(cur.targetLane), hash: cur.mergeHash });
      if (cur.targetLane === 0 || gone.has(cur.targetLane)) break;
      gone.add(cur.targetLane);
      cur = rowOfLane.get(cur.targetLane);
    }
    // Main commits the branch has: those from its fork point, and those a merged-in branch brought with it.
    if (branch.forkHash) {
      const mainTicks = new Set(model.tracks.find((t) => t.laneIndex === 0)?.ticks ?? []);
      const claimed = new Set<string>();
      for (const hash of reach([branch.forkHash])) claimed.add(hash);
      for (const f of ledger.branches) {
        if (f.targetLane !== branch.laneIndex) continue;
        const hashes = new Set<string>();
        for (const hash of reach(f.tips)) if (mainTicks.has(hash) && !claimed.has(hash)) hashes.add(hash);
        for (const hash of hashes) claimed.add(hash);
        if (hashes.size > 0) carried.push({ rowId: f.id, hashes });
      }
    }
  }
  return { neutral, added, bandEndHash, ring: name && name.onMain ? name.hash : null, route, carried };
}
