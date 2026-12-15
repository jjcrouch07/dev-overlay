import { describe, it, expect } from "vitest";
import { parseRoute, repoHash, nextPollDelay } from "../../src/web/route";

describe("parseRoute", () => {
  it("is the list when there is no repo in the address", () => {
    expect(parseRoute("")).toEqual({ repo: null, worktree: null });
    expect(parseRoute("#")).toEqual({ repo: null, worktree: null });
    expect(parseRoute("#something=else")).toEqual({ repo: null, worktree: null });
  });

  it("reads a repo and an optional worktree, decoding both", () => {
    const repo = "/Users/me/dev/Coding/Work/work forms";
    const wt = "/Users/me/dev/Coding/Work/work forms/.claude/worktrees/feat";
    expect(parseRoute(repoHash(repo))).toEqual({ repo, worktree: null });
    expect(parseRoute(repoHash(repo, wt))).toEqual({ repo, worktree: wt });
  });

  it("ignores a worktree that is the repo itself", () => {
    expect(repoHash("/a/b", "/a/b")).toBe("#repo=%2Fa%2Fb");
  });

  it("treats a broken encoding as the list instead of throwing", () => {
    expect(parseRoute("#repo=%E0%A4%A")).toEqual({ repo: null, worktree: null });
  });
});

describe("nextPollDelay", () => {
  it("polls fast while things change, then backs off, and never goes past a minute", () => {
    expect(nextPollDelay(0)).toBe(15_000);
    expect(nextPollDelay(2)).toBe(15_000);
    expect(nextPollDelay(3)).toBe(30_000);
    expect(nextPollDelay(5)).toBe(30_000);
    expect(nextPollDelay(6)).toBe(60_000);
    expect(nextPollDelay(500)).toBe(60_000);
  });
});
