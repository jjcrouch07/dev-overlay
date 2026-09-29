import { Plugin, PluginSettingTab, Setting, App, FileSystemAdapter, WorkspaceLeaf } from "obsidian";
import { DashboardView, DASHBOARD_VIEW_TYPE } from "./views/dashboard-view";
import { RepoDetailView, REPO_DETAIL_VIEW_TYPE } from "./views/repo-detail-view";
import { DEFAULT_SETTINGS, type CodingDashboardSettings } from "./settings";
import type { RepoSummary } from "./types";

export default class CodingDashboardPlugin extends Plugin {
  settings: CodingDashboardSettings = DEFAULT_SETTINGS;

  async onload(): Promise<void> {
    await this.loadSettings();

    const adapter = this.app.vault.adapter;
    const vaultRoot = adapter instanceof FileSystemAdapter ? adapter.getBasePath() : "";

    this.registerView(
      DASHBOARD_VIEW_TYPE,
      (leaf) =>
        new DashboardView(leaf, vaultRoot, this.settings.pollIntervalMs, (repo) =>
          this.openRepoDetail(repo)
        )
    );
    this.registerView(REPO_DETAIL_VIEW_TYPE, (leaf) => new RepoDetailView(leaf, this.settings.githubToken));

    this.addRibbonIcon("layout-grid", "Open Coding Dashboard", () => this.openDashboard());
    this.addCommand({
      id: "open-coding-dashboard",
      name: "Open Coding Dashboard",
      callback: () => this.openDashboard(),
    });

    this.addSettingTab(new CodingDashboardSettingTab(this.app, this));
  }

  private async openDashboard(): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(DASHBOARD_VIEW_TYPE)[0];
    const leaf: WorkspaceLeaf = existing ?? this.app.workspace.getLeaf(true);
    if (!existing) {
      await leaf.setViewState({ type: DASHBOARD_VIEW_TYPE, active: true });
    }
    this.app.workspace.revealLeaf(leaf);
  }

  private async openRepoDetail(repo: RepoSummary): Promise<void> {
    const leaf = this.app.workspace.getLeaf(true);
    await leaf.setViewState({
      type: REPO_DETAIL_VIEW_TYPE,
      active: true,
      state: { repoName: repo.name, repoPath: repo.path },
    });
    this.app.workspace.revealLeaf(leaf);
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}

class CodingDashboardSettingTab extends PluginSettingTab {
  plugin: CodingDashboardPlugin;

  constructor(app: App, plugin: CodingDashboardPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    this.containerEl.empty();
    new Setting(this.containerEl)
      .setName("Poll interval (seconds)")
      .setDesc("How often the dashboard rescans repos for activity.")
      .addText((text) =>
        text.setValue(String(this.plugin.settings.pollIntervalMs / 1000)).onChange(async (value) => {
          const seconds = Number(value);
          if (!Number.isFinite(seconds) || seconds <= 0) return;
          this.plugin.settings.pollIntervalMs = seconds * 1000;
          await this.plugin.saveSettings();
          for (const leaf of this.plugin.app.workspace.getLeavesOfType(DASHBOARD_VIEW_TYPE)) {
            (leaf.view as DashboardView).updatePollInterval(this.plugin.settings.pollIntervalMs);
          }
        })
      );

    new Setting(this.containerEl)
      .setName("GitHub token")
      .setDesc(
        "Personal access token (repo scope, or Checks: Read + Pull requests: Read for fine-grained) used to show CI/PR status on repos with a github.com origin. Leave blank to disable."
      )
      .addText((text) => {
        text.inputEl.type = "password";
        text.setValue(this.plugin.settings.githubToken).onChange(async (value) => {
          this.plugin.settings.githubToken = value;
          await this.plugin.saveSettings();
        });
      });
  }
}
