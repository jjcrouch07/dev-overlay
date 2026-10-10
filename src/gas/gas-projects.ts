import { readFile, readdir } from "node:fs/promises";
import { join, posix, relative, sep } from "node:path";
import type { GasProject } from "./types";

async function readProject(repoPath: string, dir: string, name: string): Promise<GasProject | null> {
  try {
    const raw = JSON.parse(await readFile(join(dir, ".clasp.json"), "utf8")) as { scriptId?: unknown; rootDir?: unknown };
    if (typeof raw.scriptId !== "string" || raw.scriptId === "") return null;
    const rootDir = typeof raw.rootDir === "string" ? raw.rootDir : "";
    const relDir = relative(repoPath, dir).split(sep).join("/");
    const joined = posix.normalize(posix.join(relDir, rootDir));
    return { name, dir, scriptId: raw.scriptId, rootDir, gitPrefix: joined === "." ? "" : joined.replace(/\/$/, "") };
  } catch {
    return null;
  }
}

/** Folder names worth looking in: no hidden ones (`.claude/worktrees` holds full copies of the repo, `.git`) and no node_modules. */
async function folders(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules")
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * Apps Script projects in a repo: a `.clasp.json` at the root, in each top-level folder (campus-control keeps
 * seven there) and in each `apps/<name>/`. Named after their folder; a script listed twice is kept once.
 */
export async function findGasProjects(repoPath: string): Promise<GasProject[]> {
  const candidates: (GasProject | null)[] = [await readProject(repoPath, repoPath, "")];
  for (const name of await folders(repoPath)) {
    if (name === "apps") continue;
    candidates.push(await readProject(repoPath, join(repoPath, name), name));
  }
  for (const name of await folders(join(repoPath, "apps"))) {
    candidates.push(await readProject(repoPath, join(repoPath, "apps", name), name));
  }
  const seen = new Set<string>();
  const found: GasProject[] = [];
  for (const project of candidates) {
    if (!project || seen.has(project.scriptId)) continue;
    seen.add(project.scriptId);
    found.push(project);
  }
  // A root script beside per-app projects is the old everything-in-one script.
  if (found.length > 1) for (const project of found) if (project.name === "") project.legacy = true;
  return found;
}
