import type { GasMark, GasMarkers } from "../graph/gas-markers";

const SVG_NS = "http://www.w3.org/2000/svg";
const MARGIN_PX = 30;
const PILL_CHAR_PX = 6.1;
const RING_R = 9;
let patternCounter = 0;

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

/** Hatched band from the newest live marker on main to the right edge: the commits that are not live. Drawn behind main's ticks. */
export function drawGasZone(svg: SVGSVGElement, markers: GasMarkers, b: GasBounds): void {
  const zone = markers.zone;
  if (!zone || zone.x > b.right) return;
  const x = Math.max(zone.x, b.left);
  const g = el(svg, "g", { "pointer-events": "none" }, "cd-gas-zone");
  const defs = el(g, "defs");
  // Obsidian keeps inactive tabs in the DOM (hidden), so a fixed id would resolve to another tab's pattern.
  const id = `cd-gas-hatch-${++patternCounter}`;
  const pattern = el(defs, "pattern", { id, width: 8, height: 8, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" });
  el(pattern, "line", { x1: 0, y1: 0, x2: 0, y2: 8 }, "cd-gas-hatch-line");
  el(g, "rect", { x, y: b.top, width: Math.max(b.right - x, 0), height: Math.max(b.bottom - b.top, 0), fill: `url(#${id})` }, "cd-gas-zone-fill");
  const t = el(g, "text", { x: (x + b.right) / 2, y: b.top + 14, "text-anchor": "middle" }, "cd-gas-zone-text");
  t.textContent = `${zone.notLive} ${zone.notLive === 1 ? "commit" : "commits"} not live`;
}

/** A line, ring and pill per live version, plus a dashed "?" ring for each version that matches no commit. */
export function drawGasMarks(svg: SVGSVGElement, markers: GasMarkers, b: GasBounds): void {
  const g = document.createElementNS(SVG_NS, "g");
  g.setAttribute("class", "cd-gas-marks");
  g.setAttribute("pointer-events", "none");
  // Versions on the same commit share one pill ("LIVE v97 · pushed"): after push + deploy that is the usual case,
  // and separate pills at the same spot would overprint each other.
  const groups = new Map<string, GasMark[]>();
  for (const m of markers.marks) {
    if (m.x < b.left - MARGIN_PX || m.x > b.right + MARGIN_PX) continue;
    groups.set(m.hash, [...(groups.get(m.hash) ?? []), m]);
  }
  for (const ms of groups.values()) {
    const m = ms[0];
    const numbered = ms.filter((x) => x.ver !== "HEAD").map((x) => x.label);
    const pushed = ms.filter((x) => x.ver === "HEAD").map((x) => x.label);
    const text = [numbered.length > 0 ? `LIVE ${numbered.join(" + ")}` : "", pushed.join(" + ")].filter(Boolean).join(" · ");
    const w = text.length * PILL_CHAR_PX + 16;
    const one = el(g, "g", { "data-hash": m.hash }, "cd-gas-mark");
    const title = el(one, "title");
    title.textContent = `${ms.map((x) => x.label).join(", ")} matches ${m.shortHash}`;
    el(one, "line", { x1: m.x, x2: m.x, y1: b.headerY + 9, y2: b.bottom }, "cd-gas-line");
    el(one, "rect", { x: m.x - w / 2, y: b.headerY - 9, width: w, height: 18, rx: 9 }, "cd-gas-pill");
    const t = el(one, "text", { x: m.x, y: b.headerY + 4, "text-anchor": "middle" }, "cd-gas-pill-text");
    t.textContent = text;
    el(one, "circle", { cx: m.x, cy: m.y, r: RING_R }, "cd-gas-ring");
  }
  markers.noMatch.forEach((n, i) => {
    const cx = b.right - 14 - i * 24;
    const one = el(g, "g", {}, "cd-gas-nomatch-mark");
    el(one, "circle", { cx, cy: b.mainY, r: RING_R }, "cd-gas-nomatch");
    const q = el(one, "text", { x: cx, y: b.mainY + 4, "text-anchor": "middle" }, "cd-gas-nomatch-q");
    q.textContent = "?";
    const t = el(one, "text", { x: cx, y: b.mainY - 16 - i * 12, "text-anchor": "end" }, "cd-gas-nomatch-text");
    t.textContent = `live ${n.label} ≠ any commit`;
  });
  if (!g.firstChild) return;
  svg.insertBefore(g, svg.querySelector("g.cd-ledger-left"));
}
