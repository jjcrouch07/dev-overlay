import { ItemView, WorkspaceLeaf, Notice } from "obsidian";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { listRepos, listWorktrees } from "../scanner/repo-scanner";
import { getHeadCommit } from "../scanner/git-log";
import { getActivityLevel, combineActivity, hasSessionHistory } from "../scanner/session-status";
import { renderDashboard } from "./dashboard-render";
import { filterHidden } from "../hidden-repos";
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

  constructor(
    leaf: WorkspaceLeaf,
    vaultRoot: string,
    pollIntervalMs: number,
    onOpenRepo: (repo: RepoSummary) => void,
    private getHiddenRepos: () => string[] = () => [],
    private onHideRepo?: (repo: RepoSummary) => void
  ) {
    super(leaf);
    this.vaultRoot = vaultRoot;
    this.pollIntervalMs = pollIntervalMs;
    this.onOpenRepo = onOpenRepo;
  }

  /** Re-render now, e.g. after the hidden list changed. */
  async refreshNow(): Promise<void> {
    this.lastRenderedJson = null;
    await this.refresh();
  }

  getViewType(): string {
    return DASHBOARD_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Coding Dashboard";
  }

  async onOpen(): Promise<void> {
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
    try {
      let repoEntries: { name: string; path: string }[];
      try {
        repoEntries = await listRepos(this.vaultRoot);
      } catch (err) {
        renderDashboard(this.contentEl, [], {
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
      const repos: RepoSummary[] = results.map((result, i) =>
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

      const json = JSON.stringify(repos);
      if (json === this.lastRenderedJson) return; // nothing changed since the last render
      this.lastRenderedJson = json;

      renderDashboard(this.contentEl, repos, {
        onOpenRepo: this.onOpenRepo,
        onHideRepo: this.onHideRepo,
        onStartClaudeCode: (repoPath) => {
          startClaudeCode(repoPath, execFileAsync).catch((err: Error) => {
            new Notice(`Couldn't start Claude Code in ${repoPath}: ${err.message}`);
          });
        },
      });
    } finally {
      this.isRefreshing = false;
    }
  }
}
