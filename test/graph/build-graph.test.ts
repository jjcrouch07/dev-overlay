// test/graph/build-graph.test.ts
import { describe, it, expect } from "vitest";
import { buildCommitGraph } from "../../src/graph/build-graph";
import type { CommitInfo, BranchTip } from "../../src/types";

const commits: CommitInfo[] = [
  { hash: "c1", parents: [], refs: [], message: "init", authorDate: "2026-01-01T00:00:00Z" },
  { hash: "c2", parents: ["c1"], refs: [], message: "branch point", authorDate: "2026-01-02T00:00:00Z" },
  { hash: "f1", parents: ["c2"], refs: [], message: "feature work 1", authorDate: "2026-01-03T00:00:00Z" },
  { hash: "f2", parents: ["f1"], refs: [], message: "feature work 2", authorDate: "2026-01-04T00:00:00Z" },
  { hash: "c3", parents: ["c2"], refs: [], message: "trunk continues", authorDate: "2026-01-03T12:00:00Z" },
  { hash: "m1", parents: ["c3", "f2"], refs: [], message: "merge feature", authorDate: "2026-01-05T00:00:00Z" },
  { hash: "c4", parents: ["m1"], refs: [], message: "after merge", authorDate: "2026-01-06T00:00:00Z" },
];
const branchTips: BranchTip[] = [
  { name: "main", tipHash: "c4" },
  { name: "feature", tipHash: "f2" },
];

describe("buildCommitGraph merge point of a branch with two copies", () => {
  // "feat" has a local copy at l1 (merged into main at M1) and a GitHub copy at r1, which carries on
  // from l1 and is merged at M2. The branch has fully merged only when its newest work has.
  const commits2: CommitInfo[] = [
    { hash: "c1", parents: [], refs: [], message: "c1", authorDate: "2026-01-01T00:00:00Z" },
    { hash: "c2", parents: ["c1"], refs: [], message: "c2", authorDate: "2026-01-02T00:00:00Z" },
    { hash: "l1", parents: ["c1"], refs: [], message: "l1", authorDate: "2026-01-03T00:00:00Z" },
    { hash: "M1", parents: ["c2", "l1"], refs: [], message: "M1", authorDate: "2026-01-05T00:00:00Z" },
    { hash: "r1", parents: ["l1"], refs: [], message: "r1", authorDate: "2026-01-06T00:00:00Z" },
    { hash: "c3", parents: ["M1"], refs: [], message: "c3", authorDate: "2026-01-07T00:00:00Z" },
    { hash: "M2", parents: ["c3", "r1"], refs: [], message: "M2", authorDate: "2026-01-09T00:00:00Z" },
  ];

  it("marks the merge of the newest copy, not the oldest", () => {
    const graph = buildCommitGraph(
      commits2,
      [
        { name: "main", tipHash: "M2" },
        { name: "feat", tipHash: "l1", extraTipHashes: ["r1"] },
      ],
      "main"
    );
    const lane = graph.lanes.find((l) => l.branchName === "feat")!;
    expect(lane.merged).toBe(true);
    expect(lane.mergeCommitHash).toBe("M2");
  });

  it("does not call the branch merged while one copy still has unmerged work", () => {
    const graph = buildCommitGraph(
      commits2.filter((c) => c.hash !== "M2"),
      [
        { name: "main", tipHash: "c3" },
        { name: "feat", tipHash: "l1", extraTipHashes: ["r1"] },
      ],
      "main"
    );
    const lane = graph.lanes.find((l) => l.branchName === "feat")!;
    expect(lane.merged).toBe(false);
    expect(lane.mergeCommitHash).toBeNull();
  });

  it("is unchanged for a branch with a single copy", () => {
    const graph = buildCommitGraph(
      commits2,
      [
        { name: "main", tipHash: "M2" },
        { name: "feat", tipHash: "l1" },
      ],
      "main"
    );
    expect(graph.lanes.find((l) => l.branchName === "feat")!.mergeCommitHash).toBe("M1");
  });
});

describe("buildCommitGraph authors", () => {
  it("carries each commit's author name into the graph", () => {
    const withAuthors = commits.map((c) => ({ ...c, authorName: c.hash === "f1" ? "Josh May" : "jjcrouch07" }));
    const graph = buildCommitGraph(withAuthors, branchTips, "main");
    expect(graph.commits.find((c) => c.hash === "f1")?.authorName).toBe("Josh May");
    expect(graph.commits.find((c) => c.hash === "c1")?.authorName).toBe("jjcrouch07");
  });
});

describe("buildCommitGraph", () => {
  it("puts trunk first-parent history on lane 0", () => {
    const graph = buildCommitGraph(commits, branchTips, "main");
    const trunkHashes = graph.commits.filter((c) => c.lane === 0).map((c) => c.hash);
    expect(trunkHashes).toEqual(["c1", "c2", "c3", "m1", "c4"]);
  });

  it("puts the feature branch on its own lane, branching from the shared commit", () => {
    const graph = buildCommitGraph(commits, branchTips, "main");
    const featureLane = graph.lanes.find((l) => l.branchName === "feature");
    expect(featureLane?.index).toBe(1);
    expect(featureLane?.branchPointHash).toBe("c2");
    const featureHashes = graph.commits.filter((c) => c.lane === 1).map((c) => c.hash);
    expect(featureHashes).toEqual(["f1", "f2"]);
  });

  it("marks a branch merged when its tip is a parent of a trunk commit", () => {
    const graph = buildCommitGraph(commits, branchTips, "main");
    const featureLane = graph.lanes.find((l) => l.branchName === "feature");
    expect(featureLane?.merged).toBe(true);
    expect(featureLane?.mergeCommitHash).toBe("m1");
  });

  it("marks a branch open when its tip never merges into trunk", () => {
    const openBranchTips: BranchTip[] = [
      { name: "main", tipHash: "c3" },
      { name: "wip", tipHash: "f2" },
    ];
    const openCommits = commits.filter((c) => c.hash !== "m1" && c.hash !== "c4");
    const graph = buildCommitGraph(openCommits, openBranchTips, "main");
    const wipLane = graph.lanes.find((l) => l.branchName === "wip");
    expect(wipLane?.merged).toBe(false);
    expect(wipLane?.mergeCommitHash).toBeNull();
  });

  it("assigns x as a global chronological index, so a branch's commits sit after its branch point instead of at the left edge", () => {
    const graph = buildCommitGraph(commits, branchTips, "main");
    const byHash = new Map(graph.commits.map((c) => [c.hash, c]));
    // f1 (2026-01-03) happens after c2 (branch point, 2026-01-02) chronologically,
    // so its x must be greater than c2's x, not reset to 0.
    expect(byHash.get("f1")!.x).toBeGreaterThan(byHash.get("c2")!.x);
    // every commit gets a distinct x, and x is monotonic with authorDate
    const sorted = [...graph.commits].sort((a, b) => a.authorDate.localeCompare(b.authorDate));
    sorted.forEach((c, i) => expect(c.x).toBe(i));
  });
});

describe("buildCommitGraph parent links", () => {
  it("every graph commit lists its parents, a merge commit both", () => {
    const graph = buildCommitGraph(commits, branchTips, "main");
    const byHash = new Map(graph.commits.map((c) => [c.hash, c]));
    expect(byHash.get("c1")!.parents).toEqual([]);
    expect(byHash.get("f1")!.parents).toEqual(["c2"]);
    expect(byHash.get("m1")!.parents).toEqual(["c3", "f2"]);
  });
});
