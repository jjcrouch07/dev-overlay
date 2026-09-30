import { describe, it, expect } from "vitest";
import { computeTimelineTicks } from "../../src/graph/timeline-ticks";

describe("computeTimelineTicks", () => {
  it("returns an empty array for a zero or negative range", () => {
    expect(computeTimelineTicks(1000, 1000)).toEqual([]);
    expect(computeTimelineTicks(2000, 1000)).toEqual([]);
  });

  it("picks month-granularity ticks for a multi-month range, with month-name labels", () => {
    const start = Date.parse("2026-01-01T00:00:00Z");
    const end = Date.parse("2026-09-01T00:00:00Z"); // ~8 months
    const ticks = computeTimelineTicks(start, end);
    expect(ticks.length).toBeGreaterThan(0);
    expect(ticks.length).toBeLessThanOrEqual(10); // roughly targetCount, not hundreds of ticks
    for (const tick of ticks) {
      expect(tick.ms).toBeGreaterThanOrEqual(start);
      expect(tick.ms).toBeLessThanOrEqual(end);
      expect(tick.label.length).toBeGreaterThan(0);
    }
  });

  it("picks hour/minute-granularity ticks with time-of-day labels for a few-hour range", () => {
    const start = Date.parse("2026-01-01T14:00:00Z");
    const end = Date.parse("2026-01-01T17:00:00Z"); // 3 hours
    const ticks = computeTimelineTicks(start, end);
    expect(ticks.length).toBeGreaterThan(0);
    // time-of-day labels look like "2pm" or "2:30pm", not a month name
    for (const tick of ticks) {
      expect(tick.label).toMatch(/^\d{1,2}(:\d{2})?(am|pm)$/);
    }
  });

  it("marks every other tick as major, starting with the first", () => {
    const start = Date.parse("2026-01-01T00:00:00Z");
    const end = Date.parse("2026-01-05T00:00:00Z");
    const ticks = computeTimelineTicks(start, end);
    expect(ticks.length).toBeGreaterThan(2);
    ticks.forEach((tick, i) => {
      expect(tick.major).toBe(i % 2 === 0);
    });
  });

  it("never returns more than a small bound of ticks even for a huge range (no runaway loop)", () => {
    const start = Date.parse("2000-01-01T00:00:00Z");
    const end = Date.parse("2030-01-01T00:00:00Z"); // 30 years
    const ticks = computeTimelineTicks(start, end);
    expect(ticks.length).toBeLessThanOrEqual(50);
  });

  it("respects a custom targetCount", () => {
    const start = Date.parse("2026-01-01T00:00:00Z");
    const end = Date.parse("2026-01-02T00:00:00Z"); // 1 day
    const fewTicks = computeTimelineTicks(start, end, 3);
    const manyTicks = computeTimelineTicks(start, end, 20);
    expect(manyTicks.length).toBeGreaterThan(fewTicks.length);
  });
});
