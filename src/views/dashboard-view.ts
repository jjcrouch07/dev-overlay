import { ItemView, WorkspaceLeaf, Notice } from "obsidian";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { listRepos, listWorktrees } from "../scanner/repo-scanner";
import { getCommitLog } from "../scanner/git-log";
import { getActivityLevel } from "../scanner/session-status";
import { renderDashboard } from "./dashboard-render";
import { startClaudeCode } from "../actions/claude-launcher";
import type { RepoSummary, WorktreeInfo } from "../types";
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

  constructor(
    leaf: WorkspaceLeaf,
    vaultRoot: string,
    pollIntervalMs: number,
    onOpenRepo: (repo: RepoSummary) => void
  ) {
    super(leaf);
    this.vaultRoot = vaultRoot;
    this.pollIntervalMs = pollIntervalMs;
    this.onOpenRepo = onOpenRepo;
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

  private async scanRepo(name: string, path: string): Promise<RepoSummary> {
    const rawWorktrees = await listWorktrees(path);
    const worktrees: WorktreeInfo[] = [];
    for (const wt of rawWorktrees) {
      const commits = await getCommitLog(wt.path);
      const latest = commits[0];
      worktrees.push({
        path: wt.path,
        branch: wt.branch,
        isMain: wt.path === path,
        lastCommitHash: latest?.hash ?? "",
        lastCommitMessage: latest?.message ?? "(no commits)",
        lastCommitDate: latest?.authorDate ?? "",
      });
    }
    const activity = await getActivityLevel(path, CLAUDE_PROJECTS_ROOT);
    return { name, path, worktrees, activity };
  }

  private async refresh(): Promise<void> {
    const repoEntries = await listRepos(this.vaultRoot);
    const results = await Promise.allSettled(
      repoEntries.map((entry) => this.scanRepo(entry.name, entry.path))
    );
    const repos: RepoSummary[] = [];
    for (const result of results) {
      if (result.status === "fulfilled") {
        repos.push(result.value);
      }
      // a failed scan is simply omitted from this render pass rather than
      // crashing the whole dashboard; it reappears once the repo is healthy again
    }

    renderDashboard(this.contentEl, repos, {
      onOpenRepo: this.onOpenRepo,
      onStartClaudeCode: (repoPath) => {
        startClaudeCode(repoPath, execFileAsync).catch((err: Error) => {
          new Notice(`Couldn't start Claude Code: ${err.message}`);
        });
      },
    });
  }
}
