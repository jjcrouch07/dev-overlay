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

/** Apps Script projects in a repo: a `.clasp.json` at the root and in each `apps/<name>/`. */
export async function findGasProjects(repoPath: string): Promise<GasProject[]> {
  const found: GasProject[] = [];
  const root = await readProject(repoPath, repoPath, "");
  if (root) found.push(root);
  let entries: string[] = [];
  try {
    entries = await readdir(join(repoPath, "apps"));
  } catch {
    // no apps folder
  }
  for (const entry of entries.sort()) {
    const project = await readProject(repoPath, join(repoPath, "apps", entry), entry);
    if (project) found.push(project);
  }
  return found;
}
