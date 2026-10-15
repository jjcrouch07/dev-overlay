import type { CommitGraph } from "../types";
import { formatShortDate } from "../format";
import type { Ledger } from "./ledger-model";
import type { LedgerScene } from "./ledger-scene";
import type { GhostBranch } from "./ghost-branches";

/** How far above its host line (or above its parent strand) a ghost strand is drawn. */
export const GHOST_LIFT_PX = 22;
/** How far a marker rises when a live-version dot already sits on its commit, so the two do not overlap. */
export const GAS_DOT_CLEARANCE_PX = 22;
const COLOR_SLOTS = 7;
const WINDOW_MARGIN_PX = 12;

/** A hollow square on the merge commit of a merged, deleted branch. */
export interface GhostMarker {
  /** The merge commit's hash. */
  id: string;
  x: number;
  /** Where the marker is drawn: the row's y, raised when something else sits on the commit. */
  y: number;
  /** The y of the line the merge is on. */
  rowY: number;
  rowId: string;
  name: string;
  commitCount: number;
  colorSlot: number;
  tooltip: string;
  ghost: GhostBranch;
}

/** The deleted branch drawn above its marker, from where it forked to where it merged. */
export interface GhostStrand {
  y: number;
  x0: number;
  x1: number;
  /** Where the branch left its row; null when that is left of the window. */
  forkX: number | null;
  mergeX: number;
  ticks: number[];
  label: string;
  nested: GhostMarker[];
}

export interface GhostWindow {
  left: number;
  right: number;
  xOfMs: (ms: number) => number;
}

/** Deleted names are no longer in the branch list, so a colour comes from the name itself. */
export function ghostColorSlot(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return (h % COLOR_SLOTS) + 1;
}

export function ghostTooltip(ghost: GhostBranch): string {
  const n = ghost.commits.length;
  const from = formatShortDate(ghost.commits[0]?.authorDate ?? ghost.mergedAt);
  return `${ghost.name} · merged and deleted · ${n} commit${n === 1 ? "" : "s"} · ${from} to ${formatShortDate(ghost.mergedAt)}`;
}

function markerFor(ghost: GhostBranch, x: number, y: number, rowId: string, rowY: number = y): GhostMarker {
  return { id: ghost.mergeHash, x, y, rowY, rowId, name: ghost.name, commitCount: ghost.commits.length, colorSlot: ghostColorSlot(ghost.name), tooltip: ghostTooltip(ghost), ghost };
}

/**
 * One marker per ghost whose merge commit is drawn: in main's row, or in the row of the branch that holds it.
 * `occupied` holds the commits that already carry a live-version dot; a marker on one of them is raised clear of it.
 */
export function buildGhostMarkers(i: { ghosts: GhostBranch[]; scene: LedgerScene; ledger: Ledger; graph: CommitGraph; occupied?: Set<string> }): GhostMarker[] {
  const byHash = new Map(i.graph.commits.map((c) => [c.hash, c]));
  const rowY = new Map(i.scene.rows.map((r) => [r.id, r.y]));
  const { left, right } = i.scene.trunk;
  const out: GhostMarker[] = [];
  for (const ghost of i.ghosts) {
    const commit = byHash.get(ghost.mergeHash);
    const x = i.scene.xOfHash(ghost.mergeHash);
    if (!commit || x === undefined || x < left - WINDOW_MARGIN_PX || x > right + WINDOW_MARGIN_PX) continue;
    const rowId = commit.lane === 0 ? "main" : i.ledger.branches.find((r) => r.commitHashes.includes(ghost.mergeHash))?.id;
    const y = rowId === undefined ? undefined : rowY.get(rowId);
    if (rowId === undefined || y === undefined) continue;
    out.push(markerFor(ghost, x, y - (i.occupied?.has(ghost.mergeHash) ? GAS_DOT_CLEARANCE_PX : 0), rowId, y));
  }
  return out;
}

/** Where the ghost's strand, ticks and nested markers go. Anything left of the window is clipped to its edge. */
export function buildGhostStrand(marker: GhostMarker, w: GhostWindow): GhostStrand {
  const ghost = marker.ghost;
  const y = marker.y - GHOST_LIFT_PX;
  const xOf = (iso: string): number => w.xOfMs(Date.parse(iso));
  const forkRaw = xOf(ghost.fork?.authorDate ?? ghost.commits[0]?.authorDate ?? ghost.mergedAt);
  const x0 = Math.max(forkRaw, w.left);
  const nested: GhostMarker[] = [];
  for (const inner of ghost.nested) {
    const x = xOf(inner.mergedAt);
    if (x >= w.left && x <= w.right) nested.push(markerFor(inner, x, y, marker.rowId));
  }
  return {
    y,
    x0,
    x1: Math.max(marker.x, x0),
    forkX: forkRaw >= w.left ? forkRaw : null,
    mergeX: marker.x,
    ticks: ghost.commits.map((c) => xOf(c.authorDate)).filter((x) => x >= w.left && x <= w.right),
    label: `${ghost.name} · deleted`,
    nested,
  };
}
