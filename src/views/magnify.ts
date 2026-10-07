import type { Scene } from "../graph/track-scene";

// Magnify: Cmd + scroll scales the whole drawing like an image, without changing the time range.
export const MAGNIFY_MIN = 1;
export const MAGNIFY_MAX = 4;
const MAGNIFY_SENSITIVITY = 0.01;
const SNAP_TO_ONE = 1.005;

/** How much one wheel event scales by: scroll up (negative deltaY) magnifies. A single notch never jumps past 2x. */
export function magnifyFactor(deltaY: number): number {
  return Math.min(2, Math.max(0.5, Math.exp(-deltaY * MAGNIFY_SENSITIVITY)));
}

/** The magnification after a wheel event, kept within 1x-4x, and exactly 1x when it lands almost there. */
export function nextMagnify(current: number, deltaY: number): number {
  const next = Math.min(MAGNIFY_MAX, Math.max(MAGNIFY_MIN, current * magnifyFactor(deltaY)));
  return next < SNAP_TO_ONE ? MAGNIFY_MIN : next;
}

/** The scroll offset that keeps the content under the pointer where it is while the scale changes. */
export function scrollForAnchor(scroll: number, pointer: number, oldScale: number, newScale: number): number {
  return Math.max(0, ((scroll + pointer) / oldScale) * newScale - pointer);
}

/** Drawn pixels per user unit of an svg (1 when it has no layout yet, as in tests). */
export function svgUserScale(svg: SVGSVGElement): number {
  const drawn = svg.getBoundingClientRect().width;
  const userWidth = Number(svg.getAttribute("viewBox")?.split(/\s+/)[2]);
  return drawn > 0 && userWidth > 0 ? drawn / userWidth : 1;
}

/** Pins the rail to the left edge of the view and keeps it at normal size while the svg around it is magnified. */
export function railTransform(scrollLeft: number, magnify: number): string {
  return `translate(${scrollLeft / magnify} 0) scale(${1 / magnify})`;
}

/** The scene with every row stretched down the page by `magnify`, so a rail drawn from it lines up with magnified rows. */
export function scaleSceneRows(scene: Scene, magnify: number): Scene {
  return {
    ...scene,
    rows: scene.rows.map((row) => ({ ...row, top: row.top * magnify, height: row.height * magnify, y: row.y * magnify })),
    top: scene.top * magnify,
    bottom: scene.bottom * magnify,
  };
}
export function rightColumnsTransform(scrollLeft: number, magnify: number, viewWidth: number, drawingWidth: number): string {
  return `translate(${(scrollLeft + viewWidth - drawingWidth) / magnify} 0) scale(${1 / magnify})`;
}
