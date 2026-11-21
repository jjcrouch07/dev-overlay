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

interface Containers {
  /** The nearest branch (or main) a branch went into: what it fed. */
  nearest: (row: LedgerBranchRow) => Container | undefined;
  /** Where it went on: the nearest one that itself leads to main. */
  onward: (row: LedgerBranchRow) => Container | undefined;
}

const containerCache = new WeakMap<Ledger, Containers>();

/**
 * Which branch each branch went into, from git's parent links and not from the model's single merge target (which can say
 * a branch merged into a later branch when it had already gone into an earlier one). Branch B went into C when a merge
 * commit on C's history, that is not on B's own, has B's tip in its history through one parent only: that merge brought B
 * in. A branch forked off another's tip did not join it. When several qualify the nearest (smallest history) wins, so a
 * branch that went into newest and, through it, into exp reads as going into newest. Main counts as a container too.
 */
function containersFor(graph: CommitGraph, model: TrackModel, ledger: Ledger, reach: ReachFn): Containers {
  const cached = containerCache.get(ledger);
  if (cached) return cached;
  const mainTips = (model.tracks.find((t) => t.laneIndex === 0)?.strands ?? []).map((s) => s.tipHash);
  const candidates = [...ledger.branches.map((r) => ({ id: r.id, tips: r.tips })), { id: "main", tips: mainTips }];
  const sizes = new Map(candidates.map((c) => [c.id, reach(c.tips)] as const));
  const merges = graph.commits.filter((c) => (c.parents?.length ?? 0) >= 2);
  const byHash = new Map(graph.commits.map((c) => [c.hash, c]));
  const tipsOf = new Map(candidates.map((c) => [c.id, c.tips] as const));
  const firstParentChain = (tip: string): string[] => {
    const chain: string[] = [];
    const seen = new Set<string>();
    for (let cur: string | undefined = tip; cur && !seen.has(cur); cur = byHash.get(cur)?.parents?.[0]) {
      seen.add(cur);
      chain.push(cur);
    }
    return chain;
  };
  const chainSets = new Map<string, Set<string>>();
  const chainSetOf = (id: string): Set<string> => {
    let set = chainSets.get(id);
    if (!set) {
      set = new Set((tipsOf.get(id) ?? []).flatMap((t) => firstParentChain(t)));
      chainSets.set(id, set);
    }
    return set;
  };
  const inheritedCache = new Map<string, Set<string> | undefined>();
  /**
   * The history a candidate was forked with: everything up to the nearest commit on its own first-parent line that also sits on
   * the first-parent line of a larger candidate holding all of it. A merge in there was made on that larger line.
   */
  const inheritedBy = (id: string): Set<string> | undefined => {
    if (inheritedCache.has(id)) return inheritedCache.get(id);
    const own = sizes.get(id)!;
    const tip = tipsOf.get(id)?.[0];
    const larger = candidates.filter((o) => o.id !== id && (tipsOf.get(o.id)?.length ?? 0) > 0 && [...own].every((h) => sizes.get(o.id)!.has(h)));
    let result: Set<string> | undefined;
    if (tip && larger.length > 0) {
      const fork = firstParentChain(tip).find((h) => larger.some((o) => chainSetOf(o.id).has(h)));
      result = fork ? reach([fork]) : undefined;
    }
    inheritedCache.set(id, result);
    return result;
  };
  const rowById = new Map(ledger.branches.map((r) => [r.id, r]));
  // every branch (and main) B went into, nearest first, each with the merge commit that brought B in
  const qualifying = new Map<string, Array<Container & { size: number }>>();
  const qualifiersOf = (row: LedgerBranchRow): Array<Container & { size: number }> => {
    const known = qualifying.get(row.id);
    if (known) return known;
    const own = reach(row.tips);
    const has = (set: Set<string>): boolean => row.tips.length > 0 && row.tips.every((t) => set.has(t));
    const found: Array<Container & { size: number }> = [];
    for (const cand of candidates) {
      if (cand.id === row.id) continue;
      const rc = sizes.get(cand.id)!;
      if (!has(rc)) continue;
      // A merge the candidate already had when it was forked off a larger branch's line was done by that branch, not by the
      // candidate, so it did not take this branch into the candidate.
      const inherited = inheritedBy(cand.id);
      let hash: string | undefined;
      let when = Infinity;
      for (const m of merges) {
        if (!rc.has(m.hash) || own.has(m.hash) || !has(reach([m.hash]))) continue;
        if (inherited?.has(m.hash)) continue;
        if (!(m.parents ?? []).some((p) => !has(reach([p])))) continue;
        const t = Date.parse(m.authorDate);
        if (t < when) {
          when = t;
          hash = m.hash;
        }
      }
      if (hash) found.push({ rowId: cand.id, hash, size: rc.size });
    }
    found.sort((a, b) => a.size - b.size);
    qualifying.set(row.id, found);
    return found;
  };
  const reachesMainMemo = new Map<string, boolean>();
  const reachesMain = (row: LedgerBranchRow, visiting: Set<string>): boolean => {
    const known = reachesMainMemo.get(row.id);
    if (known !== undefined) return known;
    if (visiting.has(row.id)) return false;
    visiting.add(row.id);
    const yes = qualifiersOf(row).some((c) => {
      if (c.rowId === "main") return true;
      const next = rowById.get(c.rowId);
      return next !== undefined && reachesMain(next, visiting);
    });
    visiting.delete(row.id);
    reachesMainMemo.set(row.id, yes);
    return yes;
  };
  // The nearest branch it went into that itself leads to main; a branch that went into main and also into a branch that
  // never reached main goes on to main. When none leads to main, the nearest.
  const nearest = (row: LedgerBranchRow): Container | undefined => {
    const first = qualifiersOf(row)[0];
    return first ? { rowId: first.rowId, hash: first.hash } : undefined;
  };
  const onward = (row: LedgerBranchRow): Container | undefined => {
    const list = qualifiersOf(row);
    const onward = list.find((c) => c.rowId === "main" || (rowById.get(c.rowId) !== undefined && reachesMain(rowById.get(c.rowId)!, new Set([row.id]))));
    const pick = onward ?? list[0];
    return pick ? { rowId: pick.rowId, hash: pick.hash } : undefined;
  };
  const made = { nearest, onward };
  containerCache.set(ledger, made);
  return made;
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
    const containers = containersFor(graph, model, ledger, reach);
    const walk = (id: string, seen: Set<string>): void => {
      for (const r of ledger.branches) {
        const c = containers.nearest(r);
        if (!c || c.rowId !== id || seen.has(r.id)) continue;
        seen.add(r.id);
        route.feeders.push({ rowId: r.id, intoRowId: id, hash: c.hash });
        walk(r.id, seen);
      }
    };
    walk(branch.id, new Set([branch.id]));
    const gone = new Set<string>([branch.id]);
    for (let cur: typeof branch | undefined = branch; cur; ) {
      const c = containers.onward(cur);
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
