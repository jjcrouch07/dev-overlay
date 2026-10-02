import { describe, it, expect } from "vitest";
import {
  pinchZones,
  strandPath,
  solidClipRanges,
  forkPath,
  mergePath,
  tickOpacityFor,
} from "../../src/graph/track-geometry";

describe("pinchZones", () => {
  it("makes a zone 9px either side of an attach point inside the span", () => {
    expect(pinchZones([110], [100, 200])).toEqual([{ start: 101, end: 119, first: 110, last: 110, centers: [110] }]);
  });

  it("joins attach points closer together than twice the pinch width into one stretch", () => {
    const zones = pinchZones([100, 112], [0, 1000]);
    expect(zones).toHaveLength(1);
    expect(zones[0]).toMatchObject({ start: 91, end: 121, first: 100, last: 112, centers: [100, 112] });
  });

  it("keeps attach points 18px or more apart as separate zones", () => {
    expect(pinchZones([100, 118], [0, 1000])).toHaveLength(2);
  });

  it("ignores attach points at or beyond the ends of the stretch where both strands exist", () => {
    expect(pinchZones([100, 200], [100, 200])).toEqual([]);
    expect(pinchZones([50, 500], [100, 200])).toEqual([]);
  });

  it("clips a zone to the stretch", () => {
    const [zone] = pinchZones([104], [100, 200]);
    expect(zone.start).toBe(100);
    expect(zone.end).toBe(113);
  });

  it("makes no zones when the stretch is too short to pinch", () => {
    expect(pinchZones([100], [100, 101])).toEqual([]);
  });
});

describe("strandPath", () => {
  it("is a straight line without zones", () => {
    expect(strandPath(10, 90, 46, 50, [])).toBe("M 10 46 L 90 46");
  });

  it("tapers to the row centre at an attach point and opens again", () => {
    const d = strandPath(100, 200, 46, 50, pinchZones([150], [100, 200]));
    expect(d.startsWith("M 100 46 L 141 46 C ")).toBe(true);
    expect(d).toContain("150 50"); // reaches the row centre at the attach point
    expect(d.endsWith("L 200 46")).toBe(true);
  });

  it("never emits NaN", () => {
    expect(strandPath(0, 0, 0, 0, [])).not.toContain("NaN");
  });
});

describe("solidClipRanges", () => {
  it("keeps the whole strand when there is nothing to hide", () => {
    expect(solidClipRanges(100, 200, [])).toEqual([[100, 200]]);
  });

  it("cuts 3px either side of each attach centre", () => {
    expect(solidClipRanges(100, 200, [150])).toEqual([
      [100, 147],
      [153, 200],
    ]);
  });

  it("merges holes that touch and drops ranges that vanish", () => {
    expect(solidClipRanges(100, 200, [102, 106])).toEqual([[109, 200]]);
    expect(solidClipRanges(100, 200, [101])).toEqual([[104, 200]]);
  });
});

describe("forkPath", () => {
  it("drops vertically at the parent x and turns into the child with a 12px corner", () => {
    expect(forkPath(110, 65, 111)).toBe("M 110 65 V 99 Q 110 111 122 111");
  });

  it("shrinks the corner when the rows are close together", () => {
    expect(forkPath(10, 0, 6)).toBe("M 10 0 V 0 Q 10 6 16 6");
  });

  it("goes upward when the child row is above the parent", () => {
    expect(forkPath(10, 100, 40)).toBe("M 10 100 V 52 Q 10 40 22 40");
  });
});

describe("mergePath", () => {
  it("runs along the child, turns at the target x and rises to the target", () => {
    expect(mergePath(115, 111, 130, 65)).toBe("M 115 111 H 118 Q 130 111 130 99 V 65");
  });

  it("does not run backwards or loop when the merge is dated before the branch's last commit", () => {
    const d = mergePath(130, 111, 115, 65);
    expect(d).toBe("M 130 111 H 127 Q 115 111 115 99 V 65");
    expect(d).not.toContain("NaN");
  });

  it("shrinks the corner when there is little horizontal room", () => {
    expect(mergePath(100, 111, 104, 65)).toBe("M 100 111 H 100 Q 104 111 104 107 V 65");
  });

  it("falls back to a plain elbow when there is no room for a corner", () => {
    expect(mergePath(100, 111, 100, 65)).toBe("M 100 111 H 100 V 65");
  });
});

describe("tickOpacityFor", () => {
  it("is 0 below 30 px/day, 1 from 60 px/day, and ramps in between", () => {
    expect(tickOpacityFor(10, false)).toBe(0);
    expect(tickOpacityFor(30, false)).toBe(0);
    expect(tickOpacityFor(45, false)).toBeCloseTo(0.5);
    expect(tickOpacityFor(60, false)).toBe(1);
    expect(tickOpacityFor(500, false)).toBe(1);
  });

  it("switches instantly at the threshold when the user prefers reduced motion", () => {
    expect(tickOpacityFor(29.9, true)).toBe(0);
    expect(tickOpacityFor(30, true)).toBe(1);
  });
});
