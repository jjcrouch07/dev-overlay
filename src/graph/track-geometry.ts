// Pure geometry for the sync-tracks graph: nothing here touches the DOM.

export const STRAND_OFFSET_PX = 2; // the GitHub strand sits this far above the row centre, the machine strand this far below
export const STRAND_GAP_PX = 2 * STRAND_OFFSET_PX; // distance between a track's two strands
export const PINCH_HALF_PX = 9;
export const PINCH_HOLE_PX = 3;
export const STUB_LENGTH_PX = 14;
export const CORNER_RADIUS_PX = 12;
// How far a tick reaches beyond its own strand (up from the GitHub strand, down from the machine one).
export const TICK_HALF_PX = 14;
export const ATTACH_TICK_HALF_PX = 18;
export const TICK_FADE_START_PX_PER_DAY = 30;
export const TICK_FADE_FULL_PX_PER_DAY = 60;

const f = (n: number): string => String(Math.round(n * 100) / 100);

export interface PinchZone {
  /** Where the strands start to close. */
  start: number;
  /** Where they have opened again. */
  end: number;
  /** The first and last attach point inside the zone; between them the strands are one line. */
  first: number;
  last: number;
  centers: number[];
}

/**
 * Where two strands pinch into one: around each attach point, inside the stretch where both strands
 * exist. Attach points less than twice the pinch width apart share one zone. An attach point within
 * 1px of either end of the stretch is ignored (the connector just lands on the strand's end).
 */
export function pinchZones(attachXs: number[], span: [number, number]): PinchZone[] {
  const [lo, hi] = span;
  if (hi - lo < 2) return [];
  const xs = attachXs.filter((x) => x >= lo + 1 && x <= hi - 1).sort((a, b) => a - b);
  const groups: number[][] = [];
  for (const x of xs) {
    const group = groups[groups.length - 1];
    if (group && x - group[group.length - 1] < PINCH_HALF_PX * 2) group.push(x);
    else groups.push([x]);
  }
  return groups.map((centers) => {
    const first = centers[0];
    const last = centers[centers.length - 1];
    return {
      start: Math.max(first - PINCH_HALF_PX, lo),
      end: Math.min(last + PINCH_HALF_PX, hi),
      first,
      last,
      centers,
    };
  });
}

/**
 * One strand as an SVG path: level at `y`, closing to `rowY` through each pinch zone. With `fromY`,
 * the strand begins at that height (where a connector lands) and opens away from it to `y` over the
 * pinch width, so two strands that share a landing point come out of one point.
 */
export function strandPath(x0: number, x1: number, y: number, rowY: number, zones: PinchZone[], fromY?: number): string {
  const w = fromY !== undefined && fromY !== y ? Math.min(PINCH_HALF_PX, x1 - x0) : 0;
  const parts =
    w >= 1
      ? [`M ${f(x0)} ${f(fromY!)}`, `C ${f(x0 + w / 2)} ${f(fromY!)} ${f(x0 + w / 2)} ${f(y)} ${f(x0 + w)} ${f(y)}`]
      : [`M ${f(x0)} ${f(y)}`];
  for (const z of zones) {
    const t0 = z.first - z.start;
    const t1 = z.end - z.last;
    parts.push(`L ${f(z.start)} ${f(y)}`);
    parts.push(`C ${f(z.start + t0 / 2)} ${f(y)} ${f(z.start + t0 / 2)} ${f(rowY)} ${f(z.first)} ${f(rowY)}`);
    if (z.last > z.first) parts.push(`L ${f(z.last)} ${f(rowY)}`);
    parts.push(`C ${f(z.last + t1 / 2)} ${f(rowY)} ${f(z.last + t1 / 2)} ${f(y)} ${f(z.end)} ${f(y)}`);
  }
  parts.push(`L ${f(x1)} ${f(y)}`);
  return parts.join(" ");
}

/**
 * The x ranges where the solid GitHub strand is kept: the whole strand minus `hole` px either side
 * of each attach centre, so the dashed machine strand shows through in a pinch.
 */
export function solidClipRanges(x0: number, x1: number, centers: number[], hole = PINCH_HOLE_PX): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let cursor = x0;
  for (const [h0, h1] of [...centers].sort((a, b) => a - b).map((c): [number, number] => [c - hole, c + hole])) {
    if (h1 <= cursor) continue;
    if (h0 > cursor) out.push([cursor, Math.min(h0, x1)]);
    cursor = Math.max(cursor, h1);
    if (cursor >= x1) break;
  }
  if (cursor < x1) out.push([cursor, x1]);
  return out.filter(([a, b]) => b > a);
}

/** Fork: vertical at the parent commit's x, then a rounded corner into the child row. */
export function forkPath(px: number, py: number, cy: number, radius = CORNER_RADIUS_PX): string {
  const dy = Math.abs(cy - py);
  if (dy < 0.5) return `M ${f(px)} ${f(py)}`;
  const dir = cy > py ? 1 : -1;
  const r = Math.min(radius, dy);
  return `M ${f(px)} ${f(py)} V ${f(cy - dir * r)} Q ${f(px)} ${f(cy)} ${f(px + r)} ${f(cy)}`;
}

/** Merge: along the child row, a rounded corner at the target commit's x, then vertical to the target. */
export function mergePath(ex: number, ey: number, tx: number, ty: number, radius = CORNER_RADIUS_PX): string {
  const dirX = tx >= ex ? 1 : -1;
  const dirY = ty >= ey ? 1 : -1;
  const r = Math.min(radius, Math.abs(tx - ex), Math.abs(ty - ey));
  if (r < 0.5) return `M ${f(ex)} ${f(ey)} H ${f(tx)} V ${f(ty)}`;
  return `M ${f(ex)} ${f(ey)} H ${f(tx - dirX * r)} Q ${f(tx)} ${f(ey)} ${f(tx)} ${f(ey + dirY * r)} V ${f(ty)}`;
}

/** 0 below the start threshold, 1 from the full threshold, linear between. Instant when motion is reduced. */
export function tickOpacityFor(pxPerDay: number, reducedMotion: boolean): number {
  if (reducedMotion) return pxPerDay >= TICK_FADE_START_PX_PER_DAY ? 1 : 0;
  const t = (pxPerDay - TICK_FADE_START_PX_PER_DAY) / (TICK_FADE_FULL_PX_PER_DAY - TICK_FADE_START_PX_PER_DAY);
  return Math.min(1, Math.max(0, t));
}
