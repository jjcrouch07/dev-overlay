import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { CommitInfo, BranchTip } from "../types";

const execFileAsync = promisify(execFile);

export async function getCommitLog(worktreePath: string): Promise<CommitInfo[]> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(
      "git",
      // `git stash` parks its work as commits under refs/stash. They are not branches, so --all must not walk them.
      ["log", "--exclude=refs/stash", "--all", "--topo-order", "--format=%H%x1f%P%x1f%D%x1f%s%x1f%aI%x1f%an"],
      { cwd: worktreePath }
    ));
  } catch {
    return [];
  }
  return stdout
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => {
      const [hash, parents, refs, message, authorDate, authorName] = line.split("\x1f");
      return {
        hash,
        parents: parents ? parents.split(" ").filter(Boolean) : [],
        refs: refs ? refs.split(", ").filter(Boolean) : [],
        message,
        authorDate,
        authorName,
      };
    });
}

export interface OriginStatus {
  branch: string;
  ahead: number;
  behind: number;
  hasUpstream: boolean;
}

export async function getOriginStatus(worktreePath: string): Promise<OriginStatus> {
  const { stdout } = await execFileAsync("git", ["status", "-sb", "--porcelain=v1"], {
    cwd: worktreePath,
  });
  const headerLine = stdout.split("\n")[0] ?? "";

  const unbornMatch = headerLine.match(/^## No commits yet on (\S+)/);
  if (unbornMatch) {
    return { branch: unbornMatch[1], ahead: 0, behind: 0, hasUpstream: false };
  }

  const branchMatch = headerLine.match(/^## ([^\s]+?)(?:\.\.\.|\s|$)/);
  const branch = branchMatch ? branchMatch[1] : "HEAD";
  const hasUpstream = headerLine.includes("...");
  const aheadMatch = headerLine.match(/ahead (\d+)/);
  const behindMatch = headerLine.match(/behind (\d+)/);
  return {
    branch,
    ahead: aheadMatch ? parseInt(aheadMatch[1], 10) : 0,
    behind: behindMatch ? parseInt(behindMatch[1], 10) : 0,
    hasUpstream,
  };
}

export async function getBranchTips(worktreePath: string): Promise<BranchTip[]> {
  const { stdout } = await execFileAsync(
    "git",
    ["for-each-ref", "--format=%(refname:short)|%(objectname)", "refs/heads"],
    { cwd: worktreePath }
  );
  return stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [name, tipHash] = line.split("|");
      return { name, tipHash };
    });
}

/**
 * Tips of origin's branches as of the last fetch, named without the "origin/" prefix. Empty when
 * there is no origin. origin/HEAD is a pointer to another branch, not a branch, so it is skipped.
 */
export async function getRemoteBranchTips(worktreePath: string): Promise<BranchTip[]> {
  const prefix = "refs/remotes/origin/";
  const stdout = await gitOutput(worktreePath, [
    "for-each-ref",
    "--format=%(objectname) %(refname)",
    "refs/remotes/origin",
  ]);
  if (!stdout) return [];
  const tips: BranchTip[] = [];
  for (const line of stdout.split("\n")) {
    const [tipHash, refname] = line.split(" ");
    if (!tipHash || !refname?.startsWith(prefix)) continue;
    const name = refname.slice(prefix.length);
    if (name === "HEAD") continue;
    tips.push({ name, tipHash });
  }
  return tips;
}

// A big repo's full hash list is several MB, well past execFile's 1MB default.
const REACHABLE_MAX_BUFFER = 64 * 1024 * 1024;

/** Every commit reachable from the given tips (the tips included). */
export async function getReachableHashes(
  worktreePath: string,
  tipHashes: string[]
): Promise<Set<string>> {
  if (tipHashes.length === 0) return new Set();
  try {
    const { stdout } = await execFileAsync("git", ["rev-list", ...tipHashes], {
      cwd: worktreePath,
      maxBuffer: REACHABLE_MAX_BUFFER,
    });
    return new Set(stdout.split("\n").filter(Boolean));
  } catch {
    return new Set();
  }
}

export function pickTrunkBranch(branchTips: BranchTip[]): string {
  const names = branchTips.map((b) => b.name);
  if (names.includes("main")) return "main";
  if (names.includes("master")) return "master";
  return [...names].sort()[0] ?? "main";
}

/** Names an integration branch goes by, in the order they are preferred. */
const INTEGRATION_NAMES = ["dev", "develop", "development"];

/**
 * The branch work is supposed to be merged into: the user's choice when that branch still exists, else the
 * integration branch (dev, develop or Development) when the repo has one, else the trunk. The graph still has
 * the trunk (main) on top, then this branch; it also decides what counts as merged and what the messages say.
 */
export function pickMergeTarget(branchTips: BranchTip[], chosen?: string): string {
  if (chosen && branchTips.some((b) => b.name === chosen)) return chosen;
  const trunk = pickTrunkBranch(branchTips);
  for (const wanted of INTEGRATION_NAMES) {
    const found = branchTips.find((b) => b.name.toLowerCase() === wanted && b.name !== trunk);
    if (found) return found.name;
  }
  return trunk;
}

/**
 * The commit `origin/<branch>` actually points at, distinct from the local
 * branch tip — the two diverge whenever there are unpushed commits.
 */
export async function getOriginTipHash(
  worktreePath: string,
  branch: string
): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["rev-parse", "--verify", "-q", `refs/remotes/origin/${branch}`],
      { cwd: worktreePath }
    );
    const hash = stdout.trim();
    return hash.length > 0 ? hash : null;
  } catch {
    return null;
  }
}

/**
 * The HEAD commit of THIS worktree specifically — unlike getCommitLog's
 * `--all`, this never returns another worktree's or another branch's tip.
 * Returns null on an unborn (zero-commit) HEAD.
 */
export async function getHeadCommit(worktreePath: string): Promise<CommitInfo | null> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["log", "-1", "--format=%H%x1f%P%x1f%D%x1f%s%x1f%aI%x1f%an", "HEAD"],
      { cwd: worktreePath }
    );
    const line = stdout.trim();
    if (!line) return null;
    const [hash, parents, refs, message, authorDate, authorName] = line.split("\x1f");
    return {
      hash,
      parents: parents ? parents.split(" ").filter(Boolean) : [],
      refs: refs ? refs.split(", ").filter(Boolean) : [],
      message,
      authorDate,
      authorName,
    };
  } catch {
    return null;
  }
}

const GITHUB_SSH_RE = /^git@github\.com:([^/]+)\/(.+?)(\.git)?$/;
const GITHUB_HTTPS_RE = /^https:\/\/github\.com\/([^/]+)\/(.+?)(\.git)?$/;

export async function getGithubRemote(
  repoPath: string
): Promise<{ owner: string; repo: string } | null> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync("git", ["remote", "get-url", "origin"], { cwd: repoPath }));
  } catch {
    return null;
  }
  const url = stdout.trim();
  const match = GITHUB_SSH_RE.exec(url) ?? GITHUB_HTTPS_RE.exec(url);
  if (!match) return null;
  return { owner: match[1], repo: match[2] };
}

/** The url origin points at, or null when there is no origin. */
export async function getOriginUrl(repoPath: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("git", ["remote", "get-url", "origin"], { cwd: repoPath });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

/** The host origin points at (github.com, gitlab.com, ...), or null when there is no origin or its url has no host. */
export async function getRemoteHost(repoPath: string): Promise<string | null> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync("git", ["remote", "get-url", "origin"], { cwd: repoPath }));
  } catch {
    return null;
  }
  const url = stdout.trim();
  const scheme = /^[a-z+]+:\/\/(?:[^@/]*@)?([^/:]+)/i.exec(url); // https://me@host/..., ssh://git@host:22/...
  if (scheme) return scheme[1].toLowerCase();
  const scp = /^(?:[^@/]+@)?([^:/]+):/.exec(url); // git@host:owner/repo
  return scp ? scp[1].toLowerCase() : null;
}

const FETCH_TIMEOUT_MS = 30_000;

/**
 * Given on the command line so a repo cloned with `--single-branch` (whose own fetch setting names only main) still
 * brings in every branch on GitHub. Without it, branches made elsewhere never reach origin/* and never reach the graph.
 * The repo's config is left alone.
 */
const ALL_BRANCHES_REFSPEC = "+refs/heads/*:refs/remotes/origin/*";

/**
 * Refreshes the local copy of origin's refs (`git fetch --prune origin` for every branch). Never touches local branches
 * or the working tree. `--prune` drops the origin/* refs of branches deleted on the server: left behind they
 * look like live branches, so a merged-then-deleted branch would never show as a ghost. Runs unattended, so it must not hang on a prompt: terminal credential
 * prompts are disabled, Git Credential Manager is told not to open a browser, and ssh is told to fail instead of asking. Returns false on any
 * failure (no remote, offline, auth needed, timeout) rather than throwing.
 */
export async function fetchOrigin(repoPath: string): Promise<boolean> {
  return (await fetchOriginDetailed(repoPath)).ok;
}

export type FetchFailureReason = "auth" | "offline" | "other";
export type FetchResult = { ok: true } | { ok: false; reason: FetchFailureReason; message: string };

/** Why a fetch failed, from what git printed: the sign-in was refused or could not be asked for, the remote was out of reach, or something else. */
export function classifyFetchFailure(stderr: string): FetchFailureReason {
  if (/terminal prompts disabled|Cannot prompt because user interactivity|Authentication failed|Invalid username or (?:token|password)|Permission denied \(publickey|could not read (?:Username|Password)|Cannot find valid SSO session|returned error: 40[13]\b/i.test(stderr)) return "auth";
  if (/Could not resolve host|Network is unreachable|Failed to connect|Couldn't connect|timed out|No route to host|Connection refused/i.test(stderr)) return "offline";
  return "other";
}

/** Same fetch as fetchOrigin, but says why it failed so the view can tell a lost sign-in from being offline. */
export async function fetchOriginDetailed(repoPath: string): Promise<FetchResult> {
  try {
    await execFileAsync("git", ["fetch", "--quiet", "--prune", "origin", ALL_BRANCHES_REFSPEC], {
      cwd: repoPath,
      timeout: FETCH_TIMEOUT_MS,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0",
        // GIT_TERMINAL_PROMPT only stops git's own prompts. Git Credential Manager opens a browser sign-in on its own
        // unless told not to, so an unattended fetch of a repo it has no login for would pop a page up.
        GCM_INTERACTIVE: "never",
        GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes",
      },
    });
    return { ok: true };
  } catch (err) {
    const e = err as { stderr?: string; message?: string; killed?: boolean };
    const message = (e.stderr || e.message || "").trim();
    return { ok: false, reason: e.killed ? "offline" : classifyFetchFailure(message), message };
  }
}

export type BranchSyncState = "sync" | "ahead" | "behind" | "diverged" | "noUpstream";

export interface BranchSync {
  name: string;
  state: BranchSyncState;
  /** Commits on the local branch that origin lacks. */
  ahead: number;
  /** Commits on origin/<branch> that the local branch lacks (as of the last fetch). */
  behind: number;
  /**
   * Of `ahead`, how many are on no GitHub branch at all. The rest are already on GitHub under
   * another branch, so pushing this branch would not add them. Undefined means "all of them".
   */
  aheadNew?: number;
  /**
   * Of `behind`, how many are on no local branch at all. The rest are already on this machine
   * under another branch, so pulling this branch would not bring anything new. Undefined means
   * "all of them".
   */
  behindNew?: number;
  /**
   * Only for `noUpstream`: how many of the branch's commits are on no GitHub branch at all. Zero
   * means the branch name is unpublished but all of its work is already on GitHub.
   */
  notOnGithub?: number;
  originHash: string | null;
  /** The last commit both sides share (merge-base); where the sync shading changes. */
  baseHash: string | null;
}

async function gitOutput(worktreePath: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("git", args, { cwd: worktreePath });
    return stdout.trim();
  } catch {
    return null;
  }
}

async function countCommits(worktreePath: string, revArgs: string[]): Promise<number> {
  const out = await gitOutput(worktreePath, ["rev-list", "--count", ...revArgs]);
  return parseInt(out ?? "", 10) || 0;
}

/**
 * How each local branch compares with its `origin/<branch>` ref. "Behind" only
 * reflects the last fetch — origin refs are a local cache.
 */
export async function getBranchSync(
  worktreePath: string,
  branchTips: BranchTip[]
): Promise<BranchSync[]> {
  return Promise.all(
    branchTips.map(async ({ name, tipHash }): Promise<BranchSync> => {
      const originHash = await getOriginTipHash(worktreePath, name);
      if (!originHash) {
        // No branch of this name on GitHub — but its commits may well be there under other
        // names (merged into main, say), so say how many truly are not.
        const notOnGithub = await countCommits(worktreePath, [tipHash, "--not", "--remotes=origin"]);
        return {
          name,
          state: "noUpstream",
          ahead: 0,
          behind: 0,
          notOnGithub,
          originHash: null,
          baseHash: null,
        };
      }
      const [counts, baseHash] = await Promise.all([
        gitOutput(worktreePath, [
          "rev-list",
          "--left-right",
          "--count",
          `${tipHash}...${originHash}`,
        ]),
        gitOutput(worktreePath, ["merge-base", tipHash, originHash]),
      ]);
      const [aheadStr, behindStr] = (counts ?? "").split(/\s+/);
      const ahead = parseInt(aheadStr, 10) || 0;
      const behind = parseInt(behindStr, 10) || 0;
      const state: BranchSyncState =
        ahead > 0 && behind > 0 ? "diverged" : ahead > 0 ? "ahead" : behind > 0 ? "behind" : "sync";
      const [aheadNew, behindNew] = await Promise.all([
        ahead > 0 ? countCommits(worktreePath, [tipHash, "--not", "--remotes=origin"]) : 0,
        behind > 0 ? countCommits(worktreePath, [originHash, "--not", "--branches"]) : 0,
      ]);
      return { name, state, ahead, behind, aheadNew, behindNew, originHash, baseHash: baseHash || null };
    })
  );
}

/** Number of commits reachable from `to` but not from `from`. */
export async function getAheadCount(
  worktreePath: string,
  from: string,
  to: string
): Promise<number> {
  try {
    const { stdout } = await execFileAsync("git", ["rev-list", "--count", `${from}..${to}`], {
      cwd: worktreePath,
    });
    return parseInt(stdout.trim(), 10) || 0;
  } catch {
    return 0;
  }
}

/**
 * Whether `branch` was squash-merged (or cherry-picked) into `target`: its whole change is on `target` as one commit that
 * has a different hash, so reachability says the branch is unmerged. The branch's net change is rebuilt as a single commit
 * on top of the merge-base, and `git cherry` says whether `target` holds a commit with the same patch (a "-" line).
 * False on any failure, and for a branch already reachable from `target` (that is an ordinary merge).
 */
export async function isSquashMerged(worktreePath: string, target: string, branch: string): Promise<boolean> {
  const base = await gitOutput(worktreePath, ["merge-base", target, branch]);
  const tree = await gitOutput(worktreePath, ["rev-parse", `${branch}^{tree}`]);
  if (!base || !tree) return false;
  if ((await countCommits(worktreePath, [`${target}..${branch}`])) === 0) return false;
  const squashed = await gitOutput(worktreePath, ["commit-tree", tree, "-p", base, "-m", "squash probe"]);
  if (!squashed) return false;
  const cherry = await gitOutput(worktreePath, ["cherry", target, squashed]);
  return (cherry ?? "").split("\n").some((line) => line.startsWith("-"));
}

/** The repo's tags, newest first, with when each was made (ms). Empty when there are none. */
export async function getTags(worktreePath: string): Promise<{ name: string; ms: number }[]> {
  const out = await gitOutput(worktreePath, ["for-each-ref", "--sort=-creatordate", "--format=%(refname:short)%09%(creatordate:unix)", "refs/tags"]);
  if (!out) return [];
  return out.split("\n").flatMap((line) => {
    const [name, secs] = line.split("\t");
    const t = Number(secs);
    return name && Number.isFinite(t) ? [{ name, ms: t * 1000 }] : [];
  });
}

/** Local branches whose upstream on the remote was deleted (git marks them `[gone]` after a fetch with prune). */
export async function getGoneBranches(worktreePath: string): Promise<string[]> {
  const out = await gitOutput(worktreePath, ["for-each-ref", "--format=%(refname:short)%09%(upstream:track)", "refs/heads"]);
  if (!out) return [];
  return out.split("\n").flatMap((line) => {
    const [name, track] = line.split("\t");
    return name && track?.includes("gone") ? [name] : [];
  });
}

/** How many stashes the repo holds. Stashed work sits on no branch. */
export async function getStashCount(worktreePath: string): Promise<number> {
  const out = await gitOutput(worktreePath, ["stash", "list"]);
  return out ? out.split("\n").filter(Boolean).length : 0;
}

/** Files changed but not committed in one worktree (modified, staged or new). */
export async function getDirtyCount(worktreePath: string): Promise<number> {
  const out = await gitOutput(worktreePath, ["status", "--porcelain"]);
  return out ? out.split("\n").filter(Boolean).length : 0;
}

export interface DirtyFile {
  path: string;
  /** new: not in git yet (untracked or just added). changed: a tracked file edited, staged, renamed or deleted. */
  status: "changed" | "new";
}

/** Reads `git status --porcelain -z`: entries are `XY path`, and a rename is followed by one extra entry holding the old path. */
export function parseDirtyFiles(out: string): DirtyFile[] {
  const parts = out.split("\0");
  const files: DirtyFile[] = [];
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (e.length < 4) continue;
    const xy = e.slice(0, 2);
    if (xy.includes("R") || xy.includes("C")) i++;
    files.push({ path: e.slice(3), status: xy === "??" || xy.includes("A") ? "new" : "changed" });
  }
  return files;
}

/** The files changed but not committed in one worktree, with whether each is new or an edit. */
export async function getDirtyFiles(worktreePath: string): Promise<DirtyFile[]> {
  try {
    // Not gitOutput: it trims, and a status line can start with a space (" M path").
    const { stdout } = await execFileAsync("git", ["status", "--porcelain", "-z"], { cwd: worktreePath, maxBuffer: 8 * 1024 * 1024 });
    return parseDirtyFiles(stdout);
  } catch {
    return [];
  }
}

export interface CommitFile {
  path: string;
  /** Lines added and removed. Null for a binary file. */
  add: number | null;
  del: number | null;
}

const MAX_COMMIT_FILES = 80;

/** The files one commit changed, with line counts. A merge commit changes none of its own, so it answers []. */
export async function getCommitFiles(repoPath: string, hash: string): Promise<CommitFile[]> {
  if (!/^[0-9a-f]{7,40}$/.test(hash)) throw new Error("Not a commit hash.");
  const { stdout } = await execFileAsync("git", ["show", "--numstat", "--format=", "--no-renames", "--no-diff-merges", hash], { cwd: repoPath, maxBuffer: 8 * 1024 * 1024 });
  const files: CommitFile[] = [];
  for (const line of stdout.split("\n")) {
    const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
    if (!m) continue;
    files.push({ path: m[3], add: m[1] === "-" ? null : Number(m[1]), del: m[2] === "-" ? null : Number(m[2]) });
    if (files.length >= MAX_COMMIT_FILES) break;
  }
  return files;
}
