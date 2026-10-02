import type { CommitGraph, TrackModel } from "../types";

export type NavKey = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown";
export interface NavFocus {
  laneIndex: number;
  /** null when the focused track has no commits of its own (a stub). */
  hash: string | null;
}

/** Where a keypress moves the keyboard focus. Left/Right step along a track, Up/Down switch track. */
export function stepFocus(model: TrackModel, graph: CommitGraph, focus: NavFocus | null, key: NavKey): NavFocus | null {
  if (model.rowOrder.length === 0) return null;
  const byLane = new Map(model.tracks.map((t) => [t.laneIndex, t]));
  const dateOf = new Map(graph.commits.map((c) => [c.hash, Date.parse(c.authorDate)]));

  if (!focus) {
    const trunk = byLane.get(model.rowOrder[0]);
    if (!trunk || trunk.ticks.length === 0) return { laneIndex: model.rowOrder[0], hash: null };
    return { laneIndex: trunk.laneIndex, hash: key === "ArrowLeft" ? trunk.ticks[trunk.ticks.length - 1] : trunk.ticks[0] };
  }

  const track = byLane.get(focus.laneIndex);
  if (!track) return focus;

  if (key === "ArrowLeft" || key === "ArrowRight") {
    if (track.ticks.length === 0) return focus;
    const at = focus.hash ? track.ticks.indexOf(focus.hash) : -1;
    const next = key === "ArrowRight" ? Math.min(at + 1, track.ticks.length - 1) : Math.max(at < 0 ? track.ticks.length - 1 : at - 1, 0);
    return { laneIndex: track.laneIndex, hash: track.ticks[next] };
  }

  const row = model.rowOrder.indexOf(focus.laneIndex);
  const targetRow = key === "ArrowDown" ? Math.min(row + 1, model.rowOrder.length - 1) : Math.max(row - 1, 0);
  if (targetRow === row) return focus;
  const target = byLane.get(model.rowOrder[targetRow]);
  if (!target) return focus;
  if (target.ticks.length === 0) return { laneIndex: target.laneIndex, hash: null };
  const here = focus.hash ? (dateOf.get(focus.hash) ?? 0) : 0;
  const nearest = target.ticks.reduce((best, hash) =>
    Math.abs((dateOf.get(hash) ?? 0) - here) < Math.abs((dateOf.get(best) ?? 0) - here) ? hash : best
  );
  return { laneIndex: target.laneIndex, hash: nearest };
}
