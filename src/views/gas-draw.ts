import type { GasMark, GasMarkers } from "../graph/gas-markers";

const SVG_NS = "http://www.w3.org/2000/svg";
const MARGIN_PX = 30;
const PILL_CHAR_PX = 6.1;
const PILL_ROW_PX = 20;
const PILL_ROWS = 3;
const NEAR_PX = 90;
const RING_R = 9;

export interface GasBounds {
  top: number;
  bottom: number;
  left: number;
  right: number;
  headerY: number;
  mainY: number;
}

function el<K extends keyof SVGElementTagNameMap>(parent: Element, tag: K, attrs: Record<string, string | number> = {}, className?: string): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) e.setAttribute(name, String(value));
  if (className) e.setAttribute("class", className);
  parent.appendChild(e);
  return e;
}

/**
 * A thin bracket under main's row from the newest live marker to main's newest commit, with the count of
 * commits not live. No fill and no stripes, and it stays on main's own row so it never crosses a branch.
 */
export function drawGasZone(svg: SVGSVGElement, markers: GasMarkers, b: GasBounds): void {
  const zone = markers.zone;
  if (!zone || zone.x > b.right) return;
  const x0 = Math.max(zone.x, b.left);
  const x1 = Math.max(Math.min(zone.x1, b.right), x0 + 2);
  const g = el(svg, "g", { "pointer-events": "none" }, "cd-gas-zone");
  const y = b.mainY + 14;
  el(g, "path", { d: `M${x0} ${y} v5 H${x1} v-5`, fill: "none" }, "cd-gas-zone-bracket");
  const t = el(g, "text", { x: (x0 + x1) / 2, y: y + 17, "text-anchor": x1 - x0 < 90 ? "start" : "middle" }, "cd-gas-zone-text");
  if (x1 - x0 < 90) t.setAttribute("x", String(x0));
  t.textContent = `${zone.notLive} ${zone.notLive === 1 ? "commit" : "commits"} not live`;
}

/** The pill text for the marks on one commit: "LIVE v42", "LIVE ×4" for several apps, plus any pushed-only code. */
function pillText(ms: GasMark[]): string {
  const numbered = ms.filter((m) => m.ver !== "HEAD");
  const livePeople = new Set(numbered.map((m) => m.project));
  // Pushed code of an app that is also live on this commit adds nothing.
  const pushed = ms.filter((m) => m.ver === "HEAD" && !livePeople.has(m.project));
  const live = numbered.length === 0 ? "" : livePeople.size > 1 ? `LIVE ×${livePeople.size}` : `LIVE ${numbered[0].label}`;
  const push = pushed.length === 0 ? "" : pushed.length > 1 ? `pushed ×${pushed.length}` : pushed[0].label;
  return [live, push].filter(Boolean).join(" · ");
}

/** A stem from a pill down to main, a ring on the commit and a pill, one set per commit. Versions that match no commit get nothing here: the chips under the graph say so. */
export function drawGasMarks(svg: SVGSVGElement, markers: GasMarkers, b: GasBounds): void {
  const groups = new Map<string, GasMark[]>();
  for (const m of markers.marks) {
    if (m.x < b.left - MARGIN_PX || m.x > b.right + MARGIN_PX) continue;
    groups.set(m.hash, [...(groups.get(m.hash) ?? []), m]);
  }
  if (groups.size === 0) return;
  const g = document.createElementNS(SVG_NS, "g");
  g.setAttribute("class", "cd-gas-marks");
  g.setAttribute("pointer-events", "none");
  let lastX = -Infinity;
  let row = 0;
  for (const ms of [...groups.values()].sort((a, c) => a[0].x - c[0].x)) {
    const m = ms[0];
    // Pills of nearby commits take turns on up to three rows, so they never overprint.
    row = m.x - lastX < NEAR_PX ? (row + 1) % PILL_ROWS : 0;
    lastX = m.x;
    const py = b.headerY + row * PILL_ROW_PX;
    const text = pillText(ms);
    const w = text.length * PILL_CHAR_PX + 16;
    const one = el(g, "g", { "data-hash": m.hash }, "cd-gas-mark");
    const title = el(one, "title");
    title.textContent = `${ms.map((x) => x.label).join(", ")} matches ${m.shortHash}`;
    // The stem stops at main: nothing runs down through the branch rows.
    el(one, "line", { x1: m.x, x2: m.x, y1: py + 9, y2: b.mainY - RING_R }, "cd-gas-line");
    el(one, "rect", { x: m.x - w / 2, y: py - 9, width: w, height: 18, rx: 9 }, "cd-gas-pill");
    const t = el(one, "text", { x: m.x, y: py + 4, "text-anchor": "middle" }, "cd-gas-pill-text");
    t.textContent = text;
    el(one, "circle", { cx: m.x, cy: m.y, r: RING_R }, "cd-gas-ring");
  }
  svg.insertBefore(g, svg.querySelector("g.cd-ledger-left"));
}
