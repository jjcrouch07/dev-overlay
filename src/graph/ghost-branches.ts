import type { BranchTip, CommitInfo } from "../types";
import { truncate } from "../format";

/** Only the newest merges are checked, so a big repo stays quick on every refresh. */
export const MAX_MERGES_SCANNED = 300;

export interface GhostCommit {
  hash: string;
  authorDate: string;
  message: string;
  authorName?: string;
}

/** A branch that was merged with a merge commit and then deleted, rebuilt from that merge commit. */
export interface GhostBranch {
  /** The merge commit; the marker sits on it. */
  mergeHash: string;
  mergedAt: string;
  /** The merge commit's message, first line. */
  mergeMessage: string;
  /** The branch's name from the merge message, or the message's own words when it names no branch. */
  name: string;
  /** Commits that came in with the merge: reachable from its second parent, not its first. Oldest first. */
  commits: GhostCommit[];
  /** The last commit of the branch (the merge's second parent). */
  tipHash: string;
  /** The commit the branch left from, when it can be told. */
  fork: GhostCommit | null;
  /** Merges of other deleted branches among `commits`, one level down. */
  nested: GhostBranch[];
}

export interface FindGhostsInput {
  commits: CommitInfo[];
  localTips: BranchTip[];
  remoteTips: BranchTip[];
  trunkName: string;
  maxMerges?: number;
}

/** The branch name a merge message carries, or "unnamed branch". */
export function parseBranchName(message: string): string {
  const pull = /^Merge pull request #\d+ from [^/\s]+\/(\S+)/.exec(message);
  if (pull) return pull[1];
  const quoted = /^Merge (?:remote-tracking )?branch '([^']+)'/.exec(message);
  if (quoted) return quoted[1];
  const named = /^Merge ([^\s:]+):/.exec(message);
  if (named) return named[1];
  const bare = /^Merge (\S+)$/.exec(message);
  if (bare) return bare[1];
  return "unnamed branch";
}

const ghostCommit = (c: CommitInfo): GhostCommit => ({
  hash: c.hash,
  authorDate: c.authorDate,
  message: c.message.split("\n")[0],
  ...(c.authorName ? { authorName: c.authorName } : {}),
});

const LABEL_MAX_CHARS = 50;

/** What to call a merge: the branch name it carries, else its own words ("Merge home tiles" -> "home tiles"). */
function labelOf(message: string): string {
  const name = parseBranchName(message);
  if (name !== "unnamed branch") return name;
  const words = message.replace(/^Merge\b\s*(?:branch\s+)?/i, "").trim();
  return words ? truncate(words, LABEL_MAX_CHARS) : name;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A merge that only brings the trunk in ("Merge main …", "Merge branch 'main'", "Merge remote-tracking branch 'origin/main'"). */
function bringsTrunkIn(message: string, trunkName: string): boolean {
  return new RegExp(`^Merge (?:(?:remote-tracking )?branch )?'?(?:origin/)?${escapeRegExp(trunkName)}'?(?=[\\s:(,]|$)`).test(message);
}

/** git stash keeps its work as a two-parent commit; it is not a merge of a branch. */
const STASH_COMMIT = /^(?:WIP on|index on|On) \S+: /;

function reachFrom(byHash: Map<string, CommitInfo>, starts: string[]): Set<string> {
  const seen = new Set<string>();
  const stack = [...starts];
  while (stack.length > 0) {
    const hash = stack.pop()!;
    if (seen.has(hash)) continue;
    seen.add(hash);
    for (const parent of byHash.get(hash)?.parents ?? []) stack.push(parent);
  }
  return seen;
}

/** The branch names an octopus merge ("Merge branches 'a', 'b' and 'c'") lists, one per merged-in parent, or null when the message does not list that many. */
function octopusNames(message: string, extraParents: number): string[] | null {
  if (extraParents < 2 || !/^Merge branches /.test(message)) return null;
  const names = [...message.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  return names.length === extraParents ? names : null;
}

/** A pull ("Merge branch 'x' of github.com:…") joins two copies of one branch; it is not a branch being merged in. */
const PULL_MERGE = /^Merge branch '[^']+' of /;

/**
 * Commits reachable from `second` and not from `first`. Both are painted from their tips, newest first
 * (the log is topo-ordered, so a parent always comes after its child), and it stops once everything
 * still waiting is already on `first`'s side. The cost follows the branch, not the whole history.
 */
function branchCommits(byHash: Map<string, CommitInfo>, logIndex: Map<string, number>, first: string, second: string): string[] {
  const flags = new Map<string, number>([[first, 1]]);
  flags.set(second, (flags.get(second) ?? 0) | 2);
  const waiting = new Set<string>([first, second]);
  while (waiting.size > 0) {
    let onlyFirstLeft = true;
    let next = "";
    let nextIndex = Infinity;
    for (const hash of waiting) {
      if (!((flags.get(hash) ?? 0) & 1)) onlyFirstLeft = false;
      const index = logIndex.get(hash) ?? Infinity;
      if (index < nextIndex) {
        nextIndex = index;
        next = hash;
      }
    }
    if (onlyFirstLeft) break;
    waiting.delete(next);
    const paint = flags.get(next) ?? 0;
    for (const parent of byHash.get(next)?.parents ?? []) {
      const before = flags.get(parent) ?? 0;
      if ((before | paint) === before) continue;
      flags.set(parent, before | paint);
      waiting.add(parent);
    }
  }
  return [...flags].filter(([hash, paint]) => paint === 2 && byHash.has(hash)).map(([hash]) => hash);
}

/**
 * Merge commits whose branch name is gone (a merge of a branch that still exists is never one). A merge `M` with parents `(p1, p2)` brought in the commits
 * reachable from `p2` and not from `p1`. It is a ghost unless some live branch other than the trunk
 * still holds that work: reaches `p2` without having taken in `M` itself. Only top-level ghosts are
 * returned; a ghost inside another ghost's commits is in that ghost's `nested`.
 */
export function findGhostBranches(input: FindGhostsInput): GhostBranch[] {
  const { commits, localTips, remoteTips, trunkName } = input;
  const maxMerges = input.maxMerges ?? MAX_MERGES_SCANNED;
  const byHash = new Map(commits.map((commit) => [commit.hash, commit]));
  const logIndex = new Map(commits.map((commit, i) => [commit.hash, i])); // 0 = newest
  const liveReach = [...localTips, ...remoteTips]
    .filter((t) => t.name !== trunkName)
    .map((t) => reachFrom(byHash, [t.tipHash, ...(t.extraTipHashes ?? [])]));

  // A merge of a branch that still exists is not a ghost, whatever has happened to it since: dev goes into main
  // at every go-live and main comes back into dev, so by reachability alone each of those merges looks abandoned.
  const liveNames = new Set([...localTips, ...remoteTips].map((t) => t.name).filter((name) => name !== trunkName));

  const found: Array<{ ghost: GhostBranch; inside: Set<string> }> = [];
  // Merges are told apart by their parents, not their subject: a second parent means a branch came in, and an octopus has several.
  for (const merge of commits.filter((commit) => commit.parents.length >= 2).slice(0, maxMerges)) {
    const [first, ...sides] = merge.parents;
    const firstLine = merge.message.split("\n")[0];
    if (PULL_MERGE.test(firstLine) || STASH_COMMIT.test(firstLine) || bringsTrunkIn(firstLine, trunkName)) continue;
    const listed = octopusNames(firstLine, sides.length);
    sides.forEach((second, i) => {
      const named = listed ? listed[i] : parseBranchName(firstLine);
      if (liveNames.has(named.replace(/^origin\//, ""))) return;
      if (liveReach.some((reach) => reach.has(second) && !reach.has(merge.hash))) return;
      const branch = branchCommits(byHash, logIndex, first, second);
      if (branch.length === 0) return;
      branch.sort((a, b) => (logIndex.get(b) ?? 0) - (logIndex.get(a) ?? 0)); // oldest first
      const inside = new Set(branch);

      // The commit the branch grew from: follow its first parents until they leave the branch. A later
      // merge of the trunk into the branch is a side parent, so it does not move the start.
      let fork: GhostCommit | null = null;
      for (let cursor = byHash.get(second); cursor; ) {
        const parentHash: string | undefined = cursor.parents[0];
        if (parentHash && inside.has(parentHash)) {
          cursor = byHash.get(parentHash);
          continue;
        }
        const parent = parentHash ? byHash.get(parentHash) : undefined;
        if (parent) fork = ghostCommit(parent);
        break;
      }

      found.push({
        ghost: {
          mergeHash: merge.hash,
          mergedAt: merge.authorDate,
          mergeMessage: firstLine,
          name: listed ? named : labelOf(firstLine),
          commits: branch.map((hash) => ghostCommit(byHash.get(hash)!)),
          tipHash: second,
          fork,
          nested: [],
        },
        inside,
      });
    });
  }

  const containing = (of: { ghost: GhostBranch }) => found.filter((f) => f.ghost !== of.ghost && f.inside.has(of.ghost.mergeHash));
  for (const f of found) {
    const holders = containing(f);
    if (holders.length === 0) continue;
    const direct = holders.reduce((a, b) => (a.inside.size <= b.inside.size ? a : b));
    direct.ghost.nested.push(f.ghost);
  }
  return found.filter((f) => containing(f).length === 0).map((f) => f.ghost);
}
