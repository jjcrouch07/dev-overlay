import { ItemView, WorkspaceLeaf, Notice } from "obsidian";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { listRepos, listWorktrees } from "../scanner/repo-scanner";
import { getHeadCommit } from "../scanner/git-log";
import { getActivityLevel, combineActivity, hasSessionHistory } from "../scanner/session-status";
import { renderDashboard, renderToolbar } from "./dashboard-render";
import { filterHidden } from "../hidden-repos";
import type { Grouping } from "../repo-groups";
import { createLoadingBar } from "./loading-bar";
import { startClaudeCode } from "../actions/claude-launcher";
import type { RepoSummary, WorktreeInfo, ActivityLevel } from "../types";
import { join } from "node:path";
import { homedir } from "node:os";

export const DASHBOARD_VIEW_TYPE = "coding-dashboard-view";

const execFileAsync = promisify(execFile);
const CLAUDE_PROJECTS_ROOT = join(homedir(), ".claude", "projects");

export class DashboardView extends ItemView {
  private vaultRoot: string;
  private pollIntervalMs: number;
  private timer: number | null = null;
  private onOpenRepo: (repo: RepoSummary) => void;
  private isRefreshing = false;
  private lastRenderedJson: string | null = null;
  private lastRepos: RepoSummary[] | null = null;
  private bodyEl!: HTMLElement;
  private setLoading: (on: boolean) => void = () => {};

  constructor(
    leaf: WorkspaceLeaf,
    vaultRoot: string,
    pollIntervalMs: number,
    onOpenRepo: (repo: RepoSummary) => void,
    private getHiddenRepos: () => string[] = () => [],
    private getGrouping: () => Grouping = () => ({ groups: [], assignment: {} }),
    private onRepoMenu?: (repo: RepoSummary, event: MouseEvent) => void,
    private onNewProject?: () => void
  ) {
    super(leaf);
    this.vaultRoot = vaultRoot;
    this.pollIntervalMs = pollIntervalMs;
    this.onOpenRepo = onOpenRepo;
  }

  /**
   * After the hidden list changed: redraw instantly from the last scan, then rescan in the
   * background (needed to show a repo that was just unhidden). The loading bar covers the rescan.
   */
  refreshNow(): void {
    if (this.lastRepos) this.render(filterHidden(this.lastRepos, this.getHiddenRepos()));
    void this.refresh();
  }

  /** After the groups changed: redraw from the last scan. Nothing on disk changed, so no rescan. */
  redrawNow(): void {
    if (this.lastRepos) this.render(filterHidden(this.lastRepos, this.getHiddenRepos()));
  }

  /** What the dashboard shows: the repos and how they are grouped. A poll that finds the same skips the redraw. */
  private snapshot(repos: RepoSummary[]): string {
    return JSON.stringify({ repos, grouping: this.getGrouping() });
  }

  private render(repos: RepoSummary[]): void {
    this.lastRenderedJson = this.snapshot(repos);
    renderDashboard(
      this.bodyEl,
      repos,
      {
        onOpenRepo: this.onOpenRepo,
        onRepoMenu: this.onRepoMenu,
        onStartClaudeCode: (repoPath) => {
          startClaudeCode(repoPath, execFileAsync).catch((err: Error) => {
            new Notice(`Couldn't start Claude Code in ${repoPath}: ${err.message}`);
          });
        },
      },
      Date.now(),
      this.getGrouping()
    );
  }

  getViewType(): string {
    return DASHBOARD_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Coding Dashboard";
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.setLoading = createLoadingBar(this.contentEl).setLoading;
    if (this.onNewProject) renderToolbar(this.contentEl, this.onNewProject);
    this.bodyEl = this.contentEl.createDiv();
    await this.refresh();
    this.timer = window.setInterval(() => void this.refresh(), this.pollIntervalMs);
  }

  async onClose(): Promise<void> {
    if (this.timer !== null) window.clearInterval(this.timer);
  }

  /** Applied on the next poll tick — restarts the interval so a settings change takes effect live. */
  updatePollInterval(pollIntervalMs: number): void {
    this.pollIntervalMs = pollIntervalMs;
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = window.setInterval(() => void this.refresh(), this.pollIntervalMs);
    }
  }

  private async scanRepo(name: string, path: string): Promise<RepoSummary> {
    const rawWorktrees = await listWorktrees(path);
    const worktrees: WorktreeInfo[] = [];
    const activityLevels: ActivityLevel[] = [];
    let anySessionHistory = false;
    for (const wt of rawWorktrees) {
      const head = await getHeadCommit(wt.path);
      worktrees.push({
        path: wt.path,
        branch: wt.branch,
        isMain: wt.path === path,
        lastCommitHash: head?.hash ?? "",
        lastCommitMessage: head?.message ?? "(no commits)",
        lastCommitDate: head?.authorDate ?? "",
      });
      activityLevels.push(await getActivityLevel(wt.path, CLAUDE_PROJECTS_ROOT));
      if (await hasSessionHistory(wt.path, CLAUDE_PROJECTS_ROOT)) anySessionHistory = true;
    }
    const activity = combineActivity(activityLevels);
    return { name, path, worktrees, activity, hasSessionHistory: anySessionHistory };
  }

  private async refresh(): Promise<void> {
    if (this.isRefreshing) return; // a scan from the previous tick is still running
    this.isRefreshing = true;
    this.setLoading(true);
    try {
      let repoEntries: { name: string; path: string }[];
      try {
        repoEntries = await listRepos(this.vaultRoot);
      } catch (err) {
        renderDashboard(this.bodyEl, [], {
          onOpenRepo: this.onOpenRepo,
          onStartClaudeCode: () => {},
        });
        new Notice(`Couldn't scan ${this.vaultRoot || "(no vault path)"}: ${(err as Error).message}`);
        return;
      }

      repoEntries = filterHidden(repoEntries, this.getHiddenRepos());

      const results = await Promise.allSettled(
        repoEntries.map((entry) => this.scanRepo(entry.name, entry.path))
      );
      const scanned: RepoSummary[] = results.map((result, i) =>
        result.status === "fulfilled"
          ? result.value
          : {
              name: repoEntries[i].name,
              path: repoEntries[i].path,
              worktrees: [],
              activity: "idle",
              error: (result.reason as Error)?.message ?? String(result.reason),
            }
      );

      this.lastRepos = scanned;
      // Re-filter: a repo may have been hidden while this scan was running.
      const repos = filterHidden(scanned, this.getHiddenRepos());
      if (this.snapshot(repos) === this.lastRenderedJson) return; // nothing changed since the last render
      this.render(repos);
    } finally {
      this.isRefreshing = false;
      this.setLoading(false);
    }
  }
}
