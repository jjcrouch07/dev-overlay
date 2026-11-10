import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface RawWorktree {
  path: string;
  branch: string | null;
}

export interface ScannedRepo {
  name: string;
  path: string;
  /** The subfolder the repo sits in (its group). Unset for a repo directly under the root. */
  group?: string;
}

async function isRepo(dir: string): Promise<boolean> {
  try {
    await stat(join(dir, ".git"));
    return true;
  } catch {
    return false;
  }
}

/**
 * Repos under the root: a folder with .git is a repo; a plain folder is a group whose direct children
 * with .git are its repos. Dot folders are skipped and nothing deeper than one group level is read.
 */
export async function listRepos(vaultRoot: string): Promise<ScannedRepo[]> {
  const repos: ScannedRepo[] = [];
  for (const entry of await readdir(vaultRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const dir = join(vaultRoot, entry.name);
    if (await isRepo(dir)) {
      repos.push({ name: entry.name, path: dir });
      continue;
    }
    let children;
    try {
      children = await readdir(dir, { withFileTypes: true });
    } catch {
      continue; // unreadable folder, skip
    }
    for (const child of children) {
      if (!child.isDirectory() || child.name.startsWith(".")) continue;
      const childPath = join(dir, child.name);
      if (await isRepo(childPath)) repos.push({ name: child.name, path: childPath, group: entry.name });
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
