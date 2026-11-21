// Pure pieces of the delete flow, so the browser bundle can use them without Node modules.

export interface RepoRisks {
  /** `git status --porcelain` lines. */
  uncommitted: string[];
  /** Commits on local branches that no remote has. */
  unpushedCommits: number;
  /** Worktree paths other than the repo itself. */
  extraWorktrees: string[];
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
