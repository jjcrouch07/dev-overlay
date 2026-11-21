import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { RepoSummary } from "../types";
import type { SettingsStore } from "./settings-store";
import { addHidden, removeHidden } from "../hidden-repos";
import { checkDeleteSafety, gatherRisks, runDeleteRepo, type DeleteResult, type RepoRisks } from "../delete-repo";
import { fetchOriginDetailed, getGithubRemote, getOriginUrl, type FetchResult } from "../scanner/git-log";
import { loadRepoDetail } from "../scanner/repo-detail-data";
import { fetchGithubData } from "../github/github-client";
import type { GithubStatusMap, OpenPr } from "../github/github-status";
import { fetchGitlabMrs, parseGitlabRemote } from "../gitlab/gitlab-mrs";
import { findGasProjects } from "../gas/gas-projects";
import { createClasp } from "../gas/clasp";
import { checkGasLive, orderCandidates, keepLastGood } from "../gas/gas-live";
import type { GasView } from "../gas/types";

const execFileAsync = promisify(execFile);

// Caps the GraphQL query to the newest commits: sending a whole history would use up GitHub's hourly budget.
const MAX_GITHUB_QUERY_COMMITS = 100;
const GITHUB_TTL_MS = 60_000;
const GITLAB_TTL_MS = 60_000;
// Apps Script's live version only changes when the user deploys.
const GAS_TTL_MS = 5 * 60_000;

export type GithubExtras =
  | { state: "disabled" }
  | { state: "synced"; at: number; status: GithubStatusMap; prs: OpenPr[] }
  | { state: "error"; at: number };

export interface RepoServices {
  hidden(): Promise<string[]>;
  hide(path: string): Promise<void>;
  unhide(path: string): Promise<void>;
  setTrunk(path: string, branch: string | null): Promise<void>;
  deleteCheck(repo: RepoSummary): Promise<{ refusal: string } | { risks: RepoRisks }>;
  deleteRepo(repo: RepoSummary): Promise<DeleteResult>;
  fetchOrigin(repo: RepoSummary): Promise<FetchResult>;
  github(repo: RepoSummary): Promise<GithubExtras>;
  gitlab(repo: RepoSummary): Promise<OpenPr[]>;
  gas(repo: RepoSummary): Promise<GasView | null>;
}

export interface RepoServiceOptions {
  store: SettingsStore;
  /** The folder the dashboard scans. A deletable repo must sit strictly inside it. */
  root: string;
  /** Moves a folder to the Trash. Swapped out in tests so they never touch the real one. */
  trash?: (path: string) => Promise<void>;
  /** Where the compiled trash helper lives (dist/trash-helper). */
  trashHelper?: string;
  now?: () => number;
  githubData?: typeof fetchGithubData;
}

/** Finder moves it, so the Trash keeps it restorable and "Put Back" works. Needs permission to control Finder. */
async function trashWithFinder(path: string): Promise<void> {
  await execFileAsync(
    "osascript",
    ["-e", "on run argv", "-e", 'tell application "Finder" to delete (POSIX file (item 1 of argv) as alias)', "-e", "end run", path],
    { timeout: 30_000 }
  );
}

/**
 * The compiled helper (overlay/trash.swift, built next to the server) uses the system's own move-to-Trash call, which
 * needs no permission. Without it, fall back to Finder.
 */
function defaultTrash(helper: string): (path: string) => Promise<void> {
  return async (path) => {
    if (!existsSync(helper)) return trashWithFinder(path);
    try {
      await execFileAsync(helper, [path], { timeout: 30_000 });
    } catch (err) {
      const stderr = (err as { stderr?: string }).stderr?.trim();
      throw new Error(stderr || (err as Error).message);
    }
  };
}

export function createRepoServices(options: RepoServiceOptions): RepoServices {
  const { store, root } = options;
  const trash = options.trash ?? defaultTrash(options.trashHelper ?? join(__dirname, "trash-helper"));
  const now = options.now ?? Date.now;
  const githubData = options.githubData ?? fetchGithubData;

  const safety = (path: string): string | null =>
    checkDeleteSafety(path, {
      roots: [root],
      home: homedir(),
      vaultRoot: root,
      isDirectory: (p) => {
        try {
          return statSync(p).isDirectory();
        } catch {
          return false;
        }
      },
      hasGit: (p) => existsSync(join(p, ".git")),
    });

  const githubCache = new Map<string, { at: number; value: GithubExtras }>();
  const gitlabCache = new Map<string, { at: number; value: OpenPr[] }>();
  const gasCache = new Map<string, { at: number; value: GasView | null }>();
  const forget = (path: string): void => {
    githubCache.delete(path);
    gitlabCache.delete(path);
    gasCache.delete(path);
  };

  const graphOf = async (repo: RepoSummary) => {
    const chosenTrunk = (await store.read()).trunkOf[repo.path];
    return (await loadRepoDetail({ repoName: repo.name, repoPath: repo.path, ...(chosenTrunk ? { chosenTrunk } : {}) })).graph;
  };

  return {
    async hidden() {
      return (await store.read()).hiddenRepos;
    },
    async hide(path) {
      await store.update((c) => ({ ...c, hiddenRepos: addHidden(c.hiddenRepos, path) }));
    },
    async unhide(path) {
      await store.update((c) => ({ ...c, hiddenRepos: removeHidden(c.hiddenRepos, path) }));
    },
    async setTrunk(path, branch) {
      await store.update((c) => {
        const trunkOf = { ...c.trunkOf };
        if (branch) trunkOf[path] = branch;
        else delete trunkOf[path];
        return { ...c, trunkOf };
      });
      forget(path);
    },
    async deleteCheck(repo) {
      const refusal = safety(repo.path);
      return refusal ? { refusal } : { risks: await gatherRisks(repo.path) };
    },
    async deleteRepo(repo) {
      return runDeleteRepo({
        path: repo.path,
        checkSafety: () => safety(repo.path),
        trash,
        afterDelete: async () => {
          await store.update((c) => ({
            ...c,
            hiddenRepos: removeHidden(c.hiddenRepos, repo.path),
            trunkOf: Object.fromEntries(Object.entries(c.trunkOf).filter(([p]) => p !== repo.path)),
          }));
          forget(repo.path);
        },
      });
    },
    fetchOrigin: (repo) => fetchOriginDetailed(repo.path),
    async github(repo) {
      const hit = githubCache.get(repo.path);
      if (hit && now() - hit.at < GITHUB_TTL_MS) return hit.value;
      const { githubToken } = await store.read();
      if (!githubToken) return { state: "disabled" };
      let value: GithubExtras;
      try {
        const remote = await getGithubRemote(repo.path);
        if (!remote) return { state: "disabled" };
        const graph = await graphOf(repo);
        const hashes = [...graph.commits].sort((a, b) => b.x - a.x).slice(0, MAX_GITHUB_QUERY_COMMITS).map((c) => c.hash);
        if (hashes.length === 0) return { state: "disabled" };
        const data = await githubData(remote.owner, remote.repo, hashes, githubToken);
        value = { state: "synced", at: now(), status: data.status, prs: data.prs };
      } catch {
        // The page keeps its last good status. The error text is dropped on purpose.
        value = { state: "error", at: now() };
      }
      githubCache.set(repo.path, { at: now(), value });
      return value;
    },
    async gitlab(repo) {
      const hit = gitlabCache.get(repo.path);
      if (hit && now() - hit.at < GITLAB_TTL_MS) return hit.value;
      const url = await getOriginUrl(repo.path);
      const project = url ? parseGitlabRemote(url) : null;
      if (!project) return [];
      const prs = await fetchGitlabMrs(project, (await store.read()).glabPath);
      gitlabCache.set(repo.path, { at: now(), value: prs });
      return prs;
    },
    async gas(repo) {
      const hit = gasCache.get(repo.path);
      if (hit && now() - hit.at < GAS_TTL_MS) return hit.value;
      const projects = await findGasProjects(repo.path);
      if (projects.length === 0) {
        gasCache.set(repo.path, { at: now(), value: null });
        return null;
      }
      const settings = await store.read();
      const last = gasCache.get(repo.path)?.value?.live;
      let value: GasView;
      try {
        const graph = await graphOf(repo);
        const trunk = graph.commits.filter((c) => c.lane === 0).sort((a, b) => Date.parse(b.authorDate) - Date.parse(a.authorDate))[0];
        const live = await checkGasLive({
          repoPath: repo.path,
          projects,
          candidates: orderCandidates(graph.commits),
          trunkTip: trunk?.hash ?? null,
          cache: settings.gasCache,
          api: createClasp(() => settings.claspPath),
          onCache: (cache) => void store.update((c) => ({ ...c, gasCache: cache })).catch(() => undefined),
        });
        value = { checking: false, live: keepLastGood(last, live) };
      } catch (err) {
        value = { checking: false, ...(last ? { live: last } : {}), error: (err as Error).message };
      }
      gasCache.set(repo.path, { at: now(), value });
      return value;
    },
  };
}
