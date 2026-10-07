import type { Highlight } from "../graph/ledger-highlight";
import type { Ledger, LedgerBranchRow, LedgerNameRow } from "../graph/ledger-model";
import type { LedgerScene } from "../graph/ledger-scene";
import { truncate } from "../format";
import { drawTicks, type TrackDrawEnv } from "./track-graph-draw";

const SVG_NS = "http://www.w3.org/2000/svg";
export const BRANCH_COL_PX = 220;
export const STARTED_COL_PX = 150;
export const ENDED_COL_PX = 230;
export const WHERE_COL_PX = 150;
const NAME_MAX = 30;
const NAME_CHAR_PX = 6.6; // width of one character of the 11px monospace branch name
const STARTED_MAX = 24;
const ENDED_MAX = 26;
const WHERE_MAX = 24;
const INDENT_PX = 14;
const TICK_HALF_PX = 8;

export interface ColumnLayout {
  left: number;
  right: number;
  showStarted: boolean;
  showWhere: boolean;
  showEnded: boolean;
}

/** Which columns fit: Where goes first on a narrow pane, then Started from, then Ended, so the time axis keeps its room. */
export function columnLayout(containerWidth: number): ColumnLayout {
  const showStarted = containerWidth >= 900;
  const showWhere = containerWidth >= 1100;
  const showEnded = containerWidth >= 640;
  return {
    left: BRANCH_COL_PX + (showStarted ? STARTED_COL_PX : 0),
    right: showEnded ? ENDED_COL_PX + (showWhere ? WHERE_COL_PX : 0) : 0,
    showStarted,
    showWhere,
    showEnded,
  };
}

/** Cuts a long text in its name, never in its trailing " · date". */
function fitWithDate(value: string, max: number): string {
  const at = value.lastIndexOf(" · ");
  if (at < 0) return truncate(value, max);
  const suffix = value.slice(at);
  return truncate(value.slice(0, at), Math.max(max - suffix.length, 4)) + suffix;
}

export interface LedgerDrawEnv {
  showTooltip(event: MouseEvent, text: string): void;
  hideTooltip(): void;
  rowTooltip(rowId: string): string;
  tickText(hash: string): string;
  isDimmed(hash: string): boolean;
  worktreeBranches: Set<string>;
  highlightOf(rowId: string): Highlight;
}

export interface LedgerDrawOptions {
  /** Width of the drawing (the svg's user-space width). */
  width: number;
  columns: ColumnLayout;
  timelineLeft: number;
  timelineRight: number;
  /** Magnification: the pinned columns are drawn with their rows stretched down the page by this much. */
  yScale: number;
}

function el<K extends keyof SVGElementTagNameMap>(parent: Element, tag: K, attrs: Record<string, string | number> = {}, className?: string): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) e.setAttribute(name, String(value));
  if (className) e.setAttribute("class", className);
  parent.appendChild(e);
  return e;
}
function text(parent: Element, x: number, y: number, content: string, className: string): SVGTextElement {
  const t = el(parent, "text", { x, y }, className);
  t.textContent = content;
  return t;
}
function chip(parent: Element, x: number, y: number, label: string, good: boolean): number {
  const w = label.length * 6 + 14;
  el(parent, "rect", { x, y: y - 9, width: w, height: 18, rx: 9 }, `cd-ledger-chip ${good ? "cd-ledger-chip-in" : "cd-ledger-chip-out"}`);
  text(parent, x + 7, y + 4, label, `cd-ledger-chip-text ${good ? "cd-ledger-chip-in" : "cd-ledger-chip-out"}`);
  return w;
}

/**
 * Draws the ledger around main's row (which the caller has already drawn from `scene.trunk`): the branch and name rows'
 * time-axis items, then the highlight layer, then the two pinned column groups. Pointing at, or focusing, a branch or name
 * row lights everything on that branch on main's row.
 */
export function drawLedger(svg: SVGSVGElement, scene: LedgerScene, ledger: Ledger, opts: LedgerDrawOptions, env: LedgerDrawEnv): void {
  const { width, columns, timelineLeft, timelineRight, yScale } = opts;
  const rowById = new Map(scene.rows.map((r) => [r.id, r]));
  const branchById = new Map(ledger.branches.map((r) => [r.id, r]));
  const nameById = new Map(ledger.names.map((r) => [r.id, r]));
  const mainRow = scene.rows[0];

  // ---- time-axis items, one group per branch and name row
  const timelineRows = new Map<string, SVGGElement>();
  for (const geom of scene.rows) {
    if (geom.kind === "main") continue;
    const g = el(svg, "g", { "data-row-id": geom.id }, "cd-ledger-row");
    const from = columns.left;
    const to = width - columns.right;
    el(g, "rect", { x: from, y: geom.top, width: Math.max(to - from, 0), height: geom.height }, "cd-ledger-hit");
    el(g, "line", { x1: from, x2: to, y1: geom.y, y2: geom.y }, "cd-ledger-baseline");
    timelineRows.set(geom.id, g);
  }
  for (const bar of scene.bars) {
    const g = timelineRows.get(bar.rowId);
    const geom = rowById.get(bar.rowId);
    if (!g || !geom) continue;
    el(g, "line", { x1: bar.x0, x2: bar.x1, y1: geom.y, y2: geom.y }, `cd-ledger-bar${bar.merged ? "" : " cd-ledger-bar-open"} cd-lane-${bar.colorSlot}`);
  }
  for (const link of scene.links) {
    const g = timelineRows.get(link.rowId);
    const geom = rowById.get(link.rowId);
    if (!g || !geom) continue;
    el(g, "line", { x1: link.x, x2: link.x, y1: geom.top, y2: geom.y }, `cd-ledger-link cd-ledger-link-${link.kind} cd-lane-${link.colorSlot}`);
  }
  for (const tick of scene.ticks) {
    const g = timelineRows.get(tick.rowId);
    const geom = rowById.get(tick.rowId);
    if (!g || !geom) continue;
    const t = el(g, "g", { "data-hash": tick.hash, "data-lane": tick.rowId.replace("lane:", "") }, `cd-tick cd-lane-${(branchById.get(tick.rowId) ?? { colorSlot: 0 }).colorSlot}${env.isDimmed(tick.hash) ? " cd-dimmed" : ""}`);
    el(t, "line", { x1: tick.x, x2: tick.x, y1: geom.y - TICK_HALF_PX, y2: geom.y + TICK_HALF_PX }, "cd-ledger-tick");
    const hit = el(t, "rect", { x: tick.x - 5, y: geom.y - TICK_HALF_PX - 2, width: 10, height: TICK_HALF_PX * 2 + 4 }, "cd-tick-hit");
    const show = (event: Event): void => env.showTooltip(event as MouseEvent, env.tickText(tick.hash));
    hit.addEventListener("mouseenter", show);
    hit.addEventListener("mousemove", show);
    hit.addEventListener("mouseleave", () => env.hideTooltip());
  }
  for (const mark of scene.nameMarks) {
    const g = timelineRows.get(mark.rowId);
    const geom = rowById.get(mark.rowId);
    if (g && geom) el(g, "circle", { cx: mark.x, cy: geom.y, r: 5 }, `cd-ledger-name-ring cd-lane-${mark.colorSlot}`);
    if (mark.onMain) el(svg, "rect", { x: mark.x - 8, y: mainRow.y - 17, width: 16, height: 7, rx: 3.5 }, `cd-ledger-name-pill cd-lane-${mark.colorSlot}`);
  }
  for (const ring of scene.mainRings) el(svg, "circle", { cx: ring.x, cy: mainRow.y, r: 5 }, `cd-ledger-merge-ring cd-lane-${ring.colorSlot}`);

  // ---- the highlight layer, refilled on every hover
  const layer = el(svg, "g", { "pointer-events": "none" }, "cd-ledger-highlight");
  const colorSlotOf = (rowId: string): number => branchById.get(rowId)?.colorSlot ?? nameById.get(rowId)?.colorSlot ?? 0;
  // The time axis runs from the left column's edge to the right column's: bands and hover areas fill all of it.
  const edgeLeft = columns.left;
  const edgeRight = width - columns.right;
  // Main's own ticks, drawn by the page before the ledger: the highlight restyles these rather than drawing over them.
  const mainTicks = Array.from(svg.querySelectorAll<SVGGElement>('g.cd-tick[data-lane="0"]')).map((g) => ({ g, hashes: (g.getAttribute("data-hashes") ?? g.getAttribute("data-hash") ?? "").split(" ") }));
  const tickEnv: TrackDrawEnv = {
    showTooltip: env.showTooltip,
    hideTooltip: env.hideTooltip,
    tickText: env.tickText,
    rowText: () => "",
    connectorText: () => undefined,
    isDimmed: env.isDimmed,
    isWorktreeTip: () => false,
    status: () => undefined,
  };

  // ---- pinned columns
  const left = el(svg, "g", {}, "cd-ledger-left");
  const right = el(svg, "g", {}, "cd-ledger-right");
  // A very narrow pane has no room for the Ended and Where columns: their rows are built into a group that is never attached.
  const rightHost: Element = columns.showEnded ? right : document.createElementNS(SVG_NS, "g");
  const rightX = width - columns.right;
  const bodyBottom = scene.bottom * yScale;
  el(left, "rect", { x: 0, y: scene.top * yScale, width: columns.left, height: Math.max(bodyBottom - scene.top * yScale, 0) }, "cd-ledger-bg");
  el(rightHost, "rect", { x: rightX, y: scene.top * yScale, width: columns.right, height: Math.max(bodyBottom - scene.top * yScale, 0) }, "cd-ledger-bg");
  // The pinned groups are counter-scaled, so their y is stretched by hand; "Commits over time" sits in the magnified svg itself.
  const headY = scene.headerY * yScale;
  text(left, 12, headY + 4, "Branch", "cd-ledger-head");
  if (columns.showStarted) text(left, BRANCH_COL_PX, headY + 4, "Started from", "cd-ledger-head");
  text(rightHost, rightX + 12, headY + 4, "Ended", "cd-ledger-head");
  if (columns.showWhere) text(rightHost, rightX + ENDED_COL_PX, headY + 4, "Where", "cd-ledger-head");
  text(svg, timelineLeft, scene.headerY + 4, "Commits over time", "cd-ledger-head");

  const rowGroups = new Map<string, SVGGElement[]>();
  const remember = (id: string, g: SVGGElement): void => {
    rowGroups.set(id, [...(rowGroups.get(id) ?? []), g]);
  };
  for (const [id, g] of timelineRows) remember(id, g);

  const dot = (g: Element, x: number, y: number, slot: number): void => void el(g, "circle", { cx: x, cy: y - 4, r: 4 }, `cd-ledger-dot cd-lane-${slot}`);
  const hitFor = (g: Element, x: number, w: number, geomTop: number, geomHeight: number): void =>
    void el(g, "rect", { x, y: geomTop * yScale, width: w, height: geomHeight * yScale }, "cd-ledger-hit");

  for (const geom of scene.rows) {
    const y = geom.y * yScale;
    const lg = el(left, "g", { "data-row-id": geom.id }, "cd-ledger-leftrow");
    const rg = el(rightHost, "g", { "data-row-id": geom.id }, "cd-ledger-rightrow");
    hitFor(lg, 0, columns.left, geom.top, geom.height);
    hitFor(rg, rightX, columns.right, geom.top, geom.height);
    const branch: LedgerBranchRow | undefined = branchById.get(geom.id);
    const name: LedgerNameRow | undefined = nameById.get(geom.id);

    if (geom.kind === "main") {
      dot(lg, 12, y + 4, 0);
      text(lg, 24, y + 4, truncate(ledger.mainName, NAME_MAX), "cd-ledger-name-text cd-lane-0");
      if (columns.showStarted) text(lg, BRANCH_COL_PX, y + 4, "—", "cd-ledger-muted");
      text(rg, rightX + 12, y + 4, "—", "cd-ledger-muted");
      if (columns.showWhere) text(rg, rightX + ENDED_COL_PX, y + 4, truncate(ledger.mainWhere, WHERE_MAX), "cd-ledger-muted");
      continue;
    }

    const cell = el(lg, "g", { "data-row-id": geom.id, tabindex: 0, role: "button", "aria-label": `Highlight ${branch ? branch.names.map((n) => n.name).join(" and ") : (name?.name ?? "")} on main` }, "cd-ledger-name");
    el(cell, "rect", { x: 1, y: geom.top * yScale + 1, width: columns.left - 2, height: geom.height * yScale - 2, rx: 3 }, "cd-ledger-focusring");
    const indent = branch ? branch.depth * INDENT_PX : 0;
    const lines = branch ? branch.names : [{ name: name?.name ?? "", colorSlot: name?.colorSlot ?? 0 }];
    lines.forEach((entry, i) => {
      const ly = y + 4 + (i - (lines.length - 1) / 2) * 14;
      dot(cell, 12 + indent, ly, entry.colorSlot);
      const hasWorktree = env.worktreeBranches.has(entry.name);
      // As many characters as fit before the Started column, leaving room for the worktree folder.
      const room = BRANCH_COL_PX - 8 - (24 + indent) - (hasWorktree ? 18 : 0);
      const shown = truncate(entry.name, Math.min(NAME_MAX, Math.max(8, Math.floor(room / NAME_CHAR_PX))));
      text(cell, 24 + indent, ly, shown, `cd-ledger-name-text cd-lane-${entry.colorSlot}`);
      if (hasWorktree) {
        const fx = 24 + indent + shown.length * NAME_CHAR_PX + 6;
        el(cell, "path", { d: `M${fx} ${ly - 9} h4 l1.5 1.5 h5.5 v6.5 h-11 z` }, "cd-ledger-worktree");
      }
    });
    const started = branch ? branch.startedFrom : "—";
    if (columns.showStarted) text(lg, BRANCH_COL_PX, y + 4, fitWithDate(started, STARTED_MAX), "cd-ledger-muted");

    if (branch) {
      let x = rightX + 12;
      x += chip(rg, x, y, branch.inMain ? "in main" : "not in main", branch.inMain) + 6;
      if (branch.endedText) text(rg, x, y + 4, fitWithDate(branch.endedText, ENDED_MAX), "cd-ledger-muted");
      if (columns.showWhere) text(rg, rightX + ENDED_COL_PX, y + 4, truncate(branch.where, WHERE_MAX), "cd-ledger-muted");
    } else if (name) {
      let x = rightX + 12;
      x += chip(rg, x, y, "name only", false) + 6;
      text(rg, x, y + 4, truncate(`${name.onMain ? "main" : "branch"} commit · ${name.dateText}`, ENDED_MAX), "cd-ledger-muted");
      if (columns.showWhere) text(rg, rightX + ENDED_COL_PX, y + 4, truncate(name.where, WHERE_MAX), "cd-ledger-muted");
    }

    remember(geom.id, lg);
    remember(geom.id, rg);

    // pointer and keyboard
    cell.addEventListener("mouseenter", (event) => env.showTooltip(event as MouseEvent, env.rowTooltip(geom.id)));
    cell.addEventListener("mousemove", (event) => env.showTooltip(event as MouseEvent, env.rowTooltip(geom.id)));
    cell.addEventListener("mouseleave", () => env.hideTooltip());
  }
  if (scene.separatorY !== null) {
    text(left, 12, scene.separatorY * yScale + 4, "Names with no commits of their own", "cd-ledger-sep");
  }

  // ---- highlight
  function apply(rowId: string | null): void {
    svg.classList.toggle("cd-ledger-dim", rowId !== null);
    for (const [id, groups] of rowGroups) for (const g of groups) g.classList.toggle("cd-ledger-row-on", id === rowId);
    while (layer.firstChild) layer.removeChild(layer.firstChild);
    if (rowId === null) {
      for (const { g } of mainTicks) g.classList.remove("cd-lit");
      return;
    }
    const h = env.highlightOf(rowId);
    const slot = colorSlotOf(rowId);
    const y = mainRow.y;
    if (h.bandEndHash) {
      const endX = scene.xOfHash(h.bandEndHash);
      if (endX !== undefined) {
        const to = Math.min(endX, edgeRight);
        el(layer, "rect", { x: edgeLeft, y: mainRow.top + 2, width: Math.max(to - edgeLeft, 0), height: Math.max(mainRow.height - 4, 0) }, "cd-ledger-band");
      }
    }
    // Main's own ticks that are on the branch stay as they are (the rest step back, by the stylesheet): same ticks, no overlay.
    for (const { g, hashes } of mainTicks) g.classList.toggle("cd-lit", hashes.some((hash) => h.neutral.has(hash) || h.added.has(hash)));
    // What the branch added is not on main's row (each commit is drawn once, on its own branch), so it is drawn there
    // by the same code as main's ticks, in the branch's colour: the GitHub half up, your machine's half down.
    if (h.added.size > 0) {
      const before = layer.childNodes.length;
      drawTicks(layer, scene.ghost([...h.added]), tickEnv);
      for (const g of Array.from(layer.childNodes).slice(before) as Element[]) {
        g.classList.remove("cd-lane-0");
        g.classList.add(`cd-lane-${slot}`);
      }
    }
    if (h.ring) {
      const x = scene.xOfHash(h.ring);
      if (x !== undefined) el(layer, "circle", { cx: x, cy: y, r: 9 }, `cd-ledger-ring cd-lane-${slot}`);
    }
  }
  for (const [id, groups] of rowGroups) {
    for (const g of groups) {
      g.addEventListener("mouseenter", () => apply(id));
      g.addEventListener("mouseleave", () => apply(null));
    }
  }
  for (const cell of Array.from(svg.querySelectorAll("g.cd-ledger-name"))) {
    const id = cell.getAttribute("data-row-id")!;
    cell.addEventListener("focus", () => apply(id));
    cell.addEventListener("blur", () => apply(null));
  }
}
