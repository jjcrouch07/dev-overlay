import { join } from "node:path";
import { homedir } from "node:os";
import { listWorktrees, type ScannedRepo } from "./repo-scanner";
import { getHeadCommit } from "./git-log";
import { getActivityLevel, combineActivity, hasSessionHistory } from "./session-status";
import type { ActivityLevel, RepoSummary, WorktreeInfo } from "../types";

const CLAUDE_PROJECTS_ROOT = join(homedir(), ".claude", "projects");

/** One repo's dashboard summary: its worktrees, newest commit on each, and Claude Code activity. */
export async function scanRepo(name: string, path: string, group?: string): Promise<RepoSummary> {
  const rawWorktrees = await listWorktrees(path);
  const worktrees: WorktreeInfo[] = [];
  const activityLevels: ActivityLevel[] = [];
  let anySessionHistory = false;
  for (const wt of rawWorktrees) {
    const head = await getHeadCommit(wt.path);
    worktrees.push({
      path: wt.path,
      branch: wt.branch,
      isMain: wt.path === path,
      lastCommitHash: head?.hash ?? "",
      lastCommitMessage: head?.message ?? "(no commits)",
      lastCommitDate: head?.authorDate ?? "",
    });
    activityLevels.push(await getActivityLevel(wt.path, CLAUDE_PROJECTS_ROOT));
    if (await hasSessionHistory(wt.path, CLAUDE_PROJECTS_ROOT)) anySessionHistory = true;
  }
  const activity = combineActivity(activityLevels);
  return { name, path, group, worktrees, activity, hasSessionHistory: anySessionHistory };
}

/** Scans every repo at once. A repo that fails shows up as an error row instead of breaking the rest. */
export async function scanRepos(entries: ScannedRepo[]): Promise<RepoSummary[]> {
  const results = await Promise.allSettled(entries.map((entry) => scanRepo(entry.name, entry.path, entry.group)));
  return results.map((result, i) =>
    result.status === "fulfilled"
      ? result.value
      : {
          name: entries[i].name,
          path: entries[i].path,
          group: entries[i].group,
          worktrees: [],
          activity: "idle",
          error: (result.reason as Error)?.message ?? String(result.reason),
        }
  );
}
