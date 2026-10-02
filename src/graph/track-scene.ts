import type { CommitGraph, TrackModel } from "../types";
import { trackNames, type TrackName } from "./build-tracks";
import { formatCommitDate, shortHash } from "../format";
import {
  CORNER_RADIUS_PX,
  STRAND_OFFSET_PX,
  STUB_LENGTH_PX,
  forkPath,
  mergePath,
  pinchZones,
  solidClipRanges,
  strandPath,
  tickOpacityFor,
  type PinchZone,
} from "./track-geometry";

export const ROW_PX = 50;
export const ROW_TWO_NAMES_PX = 64;
export const MIN_ROW_SCALE = 0.8;
const TICK_CULL_MARGIN_PX = 30;

export interface SceneInput {
  graph: CommitGraph;
  model: TrackModel;
  /** Time to screen x. */
  xOfMs: (ms: number) => number;
  pxPerDay: number;
  /** y of the top edge of the first row. */
  top: number;
  /** The visible x window; ticks outside it (plus a margin) are not built. */
  left: number;
  right: number;
  /** 1 = natural row heights; the renderer passes less to squeeze many rows into a short pane. */
  rowScale?: number;
  reducedMotion?: boolean;
}

export interface SceneStrand {
  side: "github" | "machine";
  name: string;
  colorSlot: number;
  y: number;
  x0: number;
  x1: number;
  d: string;
  /** GitHub strand only: the x ranges kept solid (cut around pinch centres); null = the whole strand. */
  solidRanges: Array<[number, number]> | null;
}

export interface SceneRow {
  laneIndex: number;
  top: number;
  height: number;
  y: number;
  stub: boolean;
  names: TrackName[];
  strands: SceneStrand[];
  zones: PinchZone[];
  /** Your copy of the GitHub name, stopped short: a 14px dashed stub at the commit it points to. */
  staleStub?: { name: string; colorSlot: number; hash: string; x0: number; x1: number; y: number };
}

export interface SceneConnector {
  kind: "fork" | "merge" | "stale";
  laneIndex: number;
  colorSlot: number;
  d: string;
}

export interface SceneTick {
  hash: string;
  laneIndex: number;
  colorSlot: number;
  x: number;
  y: number;
  up: boolean;
  down: boolean;
  /** A branch attaches here: drawn thicker and taller. */
  attach: boolean;
}

export interface SceneNewestLine {
  x: number;
  label: string;
  hover: string;
}

export interface Scene {
  rows: SceneRow[];
  connectors: SceneConnector[];
  ticks: SceneTick[];
  tickOpacity: number;
  newestLine?: SceneNewestLine;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function rowHeightFor(nameCount: number): number {
  return nameCount >= 2 ? ROW_TWO_NAMES_PX : ROW_PX;
}

/** Height of every row at natural size, so the renderer can work out how much to squeeze. */
export function naturalRowsHeight(model: TrackModel): number {
  const trackByLane = new Map(model.tracks.map((t) => [t.laneIndex, t]));
  return model.rowOrder.reduce((sum, laneIndex) => {
    const track = trackByLane.get(laneIndex);
    return sum + (track ? rowHeightFor(trackNames(track, model.hasGithub).length) : 0);
  }, 0);
}

export function buildScene(input: SceneInput): Scene {
  const { graph, model, xOfMs, pxPerDay, top, left, right, rowScale = 1 } = input;
  const commitByHash = new Map(graph.commits.map((c) => [c.hash, c]));
  const trackByLane = new Map(model.tracks.map((t) => [t.laneIndex, t]));
  const xOfHash = (hash: string | null | undefined): number | undefined => {
    const commit = hash ? commitByHash.get(hash) : undefined;
    return commit ? xOfMs(Date.parse(commit.authorDate)) : undefined;
  };
  const laneOfHash = (hash: string | null | undefined): number | undefined => (hash ? commitByHash.get(hash)?.lane : undefined);

  // Every x where something attaches to a track (a fork leaves it, a merge lands on it, a stub or a
  // stale name hangs from it), so the track's two strands can pinch there.
  const attachXs = new Map<number, number[]>();
  const attachHashes = new Set<string>();
  for (const track of model.tracks) {
    for (const hash of [track.forkHash, track.mergeHash, track.staleLocal?.tipHash]) {
      if (!hash) continue;
      attachHashes.add(hash);
      const lane = laneOfHash(hash);
      const x = xOfHash(hash);
      if (lane !== undefined && x !== undefined) attachXs.set(lane, [...(attachXs.get(lane) ?? []), x]);
    }
  }

  const rows: SceneRow[] = [];
  let cursor = top;
  for (const laneIndex of model.rowOrder) {
    const track = trackByLane.get(laneIndex);
    if (!track) continue;
    const names = trackNames(track, model.hasGithub);
    const height = rowHeightFor(names.length) * rowScale;
    const y = cursor + height / 2;
    cursor += height;

    const strands: SceneStrand[] = [];
    for (const s of track.strands) {
      const tipX = xOfHash(s.tipHash);
      if (!track.stub && tipX === undefined) continue; // a tip that is not in the log: draw nothing for it
      const forkX = !track.stub && s.fromHash ? xOfHash(s.fromHash) : undefined;
      const firstTickX = xOfHash(track.ticks[0]);
      // A branch's line spans from where its commits start to where it forks from: a rebased
      // branch keeps its old author dates, so its commits can be dated before the commit it now
      // sits on, and the line must still run under them and meet the fork connector.
      const x0 = track.stub
        ? tipX
        : s.fromHash
          ? forkX === undefined
            ? firstTickX
            : Math.min(forkX, firstTickX ?? forkX)
          : firstTickX;
      if (x0 === undefined) continue;
      const runX = s.runsOnTo ? xOfHash(s.runsOnTo) : undefined;
      const rawEnd = track.stub ? x0 + STUB_LENGTH_PX : Math.max(tipX ?? x0, runX ?? x0, forkX ?? x0);
      strands.push({
        side: s.side,
        name: s.name,
        colorSlot: s.colorSlot,
        y: y + (s.side === "github" ? -STRAND_OFFSET_PX : STRAND_OFFSET_PX),
        x0,
        x1: Math.max(x0, rawEnd), // a tip dated before its fork must not run backwards
        d: "",
        solidRanges: null,
      });
    }

    const github = strands.find((s) => s.side === "github");
    const machine = strands.find((s) => s.side === "machine");
    const zones =
      github && machine
        ? pinchZones(attachXs.get(laneIndex) ?? [], [Math.max(github.x0, machine.x0), Math.min(github.x1, machine.x1)])
        : [];
    for (const s of strands) s.d = strandPath(s.x0, s.x1, s.y, y, zones);
    if (github && zones.length > 0) github.solidRanges = solidClipRanges(github.x0, github.x1, zones.flatMap((z) => z.centers));

    let staleStub: SceneRow["staleStub"];
    if (track.staleLocal) {
      const x0 = xOfHash(track.staleLocal.tipHash);
      if (x0 !== undefined) {
        staleStub = {
          name: track.staleLocal.name,
          colorSlot: track.strands.find((s) => s.name === track.staleLocal!.name)?.colorSlot ?? 0,
          hash: track.staleLocal.tipHash,
          x0,
          x1: x0 + STUB_LENGTH_PX,
          y: y + STRAND_OFFSET_PX,
        };
      }
    }
    rows.push({ laneIndex, top: cursor - height, height, y, stub: track.stub, names, strands, zones, ...(staleStub ? { staleStub } : {}) });
  }

  // Where on a row a connector meets it: the pinched centre inside a pinch, otherwise the one strand that is there.
  const rowByLane = new Map(rows.map((r) => [r.laneIndex, r]));
  const yAt = (row: SceneRow, x: number): number => {
    if (row.zones.some((z) => x >= z.start && x <= z.end)) return row.y;
    const covering = row.strands.filter((s) => x >= s.x0 - 0.5 && x <= s.x1 + 0.5);
    return covering.length === 1 ? covering[0].y : row.y;
  };

  const connectors: SceneConnector[] = [];
  for (const row of rows) {
    const track = trackByLane.get(row.laneIndex)!;
    const slot = row.strands[0]?.colorSlot ?? 0;
    const landingY = row.strands[0]?.y ?? row.y;

    const forkRow = rowByLane.get(laneOfHash(track.forkHash) ?? -1);
    const forkX = xOfHash(track.forkHash);
    if (forkRow && forkX !== undefined && forkRow.laneIndex !== row.laneIndex && row.strands.length > 0) {
      connectors.push({ kind: "fork", laneIndex: row.laneIndex, colorSlot: slot, d: forkPath(forkX, yAt(forkRow, forkX), landingY, CORNER_RADIUS_PX) });
    }

    const mergeRow = rowByLane.get(laneOfHash(track.mergeHash) ?? -1);
    const mergeX = xOfHash(track.mergeHash);
    if (mergeRow && mergeX !== undefined && mergeRow.laneIndex !== row.laneIndex && row.strands.length > 0) {
      const longest = row.strands.reduce((a, b) => (b.x1 > a.x1 ? b : a));
      connectors.push({ kind: "merge", laneIndex: row.laneIndex, colorSlot: slot, d: mergePath(longest.x1, longest.y, mergeX, yAt(mergeRow, mergeX), CORNER_RADIUS_PX) });
    }

    if (row.staleStub) {
      const parentRow = rowByLane.get(laneOfHash(row.staleStub.hash) ?? -1);
      if (parentRow && parentRow.laneIndex !== row.laneIndex) {
        connectors.push({
          kind: "stale",
          laneIndex: row.laneIndex,
          colorSlot: row.staleStub.colorSlot,
          d: forkPath(row.staleStub.x0, yAt(parentRow, row.staleStub.x0), row.staleStub.y, CORNER_RADIUS_PX),
        });
      }
    }
  }

  // Ticks: none at all below the fade threshold, so a repo with tens of thousands of commits does no per-commit work.
  const tickOpacity = tickOpacityFor(pxPerDay, input.reducedMotion ?? false);
  const ticks: SceneTick[] = [];
  if (tickOpacity > 0) {
    for (const row of rows) {
      const track = trackByLane.get(row.laneIndex)!;
      const slot = row.strands[0]?.colorSlot ?? 0;
      for (const hash of track.ticks) {
        const x = xOfHash(hash);
        if (x === undefined || x < left - TICK_CULL_MARGIN_PX || x > right + TICK_CULL_MARGIN_PX) continue;
        const side = commitByHash.get(hash)?.side;
        ticks.push({
          hash,
          laneIndex: row.laneIndex,
          colorSlot: slot,
          x,
          y: row.y,
          up: model.hasGithub ? side !== "local" : false,
          down: model.hasGithub ? side !== "github" : true,
          attach: attachHashes.has(hash),
        });
      }
    }
  }

  let newestLine: SceneNewestLine | undefined;
  if (model.hasGithub && model.newestLocalHash) {
    const newest = commitByHash.get(model.newestLocalHash);
    const x = xOfHash(model.newestLocalHash);
    if (newest && x !== undefined) {
      const past = graph.commits.filter((c) => c.side === "github" && c.authorDate > newest.authorDate).length;
      const when = formatCommitDate(newest.authorDate);
      newestLine = {
        x,
        label: `your newest commit · ${when}`,
        hover:
          `The newest commit on your machine: ${shortHash(newest.hash)} "${newest.message}" (${when}). ` +
          (past > 0 ? `GitHub has ${past} newer commit${past === 1 ? "" : "s"}.` : "Your machine is level with GitHub."),
      };
    }
  }

  return { rows, connectors, ticks, tickOpacity, ...(newestLine ? { newestLine } : {}), left, right, top, bottom: cursor };
}

/** What a pointer at screen x on a row is over, in plain words (used by the zoomed-out hover). */
export function describeTrackAt(row: SceneRow, x: number, hasGithub: boolean): string {
  const here = row.strands.filter((s) => x >= s.x0 && x <= s.x1);
  const github = here.some((s) => s.side === "github");
  const machine = here.some((s) => s.side === "machine");
  if (!hasGithub) return machine ? "on your machine" : "";
  if (github && machine) return "on GitHub and your machine";
  if (github) return "only on GitHub here";
  if (machine) return "only on your machine here";
  return "this branch has no line here";
}
