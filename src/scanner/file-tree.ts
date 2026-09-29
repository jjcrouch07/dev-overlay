import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import type { FileTreeNode } from "../types";

const DEFAULT_IGNORE = new Set([".git", "node_modules", ".obsidian", "dist", "build"]);

export async function buildFileTree(
  rootPath: string,
  ignore: Set<string> = DEFAULT_IGNORE
): Promise<FileTreeNode[]> {
  async function walk(dirPath: string): Promise<FileTreeNode[]> {
    const entries = await readdir(dirPath, { withFileTypes: true });
    const nodes: FileTreeNode[] = [];
    for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
      if (ignore.has(entry.name)) continue;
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
