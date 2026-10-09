import { hashLiveDir, findMatch, diffAgainst } from "./gas-match";
import type { ClaspApi, FileHashes, GasCache, GasDeployment, GasDeploymentResult, GasLive, GasProject, GasProjectResult } from "./types";

export const MAX_VERSIONS = 12;
const PARALLEL_VERSIONS = 2;

/** Main's commits first (so a branch twin of a main commit never wins), each group newest first. */
export function orderCandidates(commits: { hash: string; lane: number; authorDate: string }[]): string[] {
  const byDate = (a: { authorDate: string }, b: { authorDate: string }): number => Date.parse(b.authorDate) - Date.parse(a.authorDate);
  const main = commits.filter((c) => c.lane === 0).sort(byDate);
  const rest = commits.filter((c) => c.lane !== 0).sort(byDate);
  return [...main, ...rest].map((c) => c.hash);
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

async function hashesFor(project: GasProject, ver: string, o: CheckOptions): Promise<FileHashes> {
  const byScript = (o.cache[project.scriptId] ??= {});
  if (ver !== "HEAD" && byScript[ver]) return byScript[ver];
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
    const matchHash = await findMatch(o.repoPath, o.candidates, project.gitPrefix, live);
    const differing = matchHash || !o.trunkTip ? [] : await diffAgainst(o.repoPath, o.trunkTip, project.gitPrefix, live);
    return { ver, label, matchHash, differing };
  } catch (err) {
    return { ver, label, matchHash: null, differing: [], error: (err as Error).message };
  }
}

async function checkProject(project: GasProject, o: CheckOptions): Promise<GasProjectResult> {
  let listed: GasDeployment[];
  try {
    listed = await o.api.listDeployments(project);
  } catch (err) {
    return { name: project.name, error: (err as Error).message, deployments: [], totalVersions: 0 };
  }
  const vers = [...new Set(listed.map((d) => d.ver))];
  const numeric = vers.filter((v) => v !== "HEAD").sort((a, b) => Number(b) - Number(a));
  const chosen = [...(vers.includes("HEAD") ? ["HEAD"] : []), ...numeric.slice(0, o.maxVersions ?? MAX_VERSIONS)];
  const deployments = await mapLimit(chosen, PARALLEL_VERSIONS, (ver) => checkVersion(project, ver, o));
  return { name: project.name, deployments, totalVersions: numeric.length };
}

export async function checkGasLive(o: CheckOptions): Promise<GasLive> {
  const projects: GasProjectResult[] = [];
  for (const project of o.projects) projects.push(await checkProject(project, o));
  return { projects };
}
