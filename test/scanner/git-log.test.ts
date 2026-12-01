// test/scanner/git-log.test.ts
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  getCommitLog,
  getOriginStatus,
  pickTrunkBranch,
  pickMergeTarget,
  getOriginTipHash,
  getHeadCommit,
  getAheadCount,
  getGithubRemote,
  isSquashMerged,
  getGoneBranches,
  getStashCount,
  getDirtyCount,
  getDirtyFiles,
  parseDirtyFiles,
  getCommitFiles,
} from "../../src/scanner/git-log";

const execFileAsync = promisify(execFile);

describe("git-log", () => {
  let root: string;
  let repoPath: string;
  let originPath: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "coding-dashboard-git-"));
    originPath = join(root, "origin.git");
    repoPath = join(root, "repo");
    await execFileAsync("git", ["init", "-q", "--bare", originPath]);
    await mkdir(repoPath);
    await execFileAsync("git", ["init", "-q"], { cwd: repoPath });
    await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: repoPath });
    await execFileAsync("git", ["config", "user.name", "Test"], { cwd: repoPath });
    await execFileAsync("git", ["remote", "add", "origin", originPath], { cwd: repoPath });
    await execFileAsync("git", ["commit", "--allow-empty", "-q", "-m", "first"], { cwd: repoPath });
    await execFileAsync("git", ["push", "-q", "-u", "origin", "HEAD:main"], { cwd: repoPath });
    await execFileAsync("git", ["commit", "--allow-empty", "-q", "-m", "second"], { cwd: repoPath });
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("parses commit log newest first with hash/parents/message", async () => {
    const commits = await getCommitLog(repoPath);
    expect(commits).toHaveLength(2);
    expect(commits[0].message).toBe("second");
    expect(commits[0].parents).toEqual([commits[1].hash]);
    expect(commits[1].parents).toEqual([]);
  });

  it("records who authored each commit", async () => {
    const commits = await getCommitLog(repoPath);
    expect(commits.map((c) => c.authorName)).toEqual(["Test", "Test"]);
  });

  it("keeps the author on the HEAD commit too", async () => {
    const head = await getHeadCommit(repoPath);
    expect(head?.authorName).toBe("Test");
  });

  it("reports ahead count against origin", async () => {
    const status = await getOriginStatus(repoPath);
    expect(status.hasUpstream).toBe(true);
    expect(status.ahead).toBe(1);
    expect(status.behind).toBe(0);
  });

  it("handles a freshly initialized repo with no commits without throwing", async () => {
    const emptyRepo = join(root, "empty");
    await mkdir(emptyRepo);
    await execFileAsync("git", ["init", "-q"], { cwd: emptyRepo });
    const commits = await getCommitLog(emptyRepo);
    expect(commits).toEqual([]);
    const status = await getOriginStatus(emptyRepo);
    expect(status.hasUpstream).toBe(false);
    expect(status.ahead).toBe(0);
  });

  it("resolves origin/main to the commit it actually points at, not local HEAD", async () => {
    const commits = await getCommitLog(repoPath);
    const localHead = commits[0].hash; // "second" — not yet pushed
    const originTip = await getOriginTipHash(repoPath, "main");
    expect(originTip).not.toBe(localHead);
    expect(originTip).toBe(commits[1].hash); // "first" — what was pushed
  });

  it("returns null when the branch has no upstream ref", async () => {
    const emptyRepo = join(root, "no-upstream");
    await mkdir(emptyRepo);
    await execFileAsync("git", ["init", "-q"], { cwd: emptyRepo });
    await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: emptyRepo });
    await execFileAsync("git", ["config", "user.name", "Test"], { cwd: emptyRepo });
    await execFileAsync("git", ["commit", "--allow-empty", "-q", "-m", "solo"], { cwd: emptyRepo });
    expect(await getOriginTipHash(emptyRepo, "main")).toBeNull();
  });

  it("parses an SSH GitHub remote", async () => {
    const ghRepo = join(root, "gh-ssh");
    await mkdir(ghRepo);
    await execFileAsync("git", ["init", "-q"], { cwd: ghRepo });
    await execFileAsync("git", ["remote", "add", "origin", "git@github.com:acme/widgets.git"], {
      cwd: ghRepo,
    });
    expect(await getGithubRemote(ghRepo)).toEqual({ owner: "acme", repo: "widgets" });
  });

  it("parses an HTTPS GitHub remote with .git suffix", async () => {
    const ghRepo = join(root, "gh-https-git");
    await mkdir(ghRepo);
    await execFileAsync("git", ["init", "-q"], { cwd: ghRepo });
    await execFileAsync("git", ["remote", "add", "origin", "https://github.com/acme/widgets.git"], {
      cwd: ghRepo,
    });
    expect(await getGithubRemote(ghRepo)).toEqual({ owner: "acme", repo: "widgets" });
  });

  it("parses an HTTPS GitHub remote without .git suffix", async () => {
    const ghRepo = join(root, "gh-https-nogit");
    await mkdir(ghRepo);
    await execFileAsync("git", ["init", "-q"], { cwd: ghRepo });
    await execFileAsync("git", ["remote", "add", "origin", "https://github.com/acme/widgets"], {
      cwd: ghRepo,
    });
    expect(await getGithubRemote(ghRepo)).toEqual({ owner: "acme", repo: "widgets" });
  });

  it("returns null for a non-GitHub remote", async () => {
    const glRepo = join(root, "gitlab");
    await mkdir(glRepo);
    await execFileAsync("git", ["init", "-q"], { cwd: glRepo });
    await execFileAsync("git", ["remote", "add", "origin", "git@gitlab.com:acme/widgets.git"], {
      cwd: glRepo,
    });
    expect(await getGithubRemote(glRepo)).toBeNull();
  });

  it("returns null when there is no origin remote", async () => {
    const noOriginRepo = join(root, "no-origin");
    await mkdir(noOriginRepo);
    await execFileAsync("git", ["init", "-q"], { cwd: noOriginRepo });
    expect(await getGithubRemote(noOriginRepo)).toBeNull();
  });

  it("gets the HEAD commit of a specific worktree, not repo-wide history", async () => {
    const detachedPath = join(root, "wt-detached");
    await execFileAsync("git", ["worktree", "add", "--detach", detachedPath, "HEAD~1"], {
      cwd: repoPath,
    });
    const mainHead = await getHeadCommit(repoPath);
    const detachedHead = await getHeadCommit(detachedPath);
    expect(mainHead?.message).toBe("second");
    expect(detachedHead?.message).toBe("first");
  });

  it("returns null HEAD commit for an unborn (zero-commit) repo", async () => {
    const emptyRepo = join(root, "empty-head");
    await mkdir(emptyRepo);
    await execFileAsync("git", ["init", "-q"], { cwd: emptyRepo });
    expect(await getHeadCommit(emptyRepo)).toBeNull();
  });

  it("counts commits between two refs", async () => {
    const originTip = await getOriginTipHash(repoPath, "main");
    const count = await getAheadCount(repoPath, originTip!, "main");
    expect(count).toBe(1);
  });

  it("counts zero when the ref is already at the target", async () => {
    const originTip = await getOriginTipHash(repoPath, "main");
    const count = await getAheadCount(repoPath, originTip!, originTip!);
    expect(count).toBe(0);
  });
});

describe("pickTrunkBranch", () => {
  it("prefers main", () => {
    expect(
      pickTrunkBranch([
        { name: "develop", tipHash: "a" },
        { name: "main", tipHash: "b" },
      ])
    ).toBe("main");
  });

  it("falls back to master when there is no main", () => {
    expect(
      pickTrunkBranch([
        { name: "master", tipHash: "a" },
        { name: "feature", tipHash: "b" },
      ])
    ).toBe("master");
  });

  it("falls back to the alphabetically first branch otherwise", () => {
    expect(
      pickTrunkBranch([
        { name: "zeta", tipHash: "a" },
        { name: "alpha", tipHash: "b" },
      ])
    ).toBe("alpha");
  });
});

describe("pickMergeTarget", () => {
  const tips = [
    { name: "Development", tipHash: "a" },
    { name: "main", tipHash: "b" },
  ];
  it("uses the branch the user chose when it exists", () => {
    expect(pickMergeTarget(tips, "Development")).toBe("Development");
  });
  it("finds the integration branch by itself when nothing is chosen", () => {
    expect(pickMergeTarget(tips, undefined)).toBe("Development");
    expect(pickMergeTarget([{ name: "main", tipHash: "b" }, { name: "dev", tipHash: "c" }], undefined)).toBe("dev");
  });
  it("falls back to the trunk when the repo has no integration branch", () => {
    expect(pickMergeTarget([{ name: "main", tipHash: "b" }, { name: "feat/x", tipHash: "c" }], undefined)).toBe("main");
  });
  it("ignores a chosen branch that no longer exists", () => {
    expect(pickMergeTarget(tips, "gone")).toBe("Development");
  });
});

describe("git-log: stash", () => {
  it("leaves stash commits out of the log", async () => {
    const root = await mkdtemp(join(tmpdir(), "coding-dashboard-stash-"));
    try {
      const git = (...args: string[]) => execFileAsync("git", args, { cwd: root });
      await git("init", "-q");
      await git("config", "user.email", "test@example.com");
      await git("config", "user.name", "Test");
      await writeFile(join(root, "a.txt"), "one");
      await git("add", ".");
      await git("commit", "-q", "-m", "first");
      await writeFile(join(root, "a.txt"), "two");
      await git("stash", "push", "-q", "-m", "scratch");
      const commits = await getCommitLog(root);
      expect(commits.map((c) => c.message)).toEqual(["first"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("git-log: squash merges", () => {
  it("spots a branch whose change landed on the target as one new commit", async () => {
    const root = await mkdtemp(join(tmpdir(), "coding-dashboard-squash-"));
    try {
      const git = (...args: string[]) => execFileAsync("git", args, { cwd: root });
      await git("init", "-q", "-b", "main");
      await git("config", "user.email", "test@example.com");
      await git("config", "user.name", "Test");
      await writeFile(join(root, "a.txt"), "base\n");
      await git("add", ".");
      await git("commit", "-q", "-m", "base");
      await git("checkout", "-q", "-b", "feature/x");
      await writeFile(join(root, "b.txt"), "one\n");
      await git("add", ".");
      await git("commit", "-q", "-m", "x1");
      await writeFile(join(root, "c.txt"), "two\n");
      await git("add", ".");
      await git("commit", "-q", "-m", "x2");
      await git("checkout", "-q", "-b", "feature/open", "main");
      await writeFile(join(root, "d.txt"), "unmerged\n");
      await git("add", ".");
      await git("commit", "-q", "-m", "open1");
      await git("checkout", "-q", "main");
      await git("-c", "merge.ff=true", "merge", "--squash", "feature/x"); // a global merge.ff=false would refuse --squash
      await git("commit", "-q", "-m", "feat: x (squashed)");
      expect(await isSquashMerged(root, "main", "feature/x")).toBe(true);
      expect(await isSquashMerged(root, "main", "feature/open")).toBe(false);
      expect(await isSquashMerged(root, "main", "main")).toBe(false);
      expect(await isSquashMerged(root, "main", "no-such-branch")).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("git-log: what is not on any branch or on GitHub", () => {
  it("finds branches whose copy on the remote was deleted, counts stashes and uncommitted files", async () => {
    const root = await mkdtemp(join(tmpdir(), "coding-dashboard-gone-"));
    try {
      const origin = join(root, "origin.git");
      const repo = join(root, "repo");
      await execFileAsync("git", ["init", "-q", "--bare", "-b", "main", origin]);
      await mkdir(repo);
      const git = (...args: string[]) => execFileAsync("git", args, { cwd: repo });
      await git("init", "-q", "-b", "main");
      await git("config", "user.email", "test@example.com");
      await git("config", "user.name", "Test");
      await git("remote", "add", "origin", origin);
      await writeFile(join(repo, "a.txt"), "one");
      await git("add", ".");
      await git("commit", "-q", "-m", "first");
      await git("push", "-q", "-u", "origin", "main");
      await git("checkout", "-q", "-b", "feat/x");
      await git("push", "-q", "-u", "origin", "feat/x");
      await git("checkout", "-q", "main");
      expect(await getGoneBranches(repo)).toEqual([]);
      await execFileAsync("git", ["branch", "-D", "feat/x"], { cwd: origin });
      await git("fetch", "-q", "--prune");
      expect(await getGoneBranches(repo)).toEqual(["feat/x"]);

      expect(await getStashCount(repo)).toBe(0);
      expect(await getDirtyCount(repo)).toBe(0);
      await writeFile(join(repo, "a.txt"), "two");
      await writeFile(join(repo, "new.txt"), "n");
      expect(await getDirtyCount(repo)).toBe(2);
      expect(await getDirtyFiles(repo)).toEqual([
        { path: "a.txt", status: "changed" },
        { path: "new.txt", status: "new" },
      ]);
      await git("stash", "push", "-q", "-m", "scratch");
      expect(await getStashCount(repo)).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("lists the files a commit changed, with line counts", async () => {
    const dir = await mkdtemp(join(tmpdir(), "coding-dashboard-files-"));
    try {
      const git = (...args: string[]) => execFileAsync("git", args, { cwd: dir });
      await git("init", "-q", "-b", "main");
      await git("config", "user.email", "test@example.com");
      await git("config", "user.name", "Test");
      await writeFile(join(dir, "a.txt"), "one\ntwo\n");
      await git("add", ".");
      await git("commit", "-q", "-m", "first");
      await writeFile(join(dir, "a.txt"), "one\nthree\nfour\n");
      await writeFile(join(dir, "b.bin"), Buffer.from([0, 1, 2, 0, 255]));
      await git("add", ".");
      await git("commit", "-q", "-m", "second");
      const head = (await git("rev-parse", "HEAD")).stdout.trim();
      const files = await getCommitFiles(dir, head.slice(0, 7));
      expect(files).toEqual([
        { path: "a.txt", add: 2, del: 1 },
        { path: "b.bin", add: null, del: null },
      ]);
      await git("checkout", "-q", "-b", "side");
      await writeFile(join(dir, "c.txt"), "c");
      await git("add", ".");
      await git("commit", "-q", "-m", "side");
      await git("checkout", "-q", "main");
      await git("merge", "--no-ff", "-q", "-m", "merge side", "side");
      expect(await getCommitFiles(dir, (await git("rev-parse", "HEAD")).stdout.trim())).toEqual([]);
      await expect(getCommitFiles(dir, "--output=x")).rejects.toThrow();
      await expect(getCommitFiles(dir, "ABCDEF1")).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("parseDirtyFiles", () => {
  it("reads git status -z output into changed and new files", () => {
    const out = [" M src/a.ts", "M  src/staged.ts", "?? new file.txt", "A  added.ts", "R  new-name.ts", "old-name.ts", " D gone.ts", ""].join("\0");
    expect(parseDirtyFiles(out)).toEqual([
      { path: "src/a.ts", status: "changed" },
      { path: "src/staged.ts", status: "changed" },
      { path: "new file.txt", status: "new" },
      { path: "added.ts", status: "new" },
      { path: "new-name.ts", status: "changed" },
      { path: "gone.ts", status: "changed" },
    ]);
  });

  it("answers [] for a clean tree", () => {
    expect(parseDirtyFiles("")).toEqual([]);
  });
});
