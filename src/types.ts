export interface WorktreeInfo {
  path: string;
  branch: string | null; // null when detached
  isMain: boolean;
  lastCommitHash: string;
  lastCommitMessage: string;
  lastCommitDate: string; // ISO 8601
}

export type ActivityLevel = "active" | "recent" | "idle";

export interface RepoSummary {
  name: string;
  path: string;
  worktrees: WorktreeInfo[];
  activity: ActivityLevel;
  /** Set when scanning this repo failed; the card renders as "unavailable" instead of normal contents. */
  error?: string;
  /** False when this repo has never had a Claude Code session — the badge is omitted rather than shown as idle. Defaults to true when unset. */
  hasSessionHistory?: boolean;
}

export interface CommitInfo {
  hash: string;
  parents: string[];
  refs: string[];
  message: string;
  authorDate: string; // ISO 8601
  /** Git author name. Git records the author, not who pushed. */
  authorName?: string;
}

export interface BranchTip {
  name: string;
  tipHash: string;
  /**
   * Further tips that belong to the same branch lane — e.g. origin/<name> when it has moved
   * apart from the local branch. The lane's history is the union of every tip's first-parent
   * chain.
   */
  extraTipHashes?: string[];
}

/** Where a commit exists: on both sides, only on this machine, or only on GitHub. */
export type CommitSide = "shared" | "local" | "github";

export interface GraphLane {
  index: number;
  branchName: string;
  merged: boolean;
  branchPointHash: string | null;
  mergeCommitHash: string | null;
  /** Which of the 6 branch colors to use (0 = trunk). Fixed per branch name across all views. */
  colorSlot?: number;
  /** A branch with this name exists on this machine / on GitHub (same in every view). */
  onMachine?: boolean;
  onGithub?: boolean;
  /** Both exist but point at different commits. */
  pointersDiffer?: boolean;
}

export interface GraphCommit {
  hash: string;
  message: string;
  authorDate: string;
  authorName?: string;
  lane: number;
  x: number;
  isMerge: boolean;
  /** Set only on a graph built to compare local with GitHub. */
  side?: CommitSide;
}

/** A branch name pinned to the commit its tip sits on. */
export interface BranchTag {
  name: string;
  hash: string;
  /** True for a pointer on GitHub (origin/<name>) drawn alongside the local one. */
  remote?: boolean;
  /** True for a local branch whose origin/<name> points at the very same commit. */
  both?: boolean;
}

export interface CommitGraph {
  lanes: GraphLane[];
  commits: GraphCommit[];
  /**
   * Every branch tip, so a branch is visible even when it has no commits of its own to draw
   * (e.g. it was fast-forwarded into the trunk and now sits on a trunk commit).
   */
  branchTags?: BranchTag[];
}

export interface FileTreeNode {
  name: string;
  path: string;
  relativePath: string;
  isDirectory: boolean;
  children?: FileTreeNode[];
}
