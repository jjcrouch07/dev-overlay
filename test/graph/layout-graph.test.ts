// test/graph/layout-graph.test.ts
import { describe, it, expect } from "vitest";
import { layoutGraph, ZOOM_EXPAND_THRESHOLD, CAPSULE_WIDTH_PX } from "../../src/graph/layout-graph";
import type { CommitGraph, GraphCommit, GraphLane } from "../../src/types";
import type { LaidOutCommit, LaidOutCapsule } from "../../src/graph/layout-graph";

function commit(hash: string, lane: number, isoDate: string): GraphCommit {
  return { hash, message: hash, authorDate: isoDate, lane, x: 0, isMerge: false };
}

describe("layoutGraph", () => {
  it("places lane 0 on the baseline, odd lanes above it, even lanes below it", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("a", 0, "2026-01-01T00:00:00Z"),
        commit("b", 1, "2026-01-01T00:00:00Z"),
        commit("c", 2, "2026-01-01T00:00:00Z"),
      ],
    };
    const { expanded } = layoutGraph(graph);
    const byHash = new Map(expanded.nodes.map((n) => [(n as LaidOutCommit).hash, n]));
    const baseline = byHash.get("a")!.py;
    expect(byHash.get("b")!.py).toBeLessThan(baseline);
    expect(byHash.get("c")!.py).toBeGreaterThan(baseline);
  });

  it("spaces two commits further apart in time further apart on the x axis, up to the clamp", () => {
    const closeGraph: CommitGraph = {
      lanes: [],
      commits: [commit("a", 0, "2026-01-01T09:00:00Z"), commit("b", 0, "2026-01-01T09:01:00Z")],
    };
    const farGraph: CommitGraph = {
      lanes: [],
      commits: [commit("a", 0, "2026-01-01T09:00:00Z"), commit("b", 0, "2026-02-01T09:00:00Z")],
    };
    const closeGap =
      (layoutGraph(closeGraph).expanded.nodes[1] as LaidOutCommit).px -
      (layoutGraph(closeGraph).expanded.nodes[0] as LaidOutCommit).px;
    const farGap =
      (layoutGraph(farGraph).expanded.nodes[1] as LaidOutCommit).px -
      (layoutGraph(farGraph).expanded.nodes[0] as LaidOutCommit).px;
    expect(farGap).toBeGreaterThan(closeGap);
    expect(closeGap).toBe(40); // SPACING_MIN_PX clamp
    expect(farGap).toBe(220); // SPACING_MAX_PX clamp
  });

  it("collapses a qualifying session into one capsule in the collapsed layout, but not in expanded", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("a", 0, "2026-01-01T09:00:00Z"),
        commit("b", 0, "2026-01-01T09:05:00Z"),
        commit("c", 0, "2026-01-01T09:10:00Z"),
      ],
    };
    const { collapsed, expanded } = layoutGraph(graph);
    expect(collapsed.nodes).toHaveLength(1);
    const capsule = collapsed.nodes[0] as LaidOutCapsule;
    expect(capsule.kind).toBe("capsule");
    expect(capsule.count).toBe(3);
    expect(capsule.width).toBe(CAPSULE_WIDTH_PX);
    expect(capsule.hashes).toEqual(["a", "b", "c"]);
    expect(expanded.nodes).toHaveLength(3);
    expect(expanded.nodes.every((n) => n.kind === "commit")).toBe(true);
  });

  it("produces an identical collapsed and expanded layout when there are no sessions", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [commit("a", 0, "2026-01-01T09:00:00Z"), commit("b", 0, "2026-03-01T09:00:00Z")],
    };
    const { collapsed, expanded } = layoutGraph(graph);
    expect(collapsed).toEqual(expanded);
  });

  it("every node fits within its own layout's viewBox", () => {
    const graph: CommitGraph = {
      lanes: [],
      commits: [
        commit("a", 0, "2026-01-01T09:00:00Z"),
        commit("b", 0, "2026-01-01T09:05:00Z"),
        commit("c", 0, "2026-01-01T09:10:00Z"),
        commit("d", 0, "2026-03-01T09:00:00Z"),
      ],
    };
    const { collapsed } = layoutGraph(graph);
    const { minX, minY, width, height } = collapsed.viewBox;
    for (const node of collapsed.nodes) {
      const rightEdge = node.kind === "capsule" ? node.px + node.width : node.px;
      expect(node.px).toBeGreaterThanOrEqual(minX);
      expect(rightEdge).toBeLessThanOrEqual(minX + width);
      expect(node.py).toBeGreaterThanOrEqual(minY);
      expect(node.py).toBeLessThanOrEqual(minY + height);
    }
  });

  describe("overlapping time windows (interval-merge sweep)", () => {
    function capsuleOn(layout: { nodes: unknown[] }, lane: number): LaidOutCapsule {
      return (layout.nodes as LaidOutCapsule[]).find((n) => n.kind === "capsule" && n.laneIndex === lane)!;
    }
    function commitNode(layout: { nodes: unknown[] }, hash: string): LaidOutCommit {
      return (layout.nodes as LaidOutCommit[]).find((n) => n.kind === "commit" && n.hash === hash)!;
    }

    it("places two non-overlapping single-lane sessions end to end, spaced by the gap formula", () => {
      const graph: CommitGraph = {
        lanes: [],
        commits: [
          commit("a1", 0, "2026-01-01T09:00:00Z"),
          commit("a2", 0, "2026-01-01T09:05:00Z"),
          commit("a3", 0, "2026-01-01T09:10:00Z"),
          commit("b1", 0, "2026-01-02T09:00:00Z"),
          commit("b2", 0, "2026-01-02T09:05:00Z"),
          commit("b3", 0, "2026-01-02T09:10:00Z"),
        ],
      };
      const [first, second] = layoutGraph(graph).collapsed.nodes as LaidOutCapsule[];
      expect(first.px).toBe(0);
      expect(second.px).toBe(CAPSULE_WIDTH_PX + 220); // a day apart -> SPACING_MAX_PX clamp
    });

    it("aligns two capsules on different lanes with overlapping time windows to the same px", () => {
      const graph: CommitGraph = {
        lanes: [],
        commits: [
          commit("root", 0, "2026-01-01T06:00:00Z"),
          commit("m1", 0, "2026-01-01T09:00:00Z"),
          commit("m2", 0, "2026-01-01T09:05:00Z"),
          commit("m3", 0, "2026-01-01T09:10:00Z"),
          commit("f1", 1, "2026-01-01T09:03:00Z"),
          commit("f2", 1, "2026-01-01T09:08:00Z"),
          commit("f3", 1, "2026-01-01T09:20:00Z"),
          commit("after", 0, "2026-01-01T12:00:00Z"),
        ],
      };
      const { collapsed } = layoutGraph(graph);
      const trunk = capsuleOn(collapsed, 0);
      const feature = capsuleOn(collapsed, 1);
      expect(commitNode(collapsed, "root").px).toBe(0);
      expect(trunk.px).toBe(220); // 3h after root -> SPACING_MAX_PX clamp
      expect(feature.px).toBe(trunk.px);
      // the next unit advances from the cluster's right edge, measured from the cluster's
      // latest time (f3 at 09:20) -> 160 min later -> sqrt clamp at SPACING_MAX_PX
      expect(commitNode(collapsed, "after").px).toBe(trunk.px + CAPSULE_WIDTH_PX + 220);
    });

    it("aligns a plain commit made during another lane's session to that capsule's px, not past its right edge", () => {
      const graph: CommitGraph = {
        lanes: [],
        commits: [
          commit("x1", 0, "2026-01-01T09:00:00Z"),
          commit("f1", 1, "2026-01-01T09:02:00Z"),
          commit("x2", 0, "2026-01-01T09:05:00Z"),
          commit("x3", 0, "2026-01-01T09:10:00Z"),
        ],
      };
      const { collapsed } = layoutGraph(graph);
      const trunk = capsuleOn(collapsed, 0);
      expect(trunk.px).toBe(0);
      expect(commitNode(collapsed, "f1").px).toBe(trunk.px);
    });

    it("merges a chain of 3+ transitively-overlapping capsules across lanes into one aligned span", () => {
      const graph: CommitGraph = {
        lanes: [],
        commits: [
          // lane 0: 09:00-09:10; lane 1: 09:05-09:25 (overlaps lane 0);
          // lane 2: 09:20-09:40 (overlaps only lane 1's extension, not lane 0's own window)
          commit("a1", 0, "2026-01-01T09:00:00Z"),
          commit("a2", 0, "2026-01-01T09:05:00Z"),
          commit("a3", 0, "2026-01-01T09:10:00Z"),
          commit("b1", 1, "2026-01-01T09:05:00Z"),
          commit("b2", 1, "2026-01-01T09:15:00Z"),
          commit("b3", 1, "2026-01-01T09:25:00Z"),
          commit("c1", 2, "2026-01-01T09:20:00Z"),
          commit("c2", 2, "2026-01-01T09:30:00Z"),
          commit("c3", 2, "2026-01-01T09:40:00Z"),
          commit("d", 0, "2026-01-01T09:41:00Z"),
        ],
      };
      const { collapsed } = layoutGraph(graph);
      const [a, b, c] = [0, 1, 2].map((lane) => capsuleOn(collapsed, lane));
      expect(a.px).toBe(0);
      expect(b.px).toBe(0);
      expect(c.px).toBe(0);
      // d comes 1 minute after the whole cluster's end -> SPACING_MIN_PX past its right edge
      expect(commitNode(collapsed, "d").px).toBe(CAPSULE_WIDTH_PX + 40);
    });

    it("spaces two plain commits on the same lane along that lane when both fall inside another lane's session", () => {
      const graph: CommitGraph = {
        lanes: [],
        commits: [
          commit("t1", 0, "2026-01-01T09:00:00Z"),
          commit("t2", 0, "2026-01-01T09:15:00Z"),
          commit("t3", 0, "2026-01-01T09:30:00Z"),
          commit("t4", 0, "2026-01-01T09:45:00Z"),
          commit("f1", 1, "2026-01-01T09:05:00Z"),
          commit("f2", 1, "2026-01-01T09:40:00Z"), // 35 min after f1: not a session of its own
        ],
      };
      const { collapsed } = layoutGraph(graph);
      const trunk = capsuleOn(collapsed, 0);
      const f1 = commitNode(collapsed, "f1");
      const f2 = commitNode(collapsed, "f2");
      expect(f1.px).toBe(trunk.px);
      expect(f2.px).toBeCloseTo(f1.px + 26 * Math.sqrt(35));
    });
  });

  describe("branch-off and merge-back edges inside a merged span", () => {
    function capsuleOn(layout: { nodes: unknown[] }, lane: number): LaidOutCapsule {
      return (layout.nodes as LaidOutCapsule[]).find((n) => n.kind === "capsule" && n.laneIndex === lane)!;
    }
    function commitNode(layout: { nodes: unknown[] }, hash: string): LaidOutCommit {
      return (layout.nodes as LaidOutCommit[]).find((n) => n.kind === "commit" && n.hash === hash)!;
    }
    function lane(index: number, extra: Partial<GraphLane> = {}): GraphLane {
      return { index, branchName: `lane-${index}`, merged: false, branchPointHash: null, mergeCommitHash: null, ...extra };
    }

    it("places a plain merge commit no further left than the merging lane's right edge (3 concurrent lanes)", () => {
      // lane 2's long session (09:00-10:00) keeps the span open while lane 1's short session
      // (09:05-09:20) ends and merges into trunk commit m at 09:35. m's own lane has nothing
      // earlier in the span, so without an edge constraint it takes the span's base px and the
      // merge curve from lane 1's right edge runs backward to it.
      const graph: CommitGraph = {
        lanes: [lane(0), lane(1, { merged: true, mergeCommitHash: "m" }), lane(2)],
        commits: [
          commit("c1", 2, "2026-01-01T09:00:00Z"),
          commit("c2", 2, "2026-01-01T09:20:00Z"),
          commit("c3", 2, "2026-01-01T09:40:00Z"),
          commit("c4", 2, "2026-01-01T10:00:00Z"),
          commit("b1", 1, "2026-01-01T09:05:00Z"),
          commit("b2", 1, "2026-01-01T09:12:00Z"),
          commit("b3", 1, "2026-01-01T09:20:00Z"),
          { ...commit("m", 0, "2026-01-01T09:35:00Z"), isMerge: true },
        ],
      };
      const { collapsed } = layoutGraph(graph);
      const laneTwo = capsuleOn(collapsed, 2);
      const laneOne = capsuleOn(collapsed, 1);
      expect(laneTwo.px).toBe(0);
      expect(laneOne.px).toBe(0); // still aligned: the two sessions overlap in time
      expect(commitNode(collapsed, "m").px).toBe(laneOne.px + CAPSULE_WIDTH_PX);
    });

    it("places a lane's first unit no further left than its plain branch point (3 concurrent lanes)", () => {
      // lane 2's long session keeps the span open; trunk commit b is spaced along lane 0 after a,
      // and lane 1's session branches off b. Lane 1 has nothing earlier in the span, so without an
      // edge constraint it takes the span's base px and the branch-off curve runs backward.
      const graph: CommitGraph = {
        lanes: [lane(0), lane(1, { branchPointHash: "b" }), lane(2)],
        commits: [
          commit("c1", 2, "2026-01-01T09:00:00Z"),
          commit("c2", 2, "2026-01-01T09:20:00Z"),
          commit("c3", 2, "2026-01-01T09:40:00Z"),
          commit("c4", 2, "2026-01-01T10:00:00Z"),
          commit("a", 0, "2026-01-01T09:02:00Z"),
          commit("b", 0, "2026-01-01T09:30:00Z"), // 28 min after a: not a session
          commit("f1", 1, "2026-01-01T09:35:00Z"),
          commit("f2", 1, "2026-01-01T09:42:00Z"),
          commit("f3", 1, "2026-01-01T09:50:00Z"),
        ],
      };
      const { collapsed } = layoutGraph(graph);
      const b = commitNode(collapsed, "b");
      expect(capsuleOn(collapsed, 2).px).toBe(0);
      expect(commitNode(collapsed, "a").px).toBe(0);
      expect(b.px).toBeCloseTo(26 * Math.sqrt(28)); // per-lane tail spacing after a
      expect(capsuleOn(collapsed, 1).px).toBe(b.px);
    });

    it("leaves a 2-lane feature inside a trunk session aligned to the trunk capsule", () => {
      // Regression guard, not a bug repro: the branch point (t1) and merge target (t4) are both
      // hidden inside the trunk capsule, which is placed before the feature's commits. The edge
      // constraints must not move anything here — the render layer's edge flip handles it.
      const graph: CommitGraph = {
        lanes: [lane(0), lane(1, { branchPointHash: "t1", merged: true, mergeCommitHash: "t4" })],
        commits: [
          commit("t1", 0, "2026-01-01T09:00:00Z"),
          commit("t2", 0, "2026-01-01T09:15:00Z"),
          commit("t3", 0, "2026-01-01T09:30:00Z"),
          { ...commit("t4", 0, "2026-01-01T09:45:00Z"), isMerge: true },
          commit("f1", 1, "2026-01-01T09:05:00Z"),
          commit("f2", 1, "2026-01-01T09:12:00Z"),
        ],
      };
      const { collapsed } = layoutGraph(graph);
      expect(capsuleOn(collapsed, 0).px).toBe(0);
      expect(commitNode(collapsed, "f1").px).toBe(0);
      expect(commitNode(collapsed, "f2").px).toBeCloseTo(26 * Math.sqrt(7));
    });

    it("documents the known residual: a 2-lane merge into a capsule still draws backward", () => {
      // KNOWN, UNFIXED LIMITATION (not asserted as correct, just pinned so a future change to
      // this behavior is noticed). A trunk session's capsule is placed before the feature lane
      // even starts, so the merge-target push rule (which needs the merging lane's exit point to
      // already be known) never sees it: laneExitPx for lane 1 isn't set yet when the trunk
      // capsule is placed. The feature lane's own commits then advance via laneTails past the
      // capsule's fixed right edge, so the merge curve (from f3's px to the capsule's right edge)
      // runs backward. Fixing this needs a different design (e.g. a capsule wide enough for the
      // activity nested inside its own time window, or a second layout pass) -- deferred, not in
      // scope for the forward-curve fix in 1ded724.
      const graph: CommitGraph = {
        lanes: [lane(0), lane(1, { merged: true, mergeCommitHash: "t4" })],
        commits: [
          commit("t1", 0, "2026-01-01T09:00:00Z"),
          commit("t2", 0, "2026-01-01T09:20:00Z"),
          commit("t3", 0, "2026-01-01T09:40:00Z"),
          { ...commit("t4", 0, "2026-01-01T10:00:00Z"), isMerge: true },
          commit("f1", 1, "2026-01-01T09:05:00Z"),
          commit("f2", 1, "2026-01-01T09:30:00Z"), // 25 min after f1: not a session
          commit("f3", 1, "2026-01-01T09:55:00Z"), // 25 min after f2: not a session; the merge source
        ],
      };
      const { collapsed } = layoutGraph(graph);
      const trunk = capsuleOn(collapsed, 0);
      const f1 = commitNode(collapsed, "f1");
      const f2 = commitNode(collapsed, "f2");
      const f3 = commitNode(collapsed, "f3");
      expect(trunk.px).toBe(0);
      expect(f1.px).toBe(0);
      expect(f2.px).toBeCloseTo(26 * Math.sqrt(25)); // 130
      expect(f3.px).toBeCloseTo(26 * Math.sqrt(25) * 2); // 260
      // The merge curve enters the trunk capsule at its right edge (150) but starts from f3 at
      // ~260 -- backward (260 > 150). This is the residual case, documented here, not fixed here.
      expect(trunk.px + trunk.width).toBeLessThan(f3.px);
    });

    it("pushes a capsule merge target right to clear the merging lane's exit (exitPx - unitWidth path)", () => {
      // Distinct from "places a plain merge commit no further left..." above: there the merge
      // TARGET is a plain commit. Here the target is itself a capsule (a session), which exercises
      // the fix's `px = max(candidate, exitPx - unitWidth)` branch with unitWidth = CAPSULE_WIDTH_PX,
      // and the push is genuinely non-zero (not a no-op): without it the target capsule would land
      // at its span's base px (0), left of where the merging lane's own exit requires it.
      //
      // Lane 2 keeps the span open through 10:10. Lane 1: a lone commit w, then a session (f1-f3)
      // that tails far right off w, giving lane 1 a large exit point. Lane 0's session (m1-m3) is
      // lane 0's *first* unit in the span, so its pre-push candidate is the span base (0) -- well
      // left of lane 1's exit -- forcing the push to move it.
      const graph: CommitGraph = {
        lanes: [lane(0), lane(1, { merged: true, mergeCommitHash: "m1" }), lane(2)],
        commits: [
          commit("c1", 2, "2026-01-01T09:00:00Z"),
          commit("c2", 2, "2026-01-01T09:20:00Z"),
          commit("c3", 2, "2026-01-01T09:40:00Z"),
          commit("c4", 2, "2026-01-01T10:00:00Z"),
          commit("w", 1, "2026-01-01T09:05:00Z"),
          commit("f1", 1, "2026-01-01T09:33:00Z"), // 28 min after w: not a session with w
          commit("f2", 1, "2026-01-01T09:45:00Z"),
          commit("f3", 1, "2026-01-01T09:57:00Z"),
          { ...commit("m1", 0, "2026-01-01T09:40:00Z"), isMerge: true },
          commit("m2", 0, "2026-01-01T09:55:00Z"),
          commit("m3", 0, "2026-01-01T10:10:00Z"),
        ],
      };
      const { collapsed } = layoutGraph(graph);
      const laneTwo = capsuleOn(collapsed, 2);
      const laneOne = capsuleOn(collapsed, 1);
      const laneZero = capsuleOn(collapsed, 0);
      expect(laneTwo.px).toBe(0);
      // lane 1's f-session tails 28 min off w (w itself at px 0, lane 1's first unit)
      expect(laneOne.px).toBeCloseTo(26 * Math.sqrt(28));
      // lane 0's m-session is lane 0's first unit in the span, so its pre-push candidate is 0;
      // the push rule raises it to laneOne's exit (laneOne.px + CAPSULE_WIDTH_PX) minus its own
      // width (also CAPSULE_WIDTH_PX), i.e. exactly laneOne.px here -- a real, non-zero push.
      expect(laneZero.px).toBeGreaterThan(0);
      expect(laneZero.px).toBeCloseTo(laneOne.px + CAPSULE_WIDTH_PX - CAPSULE_WIDTH_PX);
      expect(laneZero.px).toBeCloseTo(26 * Math.sqrt(28));
    });
  });

  it("exports the zoom-expand threshold used by the render layer", () => {
    expect(ZOOM_EXPAND_THRESHOLD).toBe(2.0);
  });
});
