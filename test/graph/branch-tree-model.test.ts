import { describe, it, expect } from "vitest";
import { buildBranchTreeModel, MAX_TREE_COMMITS } from "../../src/graph/branch-tree-model";
import type { BranchTip, CommitInfo } from "../../src/types";

const day = (n: number) => `2026-10-${String(n).padStart(2, "0")}T12:00:00Z`;
const c = (hash: string, parents: string[], d: number, message = hash): CommitInfo => ({ hash, parents, refs: [], message, authorDate: day(d) });
const tip = (name: string, tipHash: string): BranchTip => ({ name, tipHash });

// main: m1 - m2 - R(release, merges dev). dev: m1 - d1 - D(merge feat/a) - d2. feat/a: d1 - a1 - a2. feat/open stacked on feat/a: a2 - o1.
const commits: CommitInfo[] = [
  c("R", ["m2", "d2"], 20, "Merge dev: go live"),
  c("d2", ["D"], 19),
  c("o1", ["a2"], 18),
  c("D", ["d1", "a2"], 17, "Merge feat/a: add a"),
  c("a2", ["a1"], 16),
  c("a1", ["d1"], 15),
  c("d1", ["m1"], 14),
  c("m2", ["m1"], 13),
  c("m1", [], 12),
];
const base = {
  repoName: "app",
  commits,
  localTips: [tip("main", "R"), tip("dev", "d2"), tip("feat/a", "a2"), tip("feat/open", "o1")],
  remoteTips: [] as BranchTip[],
  trunkName: "main",
  mergeTarget: "dev",
  hasOrigin: false,
};
const named = (m: ReturnType<typeof buildBranchTreeModel>, n: string) => m.branches.find((b) => b.name === n)!;

describe("buildBranchTreeModel", () => {
  const m = buildBranchTreeModel(base);

  it("puts the trunk first, then the integration branch", () => {
    expect(m.branches.map((b) => b.name).slice(0, 2)).toEqual(["main", "dev"]);
    expect(named(m, "main").trunk).toBe(true);
    expect(named(m, "dev").target).toBe(true);
    expect(m.target).toBe("dev");
  });

  it("forks dev from main, and a stacked branch from the branch under it", () => {
    expect(named(m, "dev").parent).toBe("main");
    expect(named(m, "feat/a").parent).toBe("dev");
    expect(named(m, "feat/open").parent).toBe("feat/a");
    expect(named(m, "feat/open").nOwn).toBe(1);
    expect(named(m, "feat/a").nOwn).toBe(2);
  });

  it("lists each branch's own commits newest first with short hashes, first line only and the author", () => {
    const withAuthor = commits.map((x) => (x.hash === "a2" ? { ...x, hash: "a2abcdef0123", message: "second\nbody", authorName: "Sam R." } : x.hash === "D" ? { ...x, parents: ["d1", "a2abcdef0123"] } : x.hash === "o1" ? { ...x, parents: ["a2abcdef0123"] } : x.hash === "a1" ? x : x));
    const withHash = buildBranchTreeModel({ ...base, commits: withAuthor.map((x) => (x.hash === "a2abcdef0123" ? x : x)), localTips: [tip("main", "R"), tip("dev", "d2"), tip("feat/a", "a2abcdef0123"), tip("feat/open", "o1")] });
    const own = named(withHash, "feat/a").commits;
    expect(own.map((x) => x.hash)).toEqual(["a2abcde", "a1"]);
    expect(own[0]).toEqual({ hash: "a2abcde", message: "second", author: "Sam R.", ms: Date.parse(day(16)) });
    expect(own[1].author).toBeNull();
    expect(named(m, "feat/a").commits.map((x) => x.ms)).toEqual([Date.parse(day(16)), Date.parse(day(15))]);
  });

  it("keeps only the newest MAX_TREE_COMMITS commits but still counts them all in nOwn", () => {
    const n = MAX_TREE_COMMITS + 20;
    const long: CommitInfo[] = [];
    for (let i = n; i >= 1; i--) long.push({ hash: `x${i}`, parents: [i === 1 ? "m" : `x${i - 1}`], refs: [], message: `c${i}`, authorDate: new Date(Date.UTC(2026, 0, 1) + i * 3_600_000).toISOString() });
    long.push(c("m", [], 1));
    const lm = buildBranchTreeModel({ repoName: "app", commits: long, localTips: [tip("main", "m"), tip("feat/long", `x${n}`)], remoteTips: [], trunkName: "main", mergeTarget: "main", hasOrigin: false });
    const b = named(lm, "feat/long");
    expect(b.nOwn).toBe(n);
    expect(b.commits).toHaveLength(MAX_TREE_COMMITS);
    expect(b.commits[0].message).toBe(`c${n}`);
  });

  it("records who ran the merge from the merge commit's author", () => {
    const merge: CommitInfo = { ...c("mg", ["m", "a"], 6), authorName: "Pat" };
    const made: CommitInfo = { ...c("a", ["m"], 5), authorName: "Sam" };
    const lm = buildBranchTreeModel({ repoName: "app", commits: [merge, made, c("m", [], 1)], localTips: [tip("main", "mg"), tip("feat/a", "a")], remoteTips: [], trunkName: "main", mergeTarget: "main", hasOrigin: false });
    expect(lm.hops).toHaveLength(1);
    expect(lm.hops[0]).toMatchObject({ from: "feat/a", into: "main", by: "Pat" });
    expect(named(lm, "feat/a").commits[0].author).toBe("Sam");
  });

  it("reads merges from parents: a branch into dev, dev into main as a release", () => {
    expect(m.hops).toContainEqual({ from: "feat/a", into: "dev", ms: Date.parse(day(17)), hash: "D", side: "a2", kind: "merge", by: null });
    expect(m.hops).toContainEqual({ from: "dev", into: "main", ms: Date.parse(day(20)), hash: "R", kind: "release", by: null });
  });

  it("says where a branch's tip already is", () => {
    expect(named(m, "feat/a").inDev).toBe(true);
    expect(named(m, "feat/a").inMain).toBe(true);
    expect(named(m, "feat/open").inDev).toBe(false);
    expect(named(m, "feat/open").inMain).toBe(false);
  });

  it("counts the trunk's own commits and merges", () => {
    expect(m.direct).toEqual({ direct: 2, merges: 1 });
  });

  it("hides a branch pointing at the same commit as a higher-ranked one", () => {
    const same = buildBranchTreeModel({ ...base, localTips: [...base.localTips, tip("copy-of-open", "o1")] });
    const copy = [named(same, "copy-of-open"), named(same, "feat/open")].find((b) => b.carried);
    expect(copy?.carried).toBeTruthy();
    expect(same.branches.filter((b) => !b.carried).length).toBe(m.branches.length);
  });

  it("is quiet about GitHub when there is no origin", () => {
    expect(m.remoteState).toBe("none");
    expect(named(m, "feat/open").noUp).toBeUndefined();
    expect(named(m, "feat/open").groups[0]).toMatchObject({ n: 1, mo: 1, both: 0, go: 0 });
  });
});

describe("buildBranchTreeModel with a GitHub copy", () => {
  const withOrigin = buildBranchTreeModel({
    ...base,
    hasOrigin: true,
    commits: [c("o2", ["d2"], 21), ...commits],
    localTips: [tip("main", "R"), tip("dev", "d2"), tip("feat/open", "o1")],
    remoteTips: [tip("main", "R"), tip("dev", "d2"), tip("feat/remote-only", "o2")],
    branchSync: [{ name: "dev", state: "ahead", ahead: 2, behind: 1, originHash: "d2", baseHash: null }],
    checkedOut: ["feat/open"],
    squashMerged: ["feat/open"],
  });

  it("tells where each branch lives", () => {
    expect(named(withOrigin, "main").loc).toBe("both");
    expect(named(withOrigin, "feat/open").loc).toBe("local");
    expect(named(withOrigin, "feat/open").noUp).toBe(true);
    expect(named(withOrigin, "feat/remote-only").loc).toBe("github");
  });

  it("carries sync counts, worktrees and squash merges onto the branch", () => {
    expect(named(withOrigin, "dev").sync).toEqual({ ahead: 2, behind: 1 });
    expect(named(withOrigin, "main").sync).toBeNull();
    expect(named(withOrigin, "feat/open").wt).toBe(true);
    expect(named(withOrigin, "feat/open").squash).toBe("dev");
    expect(withOrigin.worktrees).toBe(1);
  });

  it("counts commits as on both sides, Mac only, or GitHub only", () => {
    // feat/a is not a branch here, so feat/open owns a1 and a2 (already on both sides through the merge) as well as its own o1.
    expect(named(withOrigin, "feat/open").groups).toMatchObject([{ n: 2, both: 2 }, { n: 1, mo: 1 }]);
    expect(named(withOrigin, "feat/remote-only").groups[0]).toMatchObject({ n: 1, go: 1, mo: 0, both: 0 });
  });
});

describe("buildBranchTreeModel: ghosts, pulls, stashes", () => {
  it("files a deleted branch under the branch its merge went into", () => {
    const ghostCommits: CommitInfo[] = [
      c("M", ["m2", "g1"], 5, "Merge feat/gone: x"),
      c("m2", ["m1"], 4),
      c("g1", ["m1"], 3),
      c("m1", [], 1),
    ];
    const m = buildBranchTreeModel({
      repoName: "app",
      commits: ghostCommits,
      localTips: [tip("main", "M")],
      remoteTips: [tip("main", "M")],
      trunkName: "main",
      mergeTarget: "main",
      hasOrigin: true,
      ghosts: [{ mergeHash: "M", mergedAt: day(5), mergeMessage: "Merge feat/gone: x", name: "feat/gone", commits: [{ hash: "g1", authorDate: day(3), message: "g1" }], tipHash: "g1", fork: null, nested: [] }],
    });
    expect(m.ghosts).toEqual([
      { ms: Date.parse(day(5)), n: 1, name: "feat/gone", into: "main", hash: "M", gh: true, commits: [{ hash: "g1", message: "g1", author: null, ms: Date.parse(day(3)) }], forkMs: null },
    ]);
    expect(m.hops).toEqual([]);
  });

  it("counts a pull as a pull, not a merge, and skips stash commits", () => {
    const pulled: CommitInfo[] = [
      c("P", ["l1", "o1"], 5, "Merge branch 'main' of github.com:me/app"),
      c("S", ["l1", "i1"], 4, "WIP on main: abc scratch"),
      c("l1", ["m1"], 3),
      c("o1", ["m1"], 3),
      c("i1", ["l1"], 4),
      c("m1", [], 1),
    ];
    const m = buildBranchTreeModel({ repoName: "app", commits: pulled, localTips: [tip("main", "P")], remoteTips: [], trunkName: "main", mergeTarget: "main", hasOrigin: true });
    expect(m.pulls).toBe(1);
    expect(m.hops).toEqual([]);
  });

  it("gives an octopus merge as one hop from every branch it brought in", () => {
    const octo: CommitInfo[] = [
      c("O", ["m1", "a1", "b1"], 9, "Merge branches 'feat/a' and 'feat/b'"),
      c("a1", ["m1"], 4),
      c("b1", ["m1"], 5),
      c("m1", [], 1),
    ];
    const m = buildBranchTreeModel({ repoName: "app", commits: octo, localTips: [tip("main", "O"), tip("feat/a", "a1"), tip("feat/b", "b1")], remoteTips: [], trunkName: "main", mergeTarget: "main", hasOrigin: false });
    expect(m.hops).toHaveLength(1);
    expect(m.hops[0]).toMatchObject({ into: "main", kind: "merge", from: ["feat/a", "feat/b"] });
  });

  it("carries deleted-on-GitHub, uncommitted files and stashes", () => {
    const m = buildBranchTreeModel({
      repoName: "app",
      commits: [c("a1", ["m1"], 4), c("m1", [], 1)],
      localTips: [tip("main", "m1"), tip("feat/a", "a1")],
      remoteTips: [tip("main", "m1")],
      trunkName: "main",
      mergeTarget: "main",
      gone: ["feat/a", "not-a-branch"],
      dirty: { "feat/a": 3 },
      stashes: 2,
      hasOrigin: true,
    });
    const a = m.branches.find((b) => b.name === "feat/a")!;
    expect(a.gone).toBe(true);
    expect(a.dirty).toBe(3);
    expect(m.branches.find((b) => b.name === "main")!.gone).toBeUndefined();
    expect(m.stashes).toBe(2);
  });

  it("carries each checked-out branch's worktree folder and its uncommitted files", () => {
    const m = buildBranchTreeModel({
      repoName: "app",
      commits: [c("a1", ["m1"], 4), c("m1", [], 1)],
      localTips: [tip("main", "m1"), tip("feat/a", "a1")],
      remoteTips: [],
      trunkName: "main",
      mergeTarget: "main",
      checkedOut: ["feat/a"],
      dirty: { "feat/a": 2 },
      worktrees: {
        "feat/a": { path: "/r/.claude/worktrees/a", files: [{ path: "x.ts", status: "changed" }, { path: "y.ts", status: "new" }], total: 2 },
      },
      hasOrigin: false,
    });
    const a = m.branches.find((b) => b.name === "feat/a")!;
    expect(a.wtInfo).toEqual({ path: "/r/.claude/worktrees/a", name: "a", files: [{ path: "x.ts", status: "changed" }, { path: "y.ts", status: "new" }], total: 2 });
    expect(m.branches.find((b) => b.name === "main")!.wtInfo).toBeUndefined();
  });
  it("marks the commits a branch's own GitHub copy lacks", () => {
    const m = buildBranchTreeModel({
      repoName: "app",
      commits: [c("a2", ["a1"], 5), c("a1", ["m1"], 4), c("m1", [], 1)],
      localTips: [tip("main", "m1"), tip("feat/a", "a2")],
      remoteTips: [tip("main", "m1"), tip("feat/a", "a1")],
      trunkName: "main",
      mergeTarget: "main",
      branchSync: [{ name: "feat/a", state: "ahead", ahead: 1, behind: 0, originHash: "a1", baseHash: null }],
      hasOrigin: true,
    });
    const a = m.branches.find((b) => b.name === "feat/a")!;
    expect(a.commits.map((x) => [x.hash, x.unpushed ?? false])).toEqual([["a2", true], ["a1", false]]);
  });
  it("records which branch commit a merge took in, so later commits can sit past the merge", () => {
    const m2 = buildBranchTreeModel({
      repoName: "app",
      commits: [c("a3", ["a2"], 9), c("D", ["d1", "a2"], 7), c("a2", ["a1"], 5), c("a1", ["d1"], 4), c("d1", [], 1)],
      localTips: [tip("dev", "D"), tip("feat/a", "a3")],
      remoteTips: [],
      trunkName: "dev",
      mergeTarget: "dev",
      hasOrigin: false,
    });
    expect(m2.hops.find((h) => h.from === "feat/a")?.side).toBe("a2");
  });
});

describe("buildBranchTreeModel: releases and what is unreleased", () => {
  it("lists each release with the changes, merges and branches it carried, and names it from the nearest tag", () => {
    const m = buildBranchTreeModel({ ...base, tags: [{ name: "v1", ms: Date.parse(day(20)) + 60_000 }] });
    expect(m.releases).toHaveLength(1);
    const r = m.releases[0];
    expect(r.hash).toBe("R");
    expect(r.tag).toBe("v1");
    expect(r.merges).toBe(1);
    expect(r.branches).toEqual(["feat/a"]);
    expect(r.nChanges).toBe(4);
    expect(r.changes.map((x) => x.hash)).toEqual(["d2", "a2", "a1", "d1"]);
    expect(m.unreleased).toBeNull();
  });

  it("describes what dev holds that main does not: real changes, merges and the branches that came in", () => {
    const more: CommitInfo[] = [
      c("g1", ["d3", "f1"], 24, "Merge feat/x: add x"),
      c("f1", ["d3"], 23, "feat: x"),
      c("d3", ["d2"], 22, "fix: y"),
      ...commits,
    ];
    const m = buildBranchTreeModel({ ...base, commits: more, localTips: [tip("main", "R"), tip("dev", "g1"), tip("feat/x", "f1")] });
    expect(m.unreleased).not.toBeNull();
    expect(m.unreleased!.nChanges).toBe(2);
    expect(m.unreleased!.merges).toBe(1);
    expect(m.unreleased!.branches).toEqual(["feat/x"]);
    expect(m.unreleased!.changes.map((x) => x.message)).toEqual(["feat: x", "fix: y"]);
  });

  it("has no releases and nothing unreleased when the repo has no integration branch", () => {
    const m = buildBranchTreeModel({ ...base, mergeTarget: "main", localTips: [tip("main", "R")] });
    expect(m.releases).toEqual([]);
    expect(m.unreleased).toBeNull();
  });
});
