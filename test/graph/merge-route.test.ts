// test/graph/merge-route.test.ts
import { describe, it, expect } from "vitest";
import { buildCommitGraph } from "../../src/graph/build-graph";
import { buildGraphForView } from "../../src/graph/graph-view";
import type { CommitInfo, BranchTip } from "../../src/types";

function c(hash: string, parents: string[], date: string, message = hash, authorName?: string): CommitInfo {
  return { hash, parents, refs: [], message, authorDate: date, ...(authorName ? { authorName } : {}) };
}

// main: c1 - c2 - M (Josh merges B into main). B: b1 plus mAB, where Jane merged A into B. A: a1.
const commits: CommitInfo[] = [
  c("c1", [], "2026-01-01T00:00:00Z"),
  c("c2", ["c1"], "2026-01-02T00:00:00Z"),
  c("a1", ["c1"], "2026-01-03T00:00:00Z", "work on A", "Ann"),
  c("b1", ["c1"], "2026-01-04T00:00:00Z", "work on B", "Ben"),
  c("mAB", ["b1", "a1"], "2026-01-05T00:00:00Z", "Merge A into B", "Jane"),
  c("M", ["c2", "mAB"], "2026-01-08T00:00:00Z", "Merge B into main", "Josh"),
];
const tips: BranchTip[] = [
  { name: "main", tipHash: "M" },
  { name: "A", tipHash: "a1" },
  { name: "B", tipHash: "mAB" },
];
const laneOf = (g: ReturnType<typeof buildCommitGraph>, name: string) => g.lanes.find((l) => l.branchName === name)!;

describe("the route a branch took into main", () => {
  it("is just the entry commit for a branch merged straight into main", () => {
    const route = laneOf(buildCommitGraph(commits, tips, "main"), "B").route!;
    expect(route.entry).toMatchObject({ hash: "M", message: "Merge B into main", authorName: "Josh" });
    expect(route.steps).toEqual([]);
  });

  it("lists each merge a branch passed through on the way, from its own side to main", () => {
    const route = laneOf(buildCommitGraph(commits, tips, "main"), "A").route!;
    expect(route.entry.hash).toBe("M");
    expect(route.steps.map((s) => ({ hash: s.hash, message: s.message, authorName: s.authorName }))).toEqual([
      { hash: "mAB", message: "Merge A into B", authorName: "Jane" },
    ]);
  });

  it("carries the date of each commit on the route", () => {
    const route = laneOf(buildCommitGraph(commits, tips, "main"), "A").route!;
    expect(route.entry.authorDate).toBe("2026-01-08T00:00:00Z");
    expect(route.steps[0].authorDate).toBe("2026-01-05T00:00:00Z");
  });

  it("has no route for a branch that is not in main", () => {
    const lonely = [...commits, c("x1", ["c2"], "2026-01-06T00:00:00Z", "unmerged work", "Xi")];
    const lane = laneOf(buildCommitGraph(lonely, [...tips, { name: "X", tipHash: "x1" }], "main"), "X");
    expect(lane.merged).toBe(false);
    expect(lane.route).toBeUndefined();
  });
});

describe("merged into another branch on the way to main", () => {
  it("names the branch and the merge commit a branch joined, when it reached main through another branch", () => {
    const lane = laneOf(buildCommitGraph(commits, tips, "main"), "A");
    expect(lane.mergedInto).toEqual({ hash: "mAB", branchName: "B" });
    expect(lane.mergeCommitHash).toBe("M"); // still where it reached main
  });

  it("uses the last merge before main when there are several, so it names the branch that went into main", () => {
    // A -> mAB (on B) -> mBC (on C) -> M. A's last stop before main is C's merge.
    const chain = [
      ...commits.filter((x) => x.hash !== "M"),
      c("c3", ["c1"], "2026-01-05T12:00:00Z", "work on C", "Cy"),
      c("mBC", ["c3", "mAB"], "2026-01-06T00:00:00Z", "Merge B into C", "Cy"),
      c("M", ["c2", "mBC"], "2026-01-08T00:00:00Z", "Merge C into main", "Josh"),
    ];
    const chainTips: BranchTip[] = [...tips.filter((t) => t.name !== "main"), { name: "main", tipHash: "M" }, { name: "C", tipHash: "mBC" }];
    const g = buildCommitGraph(chain, chainTips, "main");
    expect(laneOf(g, "A").mergedInto).toEqual({ hash: "mBC", branchName: "C" });
    expect(laneOf(g, "B").mergedInto).toEqual({ hash: "mBC", branchName: "C" });
  });

  it("is absent for a branch merged straight into main, and for the one that took the others in", () => {
    const g = buildCommitGraph(commits, tips, "main");
    expect(laneOf(g, "B").mergedInto).toBeUndefined();
    expect(laneOf(g, "main").mergedInto).toBeUndefined();
  });

  it("is absent for a branch that is not in main", () => {
    const lonely = [...commits, c("x1", ["c2"], "2026-01-06T00:00:00Z", "unmerged work", "Xi")];
    expect(laneOf(buildCommitGraph(lonely, [...tips, { name: "X", tipHash: "x1" }], "main"), "X").mergedInto).toBeUndefined();
  });
});

describe("where each merge on the route lives", () => {
  const laneNamed = (g: ReturnType<typeof buildGraphForView>, name: string) => g.lanes.find((l) => l.branchName === name)!;

  it("says a step is on your machine and on GitHub when both have it", () => {
    const g = buildGraphForView({
      commits,
      localTips: [{ name: "main", tipHash: "M" }, { name: "A", tipHash: "a1" }, { name: "B", tipHash: "mAB" }],
      remoteTips: [{ name: "main", tipHash: "M" }],
      trunkName: "main",
      view: "compare",
    });
    expect(laneNamed(g, "A").route!.steps[0]).toMatchObject({ hash: "mAB", onMachine: true, onGithub: true });
  });

  it("says a step is only on your machine when GitHub has not got it", () => {
    const g = buildGraphForView({
      commits,
      localTips: [{ name: "main", tipHash: "M" }, { name: "A", tipHash: "a1" }, { name: "B", tipHash: "mAB" }],
      remoteTips: [{ name: "main", tipHash: "c2" }],
      trunkName: "main",
      view: "compare",
    });
    expect(laneNamed(g, "A").route!.steps[0]).toMatchObject({ onMachine: true, onGithub: false });
  });

  it("says a step is only on GitHub when you have not pulled it", () => {
    const g = buildGraphForView({
      commits,
      localTips: [{ name: "main", tipHash: "c2" }],
      remoteTips: [{ name: "main", tipHash: "M" }, { name: "A", tipHash: "a1" }, { name: "B", tipHash: "mAB" }],
      trunkName: "main",
      view: "compare",
    });
    expect(laneNamed(g, "A").route!.steps[0]).toMatchObject({ onMachine: false, onGithub: true });
  });
});

describe("what counts as merged", () => {
  it("counts a branch whose tip is already on main's own line (fast-forwarded) as in main", () => {
    const lane = laneOf(buildCommitGraph(commits, [...tips, { name: "ff", tipHash: "c2" }], "main"), "ff");
    expect(lane.merged).toBe(true);
    expect(lane.mergeCommitHash).toBe("c2");
    expect(lane.route!.entry.hash).toBe("c2");
    expect(lane.route!.steps).toEqual([]);
  });

  it("counts a branch sitting at main's tip as in main", () => {
    const lane = laneOf(buildCommitGraph(commits, [...tips, { name: "same", tipHash: "M" }], "main"), "same");
    expect(lane.merged).toBe(true);
  });
});

describe("which main the entry commit is in", () => {
  // Your main stops at c2; GitHub's main also has M.
  const base = {
    commits,
    localTips: [
      { name: "main", tipHash: "c2" },
      { name: "A", tipHash: "a1" },
      { name: "B", tipHash: "mAB" },
    ],
    remoteTips: [{ name: "main", tipHash: "M" }],
    trunkName: "main",
  };
  const laneNamed = (g: ReturnType<typeof buildGraphForView>, name: string) => g.lanes.find((l) => l.branchName === name)!;

  it("says the merge is only on GitHub's main when your main hasn't got it", () => {
    const g = buildGraphForView({ ...base, view: "compare" });
    expect(laneNamed(g, "B").route!.entry).toMatchObject({ onYourMain: false, onGithubMain: true });
  });

  it("says both when your main and GitHub's both have the entry commit", () => {
    const g = buildGraphForView({
      ...base,
      localTips: [{ name: "main", tipHash: "M" }, { name: "B", tipHash: "mAB" }],
      view: "compare",
    });
    expect(laneNamed(g, "B").route!.entry).toMatchObject({ onYourMain: true, onGithubMain: true });
  });

  it("does not treat the branch as merged in the My machine view when only GitHub's main has it", () => {
    const g = buildGraphForView({ ...base, view: "mine" });
    expect(laneNamed(g, "B").merged).toBe(false);
  });

  it("names which main each view is talking about", () => {
    expect(buildGraphForView({ ...base, view: "mine" }).trunkLabel).toBe("your main");
    expect(buildGraphForView({ ...base, view: "gh" }).trunkLabel).toBe("GitHub's main");
    expect(buildGraphForView({ ...base, view: "compare" }).trunkLabel).toBe("main (yours or GitHub's)");
  });
});
