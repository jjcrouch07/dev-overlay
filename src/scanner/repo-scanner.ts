import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface RawWorktree {
  path: string;
  branch: string | null;
}

export async function listRepos(vaultRoot: string): Promise<{ name: string; path: string }[]> {
  const entries = await readdir(vaultRoot, { withFileTypes: true });
  const repos: { name: string; path: string }[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const repoPath = join(vaultRoot, entry.name);
    try {
      await stat(join(repoPath, ".git"));
      repos.push({ name: entry.name, path: repoPath });
    } catch {
      // not a git repo, skip
    }
  }
  return repos;
}

export async function listWorktrees(repoPath: string): Promise<RawWorktree[]> {
  const { stdout } = await execFileAsync("git", ["worktree", "list", "--porcelain"], {
    cwd: repoPath,
  });
  const worktrees: RawWorktree[] = [];
  let current: Partial<RawWorktree> | null = null;
  for (const line of stdout.split("\n")) {
    if (line.startsWith("worktree ")) {
      if (current?.path) worktrees.push(current as RawWorktree);
      current = { path: line.slice("worktree ".length), branch: null };
    } else if (line.startsWith("branch ") && current) {
      current.branch = line.slice("branch ".length).replace("refs/heads/", "");
    }
  }
  if (current?.path) worktrees.push(current as RawWorktree);
  return worktrees;
}
