import type { ClusteredLayout, LaidOutCommit, LaidOutCapsule } from "./layout-graph";

export const ZOOM_MIN = 0.4;
export const ZOOM_MAX = 3;
export const READABLE_GAP_PX = 24;
export const HYSTERESIS_PX = 4;

export function smoothstep(x: number, edge0: number, edge1: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function zoomT(zoom: number): number {
  return smoothstep(zoom, ZOOM_MIN, ZOOM_MAX);
}

function blend(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
