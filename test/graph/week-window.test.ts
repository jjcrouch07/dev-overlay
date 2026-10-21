import { describe, it, expect } from "vitest";
import { dayRangeFor, weekRangeFor, lastCommitWeek, defaultWeek } from "../../src/graph/week-window";

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();

describe("weekRangeFor", () => {
  it("runs Monday 00:00 to the next Monday 00:00, local time", () => {
    const w = weekRangeFor(at(2026, 10, 20)); // a Tuesday
    expect(w.startMs).toBe(at(2026, 10, 19, 0));
    expect(w.endMs).toBe(at(2026, 10, 26, 0));
  });
  it("puts Sunday night in the week that began the Monday before", () => {
    expect(weekRangeFor(at(2026, 10, 25, 23)).startMs).toBe(at(2026, 10, 19, 0));
  });
  it("puts Monday 00:00 sharp in the new week", () => {
    expect(weekRangeFor(at(2026, 10, 26, 0)).startMs).toBe(at(2026, 10, 26, 0));
  });
});

describe("defaultWeek", () => {
  const now = at(2026, 10, 20);
  it("is this week when it has a commit", () => {
    expect(defaultWeek([at(2026, 10, 19, 9), at(2026, 9, 1)], now)).toEqual(weekRangeFor(now));
  });
  it("is the week of the newest commit when this week is empty", () => {
    expect(defaultWeek([at(2026, 9, 1), at(2026, 9, 10)], now)).toEqual(weekRangeFor(at(2026, 9, 10)));
  });
  it("is null with no commits", () => {
    expect(defaultWeek([], now)).toBeNull();
  });
});

describe("lastCommitWeek", () => {
  it("is the week of the newest commit, even when this week has one", () => {
    expect(lastCommitWeek([at(2026, 9, 1), at(2026, 10, 20)])).toEqual(weekRangeFor(at(2026, 10, 20)));
  });
  it("is null with no commits", () => {
    expect(lastCommitWeek([])).toBeNull();
  });
});

describe("dayRangeFor", () => {
  it("runs midnight to the next midnight, local time", () => {
    const d = dayRangeFor(at(2026, 10, 20, 15));
    expect(d.startMs).toBe(at(2026, 10, 20, 0));
    expect(d.endMs).toBe(at(2026, 10, 21, 0));
  });
});
