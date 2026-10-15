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
});
