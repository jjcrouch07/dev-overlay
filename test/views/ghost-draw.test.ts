import { describe, it, expect, vi } from "vitest";
import { drawGhosts, type GhostUi } from "../../src/views/ghost-draw";
import type { GhostMarker } from "../../src/graph/ghost-scene";
import { GHOST_LIFT_PX } from "../../src/graph/ghost-scene";
import type { GhostBranch } from "../../src/graph/ghost-branches";

const NS = "http://www.w3.org/2000/svg";
const DAY = 86_400_000;
const T0 = Date.parse("2026-10-01T00:00:00Z");
const xOfMs = (ms: number) => 100 + ((ms - T0) / DAY) * 50;

const branch = (over: Partial<GhostBranch> = {}): GhostBranch => ({
  mergeHash: "M",
  mergedAt: "2026-10-05T00:00:00Z",
  mergeMessage: "Merge feature/x: add x",
  name: "feature/x",
  commits: [
    { hash: "f1", authorDate: "2026-10-02T00:00:00Z", message: "f1 msg", authorName: "Pat" },
    { hash: "f2", authorDate: "2026-10-03T00:00:00Z", message: "f2 msg", authorName: "Sam" },
  ],
  tipHash: "f2",
  fork: { hash: "m1", authorDate: "2026-10-01T00:00:00Z", message: "m1 msg" },
  nested: [],
  ...over,
});
const markerOf = (g: GhostBranch, x = 300, y = 60): GhostMarker => ({
  id: g.mergeHash, x, inView: true, y, rowY: y, rowId: "main", name: g.name, commitCount: g.commits.length, colorSlot: 3, tooltip: `${g.name} tip`, ghost: g,
});
const newSvg = () => document.createElementNS(NS, "svg") as SVGSVGElement;
const hover = () => ({ show: vi.fn(), hide: vi.fn() });
const envOf = (over = {}) => ({ hover: hover(), window: { left: 100, right: 700, xOfMs }, ...over });
const fire = (el: Element, type: string, init: object = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: type === "click", ...init }));
const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
const wrap = (svg: SVGSVGElement, id: string) => svg.querySelector(`g.cd-ghost[data-ghost="${id}"]`)!;
const markerEl = (svg: SVGSVGElement, id: string) => Array.from(wrap(svg, id).children).find((child) => child.classList.contains("cd-ghost-marker"))!;
const strands = (svg: SVGSVGElement) => svg.querySelectorAll("g.cd-ghost-strand");
const ui = (pinned: string[] = []): GhostUi => ({ pinned });

describe("drawGhosts at rest", () => {
  it("draws a focusable square on the merge commit and no strand", () => {
    const svg = newSvg();
    drawGhosts(svg, [markerOf(branch())], ui(), envOf());
    const m = markerEl(svg, "M");
    expect(m.getAttribute("role")).toBe("button");
    expect(m.getAttribute("tabindex")).toBe("0");
    expect(m.getAttribute("aria-label")).toContain("feature/x");
    const square = m.querySelector("rect.cd-ghost-square")!;
    expect(Number(square.getAttribute("x")) + 6).toBe(300);
    expect(Number(square.getAttribute("y"))).toBeLessThan(60);
    expect(wrap(svg, "M").classList.contains("cd-lane-3")).toBe(true);
    expect(strands(svg)).toHaveLength(0);
  });

  it("draws nothing at all when there are no markers", () => {
    const svg = newSvg();
    drawGhosts(svg, [], ui(["M"]), envOf());
    expect(svg.querySelector("g.cd-ghost-marks")).toBeNull();
  });

  it("shows the tooltip when the marker is pointed at, and hides it on leaving", () => {
    const svg = newSvg();
    const env = envOf();
    drawGhosts(svg, [markerOf(branch())], ui(), env);
    fire(markerEl(svg, "M"), "mouseenter");
    expect(env.hover.show).toHaveBeenCalledWith(expect.anything(), "feature/x tip");
    fire(markerEl(svg, "M"), "mouseleave");
    expect(env.hover.hide).toHaveBeenCalled();
  });
});

describe("hover preview", () => {
  it("draws the branch above the marker while pointed at, and removes it on leaving", () => {
    const svg = newSvg();
    drawGhosts(svg, [markerOf(branch())], ui(), envOf());
    fire(wrap(svg, "M"), "mouseenter");
    expect(strands(svg)).toHaveLength(1);
    const line = svg.querySelector("line.cd-ghost-line")!;
    expect(Number(line.getAttribute("y1"))).toBe(60 - GHOST_LIFT_PX);
    expect(Number(line.getAttribute("x1"))).toBe(150); // its first commit
    expect(Number(line.getAttribute("x2"))).toBe(300);
    const wait = svg.querySelector("line.cd-ghost-wait")!; // the stretch between the fork commit and that first commit
    expect([wait.getAttribute("x1"), wait.getAttribute("x2")]).toEqual(["100", "150"]);
    expect(svg.querySelectorAll("line.cd-ghost-tick")).toHaveLength(2);
    expect(svg.querySelector("text.cd-ghost-label")!.textContent).toBe("feature/x · deleted");
    fire(wrap(svg, "M"), "mouseleave");
    expect(strands(svg)).toHaveLength(0);
  });
});

describe("pinning", () => {
  it("keeps the branch open after the pointer leaves, and a second click closes it", () => {
    const svg = newSvg();
    const state = ui();
    drawGhosts(svg, [markerOf(branch())], state, envOf());
    fire(markerEl(svg, "M"), "click");
    expect(state.pinned).toEqual(["M"]);
    fire(wrap(svg, "M"), "mouseleave");
    expect(strands(svg)).toHaveLength(1);
    fire(markerEl(svg, "M"), "click");
    expect(state.pinned).toEqual([]);
    expect(strands(svg)).toHaveLength(0);
  });

  it("opens a pinned ghost straight away on a fresh draw, so a refresh keeps it", () => {
    const svg = newSvg();
    drawGhosts(svg, [markerOf(branch())], ui(["M"]), envOf());
    expect(strands(svg)).toHaveLength(1);
    expect(markerEl(svg, "M").getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps a pinned strand running across the window when its merge is scrolled off to the right, with no square or merge leg", () => {
    const svg = newSvg();
    const off = { ...markerOf(branch(), 900), inView: false };
    drawGhosts(svg, [off], ui(["M"]), envOf());
    expect(strands(svg)).toHaveLength(1);
    expect(svg.querySelector("rect.cd-ghost-square")).toBeNull();
    expect(svg.querySelector('line[data-leg="merge"]')).toBeNull();
    const line = svg.querySelector("line.cd-ghost-line")!;
    expect(Number(line.getAttribute("x2"))).toBe(700);
  });

  it("draws nothing for an off-screen merge that is not pinned", () => {
    const svg = newSvg();
    drawGhosts(svg, [{ ...markerOf(branch(), 900), inView: false }], ui(), envOf());
    expect(strands(svg)).toHaveLength(0);
    expect(svg.querySelector("rect.cd-ghost-square")).toBeNull();
  });

  it("drops a pin whose branch is no longer a ghost", () => {
    const svg = newSvg();
    const state = ui(["gone"]);
    drawGhosts(svg, [markerOf(branch())], state, envOf());
    expect(state.pinned).toEqual([]);
    expect(strands(svg)).toHaveLength(0);
  });

  it("pins with Enter and Space", () => {
    const svg = newSvg();
    const state = ui();
    drawGhosts(svg, [markerOf(branch())], state, envOf());
    key(markerEl(svg, "M"), "Enter");
    expect(state.pinned).toEqual(["M"]);
    key(markerEl(svg, "M"), " ");
    expect(state.pinned).toEqual([]);
  });

  it("unpins on Escape and on a click on empty graph, but not on a click on a marker", () => {
    const svg = newSvg();
    const state = ui(["M"]);
    drawGhosts(svg, [markerOf(branch())], state, envOf());
    key(svg, "Escape");
    expect(state.pinned).toEqual([]);
    expect(strands(svg)).toHaveLength(0);

    state.pinned = ["M"];
    drawGhosts(svg, [markerOf(branch())], state, envOf());
    fire(svg, "click");
    expect(state.pinned).toEqual([]);

    drawGhosts(svg, [markerOf(branch())], state, envOf());
    fire(markerEl(svg, "M"), "click");
    expect(state.pinned).toEqual(["M"]);
  });
});

describe("clipping", () => {
  it("starts at the left edge with no fork leg when the fork is left of the window", () => {
    const svg = newSvg();
    drawGhosts(svg, [markerOf(branch())], ui(["M"]), envOf({ window: { left: 160, right: 700, xOfMs } }));
    const line = svg.querySelector("line.cd-ghost-line")!;
    expect(Number(line.getAttribute("x1"))).toBe(160);
    expect(svg.querySelector("line.cd-ghost-leg[data-leg='fork']")).toBeNull();
    expect(svg.querySelector("line.cd-ghost-leg[data-leg='merge']")).not.toBeNull();
    for (const el of svg.querySelectorAll("g.cd-ghost-strand line")) {
      expect(Number(el.getAttribute("x1"))).toBeGreaterThanOrEqual(160);
      expect(Number(el.getAttribute("x2"))).toBeGreaterThanOrEqual(160);
    }
  });
});

describe("nested ghosts", () => {
  const inner = branch({ mergeHash: "MF", name: "feature/y", mergedAt: "2026-10-03T00:00:00Z", commits: [{ hash: "y1", authorDate: "2026-10-02T12:00:00Z", message: "y1 msg" }] });
  const outer = branch({ mergeHash: "MD", name: "dev", nested: [inner] });

  it("shows the inner marker on the open strand, and opens one level per interaction", () => {
    const svg = newSvg();
    const state = ui();
    drawGhosts(svg, [markerOf(outer)], state, envOf());
    expect(wrap(svg, "MF")).toBeNull();
    fire(markerEl(svg, "MD"), "click");
    expect(wrap(svg, "MF")).not.toBeNull();
    expect(strands(svg)).toHaveLength(1); // only the outer level is open
    fire(markerEl(svg, "MF"), "click");
    expect(state.pinned).toEqual(["MD", "MF"]);
    expect(strands(svg)).toHaveLength(2);
    const ys = [...svg.querySelectorAll("line.cd-ghost-line")].map((l) => Number(l.getAttribute("y1")));
    expect(ys).toEqual([60 - GHOST_LIFT_PX, 60 - 2 * GHOST_LIFT_PX]);
  });

  it("hovering the inner marker previews it without pinning, and leaving it keeps the outer open", () => {
    const svg = newSvg();
    drawGhosts(svg, [markerOf(outer)], ui(["MD"]), envOf());
    fire(wrap(svg, "MF"), "mouseenter");
    expect(strands(svg)).toHaveLength(2);
    fire(wrap(svg, "MF"), "mouseleave");
    expect(strands(svg)).toHaveLength(1);
  });

  it("closes every level when the outer marker is clicked while open", () => {
    const svg = newSvg();
    const state = ui(["MD", "MF"]);
    drawGhosts(svg, [markerOf(outer)], state, envOf());
    fire(markerEl(svg, "MD"), "click");
    expect(state.pinned).toEqual([]);
    expect(strands(svg)).toHaveLength(0);
  });
});

describe("a marker lifted above a live-version dot", () => {
  it("draws the fork leg from the row, and the strand one lift above the marker", () => {
    const svg = newSvg();
    drawGhosts(svg, [{ ...markerOf(branch(), 300, 38), rowY: 60 }], ui(["M"]), envOf());
    expect(Number(svg.querySelector("line.cd-ghost-leg[data-leg='fork']")!.getAttribute("y1"))).toBe(60);
    expect(Number(svg.querySelector("line.cd-ghost-line")!.getAttribute("y1"))).toBe(38 - GHOST_LIFT_PX);
  });
});

describe("keyboard focus after a click", () => {
  it("puts focus back on the marker, so Escape still reaches the graph", () => {
    const focused: Element[] = [];
    const original = Object.getOwnPropertyDescriptor(SVGElement.prototype, "focus");
    Object.defineProperty(SVGElement.prototype, "focus", { configurable: true, value(this: Element) { focused.push(this); } });
    try {
      const svg = newSvg();
      drawGhosts(svg, [markerOf(branch())], ui(), envOf());
      fire(markerEl(svg, "M"), "click");
      expect(focused[focused.length - 1]?.classList.contains("cd-ghost-marker")).toBe(true);
    } finally {
      if (original) Object.defineProperty(SVGElement.prototype, "focus", original);
      else delete (SVGElement.prototype as unknown as { focus?: unknown }).focus;
    }
  });
});

describe("dragging the timeline", () => {
  it("keeps the pin when the click that ends a drag lands on empty graph", () => {
    const svg = newSvg();
    const state = ui(["M"]);
    drawGhosts(svg, [markerOf(branch())], state, envOf());
    fire(svg, "mousedown", { clientX: 100, clientY: 50 });
    fire(svg, "click", { clientX: 190, clientY: 50 });
    expect(state.pinned).toEqual(["M"]);
    fire(svg, "mousedown", { clientX: 100, clientY: 50 });
    fire(svg, "click", { clientX: 101, clientY: 50 });
    expect(state.pinned).toEqual([]);
  });
});

describe("pins and the visible window", () => {
  it("keeps a pin while its merge is scrolled out of view, and drops it once the branch is no longer a ghost", () => {
    const svg = newSvg();
    const state = ui(["M"]);
    drawGhosts(svg, [], state, envOf({ ghosts: [branch()] }));
    expect(state.pinned).toEqual(["M"]);
    drawGhosts(svg, [], state, envOf({ ghosts: [] }));
    expect(state.pinned).toEqual([]);
  });
});

describe("the strand's commits and label", () => {
  it("shows a commit's message and author when its tick is pointed at", () => {
    const svg = newSvg();
    const env = envOf();
    drawGhosts(svg, [markerOf(branch())], ui(["M"]), env);
    const hits = svg.querySelectorAll("rect.cd-ghost-tick-hit");
    expect(hits).toHaveLength(2);
    fire(hits[0], "mouseenter");
    expect(env.hover.show).toHaveBeenCalledWith(expect.anything(), expect.stringMatching(/^f1 · f1 msg · Pat · /));
    fire(hits[0], "mouseleave");
    expect(env.hover.hide).toHaveBeenCalled();
  });

  it("anchors the label at the merge end of a long strand", () => {
    const svg = newSvg();
    drawGhosts(svg, [markerOf(branch())], ui(["M"]), envOf());
    const label = svg.querySelector("text.cd-ghost-label")!;
    expect(label.getAttribute("text-anchor")).toBe("end");
    expect(Number(label.getAttribute("x"))).toBe(288);
  });
});
