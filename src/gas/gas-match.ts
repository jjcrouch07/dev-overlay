import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { FileHashes, LiveFile, LiveFiles } from "./types";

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

/**
 * Each live file is hashed twice: as it is, and with Windows line endings turned into Unix ones.
 * Apps Script often hands back CRLF files that git stores as LF; the two hashes let a file match
 * either way without ever treating different content as the same.
 */
export async function hashLiveDir(dir: string, sub = ""): Promise<Record<string, LiveFile>> {
  const out: Record<string, LiveFile> = {};
  for (const entry of await readdir(join(dir, sub), { withFileTypes: true })) {
    const rel = sub ? `${sub}/${entry.name}` : entry.name;
    if (entry.isDirectory()) Object.assign(out, await hashLiveDir(dir, rel));
    else if (!SKIP.has(rel)) {
      const content = await readFile(join(dir, rel));
      const unix = Buffer.from(content.toString("latin1").replace(/\r\n/g, "\n"), "latin1");
      out[normaliseName(rel)] = { raw: gitBlobSha(content), lf: gitBlobSha(unix) };
    }
  }
  return out;
}

/** A live file's hashes. A plain string means "same hash either way". */
export function isSame(treeSha: string | undefined, live: LiveFile | string): boolean {
  if (treeSha === undefined) return false;
  return typeof live === "string" ? treeSha === live : treeSha === live.raw || treeSha === live.lf;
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

/** The commit sharing the most files with the live version, and which live files it does not share. */
export interface Closest {
  hash: string;
  same: number;
  total: number;
  differing: string[];
}

// A deploy often rewrites a file or two (a build stamp, generated or untracked files), so an exact
// match is too strict: accept a commit when at least 90% of the live files are identical and no more
// than 5 differ.
export const MIN_SAME_RATIO = 0.9;
export const MAX_DIFFERING = 5;

export function isCloseEnough(c: Closest): boolean {
  return c.total > 0 && c.differing.length <= MAX_DIFFERING && c.same / c.total >= MIN_SAME_RATIO;
}

/**
 * The candidate sharing the most live files; ties go to the earlier candidate (main first, then newest).
 * Stops as soon as one is identical. Returns the best candidate even when it is not close enough, so
 * callers can say how far off the live code is. Extra files in the commit (tests, tooling) are ignored.
 */
export async function findClosest(repoPath: string, candidates: string[], gitPrefix: string, live: LiveFiles, cache?: TreeCache): Promise<Closest | null> {
  const names = Object.keys(live);
  if (names.length === 0) return null;
  const list = candidates.slice(0, MAX_CANDIDATES);
  let best: Closest | null = null;
  for (let i = 0; i < list.length; i += BATCH) {
    const batch = list.slice(i, i + BATCH);
    const trees = await Promise.all(batch.map((h) => treeOf(repoPath, h, gitPrefix, cache)));
    for (let j = 0; j < batch.length; j++) {
      const tree = trees[j];
      if (!tree) continue;
      const differing = names.filter((n) => !isSame(tree[n], live[n]));
      const same = names.length - differing.length;
      if (!best || same > best.same) best = { hash: batch[j], same, total: names.length, differing: differing.sort() };
      if (differing.length === 0) return best;
    }
  }
  return best;
}

/**
 * How many commits reachable from `toHash` but not from `fromHash` changed files under `gitPrefix`: the
 * commits that actually touched one app, so an app that is not deployed every time is not called "behind"
 * by commits that only changed its neighbours. An empty prefix means the app is the whole repo. Null if git
 * cannot answer (an unknown commit).
 */
export async function countTouching(repoPath: string, fromHash: string, toHash: string, gitPrefix: string): Promise<number | null> {
  try {
    const args = ["rev-list", "--count", toHash, `^${fromHash}`, ...(gitPrefix ? ["--", gitPrefix] : [])];
    const { stdout } = await execFileAsync("git", args, { cwd: repoPath, maxBuffer: 1024 * 1024 });
    const n = Number(stdout.trim());
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

/** Live file names that differ from (or are missing at) the given commit. */
export async function diffAgainst(repoPath: string, tipHash: string, gitPrefix: string, live: LiveFiles, cache?: TreeCache): Promise<string[]> {
  const tree = await treeOf(repoPath, tipHash, gitPrefix, cache);
  if (!tree) return [];
  return Object.keys(live).filter((name) => !isSame(tree[name], live[name])).sort();
}
