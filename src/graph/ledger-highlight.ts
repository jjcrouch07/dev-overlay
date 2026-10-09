import type { CommitGraph, TrackModel } from "../types";
import type { Ledger, LedgerBranchRow } from "./ledger-model";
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

interface Container {
  rowId: string;
  hash: string;
}

const containerCache = new WeakMap<Ledger, (row: LedgerBranchRow) => Container | undefined>();

/**
 * Which branch each branch went into, from git's parent links and not from the model's single merge target (which can say
 * a branch merged into a later branch when it had already gone into an earlier one). Branch B went into C when a merge
 * commit on C's history, that is not on B's own, has B's tip in its history through one parent only: that merge brought B
 * in. A branch forked off another's tip did not join it. When several qualify the nearest (smallest history) wins, so a
 * branch that went into newest and, through it, into exp reads as going into newest. Main counts as a container too.
 */
function containersFor(graph: CommitGraph, model: TrackModel, ledger: Ledger, reach: ReachFn): (row: LedgerBranchRow) => Container | undefined {
  const cached = containerCache.get(ledger);
  if (cached) return cached;
  const mainTips = (model.tracks.find((t) => t.laneIndex === 0)?.strands ?? []).map((s) => s.tipHash);
  const candidates = [...ledger.branches.map((r) => ({ id: r.id, tips: r.tips })), { id: "main", tips: mainTips }];
  const sizes = new Map(candidates.map((c) => [c.id, reach(c.tips)] as const));
  const merges = graph.commits.filter((c) => (c.parents?.length ?? 0) >= 2);
  const results = new Map<string, Container | undefined>();
  const fn = (row: LedgerBranchRow): Container | undefined => {
    if (results.has(row.id)) return results.get(row.id);
    const own = reach(row.tips);
    const has = (set: Set<string>): boolean => row.tips.length > 0 && row.tips.every((t) => set.has(t));
    let best: Container | undefined;
    let bestSize = Infinity;
    for (const cand of candidates) {
      if (cand.id === row.id) continue;
      const rc = sizes.get(cand.id)!;
      if (rc.size >= bestSize || !has(rc)) continue;
      let hash: string | undefined;
      let when = Infinity;
      for (const m of merges) {
        if (!rc.has(m.hash) || own.has(m.hash) || !has(reach([m.hash]))) continue;
        if (!(m.parents ?? []).some((p) => !has(reach([p])))) continue;
        const t = Date.parse(m.authorDate);
        if (t < when) {
          when = t;
          hash = m.hash;
        }
      }
      if (hash) {
        best = { rowId: cand.id, hash };
        bestSize = rc.size;
      }
    }
    results.set(row.id, best);
    return best;
  };
  containerCache.set(ledger, fn);
  return fn;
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

  const route: Highlight["route"] = { feeders: [], exit: [] };
  const carried: Carried[] = [];
  if (branch) {
    const containerOf = containersFor(graph, model, ledger, reach);
    const walk = (id: string, seen: Set<string>): void => {
      for (const r of ledger.branches) {
        const c = containerOf(r);
        if (!c || c.rowId !== id || seen.has(r.id)) continue;
        seen.add(r.id);
        route.feeders.push({ rowId: r.id, intoRowId: id, hash: c.hash });
        walk(r.id, seen);
      }
    };
    walk(branch.id, new Set([branch.id]));
    const gone = new Set<string>([branch.id]);
    for (let cur: typeof branch | undefined = branch; cur; ) {
      const c = containerOf(cur);
      if (!c) break;
      route.exit.push({ rowId: cur.id, intoRowId: c.rowId, hash: c.hash });
      if (c.rowId === "main" || gone.has(c.rowId)) break;
      gone.add(c.rowId);
      cur = ledger.branches.find((r) => r.id === c.rowId);
    }
    // Main commits the branch has: those from its fork point, and those a branch that merged into it brought with it.
    if (branch.forkHash) {
      const mainTicks = new Set(model.tracks.find((t) => t.laneIndex === 0)?.ticks ?? []);
      const claimed = new Set<string>(reach([branch.forkHash]));
      for (const f of route.feeders) {
        if (f.intoRowId !== branch.id) continue;
        const tips = ledger.branches.find((r) => r.id === f.rowId)?.tips ?? [];
        const hashes = new Set<string>();
        for (const hash of reach(tips)) if (mainTicks.has(hash) && !claimed.has(hash)) hashes.add(hash);
        for (const hash of hashes) claimed.add(hash);
        if (hashes.size > 0) carried.push({ rowId: f.rowId, hashes });
      }
    }
  }
  return { neutral, added, bandEndHash, ring: name && name.onMain ? name.hash : null, route, carried };
}
