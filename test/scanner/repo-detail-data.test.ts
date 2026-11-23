import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm, mkdir, writeFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { loadRepoDetail } from "../../src/scanner/repo-detail-data";

const run = promisify(execFile);
const git = (cwd: string, ...args: string[]) =>
  run("git", ["-c", "user.email=t@example.com", "-c", "user.name=T", ...args], { cwd });

describe("loadRepoDetail", () => {
  let root: string;
  let repo: string;
  let empty: string;
  let worktree: string;

  beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "coding-dashboard-detail-")));
    repo = join(root, "app");
    await mkdir(repo);
    await git(repo, "init", "-q", "-b", "main");
    await writeFile(join(repo, "a.txt"), "one");
    await git(repo, "add", "-A");
    await git(repo, "commit", "-q", "-m", "first");
    await git(repo, "checkout", "-q", "-b", "feature");
    await writeFile(join(repo, "b.txt"), "two");
    await git(repo, "add", "-A");
    await git(repo, "commit", "-q", "-m", "on feature");
    await git(repo, "checkout", "-q", "main");
    await git(repo, "merge", "--no-ff", "-q", "feature", "-m", "Merge feature");
    worktree = join(root, "app-wt");
    await git(repo, "worktree", "add", "-q", "-b", "wip", worktree);
    empty = join(root, "empty");
    await mkdir(empty);
    await git(empty, "init", "-q", "-b", "main");
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("reads the graph, worktrees and files of a repo", async () => {
    const d = await loadRepoDetail({ repoName: "app", repoPath: repo });
    expect(d.repoName).toBe("app");
    expect(d.graph.commits.map((c) => c.message)).toEqual(expect.arrayContaining(["first", "on feature", "Merge feature"]));
    expect(d.worktrees?.map((w) => w.branch).sort()).toEqual(["main", "wip"]);
    expect(d.worktrees?.find((w) => w.isMain)?.path).toBe(repo);
    expect(d.selectedWorktreePath).toBe(repo);
    expect(d.fileTree.map((n) => n.name)).toEqual(expect.arrayContaining(["a.txt", "b.txt"]));
    expect(d.trunk).toBeUndefined(); // no picker unless asked
  });

  it("lists the files of the chosen worktree", async () => {
    const d = await loadRepoDetail({ repoName: "app", repoPath: repo, worktreePath: worktree });
    expect(d.selectedWorktreePath).toBe(worktree);
  });

  it("includes the trunk picker's data when asked, and honours a chosen trunk", async () => {
    const d = await loadRepoDetail({ repoName: "app", repoPath: repo, withTrunkPicker: true, chosenTrunk: "feature" });
    expect(d.mergeTarget).toBe("feature");
    expect(d.trunk).toMatchObject({ current: "feature", chosen: true, auto: "main" });
    expect(d.trunk?.options).toEqual(expect.arrayContaining(["feature", "main", "wip"]));
  });

  it("says Automatic means the repo's dev branch when it has one", async () => {
    await git(repo, "branch", "dev");
    try {
      const d = await loadRepoDetail({ repoName: "app", repoPath: repo, withTrunkPicker: true });
      expect(d.mergeTarget).toBe("dev");
      expect(d.trunk).toMatchObject({ current: "dev", chosen: false, auto: "dev" });
    } finally {
      await git(repo, "branch", "-D", "dev");
    }
  });

  it("gives an empty graph for a repo with no commits instead of failing", async () => {
    const d = await loadRepoDetail({ repoName: "empty", repoPath: empty });
    expect(d.graph).toEqual({ lanes: [], commits: [] });
    expect(d.originHash).toBeNull();
    expect(d.ahead).toBe(0);
  });

  it("is plain JSON, so a server can send it as is", async () => {
    const d = await loadRepoDetail({ repoName: "app", repoPath: repo });
    expect(JSON.parse(JSON.stringify(d))).toEqual(d);
  });
});

describe("loadRepoDetail: squash merges", () => {
  it("lists a branch squashed into the trunk, and not one that is still open", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "coding-dashboard-squashed-")));
    try {
      const repo = join(root, "app");
      await mkdir(repo);
      await git(repo, "init", "-q", "-b", "main");
      await writeFile(join(repo, "a.txt"), "base\n");
      await git(repo, "add", "-A");
      await git(repo, "commit", "-q", "-m", "base");
      for (const [branch, file] of [["done", "d.txt"], ["open", "o.txt"]]) {
        await git(repo, "checkout", "-q", "-b", branch, "main");
        await writeFile(join(repo, file), "x\n");
        await git(repo, "add", "-A");
        await git(repo, "commit", "-q", "-m", `work on ${branch}`);
      }
      await git(repo, "checkout", "-q", "main");
      await git(repo, "-c", "merge.ff=true", "merge", "--squash", "done"); // global merge.ff=false would refuse --squash
      await git(repo, "commit", "-q", "-m", "feat: done (squashed)");
      const d = await loadRepoDetail({ repoName: "app", repoPath: repo });
      expect(d.squashMerged).toEqual(["done"]);
      const tree = d.branchTree!;
      expect(tree.trunk).toBe("main");
      expect(tree.branches.map((b) => b.name).sort()).toEqual(["done", "main", "open"]);
      expect(tree.branches.find((b) => b.name === "done")).toMatchObject({ squash: "main", parent: "main", nOwn: 1 });
      expect(tree.hasOrigin).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
