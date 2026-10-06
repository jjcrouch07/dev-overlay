import { describe, it, expect } from "vitest";
import { renderTrackLegend } from "../../src/views/track-legend";

function mount(hasGithub: boolean) {
  const parent = document.createElement("div");
  const handle = renderTrackLegend(parent, { hasGithub });
  return { parent, handle };
}

describe("track legend", () => {
  it("has two groups written in plain words: zoomed out and zoomed in", () => {
    const { parent } = mount(true);
    expect(parent.querySelector(".cd-legend-out")!.textContent).toContain("on GitHub");
    expect(parent.querySelector(".cd-legend-out")!.textContent).toContain("on your machine");
    expect(parent.querySelector(".cd-legend-in")!.textContent).toContain("commit is on GitHub");
  });

  it("shows only the group that matches the zoom", () => {
    const { parent, handle } = mount(true);
    handle.setZoomedIn(false);
    expect((parent.querySelector(".cd-legend-out") as HTMLElement).hidden).toBe(false);
    expect((parent.querySelector(".cd-legend-in") as HTMLElement).hidden).toBe(true);
    handle.setZoomedIn(true);
    expect((parent.querySelector(".cd-legend-out") as HTMLElement).hidden).toBe(true);
    expect((parent.querySelector(".cd-legend-in") as HTMLElement).hidden).toBe(false);
  });

  it("never mentions GitHub when there is no GitHub copy of the trunk", () => {
    const { parent } = mount(false);
    expect(parent.textContent).not.toMatch(/github/i);
    expect(parent.textContent).toContain("your machine");
  });

  it("explains the bars: strong ones are commits only on GitHub, faint ones are on both, taller is more", () => {
    const text = mount(true).parent.querySelector(".cd-legend-out")!.textContent!.toLowerCase();
    expect(text).toContain("bar up: only on github");
    expect(text).toContain("faint bars: on both");
    expect(text).toContain("taller");
  });

  it("stays short: few entries, each a short phrase, so it takes two lines and not four", () => {
    for (const hasGithub of [true, false]) {
      const items = [...mount(hasGithub).parent.querySelectorAll(".cd-legend-out .cd-legend-item")];
      expect(items.length).toBeLessThanOrEqual(9);
      for (const item of items) expect(item.textContent!.length).toBeLessThanOrEqual(40);
    }
    for (const hasGithub of [true, false]) {
      const items = [...mount(hasGithub).parent.querySelectorAll(".cd-legend-in .cd-legend-item")];
      for (const item of items) expect(item.textContent!.length).toBeLessThanOrEqual(42);
    }
  });

  it("explains faint bars without GitHub, and never mentions GitHub", () => {
    const { parent } = mount(false);
    expect(parent.querySelector(".cd-legend-out")!.textContent!.toLowerCase()).toContain("bar");
  });

  it("explains pinch, two names on one track, stub and the vertical line", () => {
    const text = mount(true).parent.querySelector(".cd-legend-out")!.textContent!;
    for (const word of ["pinch", "two names", "stub", "newest commit"]) expect(text.toLowerCase()).toContain(word);
  });
});
