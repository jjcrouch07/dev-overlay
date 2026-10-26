import type { CommitGraph, TrackModel } from "../types";
import { buildScene, type Scene } from "./track-scene";
import type { Ledger } from "./ledger-model";

export const LEDGER_HEADER_PX = 28;
export const LEDGER_ROW_PX = 44;
export const LEDGER_SEPARATOR_PX = 30;
const MAIN_ROW_FALLBACK_PX = 50;
const CULL_MARGIN_PX = 30;
const STRAND_OFFSET_PX = 3; // GitHub's line sits this far above the row's centre, your machine's this far below

export interface LedgerSceneInput {
  graph: CommitGraph;
  model: TrackModel;
  ledger: Ledger;
  xOfMs: (ms: number) => number;
  pxPerDay: number;
  /** y of the top of the column headings. */
  top: number;
  /** The visible x window of the time axis; ticks outside it (plus a margin) are not built. */
  left: number;
  right: number;
  reducedMotion?: boolean;
}

/** A quiet stretch shorter than this is not worth drawing. */
export const WAIT_MIN_PX = 8;

export interface LedgerRowGeom { id: string; kind: "main" | "branch" | "name"; top: number; height: number; y: number }
/** `aheadFromX`: only on a branch that merged and kept going; the line from there on is the work added since. `waitFromX`: where the branch forked, when its first commit came well after: nothing of its own happened in between. */
export interface LedgerStrand { rowId: string; side: "github" | "machine"; colorSlot: number; x0: number; x1: number; y: number; aheadFromX?: number; waitFromX?: number }
export interface LedgerTick { rowId: string; hash: string; x: number; ahead?: true }
/** A fork link also says which row holds the commit it forked from and where the branch's own line starts, so a hover can draw it. */
export interface LedgerLink { rowId: string; kind: "fork" | "merge"; x: number; colorSlot: number; fromRowId?: string; toX?: number; toRowId?: string }
export interface LedgerRing { rowId: string; x: number; colorSlot: number }
export interface LedgerNameMark { rowId: string; hash: string; x: number; colorSlot: number; onMain: boolean }

export interface LedgerScene {
  trunk: Scene;
  rows: LedgerRowGeom[];
  strands: LedgerStrand[];
  ticks: LedgerTick[];
  links: LedgerLink[];
  mainRings: LedgerRing[];
  nameMarks: LedgerNameMark[];
  headerY: number;
  separatorY: number | null;
  top: number;
  bottom: number;
  xOfHash: (hash: string) => number | undefined;
}

export function buildLedgerScene(input: LedgerSceneInput): LedgerScene {
  const { graph, model, ledger, xOfMs, pxPerDay, top, left, right } = input;
  const byHash = new Map(graph.commits.map((c) => [c.hash, c]));
  const xOfHash = (hash: string | null | undefined): number | undefined => {
    const c = hash ? byHash.get(hash) : undefined;
    return c ? xOfMs(Date.parse(c.authorDate)) : undefined;
  };

  // Main's row is the existing trunk row, drawn from a model that holds the trunk alone.
  const trunkTrack = model.tracks.find((t) => t.laneIndex === 0);
  const trunkModel: TrackModel = {
    tracks: trunkTrack ? [trunkTrack] : [],
    rowOrder: trunkTrack ? [0] : [],
    hasGithub: model.hasGithub,
    ...(model.newestLocalHash ? { newestLocalHash: model.newestLocalHash } : {}),
    ...(model.githubNewestHash ? { githubNewestHash: model.githubNewestHash } : {}),
  };
  const mainTop = top + LEDGER_HEADER_PX;
  const sceneOf = (m: TrackModel): Scene =>
    buildScene({
      graph,
      model: m,
      xOfMs,
      pxPerDay,
      top: mainTop,
      left,
      right,
      rowScale: 1,
      ...(input.reducedMotion !== undefined ? { reducedMotion: input.reducedMotion } : {}),
    });
  const trunk = sceneOf(trunkModel);
  const mainRow = trunk.rows[0];
  const mainHeight = mainRow?.height ?? MAIN_ROW_FALLBACK_PX;
  const rows: LedgerRowGeom[] = [{ id: "main", kind: "main", top: mainTop, height: mainHeight, y: mainRow?.y ?? mainTop + mainHeight / 2 }];
  let cursor = mainTop + mainHeight;

  const strands: LedgerStrand[] = [];
  const ticks: LedgerTick[] = [];
  const links: LedgerLink[] = [];
  const mainRings: LedgerRing[] = [];
  for (const row of ledger.branches) {
    const cursorY = cursor + LEDGER_ROW_PX / 2;
    rows.push({ id: row.id, kind: "branch", top: cursor, height: LEDGER_ROW_PX, y: cursorY });
    cursor += LEDGER_ROW_PX;
    const xs = row.commitHashes.map(xOfHash).filter((x): x is number => x !== undefined);
    const forkX = xOfHash(row.forkHash);
    const mergeX = row.targetLane === null ? undefined : xOfHash(row.mergeHash);
    const partialX = row.partial ? xOfHash(row.partial.mergeHash) : undefined;
    const aheadSet = new Set(row.partial?.aheadHashes ?? []);
    if (xs.length > 0 || forkX !== undefined) {
      // The line starts where the branch's own work does; the fork link is how it ties back to the commit it came from.
      const startX = xs.length > 0 ? Math.min(...xs) : (forkX as number);
      const lastX = xs.length > 0 ? Math.max(...xs) : startX;
      const lastHash = row.commitHashes[row.commitHashes.length - 1];
      for (const side of row.sides) {
        const tipX = xOfHash(side.tipHash);
        // A side that is at the branch's last commit carries on to the merge, so the line reaches the merge mark.
        // A side that is behind stops at its own tip: that gap is how far GitHub and your machine differ.
        const atEnd = side.tipHash === lastHash || (tipX !== undefined && tipX >= lastX);
        const runX = side.runsOnTo ? xOfHash(side.runsOnTo) : undefined;
        const end = Math.max(tipX ?? lastX, runX ?? 0, atEnd && mergeX !== undefined ? mergeX : 0, startX);
        strands.push({
          rowId: row.id,
          side: side.side,
          colorSlot: row.colorSlot,
          x0: startX,
          x1: end,
          y: cursorY + (side.side === "github" ? -STRAND_OFFSET_PX : STRAND_OFFSET_PX),
          ...(partialX !== undefined && partialX > startX && partialX < end ? { aheadFromX: partialX } : {}),
          ...(forkX !== undefined && startX - forkX > WAIT_MIN_PX ? { waitFromX: forkX } : {}),
        });
      }
    }
    for (const hash of row.commitHashes) {
      const x = xOfHash(hash);
      if (x !== undefined && x >= left - CULL_MARGIN_PX && x <= right + CULL_MARGIN_PX) ticks.push({ rowId: row.id, hash, x, ...(aheadSet.has(hash) ? { ahead: true as const } : {}) });
    }
    if (forkX !== undefined) {
      const forkCommit = row.forkHash ? graph.commits.find((c) => c.hash === row.forkHash) : undefined;
      const fromRowId = forkCommit?.lane === 0 ? "main" : ledger.branches.find((r) => r.commitHashes.includes(row.forkHash ?? ""))?.id;
      links.push({ rowId: row.id, kind: "fork", x: forkX, colorSlot: row.colorSlot, ...(fromRowId ? { fromRowId } : {}), ...(xs.length > 0 ? { toX: Math.min(...xs) } : {}) });
    }
    if (mergeX !== undefined) links.push({ rowId: row.id, kind: "merge", x: mergeX, colorSlot: row.colorSlot });
    else if (partialX !== undefined && row.partial) {
      const toRowId = row.partial.targetRowId;
      links.push({ rowId: row.id, kind: "merge", x: partialX, colorSlot: row.colorSlot, ...(toRowId ? { toRowId } : {}) });
    }
    if (row.targetLane === 0 && mergeX !== undefined) mainRings.push({ rowId: row.id, x: mergeX, colorSlot: row.colorSlot });
  }

  let separatorY: number | null = null;
  if (ledger.names.length > 0) {
    separatorY = cursor + LEDGER_SEPARATOR_PX / 2;
    cursor += LEDGER_SEPARATOR_PX;
  }
  const nameMarks: LedgerNameMark[] = [];
  for (const row of ledger.names) {
    rows.push({ id: row.id, kind: "name", top: cursor, height: LEDGER_ROW_PX, y: cursor + LEDGER_ROW_PX / 2 });
    cursor += LEDGER_ROW_PX;
    const x = xOfHash(row.hash);
    if (x !== undefined) nameMarks.push({ rowId: row.id, hash: row.hash, x, colorSlot: row.colorSlot, onMain: row.onMain });
  }

  return {
    trunk,
    rows,
    strands,
    ticks,
    links,
    mainRings,
    nameMarks,
    headerY: top + LEDGER_HEADER_PX / 2,
    separatorY,
    top,
    bottom: cursor,
    xOfHash: (hash) => xOfHash(hash),
  };
}
