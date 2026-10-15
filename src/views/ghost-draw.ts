import { buildGhostStrand, type GhostMarker, type GhostWindow } from "../graph/ghost-scene";
import type { GhostBranch } from "../graph/ghost-branches";

const SVG_NS = "http://www.w3.org/2000/svg";
const SQUARE_PX = 12;
const HALF = SQUARE_PX / 2;
const STEM_PX = 9;

/** The ghosts pinned open, outermost first. Kept by the caller so it survives the graph being redrawn. */
export interface GhostUi {
  pinned: string[];
}
export interface GhostEnv {
  hover: { show(event: MouseEvent, text: string): void; hide(): void };
  window: GhostWindow;
}

function el(parent: Element, tag: string, attrs: Record<string, string | number> = {}, className?: string): SVGElement {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) e.setAttribute(name, String(value));
  if (className) e.setAttribute("class", className);
  parent.appendChild(e);
  return e as SVGElement;
}

/** Is `path` the start of `of`? */
const startsWith = (of: string[], path: string[]): boolean => path.length <= of.length && path.every((id, i) => of[i] === id);

/** The longest part of `pinned` that still names ghosts that exist. */
function validPath(markers: GhostMarker[], pinned: string[]): string[] {
  const out: string[] = [];
  let level: GhostBranch[] = markers.map((m) => m.ghost);
  for (const id of pinned) {
    const hit = level.find((g) => g.mergeHash === id);
    if (!hit) break;
    out.push(id);
    level = hit.nested;
  }
  return out;
}

type Wired = SVGSVGElement & { _cdGhost?: { ui: GhostUi; paint: () => void }; _cdGhostWired?: boolean };

/** Escape and a click on empty graph close what is pinned. Listeners go on once; each draw swaps in its own paint. */
function wireDismiss(svg: Wired): void {
  if (svg._cdGhostWired) return;
  svg._cdGhostWired = true;
  const dismiss = (): void => {
    const live = svg._cdGhost;
    if (!live || live.ui.pinned.length === 0) return;
    live.ui.pinned = [];
    live.paint();
  };
  svg.addEventListener("keydown", (e) => {
    if ((e as KeyboardEvent).key === "Escape") dismiss();
  });
  svg.addEventListener("click", (e) => {
    const target = e.target as Element | null;
    if (!target?.closest?.(".cd-ghost")) dismiss();
  });
}

/**
 * A hollow square on the merge commit of each merged, deleted branch. Pointing at it previews the branch
 * just above, clicking (or Enter) keeps it open, and merges inside it get their own squares that open
 * one level further up.
 */
export function drawGhosts(svg: SVGSVGElement, markers: GhostMarker[], ui: GhostUi, env: GhostEnv): void {
  Array.from(svg.children).find((child) => child.classList.contains("cd-ghost-marks"))?.remove();
  ui.pinned = validPath(markers, ui.pinned);
  if (markers.length === 0) return;
  const group = el(svg, "g", {}, "cd-ghost-marks");
  let hovered: string[] = [];
  const isOpen = (path: string[]): boolean => startsWith(ui.pinned, path) || startsWith(hovered, path);

  function paint(refocus?: string[]): void {
    group.replaceChildren();
    for (const marker of markers) paintGhost(group, marker, [marker.id]);
    if (refocus) {
      const wrap = Array.from(group.querySelectorAll("g.cd-ghost")).find((g) => g.getAttribute("data-path") === refocus.join(">"));
      const marker = wrap ? Array.from(wrap.children).find((child) => child.classList.contains("cd-ghost-marker")) : undefined;
      (marker as unknown as { focus?: () => void } | undefined)?.focus?.();
    }
  }

  function setHover(path: string[]): void {
    if (path.join(">") === hovered.join(">")) return;
    hovered = path;
    paint();
  }

  function toggle(path: string[], refocus: boolean): void {
    ui.pinned = startsWith(ui.pinned, path) ? path.slice(0, -1) : path;
    paint(refocus ? path : undefined);
  }

  function paintGhost(parent: Element, marker: GhostMarker, path: string[]): void {
    const wrap = el(parent, "g", { "data-ghost": marker.id, "data-path": path.join(">") }, `cd-ghost cd-lane-${marker.colorSlot}`);
    wrap.addEventListener("mouseenter", () => setHover(path));
    wrap.addEventListener("mouseleave", () => setHover(path.slice(0, -1)));
    if (isOpen(path)) paintStrand(wrap, marker, path);
    paintMarker(wrap, marker, path);
  }

  function paintStrand(parent: Element, marker: GhostMarker, path: string[]): void {
    const s = buildGhostStrand(marker, env.window);
    const g = el(parent, "g", {}, "cd-ghost-strand");
    // Invisible, so the pointer can travel from the marker up to the strand without the preview closing.
    el(g, "rect", { x: s.x0 - 6, y: s.y - 10, width: Math.max(s.x1 - s.x0, 0) + 12, height: marker.y - s.y - 2, fill: "none", "pointer-events": "all" }, "cd-ghost-hit");
    if (s.forkX !== null) el(g, "line", { x1: s.forkX, x2: s.forkX, y1: marker.y, y2: s.y, "data-leg": "fork" }, "cd-ghost-leg");
    el(g, "line", { x1: s.x0, x2: s.x1, y1: s.y, y2: s.y }, "cd-ghost-line");
    el(g, "line", { x1: s.mergeX, x2: s.mergeX, y1: s.y, y2: marker.y - HALF * 2, "data-leg": "merge" }, "cd-ghost-leg");
    for (const x of s.ticks) el(g, "line", { x1: x, x2: x, y1: s.y - 5, y2: s.y + 5 }, "cd-ghost-tick");
    el(g, "text", { x: s.x0 + 6, y: s.y - 9 }, "cd-ghost-label").textContent = s.label;
    for (const inner of s.nested) paintGhost(g, inner, [...path, inner.id]);
  }

  function paintMarker(parent: Element, marker: GhostMarker, path: string[]): void {
    const g = el(
      parent,
      "g",
      { role: "button", tabindex: 0, "aria-label": `${marker.tooltip}. Press Enter to keep it open.`, "aria-pressed": String(startsWith(ui.pinned, path)) },
      "cd-ghost-marker"
    );
    el(g, "line", { x1: marker.x, x2: marker.x, y1: marker.y - STEM_PX, y2: marker.y }, "cd-ghost-stem");
    el(g, "rect", { x: marker.x - HALF, y: marker.y - STEM_PX - HALF - 1, width: SQUARE_PX, height: SQUARE_PX, rx: 2 }, "cd-ghost-square");
    for (const type of ["mouseenter", "mousemove"]) g.addEventListener(type, (e) => env.hover.show(e as MouseEvent, marker.tooltip));
    g.addEventListener("mouseleave", () => env.hover.hide());
    g.addEventListener("click", () => toggle(path, false));
    g.addEventListener("keydown", (e) => {
      const k = (e as KeyboardEvent).key;
      if (k !== "Enter" && k !== " ") return;
      e.preventDefault();
      e.stopPropagation();
      toggle(path, true);
    });
  }

  const wired = svg as Wired;
  wired._cdGhost = { ui, paint: () => paint() };
  wireDismiss(wired);
  paint();
}
