import type { Scene, SceneRow, TickHalf } from "../graph/track-scene";
import { svgUserScale } from "./magnify";
import { ATTACH_TICK_HALF_PX, STRAND_OFFSET_PX, TICK_HALF_PX } from "../graph/track-geometry";

const SVG_NS = "http://www.w3.org/2000/svg";

export interface TrackDrawEnv {
  showTooltip(event: MouseEvent, text: string): void;
  hideTooltip(): void;
  /** Hover text for a commit tick. */
  tickText(hash: string): string;
  /** Hover text for a bar that stands for several commits (zoomed out). Falls back to the newest commit's text. */
  groupText?(hashes: string[]): string;
  /** Hover text for a track at the pointer (zoomed out). */
  rowText(laneIndex: number, event: MouseEvent): string;
  /** Hover text for a connector; only merge connectors carry words today. */
  connectorText(laneIndex: number, kind: "fork" | "merge" | "stale"): string | undefined;
  isDimmed(hash: string): boolean;
  isWorktreeTip(hash: string): boolean;
  status(hash: string): { ci?: string; pr?: number } | undefined;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  className?: string
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
  if (className) el.setAttribute("class", className);
  return el;
}

function hover(el: Element, env: TrackDrawEnv, text: (event: MouseEvent) => string): void {
  const show = (event: Event): void => {
    const words = text(event as MouseEvent);
    if (words) env.showTooltip(event as MouseEvent, words);
  };
  el.addEventListener("mouseenter", show);
  el.addEventListener("mousemove", show);
  el.addEventListener("mouseleave", () => env.hideTooltip());
}

function textAt(className: string, x: number, y: number, content: string): SVGTextElement {
  const el = svgEl("text", { x, y, "text-anchor": "middle" }, className);
  el.textContent = content;
  return el;
}

/** Appends the track drawing for one scene to `svg`: row hover areas, connectors, strands, ticks, the newest-commit line, the hairline. */
export function drawTrackScene(svg: SVGSVGElement, scene: Scene, env: TrackDrawEnv): void {
  const defs = svgEl("defs");
  svg.appendChild(defs);

  // Whole-row hover areas sit underneath everything so a strand or tick still gets its own hover.
  for (const row of scene.rows) {
    const hit = svgEl(
      "rect",
      { x: scene.left, y: row.top, width: Math.max(scene.right - scene.left, 0), height: row.height, "data-lane": row.laneIndex },
      "cd-track-hit"
    );
    hover(hit, env, (event) => env.rowText(row.laneIndex, event));
    svg.appendChild(hit);
  }

  for (const connector of scene.connectors) {
    const half = (side: "github" | "machine", transform?: string): void => {
      svg.appendChild(
        svgEl(
          "path",
          { d: connector.d, "data-lane": connector.laneIndex, fill: "none", ...(transform ? { transform } : {}) },
          `cd-connector cd-connector-${connector.kind} cd-connector-${side} cd-lane-${connector.colorSlot}`
        )
      );
    };
    if (connector.sides === "both" && connector.machineShift) {
      half("github");
      half("machine", `translate(${connector.machineShift.dx} ${connector.machineShift.dy})`);
    } else {
      half(connector.sides === "machine" ? "machine" : "github");
    }
    const words = env.connectorText(connector.laneIndex, connector.kind);
    if (words) {
      const wide = svgEl("path", { d: connector.d, "data-lane": connector.laneIndex, fill: "none" }, "cd-connector-hit");
      hover(wide, env, () => words);
      svg.appendChild(wide);
    }
  }

  const serial = ++drawSerial;
  for (const row of scene.rows) drawStrands(svg, defs, row, serial);

  for (const tick of scene.ticks) {
    const h = tick.attach ? ATTACH_TICK_HALF_PX : TICK_HALF_PX;
    const single = tick.hashes.length === 1;
    // A bar for several commits fades only when every one of them is by someone else.
    const dimmed = tick.hashes.every((hash) => env.isDimmed(hash));
    const g = svgEl(
      "g",
      { "data-hash": tick.hash, "data-lane": tick.laneIndex },
      `cd-tick cd-lane-${tick.colorSlot}${tick.attach ? " cd-tick-attach" : ""}${dimmed ? " cd-dimmed" : ""}`
    );
    // Each half grows out of the strand it speaks for: up from the GitHub strand, down from the machine one.
    const upFrom = tick.y - STRAND_OFFSET_PX;
    const downFrom = tick.y + STRAND_OFFSET_PX;
    const half = (cls: string, from: number, dir: 1 | -1, part: TickHalf, faint = false): void => {
      const start = from + dir * part.gap;
      const line = svgEl("line", { x1: tick.x, x2: tick.x, y1: start, y2: start + dir * part.h }, cls);
      // Inline, not attributes: the stylesheet's own stroke-width would win over an attribute.
      line.style.setProperty("stroke-width", String(part.w));
      if (part.op < 1) line.style.setProperty("stroke-opacity", String(part.op));
      // Far away a faint machine bar is solid: dashes on a short bar read as noise beside the dashed strand.
      if (faint && dir === 1 && scene.tickOpacity < 0.5) line.style.setProperty("stroke-dasharray", "none");
      g.appendChild(line);
    };
    // Faint first so a strong bar in the same stretch paints over it.
    if (tick.upFaint) half("cd-tick-up", upFrom, -1, tick.upFaint, true);
    if (tick.downFaint) half("cd-tick-down", downFrom, 1, tick.downFaint, true);
    if (tick.upStrong) half("cd-tick-up cd-tick-strong", upFrom, -1, tick.upStrong);
    if (tick.downStrong) half("cd-tick-down cd-tick-strong", downFrom, 1, tick.downStrong);
    const reach = (p?: TickHalf): number => (p ? p.h + p.gap : 0);
    const upH = Math.max(reach(tick.upFaint), reach(tick.upStrong), TICK_HALF_PX);
    const downH = Math.max(reach(tick.downFaint), reach(tick.downStrong), TICK_HALF_PX);
    const top = upFrom - upH;
    const hit = svgEl("rect", { x: tick.x - 6, y: top, width: 12, height: downFrom + downH - top }, "cd-tick-hit");
    hover(hit, env, () => (single || !env.groupText ? env.tickText(tick.hash) : env.groupText(tick.hashes)));
    g.appendChild(hit);
    if (single && env.isWorktreeTip(tick.hash)) {
      const side = 8;
      const cx = tick.x + 9;
      const cy = upFrom - h + 3;
      g.appendChild(
        svgEl("rect", { x: cx - side / 2, y: cy - side / 2, width: side, height: side, transform: `rotate(45 ${cx} ${cy})` }, "cd-tick-worktree")
      );
    }
    const status = single ? env.status(tick.hash) : undefined;
    if (status?.ci) g.appendChild(textAt("cd-node-ci", tick.x, downFrom + h + 12, status.ci));
    if (status?.pr !== undefined) g.appendChild(textAt("cd-node-pr", tick.x, upFrom - h - 4,`#${status.pr}`));
    if (tick.label) {
      g.appendChild(textAt("cd-tick-label", tick.x, tick.labelUp ? upFrom - h - 18 : downFrom + h + 26, tick.label));
    }
    svg.appendChild(g);
  }

  // What fast-forwarded names probably brought in: an underline on the trunk and a dot on each commit.
  for (const estimate of scene.estimates) {
    const g = svgEl("g", {}, `cd-estimate cd-lane-${estimate.colorSlot}`);
    g.appendChild(svgEl("line", { x1: estimate.x0, x2: estimate.x1, y1: estimate.y, y2: estimate.y }, "cd-estimate-line"));
    for (const x of estimate.dots) g.appendChild(svgEl("circle", { cx: x, cy: estimate.y - 9, r: 2.5 }, "cd-estimate-dot"));
    const hit = svgEl("rect", { x: estimate.x0 - 4, y: estimate.y - 4, width: estimate.x1 - estimate.x0 + 8, height: 8 }, "cd-estimate-hit");
    hover(hit, env, () => estimate.hover);
    g.appendChild(hit);
    svg.appendChild(g);
  }

  // Fast-forwarded names: a pill over the commit each one points at, joined to it by a stem.
  for (const pill of scene.pills) {
    const g = svgEl("g", { "data-names": pill.names.join("|") }, `cd-ff cd-lane-${pill.colorSlot}`);
    g.appendChild(svgEl("line", { x1: pill.x, x2: pill.x, y1: pill.stemFrom, y2: pill.stemTo }, "cd-ff-stem"));
    g.appendChild(
      svgEl("rect", { x: pill.x - pill.width / 2, y: pill.y - pill.height / 2, width: pill.width, height: pill.height, rx: pill.height / 2 }, "cd-ff-pill")
    );
    g.appendChild(textAt("cd-ff-text", pill.x, pill.y + 4, pill.text));
    hover(g, env, () => pill.hover);
    svg.appendChild(g);
  }

  if (scene.hiddenRows > 0) {
    const note = textAt("cd-focus-note", scene.left + 8, scene.bottom + 14, `+ ${scene.hiddenRows} more branch${scene.hiddenRows === 1 ? "" : "es"}`);
    note.setAttribute("text-anchor", "start");
    svg.appendChild(note);
  }

  if (scene.newestLine) {
    const { x, label, hover: words } = scene.newestLine;
    const g = svgEl("g", {}, "cd-newest-line");
    g.appendChild(svgEl("line", { x1: x, x2: x, y1: scene.top - 4, y2: scene.bottom }));
    const nearRightEdge = x > scene.right - 180;
    const text = textAt("cd-newest-label", x + (nearRightEdge ? -6 : 6), scene.top - 8, label);
    text.setAttribute("text-anchor", nearRightEdge ? "end" : "start");
    g.appendChild(text);
    const hit = svgEl("rect", { x: x - 6, y: scene.top - 20, width: 12, height: scene.bottom - scene.top + 20 }, "cd-newest-hit");
    hover(hit, env, () => words);
    g.appendChild(hit);
    svg.appendChild(g);
  }

  const hairline = svgEl("line", { x1: 0, x2: 0, y1: scene.top, y2: scene.bottom }, "cd-hairline");
  hairline.style.setProperty("display", "none");
  svg.appendChild(hairline);
}

// Clip path ids are document-wide: two repo views open at once must not share one, or a strand
// would be clipped by the other repo's pinch ranges.
let drawSerial = 0;

function drawStrands(svg: SVGSVGElement, defs: SVGDefsElement, row: SceneRow, serial: number): void {
  for (const strand of row.strands) {
    const path = svgEl(
      "path",
      { d: strand.d, fill: "none", "data-lane": row.laneIndex, "data-name": strand.name },
      `cd-strand cd-strand-${strand.side} cd-lane-${strand.colorSlot}${row.stub ? " cd-strand-stub" : ""}${row.dim ? " cd-strand-dim" : ""}`
    );
    if (strand.solidRanges) {
      const id = `cd-solid-${serial}-${row.laneIndex}`;
      const clip = svgEl("clipPath", { id });
      for (const [a, b] of strand.solidRanges) {
        clip.appendChild(svgEl("rect", { x: a, y: row.top, width: b - a, height: row.height }));
      }
      defs.appendChild(clip);
      path.setAttribute("clip-path", `url(#${id})`);
    }
    svg.appendChild(path);
  }
  if (row.staleStub) {
    const s = row.staleStub;
    svg.appendChild(
      svgEl(
        "path",
        { d: `M ${s.x0} ${s.y} L ${s.x1} ${s.y}`, fill: "none", "data-lane": row.laneIndex, "data-name": s.name },
        `cd-strand cd-strand-machine cd-strand-stale cd-lane-${s.colorSlot}`
      )
    );
  }
}

/** Makes a thin vertical line follow the pointer across every track, so what else happened then can be read. Once per svg. */
export function wireHairline(svg: SVGSVGElement): void {
  const wired = svg as SVGSVGElement & { _cdHairlineWired?: boolean };
  if (wired._cdHairlineWired) return;
  wired._cdHairlineWired = true;
  svg.addEventListener("mousemove", (event) => {
    const line = svg.querySelector<SVGLineElement>("line.cd-hairline");
    if (!line) return;
    const x = ((event as MouseEvent).clientX - svg.getBoundingClientRect().left) / svgUserScale(svg); // magnified: screen px -> drawing units
    line.setAttribute("x1", String(x));
    line.setAttribute("x2", String(x));
    // "inline", not removeProperty: happy-dom ignores a later display assignment once the property was cleared.
    line.style.setProperty("display", "inline");
  });
  svg.addEventListener("mouseleave", () => {
    const line = svg.querySelector<SVGLineElement>("line.cd-hairline");
    if (line) line.style.setProperty("display", "none");
  });
}
