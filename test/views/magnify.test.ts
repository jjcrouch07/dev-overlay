import { describe, it, expect } from "vitest";
import {
  MAGNIFY_MAX,
  MAGNIFY_MIN,
  magnifyFactor,
  nextMagnify,
  railTransform,
  rightColumnsTransform,
  scrollForAnchor,
  svgUserScale,
} from "../../src/views/magnify";

describe("magnifyFactor", () => {
  it("scrolling up (negative deltaY) magnifies, scrolling down shrinks", () => {
    expect(magnifyFactor(-10)).toBeGreaterThan(1);
    expect(magnifyFactor(10)).toBeLessThan(1);
    expect(magnifyFactor(0)).toBe(1);
  });
  it("a single huge wheel notch cannot jump more than 2x either way", () => {
    expect(magnifyFactor(-10000)).toBe(2);
    expect(magnifyFactor(10000)).toBe(0.5);
  });
});

describe("nextMagnify", () => {
  it("stays between 1x and 4x", () => {
    expect(nextMagnify(3.5, -10000)).toBe(MAGNIFY_MAX);
    expect(nextMagnify(1, 10000)).toBe(MAGNIFY_MIN);
  });
  it("snaps back to exactly 1x when it lands almost there", () => {
    expect(nextMagnify(1.2, 18)).toBe(1); // 1.2 * e^-0.18 = 1.002
  });
  it("multiplies the current level", () => {
    expect(nextMagnify(2, -50)).toBeGreaterThan(2);
  });
});

describe("scrollForAnchor", () => {
  it("keeps the content under the pointer where it is while the scale changes", () => {
    // pointer 100px into the view, nothing scrolled, 1x -> 2x: the point at content x=100 moves to 200,
    // so the view scrolls 100 to keep it under the pointer
    expect(scrollForAnchor(0, 100, 1, 2)).toBe(100);
  });
  it("accounts for the current scroll", () => {
    // content x = (50 + 100) / 2 = 75 at 2x; at 4x it is 300, pointer at 100 -> scroll 200
    expect(scrollForAnchor(50, 100, 2, 4)).toBe(200);
  });
  it("never scrolls below 0 when shrinking back", () => {
    expect(scrollForAnchor(10, 100, 4, 1)).toBe(0);
  });
});

describe("svgUserScale", () => {
  const fakeSvg = (width: number, viewBox: string | null) =>
    ({ getBoundingClientRect: () => ({ width }), getAttribute: () => viewBox }) as unknown as SVGSVGElement;
  it("is drawn pixels per user unit", () => {
    expect(svgUserScale(fakeSvg(800, "0 0 400 100"))).toBe(2);
  });
  it("is 1 when the svg has no layout or no viewBox", () => {
    expect(svgUserScale(fakeSvg(0, "0 0 400 100"))).toBe(1);
    expect(svgUserScale(fakeSvg(800, null))).toBe(1);
  });
});

describe("rail pinning", () => {
  it("shifts by the scroll in user units and counter-scales so the rail stays 1x", () => {
    expect(railTransform(200, 2)).toBe("translate(100 0) scale(0.5)");
    expect(railTransform(0, 1)).toBe("translate(0 0) scale(1)");
  });

});

describe("rightColumnsTransform", () => {
  it("keeps the drawing's right edge on the right edge of the view, at 1x size", () => {
    // magnify 2, scrolled 100px, 500px view, 1000-unit drawing: the edge must land at 100 + 500 = 600px
    const t = rightColumnsTransform(100, 2, 500, 1000);
    expect(t).toBe("translate(-200 0) scale(0.5)");
    const tx = -200;
    expect(2 * (tx + 1000 / 2)).toBe(600);
  });

  it("is the identity shift at 1x when the view is as wide as the drawing", () => {
    expect(rightColumnsTransform(0, 1, 800, 800)).toBe("translate(0 0) scale(1)");
  });
});
