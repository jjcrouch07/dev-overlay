import { isAbsolute, relative } from "node:path";
import type { RepoSummary } from "../types";

export interface FocusedRepo {
  repo: string;
  /** A linked worktree to show, or null for the repo's own folder. */
  worktree: string | null;
}

type Exec = (file: string, args: string[]) => Promise<{ stdout: string }>;

function isInside(root: string, file: string): boolean {
  const rel = relative(root, file);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * Which scanned repo (and linked worktree) a folder belongs to. A worktree usually sits inside its repo's
 * folder, so the deepest match wins. Null when the folder is in none of them.
 */
export function findFocusedRepo(repos: RepoSummary[], cwd: string | null): FocusedRepo | null {
  if (!cwd || !isAbsolute(cwd)) return null;
  let best: { repo: string; worktree: string | null; depth: number } | null = null;
  const consider = (repo: string, worktree: string | null, root: string): void => {
    if (isInside(root, cwd) && (!best || root.length > best.depth)) best = { repo, worktree, depth: root.length };
  };
  for (const r of repos) {
    consider(r.path, null, r.path);
    for (const wt of r.worktrees) if (wt.path !== r.path) consider(r.path, wt.path, wt.path);
  }
  return best ? { repo: (best as { repo: string }).repo, worktree: (best as { worktree: string | null }).worktree } : null;
}

/**
 * The folder the focused cmux workspace is working in, or null when cmux isn't there. Read-only: it only
 * asks cmux two questions and never sends it anything to run.
 */
export async function readFocusedCwd(exec: Exec, cmux: string): Promise<string | null> {
  try {
    const identify = JSON.parse((await exec(cmux, ["identify"])).stdout) as { focused?: { workspace_ref?: unknown } };
    const ref = identify.focused?.workspace_ref;
    if (typeof ref !== "string") return null;
    const state = (await exec(cmux, ["sidebar-state", "--workspace", ref])).stdout;
    const line = state.split("\n").find((l) => l.startsWith("focused_cwd="));
    return line ? line.slice("focused_cwd=".length).trim() || null : null;
  } catch {
    return null;
  }
}
