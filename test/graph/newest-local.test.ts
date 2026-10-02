// test/graph/newest-local.test.ts
import { describe, it, expect } from "vitest";
import { buildGraphForView } from "../../src/graph/graph-view";
import type { CommitInfo } from "../../src/types";

function c(hash: string, parents: string[], date: string): CommitInfo {
  return { hash, parents, refs: [], message: hash, authorDate: date };
}

// GitHub's main has moved on to g2 (Jan 9). On your machine the newest work is "feat" at f1 (Jan 5).
const commits: CommitInfo[] = [
  c("c1", [], "2026-01-01T00:00:00Z"),
  c("c2", ["c1"], "2026-01-02T00:00:00Z"),
  c("f1", ["c2"], "2026-01-05T00:00:00Z"),
  c("g1", ["c2"], "2026-01-08T00:00:00Z"),
  c("g2", ["g1"], "2026-01-09T00:00:00Z"),
];
const base = {
  commits,
  localTips: [
    { name: "main", tipHash: "c2" },
    { name: "feat", tipHash: "f1" },
  ],
  remoteTips: [{ name: "main", tipHash: "g2" }],
  trunkName: "main",
};

describe("the newest commit on your machine", () => {
  it("is the latest commit among your own branch tips, never GitHub's", () => {
    expect(buildGraphForView({ ...base, view: "compare" }).newestLocalHash).toBe("f1");
    expect(buildGraphForView({ ...base, view: "mine" }).newestLocalHash).toBe("f1");
  });

  it("is not set in the GitHub view, which only draws GitHub's side", () => {
    expect(buildGraphForView({ ...base, view: "gh" }).newestLocalHash).toBeUndefined();
  });

  it("follows your main when that is the newest thing you have", () => {
    const g = buildGraphForView({
      ...base,
      localTips: [{ name: "main", tipHash: "g1" }, { name: "feat", tipHash: "f1" }],
      view: "compare",
    });
    expect(g.newestLocalHash).toBe("g1");
  });

  it("is not set when you have no branches", () => {
    expect(buildGraphForView({ ...base, localTips: [], view: "compare" }).newestLocalHash).toBeUndefined();
  });
});
