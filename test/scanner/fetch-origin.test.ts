// test/scanner/fetch-origin.test.ts
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fetchOrigin, getOriginTipHash } from "../../src/scanner/git-log";

const execFileAsync = promisify(execFile);
const git = (cwd: string, ...args: string[]) => execFileAsync("git", args, { cwd });

describe("fetchOrigin", () => {
  let root: string;
  let repoPath: string;
  let otherPath: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "coding-dashboard-fetch-"));
    const originPath = join(root, "origin.git");
    repoPath = join(root, "repo");
    otherPath = join(root, "other");
    await git(root, "init", "-q", "--bare", originPath);
    await mkdir(repoPath);
    await git(repoPath, "init", "-q", "-b", "main");
    await git(repoPath, "config", "user.email", "test@example.com");
    await git(repoPath, "config", "user.name", "Test");
    await git(repoPath, "remote", "add", "origin", originPath);
    await git(repoPath, "commit", "--allow-empty", "-q", "-m", "base");
    await git(repoPath, "push", "-q", "origin", "main");
    await git(root, "clone", "-q", originPath, otherPath);
    await git(otherPath, "config", "user.email", "test@example.com");
    await git(otherPath, "config", "user.name", "Test");
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("brings in commits pushed from elsewhere and reports success", async () => {
    const before = await getOriginTipHash(repoPath, "main");
    await git(otherPath, "commit", "--allow-empty", "-q", "-m", "pushed elsewhere");
    await git(otherPath, "push", "-q", "origin", "main");

    expect(await fetchOrigin(repoPath)).toBe(true);
    expect(await getOriginTipHash(repoPath, "main")).not.toBe(before);
  });

  it("does not touch the local branch or working tree", async () => {
    const head = (await git(repoPath, "rev-parse", "HEAD")).stdout;
    await fetchOrigin(repoPath);
    expect((await git(repoPath, "rev-parse", "HEAD")).stdout).toBe(head);
  });

  it("reports failure instead of throwing when there is no origin", async () => {
    const lonely = join(root, "lonely");
    await mkdir(lonely);
    await git(lonely, "init", "-q");
    expect(await fetchOrigin(lonely)).toBe(false);
  });
});
