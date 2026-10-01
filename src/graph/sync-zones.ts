import type { CommitGraph } from "../types";
import type { BranchSync } from "../scanner/git-log";

export type SyncZoneState = "ahead" | "behind" | "diverged" | "noUpstream";

/** One lane whose background changes shade, starting just after `anchorHash`. */
export interface SyncZone {
  laneIndex: number;
  branchName: string;
  state: SyncZoneState;
  ahead: number;
  behind: number;
  /** Of `ahead`, how many are on no GitHub branch at all; undefined means all of them. */
  aheadNew?: number;
  /** Of `behind`, how many are on no local branch at all; undefined means all of them. */
  behindNew?: number;
  /** Only for noUpstream: how many commits are on no GitHub branch at all; undefined = unknown. */
  notOnGithub?: number;
  /** Commit where the lane stops agreeing with GitHub; the shading starts to its right. */
  anchorHash: string | null;
}

/**
 * Which lanes get a sync tint, and where it starts. Only out-of-sync lanes qualify, so color
 * means "needs attention". A branch that has already merged back into trunk is skipped (its
 * tip is no longer "now"), but the trunk itself is never skipped even though it is marked merged.
 */
export function computeSyncZones(graph: CommitGraph, branchSync: BranchSync[]): SyncZone[] {
  const syncByName = new Map(branchSync.map((s) => [s.name, s]));
  const zones: SyncZone[] = [];

  for (const lane of graph.lanes) {
    if (lane.merged && lane.index !== 0) continue;
    const sync = syncByName.get(lane.branchName);
    if (!sync || sync.state === "sync") continue;

    let anchorHash = sync.baseHash;
    if (sync.state === "noUpstream") {
      // Nothing to compare against, so shade from where the branch started instead.
      const earliest = graph.commits
        .filter((c) => c.lane === lane.index)
        .reduce<{ hash: string; x: number } | null>(
          (best, c) => (best === null || c.x < best.x ? { hash: c.hash, x: c.x } : best),
          null
        );
      anchorHash = lane.branchPointHash ?? earliest?.hash ?? null;
    }

    zones.push({
      laneIndex: lane.index,
      branchName: lane.branchName,
      state: sync.state,
      ahead: sync.ahead,
      behind: sync.behind,
      aheadNew: sync.aheadNew,
      behindNew: sync.behindNew,
      notOnGithub: sync.notOnGithub,
      anchorHash,
    });
  }
  return zones;
}
