import type { CommitGraph } from "../types";

export type ReachFn = (tips: string[]) => Set<string>;

/**
 * Which commits are on a branch: every commit reachable from its tip(s) by following parents, the tips included.
 * A single tip's set is memoised and shared, so callers must not change it. A graph commit without a `parents`
 * list has none.
 */
export function makeReach(graph: CommitGraph): ReachFn {
  const parents = new Map(graph.commits.map((c) => [c.hash, c.parents ?? []]));
  const memo = new Map<string, Set<string>>();
  const single = (tip: string): Set<string> => {
    const hit = memo.get(tip);
    if (hit) return hit;
    const seen = new Set<string>();
    const stack = [tip];
    while (stack.length > 0) {
      const hash = stack.pop()!;
      if (seen.has(hash)) continue;
      seen.add(hash);
      for (const parent of parents.get(hash) ?? []) if (!seen.has(parent)) stack.push(parent);
    }
    memo.set(tip, seen);
    return seen;
  };
  return (tips) => {
    if (tips.length === 1) return single(tips[0]);
    const all = new Set<string>();
    for (const tip of tips) for (const hash of single(tip)) all.add(hash);
    return all;
  };
}
