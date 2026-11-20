import { describe, it, expect } from "vitest";
import { findFocusedRepo, readFocusedCwd } from "../../src/server/focus";
import type { RepoSummary } from "../../src/types";

const repo = (path: string, worktrees: string[] = []): RepoSummary =>
  ({ path, name: path.split("/").pop(), worktrees: worktrees.map((p) => ({ path: p })) }) as unknown as RepoSummary;

const repos = [
  repo("/c/a", ["/c/a/.claude/worktrees/feat"]),
  repo("/c/ab"),
];

describe("findFocusedRepo", () => {
  it("matches the repo folder itself", () => {
    expect(findFocusedRepo(repos, "/c/a")).toEqual({ repo: "/c/a", worktree: null });
  });
  it("matches a subfolder of a repo", () => {
    expect(findFocusedRepo(repos, "/c/a/src/web")).toEqual({ repo: "/c/a", worktree: null });
  });
  it("matches a linked worktree, even though it sits inside the repo folder", () => {
    expect(findFocusedRepo(repos, "/c/a/.claude/worktrees/feat/src")).toEqual({
      repo: "/c/a",
      worktree: "/c/a/.claude/worktrees/feat",
    });
  });
  it("does not confuse /c/a with /c/ab", () => {
    expect(findFocusedRepo(repos, "/c/ab/x")).toEqual({ repo: "/c/ab", worktree: null });
  });
  it("is null outside every repo or with no cwd", () => {
    expect(findFocusedRepo(repos, "/elsewhere")).toBeNull();
    expect(findFocusedRepo(repos, null)).toBeNull();
  });
});

describe("readFocusedCwd", () => {
  it("asks cmux which workspace is focused, then that workspace's focused folder", async () => {
    const calls: string[][] = [];
    const exec = async (_file: string, args: string[]) => {
      calls.push(args);
      if (args[0] === "identify") return { stdout: JSON.stringify({ focused: { workspace_ref: "workspace:7" } }) };
      return { stdout: "tab=x\ncwd=/old\nfocused_cwd=/c/a/src\ngit_branch=main clean\n" };
    };
    expect(await readFocusedCwd(exec, "cmux")).toBe("/c/a/src");
    expect(calls[1]).toEqual(["sidebar-state", "--workspace", "workspace:7"]);
  });
  it("is null when cmux is missing or answers nonsense", async () => {
    expect(await readFocusedCwd(async () => { throw new Error("ENOENT"); }, "cmux")).toBeNull();
    expect(await readFocusedCwd(async () => ({ stdout: "not json" }), "cmux")).toBeNull();
  });
});
