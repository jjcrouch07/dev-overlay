// test/scanner/remote-tips.test.ts
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getBranchTips, getRemoteBranchTips, getReachableHashes } from "../../src/scanner/git-log";

const execFileAsync = promisify(execFile);
const git = (cwd: string, ...args: string[]) => execFileAsync("git", args, { cwd });
const sha = async (cwd: string, ref: string) => (await git(cwd, "rev-parse", ref)).stdout.trim();

describe("remote tips and reachability", () => {
  let root: string;
  let repoPath: string;
  let baseHash: string;
  let localOnlyHash: string;
  let githubOnlyHash: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "coding-dashboard-remote-"));
    const originPath = join(root, "origin.git");
    const seedPath = join(root, "seed");
    repoPath = join(root, "repo");
    await git(root, "init", "-q", "--bare", originPath);
    await mkdir(seedPath);
    await git(seedPath, "init", "-q", "-b", "main");
    await git(seedPath, "config", "user.email", "test@example.com");
    await git(seedPath, "config", "user.name", "Test");
    await git(seedPath, "remote", "add", "origin", originPath);
    await git(seedPath, "commit", "--allow-empty", "-q", "-m", "base");
    await git(seedPath, "push", "-q", "origin", "main");

    await git(root, "clone", "-q", originPath, repoPath);
    await git(repoPath, "config", "user.email", "test@example.com");
    await git(repoPath, "config", "user.name", "Test");
    baseHash = await sha(repoPath, "HEAD");

    // GitHub gets a commit on main and a branch this machine has never had
    await git(seedPath, "commit", "--allow-empty", "-q", "-m", "github only");
    githubOnlyHash = await sha(seedPath, "HEAD");
    await git(seedPath, "push", "-q", "origin", "main");
    await git(seedPath, "branch", "gh-branch");
    await git(seedPath, "push", "-q", "origin", "gh-branch");
    await git(repoPath, "fetch", "-q", "origin");

    // and this machine gets a commit GitHub lacks
    await git(repoPath, "commit", "--allow-empty", "-q", "-m", "local only");
    localOnlyHash = await sha(repoPath, "HEAD");
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("lists origin's branches without the origin/ prefix and skips origin/HEAD", async () => {
    const tips = await getRemoteBranchTips(repoPath);
    expect(tips.map((t) => t.name).sort()).toEqual(["gh-branch", "main"]);
    expect(tips.find((t) => t.name === "main")?.tipHash).toBe(githubOnlyHash);
  });

  it("returns an empty list when there is no origin", async () => {
    const lonely = join(root, "lonely");
    await mkdir(lonely);
    await git(lonely, "init", "-q");
    expect(await getRemoteBranchTips(lonely)).toEqual([]);
  });

  it("collects every commit reachable from the given tips", async () => {
    const local = await getReachableHashes(repoPath, (await getBranchTips(repoPath)).map((t) => t.tipHash));
    expect(local.has(localOnlyHash)).toBe(true);
    expect(local.has(baseHash)).toBe(true);
    expect(local.has(githubOnlyHash)).toBe(false);

    const remote = await getReachableHashes(repoPath, (await getRemoteBranchTips(repoPath)).map((t) => t.tipHash));
    expect(remote.has(githubOnlyHash)).toBe(true);
    expect(remote.has(localOnlyHash)).toBe(false);
  });

  it("returns an empty set for no tips", async () => {
    expect((await getReachableHashes(repoPath, [])).size).toBe(0);
  });
});
