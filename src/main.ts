import { Plugin, PluginSettingTab, Setting, App, FileSystemAdapter, WorkspaceLeaf, Notice } from "obsidian";
import { confirmDialog } from "./views/confirm-modal";
import { addHidden, removeHidden } from "./hidden-repos";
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
        new DashboardView(
          leaf,
          vaultRoot,
          this.settings.pollIntervalMs,
          (repo) => this.openRepoDetail(repo),
          () => this.settings.hiddenRepos,
          (repo) => void this.hideRepo(repo.name, repo.path)
        )
    );
    this.registerView(
      REPO_DETAIL_VIEW_TYPE,
      (leaf) =>
        new RepoDetailView(
          leaf,
          this.settings.githubToken,
          (repoPath) => void this.hideRepo(repoPath.split("/").pop() ?? repoPath, repoPath),
          {
            getClaspPath: () => this.settings.claspPath,
            getCache: () => this.settings.gasCache,
            saveCache: (cache) => {
              this.settings.gasCache = cache;
              void this.saveSettings();
            },
          }
        )
    );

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

  private hiding = false;

  /** Asks first, then hides. Folder on disk is never touched. */
  async hideRepo(name: string, path: string): Promise<void> {
    if (this.hiding) return;
    this.hiding = true;
    try {
      const ok = await confirmDialog(
        this.app,
        {
          title: `Hide ${name}?`,
          message:
            "It will disappear from the dashboard. Files stay on disk. Unhide it any time in the plugin settings.",
          confirmText: "Hide",
          busyText: "Hiding…",
        },
        async () => {
          this.settings.hiddenRepos = addHidden(this.settings.hiddenRepos, path);
          await this.saveSettings();
          for (const leaf of this.app.workspace.getLeavesOfType(REPO_DETAIL_VIEW_TYPE)) {
            if ((leaf.view as RepoDetailView).getRepoPath() === path) leaf.detach();
          }
          this.refreshDashboards(); // instant redraw; the rescan runs behind the loading bar
        }
      );
      if (ok) new Notice(`Hid ${name}`);
    } finally {
      this.hiding = false;
    }
  }

  async unhideRepo(path: string): Promise<void> {
    this.settings.hiddenRepos = removeHidden(this.settings.hiddenRepos, path);
    await this.saveSettings();
    this.refreshDashboards();
  }

  private refreshDashboards(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(DASHBOARD_VIEW_TYPE)) {
      (leaf.view as DashboardView).refreshNow();
    }
  }

  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) ?? {};
    // Fresh array/object per load so the shared defaults are never mutated.
    this.settings = { ...DEFAULT_SETTINGS, ...saved, hiddenRepos: saved.hiddenRepos ?? [], gasCache: saved.gasCache ?? {} };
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

    new Setting(this.containerEl)
      .setName("clasp path")
      .setDesc(
        "Where the clasp command lives, used to show which commit is live in Google Apps Script. Leave blank to find it automatically."
      )
      .addText((text) =>
        text
          .setPlaceholder("/Users/you/.nvm/versions/node/v22/bin/clasp")
          .setValue(this.plugin.settings.claspPath)
          .onChange(async (value) => {
            this.plugin.settings.claspPath = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(this.containerEl).setName("Hidden repos").setHeading();
    const hidden = this.plugin.settings.hiddenRepos;
    if (hidden.length === 0) {
      this.containerEl.createEl("p", { text: "None", cls: "setting-item-description" });
    }
    for (const path of hidden) {
      new Setting(this.containerEl).setName(path.split("/").pop() ?? path).setDesc(path).addButton((button) =>
        button.setButtonText("Unhide").onClick(async () => {
          button.setDisabled(true);
          await this.plugin.unhideRepo(path);
          this.display();
        })
      );
    }
  }
}
