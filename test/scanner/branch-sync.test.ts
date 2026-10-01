// test/scanner/branch-sync.test.ts
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getBranchTips, getBranchSync } from "../../src/scanner/git-log";

const execFileAsync = promisify(execFile);
const git = (cwd: string, ...args: string[]) => execFileAsync("git", args, { cwd });
const sha = async (cwd: string, ref: string) => (await git(cwd, "rev-parse", ref)).stdout.trim();

describe("getBranchSync", () => {
  let root: string;
  let repoPath: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "coding-dashboard-sync-"));
    const originPath = join(root, "origin.git");
    repoPath = join(root, "repo");
    const otherPath = join(root, "other");
    await git(root, "init", "-q", "--bare", originPath);
    await mkdir(repoPath);
    await git(repoPath, "init", "-q", "-b", "main");
    await git(repoPath, "config", "user.email", "test@example.com");
    await git(repoPath, "config", "user.name", "Test");
    await git(repoPath, "remote", "add", "origin", originPath);
    await git(repoPath, "commit", "--allow-empty", "-q", "-m", "base");
    for (const name of ["main", "synced", "ahead", "behind", "diverged", "stale", "elsewhere"]) {
      await git(repoPath, "branch", "-f", name, "main").catch(() => undefined);
      await git(repoPath, "push", "-q", "origin", `${name}:${name}`);
    }
    await git(repoPath, "branch", "local-only", "main");

    // a second clone pushes the commits that only GitHub has
    await git(root, "clone", "-q", originPath, otherPath);
    await git(otherPath, "config", "user.email", "test@example.com");
    await git(otherPath, "config", "user.name", "Test");
    for (const name of ["behind", "diverged", "stale"]) {
      await git(otherPath, "checkout", "-q", name);
      await git(otherPath, "commit", "--allow-empty", "-q", "-m", `remote ${name}`);
      await git(otherPath, "push", "-q", "origin", name);
    }
    await git(repoPath, "fetch", "-q", "origin");
    // "stale" is behind origin/stale by one commit, but that very commit already sits on another
    // local branch ("carrier"), so nothing in it is new to this machine
    await git(repoPath, "branch", "carrier", "origin/stale");
    // "elsewhere" is ahead of origin/elsewhere by one commit, but that commit is already on
    // GitHub under a different branch name
    await git(repoPath, "checkout", "-q", "elsewhere");
    await git(repoPath, "commit", "--allow-empty", "-q", "-m", "pushed under another name");
    await git(repoPath, "push", "-q", "origin", "elsewhere:other-name");
    // a local branch with no origin twin whose commit is on GitHub under another name...
    await git(repoPath, "branch", "no-twin", "origin/other-name");
    // ...and one carrying a commit that is on no GitHub branch at all
    await git(repoPath, "checkout", "-q", "-b", "unpublished", "main");
    await git(repoPath, "commit", "--allow-empty", "-q", "-m", "unpublished work");

    // and commits that exist only on this machine
    for (const name of ["ahead", "diverged"]) {
      await git(repoPath, "checkout", "-q", name);
      await git(repoPath, "commit", "--allow-empty", "-q", "-m", `local ${name} 1`);
      await git(repoPath, "commit", "--allow-empty", "-q", "-m", `local ${name} 2`);
    }
    await git(repoPath, "checkout", "-q", "main");
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function syncFor(name: string) {
    const all = await getBranchSync(repoPath, await getBranchTips(repoPath));
    const found = all.find((s) => s.name === name);
    if (!found) throw new Error(`no sync entry for ${name}`);
    return found;
  }

  it("reports a branch level with origin as sync", async () => {
    const s = await syncFor("synced");
    expect(s).toMatchObject({ state: "sync", ahead: 0, behind: 0 });
    expect(s.baseHash).toBe(await sha(repoPath, "synced"));
  });

  it("reports unpushed commits as ahead, with the boundary at origin's tip", async () => {
    const s = await syncFor("ahead");
    expect(s).toMatchObject({ state: "ahead", ahead: 2, behind: 0 });
    expect(s.originHash).toBe(await sha(repoPath, "origin/ahead"));
    expect(s.baseHash).toBe(await sha(repoPath, "origin/ahead"));
  });

  it("reports commits only on origin as behind, with the boundary at the local tip", async () => {
    const s = await syncFor("behind");
    expect(s).toMatchObject({ state: "behind", ahead: 0, behind: 1 });
    expect(s.baseHash).toBe(await sha(repoPath, "behind"));
  });

  it("reports both as diverged, with the boundary at the fork point", async () => {
    const s = await syncFor("diverged");
    expect(s).toMatchObject({ state: "diverged", ahead: 2, behind: 1 });
    expect(s.baseHash).toBe(await sha(repoPath, "main"));
  });

  it("counts how many of the unpushed commits are on no GitHub branch at all", async () => {
    expect(await syncFor("ahead")).toMatchObject({ ahead: 2, aheadNew: 2 });
    expect(await syncFor("elsewhere")).toMatchObject({ state: "ahead", ahead: 1, aheadNew: 0 });
  });

  it("counts how many of the commits to pull are on no local branch at all", async () => {
    expect(await syncFor("behind")).toMatchObject({ behind: 1, behindNew: 1 });
    expect(await syncFor("stale")).toMatchObject({ state: "behind", behind: 1, behindNew: 0 });
  });

  it("says how many commits of a branch with no remote twin are on no GitHub branch at all", async () => {
    // the branch NAME is not on GitHub, but all of its commits are, under other names
    expect(await syncFor("no-twin")).toMatchObject({ state: "noUpstream", notOnGithub: 0 });
    expect(await syncFor("local-only")).toMatchObject({ state: "noUpstream", notOnGithub: 0 });
    // one commit exists nowhere on GitHub
    expect(await syncFor("unpublished")).toMatchObject({ state: "noUpstream", notOnGithub: 1 });
  });

  it("reports a branch with no origin ref as noUpstream", async () => {
    const s = await syncFor("local-only");
    expect(s).toMatchObject({ state: "noUpstream", ahead: 0, behind: 0, originHash: null });
  });
});
