import { describe, it, expect } from "vitest";
import {
  smoothstep,
  zoomT,
  blendLayout,
  findZoomForCapsule,
  ZOOM_MIN,
  ZOOM_MAX,
  READABLE_GAP_PX,
} from "../../src/graph/blend-layout";
import { layoutGraph } from "../../src/graph/layout-graph";
import type { CommitGraph } from "../../src/types";

function commit(hash: string, lane: number, isoDate: string) {
  return { hash, message: hash, authorDate: isoDate, lane, x: 0, isMerge: false };
}

describe("smoothstep", () => {
  it("clamps to 0 below edge0 and 1 above edge1", () => {
    expect(smoothstep(-5, 0, 10)).toBe(0);
    expect(smoothstep(15, 0, 10)).toBe(1);
  });
  it("is 0.5 at the midpoint", () => {
    expect(smoothstep(5, 0, 10)).toBeCloseTo(0.5);
  });
  it("has a flat tangent at both ends (no jump in slope)", () => {
    const nearStart = smoothstep(0.01, 0, 10) - smoothstep(0, 0, 10);
    const linearStart = 0.01 / 10;
    expect(nearStart).toBeLessThan(linearStart); // eased, not linear, near the edge
  });
});

describe("zoomT", () => {
  it("is 0 at ZOOM_MIN and 1 at ZOOM_MAX", () => {
    expect(zoomT(ZOOM_MIN)).toBe(0);
    expect(zoomT(ZOOM_MAX)).toBe(1);
  });
});
