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

/** Pins the ledger's left columns to the left edge of the view and keeps them at normal size while the svg around them is magnified. */
export function railTransform(scrollLeft: number, magnify: number): string {
  return `translate(${scrollLeft / magnify} 0) scale(${1 / magnify})`;
}

/** Pins the ledger's right columns to the right edge of the view at normal size: the drawing's right edge lands on the view's. */
export function rightColumnsTransform(scrollLeft: number, magnify: number, viewWidth: number, drawingWidth: number): string {
  return `translate(${(scrollLeft + viewWidth - drawingWidth) / magnify} 0) scale(${1 / magnify})`;
}
