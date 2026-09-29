import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { ActivityLevel } from "../types";

export function encodeProjectPath(repoPath: string): string {
  return repoPath.replace(/[^a-zA-Z0-9]/g, "-");
}

const ACTIVE_THRESHOLD_MS = 5 * 60 * 1000;
const RECENT_THRESHOLD_MS = 60 * 60 * 1000;

export async function getActivityLevel(
  repoPath: string,
  claudeProjectsRoot: string,
  now: number = Date.now()
): Promise<ActivityLevel> {
  const projectDir = join(claudeProjectsRoot, encodeProjectPath(repoPath));
  let entries: string[];
  try {
    entries = (await readdir(projectDir)).filter((f) => f.endsWith(".jsonl"));
  } catch {
    return "idle";
  }
  if (entries.length === 0) return "idle";

  let newestMtime = 0;
  for (const file of entries) {
    try {
      const s = await stat(join(projectDir, file));
      if (s.mtimeMs > newestMtime) newestMtime = s.mtimeMs;
    } catch {
      // file listed by readdir but gone (or a broken symlink) by the time
      // we stat it — skip it rather than fail the whole classification
    }
  }
  const ageMs = now - newestMtime;
  if (ageMs < ACTIVE_THRESHOLD_MS) return "active";
  if (ageMs < RECENT_THRESHOLD_MS) return "recent";
  return "idle";
}

/** True if the repo has ever had a Claude Code session, regardless of age. */
export async function hasSessionHistory(
  repoPath: string,
  claudeProjectsRoot: string
): Promise<boolean> {
  const projectDir = join(claudeProjectsRoot, encodeProjectPath(repoPath));
  try {
    const entries = await readdir(projectDir);
    return entries.some((f) => f.endsWith(".jsonl"));
  } catch {
    return false;
  }
}

const ACTIVITY_RANK: Record<ActivityLevel, number> = { idle: 0, recent: 1, active: 2 };

/** The most-active level among several — used to combine a repo's per-worktree activity. */
export function combineActivity(levels: ActivityLevel[]): ActivityLevel {
  return levels.reduce<ActivityLevel>(
    (best, level) => (ACTIVITY_RANK[level] > ACTIVITY_RANK[best] ? level : best),
    "idle"
  );
}
