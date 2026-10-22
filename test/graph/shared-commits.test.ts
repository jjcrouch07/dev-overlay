import { describe, it, expect } from "vitest";
import { buildCommitGraph } from "../../src/graph/build-graph";
import type { CommitInfo } from "../../src/types";

const c = (hash: string, parents: string[], date: string): CommitInfo => ({ hash, parents, refs: [], message: hash, authorDate: `2026-10-${date}T12:00:00Z` });

// Two branches that both carry S1..S3 and then split. `User_Input` is the bigger one and keeps
// moving after `v2` forks off it, so its tip is newer than v2's.
const history: CommitInfo[] = [
  c("base", [], "04"),
  c("S1", ["base"], "20"),
  c("S2", ["S1"], "20"),
  c("S3", ["S2"], "21"),
  c("V1", ["S3"], "21"), // v2's own commit
  c("U1", ["S3"], "22"),
  c("U2", ["U1"], "22"),
];

function laneOf(graph: ReturnType<typeof buildCommitGraph>, hash: string): string | undefined {
  const commit = graph.commits.find((x) => x.hash === hash);
  return graph.lanes.find((l) => l.index === commit?.lane)?.branchName;
}

describe("commits two diverged branches share", () => {
  it("go to the bigger branch, so the smaller one reads as forked from it", () => {
    const graph = buildCommitGraph(
      history,
      [
        { name: "Development", tipHash: "base" },
        { name: "v2", tipHash: "V1" },
        { name: "User_Input", tipHash: "U2" },
      ],
      "Development"
    );
    expect(["S1", "S2", "S3", "U1", "U2"].map((h) => laneOf(graph, h))).toEqual(Array(5).fill("User_Input"));
    expect(laneOf(graph, "V1")).toBe("v2");
    expect(graph.lanes.find((l) => l.branchName === "v2")?.branchPointHash).toBe("S3");
  });

  it("go to the bigger branch even when an unrelated branch's tip falls between the two in date", () => {
    const withOther: CommitInfo[] = [...history, c("O1", ["base"], "21")]; // tip date sits between v2's and User_Input's
    const graph = buildCommitGraph(
      withOther,
      [
        { name: "Development", tipHash: "base" },
        { name: "v2", tipHash: "V1" },
        { name: "other", tipHash: "O1" },
        { name: "User_Input", tipHash: "U2" },
      ],
      "Development"
    );
    expect(laneOf(graph, "S1")).toBe("User_Input");
    expect(laneOf(graph, "V1")).toBe("v2");
  });

  it("do not change a stack: the older branch keeps its commits when the newer one is built on its tip", () => {
    const stacked: CommitInfo[] = [
      c("base", [], "04"),
      c("A1", ["base"], "10"),
      c("A2", ["A1"], "11"),
      c("A3", ["A2"], "12"),
      c("B1", ["A3"], "20"),
      c("B2", ["B1"], "21"),
    ];
    const graph = buildCommitGraph(
      stacked,
      [
        { name: "Development", tipHash: "base" },
        { name: "A", tipHash: "A3" },
        { name: "B", tipHash: "B2" },
      ],
      "Development"
    );
    expect(["A1", "A2", "A3"].map((h) => laneOf(graph, h))).toEqual(["A", "A", "A"]);
    expect(["B1", "B2"].map((h) => laneOf(graph, h))).toEqual(["B", "B"]);
  });

  it("still go to the older tip when the two branches are the same size", () => {
    const even: CommitInfo[] = [
      c("base", [], "04"),
      c("S1", ["base"], "10"),
      c("X1", ["S1"], "11"),
      c("Y1", ["S1"], "12"),
    ];
    const graph = buildCommitGraph(
      even,
      [
        { name: "Development", tipHash: "base" },
        { name: "x", tipHash: "X1" },
        { name: "y", tipHash: "Y1" },
      ],
      "Development"
    );
    expect(laneOf(graph, "S1")).toBe("x");
  });
});
