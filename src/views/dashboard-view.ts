import { ItemView, WorkspaceLeaf, Notice } from "obsidian";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { listRepos, type ScannedRepo } from "../scanner/repo-scanner";
import { scanRepos } from "../scanner/scan-repos";
import { renderDashboard, renderToolbar } from "./dashboard-render";
import { filterHidden } from "../hidden-repos";
import { createLoadingBar } from "./loading-bar";
import { startClaudeCode } from "../actions/claude-launcher";
import type { RepoSummary } from "../types";

export const DASHBOARD_VIEW_TYPE = "coding-dashboard-view";

const execFileAsync = promisify(execFile);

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

  /** What the dashboard shows: the repos, each with its subfolder group. A poll that finds the same skips the redraw. */
  private snapshot(repos: RepoSummary[]): string {
    return JSON.stringify(repos);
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
      Date.now()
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

  private async refresh(): Promise<void> {
    if (this.isRefreshing) return; // a scan from the previous tick is still running
    this.isRefreshing = true;
    this.setLoading(true);
    try {
      let repoEntries: ScannedRepo[];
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

      const scanned = await scanRepos(repoEntries);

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
