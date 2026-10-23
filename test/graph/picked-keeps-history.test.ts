import { describe, it, expect } from "vitest";
import { buildCommitGraph } from "../../src/graph/build-graph";
import type { CommitInfo } from "../../src/types";

const c = (hash: string, parents: string[], date: string): CommitInfo => ({ hash, parents, refs: [], message: hash, authorDate: `2026-10-${date}T12:00:00Z` });

// main stops at `base`. S1..S3 are shared; `D1` sits on top of S3.
const history: CommitInfo[] = [
  c("base", [], "04"),
  c("S1", ["base"], "20"),
  c("S2", ["S1"], "20"),
  c("S3", ["S2"], "21"),
  c("D1", ["S3"], "22"),
  c("X1", ["base"], "23"), // a branch that has nothing to do with the others
];

const laneOf = (graph: ReturnType<typeof buildCommitGraph>, hash: string): string | undefined => {
  const commit = graph.commits.find((x) => x.hash === hash);
  return graph.lanes.find((l) => l.index === commit?.lane)?.branchName;
};

describe("the branch the user picked as trunk keeps the history it contains", () => {
  const tips = [
    { name: "main", tipHash: "base" },
    { name: "UnassignedDueDate", tipHash: "S3" },
    { name: "Development", tipHash: "D1" },
  ];

  it("without a pick, the branch another one is built on keeps the shared commits (unchanged)", () => {
    const graph = buildCommitGraph(history, tips, "main");
    expect(["S1", "S2", "S3"].map((h) => laneOf(graph, h))).toEqual(Array(3).fill("UnassignedDueDate"));
    expect(laneOf(graph, "D1")).toBe("Development");
  });

  it("with Development picked, it keeps the shared commits and the other name sits on one of its commits", () => {
    const graph = buildCommitGraph(history, tips, "main", "Development");
    expect(["S1", "S2", "S3", "D1"].map((h) => laneOf(graph, h))).toEqual(Array(4).fill("Development"));
    const lane = graph.lanes.find((l) => l.branchName === "UnassignedDueDate");
    expect(graph.commits.filter((x) => x.lane === lane?.index)).toEqual([]);
  });

  it("keeps the shared commits against a bigger branch that split off them, which then reads as forked from it", () => {
    const more: CommitInfo[] = [...history, c("U1", ["S3"], "24"), c("U2", ["U1"], "24")];
    const tipsWithBigger = [{ name: "main", tipHash: "base" }, { name: "Development", tipHash: "D1" }, { name: "User_Input", tipHash: "U2" }];
    // Without a pick the bigger branch keeps S1..S3, as before.
    const plain = buildCommitGraph(more, tipsWithBigger, "main");
    expect(["S1", "S2", "S3"].map((h) => laneOf(plain, h))).toEqual(Array(3).fill("User_Input"));
    // With Development picked it keeps them, and User_Input forks from it at S3.
    const graph = buildCommitGraph(more, tipsWithBigger, "main", "Development");
    expect(["S1", "S2", "S3", "D1"].map((h) => laneOf(graph, h))).toEqual(Array(4).fill("Development"));
    expect(["U1", "U2"].map((h) => laneOf(graph, h))).toEqual(Array(2).fill("User_Input"));
    expect(graph.lanes.find((l) => l.branchName === "User_Input")?.branchPointHash).toBe("S3");
  });

  it("when both names are on the same commit, the picked one keeps it, whichever name sorts first", () => {
    for (const picked of ["Alpha", "Zeta"]) {
      const graph = buildCommitGraph(
        history,
        [{ name: "main", tipHash: "base" }, { name: "Alpha", tipHash: "S3" }, { name: "Zeta", tipHash: "S3" }],
        "main",
        picked
      );
      expect(laneOf(graph, "S3"), picked).toBe(picked);
    }
  });

  it("does nothing when the picked branch is the one behind: it keeps what it reaches, the other keeps the rest", () => {
    const graph = buildCommitGraph(
      history,
      [{ name: "main", tipHash: "base" }, { name: "Development", tipHash: "S1" }, { name: "UnassignedDueDate", tipHash: "S3" }],
      "main",
      "Development"
    );
    expect(laneOf(graph, "S1")).toBe("Development");
    expect(laneOf(graph, "S2")).toBe("UnassignedDueDate");
    expect(laneOf(graph, "S3")).toBe("UnassignedDueDate");
  });

  it("leaves an unrelated branch alone", () => {
    const graph = buildCommitGraph(
      history,
      [...tips, { name: "other", tipHash: "X1" }],
      "main",
      "Development"
    );
    expect(laneOf(graph, "X1")).toBe("other");
  });
});
