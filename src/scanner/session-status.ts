import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { ActivityLevel } from "../types";

export function encodeProjectPath(repoPath: string): string {
  return repoPath.replace(/\//g, "-");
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
    const s = await stat(join(projectDir, file));
    if (s.mtimeMs > newestMtime) newestMtime = s.mtimeMs;
  }
  const ageMs = now - newestMtime;
  if (ageMs < ACTIVE_THRESHOLD_MS) return "active";
  if (ageMs < RECENT_THRESHOLD_MS) return "recent";
  return "idle";
}
