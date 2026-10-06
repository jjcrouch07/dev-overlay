import { trackNames } from "../graph/build-tracks";
import { FF_LINE_PX, type Scene } from "../graph/track-scene";
import type { TrackModel } from "../types";
import { truncate } from "../format";

const SVG_NS = "http://www.w3.org/2000/svg";
export const RAIL_NAME_MAX_CHARS = 30;
const RAIL_CHAR_PX = 7;
const RAIL_NOTE_CHAR_PX = 5.6;

export interface RailEnv {
  width: number;
  top: number;
  bottom: number;
  worktreeBranches: Set<string>;
  showTooltip(event: MouseEvent, text: string): void;
  hideTooltip(): void;
  rowText(laneIndex: number): string;
  /** Light up (or put back) the connectors of one track. */
  focusLane(laneIndex: number, on: boolean): void;
  /** A row is a button only when the branch has a merge to go to. */
  canGoTo(laneIndex: number): boolean;
  goTo(laneIndex: number): void;
  /** Blow one branch up to fill the graph. Without it the rail has no focus buttons. */
  focus?: (laneIndex: number) => void;
  /** The lane being shown big, or null/undefined when none is. */
  focusedLane?: number | null;
}

/** Wide enough for the longest name or note on any track; 0 when there is nothing to list. */
export function railWidthFor(model: TrackModel): number {
  const names = model.tracks.flatMap((t) => trackNames(t, model.hasGithub));
  if (names.length === 0) return 0;
  const widest = Math.max(
    ...names.map((n) => Math.max(Math.min(n.name.length, RAIL_NAME_MAX_CHARS) * RAIL_CHAR_PX, (n.note?.length ?? 0) * RAIL_NOTE_CHAR_PX))
  );
  const arrows = model.fastForwards?.length ? 2 * RAIL_CHAR_PX : 0; // the "» " in front of fast-forwarded names
  return Math.ceil(22 + widest + arrows + 28);
}

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, className?: string): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
  if (className) el.setAttribute("class", className);
  return el;
}

const NAME_LINE_PX = 15;
const NOTE_LINE_PX = 11;

/**
 * The fixed left column: one entry per track, level with it, names in their colours and, under a
 * name that exists on one side only, where it exists. Drawn last so it hides anything panned under it.
 */
export function drawTrackRail(svg: SVGSVGElement, scene: Scene, env: RailEnv): void {
  if (env.width <= 0) return;
  const rail = svgEl("g", {}, "cd-rail");
  rail.appendChild(svgEl("rect", { x: 0, y: env.top, width: env.width, height: Math.max(env.bottom - env.top, 0) }, "cd-rail-bg"));

  for (const row of scene.rows) {
    const g = svgEl("g", { "data-branch": row.names[0]?.name ?? "", "data-lane": row.laneIndex }, "cd-rail-row");
    const text = env.rowText(row.laneIndex);
    g.addEventListener("mouseenter", (event) => {
      env.focusLane(row.laneIndex, true);
      if (text) env.showTooltip(event as MouseEvent, text);
    });
    g.addEventListener("mousemove", (event) => {
      if (text) env.showTooltip(event as MouseEvent, text);
    });
    g.addEventListener("mouseleave", () => {
      env.focusLane(row.laneIndex, false);
      env.hideTooltip();
    });
    if (env.canGoTo(row.laneIndex)) {
      g.setAttribute("role", "button");
      g.setAttribute("tabindex", "0");
      g.setAttribute("aria-label", `${row.names.map((n) => n.name).join(" and ")}: go to where it merged`);
      g.addEventListener("click", () => env.goTo(row.laneIndex));
      g.addEventListener("keydown", (event) => {
        if ((event as KeyboardEvent).key === "Enter" || (event as KeyboardEvent).key === " ") {
          event.preventDefault();
          env.goTo(row.laneIndex);
        }
      });
    }
    // A transparent strip so the whole row answers to the pointer, not just its glyphs.
    g.appendChild(svgEl("rect", { x: 0, y: row.top, width: env.width, height: row.height }, "cd-rail-hit"));

    const entryHeights = row.names.map((n) => (n.note ? NAME_LINE_PX + NOTE_LINE_PX : NAME_LINE_PX));
    let cursor = row.y - entryHeights.reduce((a, b) => a + b, 0) / 2;
    row.names.forEach((entry, i) => {
      const baseline = cursor + 11;
      g.appendChild(svgEl("circle", { cx: 10, cy: baseline - 4, r: 4 }, `cd-rail-dot cd-lane-${entry.colorSlot}`));
      const name = svgEl("text", { x: 22, y: baseline }, `cd-rail-name cd-lane-${entry.colorSlot}`);
      name.textContent = truncate(entry.name, RAIL_NAME_MAX_CHARS);
      g.appendChild(name);
      if (env.worktreeBranches.has(entry.name)) {
        const fx = 22 + Math.min(entry.name.length, RAIL_NAME_MAX_CHARS) * RAIL_CHAR_PX + 6;
        g.appendChild(svgEl("path", { d: `M${fx} ${baseline - 9} h4 l1.5 1.5 h5.5 v6.5 h-11 z` }, "cd-rail-worktree"));
      }
      if (entry.note) {
        const note = svgEl("text", { x: 22, y: baseline + NOTE_LINE_PX }, "cd-rail-note");
        note.textContent = entry.note;
        g.appendChild(note);
      }
      cursor += entryHeights[i];
    });
    // Names fast-forwarded into the trunk have no row of their own: listed under it, marked with ».
    if (row.fastForwards) {
      const { entries, more } = row.fastForwards;
      const block = entryHeights.reduce((a, b) => a + b, 0);
      let baseline = row.y + block / 2 + 12;
      for (const entry of entries) {
        g.appendChild(svgEl("circle", { cx: 10, cy: baseline - 4, r: 3 }, `cd-rail-dot cd-rail-ff-dot cd-lane-${entry.colorSlot}`));
        const name = svgEl("text", { x: 22, y: baseline }, `cd-rail-name cd-rail-ff cd-lane-${entry.colorSlot}`);
        name.textContent = `» ${truncate(entry.name, RAIL_NAME_MAX_CHARS - 2)}`;
        g.appendChild(name);
        baseline += FF_LINE_PX;
      }
      if (more > 0) {
        const note = svgEl("text", { x: 22, y: baseline }, "cd-rail-note");
        note.textContent = `+ ${more} more`;
        g.appendChild(note);
      }
    }
    if (env.focus && env.focusedLane == null && !row.stub) {
      const focus = env.focus;
      const cx = env.width - 15;
      const button = svgEl(
        "g",
        { role: "button", tabindex: "0", "data-lane": row.laneIndex, "aria-label": `Focus ${row.names.map((n) => n.name).join(" and ")}` },
        "cd-rail-focus"
      );
      button.appendChild(svgEl("rect", { x: cx - 9, y: row.y - 9, width: 18, height: 18, rx: 3 }, "cd-rail-focus-bg"));
      button.appendChild(svgEl("circle", { cx, cy: row.y, r: 3.5 }, "cd-rail-focus-icon"));
      button.appendChild(
        svgEl("path", { d: `M${cx - 7} ${row.y} h2.5 M${cx + 4.5} ${row.y} h2.5 M${cx} ${row.y - 7} v2.5 M${cx} ${row.y + 4.5} v2.5` }, "cd-rail-focus-icon")
      );
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        focus(row.laneIndex);
      });
      button.addEventListener("keydown", (event) => {
        const key = (event as KeyboardEvent).key;
        if (key !== "Enter" && key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        focus(row.laneIndex);
      });
      g.appendChild(button);
    }
    rail.appendChild(g);
  }
  svg.appendChild(rail);
}
