import type { BranchTip, CommitInfo } from "../types";
import type { BranchSync } from "../scanner/git-log";
import type { GhostBranch } from "./ghost-branches";

/** One run of a branch's own commits, close together in time. `both`, `mo` and `go` count where they are: both sides, Mac only, GitHub only. */
export interface TreeCommitGroup {
  a: number;
  b: number;
  n: number;
  both: number;
  mo: number;
  go: number;
}

/** One commit as the details panel lists it. `hash` is the short form. */
export interface TreeCommit {
  hash: string;
  /** First line of the message. */
  message: string;
  author: string | null;
  ms: number;
  /** Not on this branch's own GitHub copy yet. Only set when the branch has commits to push. */
  unpushed?: true;
}

/** The newest commits kept per branch. `nOwn` still counts them all. */
export const MAX_TREE_COMMITS = 100;

export interface TreeBranch {
  name: string;
  /** Where the branch exists. */
  loc: "both" | "local" | "github";
  sync: { ahead: number; behind: number } | null;
  trunk: boolean;
  /** The integration branch (Development, dev), when the repo has one that is not the trunk. */
  target: boolean;
  /** The branch it forked from, or null when no fork point is found. */
  parent: string | null;
  forkMs: number | null;
  groups: TreeCommitGroup[];
  nOwn: number;
  /** The branch's own commits, newest first, at most MAX_TREE_COMMITS. */
  commits: TreeCommit[];
  /** The branch's tip is on the trunk / on the integration branch. Null for those branches themselves. */
  inMain: boolean | null;
  inDev: boolean | null;
  /** Another branch that points at the same commit and ranks higher; this one is drawn as a note on it, not as a card. */
  carried: string | null;
  tipMs: number | null;
  /** Checked out in a worktree: git will not delete it. */
  wt?: boolean;
  /** On this Mac only, and the repo has a GitHub copy: never pushed. */
  noUp?: boolean;
  /** Not merged by any commit, but its whole change is on this branch as one new commit. The branch it went into. */
  squash?: string;
  /** Git deleted the branch's copy on GitHub (its upstream is gone). */
  gone?: boolean;
  /** Files changed but not committed in the worktree this branch is checked out in. */
  dirty?: number;
  /** The worktree folder this branch is checked out in, and what is uncommitted there. */
  wtInfo?: TreeWorktree;
}

export interface TreeWorktreeFile {
  path: string;
  /** new: not in git yet. changed: an edit to a tracked file. */
  status: "changed" | "new";
}

export interface TreeWorktree {
  path: string;
  /** The folder's own name, shown on the pill. */
  name: string;
  /** The first few uncommitted files; `total` is how many there are. */
  files: TreeWorktreeFile[];
  total: number;
}

export interface TreeHop {
  /** One branch, or several for an octopus merge that brought them in together. */
  from: string | string[];
  into: string;
  ms: number;
  hash: string;
  /** Short hash of the commit that came in (the merge's second parent). Only for a merge of one branch. */
  side?: string;
  /** merge: a branch came in. release: the integration branch into the trunk. sync: the trunk or integration branch pulled into another branch. */
  kind: "merge" | "release" | "sync";
  /** Author of the merge commit: whoever ran the merge (on GitLab and GitHub, whoever pressed merge). Null when git did not say. */
  by: string | null;
}

/** What one release carried, or (with no hash) what the integration branch holds that the trunk does not. */
export interface TreeRelease {
  /** Short hash of the merge commit on the trunk. Empty for the unreleased entry. */
  hash: string;
  /** When it was merged into the trunk. Zero for the unreleased entry. */
  ms: number;
  /** The tag nearest to it in time, when there is one. */
  tag: string | null;
  /** Commits that are not merges, or null when the log does not reach back far enough to tell. */
  nChanges: number | null;
  /** Merge commits it carried. */
  merges: number;
  /** The branches those merges brought in. */
  branches: string[];
  /** The changes, newest first, at most MAX_TREE_COMMITS. */
  changes: TreeCommit[];
}

export interface TreeGhost {
  ms: number;
  n: number;
  name: string;
  into: string;
  hash: string;
  /** The merge commit is on GitHub. */
  gh: boolean;
  /** The commits that came in with the merge, newest first. */
  commits: TreeCommit[];
  /** When the branch left its parent, or null when that cannot be told. */
  forkMs: number | null;
}

export interface BranchTreeModel {
  name: string;
  hasOrigin: boolean;
  trunk: string;
  target: string | null;
  branches: TreeBranch[];
  hops: TreeHop[];
  /** Releases of the integration branch into the trunk, newest first. */
  releases: TreeRelease[];
  /** What is in the integration branch and not in the trunk yet; null when nothing is. */
  unreleased: TreeRelease | null;
  ghosts: TreeGhost[];
  worktrees: number;
  tags: { n: number; last: { name: string; ms: number } | null };
  direct: { direct: number; merges: number };
  /** Merges of origin into the local branch, left out of the tree. */
  pulls: number;
  /** Stashed work, which sits on no branch. */
  stashes: number;
  remoteState: "ok" | "none";
}

export interface BranchTreeInput {
  repoName: string;
  /** Newest first, as `git log --topo-order` gives them. */
  commits: CommitInfo[];
  localTips: BranchTip[];
  remoteTips: BranchTip[];
  trunkName: string;
  mergeTarget: string;
  branchSync?: BranchSync[];
  squashMerged?: string[];
  ghosts?: GhostBranch[];
  /** Names of the branches checked out in a worktree. */
  checkedOut?: string[];
  /** Branches whose upstream on GitHub was deleted. */
  gone?: string[];
  /** Uncommitted file counts by the branch checked out where they are. */
  dirty?: Record<string, number>;
  /** Per checked-out branch: its worktree folder and uncommitted files. */
  worktrees?: Record<string, { path: string; files: TreeWorktreeFile[]; total: number }>;
  stashes?: number;
  hasOrigin: boolean;
  tags?: { name: string; ms: number }[];
}

/** A tag this close in time to a release is that release's name. */
const TAG_MATCH_MS = 12 * 3_600_000;
const MAX_RELEASES = 40;

/** Commits of one run are at most this far apart. */
const GROUP_GAP_MS = 36 * 3_600_000;
const MAX_MERGES_SCANNED = 600;
const PULL_MERGE = /^Merge branch '[^']+' of /;
const STASH_COMMIT = /^(?:WIP on|index on|On) \S+: /;

const ms = (iso: string | undefined): number => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? 0 : t;
};

const treeCommit = (c: { hash: string; message: string; authorName?: string; authorDate: string }): TreeCommit => ({
  hash: c.hash.slice(0, 7),
  message: c.message.split("\n")[0],
  author: c.authorName ?? null,
  ms: ms(c.authorDate),
});
const newestFirst = (a: TreeCommit, b: TreeCommit): number => b.ms - a.ms;

function reachFrom(byHash: Map<string, CommitInfo>, tips: string[]): Set<string> {
  const seen = new Set<string>();
  const stack = [...tips];
  while (stack.length > 0) {
    const hash = stack.pop()!;
    if (seen.has(hash) || !byHash.has(hash)) continue;
    seen.add(hash);
    for (const parent of byHash.get(hash)!.parents) stack.push(parent);
  }
  return seen;
}

/**
 * Everything the Branch tree draws, worked out from git's own facts. Each commit on a branch's first-parent chain
 * belongs to one branch: the trunk and the integration branch claim theirs first, then the others, shortest chain
 * first so a branch stacked on another keeps only what it added. A branch forks from whoever owns the commit under
 * its first own commit. A merge is read from the commit's parents, not its subject: the second parent's owner is the
 * branch that came in, the merge commit's owner is where it went.
 */
export function buildBranchTreeModel(input: BranchTreeInput): BranchTreeModel {
  const { commits, trunkName, mergeTarget } = input;
  const byHash = new Map(commits.map((c) => [c.hash, c]));
  const localByName = new Map(input.localTips.map((t) => [t.name, t.tipHash]));
  const remoteByName = new Map(input.remoteTips.map((t) => [t.name, t.tipHash]));
  const names = [...new Set([...localByName.keys(), ...remoteByName.keys()])].filter((n) => byHash.has(localByName.get(n) ?? remoteByName.get(n)!));
  const tipOf = (name: string): string => localByName.get(name) ?? remoteByName.get(name)!;
  const target = mergeTarget !== trunkName && names.includes(mergeTarget) ? mergeTarget : null;

  const chain = (tip: string): string[] => {
    const out: string[] = [];
    for (let h: string | undefined = tip; h && byHash.has(h); h = byHash.get(h)!.parents[0]) out.push(h);
    return out;
  };
  const chains = new Map(names.map((n) => [n, chain(tipOf(n))]));
  const rank = (n: string): number => (n === trunkName ? 0 : n === target ? 1 : 2);
  const order = [...names].sort((a, b) => rank(a) - rank(b) || (rank(a) === 2 ? chains.get(a)!.length - chains.get(b)!.length : 0) || a.localeCompare(b));

  const owner = new Map<string, string>();
  const own = new Map<string, string[]>();
  const carried = new Map<string, string>();
  for (const name of order) {
    const mine: string[] = [];
    for (const hash of chains.get(name)!) {
      const held = owner.get(hash);
      if (held) {
        if (mine.length === 0 && tipOf(held) === tipOf(name) && held !== name) carried.set(name, held);
        break;
      }
      owner.set(hash, name);
      mine.push(hash);
    }
    own.set(name, mine);
  }

  const localReach = reachFrom(byHash, input.localTips.map((t) => t.tipHash));
  const remoteReach = reachFrom(byHash, input.remoteTips.map((t) => t.tipHash));
  const trunkReach = reachFrom(byHash, [tipOf(trunkName)]);
  const targetReach = target ? reachFrom(byHash, [tipOf(target)]) : null;
  const syncByName = new Map((input.branchSync ?? []).map((s) => [s.name, s]));
  const squash = new Set(input.squashMerged ?? []);
  const checkedOut = new Set(input.checkedOut ?? []);
  const gone = new Set(input.gone ?? []);

  const branches: TreeBranch[] = names.map((name) => {
    const mine = own.get(name)!;
    const oldest = mine.length > 0 ? byHash.get(mine[mine.length - 1])! : byHash.get(tipOf(name))!;
    const forkHash = mine.length > 0 ? oldest.parents[0] : tipOf(name);
    const forkOwner = forkHash ? owner.get(forkHash) : undefined;
    const parent = name === trunkName ? null : forkOwner && forkOwner !== name ? forkOwner : null;
    const groups: TreeCommitGroup[] = [];
    for (const hash of [...mine].sort((a, b) => ms(byHash.get(a)!.authorDate) - ms(byHash.get(b)!.authorDate))) {
      const t = ms(byHash.get(hash)!.authorDate);
      const last = groups[groups.length - 1];
      const g = last && t - last.b <= GROUP_GAP_MS ? last : groups[groups.push({ a: t, b: t, n: 0, both: 0, mo: 0, go: 0 }) - 1];
      g.b = t;
      g.n++;
      const here = localReach.has(hash);
      const there = remoteReach.has(hash);
      if (here && there) g.both++;
      else if (there) g.go++;
      else g.mo++;
    }
    const sync = syncByName.get(name);
    const onLocal = localByName.has(name);
    const onRemote = remoteByName.has(name);
    const tip = tipOf(name);
    // What the branch's own GitHub copy holds, so the commits it lacks can be marked.
    const pushedReach = sync && sync.ahead > 0 && sync.originHash ? reachFrom(byHash, [sync.originHash]) : null;
    return {
      name,
      loc: onLocal && onRemote ? "both" : onLocal ? "local" : "github",
      sync: sync && (sync.ahead || sync.behind) ? { ahead: sync.ahead, behind: sync.behind } : null,
      trunk: name === trunkName,
      target: name === target,
      parent,
      forkMs: parent && forkHash ? ms(byHash.get(forkHash)?.authorDate) : null,
      groups,
      nOwn: mine.length,
      commits: mine
        .map((h) => ({ ...treeCommit(byHash.get(h)!), ...(pushedReach && !pushedReach.has(h) ? { unpushed: true as const } : {}) }))
        .sort(newestFirst)
        .slice(0, MAX_TREE_COMMITS),
      inMain: name === trunkName ? null : trunkReach.has(tip),
      inDev: targetReach && name !== target ? targetReach.has(tip) : null,
      carried: carried.get(name) ?? null,
      tipMs: ms(byHash.get(tip)?.authorDate) || null,
      ...(checkedOut.has(name) ? { wt: true } : {}),
      ...(input.hasOrigin && onLocal && !onRemote ? { noUp: true } : {}),
      ...(squash.has(name) ? { squash: target ?? trunkName } : {}),
      ...(gone.has(name) && onLocal ? { gone: true } : {}),
      ...(input.dirty?.[name] ? { dirty: input.dirty[name] } : {}),
      ...(input.worktrees?.[name] ? { wtInfo: { ...input.worktrees[name], name: input.worktrees[name].path.split("/").filter(Boolean).pop() ?? "" } } : {}),
    };
  });
  branches.sort((a, b) => rank(a.name) - rank(b.name) || (b.tipMs ?? 0) - (a.tipMs ?? 0));

  const hops: TreeHop[] = [];
  let pulls = 0;
  let directCommits = 0;
  let directMerges = 0;
  for (const hash of chains.get(trunkName) ?? []) {
    const c = byHash.get(hash)!;
    if (c.parents.length > 1) directMerges++;
    else directCommits++;
  }
  const isTrunkish = (n: string): boolean => n === trunkName || n === target;
  let scanned = 0;
  const releaseMerges = new Map<string, CommitInfo>();
  for (const merge of commits) {
    if (merge.parents.length < 2) continue;
    if (++scanned > MAX_MERGES_SCANNED) break;
    const subject = merge.message.split("\n")[0];
    if (STASH_COMMIT.test(subject)) continue;
    const into = owner.get(merge.hash);
    if (PULL_MERGE.test(subject)) {
      pulls++;
      continue;
    }
    if (!into) continue;
    const together: string[] = [];
    let sideHash: string | undefined;
    for (const side of merge.parents.slice(1)) {
      const from = owner.get(side);
      if (!from || from === into) continue;
      const kind: TreeHop["kind"] = from === target && into === trunkName ? "release" : isTrunkish(from) && !isTrunkish(into) ? "sync" : isTrunkish(from) && into === target ? "sync" : "merge";
      if (kind === "merge") {
        if (!together.includes(from)) {
          together.push(from);
          sideHash = side.slice(0, 7);
        }
        continue;
      }
      hops.push({ from, into, ms: ms(merge.authorDate), hash: merge.hash.slice(0, 7), kind, by: merge.authorName ?? null });
      if (kind === "release") releaseMerges.set(merge.hash.slice(0, 7), merge);
    }
    if (together.length > 0) hops.push({ from: together.length === 1 ? together[0] : together, into, ms: ms(merge.authorDate), hash: merge.hash.slice(0, 7), kind: "merge", by: merge.authorName ?? null, ...(together.length === 1 && sideHash ? { side: sideHash } : {}) });
  }

  const ghosts: TreeGhost[] = (input.ghosts ?? []).map((g) => ({
    ms: ms(g.mergedAt),
    n: g.commits.length,
    name: g.name,
    into: owner.get(g.mergeHash) ?? trunkName,
    hash: g.mergeHash.slice(0, 7),
    gh: remoteReach.has(g.mergeHash),
    commits: g.commits.map(treeCommit).sort(newestFirst).slice(0, MAX_TREE_COMMITS),
    forkMs: g.fork ? ms(g.fork.authorDate) || null : null,
  }));

  const tags = [...(input.tags ?? [])].sort((a, b) => b.ms - a.ms);

  // What a release carried: everything reachable from the integration branch's side of the merge that the
  // trunk's side did not already have.
  const mergeBranches = new Map<string, string[]>();
  for (const h of hops) if (h.kind === "merge") mergeBranches.set(h.hash, Array.isArray(h.from) ? h.from : [h.from]);
  const contents = (secondTip: string | undefined, firstTip: string | undefined): Pick<TreeRelease, "nChanges" | "merges" | "branches" | "changes"> => {
    if (!secondTip || !firstTip || !byHash.has(secondTip) || !byHash.has(firstTip)) return { nChanges: null, merges: 0, branches: [], changes: [] };
    const had = reachFrom(byHash, [firstTip]);
    const changes: TreeCommit[] = [];
    const names: string[] = [];
    let merges = 0;
    for (const hash of reachFrom(byHash, [secondTip])) {
      if (had.has(hash)) continue;
      const cm = byHash.get(hash);
      if (!cm) continue;
      if (cm.parents.length > 1) {
        merges++;
        for (const n of mergeBranches.get(hash.slice(0, 7)) ?? []) if (!names.includes(n)) names.push(n);
      } else changes.push(treeCommit(cm));
    }
    changes.sort(newestFirst);
    return { nChanges: changes.length, merges, branches: names, changes: changes.slice(0, MAX_TREE_COMMITS) };
  };
  const usedTags = new Set<string>();
  const nearestTag = (at: number): string | null => {
    let best: { name: string; d: number } | null = null;
    for (const t of tags) if (!usedTags.has(t.name) && Math.abs(t.ms - at) <= TAG_MATCH_MS && (!best || Math.abs(t.ms - at) < best.d)) best = { name: t.name, d: Math.abs(t.ms - at) };
    if (best) usedTags.add(best.name);
    return best?.name ?? null;
  };
  const releases: TreeRelease[] = hops
    .filter((h) => h.kind === "release")
    .sort((a, b) => b.ms - a.ms)
    .slice(0, MAX_RELEASES)
    .map((h) => {
      const merge = releaseMerges.get(h.hash)!;
      const side = merge.parents.slice(1).find((p) => owner.get(p) === target) ?? merge.parents[1];
      return { hash: h.hash, ms: h.ms, tag: nearestTag(h.ms), ...contents(side, merge.parents[0]) };
    });
  const unreleasedNow = target ? contents(tipOf(target), tipOf(trunkName)) : null;
  const unreleased: TreeRelease | null = unreleasedNow && (unreleasedNow.merges > 0 || (unreleasedNow.nChanges ?? 0) > 0) ? { hash: "", ms: 0, tag: null, ...unreleasedNow } : null;
  return {
    name: input.repoName,
    hasOrigin: input.hasOrigin,
    trunk: trunkName,
    target,
    branches,
    hops,
    releases,
    unreleased,
    ghosts,
    worktrees: checkedOut.size,
    tags: { n: tags.length, last: tags[0] ?? null },
    direct: { direct: directCommits, merges: directMerges },
    pulls,
    stashes: input.stashes ?? 0,
    remoteState: input.hasOrigin ? "ok" : "none",
  };
}
