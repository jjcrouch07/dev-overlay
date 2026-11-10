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
  /** The subfolder of the coding folder this repo sits in. Unset for a repo directly under it. */
  group?: string;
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

/** A commit on the way into main, as git records it. */
export interface RouteCommit {
  hash: string;
  message: string;
  authorName?: string;
  authorDate: string;
  /** Is this commit in your main's history / in GitHub's main's history (set per view). */
  onYourMain?: boolean;
  onGithubMain?: boolean;
  /** Is this commit anywhere in your branches' history / in GitHub's branches' history (set per view). */
  onMachine?: boolean;
  onGithub?: boolean;
}

/**
 * How a branch's newest work got into main: the merge commits it passed through (its own side
 * first), then the first commit on main's own line that contains it.
 */
export interface MergeRoute {
  entry: RouteCommit;
  steps: RouteCommit[];
}

export interface GraphLane {
  index: number;
  branchName: string;
  merged: boolean;
  branchPointHash: string | null;
  mergeCommitHash: string | null;
  /** Which of the 7 branch colors to use (0 = trunk). Fixed per branch name across all views. */
  colorSlot?: number;
  /** A branch with this name exists on this machine / on GitHub (same in every view). */
  onMachine?: boolean;
  onGithub?: boolean;
  /** Both exist but point at different commits. */
  pointersDiffer?: boolean;
  /** Only for a merged lane: the commits its work went through to get into main. */
  route?: MergeRoute;
  /**
   * Only when the branch reached main through another branch: the last merge before main and the
   * branch that merge sits on. That merge is where this branch is marked as merged.
   */
  mergedInto?: { hash: string; branchName: string };
  /** Only when the user picked a branch other than the trunk to measure merging against: has this branch's work reached it? */
  mergedIntoTarget?: boolean;
  /** Only then too: this lane is that branch. */
  isMergeTarget?: boolean;
  /**
   * Only for a branch that is not merged now but was before: part of its work is in the trunk, and these commits came after.
   * `mergeCommitHash` is the trunk commit that took the work in; `aheadHashes` are the commits not in the trunk, oldest first.
   */
  partialMerge?: { mergeCommitHash: string; aheadHashes: string[] };
}

export interface GraphCommit {
  hash: string;
  message: string;
  authorDate: string;
  authorName?: string;
  lane: number;
  x: number;
  isMerge: boolean;
  /** The commit's parents, so what a branch contains can be worked out from the graph alone. Optional only for hand-built test graphs. */
  parents?: string[];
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
  /** The sync-tracks drawing model, derived from this graph and the two tip lists. */
  tracks?: TrackModel;
}

/** One drawn line on a track: a branch name on one side. Top strand = GitHub, bottom = your machine. */
export interface TrackStrand {
  side: "github" | "machine";
  /** The branch name on that side. */
  name: string;
  colorSlot: number;
  /** The commit the branch left from; null for the trunk (it starts at its first commit). */
  fromHash: string | null;
  /** Where that name ends on that side. */
  tipHash: string;
  /** A merged branch whose merge commit is on this strand's side only: the strand runs on to it. */
  runsOnTo?: string;
}

export interface Track {
  laneIndex: number;
  /** 1 or 2 strands, GitHub first. Never empty. */
  strands: TrackStrand[];
  /** Hashes of the commits drawn on this track (the lane's own commits), oldest first. */
  ticks: string[];
  /** True when the branch has no commits of its own: its tip is a commit on another track. */
  stub: boolean;
  /** Where the fork connector leaves from (the parent commit); null for the trunk. A stub's is its tip. */
  forkHash: string | null;
  /** Where the merge connector lands, when the branch merged and has commits of its own. */
  mergeHash: string | null;
  /** A branch that merged and then kept going: where it last merged, and the commits added since. Never set with `mergeHash`. */
  partialMerge?: { hash: string; aheadHashes: string[] };
  /** Your copy of this track's GitHub name, when it points somewhere else (alias pairs only). */
  staleLocal?: { name: string; tipHash: string };
  /** A stub whose tip is a trunk commit: the name sits on a main commit. It has no row; the model's `namesOnTrunk` carry it. */
  onTrunk?: true;
}

/**
 * A branch name that sits on a trunk commit and has no commits of its own. Git cannot say why: it may have been
 * fast-forwarded in, never committed to, or left behind as the trunk moved on.
 */
export interface NameOnTrunk {
  name: string;
  colorSlot: number;
  /** The trunk commit the name points at. */
  hash: string;
  side: "both" | "github" | "machine";
}

export interface TrackModel {
  tracks: Track[];
  /** Lane indexes, top row first; the trunk is first. */
  rowOrder: number[];
  /** GitHub has a copy of the trunk, so there is something to compare with. */
  hasGithub: boolean;
  /** Newest commit on your machine (author date) among commits not only on GitHub. */
  newestLocalHash?: string;
  /** Newest commit on GitHub (author date) among commits not only on your machine. */
  githubNewestHash?: string;
  /** Names that sit on a trunk commit, oldest commit first. Their tracks stay in `tracks` but have no row. */
  namesOnTrunk?: NameOnTrunk[];
}

export interface FileTreeNode {
  name: string;
  path: string;
  relativePath: string;
  isDirectory: boolean;
  children?: FileTreeNode[];
}
