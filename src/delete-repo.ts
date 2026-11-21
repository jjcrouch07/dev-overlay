import { isAbsolute, relative, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { realpathSync } from "node:fs";

const execFileAsync = promisify(execFile);

export interface SafetyContext {
  /** Folders the dashboard scans for repos. A deletable repo must sit strictly inside one. */
  roots: string[];
  home: string;
  vaultRoot: string;
  isDirectory: (path: string) => boolean;
  hasGit: (path: string) => boolean;
}

/** True when `child` is strictly inside `parent` (not equal, not above, not a look-alike prefix). */
function isStrictlyInside(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/** Why `path` must not be deleted, or null when it is safe to move to the Trash. */
export function checkDeleteSafety(path: string, ctx: SafetyContext): string | null {
  if (!path || !isAbsolute(path)) return "The repo path is not an absolute path.";
  const target = resolve(path);
  if (target === resolve(ctx.home)) return "That is your home folder.";
  if (ctx.vaultRoot && target === resolve(ctx.vaultRoot)) return "That is the folder the dashboard scans.";
  if (!ctx.roots.some((root) => root && isStrictlyInside(target, resolve(root)))) {
    return "It is not inside a scanned folder.";
  }
  if (!ctx.isDirectory(target)) return "It is not a folder.";
  if (!ctx.hasGit(target)) return "It is not a git repo (no .git).";
  return null;
}

export interface RepoRisks {
  /** `git status --porcelain` lines. */
  uncommitted: string[];
  /** Commits on local branches that no remote has. */
  unpushedCommits: number;
  /** Worktree paths other than the repo itself. */
  extraWorktrees: string[];
}

const lines = (s: string): string[] => s.split("\n").filter((l) => l.trim() !== "");

/** What deleting this repo would lose that exists nowhere else. */
export async function gatherRisks(repoPath: string): Promise<RepoRisks> {
  const git = async (...args: string[]) => (await execFileAsync("git", args, { cwd: repoPath })).stdout;
  const [status, log, worktrees] = await Promise.all([
    git("status", "--porcelain"),
    git("log", "--branches", "--not", "--remotes", "--oneline"),
    git("worktree", "list", "--porcelain"),
  ]);
  // git prints real paths (e.g. /private/var for /var on macOS), so compare those.
  const real = (p: string): string => {
    try {
      return realpathSync(p);
    } catch {
      return resolve(p);
    }
  };
  const self = real(repoPath);
  const extraWorktrees = lines(worktrees)
    .filter((l) => l.startsWith("worktree "))
    .map((l) => l.slice("worktree ".length))
    .filter((p) => real(p) !== self);
  return { uncommitted: lines(status), unpushedCommits: lines(log).length, extraWorktrees };
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

export function describeRisks(risks: RepoRisks): string[] {
  const out: string[] = [];
  if (risks.uncommitted.length > 0) out.push(`${plural(risks.uncommitted.length, "uncommitted change")}`);
  if (risks.unpushedCommits > 0) out.push(`${plural(risks.unpushedCommits, "commit")} on no remote`);
  if (risks.extraWorktrees.length > 0) {
    out.push(`${plural(risks.extraWorktrees.length, "extra worktree")}: ${risks.extraWorktrees.join(", ")}`);
  }
  return out.length > 0 ? out : ["Nothing unsaved found"];
}

export type DeleteResult = { ok: true } | { ok: false; error: string };

/**
 * Re-checks safety, moves the folder to the Trash, then runs `afterDelete` (settings, leaves,
 * dashboards). Any refusal or trash failure returns before anything else changes.
 */
export async function runDeleteRepo(deps: {
  path: string;
  checkSafety: () => string | null;
  trash: (path: string) => Promise<void>;
  afterDelete: () => Promise<void>;
}): Promise<DeleteResult> {
  const refusal = deps.checkSafety();
  if (refusal) return { ok: false, error: refusal };
  try {
    await deps.trash(deps.path);
  } catch (err) {
    return { ok: false, error: (err as Error)?.message ?? String(err) };
  }
  await deps.afterDelete();
  return { ok: true };
}
