import type { CommitGraph, FastForward, TrackModel } from "../types";
import { trackNames, type TrackName } from "./build-tracks";
import { formatCommitDate, shortHash, truncate } from "../format";
import { focusLanes, FOCUS_ROW_PX, DIM_ROW_PX } from "./track-focus";
import {
  ATTACH_TICK_HALF_PX,
  CORNER_RADIUS_PX,
  TICK_HALF_PX,
  STRAND_GAP_PX,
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
const FOCUS_LABEL_GAP_PX = 150; // two labels on the same side of the focused row never sit closer than this
const FAR_BUCKET_PX = 6; // how wide a stretch of commits is when zoomed far out
const MIN_BUCKET_PX = 0.05; // narrower than this is one commit per mark
const DAY_MS = 86_400_000;
const PILL_TOP_PX = 36; // room above the trunk row for the fast-forward pills
const PILL_LIFT_PX = 52; // pill centre above the trunk strand; clears the tallest bar
const PILL_HEIGHT_PX = 16;
const PILL_CHAR_PX = 6.6;
const PILL_PAD_PX = 16;
const PILL_NAME_MAX_CHARS = 20;
export const FF_LINE_PX = 13; // one fast-forward name listed under the trunk in the rail
export const FF_LIST_MAX = 8;
const ESTIMATE_DROP_PX = 7; // the estimate underline sits this far under the trunk strand
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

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
  /** Draw one track big: only it and the rows its fork and merge sit on are built. */
  focusLane?: number;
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
  /** A thin context row while another track is focused. */
  dim: boolean;
  names: TrackName[];
  strands: SceneStrand[];
  zones: PinchZone[];
  /** Your copy of the GitHub name, stopped short: a 14px dashed stub at the commit it points to. */
  /** The trunk row only: names fast-forwarded into the trunk, listed under it in the rail. */
  fastForwards?: { entries: Array<{ name: string; colorSlot: number; note?: string }>; more: number };
  staleStub?: { name: string; colorSlot: number; hash: string; attachX: number; x0: number; x1: number; y: number };
}

export type ConnectorSides = "github" | "machine" | "both";

export interface SceneConnector {
  kind: "fork" | "merge" | "stale";
  laneIndex: number;
  colorSlot: number;
  d: string;
  /** Which strands this connector speaks for: solid = GitHub, dashed = your machine, both = two parallel halves. */
  sides: ConnectorSides;
  /** `both` only: where the dashed copy of `d` sits relative to it. */
  machineShift?: { dx: number; dy: number };
}

function sidesOf(strands: SceneStrand[]): ConnectorSides {
  const github = strands.some((s) => s.side === "github");
  const machine = strands.some((s) => s.side === "machine");
  return github && machine ? "both" : machine ? "machine" : "github";
}

/** One half of a mark: `h` long, starting `gap` px clear of its strand (faint bars float off the strands far away). */
export interface TickHalf {
  h: number;
  w: number;
  op: number;
  gap: number;
}

/**
 * A mark on a track: one commit zoomed in (exactly a tick), a stretch of commits zoomed out (a bar).
 * Up halves speak for GitHub, down halves for your machine. "Strong" halves are commits that differ
 * between the two sides; "faint" halves are commits on both.
 */
export interface SceneTick {
  /** The newest commit the mark stands for. */
  hash: string;
  /** Every commit it stands for; one means it is a plain tick. */
  hashes: string[];
  laneIndex: number;
  colorSlot: number;
  x: number;
  y: number;
  up: boolean;
  down: boolean;
  /** A branch attaches here: drawn thicker and taller. Only on single-commit marks. */
  attach: boolean;
  /** Commits on both sides, only on GitHub, only on your machine (all "shared" when there is no GitHub). */
  shared: number;
  github: number;
  local: number;
  upFaint?: TickHalf;
  downFaint?: TickHalf;
  upStrong?: TickHalf;
  downStrong?: TickHalf;
  /** Focus only: short hash and the start of the message. */
  label?: string;
  labelUp?: boolean;
}

/** A fast-forwarded name (or several, when they would overlap) drawn above the trunk, with a stem to its commit. */
export interface ScenePill {
  x: number;
  /** Centre of the pill. */
  y: number;
  width: number;
  height: number;
  /** y where the stem leaves the pill and where it ends on the trunk strand. */
  stemFrom: number;
  stemTo: number;
  text: string;
  colorSlot: number;
  hover: string;
  names: string[];
}

/** The trunk commits that probably came in with a fast-forwarded name: an underline and a dot on each commit. */
export interface SceneEstimate {
  colorSlot: number;
  x0: number;
  x1: number;
  y: number;
  dots: number[];
  hover: string;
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
  /** Fast-forward pills above the trunk; none while a branch is focused. */
  pills: ScenePill[];
  /** What the pills probably brought in, drawn on the trunk. */
  estimates: SceneEstimate[];
  /** How far the bars have resolved into single-commit ticks: 0 far away, 1 from 60 px/day (and always when focused). */
  tickOpacity: number;
  newestLine?: SceneNewestLine;
  /** Rows left out because a focus is showing only one track and its anchors. */
  hiddenRows: number;
  focusLane?: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function rowHeightFor(nameCount: number): number {
  return nameCount >= 2 ? ROW_TWO_NAMES_PX : ROW_PX;
}

/** Extra height the trunk row needs for fast-forward pills (above) and the rail's list of their names (below). */
function trunkExtras(fastForwards: FastForward[]): { top: number; bottom: number } {
  if (fastForwards.length === 0) return { top: 0, bottom: 0 };
  const lines = Math.min(fastForwards.length, FF_LIST_MAX) + (fastForwards.length > FF_LIST_MAX ? 1 : 0);
  return { top: PILL_TOP_PX, bottom: lines * FF_LINE_PX };
}

/** Height of every row at natural size, so the renderer can work out how much to squeeze. */
export function naturalRowsHeight(model: TrackModel): number {
  const trackByLane = new Map(model.tracks.map((t) => [t.laneIndex, t]));
  return model.rowOrder.reduce((sum, laneIndex) => {
    const track = trackByLane.get(laneIndex);
    if (!track) return sum;
    const extras = laneIndex === model.rowOrder[0] ? trunkExtras(model.fastForwards ?? []) : { top: 0, bottom: 0 };
    return sum + rowHeightFor(trackNames(track, model.hasGithub).length) + extras.top + extras.bottom;
  }, 0);
}

export function buildScene(input: SceneInput): Scene {
  const { graph, model, xOfMs, pxPerDay, top, left, right, rowScale = 1 } = input;
  const commitByHash = new Map(graph.commits.map((c) => [c.hash, c]));
  const trackByLane = new Map(model.tracks.map((t) => [t.laneIndex, t]));
  const focusLane = input.focusLane !== undefined && trackByLane.has(input.focusLane) ? input.focusLane : undefined;
  const order = focusLane === undefined ? model.rowOrder : focusLanes(graph, model, focusLane);
  const fastForwards = focusLane === undefined ? (model.fastForwards ?? []) : [];
  const extras = trunkExtras(fastForwards);
  const trunkLane = model.rowOrder[0];
  const extraOf = (laneIndex: number): { top: number; bottom: number } => (laneIndex === trunkLane ? extras : { top: 0, bottom: 0 });
  const heightOf = (laneIndex: number, nameCount: number): number =>
    focusLane === undefined
      ? (rowHeightFor(nameCount) + extraOf(laneIndex).top + extraOf(laneIndex).bottom) * rowScale
      : laneIndex === focusLane
        ? FOCUS_ROW_PX
        : DIM_ROW_PX;
  // The strand's y inside a row: the middle of the natural-height part, below the pill room.
  const centreIn = (laneIndex: number, nameCount: number, rowTop: number): number =>
    focusLane === undefined
      ? rowTop + (extraOf(laneIndex).top + rowHeightFor(nameCount) / 2) * rowScale
      : rowTop + heightOf(laneIndex, nameCount) / 2;
  const xOfHash =(hash: string | null | undefined): number | undefined => {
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

  // Row centres up front: a fork connector's corner depends on how far the parent row is.
  const rowCentre = new Map<number, number>();
  let probe = top;
  for (const laneIndex of order) {
    const track = trackByLane.get(laneIndex);
    if (!track) continue;
    const count = trackNames(track, model.hasGithub).length;
    rowCentre.set(laneIndex, centreIn(laneIndex, count, probe));
    probe += heightOf(laneIndex, count);
  }
  // The corner a connector makes where it lands on a row at `landingY`, coming down from the commit at `hash`.
  const cornerInto = (hash: string | null | undefined, ownLane: number, landingY: number): number => {
    const parentLane = laneOfHash(hash);
    const parentY = parentLane === undefined || parentLane === ownLane ? undefined : rowCentre.get(parentLane);
    return parentY === undefined ? 0 : Math.min(CORNER_RADIUS_PX, Math.abs(landingY - parentY));
  };

  const rows: SceneRow[] = [];
  let cursor = top;
  for (const laneIndex of order) {
    const track = trackByLane.get(laneIndex);
    if (!track) continue;
    const allNames = trackNames(track, model.hasGithub);
    const dim = focusLane !== undefined && laneIndex !== focusLane;
    const names = dim ? allNames.slice(0, 1) : allNames;
    const height = heightOf(laneIndex, allNames.length);
    const y = centreIn(laneIndex, allNames.length, cursor);
    cursor += height;

    const strands: SceneStrand[] = [];
    // The fork connector lands on the first strand (GitHub's when there is one).
    const landingY = y + (track.strands[0]?.side === "machine" ? STRAND_OFFSET_PX : -STRAND_OFFSET_PX);
    const corner = cornerInto(track.forkHash, laneIndex, landingY);
    let startsAtCorner = false;
    for (const s of track.strands) {
      const tipX = xOfHash(s.tipHash);
      if (!track.stub && tipX === undefined) continue; // a tip that is not in the log: draw nothing for it
      const forkX = !track.stub && s.fromHash ? xOfHash(s.fromHash) : undefined;
      const firstTickX = xOfHash(track.ticks[0]);
      // A branch's line begins where the fork connector's corner lands, so the two don't overlap. A
      // rebased branch keeps its old author dates, so its commits can be dated before the commit it
      // now sits on: then the line runs from its first commit and still reaches the fork.
      const rebased = forkX !== undefined && firstTickX !== undefined && firstTickX < forkX;
      let x0: number | undefined;
      if (track.stub) x0 = tipX === undefined ? undefined : tipX + corner;
      else if (!s.fromHash) x0 = firstTickX;
      else if (forkX === undefined || rebased) x0 = forkX === undefined ? firstTickX : Math.min(forkX, firstTickX ?? forkX);
      else {
        x0 = forkX + corner;
        startsAtCorner = corner > 0;
      }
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
    // Where both strands begin at the connector's corner the connector is two halves, the dashed one
    // shifted left (fork going down) or right (fork going up). The dashed strand begins where that
    // half ends, at its own height, so the two join.
    if (startsAtCorner && github && machine && github.x0 === machine.x0) {
      const parentY = rowCentre.get(laneOfHash(track.forkHash) ?? -1);
      if (parentY !== undefined) {
        machine.x0 += github.y > parentY ? -STRAND_GAP_PX : STRAND_GAP_PX;
        machine.x1 = Math.max(machine.x1, machine.x0);
      }
    }
    const zones =
      github && machine
        ? pinchZones(attachXs.get(laneIndex) ?? [], [Math.max(github.x0, machine.x0), Math.min(github.x1, machine.x1)])
        : [];
    for (const s of strands) s.d = strandPath(s.x0, s.x1, s.y, y, zones);
    if (github && zones.length > 0) github.solidRanges = solidClipRanges(github.x0, github.x1, zones.flatMap((z) => z.centers));

    let staleStub: SceneRow["staleStub"];
    if (track.staleLocal) {
      const staleY = y + STRAND_OFFSET_PX;
      const tipX = xOfHash(track.staleLocal.tipHash);
      const x0 = tipX === undefined ? undefined : tipX + cornerInto(track.staleLocal.tipHash, laneIndex, staleY);
      if (x0 !== undefined && tipX !== undefined) {
        staleStub = {
          name: track.staleLocal.name,
          colorSlot: track.strands.find((s) => s.name === track.staleLocal!.name)?.colorSlot ?? 0,
          hash: track.staleLocal.tipHash,
          attachX: tipX, // where the connector drops from; the stub itself starts after the corner
          x0,
          x1: x0 + STUB_LENGTH_PX,
          y: y + STRAND_OFFSET_PX,
        };
      }
    }
    const listed =
      laneIndex === trunkLane && fastForwards.length > 0
        ? {
            entries: fastForwards.slice(0, FF_LIST_MAX).map((f) => ({
              name: f.name,
              colorSlot: f.colorSlot,
              ...(model.hasGithub && f.side !== "both" ? { note: f.side === "github" ? "name only on GitHub" : "name only on your machine" } : {}),
            })),
            more: Math.max(0, fastForwards.length - FF_LIST_MAX),
          }
        : undefined;
    rows.push({
      laneIndex,
      top: cursor - height,
      height,
      y,
      stub: track.stub,
      dim,
      names,
      strands,
      zones,
      ...(listed ? { fastForwards: listed } : {}),
      ...(staleStub ? { staleStub } : {}),
    });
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

    const forkRow = rowByLane.get(laneOfHash(track.forkHash) ?? -1);
    const forkX = xOfHash(track.forkHash);
    if (forkRow && forkX !== undefined && forkRow.laneIndex !== row.laneIndex && row.strands.length > 0) {
      const sides = sidesOf(row.strands);
      const landingY = (row.strands.find((s) => s.side === "github") ?? row.strands[0]).y;
      const parentY = yAt(forkRow, forkX);
      connectors.push({
        kind: "fork",
        laneIndex: row.laneIndex,
        colorSlot: slot,
        d: forkPath(forkX, parentY, landingY, CORNER_RADIUS_PX),
        sides,
        ...(sides === "both" ? { machineShift: { dx: landingY > parentY ? -STRAND_GAP_PX : STRAND_GAP_PX, dy: STRAND_GAP_PX } } : {}),
      });
    }

    const mergeRow = rowByLane.get(laneOfHash(track.mergeHash) ?? -1);
    const mergeX = xOfHash(track.mergeHash);
    if (mergeRow && mergeX !== undefined && mergeRow.laneIndex !== row.laneIndex && row.strands.length > 0) {
      // The connector speaks for the strands that actually run to its end.
      const longest = row.strands.reduce((a, b) => (b.x1 > a.x1 ? b : a));
      const reaching = row.strands.filter((s) => s.x1 >= longest.x1 - 0.5);
      const sides = sidesOf(reaching);
      const start = reaching.find((s) => s.side === "github") ?? reaching[0];
      const targetY = yAt(mergeRow, mergeX);
      // The dashed copy sits below the solid one, so it is the outer corner when the path turns up
      // and the inner one when it turns down; running left instead of right flips which side that is.
      const dirX = mergeX >= start.x1 ? 1 : -1;
      const dirY = targetY >= start.y ? 1 : -1;
      connectors.push({
        kind: "merge",
        laneIndex: row.laneIndex,
        colorSlot: slot,
        d: mergePath(start.x1, start.y, mergeX, targetY, CORNER_RADIUS_PX),
        sides,
        ...(sides === "both" ? { machineShift: { dx: -STRAND_GAP_PX * dirX * dirY, dy: STRAND_GAP_PX } } : {}),
      });
    }

    if (row.staleStub) {
      const parentRow = rowByLane.get(laneOfHash(row.staleStub.hash) ?? -1);
      if (parentRow && parentRow.laneIndex !== row.laneIndex) {
        connectors.push({
          kind: "stale",
          laneIndex: row.laneIndex,
          colorSlot: row.staleStub.colorSlot,
          d: forkPath(row.staleStub.attachX, yAt(parentRow, row.staleStub.attachX), row.staleStub.y, CORNER_RADIUS_PX),
          sides: "machine",
        });
      }
    }
  }

  // Marks. Commits are grouped by stretch of time; the stretch is FAR_BUCKET_PX wide far away and shrinks
  // to nothing as the bars resolve into ticks (30 to 60 px/day), where every commit is its own mark. The
  // stretches are fixed in time, so panning never regroups commits. Work is bounded by the commits in view.
  const tickOpacity = focusLane !== undefined ? 1 : tickOpacityFor(pxPerDay, input.reducedMotion ?? false);
  const bucketPx = FAR_BUCKET_PX * (1 - tickOpacity);
  const bucketMs = bucketPx >= MIN_BUCKET_PX ? (bucketPx / pxPerDay) * DAY_MS : 0;
  const ticks: SceneTick[] = [];
  for (const row of rows) {
    if (focusLane !== undefined && row.laneIndex !== focusLane) continue;
    const track = trackByLane.get(row.laneIndex)!;
    const slot = row.strands[0]?.colorSlot ?? 0;
    interface Group { index: number; sx: number; newest: string; newestT: number; hashes: string[]; shared: number; github: number; local: number }
    const groups = new Map<number | string, Group>();
    track.ticks.forEach((hash, i) => {
      const commit = commitByHash.get(hash);
      const x = xOfHash(hash);
      if (!commit || x === undefined || x < left - TICK_CULL_MARGIN_PX || x > right + TICK_CULL_MARGIN_PX) return;
      const t = Date.parse(commit.authorDate);
      const key = bucketMs > 0 ? Math.floor(t / bucketMs) : hash;
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { index: i, sx: 0, newest: hash, newestT: -Infinity, hashes: [], shared: 0, github: 0, local: 0 }));
      g.sx += x;
      g.hashes.push(hash);
      if (t > g.newestT) {
        g.newestT = t;
        g.newest = hash;
      }
      const side = model.hasGithub ? commit.side : "shared";
      if (side === "github") g.github++;
      else if (side === "local") g.local++;
      else g.shared++;
    });

    const lastLabelX = { up: -Infinity, down: -Infinity };
    for (const g of groups.values()) {
      const x = g.sx / g.hashes.length;
      const single = g.hashes.length === 1;
      const attach = single && attachHashes.has(g.hashes[0]);
      const baseH = attach ? ATTACH_TICK_HALF_PX : TICK_HALF_PX;
      const baseW = attach ? 3 : 1.5;
      // Faint bars (commits on both sides) stand clear of the double line far away so they read as bars
      // and not as noise on it; the gap closes as they become ticks.
      const faint: TickHalf = {
        h: lerp(Math.min(g.shared, 12) * 1.5 + 4, baseH, tickOpacity),
        w: lerp(2, baseW, tickOpacity),
        op: lerp(0.4, 1, tickOpacity),
        gap: lerp(3, 0, tickOpacity),
      };
      const strong = (count: number): TickHalf => ({
        h: Math.min(38, Math.max(baseH, baseH + (count - 1) * 2.5)),
        w: lerp(3.4, baseW, tickOpacity),
        op: 1,
        gap: 0,
      });
      const tick: SceneTick = {
        hash: g.newest,
        hashes: g.hashes,
        laneIndex: row.laneIndex,
        colorSlot: slot,
        x,
        y: row.y,
        up: false,
        down: false,
        attach,
        shared: g.shared,
        github: g.github,
        local: g.local,
      };
      if (model.hasGithub && g.shared > 0) tick.upFaint = faint;
      if (g.shared > 0) tick.downFaint = faint;
      if (g.github > 0) tick.upStrong = strong(g.github);
      if (g.local > 0) tick.downStrong = strong(g.local);
      tick.up = tick.upFaint !== undefined || tick.upStrong !== undefined;
      tick.down = tick.downFaint !== undefined || tick.downStrong !== undefined;
      if (focusLane !== undefined) {
        // Room to read: a short hash and the start of the message, alternating above and below the row.
        const labelUp = g.index % 2 === 0;
        const edge = labelUp ? "up" : "down";
        if (x - lastLabelX[edge] >= FOCUS_LABEL_GAP_PX) {
          lastLabelX[edge] = x;
          tick.label = `${shortHash(g.newest)} ${truncate(commitByHash.get(g.newest)?.message ?? "", 16)}`.trim();
          tick.labelUp = labelUp;
        }
      }
      ticks.push(tick);
    }
  }

  const pills: ScenePill[] = [];
  const estimates: SceneEstimate[] = [];
  const trunkRow = rows.find((r) => r.laneIndex === trunkLane);
  if (trunkRow && fastForwards.length > 0) {
    const trunkLabel = graph.lanes.find((l) => l.index === trunkLane)?.branchName ?? "the trunk";
    const widthOf = (text: string): number => text.length * PILL_CHAR_PX + PILL_PAD_PX;
    const textOf = (names: string[]): string => `» ${truncate(names[0], PILL_NAME_MAX_CHARS)}${names.length > 1 ? ` +${names.length - 1}` : ""}`;
    interface Pin { x: number; hash: string; names: string[]; colorSlot: number }
    const byHash = new Map<string, Pin>();
    for (const f of fastForwards) {
      const x = xOfHash(f.hash);
      if (x === undefined) continue;
      const pin = byHash.get(f.hash);
      if (pin) pin.names.push(f.name);
      else byHash.set(f.hash, { x, hash: f.hash, names: [f.name], colorSlot: f.colorSlot });
    }
    const pins = [...byHash.values()].sort((a, b) => a.x - b.x);
    // Pins whose pills would touch share one pill.
    const clusters: Pin[][] = [];
    for (const pin of pins) {
      const last = clusters[clusters.length - 1];
      const first = last?.[0];
      if (last && first && pin.x - first.x < (widthOf(textOf(last.flatMap((p) => p.names))) + widthOf(textOf(pin.names))) / 2 + 4) last.push(pin);
      else clusters.push([pin]);
    }
    for (const cluster of clusters) {
      const names = cluster.flatMap((p) => p.names);
      const x = cluster[0].x;
      const text = textOf(names);
      const width = widthOf(text);
      if (x + width / 2 < left - TICK_CULL_MARGIN_PX || x - width / 2 > right + TICK_CULL_MARGIN_PX) continue;
      const centre = trunkRow.y - PILL_LIFT_PX * rowScale;
      pills.push({
        x,
        y: centre,
        width,
        height: PILL_HEIGHT_PX,
        stemFrom: centre + PILL_HEIGHT_PX / 2,
        stemTo: trunkRow.y - STRAND_OFFSET_PX,
        text,
        colorSlot: cluster[0].colorSlot,
        names,
        hover:
          cluster
            .map((p) => {
              const c = commitByHash.get(p.hash);
              return `${p.names.join(", ")} fast-forwarded into ${trunkLabel} at ${shortHash(p.hash)}${c ? ` (${formatCommitDate(c.authorDate)})` : ""}.`;
            })
            .join(" ") + " It has no commits of its own: they are in the line.",
      });
    }
    for (const pin of byHash.values()) {
      const first = fastForwards.find((f) => f.hash === pin.hash)!;
      const xs = first.estimate.flatMap((hash) => {
        const x = xOfHash(hash);
        return x === undefined ? [] : [x];
      });
      if (xs.length === 0) continue;
      const x0 = Math.min(...xs);
      const x1 = Math.max(...xs);
      if (x1 < left - TICK_CULL_MARGIN_PX || x0 > right + TICK_CULL_MARGIN_PX) continue;
      estimates.push({
        colorSlot: first.colorSlot,
        x0,
        x1,
        y: trunkRow.y + STRAND_OFFSET_PX + ESTIMATE_DROP_PX,
        dots: xs.filter((x) => x >= left - TICK_CULL_MARGIN_PX && x <= right + TICK_CULL_MARGIN_PX),
        hover:
          `Estimated: ${first.estimate.length} commit${first.estimate.length === 1 ? "" : "s"} probably came in with ${pin.names.join(", ")}. ` +
          "Git does not record where a fast-forwarded branch started, so this is the commits since the previous fast-forward name (at most 21 days).",
      });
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

  return {
    rows,
    connectors,
    ticks,
    pills,
    estimates,
    tickOpacity,
    hiddenRows: model.rowOrder.length - order.length,
    ...(focusLane !== undefined ? { focusLane } : {}),
    ...(newestLine ? { newestLine } : {}),
    left,
    right,
    top,
    bottom: cursor,
  };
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
