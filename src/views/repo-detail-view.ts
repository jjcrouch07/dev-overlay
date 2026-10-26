import { ItemView, WorkspaceLeaf, Notice, type ViewStateResult } from "obsidian";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import hljs from "highlight.js";
import {
  getCommitLog,
  getBranchTips,
  pickTrunkBranch,
  pickMergeTarget,
  getOriginTipHash,
  getAheadCount,
  getBranchSync,
  getRemoteBranchTips,
  getReachableHashes,
  fetchOriginDetailed,
  getGithubRemote,
  getOriginUrl,
  getRemoteHost,
  getHeadCommit,
} from "../scanner/git-log";
import { remoteLabel } from "../remote-label";
import { buildGraphForView, hasRemoteTrunk } from "../graph/graph-view";
import { findGhostBranches } from "../graph/ghost-branches";
import { buildFileTree } from "../scanner/file-tree";
import { readFileForViewer, readFullTextForCopy } from "../scanner/file-content";
import { listWorktrees } from "../scanner/repo-scanner";
import { renderRepoDetail, repoDetailRenderKey } from "./repo-detail-render";
import type { RepoDetailData, GithubSyncStatus } from "./repo-detail-render";
import { startClaudeCode } from "../actions/claude-launcher";
import { fetchGithubData } from "../github/github-client";
import { fetchGitlabMrs, parseGitlabRemote } from "../gitlab/gitlab-mrs";
import type { GithubStatusMap, OpenPr } from "../github/github-status";
import type { CommitGraph, FileTreeNode, WorktreeInfo } from "../types";
import { findGasProjects } from "../gas/gas-projects";
import { createClasp } from "../gas/clasp";
import { checkGasLive, orderCandidates, keepLastGood } from "../gas/gas-live";
import type { GasCache, GasProject, GasView } from "../gas/types";
import { createManualRefresh } from "./manual-refresh";

export interface GasHooks {
  getClaspPath(): string;
  getCache(): GasCache;
  saveCache(cache: GasCache): void;
}

// Apps Script's live version only changes when the user deploys, so a slow cadence is plenty.
const GAS_INTERVAL_MS = 5 * 60 * 1000;

export const REPO_DETAIL_VIEW_TYPE = "coding-dashboard-repo-detail-view";

const execFileAsync = promisify(execFile);
const POLL_INTERVAL_MS = 15_000;
// How often to `git fetch origin` so the ahead/behind shading reflects GitHub, not just the last
// manual fetch. Far slower than the local poll: it's a network round trip per repo.
const FETCH_INTERVAL_MS = 5 * 60_000;
// Caps the GraphQL query to the most recent commits shown in the graph —
// sending the whole (`git log --all`) history would scale the query's
// GraphQL point cost with repo size and risk exhausting the hourly budget
// on any repo with more than a few hundred commits.
const MAX_GITHUB_QUERY_COMMITS = 100;

/** Which branch a repo's graph is measured against, remembered per repo. */
export interface TrunkHooks {
  getTrunk: (repoPath: string) => string | undefined;
  setTrunk: (repoPath: string, branch: string | null) => void;
}

interface RepoDetailViewState {
  repoName?: string;
  repoPath?: string;
}

export class RepoDetailView extends ItemView {
  private repoName = "";
  private repoPath = "";
  private selectedWorktreePath = "";
  private isRefreshing = false;
  private isFetchingGithub = false;
  private isFetchingGitlab = false;
  private isFetchingOrigin = false;
  /** The last fetch failed because the remote would not accept the sign-in. Shown as a chip beside Refresh. */
  private originSignInFailed = false;
  private isCheckingGas = false;
  private lastGasCheckAt = 0;
  private gasProjects: GasProject[] | null = null;
  private gasView: GasView | undefined;
  private isClosed = false;
  // Set when a refresh is requested (forced) while one is already running, so the request is
  // honoured once that refresh finishes instead of being dropped by the overlap guard.
  private refreshAgain = false;
  private lastOriginFetchAt = 0;
  private githubToken: string;
  private githubStatus: GithubStatusMap | undefined;
  private openPrs: OpenPr[] = [];
  private githubSyncStatus: GithubSyncStatus = { state: "disabled" };
  private timer: number | null = null;
  private lastRenderedKey: string | null = null;
  private lastLocalData: Omit<RepoDetailData, "githubStatus" | "githubSyncStatus"> | null = null;
  // Set right after a worktree-row click, consumed by the very next
  // refresh()'s render calls, then cleared — a worktree switch changes
  // selectedWorktreePath, which is part of repoDetailRenderKey, so it
  // forces a full re-render that would otherwise wipe out any scroll
  // position the click handler set on the previous render's now-destroyed
  // DOM. One-shot: never carried into a later, unrelated re-render.
  private pendingScrollToHash: string | undefined;
  // The Refresh button. Fetches regardless of lastOriginFetchAt, and restarts that clock so the
  // timer doesn't fetch again right behind it.
  private manualRefresh = createManualRefresh({
    fetchOrigin: async () => {
      this.lastOriginFetchAt = Date.now();
      return this.fetchOriginTracked();
    },
    refresh: () => this.refresh(true),
  });

  constructor(
    leaf: WorkspaceLeaf,
    githubToken: string,
    private onHideRepo?: (repoPath: string) => void,
    private gasHooks?: GasHooks,
    private trunkHooks?: TrunkHooks,
    private getGlabPath: () => string = () => "",
    private onDeleteRepo?: (repoPath: string) => void
  ) {
    super(leaf);
    this.githubToken = githubToken;
  }

  getRepoPath(): string {
    return this.repoPath;
  }

  getViewType(): string {
    return REPO_DETAIL_VIEW_TYPE;
  }

  getDisplayText(): string {
    return this.repoName || "Repo Detail";
  }

  // Persists repoPath into Obsidian's workspace layout so this tab survives
  // an app restart instead of restoring blank (final review Important #6).
  getState(): Record<string, unknown> {
    return { repoName: this.repoName, repoPath: this.repoPath };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const typed = state as RepoDetailViewState | undefined;
    if (typed?.repoPath) {
      this.repoName = typed.repoName ?? "";
      this.repoPath = typed.repoPath;
      this.selectedWorktreePath = typed.repoPath;
      await this.refresh();
      this.startPolling();
    }
    await super.setState(state, result);
  }

  async onOpen(): Promise<void> {
    this.isClosed = false;
    if (this.repoPath) {
      await this.refresh();
      this.startPolling();
    }
  }

  async onClose(): Promise<void> {
    this.isClosed = true;
    if (this.timer !== null) window.clearInterval(this.timer);
  }

  private startPolling(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = window.setInterval(() => void this.refresh(), POLL_INTERVAL_MS);
  }

  // Skips the render call entirely when nothing that affects the DOM has
  // changed since the last render — a full renderRepoDetail() call tears
  // down and rebuilds the whole view, losing the open file, zoom level,
  // scroll position, and collapsed folder state. Without this guard, the
  // 15s poll timer would do that on every tick even when nothing changed.
  private renderIfChanged(payload: RepoDetailData): void {
    // `now` ends the timeline at today instead of at the last commit; the key only changes with
    // the day, so the 15s poll still skips redundant renders.
    const withNow = { ...payload, openPrs: this.openPrs, signInFailed: this.originSignInFailed, gas: this.gasView, now: Date.now() };
    const key = repoDetailRenderKey(withNow);
    if (key === this.lastRenderedKey) return;
    this.lastRenderedKey = key;
    renderRepoDetail(this.contentEl, withNow, this.callbacks());
  }

  private async refresh(force = false): Promise<void> {
    if (this.isRefreshing) {
      if (force) this.refreshAgain = true;
      return;
    }
    this.isRefreshing = true;
    try {
      const worktreePath = this.selectedWorktreePath || this.repoPath;
      const [commits, branchTips, fileTree, rawWorktrees] = await Promise.all([
        getCommitLog(this.repoPath),
        getBranchTips(this.repoPath),
        buildFileTree(worktreePath),
        listWorktrees(this.repoPath),
      ]);
      const worktreeHeads = await Promise.all(rawWorktrees.map((wt) => getHeadCommit(wt.path)));
      const worktrees: WorktreeInfo[] = rawWorktrees.map((wt, i) => {
        const head = worktreeHeads[i];
        return {
          path: wt.path,
          branch: wt.branch,
          isMain: wt.path === this.repoPath,
          lastCommitHash: head?.hash ?? "",
          lastCommitMessage: head?.message ?? "",
          lastCommitDate: head?.authorDate ?? "",
        };
      });

      if (branchTips.length === 0 || commits.length === 0) {
        this.lastLocalData = {
          repoName: this.repoName,
          repoPath: this.repoPath,
          graph: { lanes: [], commits: [] },
          originHash: null,
          ahead: 0,
          fileTree,
          worktrees,
          selectedWorktreePath: worktreePath,
        };
        this.renderIfChanged({
          ...this.lastLocalData,
          githubStatus: this.githubStatus,
          githubSyncStatus: this.githubSyncStatus,
          scrollToHash: this.pendingScrollToHash,
        });
        this.pendingScrollToHash = undefined;
        return;
      }

      const trunkName = pickTrunkBranch(branchTips);
      const chosenTarget = this.trunkHooks?.getTrunk(this.repoPath);
      const mergeTarget = pickMergeTarget(branchTips, chosenTarget);
      const remoteTips = await getRemoteBranchTips(this.repoPath);
      // With a GitHub copy of the trunk both sides are drawn together, so each commit knows which
      // sides it is on; without one there is nothing to compare with.
      const [localReach, remoteReach] = hasRemoteTrunk(remoteTips, trunkName)
        ? await Promise.all([
            getReachableHashes(this.repoPath, branchTips.map((t) => t.tipHash)),
            getReachableHashes(this.repoPath, remoteTips.map((t) => t.tipHash)),
          ])
        : [undefined, undefined];
      const graph = buildGraphForView({ commits, localTips: branchTips, remoteTips, trunkName, mergeTarget, localReach, remoteReach });
      const trunkTip = branchTips.find((b) => b.name === trunkName);
      // Resolved unconditionally (not gated on the checked-out branch's
      // upstream status): getOriginTipHash already returns null when there
      // is no origin/<trunk> ref, and the checked-out worktree may be on a
      // different branch than trunk entirely (final review Important #7).
      const originHash = await getOriginTipHash(this.repoPath, trunkName);
      const [ahead, branchSync, remoteHost] = await Promise.all([
        originHash && trunkTip ? getAheadCount(this.repoPath, originHash, trunkTip.tipHash) : 0,
        getBranchSync(this.repoPath, branchTips),
        getRemoteHost(this.repoPath),
      ]);

      this.lastLocalData = {
        repoName: this.repoName,
        repoPath: this.repoPath,
        graph,
        originHash,
        ahead,
        branchSync,
        remoteName: remoteLabel(remoteHost),
        mergeTarget,
        ...(this.trunkHooks
          ? { trunk: { current: mergeTarget, options: branchTips.map((t) => t.name).sort(), chosen: Boolean(chosenTarget && chosenTarget === mergeTarget), auto: trunkName } }
          : {}),
        ghosts: findGhostBranches({ commits, localTips: branchTips, remoteTips, trunkName }),
        fileTree,
        worktrees,
        selectedWorktreePath: worktreePath,
      };
      // Rendered before the GitHub fetch, not after: GitHub status is
      // fetched separately below without blocking this render or holding
      // `isRefreshing`, so a slow/hung GitHub request can't delay the
      // local graph appearing or cause a worktree click to be dropped by
      // the overlapping-refresh guard above.
      this.renderIfChanged({
        ...this.lastLocalData,
        githubStatus: this.githubStatus,
        githubSyncStatus: this.githubSyncStatus,
        scrollToHash: this.pendingScrollToHash,
      });
      this.pendingScrollToHash = undefined;

      void this.refreshGithubStatus(graph);
      void this.refreshGitlabMrs();
      void this.refreshGas(graph);
      void this.fetchOriginIfDue();
    } catch (err) {
      this.contentEl.empty();
      const message = document.createElement("div");
      message.className = "cd-detail-error";
      message.textContent = `Couldn't load ${this.repoName || this.repoPath}: ${(err as Error).message}`;
      this.contentEl.appendChild(message);
    } finally {
      this.isRefreshing = false;
      if (this.refreshAgain) {
        this.refreshAgain = false;
        void this.refresh();
      }
    }
  }

  /**
   * Fetches origin and remembers whether it failed on the sign-in. Being offline is normal on a laptop, so only a
   * refused sign-in raises the chip; any other result clears it. A change redraws, so the chip comes and goes.
   */
  private async fetchOriginTracked(): Promise<boolean> {
    const result = await fetchOriginDetailed(this.repoPath);
    const failed = !result.ok && result.reason === "auth";
    if (failed !== this.originSignInFailed) {
      this.originSignInFailed = failed;
      if (!this.isClosed) this.rerender();
    }
    return result.ok;
  }

  // Fire-and-forget like the GitHub status fetch: never holds `isRefreshing`, so a slow or
  // offline remote can't delay the local graph. The timestamp is stamped BEFORE fetching so a
  // failing remote is retried on the normal interval, not on every 15s poll. A successful fetch
  // re-runs refresh(), which re-renders only if the shading actually changed.
  private async fetchOriginIfDue(): Promise<void> {
    if (this.isFetchingOrigin || this.isClosed) return;
    if (Date.now() - this.lastOriginFetchAt < FETCH_INTERVAL_MS) return;
    this.isFetchingOrigin = true;
    this.lastOriginFetchAt = Date.now();
    try {
      const fetched = await this.fetchOriginTracked();
      if (fetched && !this.isClosed) await this.refresh();
    } finally {
      this.isFetchingOrigin = false;
    }
  }

  /** Open merge requests of a gitlab.com repo, read with glab. A failed read keeps the last good list. */
  private async refreshGitlabMrs(): Promise<void> {
    if (this.isFetchingGitlab) return;
    this.isFetchingGitlab = true;
    try {
      const url = await getOriginUrl(this.repoPath);
      const project = url ? parseGitlabRemote(url) : null;
      if (!project) return;
      this.openPrs = await fetchGitlabMrs(project, this.getGlabPath());
    } catch (err) {
      console.error(`GitLab merge request fetch failed for ${this.repoPath}:`, err);
      return;
    } finally {
      this.isFetchingGitlab = false;
    }
    this.rerender();
  }

  private async refreshGithubStatus(graph: CommitGraph): Promise<void> {
    if (!this.githubToken || this.isFetchingGithub) return;
    this.isFetchingGithub = true;
    try {
      const remote = await getGithubRemote(this.repoPath);
      if (!remote) {
        this.githubSyncStatus = { state: "disabled" };
        return;
      }
      const hashes = [...graph.commits]
        .sort((a, b) => b.x - a.x)
        .slice(0, MAX_GITHUB_QUERY_COMMITS)
        .map((c) => c.hash);
      if (hashes.length === 0) return;
      const data = await fetchGithubData(remote.owner, remote.repo, hashes, this.githubToken);
      this.githubStatus = data.status;
      this.openPrs = data.prs;
      this.githubSyncStatus = { state: "synced", lastSyncedAt: Date.now() };
    } catch (err) {
      console.error(`GitHub status fetch failed for ${this.repoPath}:`, err);
      // keep this.githubStatus at its last-known-good value — do not clear it
      this.githubSyncStatus = { state: "error", lastAttemptAt: Date.now() };
    } finally {
      this.isFetchingGithub = false;
    }
    if (this.lastLocalData) {
      this.renderIfChanged({
        ...this.lastLocalData,
        githubStatus: this.githubStatus,
        githubSyncStatus: this.githubSyncStatus,
      });
    }
  }

  private rerender(): void {
    if (this.lastLocalData && !this.isClosed) {
      this.renderIfChanged({ ...this.lastLocalData, githubStatus: this.githubStatus, githubSyncStatus: this.githubSyncStatus });
    }
  }

  // Fire-and-forget like the GitHub fetch: never holds `isRefreshing`. Stamped before the call so a failing
  // clasp is retried on the interval, not on every 15s poll. Only the FIRST check shows "Checking…" (a re-render
  // resets zoom and scroll, so later checks re-render only if the result changed).
  private async refreshGas(graph: CommitGraph): Promise<void> {
    const hooks = this.gasHooks;
    if (!hooks || this.isCheckingGas || this.isClosed) return;
    if (Date.now() - this.lastGasCheckAt < GAS_INTERVAL_MS) return;
    this.isCheckingGas = true;
    this.lastGasCheckAt = Date.now();
    try {
      if (this.gasProjects === null) this.gasProjects = await findGasProjects(this.repoPath);
      if (this.gasProjects.length === 0) return;
      if (!this.gasView) {
        this.gasView = { checking: true };
        this.rerender();
      }
      const trunk = graph.commits
        .filter((c) => c.lane === 0)
        .sort((a, b) => Date.parse(b.authorDate) - Date.parse(a.authorDate))[0];
      const live = await checkGasLive({
        repoPath: this.repoPath,
        projects: this.gasProjects,
        candidates: orderCandidates(graph.commits),
        trunkTip: trunk?.hash ?? null,
        cache: hooks.getCache(),
        api: createClasp(() => hooks.getClaspPath()),
        onCache: (cache) => hooks.saveCache(cache),
      });
      // A failed recheck (offline, expired login) keeps the last good markers instead of wiping them.
      this.gasView = { checking: false, live: keepLastGood(this.gasView?.live, live) };
    } catch (err) {
      this.gasView = { checking: false, ...(this.gasView?.live ? { live: this.gasView.live } : {}), error: (err as Error).message };
    } finally {
      this.isCheckingGas = false;
    }
    this.rerender();
  }

  private callbacks() {
    return {
      onHideRepo: this.onHideRepo,
      onDeleteRepo: this.onDeleteRepo,
      onStartClaudeCode: (repoPath: string) => {
        startClaudeCode(repoPath, execFileAsync).catch((err: Error) => {
          new Notice(`Couldn't start Claude Code in ${repoPath}: ${err.message}`);
        });
      },
      loadFileContent: async (node: FileTreeNode) => readFileForViewer(node.path),
      loadFullText: async (node: FileTreeNode) => readFullTextForCopy(node.path),
      highlight: (code: string, fileName: string) => {
        try {
          const language = fileName.split(".").pop() ?? "";
          return hljs.highlight(code, { language, ignoreIllegals: true }).value;
        } catch {
          return hljs.highlightAuto(code).value;
        }
      },
      onRefresh: this.manualRefresh,
      onChangeTrunk: (branch: string | null) => {
        this.trunkHooks?.setTrunk(this.repoPath, branch);
        void this.refresh(true);
      },
      onSelectWorktree: (path: string) => {
        this.selectedWorktreePath = path;
        this.pendingScrollToHash = this.lastLocalData?.worktrees?.find((wt) => wt.path === path)?.lastCommitHash;
        void this.refresh();
      },
    };
  }
}
