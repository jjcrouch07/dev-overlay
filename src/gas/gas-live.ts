import { hashLiveDir, findClosest, isCloseEnough, diffAgainst, countTouching, MAX_CANDIDATES, type TreeCache } from "./gas-match";
import type { ClaspApi, GasCache, GasDeployment, GasDeploymentResult, GasLive, GasProject, GasProjectResult, LiveFile } from "./types";

// Only the newest live version per project matters in practice; older deployments are skipped
// (each one costs a clasp pull and a pile of git reads, and drowns the bar and the graph).
export const MAX_VERSIONS = 1;
const PARALLEL_VERSIONS = 2;

const MAX_BRANCH_CANDIDATES = 100;

/**
 * Main's commits first (so a branch twin of a main commit never wins), each group newest first.
 * Capped at MAX_CANDIDATES in total, but up to 100 slots stay for branch commits so a long main
 * history cannot make a deploy from a branch impossible to find.
 */
export function orderCandidates(commits: { hash: string; lane: number; authorDate: string }[]): string[] {
  const byDate = (a: { authorDate: string }, b: { authorDate: string }): number => Date.parse(b.authorDate) - Date.parse(a.authorDate);
  const main = commits.filter((c) => c.lane === 0).sort(byDate);
  const rest = commits.filter((c) => c.lane !== 0).sort(byDate);
  const branchTake = Math.min(rest.length, MAX_BRANCH_CANDIDATES);
  const mainTake = Math.min(main.length, MAX_CANDIDATES - branchTake);
  return [...main.slice(0, mainTake), ...rest.slice(0, branchTake)].map((c) => c.hash);
}

/**
 * A failed recheck must not wipe what the last good check showed: for a project or a version that
 * errored this time, keep its earlier result and attach the reason as `staleError`.
 */
export function keepLastGood(prev: GasLive | undefined, next: GasLive): GasLive {
  if (!prev) return next;
  return {
    projects: next.projects.map((np) => {
      const pp = prev.projects.find((p) => p.name === np.name);
      if (!pp) return np;
      if (np.error) return pp.error ? np : { ...pp, staleError: np.error };
      const deployments = np.deployments.map((nd) => {
        if (!nd.error) return nd;
        const pd = pp.deployments.find((d) => d.ver === nd.ver && !d.error);
        return pd ? { ...pd, staleError: nd.error } : nd;
      });
      return { ...np, deployments };
    }),
  };
}

export interface CheckOptions {
  repoPath: string;
  projects: GasProject[];
  candidates: string[];
  trunkTip: string | null;
  cache: GasCache;
  api: ClaspApi;
  onCache?: (cache: GasCache) => void;
  maxVersions?: number;
  /** Shared by every version of one check; created by checkGasLive when omitted. */
  treeCache?: TreeCache;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

/** Cache entries from before line-ending hashes existed hold plain strings; they must be pulled again. */
function isCurrentEntry(entry: unknown): entry is Record<string, LiveFile> {
  return !!entry && typeof entry === "object" && Object.values(entry as Record<string, unknown>).every((v) => !!v && typeof v === "object");
}

async function hashesFor(project: GasProject, ver: string, o: CheckOptions): Promise<Record<string, LiveFile>> {
  const byScript = (o.cache[project.scriptId] ??= {});
  if (ver !== "HEAD" && isCurrentEntry(byScript[ver])) return byScript[ver];
  const { dir, cleanup } = await o.api.pullVersion(project, ver);
  try {
    const hashes = await hashLiveDir(dir);
    if (ver !== "HEAD") {
      byScript[ver] = hashes; // a numbered version never changes
      o.onCache?.(o.cache);
    }
    return hashes;
  } finally {
    await cleanup();
  }
}

async function checkVersion(project: GasProject, ver: string, o: CheckOptions): Promise<GasDeploymentResult> {
  const label = ver === "HEAD" ? "pushed" : `v${ver}`;
  try {
    const live = await hashesFor(project, ver, o);
    const closest = await findClosest(o.repoPath, o.candidates, project.gitPrefix, live, o.treeCache);
    const total = Object.keys(live).length;
    if (closest && isCloseEnough(closest)) {
      // `differing` is the live files this commit does not share (empty for an exact match).
      const result: GasDeploymentResult = { ver, label, matchHash: closest.hash, differing: closest.differing, same: closest.same, total };
      if (o.trunkTip) {
        const relevant = await countTouching(o.repoPath, closest.hash, o.trunkTip, project.gitPrefix);
        if (relevant !== null) result.relevantBehind = relevant;
      }
      return result;
    }
    // No commit is close: `differing` is how the live files differ from the newest commit on main.
    const differing = o.trunkTip ? await diffAgainst(o.repoPath, o.trunkTip, project.gitPrefix, live, o.treeCache) : [];
    return { ver, label, matchHash: null, differing, same: closest?.same ?? 0, total };
  } catch (err) {
    return { ver, label, matchHash: null, differing: [], error: (err as Error).message };
  }
}

const legacyOf = (p: GasProject): { legacy?: true } => (p.legacy ? { legacy: true } : {});

async function checkProject(project: GasProject, o: CheckOptions): Promise<GasProjectResult> {
  let listed: GasDeployment[];
  try {
    listed = await o.api.listDeployments(project);
  } catch (err) {
    return { name: project.name, ...legacyOf(project), error: (err as Error).message, deployments: [], totalVersions: 0 };
  }
  const vers = [...new Set(listed.map((d) => d.ver))];
  const numeric = vers.filter((v) => v !== "HEAD").sort((a, b) => Number(b) - Number(a));
  const chosen = [...(vers.includes("HEAD") ? ["HEAD"] : []), ...numeric.slice(0, o.maxVersions ?? MAX_VERSIONS)];
  const deployments = await mapLimit(chosen, PARALLEL_VERSIONS, (ver) => checkVersion(project, ver, o));
  return { name: project.name, ...legacyOf(project), deployments, totalVersions: numeric.length };
}

export async function checkGasLive(options: CheckOptions): Promise<GasLive> {
  const o: CheckOptions = { ...options, treeCache: options.treeCache ?? new Map() };
  const projects: GasProjectResult[] = [];
  for (const project of o.projects) projects.push(await checkProject(project, o));
  return { projects };
}
