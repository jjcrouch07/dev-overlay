// test/scanner/fetch-origin.test.ts
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm, mkdir, writeFile, readFile, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fetchOrigin, fetchOriginDetailed, classifyFetchFailure, getOriginTipHash } from "../../src/scanner/git-log";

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

  it("brings in a branch pushed from elsewhere even when the repo's fetch setting names only main", async () => {
    const sha = (cwd: string, ref: string) => git(cwd, "rev-parse", "--verify", ref).then((r) => r.stdout.trim());
    await git(repoPath, "config", "remote.origin.fetch", "+refs/heads/main:refs/remotes/origin/main");
    await git(otherPath, "checkout", "-q", "-b", "only-on-github");
    await git(otherPath, "commit", "--allow-empty", "-q", "-m", "new branch");
    await git(otherPath, "push", "-q", "origin", "only-on-github");

    expect(await fetchOrigin(repoPath)).toBe(true);

    expect(await sha(repoPath, "origin/only-on-github")).toBe(await sha(otherPath, "HEAD"));
    expect((await git(repoPath, "config", "--get-all", "remote.origin.fetch")).stdout.trim()).toBe("+refs/heads/main:refs/remotes/origin/main"); // config untouched
    await git(repoPath, "config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
  });

  it("reports failure instead of throwing when there is no origin", async () => {
    const lonely = join(root, "lonely");
    await mkdir(lonely);
    await git(lonely, "init", "-q");
    expect(await fetchOrigin(lonely)).toBe(false);
  });
});

describe("classifyFetchFailure", () => {
  // The texts are what git printed when these failures were reproduced.
  it("calls a refused or impossible sign-in an auth failure", () => {
    for (const text of [
      "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
      "fatal: Cannot prompt because user interactivity has been disabled.\nfatal: could not read Username for 'https://github.com': terminal prompts disabled",
      "remote: Invalid username or token. Password authentication is not supported for Git operations.\nfatal: Authentication failed for 'https://github.com/o/r.git/'",
      "git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.",
      "fatal: could not read Password for 'https://me@gitlab.com': terminal prompts disabled",
      // GitLab group with SAML SSO, session expired: captured from the CS 351 repo.
      "remote: Cannot find valid SSO session. Please login via your group's SSO at https://gitlab.com/groups/pcci/-/saml/sso?token=abc\nfatal: unable to access 'https://gitlab.com/pcci/x.git/': The requested URL returned error: 403",
      "fatal: unable to access 'https://gitlab.com/o/r.git/': The requested URL returned error: 401",
    ]) {
      expect(classifyFetchFailure(text), text).toBe("auth");
    }
  });

  it("calls an unreachable remote offline", () => {
    for (const text of [
      "fatal: unable to access 'https://no-such-host.invalid/x.git/': Could not resolve host: no-such-host.invalid",
      "ssh: connect to host github.com port 22: Network is unreachable",
      "fatal: unable to access 'https://github.com/o/r.git/': Failed to connect to github.com port 443 after 3 ms: Couldn't connect to server",
      "kex_exchange_identification: read: Operation timed out",
      "fatal: unable to access 'https://github.com/o/r.git/': Connection timed out after 30001 milliseconds",
    ]) {
      expect(classifyFetchFailure(text), text).toBe("offline");
    }
  });

  it("calls anything else other, including no text at all", () => {
    expect(classifyFetchFailure("fatal: '/nowhere' does not appear to be a git repository")).toBe("other");
    expect(classifyFetchFailure("")).toBe("other");
  });
});

describe("fetchOriginDetailed", () => {
  it("says ok on success", async () => {
    const root = await mkdtemp(join(tmpdir(), "coding-dashboard-detail-"));
    try {
      const originPath = join(root, "origin.git");
      const repo = join(root, "repo");
      await git(root, "init", "-q", "--bare", originPath);
      await git(root, "clone", "-q", originPath, repo);
      expect(await fetchOriginDetailed(repo)).toEqual({ ok: true });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("says why when the fetch fails, with git's own words", async () => {
    const root = await mkdtemp(join(tmpdir(), "coding-dashboard-detail-"));
    try {
      await git(root, "init", "-q", "repo");
      const repo = join(root, "repo");
      await git(repo, "remote", "add", "origin", join(root, "missing.git"));
      const result = await fetchOriginDetailed(repo);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toBe("other");
        expect(result.message).toContain("does not appear to be a git repository");
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("keeps fetchOrigin's true/false answer", async () => {
    const root = await mkdtemp(join(tmpdir(), "coding-dashboard-detail-"));
    try {
      await git(root, "init", "-q", "repo");
      expect(await fetchOrigin(join(root, "repo"))).toBe(false); // no origin at all
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
