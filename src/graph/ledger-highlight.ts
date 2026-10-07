import type { CommitGraph, TrackModel } from "../types";
import type { Ledger } from "./ledger-model";
import type { ReachFn } from "./reach";

export interface Highlight {
  neutral: Set<string>;
  added: Set<string>;
  bandEndHash: string | null;
  ring: string | null;
}

const nothing = (): Highlight => ({ neutral: new Set(), added: new Set(), bandEndHash: null, ring: null });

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
  return { neutral, added, bandEndHash, ring: name && name.onMain ? name.hash : null };
}
