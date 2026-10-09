import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { FileHashes } from "./types";

const execFileAsync = promisify(execFile);
export const MAX_CANDIDATES = 500;
const BATCH = 8;
const SKIP = new Set([".clasp.json", ".claspignore", "appsscript.json"]);

/** The hash git itself gives a file's content, so live files compare to commit trees with no diffing. */
export function gitBlobSha(content: Buffer): string {
  return createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");
}

/** Apps Script serves `.gs` files as `.js`. */
export function normaliseName(path: string): string {
  return path.replace(/\.gs$/, ".js");
}

export async function hashLiveDir(dir: string, sub = ""): Promise<FileHashes> {
  const out: FileHashes = {};
  for (const entry of await readdir(join(dir, sub), { withFileTypes: true })) {
    const rel = sub ? `${sub}/${entry.name}` : entry.name;
    if (entry.isDirectory()) Object.assign(out, await hashLiveDir(dir, rel));
    else if (!SKIP.has(rel)) out[normaliseName(rel)] = gitBlobSha(await readFile(join(dir, rel)));
  }
  return out;
}

/** Trees already read in this check, by `<hash>\0<prefix>`, shared across versions so a commit is read once. */
export type TreeCache = Map<string, FileHashes | null>;

async function treeOf(repoPath: string, hash: string, prefix: string, cache?: TreeCache): Promise<FileHashes | null> {
  const key = `${hash}\0${prefix}`;
  if (cache?.has(key)) return cache.get(key) ?? null;
  const tree = await readTree(repoPath, hash, prefix);
  cache?.set(key, tree);
  return tree;
}

async function readTree(repoPath: string, hash: string, prefix: string): Promise<FileHashes | null> {
  try {
    const args = ["ls-tree", "-r", "-z", hash, ...(prefix ? ["--", prefix] : [])];
    const { stdout } = await execFileAsync("git", args, { cwd: repoPath, maxBuffer: 64 * 1024 * 1024 });
    const out: FileHashes = {};
    for (const entry of stdout.split("\0")) {
      const m = entry.match(/^\d+ blob ([0-9a-f]+)\t([\s\S]+)$/);
      if (!m) continue;
      out[normaliseName(prefix ? m[2].slice(prefix.length + 1) : m[2])] = m[1];
    }
    return out;
  } catch {
    return null;
  }
}

function covers(tree: FileHashes, live: FileHashes): boolean {
  return Object.entries(live).every(([name, sha]) => tree[name] === sha);
}

/** First candidate (in the given order) whose tree holds every live file unchanged; extra files in the commit are fine. */
export async function findMatch(repoPath: string, candidates: string[], gitPrefix: string, live: FileHashes, cache?: TreeCache): Promise<string | null> {
  if (Object.keys(live).length === 0) return null;
  const list = candidates.slice(0, MAX_CANDIDATES);
  for (let i = 0; i < list.length; i += BATCH) {
    const batch = list.slice(i, i + BATCH);
    const trees = await Promise.all(batch.map((h) => treeOf(repoPath, h, gitPrefix, cache)));
    const hit = trees.findIndex((t) => t !== null && covers(t, live));
    if (hit >= 0) return batch[hit];
  }
  return null;
}

/** Live file names that differ from (or are missing at) the given commit. */
export async function diffAgainst(repoPath: string, tipHash: string, gitPrefix: string, live: FileHashes, cache?: TreeCache): Promise<string[]> {
  const tree = await treeOf(repoPath, tipHash, gitPrefix, cache);
  if (!tree) return [];
  return Object.keys(live).filter((name) => tree[name] !== live[name]).sort();
}
