import { describe, it, expect } from "vitest";
import { gasAppColors, LEGACY_COLOR, APP_PALETTE } from "../../src/gas/gas-colors";
import type { GasLive } from "../../src/gas/types";

const p = (name: string, legacy?: boolean) => ({ name, deployments: [], totalVersions: 0, ...(legacy ? { legacy } : {}) });
const live = (...projects: ReturnType<typeof p>[]): GasLive => ({ projects });

describe("gasAppColors", () => {
  it("gives each app its own colour, in project order", () => {
    const m = gasAppColors(live(p("fan"), p("parent"), p("staff")));
    expect(m.get("fan")).toBe(APP_PALETTE[0]);
    expect(m.get("parent")).toBe(APP_PALETTE[1]);
    expect(new Set([m.get("fan"), m.get("parent"), m.get("staff")]).size).toBe(3);
  });
  it("gives the legacy script grey and does not use up a palette colour on it", () => {
    const m = gasAppColors(live(p("", true), p("fan")));
    expect(m.get("")).toBe(LEGACY_COLOR);
    expect(m.get("fan")).toBe(APP_PALETTE[0]);
  });
  it("never uses the status colours (green, amber, red)", () => {
    expect(APP_PALETTE.join(" ")).not.toMatch(/green|orange|red/i);
    expect(APP_PALETTE).not.toContain(LEGACY_COLOR);
  });
  it("cycles the palette for more apps than colours", () => {
    const names = Array.from({ length: APP_PALETTE.length + 1 }, (_, i) => `a${i}`);
    const m = gasAppColors(live(...names.map((n) => p(n))));
    expect(m.get(`a${APP_PALETTE.length}`)).toBe(APP_PALETTE[0]);
  });
  it("is empty without a result", () => {
    expect(gasAppColors(undefined).size).toBe(0);
  });
});
