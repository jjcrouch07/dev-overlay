// test/scanner/fetch-origin.test.ts
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm, mkdir, writeFile, readFile, chmod } from "node:fs/promises";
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

  it("tells Git Credential Manager never to open a browser or ask anything, whatever the user's own environment says", async () => {
    // A hook runs inside the fetch with the fetch's environment, so it shows what git was given.
    const seen = join(root, "gcm-seen.txt");
    const hook = join(repoPath, ".git", "hooks", "reference-transaction");
    await writeFile(hook, `#!/bin/sh\nprintf '%s' "$GCM_INTERACTIVE" > '${seen}'\n`);
    await chmod(hook, 0o755);
    const saved = process.env.GCM_INTERACTIVE;
    process.env.GCM_INTERACTIVE = "auto";
    try {
      await git(otherPath, "checkout", "-q", "main");
      await git(otherPath, "commit", "--allow-empty", "-q", "-m", "so the fetch has something to update");
      await git(otherPath, "push", "-q", "origin", "main");
      expect(await fetchOrigin(repoPath)).toBe(true);
      expect(await readFile(seen, "utf8")).toBe("never");
    } finally {
      if (saved === undefined) delete process.env.GCM_INTERACTIVE;
      else process.env.GCM_INTERACTIVE = saved;
      await rm(hook, { force: true });
    }
  });

  it("does not touch the local branch or working tree", async () => {
    const head = (await git(repoPath, "rev-parse", "HEAD")).stdout;
    await fetchOrigin(repoPath);
    expect((await git(repoPath, "rev-parse", "HEAD")).stdout).toBe(head);
  });

  it("drops the remote-tracking ref of a branch deleted on origin, and leaves a local branch of that name alone", async () => {
    const sha = (cwd: string, ref: string) => git(cwd, "rev-parse", "--verify", ref).then((r) => r.stdout.trim());
    await git(otherPath, "checkout", "-q", "-b", "gone");
    await git(otherPath, "commit", "--allow-empty", "-q", "-m", "on gone");
    await git(otherPath, "push", "-q", "origin", "gone");
    expect(await fetchOrigin(repoPath)).toBe(true);
    const tip = await sha(repoPath, "origin/gone");
    await git(repoPath, "branch", "gone", "origin/gone"); // local work on the same name

    await git(otherPath, "push", "-q", "origin", "--delete", "gone");
    expect(await fetchOrigin(repoPath)).toBe(true);

    await expect(sha(repoPath, "origin/gone")).rejects.toThrow();
    expect(await sha(repoPath, "gone")).toBe(tip);
  });

  it("reports failure instead of throwing when there is no origin", async () => {
    const lonely = join(root, "lonely");
    await mkdir(lonely);
    await git(lonely, "init", "-q");
    expect(await fetchOrigin(lonely)).toBe(false);
  });
});
