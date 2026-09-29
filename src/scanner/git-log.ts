import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { CommitInfo, BranchTip } from "../types";

const execFileAsync = promisify(execFile);

export async function getCommitLog(worktreePath: string): Promise<CommitInfo[]> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(
      "git",
      ["log", "--all", "--topo-order", "--format=%H%x1f%P%x1f%D%x1f%s%x1f%aI"],
      { cwd: worktreePath }
    ));
  } catch {
    return [];
  }
  return stdout
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => {
      const [hash, parents, refs, message, authorDate] = line.split("\x1f");
      return {
        hash,
        parents: parents ? parents.split(" ").filter(Boolean) : [],
        refs: refs ? refs.split(", ").filter(Boolean) : [],
        message,
        authorDate,
      };
    });
}

export interface OriginStatus {
  branch: string;
  ahead: number;
  behind: number;
  hasUpstream: boolean;
}

export async function getOriginStatus(worktreePath: string): Promise<OriginStatus> {
  const { stdout } = await execFileAsync("git", ["status", "-sb", "--porcelain=v1"], {
    cwd: worktreePath,
  });
  const headerLine = stdout.split("\n")[0] ?? "";

  const unbornMatch = headerLine.match(/^## No commits yet on (\S+)/);
  if (unbornMatch) {
    return { branch: unbornMatch[1], ahead: 0, behind: 0, hasUpstream: false };
  }

  const branchMatch = headerLine.match(/^## ([^.\s]+)/);
  const branch = branchMatch ? branchMatch[1] : "HEAD";
  const hasUpstream = headerLine.includes("...");
  const aheadMatch = headerLine.match(/ahead (\d+)/);
  const behindMatch = headerLine.match(/behind (\d+)/);
  return {
    branch,
    ahead: aheadMatch ? parseInt(aheadMatch[1], 10) : 0,
    behind: behindMatch ? parseInt(behindMatch[1], 10) : 0,
    hasUpstream,
  };
}

export async function getBranchTips(worktreePath: string): Promise<BranchTip[]> {
  const { stdout } = await execFileAsync(
    "git",
    ["for-each-ref", "--format=%(refname:short)|%(objectname)", "refs/heads"],
    { cwd: worktreePath }
  );
  return stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [name, tipHash] = line.split("|");
      return { name, tipHash };
    });
}

export function pickTrunkBranch(branchTips: BranchTip[]): string {
  const names = branchTips.map((b) => b.name);
  if (names.includes("main")) return "main";
  if (names.includes("master")) return "master";
  return [...names].sort()[0] ?? "main";
}

/**
 * The commit `origin/<branch>` actually points at, distinct from the local
 * branch tip — the two diverge whenever there are unpushed commits.
 */
export async function getOriginTipHash(
  worktreePath: string,
  branch: string
): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["rev-parse", "--verify", "-q", `refs/remotes/origin/${branch}`],
      { cwd: worktreePath }
    );
    const hash = stdout.trim();
    return hash.length > 0 ? hash : null;
  } catch {
    return null;
  }
}
