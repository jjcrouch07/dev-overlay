import { describe, it, expect } from "vitest";
import { DEFAULT_SETTINGS } from "../src/settings";

describe("DEFAULT_SETTINGS", () => {
  it("has an empty clasp path (auto-detect) and an empty Apps Script cache", () => {
    expect(DEFAULT_SETTINGS.claspPath).toBe("");
    expect(DEFAULT_SETTINGS.gasCache).toEqual({});
  });

  it("has an empty gh path (auto-detect)", () => {
    expect(DEFAULT_SETTINGS.ghPath).toBe("");
    expect(DEFAULT_SETTINGS.glabPath).toBe("");
  });
});
