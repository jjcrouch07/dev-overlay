import type { Highlight } from "../graph/ledger-highlight";
import type { Ledger, LedgerBranchRow, LedgerNameRow } from "../graph/ledger-model";
import type { LedgerScene } from "../graph/ledger-scene";
import { truncate } from "../format";

const SVG_NS = "http://www.w3.org/2000/svg";
export const BRANCH_COL_PX = 220;
export const STARTED_COL_PX = 150;
const NAME_MAX = 30;
const NAME_CHAR_PX = 6.6; // width of one character of the 11px monospace branch name
const STARTED_MAX = 24;
const INDENT_PX = 14;
const TICK_HALF_PX = 8;
const TAG_CHAR_PX = 5.4; // width of one character of the 9px tag text
const TAG_PAD_PX = 10;
const TAG_HEIGHT_PX = 12;

export interface ColumnLayout {
  left: number;
  right: number;
  showStarted: boolean;
}

/** The columns at the left only (names, and where each started), so the time axis runs to the edge. Started from goes first on a narrow pane. */
export function columnLayout(containerWidth: number): ColumnLayout {
  const showStarted = containerWidth >= 900;
  return { left: BRANCH_COL_PX + (showStarted ? STARTED_COL_PX : 0), right: 0, showStarted };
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
  /** Called with the row now pointed at (null when none), so the page can say the route in words. */
  onRoute?(rowId: string | null): void;
}

export interface LedgerDrawOptions {
  /** Width of the drawing (the svg's user-space width). */
  width: number;
  columns: ColumnLayout;
  timelineLeft: number;
  timelineRight: number;
  /** Magnification: the pinned columns are drawn with their rows stretched down the page by this much. */
  yScale: number;
  /** What to call the remote in the side tags ("GitHub" when not given), as the sign-in chip does. */
  remoteName?: string;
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

/**
 * Draws the ledger around main's row (which the caller has already drawn from `scene.trunk`): the branch and name rows'
 * time-axis items, then the highlight layer, then the pinned column group at the left. Pointing at, or focusing, a branch or name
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
  for (const line of scene.strands) {
    const g = timelineRows.get(line.rowId);
    if (!g) continue;
    const cls = `cd-ledger-strand cd-ledger-strand-${line.side} cd-lane-${line.colorSlot}`;
    if (line.aheadFromX === undefined) el(g, "line", { x1: line.x0, x2: line.x1, y1: line.y, y2: line.y }, cls);
    else {
      el(g, "line", { x1: line.x0, x2: line.aheadFromX, y1: line.y, y2: line.y }, cls);
      el(g, "line", { x1: line.aheadFromX, x2: line.x1, y1: line.y, y2: line.y }, `${cls} cd-ledger-strand-ahead`);
    }
  }
  for (const link of scene.links) {
    const g = timelineRows.get(link.rowId);
    const geom = rowById.get(link.rowId);
    if (!g || !geom) continue;
    const toY = link.toRowId ? rowById.get(link.toRowId)?.y : undefined;
    el(g, "line", { x1: link.x, x2: link.x, y1: toY ?? geom.top, y2: geom.y }, `cd-ledger-link cd-ledger-link-${link.kind} cd-lane-${link.colorSlot}`);
    if (toY !== undefined) el(g, "circle", { cx: link.x, cy: toY, r: 5 }, `cd-ledger-merge-landing cd-lane-${link.colorSlot}`);
  }
  for (const tick of scene.ticks) {
    const g = timelineRows.get(tick.rowId);
    const geom = rowById.get(tick.rowId);
    if (!g || !geom) continue;
    const t = el(g, "g", { "data-hash": tick.hash, "data-lane": tick.rowId.replace("lane:", "") }, `cd-tick cd-lane-${(branchById.get(tick.rowId) ?? { colorSlot: 0 }).colorSlot}${tick.ahead ? " cd-tick-ahead" : ""}${env.isDimmed(tick.hash) ? " cd-dimmed" : ""}`);
    el(t, "line", { x1: tick.x, x2: tick.x, y1: geom.y - TICK_HALF_PX, y2: geom.y + TICK_HALF_PX }, "cd-ledger-tick");
    const hit = el(t, "rect", { x: tick.x - 5, y: geom.y - TICK_HALF_PX - 2, width: 10, height: TICK_HALF_PX * 2 + 4 }, "cd-tick-hit");
    const show = (event: Event): void => env.showTooltip(event as MouseEvent, env.tickText(tick.hash));
    hit.addEventListener("mouseenter", show);
    hit.addEventListener("mousemove", show);
    hit.addEventListener("mouseleave", () => env.hideTooltip());
  }
  // A branch that merged and kept going: its newest commit is capped with a hollow dot, and a count says how far it is ahead.
  for (const row of ledger.branches) {
    if (!row.partial) continue;
    const g = timelineRows.get(row.id);
    const geom = rowById.get(row.id);
    const aheadXs = scene.ticks.filter((t) => t.rowId === row.id && t.ahead).map((t) => t.x);
    if (!g || !geom || aheadXs.length === 0) continue;
    const x = Math.max(...aheadXs);
    el(g, "circle", { cx: x, cy: geom.y, r: 4 }, `cd-ledger-ahead-dot cd-lane-${row.colorSlot}`);
    const n = row.partial.aheadHashes.length;
    text(g, x - 8, geom.y - 10, `${n} commit${n === 1 ? "" : "s"} not in ${row.partial.targetName}`, "cd-ledger-ahead-label").setAttribute("text-anchor", "end");
  }
  for (const mark of scene.nameMarks) {
    const g = timelineRows.get(mark.rowId);
    const geom = rowById.get(mark.rowId);
    if (g && geom) el(g, "circle", { cx: mark.x, cy: geom.y, r: 5 }, `cd-ledger-name-ring cd-lane-${mark.colorSlot}`);
    if (mark.onMain) el(svg, "rect", { x: mark.x - 8, y: mainRow.y - 17, width: 16, height: 7, rx: 3.5 }, `cd-ledger-name-pill cd-lane-${mark.colorSlot}`);
  }
  // A ring on main: where that branch merged into it. Said in words when pointed at, since nothing else explains it.
  for (const ring of scene.mainRings) {
    const c = el(svg, "circle", { cx: ring.x, cy: mainRow.y, r: 5, "data-row-id": ring.rowId }, `cd-ledger-merge-ring cd-lane-${ring.colorSlot}`);
    const words = `${branchById.get(ring.rowId)?.names.map((n) => n.name).join(" / ") ?? ""} merged into ${ledger.mainName} here`;
    const show = (event: Event): void => env.showTooltip(event as MouseEvent, words);
    c.addEventListener("mouseenter", show);
    c.addEventListener("mousemove", show);
    c.addEventListener("mouseleave", () => env.hideTooltip());
  }

  // ---- the highlight layer, refilled on every hover
  const layer = el(svg, "g", { "pointer-events": "none" }, "cd-ledger-highlight");
  const colorSlotOf = (rowId: string): number => branchById.get(rowId)?.colorSlot ?? nameById.get(rowId)?.colorSlot ?? 0;
  // The time axis runs from the left column's edge to the right column's: bands and hover areas fill all of it.
  // Main's own ticks, drawn by the page before the ledger: the highlight restyles these rather than drawing over them.
  const trunkX = new Map(scene.trunk.ticks.map((t) => [t.hash, t.x]));
  const mainTicks = Array.from(svg.querySelectorAll<SVGGElement>('g.cd-tick[data-lane="0"]')).map((g) => ({
    g,
    hashes: (g.getAttribute("data-hashes") ?? g.getAttribute("data-hash") ?? "").split(" "),
    x: trunkX.get(g.getAttribute("data-hash") ?? ""),
  }));

  // ---- pinned columns
  const left = el(svg, "g", {}, "cd-ledger-left");
  const bodyBottom = scene.bottom * yScale;
  el(left, "rect", { x: 0, y: scene.top * yScale, width: columns.left, height: Math.max(bodyBottom - scene.top * yScale, 0) }, "cd-ledger-bg");
  // The pinned groups are counter-scaled, so their y is stretched by hand; "Commits over time" sits in the magnified svg itself.
  const headY = scene.headerY * yScale;
  text(left, 12, headY + 4, "Branch", "cd-ledger-head");
  if (columns.showStarted) text(left, BRANCH_COL_PX, headY + 4, "Started from", "cd-ledger-head");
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
    hitFor(lg, 0, columns.left, geom.top, geom.height);
    const branch: LedgerBranchRow | undefined = branchById.get(geom.id);
    const name: LedgerNameRow | undefined = nameById.get(geom.id);

    if (geom.kind === "main") {
      dot(lg, 12, y + 4, 0);
      text(lg, 24, y + 4, truncate(ledger.mainName, NAME_MAX), "cd-ledger-name-text cd-lane-0");
      if (columns.showStarted) text(lg, BRANCH_COL_PX, y + 4, "—", "cd-ledger-muted");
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
    if (branch?.partial) {
      const lastLineY = y + 4 + ((lines.length - 1) / 2) * 14;
      text(cell, 24 + indent, lastLineY + 13, `merged ${branch.partial.dateText}, +${branch.partial.aheadHashes.length} since`, "cd-ledger-partial-text");
    }
    // Where it started; for a name with no commits of its own, which kind of commit it sits on.
    const started = branch ? branch.startedFrom : name ? `${name.onMain ? "main" : "branch"} commit · ${name.dateText}` : "—";
    if (columns.showStarted) text(lg, BRANCH_COL_PX, y + 4, fitWithDate(started, STARTED_MAX), "cd-ledger-muted");
    // Only the exceptions are tagged: a branch on one side alone, in a repo that has a remote at all.
    if (branch && ledger.hasGithub) {
      const github = branch.sides.some((s) => s.side === "github");
      const machine = branch.sides.some((s) => s.side === "machine");
      if (github !== machine) {
        const remote = opts.remoteName ?? "GitHub";
        // On a second line, under Started from; under the branch name when that column is hidden.
        const tx = columns.showStarted ? BRANCH_COL_PX : 24 + indent;
        const lastLine = y + 4 + ((lines.length - 1) / 2) * 14;
        const ty = Math.max(y + 9, lastLine + 5);
        const label = truncate(machine ? "local only" : `${remote} only`, Math.max(4, Math.floor((columns.left - 4 - tx - TAG_PAD_PX) / TAG_CHAR_PX)));
        const words = machine
          ? `This branch is not on ${remote}: it only exists on this machine`
          : `This branch is only on ${remote}: it is not checked out on this machine`;
        const tag = el(lg, "g", { role: "img", "aria-label": words }, `cd-ledger-side-tag cd-ledger-side-tag-${machine ? "local" : "remote"}`);
        el(tag, "title").textContent = words;
        el(tag, "rect", { x: tx, y: ty, width: label.length * TAG_CHAR_PX + TAG_PAD_PX, height: TAG_HEIGHT_PX, rx: TAG_HEIGHT_PX / 2 });
        text(tag, tx + TAG_PAD_PX / 2, ty + 9, label, "cd-ledger-side-tag-text");
      }
    }

    remember(geom.id, lg);

    // pointer and keyboard
    cell.addEventListener("mouseenter", (event) => env.showTooltip(event as MouseEvent, env.rowTooltip(geom.id)));
    cell.addEventListener("mousemove", (event) => env.showTooltip(event as MouseEvent, env.rowTooltip(geom.id)));
    cell.addEventListener("mouseleave", () => env.hideTooltip());
  }
  if (scene.separatorY !== null) {
    text(left, 12, scene.separatorY * yScale + 4, "Names with no commits of their own", "cd-ledger-sep");
  }

  // ---- highlight
  // main ticks recoloured for the branch that carried them: put back on the next change
  let recoloured: Array<[SVGGElement, number]> = [];
  const pillAt = (cx: number, cy: number, label: string, slot: number, extra = ""): void => {
    const w = label.length * 5.7 + 14;
    el(layer, "rect", { x: cx - w / 2, y: cy - 9, width: w, height: 18, rx: 9 }, `cd-ledger-pill cd-lane-${slot}${extra}`);
    const t = el(layer, "text", { x: cx, y: cy + 3.5, "text-anchor": "middle" }, `cd-ledger-pill-text cd-lane-${slot}${extra}`);
    t.textContent = label;
  };
  function apply(rowId: string | null): void {
    svg.classList.toggle("cd-ledger-dim", rowId !== null);
    for (const [id, groups] of rowGroups) for (const g of groups) g.classList.toggle("cd-ledger-row-on", id === rowId);
    while (layer.firstChild) layer.removeChild(layer.firstChild);
    for (const [g, slot] of recoloured) {
      g.classList.remove(`cd-lane-${slot}`);
      g.classList.add("cd-lane-0");
    }
    recoloured = [];
    if (rowId === null) {
      for (const { g } of mainTicks) g.classList.remove("cd-lit", "cd-part");
      for (const groups of rowGroups.values()) for (const g of groups) g.classList.remove("cd-ledger-row-feed");
      env.onRoute?.(null);
      return;
    }
    const h = env.highlightOf(rowId);
    const feeding = new Set(h.route.feeders.map((f) => f.rowId));
    for (const [id, groups] of rowGroups) for (const g of groups) g.classList.toggle("cd-ledger-row-feed", feeding.has(id));
    const slot = colorSlotOf(rowId);
    const y = mainRow.y;
    // Main's own real ticks are restyled, never added to or drawn over: a tick is lit when every commit it stands for
    // is on the branch, partly lit (a bar with some of its commits on it) otherwise. The rest step back, by the stylesheet.
    const onBranch = (hash: string): boolean => h.neutral.has(hash) || h.added.has(hash);
    const litXs: number[] = [];
    for (const { g, hashes, x } of mainTicks) {
      const on = hashes.filter(onBranch).length;
      const all = on === hashes.length;
      g.classList.toggle("cd-lit", all);
      g.classList.toggle("cd-part", on > 0 && !all);
      if (on > 0 && x !== undefined) litXs.push(x);
    }
    // a soft column behind the lit ticks, one per run of ticks that touch, so they read as a set without tinting the
    // commits between them and without the tint piling up into a solid block where they are dense
    litXs.sort((a, b) => a - b);
    for (let i = 0; i < litXs.length; ) {
      let j = i;
      while (j + 1 < litXs.length && litXs[j + 1] - 6 <= litXs[j] + 6) j++;
      el(layer, "rect", { x: litXs[i] - 6, y: mainRow.top + 2, width: litXs[j] - litXs[i] + 12, height: Math.max(mainRow.height - 4, 0) }, "cd-ledger-litcol");
      i = j + 1;
    }
    // How the commits reached the branch. Main commits that came in through a branch that merged in (not through the fork
    // point) take that branch's colour, with a bracket under them; dashed lines show what fed the branch and where it went on.
    const rowYOf = (id: string): number | undefined => (id === "main" ? mainRow.y : rowById.get(id)?.y);
    const nameOf = (id: string): string => (branchById.get(id)?.names[0]?.name ?? "").replace(/^feature\//, "");
    for (const c of h.carried) {
      const carrierSlot = branchById.get(c.rowId)?.colorSlot ?? 0;
      for (const t of mainTicks) {
        if (!t.hashes.every((hash) => c.hashes.has(hash))) continue;
        t.g.classList.remove("cd-lane-0");
        t.g.classList.add(`cd-lane-${carrierSlot}`);
        recoloured.push([t.g, carrierSlot]);
      }
      const xs = [...c.hashes].map((hash) => scene.xOfHash(hash)).filter((v): v is number => v !== undefined);
      if (xs.length === 0) continue;
      const lo = Math.min(...xs);
      const hi = Math.max(...xs);
      const by = y + 22;
      el(layer, "path", { d: `M${lo} ${by - 5} V${by} H${hi} V${by - 5}`, fill: "none" }, `cd-ledger-bracket cd-lane-${carrierSlot}`);
      const fy = rowYOf(c.rowId);
      if (fy !== undefined) el(layer, "line", { x1: hi, x2: hi, y1: by, y2: fy }, `cd-ledger-carry cd-lane-${carrierSlot}`);
      pillAt((lo + hi) / 2, by, `via ${truncate(nameOf(c.rowId), 22)}`, carrierSlot);
    }
    const steps = [
      ...h.route.feeders.map((st) => ({ st, slot: branchById.get(st.rowId)?.colorSlot ?? 0, feeder: true })),
      ...h.route.exit.map((st) => ({ st, slot, feeder: false })),
    ];
    for (const { st, slot: stepSlot, feeder } of steps) {
      const x = scene.xOfHash(st.hash);
      const fromY = rowYOf(st.rowId);
      const toY = rowYOf(st.intoRowId);
      if (x === undefined || fromY === undefined || toY === undefined) continue;
      const dir = toY > fromY ? 1 : -1;
      el(layer, "line", { x1: x, x2: x, y1: fromY, y2: toY - dir * 6 }, `cd-ledger-route cd-lane-${stepSlot}`);
      el(layer, "path", { d: `M${x - 4} ${toY - dir * 7} L${x} ${toY - dir} L${x + 4} ${toY - dir * 7} Z` }, `cd-ledger-arrow cd-lane-${stepSlot}`);
      if (feeder) {
        const label = `← ${truncate(nameOf(st.rowId), 20)}`;
        pillAt(x + label.length * 2.85 + 14, (fromY + toY) / 2, label, stepSlot);
      }
    }
    if (h.ring) {
      const x = scene.xOfHash(h.ring);
      if (x !== undefined) el(layer, "circle", { cx: x, cy: y, r: 9 }, `cd-ledger-ring cd-lane-${slot}`);
    }
    // Whether the pointed-at branch is merged, said on the graph itself: a ring where it landed with a label, or "not merged".
    const own = branchById.get(rowId);
    if (own) {
      const hop = h.route.exit.find((st) => st.rowId === rowId);
      const landX = hop ? scene.xOfHash(hop.hash) : undefined;
      const landY = hop ? rowYOf(hop.intoRowId) : undefined;
      if (hop && landX !== undefined && landY !== undefined) {
        el(layer, "circle", { cx: landX, cy: landY, r: 5.5 }, `cd-ledger-landed cd-lane-${slot}`);
        const into = hop.intoRowId === "main" ? ledger.mainName : nameOf(hop.intoRowId);
        const label = `merged into ${truncate(into, 22)}`;
        const fromY = rowYOf(hop.rowId) ?? landY;
        pillAt(landX + label.length * 2.85 + 14, (fromY + landY) / 2, label, slot, " cd-ledger-pill-merged");
      } else if (!own.isMergeTarget && !hop) {
        const xs = own.tips.map((tip) => scene.xOfHash(tip)).filter((v): v is number => v !== undefined);
        if (xs.length > 0) pillAt(Math.max(...xs) + 52, rowYOf(rowId) ?? y, "not merged", slot, " cd-ledger-pill-unmerged");
      }
    }
    env.onRoute?.(rowId);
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
