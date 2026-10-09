import { describe, it, expect } from "vitest";
import { createLoadingBar } from "../../src/views/loading-bar";

describe("createLoadingBar", () => {
  it("is appended to the parent, hidden at first, and exposes progressbar semantics", () => {
    const parent = document.createElement("div");
    createLoadingBar(parent);
    const bar = parent.querySelector(".cd-loading-bar") as HTMLElement;
    expect(bar).not.toBeNull();
    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.classList.contains("cd-loading-on")).toBe(false);
  });

  it("setLoading toggles the active class and aria-busy", () => {
    const parent = document.createElement("div");
    const { setLoading } = createLoadingBar(parent);
    const bar = parent.querySelector(".cd-loading-bar") as HTMLElement;
    setLoading(true);
    expect(bar.classList.contains("cd-loading-on")).toBe(true);
    expect(bar.getAttribute("aria-busy")).toBe("true");
    setLoading(false);
    expect(bar.classList.contains("cd-loading-on")).toBe(false);
    expect(bar.getAttribute("aria-busy")).toBe("false");
  });
});
