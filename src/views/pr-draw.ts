import { PR_BADGE_HEIGHT_PX, PR_RING_RADIUS_PX, type PrMarker } from "../graph/pr-markers";

const SVG_NS = "http://www.w3.org/2000/svg";
const HALF_H = PR_BADGE_HEIGHT_PX / 2;
const TEXT_PAD_PX = 8;
const NUM_GAP_PX = 5;
const CI_RING_PX = 7;
const DRAG_PX = 3; // a press that moves further than this was a pan, not a click

/** The PR pinned open (a marker id), kept by the caller so it survives the graph being redrawn. */
export interface PrUi {
  pinned: string | null;
}
export interface PrEnv {
  hover: { show(event: MouseEvent, text: string): void; hide(): void };
  openUrl: (url: string) => void;
  /** Every marker id the repo has, drawn or not, so a pin survives its badge scrolling out of view. Defaults to the drawn ones. */
  known?: string[];
}

function el(parent: Element, tag: string, attrs: Record<string, string | number> = {}, className?: string): SVGElement {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) e.setAttribute(name, String(value));
  if (className) e.setAttribute("class", className);
  parent.appendChild(e);
  return e as SVGElement;
}

type Wired = SVGSVGElement & { _cdPr?: { ui: PrUi; paint: () => void }; _cdPrWired?: boolean };

/** Escape and a click on empty graph close the pin. Listeners go on once; each draw swaps in its own paint. */
function wireDismiss(svg: Wired): void {
  if (svg._cdPrWired) return;
  svg._cdPrWired = true;
  let downX = NaN;
  let downY = NaN;
  const dismiss = (): void => {
    const live = svg._cdPr;
    if (!live || live.ui.pinned === null) return;
    live.ui.pinned = null;
    live.paint();
  };
  svg.addEventListener("keydown", (e) => {
    if ((e as KeyboardEvent).key === "Escape") dismiss();
  });
  svg.addEventListener("mousedown", (e) => {
    downX = (e as MouseEvent).clientX;
    downY = (e as MouseEvent).clientY;
  });
  svg.addEventListener("click", (e) => {
    const { clientX, clientY } = e as MouseEvent;
    const dragged = Math.abs(clientX - downX) > DRAG_PX || Math.abs(clientY - downY) > DRAG_PX; // the click that ends a pan is not a dismiss
    downX = NaN;
    downY = NaN;
    const target = e.target as Element | null;
    if (!dragged && !target?.closest?.(".cd-pr-badge")) dismiss();
  });
}

/**
 * A purple pill after the tip of each branch that has an open PR: its number and the branch it merges into.
 * Pointing at it draws a dashed line to a ring on the target's line; clicking (or Enter) keeps that open, and
 * clicking the number of an open one goes to the PR.
 */
export function drawPrMarks(svg: SVGSVGElement, markers: PrMarker[], ui: PrUi, env: PrEnv): void {
  Array.from(svg.children).find((child) => child.classList.contains("cd-pr-marks"))?.remove();
  const known = env.known ?? markers.map((m) => m.id);
  if (ui.pinned !== null && !known.includes(ui.pinned)) ui.pinned = null;
  if (markers.length === 0) return;
  const group = el(svg, "g", {}, "cd-pr-marks");
  let hovered: string | null = null;

  function paint(refocus?: string): void {
    group.replaceChildren();
    for (const marker of markers) paintOne(marker);
    if (refocus) {
      const wrap = Array.from(group.querySelectorAll("g.cd-pr")).find((g) => g.getAttribute("data-pr") === refocus);
      const badge = wrap ? Array.from(wrap.children).find((child) => child.classList.contains("cd-pr-badge")) : undefined;
      (badge as unknown as { focus?: () => void } | undefined)?.focus?.();
    }
  }

  function setHover(id: string | null): void {
    if (id === hovered) return;
    hovered = id;
    paint();
  }

  function toggle(id: string): void {
    ui.pinned = ui.pinned === id ? null : id;
    paint(id);
  }

  function paintOne(marker: PrMarker): void {
    const wrap = el(group, "g", { "data-pr": marker.id }, "cd-pr");
    const open = ui.pinned === marker.id || hovered === marker.id;
    if (open && marker.target) paintLink(wrap, marker);
    paintBadge(wrap, marker);
  }

  function paintLink(parent: Element, m: PrMarker): void {
    if (!m.target) return;
    const dir = m.target.y < m.badgeY ? -1 : 1;
    const x0 = m.badgeX + m.width / 2;
    const y0 = m.badgeY + dir * HALF_H;
    const y1 = m.target.y - dir * PR_RING_RADIUS_PX;
    const mid = (y0 + y1) / 2;
    el(parent, "path", { d: `M ${x0} ${y0} C ${x0} ${mid}, ${m.target.x} ${mid}, ${m.target.x} ${y1}` }, "cd-pr-link");
    el(parent, "circle", { cx: m.target.x, cy: m.target.y, r: PR_RING_RADIUS_PX }, "cd-pr-ring");
  }

  function paintBadge(parent: Element, m: PrMarker): void {
    const pinned = ui.pinned === m.id;
    const g = el(
      parent,
      "g",
      { role: "button", tabindex: 0, "aria-label": `${m.tooltip}. Press Enter to keep it open.`, "aria-pressed": String(pinned) },
      "cd-pr-badge"
    );
    el(g, "circle", { cx: m.tipX, cy: m.rowY, r: CI_RING_PX }, `cd-pr-ci cd-pr-ci-${m.ci}`);
    el(g, "rect", { x: m.badgeX, y: m.badgeY - HALF_H, width: m.width, height: PR_BADGE_HEIGHT_PX, rx: HALF_H }, "cd-pr-pill");
    const num = el(g, "text", { x: m.badgeX + TEXT_PAD_PX, y: m.badgeY + 4, "text-anchor": "start" }, "cd-pr-num");
    num.textContent = m.numText;
    const target = el(g, "text", { x: m.badgeX + TEXT_PAD_PX + m.numWidth + NUM_GAP_PX, y: m.badgeY + 4, "text-anchor": "start" }, "cd-pr-target");
    target.textContent = m.targetText;
    g.addEventListener("mouseenter", () => setHover(m.id));
    g.addEventListener("mouseleave", () => setHover(null));
    for (const type of ["mouseenter", "mousemove"]) g.addEventListener(type, (e) => env.hover.show(e as MouseEvent, m.tooltip));
    g.addEventListener("mouseleave", () => env.hover.hide());
    g.addEventListener("click", (e) => {
      const onNumber = (e.target as Element | null)?.classList?.contains("cd-pr-num");
      if (pinned && onNumber && m.pr.url) {
        env.openUrl(m.pr.url);
        return;
      }
      toggle(m.id);
    });
    g.addEventListener("keydown", (e) => {
      const k = (e as KeyboardEvent).key;
      if (k !== "Enter" && k !== " ") return;
      e.preventDefault();
      e.stopPropagation();
      toggle(m.id);
    });
  }

  const wired = svg as Wired;
  wired._cdPr = { ui, paint: () => paint() };
  wireDismiss(wired);
  paint();
}
