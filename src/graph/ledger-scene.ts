import type { CommitGraph, TrackModel } from "../types";
import { buildScene, type Scene } from "./track-scene";
import type { Ledger } from "./ledger-model";

export const LEDGER_HEADER_PX = 28;
export const LEDGER_ROW_PX = 44;
export const LEDGER_SEPARATOR_PX = 30;
const MAIN_ROW_FALLBACK_PX = 50;
const CULL_MARGIN_PX = 30;
const OPEN_END_PX = 8; // an unmerged branch's bar runs a little past its last commit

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

export interface LedgerRowGeom { id: string; kind: "main" | "branch" | "name"; top: number; height: number; y: number }
export interface LedgerBar { rowId: string; colorSlot: number; x0: number; x1: number; merged: boolean }
export interface LedgerTick { rowId: string; hash: string; x: number }
export interface LedgerLink { rowId: string; kind: "fork" | "merge"; x: number; colorSlot: number }
export interface LedgerRing { x: number; colorSlot: number }
export interface LedgerNameMark { rowId: string; hash: string; x: number; colorSlot: number; onMain: boolean }

export interface LedgerScene {
  trunk: Scene;
  rows: LedgerRowGeom[];
  bars: LedgerBar[];
  ticks: LedgerTick[];
  links: LedgerLink[];
  mainRings: LedgerRing[];
  nameMarks: LedgerNameMark[];
  headerY: number;
  separatorY: number | null;
  top: number;
  bottom: number;
  xOfHash: (hash: string) => number | undefined;
  /** Main's row built for these commits instead of main's own: what a branch added, drawn on main. */
  ghost: (hashes: string[]) => Scene;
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
  // Commits drawn on other rows, drawn again as main's own kind of tick on main's row (same code, so the same GitHub and machine halves).
  const ghost = (hashes: string[]): Scene =>
    sceneOf({ ...trunkModel, tracks: trunkTrack ? [{ ...trunkTrack, ticks: [...hashes] }] : [] });
  const mainRow = trunk.rows[0];
  const mainHeight = mainRow?.height ?? MAIN_ROW_FALLBACK_PX;
  const rows: LedgerRowGeom[] = [{ id: "main", kind: "main", top: mainTop, height: mainHeight, y: mainRow?.y ?? mainTop + mainHeight / 2 }];
  let cursor = mainTop + mainHeight;

  const bars: LedgerBar[] = [];
  const ticks: LedgerTick[] = [];
  const links: LedgerLink[] = [];
  const mainRings: LedgerRing[] = [];
  for (const row of ledger.branches) {
    rows.push({ id: row.id, kind: "branch", top: cursor, height: LEDGER_ROW_PX, y: cursor + LEDGER_ROW_PX / 2 });
    cursor += LEDGER_ROW_PX;
    const xs = row.commitHashes.map(xOfHash).filter((x): x is number => x !== undefined);
    const forkX = xOfHash(row.forkHash);
    const mergeX = row.targetLane === null ? undefined : xOfHash(row.mergeHash);
    if (xs.length > 0 || forkX !== undefined) {
      const startX = forkX ?? Math.min(...xs);
      const lastX = xs.length > 0 ? Math.max(...xs) : startX;
      const endX = mergeX !== undefined ? Math.max(mergeX, lastX) : lastX + OPEN_END_PX;
      bars.push({ rowId: row.id, colorSlot: row.colorSlot, x0: Math.min(startX, endX), x1: endX, merged: mergeX !== undefined });
    }
    for (const hash of row.commitHashes) {
      const x = xOfHash(hash);
      if (x !== undefined && x >= left - CULL_MARGIN_PX && x <= right + CULL_MARGIN_PX) ticks.push({ rowId: row.id, hash, x });
    }
    if (forkX !== undefined) links.push({ rowId: row.id, kind: "fork", x: forkX, colorSlot: row.colorSlot });
    if (mergeX !== undefined) links.push({ rowId: row.id, kind: "merge", x: mergeX, colorSlot: row.colorSlot });
    if (row.targetLane === 0 && mergeX !== undefined) mainRings.push({ x: mergeX, colorSlot: row.colorSlot });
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
    bars,
    ticks,
    links,
    mainRings,
    nameMarks,
    headerY: top + LEDGER_HEADER_PX / 2,
    separatorY,
    top,
    bottom: cursor,
    xOfHash: (hash) => xOfHash(hash),
    ghost,
  };
}
