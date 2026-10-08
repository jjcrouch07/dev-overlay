// test/graph/graph-view.test.ts
import { describe, it, expect } from "vitest";
import { buildGraphForView, hasRemoteTrunk } from "../../src/graph/graph-view";
import type { CommitInfo, BranchTip } from "../../src/types";

function commit(hash: string, parents: string[], authorDate: string): CommitInfo {
  return { hash, parents, refs: [], message: hash, authorDate };
}

// main: c1 - c2, then diverges. Local has l1,l2; GitHub has g1,g2.
const commits: CommitInfo[] = [
  commit("c1", [], "2026-01-01T00:00:00Z"),
  commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
  commit("l1", ["c2"], "2026-01-03T00:00:00Z"),
  commit("g1", ["c2"], "2026-01-04T00:00:00Z"),
  commit("l2", ["l1"], "2026-01-05T00:00:00Z"),
  commit("g2", ["g1"], "2026-01-06T00:00:00Z"),
  commit("f1", ["c2"], "2026-01-03T12:00:00Z"), // local-only branch "feat"
  commit("r1", ["c2"], "2026-01-04T12:00:00Z"), // branch that exists only on GitHub
];
const localTips: BranchTip[] = [
  { name: "main", tipHash: "l2" },
  { name: "feat", tipHash: "f1" },
];
const remoteTips: BranchTip[] = [
  { name: "main", tipHash: "g2" },
  { name: "gh-branch", tipHash: "r1" },
];
const localReach = new Set(["c1", "c2", "l1", "l2", "f1"]);
const remoteReach = new Set(["c1", "c2", "g1", "g2", "r1"]);

function laneHashes(graph: ReturnType<typeof buildGraphForView>, lane: number): string[] {
  return graph.commits.filter((c) => c.lane === lane).map((c) => c.hash);
}
function sideOf(graph: ReturnType<typeof buildGraphForView>, hash: string) {
  return graph.commits.find((c) => c.hash === hash)?.side;
}

describe("buildGraphForView", () => {
  const base = { commits, localTips, remoteTips, trunkName: "main", localReach, remoteReach };

  it("puts both sides' commits on the same lane, in date order", () => {
    const graph = buildGraphForView(base);
    expect(laneHashes(graph, 0)).toEqual(["c1", "c2", "l1", "g1", "l2", "g2"]);
  });

  it("includes branches that exist on only one side", () => {
    const graph = buildGraphForView(base);
    expect(graph.lanes.map((l) => l.branchName).sort()).toEqual(["feat", "gh-branch", "main"]);
  });

  it("tags each commit as shared, local or github", () => {
    const graph = buildGraphForView(base);
    expect(sideOf(graph, "c2")).toBe("shared");
    expect(sideOf(graph, "l1")).toBe("local");
    expect(sideOf(graph, "g1")).toBe("github");
    expect(sideOf(graph, "f1")).toBe("local");
    expect(sideOf(graph, "r1")).toBe("github");
  });

  it("a commit on main's own line is on your machine only when your main has it, not when some other local branch does", () => {
    // a local branch sits on GitHub's g1, which your main does not have
    const withOther: BranchTip[] = [...localTips, { name: "review-g1", tipHash: "g1" }];
    const graph = buildGraphForView({ ...base, localTips: withOther, localReach: new Set([...localReach, "g1"]) });
    expect(sideOf(graph, "g1")).toBe("github");
    expect(sideOf(graph, "l1")).toBe("local");
    expect(sideOf(graph, "c2")).toBe("shared");
    // other branches keep the any-branch meaning
    expect(sideOf(graph, "f1")).toBe("local");
  });

  it("draws only your branches, with no side tags, when origin has no copy of the trunk", () => {
    const graph = buildGraphForView({ ...base, remoteTips: [] });
    expect(laneHashes(graph, 0)).toEqual(["c1", "c2", "l1", "l2"]);
    expect(graph.lanes.map((l) => l.branchName)).toEqual(["main", "feat"]);
    expect(sideOf(graph, "l1")).toBeUndefined();
  });

  it("leaves the sides untagged when the reach sets are not given", () => {
    const graph = buildGraphForView({ commits, localTips, remoteTips, trunkName: "main" });
    expect(sideOf(graph, "l1")).toBeUndefined();
  });
});

describe("branch tags", () => {
  const base = { commits, localTips, remoteTips, trunkName: "main", localReach, remoteReach };

  it("tags both pointers where they differ, marking origin's as remote", () => {
    const graph = buildGraphForView(base);
    expect(graph.branchTags).toEqual(
      expect.arrayContaining([
        { name: "main", hash: "l2" },
        { name: "origin/main", hash: "g2", remote: true },
        { name: "feat", hash: "f1" },
        { name: "origin/gh-branch", hash: "r1", remote: true },
      ])
    );
    expect(graph.branchTags).toHaveLength(4);
  });

  it("uses one tag when local and origin point at the same commit", () => {
    const graph = buildGraphForView({
      ...base,
      localTips: [{ name: "main", tipHash: "c2" }],
      remoteTips: [{ name: "main", tipHash: "c2" }],
    });
    expect(graph.branchTags).toEqual([{ name: "main", hash: "c2", both: true }]);
  });

  it("tags each local branch at its tip when there is no GitHub copy to compare", () => {
    const graph = buildGraphForView({ ...base, remoteTips: [] });
    expect(graph.branchTags).toEqual([
      { name: "main", hash: "l2" },
      { name: "feat", hash: "f1" },
    ]);
  });
});

describe("branch color slots", () => {
  const base = { commits, localTips, remoteTips, trunkName: "main", localReach, remoteReach };
  const slotOf = (g: ReturnType<typeof buildGraphForView>, name: string) =>
    g.lanes.find((l) => l.branchName === name)?.colorSlot;

  it("gives a branch the same color slot whether or not GitHub is being compared", () => {
    const withGithub = buildGraphForView(base);
    const machineOnly = buildGraphForView({ ...base, remoteTips: [] });
    expect(slotOf(withGithub, "feat")).toBeDefined();
    expect(slotOf(withGithub, "gh-branch")).toBeDefined();
    expect(slotOf(machineOnly, "feat")).toBe(slotOf(withGithub, "feat"));
  });

  it("keeps different branches on different colors, never using the trunk's slot 0", () => {
    const compare = buildGraphForView(base);
    const slots = compare.lanes.filter((l) => l.index !== 0).map((l) => l.colorSlot);
    expect(new Set(slots).size).toBe(slots.length);
    expect(slots.every((s) => s !== undefined && s >= 1 && s <= 7)).toBe(true);
  });

  it("gives seven branches seven different colors (a repo like talon-hub)", () => {
    const names = ["a", "b", "c", "d", "e", "f", "g"];
    const many = buildGraphForView({
      commits: [
        commit("c1", [], "2026-01-01T00:00:00Z"),
        ...names.map((n, i) => commit(`t${n}`, ["c1"], `2026-01-0${i + 2}T00:00:00Z`)),
      ],
      localTips: [{ name: "main", tipHash: "c1" }, ...names.map((n) => ({ name: n, tipHash: `t${n}` }))],
      remoteTips: [{ name: "main", tipHash: "c1" }],
      trunkName: "main",
    });
    const slots = many.lanes.filter((l) => l.index !== 0).map((l) => l.colorSlot);
    expect(slots).toHaveLength(7);
    expect(new Set(slots).size).toBe(7);
  });

  it("leaves the trunk on slot 0", () => {
    const compare = buildGraphForView(base);
    expect(slotOf(compare, "main")).toBe(0);
  });
});

describe("where each lane's branch lives", () => {
  const base = { commits, localTips, remoteTips, trunkName: "main", localReach, remoteReach };
  const laneNamed = (g: ReturnType<typeof buildGraphForView>, name: string) =>
    g.lanes.find((l) => l.branchName === name)!;

  it("says whether the branch is on this machine and on GitHub", () => {
    const g = buildGraphForView(base);
    expect(laneNamed(g, "main")).toMatchObject({ onMachine: true, onGithub: true });
    expect(laneNamed(g, "feat")).toMatchObject({ onMachine: true, onGithub: false });
    expect(laneNamed(g, "gh-branch")).toMatchObject({ onMachine: false, onGithub: true });
  });

  it("flags a branch whose local and GitHub pointers are on different commits", () => {
    const g = buildGraphForView(base);
    expect(laneNamed(g, "main").pointersDiffer).toBe(true);
    expect(laneNamed(g, "feat").pointersDiffer).toBeFalsy();
  });

  it("does not flag a branch whose two pointers agree", () => {
    const g = buildGraphForView({
      ...base,
      localTips: [{ name: "main", tipHash: "c2" }],
      remoteTips: [{ name: "main", tipHash: "c2" }],
    });
    expect(laneNamed(g, "main").pointersDiffer).toBeFalsy();
  });
});

describe("hasRemoteTrunk", () => {
  it("is true only when origin has the trunk branch", () => {
    expect(hasRemoteTrunk(remoteTips, "main")).toBe(true);
    expect(hasRemoteTrunk(remoteTips, "master")).toBe(false);
    expect(hasRemoteTrunk([], "main")).toBe(false);
  });
});

describe("buildGraphForView attaches the track model", () => {
  const base = { commits, localTips, remoteTips, trunkName: "main", localReach, remoteReach };

  it("carries a model with a strand per name", () => {
    const graph = buildGraphForView(base);
    expect(graph.tracks).toBeDefined();
    const names = graph.tracks!.tracks.flatMap((t) => t.strands.map((s) => `${s.side}:${s.name}`));
    expect(names).toContain("github:main");
    expect(names).toContain("machine:main");
    expect(names).toContain("machine:feat");
    expect(names).toContain("github:gh-branch");
    expect(graph.tracks!.hasGithub).toBe(true);
  });

  it("has no GitHub strands when GitHub has no copy of the trunk", () => {
    const graph = buildGraphForView({ ...base, remoteTips: [] });
    expect(graph.tracks!.hasGithub).toBe(false);
    expect(graph.tracks!.tracks.every((t) => t.strands.every((s) => s.side === "machine"))).toBe(true);
  });
});
