import type { GasMark, GasMarkers } from "../graph/gas-markers";

const SVG_NS = "http://www.w3.org/2000/svg";
const MARGIN_PX = 30;
const DOT_R = 6;
const DOT_GAP_PX = 14;
const DOT_LIFT_PX = 16;

export interface GasBounds {
  top: number;
  bottom: number;
  left: number;
  right: number;
  headerY: number;
  mainY: number;
}
export interface GasHover {
  show(event: MouseEvent, text: string): void;
  hide(): void;
}
export interface GasDrawOptions {
  showLegacy: boolean;
  hover: GasHover;
}

function el<K extends keyof SVGElementTagNameMap>(parent: Element, tag: K, attrs: Record<string, string | number> = {}, className?: string): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) e.setAttribute(name, String(value));
  if (className) e.setAttribute("class", className);
  parent.appendChild(e);
  return e;
}

/** What a dot says when pointed at: the app, its version and how far behind it is. */
export function markTip(m: GasMark): string {
  const name = m.project || "root script";
  if (m.ver === "HEAD") return `${name} · pushed, not deployed`;
  const version = `${name} · v${m.ver}`;
  if (!m.onMain) return `${version} · ${m.branchName ? `on branch ${m.branchName}` : "on a branch"}`;
  const behind = m.relevant ?? m.notLive;
  return `${version} · ${behind > 0 ? `${behind} behind` : "up to date"}`;
}

/** Pushed code of an app that is also live on the same commit adds nothing. */
function visible(marks: GasMark[], o: GasDrawOptions): GasMark[] {
  const live = new Set(marks.filter((m) => m.ver !== "HEAD").map((m) => `${m.project}|${m.hash}`));
  return marks.filter((m) => (o.showLegacy || !m.legacy) && !(m.ver === "HEAD" && live.has(`${m.project}|${m.hash}`)));
}

/**
 * One dot per app just above main at the commit it is live on, a hollow diamond for pushed code that is
 * not the live commit. Apps on the same commit sit side by side. Pointing at one explains it; the other
 * apps fade meanwhile. Versions that match no commit get nothing here: the chips under the graph say so.
 */
export function drawGasMarks(svg: SVGSVGElement, markers: GasMarkers, b: GasBounds, o: GasDrawOptions): void {
  const inView = markers.marks.filter((m) => m.x >= b.left - MARGIN_PX && m.x <= b.right + MARGIN_PX);
  const marks = visible(inView, o);
  if (marks.length === 0) return;
  const groups = new Map<string, GasMark[]>();
  for (const m of marks) groups.set(m.hash, [...(groups.get(m.hash) ?? []), m]);

  const g = document.createElementNS(SVG_NS, "g");
  g.setAttribute("class", "cd-gas-marks");
  for (const ms of groups.values()) {
    const first = ms[0];
    const cy = first.y - DOT_LIFT_PX;
    el(g, "line", { x1: first.x, x2: first.x, y1: first.y, y2: cy + DOT_R }, "cd-gas-stem");
    ms.forEach((m, i) => {
      const cx = first.x + (i - (ms.length - 1) / 2) * DOT_GAP_PX;
      const node =
        m.ver === "HEAD"
          ? el(g, "rect", { x: cx - DOT_R + 1, y: cy - DOT_R + 1, width: DOT_R * 2 - 2, height: DOT_R * 2 - 2, stroke: m.color, transform: `rotate(45 ${cx} ${cy})` }, "cd-gas-pushed")
          : el(g, "circle", { cx, cy, r: DOT_R, fill: m.color }, m.legacy ? "cd-gas-dot cd-gas-legacy" : "cd-gas-dot");
      node.setAttribute("data-app", m.project);
      const tip = markTip(m);
      node.addEventListener("mouseenter", (e: Event) => {
        o.hover.show(e as MouseEvent, tip);
        dimOtherApps(svg, m.project);
      });
      node.addEventListener("mousemove", (e: Event) => o.hover.show(e as MouseEvent, tip));
      node.addEventListener("mouseleave", () => {
        o.hover.hide();
        dimOtherApps(svg, null);
      });
    });
  }
  svg.insertBefore(g, svg.querySelector("g.cd-ledger-left"));
}

/** Fades every app's marks but one, for the chips under the graph to point at. */
export function dimOtherApps(svg: SVGSVGElement, app: string | null): void {
  for (const n of Array.from(svg.querySelectorAll("g.cd-gas-marks [data-app]"))) n.classList.toggle("cd-gas-dim", app !== null && n.getAttribute("data-app") !== app);
}
