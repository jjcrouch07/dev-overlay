import { describe, it, expect } from "vitest";
import { findGhostBranches, parseBranchName, MAX_MERGES_SCANNED } from "../../src/graph/ghost-branches";
import type { BranchTip, CommitInfo } from "../../src/types";

const c = (hash: string, parents: string[], authorDate: string, message = hash): CommitInfo => ({ hash, parents, refs: [], message, authorDate });
const tip = (name: string, tipHash: string, extraTipHashes?: string[]): BranchTip => ({ name, tipHash, ...(extraTipHashes ? { extraTipHashes } : {}) });

// Newest first, as `git log --all --topo-order` gives them. feature/x forked at m1, was merged at M, then deleted.
const simple: CommitInfo[] = [
  c("M", ["m2", "f2"], "2026-10-05T00:00:00Z", "Merge feature/x: add x"),
  c("m2", ["m1"], "2026-10-04T00:00:00Z"),
  c("f2", ["f1"], "2026-10-03T00:00:00Z"),
  c("f1", ["m1"], "2026-10-02T00:00:00Z"),
  c("m1", [], "2026-10-01T00:00:00Z"),
];
const find = (commits: CommitInfo[], localTips: BranchTip[], remoteTips: BranchTip[] = [], extra: { maxMerges?: number } = {}) =>
  findGhostBranches({ commits, localTips, remoteTips, trunkName: "main", ...extra });

describe("parseBranchName", () => {
  it("reads each merge message format", () => {
    expect(parseBranchName("Merge feature/hcs-sso-handoff: hcs-custom-forms SSO handoff")).toBe("feature/hcs-sso-handoff");
    expect(parseBranchName("Merge branch 'feature/x' into main")).toBe("feature/x");
    expect(parseBranchName("Merge remote-tracking branch 'origin/dev'")).toBe("origin/dev");
    expect(parseBranchName("Merge pull request #12 from acme/feature/x")).toBe("feature/x");
    expect(parseBranchName("Merge feature/x")).toBe("feature/x");
  });
  it("falls back to unnamed branch", () => {
    expect(parseBranchName("Merge main into dev")).toBe("unnamed branch");
    expect(parseBranchName("Fix the thing")).toBe("unnamed branch");
    expect(parseBranchName("")).toBe("unnamed branch");
  });
});

describe("findGhostBranches", () => {
  it("finds a merged branch whose name is gone", () => {
    const [g] = find(simple, [tip("main", "M")]);
    expect(g.mergeHash).toBe("M");
    expect(g.mergedAt).toBe("2026-10-05T00:00:00Z");
    expect(g.name).toBe("feature/x");
    expect(g.tipHash).toBe("f2");
    expect(g.commits.map((x) => x.hash)).toEqual(["f1", "f2"]);
    expect(g.commits[0].authorDate).toBe("2026-10-02T00:00:00Z");
    expect(g.fork).toEqual({ hash: "m1", authorDate: "2026-10-01T00:00:00Z" });
    expect(g.nested).toEqual([]);
  });

  it("finds nothing while the branch still exists locally or on GitHub", () => {
    expect(find(simple, [tip("main", "M"), tip("feature/x", "f2")])).toEqual([]);
    expect(find(simple, [tip("main", "M")], [tip("main", "M"), tip("feature/x", "f2")])).toEqual([]);
  });

  it("counts a branch as alive when only its extra tip still holds the work", () => {
    expect(find(simple, [tip("main", "M"), tip("feature/x", "f1", ["f2"])])).toEqual([]);
  });

  it("counts a branch extended after the merge as alive", () => {
    const longer = [c("f3", ["f2"], "2026-10-06T00:00:00Z"), ...simple];
    expect(find(longer, [tip("main", "M"), tip("feature/x", "f3")])).toEqual([]);
  });

  it("still finds the ghost when another live branch already contains the merge", () => {
    const withDev = [c("d1", ["M"], "2026-10-06T00:00:00Z"), ...simple];
    const found = find(withDev, [tip("main", "M"), tip("dev", "d1")]);
    expect(found.map((g) => g.mergeHash)).toEqual(["M"]);
  });

  it("ignores octopus merges, root commits, and a second parent already in the first parent's history", () => {
    const odd: CommitInfo[] = [
      c("O", ["a", "b", "d"], "2026-10-05T00:00:00Z", "Merge feature/o: octopus"),
      c("S", ["a2", "a1"], "2026-10-04T00:00:00Z", "Merge feature/s: nothing new"),
      c("a2", ["a1"], "2026-10-03T00:00:00Z"),
      c("d", ["a"], "2026-10-02T00:00:00Z"),
      c("b", ["a"], "2026-10-02T00:00:00Z"),
      c("a1", ["a"], "2026-10-01T12:00:00Z"),
      c("a", [], "2026-10-01T00:00:00Z"),
    ];
    expect(find(odd, [tip("main", "O")])).toEqual([]);
  });

  it("nests a merge of a deleted branch inside the deleted branch that carried it", () => {
    // feature/x merged into dev (MF), dev merged into main (MD); both names deleted.
    const nested: CommitInfo[] = [
      c("MD", ["m1", "d2"], "2026-10-10T00:00:00Z", "Merge dev: go live"),
      c("d2", ["MF"], "2026-10-09T00:00:00Z"),
      c("MF", ["d1", "f1"], "2026-10-08T00:00:00Z", "Merge feature/x: add x"),
      c("f1", ["b1"], "2026-10-07T00:00:00Z"),
      c("d1", ["b1"], "2026-10-06T00:00:00Z"),
      c("m1", ["b1"], "2026-10-05T00:00:00Z"),
      c("b1", [], "2026-10-01T00:00:00Z"),
    ];
    const found = find(nested, [tip("main", "MD")]);
    expect(found.map((g) => g.name)).toEqual(["dev"]);
    const dev = found[0];
    expect(dev.commits.map((x) => x.hash).sort()).toEqual(["MF", "d1", "d2", "f1"]);
    expect(dev.nested.map((g) => g.name)).toEqual(["feature/x"]);
    expect(dev.nested[0].commits.map((x) => x.hash)).toEqual(["f1"]);
  });

  it("only checks the newest merges when there are more than the limit", () => {
    const chain: CommitInfo[] = [
      c("M3", ["M2", "g3"], "2026-10-09T00:00:00Z", "Merge three: c"),
      c("g3", ["M1"], "2026-10-08T00:00:00Z"),
      c("M2", ["M1", "g2"], "2026-10-07T00:00:00Z", "Merge two: b"),
      c("g2", ["M0"], "2026-10-06T00:00:00Z"),
      c("M1", ["M0", "g1"], "2026-10-05T00:00:00Z", "Merge one: a"),
      c("g1", ["M0"], "2026-10-04T00:00:00Z"),
      c("M0", [], "2026-10-01T00:00:00Z"),
    ];
    expect(find(chain, [tip("main", "M3")], [], { maxMerges: 2 }).map((g) => g.name)).toEqual(["three", "two"]);
    expect(MAX_MERGES_SCANNED).toBe(300);
  });

  it("ignores merges that only bring the trunk in: a pull, or an update from main", () => {
    const pull: CommitInfo[] = [
      c("P", ["l2", "o2"], "2026-10-05T00:00:00Z", "Merge branch 'main' of github.com:me/repo"),
      c("l2", ["b"], "2026-10-04T00:00:00Z"),
      c("o2", ["b"], "2026-10-03T00:00:00Z"),
      c("b", [], "2026-10-01T00:00:00Z"),
    ];
    expect(find(pull, [tip("main", "P")])).toEqual([]);
    const update: CommitInfo[] = [
      c("U", ["f1", "m2"], "2026-10-05T00:00:00Z", "Merge branch 'main' into feature/x"),
      c("m2", ["b"], "2026-10-04T00:00:00Z"),
      c("f1", ["b"], "2026-10-03T00:00:00Z"),
      c("b", [], "2026-10-01T00:00:00Z"),
    ];
    expect(find(update, [tip("main", "m2"), tip("feature/x", "U")])).toEqual([]);
    const tracking = [c("T", ["l2", "o2"], "2026-10-05T00:00:00Z", "Merge remote-tracking branch 'origin/main'"), ...pull.slice(1)];
    expect(find(tracking, [tip("main", "T")])).toEqual([]);
  });

  it("ignores a pull merge on any branch, not only the trunk", () => {
    const pull: CommitInfo[] = [
      c("P", ["l2", "o2"], "2026-10-05T00:00:00Z", "Merge branch 'dev' of github.com:me/repo"),
      c("l2", ["b"], "2026-10-04T00:00:00Z"),
      c("o2", ["b"], "2026-10-03T00:00:00Z"),
      c("b", [], "2026-10-01T00:00:00Z"),
    ];
    expect(find(pull, [tip("main", "b"), tip("dev", "P")])).toEqual([]);
  });

  it("starts the branch where it grew from, not at a later sync with main, and does not nest the sync", () => {
    // feature/x forked at b, merged main into itself at S, was merged at M and deleted.
    const synced: CommitInfo[] = [
      c("M", ["m3", "f2"], "2026-10-06T00:00:00Z", "Merge feature/x: add x"),
      c("m3", ["m2"], "2026-10-05T00:00:00Z"),
      c("f2", ["S"], "2026-10-04T00:00:00Z"),
      c("S", ["f1", "m2"], "2026-10-03T00:00:00Z", "Merge branch 'main' into feature/x"),
      c("m2", ["b"], "2026-10-02T12:00:00Z"),
      c("f1", ["b"], "2026-10-02T00:00:00Z"),
      c("b", [], "2026-10-01T00:00:00Z"),
    ];
    const found = find(synced, [tip("main", "M")]);
    expect(found).toHaveLength(1);
    expect(found[0].name).toBe("feature/x");
    expect(found[0].fork).toEqual({ hash: "b", authorDate: "2026-10-01T00:00:00Z" });
    expect(found[0].commits.map((x) => x.hash)).toEqual(["f1", "S", "f2"]);
    expect(found[0].nested).toEqual([]);
  });

  it("finds a branch merged at the tip of a long history", () => {
    const base: CommitInfo[] = [];
    for (let i = 2000; i >= 1; i--) base.push(c(`h${i}`, [i === 1 ? "" : `h${i - 1}`].filter(Boolean), new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString()));
    const log = [
      c("M", ["h2000", "g2"], "2026-12-01T00:00:00Z", "Merge feature/long: x"),
      c("g2", ["g1"], "2026-11-30T00:00:00Z"),
      c("g1", ["h1500"], "2026-11-29T00:00:00Z"),
      ...base,
    ];
    const [g] = find(log, [tip("main", "M")]);
    expect(g.commits.map((x) => x.hash)).toEqual(["g1", "g2"]);
    expect(g.fork?.hash).toBe("h1500");
  });
});
