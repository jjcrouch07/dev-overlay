import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import type { FileTreeNode } from "../types";

const DEFAULT_IGNORE = new Set([
  ".git",
  ".claude",
  ".gitignore",
  "node_modules",
  ".obsidian",
  "dist",
  "build",
]);

/**
 * Simple name-match ignore list from a top-level .gitignore, not a full
 * gitignore parser (no globs, no nested .gitignore files, no negation).
 */
async function readTopLevelGitignore(rootPath: string): Promise<string[]> {
  try {
    const content = await readFile(join(rootPath, ".gitignore"), "utf-8");
    return content
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("#"));
  } catch {
    return [];
  }
}

export async function buildFileTree(
  rootPath: string,
  ignore?: Set<string>
): Promise<FileTreeNode[]> {
  const effectiveIgnore = new Set(ignore ?? DEFAULT_IGNORE);
  if (!ignore) {
    for (const name of await readTopLevelGitignore(rootPath)) {
      effectiveIgnore.add(name);
    }
  }

  async function walk(dirPath: string): Promise<FileTreeNode[]> {
    const entries = await readdir(dirPath, { withFileTypes: true });
    const nodes: FileTreeNode[] = [];
    for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
      if (effectiveIgnore.has(entry.name)) continue;
      const fullPath = join(dirPath, entry.name);
      const relativePath = relative(rootPath, fullPath);
      if (entry.isDirectory()) {
        nodes.push({
          name: entry.name,
          path: fullPath,
          relativePath,
          isDirectory: true,
          children: await walk(fullPath),
        });
      } else if (entry.isFile()) {
        nodes.push({ name: entry.name, path: fullPath, relativePath, isDirectory: false });
      }
    }
    return nodes;
  }
  return walk(rootPath);
}
