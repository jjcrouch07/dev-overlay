import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

async function isRepo(dir: string): Promise<boolean> {
  try {
    await stat(join(dir, ".git"));
    return true;
  } catch {
    return false;
  }
}

/**
 * The folders a new project can go in: the plain subfolders of the coding folder (the dashboard's groups).
 * A folder that is itself a repo is a project, not a group, and dot folders (like .obsidian) are not groups.
 */
export async function listFolders(vaultRoot: string): Promise<string[]> {
  const folders: string[] = [];
  for (const entry of await readdir(vaultRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    if (await isRepo(join(vaultRoot, entry.name))) continue;
    folders.push(entry.name);
  }
  return folders.sort((a, b) => a.localeCompare(b));
}
