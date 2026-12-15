// test/scanner/repo-scanner.test.ts
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm, mkdir, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { listRepos, listWorktrees } from "../../src/scanner/repo-scanner";

const execFileAsync = promisify(execFile);

describe("repo-scanner", () => {
  let vaultRoot: string;
  let repoPath: string;

  beforeAll(async () => {
    vaultRoot = await realpath(await mkdtemp(join(tmpdir(), "coding-dashboard-vault-")));
    repoPath = join(vaultRoot, "sample-repo");
    await mkdir(repoPath);
    await execFileAsync("git", ["init", "-q"], { cwd: repoPath });
    await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: repoPath });
    await execFileAsync("git", ["config", "user.name", "Test"], { cwd: repoPath });
    await execFileAsync("git", ["commit", "--allow-empty", "-q", "-m", "init"], { cwd: repoPath });
    await mkdir(join(vaultRoot, "not-a-repo"));
  });

  afterAll(async () => {
    await rm(vaultRoot, { recursive: true, force: true });
  });

  it("lists only directories containing .git", async () => {
    const repos = await listRepos(vaultRoot);
    expect(repos).toEqual([{ name: "sample-repo", path: repoPath }]);
  });

  it("reads a plain subfolder as a group and the repos directly inside it as its repos", async () => {
    const group = join(vaultRoot, "Alpha");
    const nested = join(group, "forms");
    await mkdir(nested, { recursive: true });
    await mkdir(join(nested, ".git"));
    await mkdir(join(group, "notes")); // a plain folder inside a group: not a repo, not a group
    await mkdir(join(group, "deep", "too-deep", ".git"), { recursive: true }); // two levels down: ignored
    await mkdir(join(vaultRoot, ".hidden", "secret", ".git"), { recursive: true }); // dot folders are not groups
    try {
      const repos = await listRepos(vaultRoot);
      const sorted = [...repos].sort((a, b) => a.path.localeCompare(b.path));
      expect(sorted).toEqual([
        { name: "forms", path: nested, group: "Alpha" },
        { name: "sample-repo", path: repoPath },
      ]);
    } finally {
      await rm(group, { recursive: true, force: true });
      await rm(join(vaultRoot, ".hidden"), { recursive: true, force: true });
    }
  });

  it("lists the main worktree with its branch", async () => {
    const worktrees = await listWorktrees(repoPath);
    expect(worktrees).toHaveLength(1);
    expect(worktrees[0].path).toBe(repoPath);
    expect(worktrees[0].branch).toMatch(/^(main|master)$/);
  });

  it("reports branch as null for a detached-HEAD worktree", async () => {
    const detachedPath = join(vaultRoot, "detached-checkout");
    await execFileAsync("git", ["worktree", "add", "--detach", detachedPath], { cwd: repoPath });
    const worktrees = await listWorktrees(repoPath);
    const detached = worktrees.find((w) => w.path === detachedPath);
    expect(detached?.branch).toBeNull();
  });
});
