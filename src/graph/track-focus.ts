import type { CommitGraph, TrackModel } from "../types";

export const FOCUS_ROW_PX = 150;
export const DIM_ROW_PX = 30;
export const FOCUS_NOTE_PX = 20;
const PAD_FRACTION = 0.04;
const MIN_SPAN_MS = 86_400_000;

/** The rows a focus draws, in row order: the focused track plus the tracks its fork and merge commits sit on. */
export function focusLanes(graph: CommitGraph, model: TrackModel, laneIndex: number): number[] {
  const track = model.tracks.find((t) => t.laneIndex === laneIndex);
  if (!track) return [];
  const laneOfCommit = new Map(graph.commits.map((c) => [c.hash, c.lane]));
  const keep = new Set<number>([laneIndex]);
  for (const hash of [track.forkHash, track.mergeHash]) {
    const lane = hash ? laneOfCommit.get(hash) : undefined;
    if (lane !== undefined) keep.add(lane);
  }
  return model.rowOrder.filter((lane) => keep.has(lane));
}

/** The time window that makes one track fill the graph, or null when none of its commits is in the log. */
export function focusRange(graph: CommitGraph, model: TrackModel, laneIndex: number): { startMs: number; endMs: number } | null {
  const track = model.tracks.find((t) => t.laneIndex === laneIndex);
  if (!track || track.stub) return null; // a stub has no commits of its own to blow up
  const dateOf = new Map(graph.commits.map((c) => [c.hash, Date.parse(c.authorDate)]));
  const hashes = [track.forkHash, track.mergeHash, ...track.ticks, ...track.strands.flatMap((s) => [s.tipHash, s.fromHash])];
  const times = hashes.flatMap((hash) => {
    const t = hash ? dateOf.get(hash) : undefined;
    return t !== undefined && Number.isFinite(t) ? [t] : [];
  });
  if (times.length === 0) return null;
  let lo = Math.min(...times);
  let hi = Math.max(...times);
  if (hi - lo < MIN_SPAN_MS) {
    const mid = (lo + hi) / 2;
    lo = mid - MIN_SPAN_MS / 2;
    hi = mid + MIN_SPAN_MS / 2;
  }
  const pad = (hi - lo) * PAD_FRACTION;
  return { startMs: lo - pad, endMs: hi + pad };
}

/** The part of a range the date filter still shows, or null when it shows none of it. */
export function fitRangeToFilter(
  range: { startMs: number; endMs: number },
  filterStartMs: number,
  filterEndMs: number
): { startMs: number; endMs: number } | null {
  const startMs = Math.max(range.startMs, filterStartMs);
  const endMs = Math.min(range.endMs, filterEndMs);
  return endMs > startMs ? { startMs, endMs } : null;
}

/** Height of all the rows a focus draws, plus room for the "+ N more branches" note. */
export function focusRowsHeight(graph: CommitGraph, model: TrackModel, laneIndex: number): number {
  const lanes = focusLanes(graph, model, laneIndex);
  const hidden = model.rowOrder.length - lanes.length;
  return lanes.reduce((sum, lane) => sum + (lane === laneIndex ? FOCUS_ROW_PX : DIM_ROW_PX), 0) + (hidden > 0 ? FOCUS_NOTE_PX : 0);
}
