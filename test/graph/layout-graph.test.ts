// test/graph/layout-graph.test.ts
import { describe, it, expect } from "vitest";
import { layoutGraph } from "../../src/graph/layout-graph";
import type { CommitGraph } from "../../src/types";

describe("layoutGraph", () => {
  it("places lane 0 on the baseline, odd lanes above it, even lanes below it", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        { hash: "a", message: "", authorDate: "", lane: 0, x: 0, isMerge: false },
        { hash: "b", message: "", authorDate: "", lane: 1, x: 0, isMerge: false },
        { hash: "c", message: "", authorDate: "", lane: 2, x: 0, isMerge: false },
      ],
    };
    const laid = layoutGraph(graph);
    const baseline = laid.find((c) => c.hash === "a")!.py;
    expect(laid.find((c) => c.hash === "b")!.py).toBeLessThan(baseline);
    expect(laid.find((c) => c.hash === "c")!.py).toBeGreaterThan(baseline);
  });

  it("spaces commits within a lane left to right by their x index", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        { hash: "a", message: "", authorDate: "", lane: 0, x: 0, isMerge: false },
        { hash: "b", message: "", authorDate: "", lane: 0, x: 1, isMerge: false },
      ],
    };
    const laid = layoutGraph(graph);
    const a = laid.find((c) => c.hash === "a")!;
    const b = laid.find((c) => c.hash === "b")!;
    expect(b.px).toBeGreaterThan(a.px);
  });
});
