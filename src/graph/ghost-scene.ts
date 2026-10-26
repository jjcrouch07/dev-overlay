import type { CommitGraph } from "../types";
import { formatShortDate, shortHash, truncate } from "../format";
import type { Ledger } from "./ledger-model";
import type { LedgerScene } from "./ledger-scene";
import type { GhostBranch, GhostCommit } from "./ghost-branches";

/** How far above its host line (or above its parent strand) a ghost strand is drawn. */
export const GHOST_LIFT_PX = 22;
/** How far a marker rises when a live-version dot already sits on its commit, so the two do not overlap. */
export const GAS_DOT_CLEARANCE_PX = 22;
const COLOR_SLOTS = 7;
const WINDOW_MARGIN_PX = 12;
const LABEL_CHAR_PX = 6.6;
const LABEL_PAD_PX = 24;
const TICK_MESSAGE_MAX_CHARS = 80;

/** A hollow square on the merge commit of a merged, deleted branch. */
export interface GhostMarker {
  /** The merge commit's hash. */
  id: string;
  x: number;
  /** False when the merge is right of the window: no square is drawn, but an open strand still runs in from the left. */
  inView: boolean;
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

/** A commit on a ghost strand, with what to say when it is pointed at. */
export interface GhostTick {
  x: number;
  text: string;
}

/** The deleted branch drawn above its marker, from where it forked to where it merged. */
export interface GhostStrand {
  y: number;
  x0: number;
  x1: number;
  /** Where the branch left its row; null when that is left of the window. */
  forkX: number | null;
  /** Null when the merge is right of the window: there is no leg to draw. */
  mergeX: number | null;
  ticks: GhostTick[];
  label: string;
  /** Where the label sits: at the merge end of a strand long enough to hold it, else at its start. */
  labelX: number;
  labelAnchor: "start" | "end";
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

/** "Pat", "Pat and Sam", "Pat and 2 others"; empty when no commit says who made it. */
function authorsOf(ghost: GhostBranch): string {
  const names = [...new Set(ghost.commits.map((c) => c.authorName).filter((n): n is string => Boolean(n)))];
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  return names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]} and ${names.length - 1} others`;
}

export function ghostTooltip(ghost: GhostBranch): string {
  const n = ghost.commits.length;
  const from = formatShortDate(ghost.commits[0]?.authorDate ?? ghost.mergedAt);
  const authors = authorsOf(ghost);
  return `${ghost.name} · merged and deleted · ${n} commit${n === 1 ? "" : "s"}${authors ? ` · by ${authors}` : ""} · ${from} to ${formatShortDate(ghost.mergedAt)}`;
}

function tickText(c: GhostCommit): string {
  return `${shortHash(c.hash)} · ${truncate(c.message, TICK_MESSAGE_MAX_CHARS)}${c.authorName ? ` · ${c.authorName}` : ""} · ${formatShortDate(c.authorDate)}`;
}

function markerFor(ghost: GhostBranch, x: number, y: number, rowId: string, rowY: number = y): GhostMarker {
  return { id: ghost.mergeHash, x, inView: true, y, rowY, rowId, name: ghost.name, commitCount: ghost.commits.length, colorSlot: ghostColorSlot(ghost.name), tooltip: ghostTooltip(ghost), ghost };
}

/**
 * One marker per ghost whose merge commit is drawn: in main's row, or in the row of the branch that holds it.
 * A ghost whose merge is right of the window but whose branch started inside it is kept (not `inView`), so an open
 * strand carries on across the window when the graph is scrolled.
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
    if (!commit || x === undefined || x < left - WINDOW_MARGIN_PX) continue;
    const inView = x <= right + WINDOW_MARGIN_PX;
    if (!inView) {
      const forkX = i.scene.xOfHash(ghost.fork?.hash ?? ghost.commits[0]?.hash ?? "");
      if (forkX === undefined || forkX > right) continue; // the whole branch is right of the window
    }
    const rowId = commit.lane === 0 ? "main" : i.ledger.branches.find((r) => r.commitHashes.includes(ghost.mergeHash))?.id;
    const y = rowId === undefined ? undefined : rowY.get(rowId);
    if (rowId === undefined || y === undefined) continue;
    out.push({ ...markerFor(ghost, x, y - (i.occupied?.has(ghost.mergeHash) ? GAS_DOT_CLEARANCE_PX : 0), rowId, y), inView });
  }
  return out;
}

/** Where the ghost's strand, ticks and nested markers go. Anything left of the window is clipped to its edge. */
export function buildGhostStrand(marker: GhostMarker, w: GhostWindow): GhostStrand {
  const ghost = marker.ghost;
  const y = marker.y - GHOST_LIFT_PX;
  const xOf = (iso: string): number => w.xOfMs(Date.parse(iso));
  const forkRaw = xOf(ghost.fork?.authorDate ?? ghost.commits[0]?.authorDate ?? ghost.mergedAt);
  // The line starts at the branch's first commit; the leg stays at the commit it forked from.
  const firstRaw = ghost.commits.length > 0 ? Math.min(...ghost.commits.map((c) => xOf(c.authorDate))) : forkRaw;
  const x0 = Math.max(Math.min(Math.max(firstRaw, forkRaw), marker.x), w.left);
  const nested: GhostMarker[] = [];
  for (const inner of ghost.nested) {
    const x = xOf(inner.mergedAt);
    if (x >= w.left && x <= w.right) nested.push(markerFor(inner, x, y, marker.rowId));
  }
  const x1 = Math.min(Math.max(marker.x, x0), w.right);
  const label = `${ghost.name} · deleted`;
  const roomy = x1 - x0 >= label.length * LABEL_CHAR_PX + LABEL_PAD_PX;
  return {
    y,
    x0,
    x1,
    forkX: forkRaw >= w.left ? forkRaw : null,
    mergeX: marker.x <= w.right ? marker.x : null,
    ticks: ghost.commits.map((c) => ({ x: xOf(c.authorDate), text: tickText(c) })).filter((t) => t.x >= w.left && t.x <= w.right),
    label,
    labelX: roomy ? x1 - 12 : x0 + 6,
    labelAnchor: roomy ? "end" : "start",
    nested,
  };
}
