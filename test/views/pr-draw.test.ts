import { describe, it, expect, vi } from "vitest";
import { drawPrMarks, type PrUi } from "../../src/views/pr-draw";
import type { PrMarker } from "../../src/graph/pr-markers";

const NS = "http://www.w3.org/2000/svg";
const marker = (over: Partial<PrMarker> = {}): PrMarker => ({
  id: "pr:42",
  pr: { number: 42, title: "Add login form", url: "https://github.com/a/b/pull/42", author: "pat", head: "feature/x", base: "dev", headHash: "h" },
  ci: "passing", tipX: 300, rowY: 154, badgeX: 310, badgeY: 154, width: 110, numText: "#42", numWidth: 20, targetText: "→ dev",
  tooltip: "#42 Add login form tip", target: { x: 450, y: 110 }, ...over,
});
const newSvg = () => document.createElementNS(NS, "svg") as SVGSVGElement;
const envOf = (over = {}) => ({ hover: { show: vi.fn(), hide: vi.fn() }, openUrl: vi.fn(), ...over });
const ui = (pinned: string | null = null): PrUi => ({ pinned });
const fire = (el: Element, type: string, init: object = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: type === "click", ...init }));
const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
const badge = (svg: SVGSVGElement, id = "pr:42") => svg.querySelector(`g.cd-pr[data-pr="${id}"] g.cd-pr-badge`)!;

describe("drawPrMarks at rest", () => {
  it("draws a focusable badge with the number, the target and a CI ring", () => {
    const svg = newSvg();
    drawPrMarks(svg, [marker()], ui(), envOf());
    const b = badge(svg);
    expect(b.getAttribute("role")).toBe("button");
    expect(b.getAttribute("tabindex")).toBe("0");
    expect(b.getAttribute("aria-label")).toContain("#42");
    expect(b.querySelector("text.cd-pr-num")!.textContent).toBe("#42");
    expect(b.querySelector("text.cd-pr-target")!.textContent).toBe("→ dev");
    expect(svg.querySelector("circle.cd-pr-ci.cd-pr-ci-passing")).not.toBeNull();
    expect(svg.querySelector("path.cd-pr-link")).toBeNull();
    expect(svg.querySelector("circle.cd-pr-ring")).toBeNull();
  });

  it("draws nothing when there are no markers", () => {
    const svg = newSvg();
    drawPrMarks(svg, [], ui("pr:42"), envOf());
    expect(svg.querySelector("g.cd-pr-marks")).toBeNull();
  });

  it("replaces its group on a redraw", () => {
    const svg = newSvg();
    drawPrMarks(svg, [marker()], ui(), envOf());
    drawPrMarks(svg, [marker()], ui(), envOf());
    expect(svg.querySelectorAll("g.cd-pr-marks")).toHaveLength(1);
  });

  it("shows the tooltip on pointing and hides it on leaving", () => {
    const svg = newSvg();
    const env = envOf();
    drawPrMarks(svg, [marker()], ui(), env);
    fire(badge(svg), "mouseenter");
    expect(env.hover.show).toHaveBeenCalledWith(expect.anything(), "#42 Add login form tip");
    fire(badge(svg), "mouseleave");
    expect(env.hover.hide).toHaveBeenCalled();
  });
});

describe("drawPrMarks preview and pin", () => {
  it("draws the dashed link and the ring while pointed at, and removes them on leaving", () => {
    const svg = newSvg();
    drawPrMarks(svg, [marker()], ui(), envOf());
    fire(badge(svg), "mouseenter");
    expect(svg.querySelector("path.cd-pr-link")).not.toBeNull();
    const ring = svg.querySelector("circle.cd-pr-ring")!;
    expect(ring.getAttribute("cx")).toBe("450");
    expect(ring.getAttribute("cy")).toBe("110");
    fire(badge(svg), "mouseleave");
    expect(svg.querySelector("path.cd-pr-link")).toBeNull();
  });

  it("draws no link or ring when the target is not drawn", () => {
    const svg = newSvg();
    drawPrMarks(svg, [marker({ target: null })], ui(), envOf());
    fire(badge(svg), "mouseenter");
    expect(svg.querySelector("path.cd-pr-link")).toBeNull();
    expect(svg.querySelector("circle.cd-pr-ring")).toBeNull();
  });

  it("pins on click and unpins on a second click", () => {
    const svg = newSvg();
    const state = ui();
    drawPrMarks(svg, [marker()], state, envOf());
    fire(badge(svg), "click");
    expect(state.pinned).toBe("pr:42");
    expect(badge(svg).getAttribute("aria-pressed")).toBe("true");
    expect(svg.querySelector("path.cd-pr-link")).not.toBeNull();
    fire(badge(svg), "click");
    expect(state.pinned).toBeNull();
  });

  it("pins with Enter and Space", () => {
    const svg = newSvg();
    const state = ui();
    drawPrMarks(svg, [marker()], state, envOf());
    key(badge(svg), "Enter");
    expect(state.pinned).toBe("pr:42");
    key(badge(svg), " ");
    expect(state.pinned).toBeNull();
  });

  it("unpins on Escape and on a click on empty graph, but not on a click that ended a pan", () => {
    const svg = newSvg();
    const state = ui("pr:42");
    drawPrMarks(svg, [marker()], state, envOf());
    key(svg, "Escape");
    expect(state.pinned).toBeNull();

    state.pinned = "pr:42";
    drawPrMarks(svg, [marker()], state, envOf());
    fire(svg, "mousedown", { clientX: 10, clientY: 10 });
    fire(svg, "click", { clientX: 40, clientY: 10 });
    expect(state.pinned).toBe("pr:42");
    fire(svg, "mousedown", { clientX: 10, clientY: 10 });
    fire(svg, "click", { clientX: 10, clientY: 10 });
    expect(state.pinned).toBeNull();
  });

  it("drops a pin whose PR is no longer open", () => {
    const svg = newSvg();
    const state = ui("pr:99");
    drawPrMarks(svg, [marker()], state, envOf());
    expect(state.pinned).toBeNull();
  });

  it("keeps a pin whose badge scrolled out of view while the PR is still known", () => {
    const svg = newSvg();
    const state = ui("pr:99");
    drawPrMarks(svg, [marker()], state, envOf({ known: ["pr:42", "pr:99"] }));
    expect(state.pinned).toBe("pr:99");
  });
});

describe("drawPrMarks opening the PR", () => {
  it("opens the PR when the number of a pinned badge is clicked", () => {
    const svg = newSvg();
    const env = envOf();
    drawPrMarks(svg, [marker()], ui("pr:42"), env);
    fire(badge(svg).querySelector("text.cd-pr-num")!, "click");
    expect(env.openUrl).toHaveBeenCalledWith("https://github.com/a/b/pull/42");
  });

  it("only pins when the number of an unpinned badge is clicked", () => {
    const svg = newSvg();
    const env = envOf();
    const state = ui();
    drawPrMarks(svg, [marker()], state, env);
    fire(badge(svg).querySelector("text.cd-pr-num")!, "click");
    expect(env.openUrl).not.toHaveBeenCalled();
    expect(state.pinned).toBe("pr:42");
  });
});
