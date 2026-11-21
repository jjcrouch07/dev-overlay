import { describe, it, expect } from "vitest";
import { wheelAction } from "../../src/views/wheel";

const ev = (o: Partial<{ deltaX: number; deltaY: number; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }> = {}) => ({
  deltaX: 0, deltaY: 0, shiftKey: false, ctrlKey: false, metaKey: false, ...o,
});

describe("wheelAction", () => {
  it("Cmd + wheel magnifies, whether or not the drawing is already magnified", () => {
    expect(wheelAction(ev({ metaKey: true, deltaY: -100 }), false)).toBe("magnify");
    expect(wheelAction(ev({ metaKey: true, deltaY: -100 }), true)).toBe("magnify");
  });

  it("Ctrl + wheel (a trackpad pinch) zooms time, even with Cmd also held", () => {
    expect(wheelAction(ev({ ctrlKey: true, deltaY: -10 }), false)).toBe("zoom");
    expect(wheelAction(ev({ ctrlKey: true, metaKey: true, deltaY: -10 }), false)).toBe("zoom");
  });

  it("while magnified, a plain wheel scrolls the canvas", () => {
    expect(wheelAction(ev({ deltaY: 100 }), true)).toBe("scrollCanvas");
  });

  it("a horizontal swipe pans time", () => {
    expect(wheelAction(ev({ deltaX: 120, deltaY: 5 }), false)).toBe("panTime");
  });

  it("Shift + wheel pans time, even when the browser reports it as deltaY", () => {
    expect(wheelAction(ev({ shiftKey: true, deltaY: 100 }), false)).toBe("panTime");
  });

  it("a plain vertical wheel is left to the browser, so the page scrolls", () => {
    expect(wheelAction(ev({ deltaX: 5, deltaY: 120 }), false)).toBe("native");
    expect(wheelAction(ev({ deltaY: 100 }), false)).toBe("native");
  });

  it("a diagonal swipe with equal deltas, or no movement, is left to the browser", () => {
    expect(wheelAction(ev({ deltaX: 50, deltaY: 50 }), false)).toBe("native");
    expect(wheelAction(ev(), false)).toBe("native");
  });
});
