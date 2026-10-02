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
  /**
   * Only when `anchorHash` was moved right of the merge-base: the merge-base commit. The stretch
   * between the two is commits GitHub has that this machine already has under another branch.
   */
  baseAnchorHash?: string;
  /**
   * Only for a branch that has merged back into the trunk: its own last commit, where the shading
   * stops. The trunk and branches still going run on to the present, so they have none.
   */
  endHash?: string;
}

/** The lane commit just before its earliest GitHub-only commit, or null if none is drawn. */
function beforeFirstGithubOnly(graph: CommitGraph, laneIndex: number): string | null {
  const laneCommits = graph.commits.filter((c) => c.lane === laneIndex).sort((a, b) => a.x - b.x);
  const first = laneCommits.findIndex((c) => c.side === "github");
  return first > 0 ? laneCommits[first - 1].hash : null;
}

/**
 * Which lanes get a sync tint, and where it starts. Only out-of-sync lanes qualify, so color
 * means "needs attention". A branch that has merged back into trunk is shaded too, but only up to
 * its own last commit (its tip is no longer "now"). A branch that only GitHub has gets a "behind"
 * tint worked out from the graph's own commits, since there is no local branch to compare.
 */
export function computeSyncZones(graph: CommitGraph, branchSync: BranchSync[]): SyncZone[] {
  const syncByName = new Map(branchSync.map((s) => [s.name, s]));
  const zones: SyncZone[] = [];

  for (const lane of graph.lanes) {
    const ownCommits = graph.commits.filter((c) => c.lane === lane.index).sort((a, b) => a.x - b.x);
    const endsWhenMerged = lane.merged && lane.index !== 0;
    if (endsWhenMerged && ownCommits.length === 0) continue;
    const endHash = endsWhenMerged ? ownCommits[ownCommits.length - 1].hash : undefined;

    const sync = syncByName.get(lane.branchName);
    if (!sync && lane.index !== 0 && lane.onGithub === true && lane.onMachine === false && ownCommits.length > 0) {
      // Only GitHub has this branch. What this machine holds of it under another branch is
      // "already yours"; what no local branch has is new. Without sides, all of it counts as new.
      const sidesKnown = ownCommits.every((c) => c.side !== undefined);
      zones.push({
        laneIndex: lane.index,
        branchName: lane.branchName,
        state: "behind",
        ahead: 0,
        behind: ownCommits.length,
        ...(sidesKnown ? { behindNew: ownCommits.filter((c) => c.side === "github").length } : {}),
        anchorHash: lane.branchPointHash,
        ...(endHash ? { endHash } : {}),
      });
      continue;
    }
    if (!sync || sync.state === "sync") continue;

    let anchorHash = sync.baseHash;
    let baseAnchorHash: string | undefined;
    if (sync.state === "behind" || sync.state === "diverged") {
      // The merge-base can sit far left of the commits GitHub actually has extra, so when those
      // are drawn start the band just before the first of them.
      const moved = beforeFirstGithubOnly(graph, lane.index);
      if (moved && moved !== anchorHash) {
        baseAnchorHash = anchorHash ?? undefined;
        anchorHash = moved;
      }
    } else if (sync.state === "noUpstream") {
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
      ...(baseAnchorHash ? { baseAnchorHash } : {}),
      ...(endHash ? { endHash } : {}),
    });
  }
  return zones;
}
