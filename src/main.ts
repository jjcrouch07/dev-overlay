import { Plugin, PluginSettingTab, Setting, App, FileSystemAdapter, WorkspaceLeaf, Notice, Menu } from "obsidian";
import { confirmDialog } from "./views/confirm-modal";
import { promptText } from "./views/text-prompt-modal";
import { GROUP_COLORS, addGroup, assignRepo, deleteGroup, readGrouping, recolorGroup, renameGroup, type Grouping } from "./repo-groups";
import { addHidden, removeHidden } from "./hidden-repos";
import { checkDeleteSafety, gatherRisks, runDeleteRepo } from "./delete-repo";
import { DeleteRepoModal } from "./views/delete-repo-modal";
import { existsSync, statSync } from "node:fs";
import { DashboardView, DASHBOARD_VIEW_TYPE } from "./views/dashboard-view";
import { RepoDetailView, REPO_DETAIL_VIEW_TYPE } from "./views/repo-detail-view";
import { DEFAULT_SETTINGS, type CodingDashboardSettings } from "./settings";
import type { RepoSummary } from "./types";
import { join } from "node:path";
import { homedir } from "node:os";
import { startClaudeCode } from "./actions/claude-launcher";
import { createClasp, defaultExec } from "./gas/clasp";
import { createGh } from "./projects/gh";
import { buildSteps, checkAvailable, nodeFs, type PipelineDeps } from "./projects/create-pipeline";
import { NewProjectModal } from "./projects/new-project-modal";

export default class CodingDashboardPlugin extends Plugin {
  settings: CodingDashboardSettings = DEFAULT_SETTINGS;
  private vaultRoot = "";

  async onload(): Promise<void> {
    await this.loadSettings();

    const adapter = this.app.vault.adapter;
    const vaultRoot = adapter instanceof FileSystemAdapter ? adapter.getBasePath() : "";
    this.vaultRoot = vaultRoot;

    this.registerView(
      DASHBOARD_VIEW_TYPE,
      (leaf) =>
        new DashboardView(
          leaf,
          vaultRoot,
          this.settings.pollIntervalMs,
          (repo) => this.openRepoDetail(repo),
          () => this.settings.hiddenRepos,
          () => this.getGrouping(),
          (repo, event) => this.showRepoMenu(repo, event),
          () => this.openNewProject()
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
          },
          {
            getTrunk: (repoPath) => this.settings.trunkOf[repoPath],
            setTrunk: (repoPath, branch) => {
              if (branch) this.settings.trunkOf[repoPath] = branch;
              else delete this.settings.trunkOf[repoPath];
              void this.saveSettings();
            },
          },
          () => this.settings.glabPath,
          (repoPath) => this.deleteRepo(repoPath.split("/").pop() ?? repoPath, repoPath)
        )
    );

    this.addRibbonIcon("layout-grid", "Open Coding Dashboard", () => this.openDashboard());
    this.addCommand({
      id: "open-coding-dashboard",
      name: "Open Coding Dashboard",
      callback: () => this.openDashboard(),
    });
    this.addCommand({
      id: "new-project",
      name: "New project",
      callback: () => this.openNewProject(),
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

  private openNewProject(): void {
    if (!this.vaultRoot) {
      new Notice("The vault has no folder on disk to put a project in.");
      return;
    }
    const gh = createGh(() => this.settings.ghPath);
    const deps: PipelineDeps = {
      vaultRoot: this.vaultRoot,
      gh,
      clasp: createClasp(() => this.settings.claspPath),
      exec: defaultExec,
      fs: nodeFs,
      rescan: () => this.refreshDashboards(),
      launchClaude: (dir) => startClaudeCode(dir, (cmd, args) => defaultExec(cmd, args, {})),
    };
    new NewProjectModal(this.app, {
      loadOwners: () => gh.listOwners(),
      listRepos: (owner) => gh.listRepos(owner),
      checkAvailable: (req) => checkAvailable(req, deps),
      buildSteps: (req) => buildSteps(req, deps),
      describePath: (name) => join(this.vaultRoot, name).replace(homedir(), "~"),
    }).open();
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

  private deleting = false;

  /** Moves the folder to the macOS Trash. Swapped out in tests so they never touch the real Trash. */
  trashItem: (path: string) => Promise<void> = (path) =>
    (require("electron") as { shell: { trashItem: (p: string) => Promise<void> } }).shell.trashItem(path);

  private checkDeleteSafety(path: string): string | null {
    return checkDeleteSafety(path, {
      roots: this.vaultRoot ? [this.vaultRoot] : [],
      home: homedir(),
      vaultRoot: this.vaultRoot,
      isDirectory: (p) => {
        try {
          return statSync(p).isDirectory();
        } catch {
          return false;
        }
      },
      hasGit: (p) => existsSync(join(p, ".git")),
    });
  }

  /** Asks (listing what would be lost, typed-name gate), then moves the repo folder to the Trash. */
  deleteRepo(name: string, path: string): void {
    if (this.deleting) return;
    const refusal = this.checkDeleteSafety(path);
    if (refusal) {
      new Notice(`Won't delete ${name}: ${refusal}`);
      return;
    }
    this.deleting = true;
    new DeleteRepoModal(
      this.app,
      {
        name,
        path,
        risks: gatherRisks(path),
        onDelete: async () => {
          const result = await runDeleteRepo({
            path,
            checkSafety: () => this.checkDeleteSafety(path),
            trash: (p) => this.trashItem(p),
            afterDelete: async () => {
              if (this.settings.hiddenRepos.includes(path)) {
                this.settings.hiddenRepos = removeHidden(this.settings.hiddenRepos, path);
                await this.saveSettings();
              }
              for (const leaf of this.app.workspace.getLeavesOfType(REPO_DETAIL_VIEW_TYPE)) {
                if ((leaf.view as RepoDetailView).getRepoPath() === path) leaf.detach();
              }
              this.refreshDashboards();
            },
          });
          if (result.ok) new Notice(`Moved ${name} to the Trash`);
          else new Notice(`Couldn't delete ${name}: ${result.error}`);
          return result;
        },
      },
      () => {
        this.deleting = false;
      }
    ).open();
  }

  async unhideRepo(path: string): Promise<void> {
    this.settings.hiddenRepos = removeHidden(this.settings.hiddenRepos, path);
    await this.saveSettings();
    this.refreshDashboards();
  }

  getGrouping(): Grouping {
    return { groups: this.settings.repoGroups, assignment: this.settings.repoGroupOf };
  }

  /** Saves the groups and redraws every open dashboard. Nothing on disk changed, so there is no rescan. */
  async setGrouping(grouping: Grouping): Promise<void> {
    this.settings.repoGroups = grouping.groups;
    this.settings.repoGroupOf = grouping.assignment;
    await this.saveSettings();
    for (const leaf of this.app.workspace.getLeavesOfType(DASHBOARD_VIEW_TYPE)) {
      (leaf.view as DashboardView).redrawNow();
    }
  }

  /** Asks for a name, creates the group and returns its id (null when cancelled). */
  async createGroup(): Promise<string | null> {
    const name = await promptText(this.app, { title: "New group", placeholder: "e.g. HCS", confirmText: "Create" });
    if (name === null) return null;
    const { grouping, id } = addGroup(this.getGrouping(), name);
    await this.setGrouping(grouping);
    return id;
  }

  private showRepoMenu(repo: RepoSummary, event: MouseEvent): void {
    const grouping = this.getGrouping();
    const current = grouping.assignment[repo.path];
    const menu = new Menu();
    for (const group of grouping.groups) {
      menu.addItem((item) =>
        item
          .setTitle(`Move to ${group.name}`)
          .setChecked(current === group.id)
          .onClick(() => void this.setGrouping(assignRepo(this.getGrouping(), repo.path, group.id)))
      );
    }
    if (grouping.groups.some((g) => g.id === current)) {
      menu.addItem((item) =>
        item.setTitle("Remove from group").onClick(() => void this.setGrouping(assignRepo(this.getGrouping(), repo.path, null)))
      );
    }
    menu.addItem((item) =>
      item.setTitle("New group…").onClick(async () => {
        const id = await this.createGroup();
        if (id !== null) await this.setGrouping(assignRepo(this.getGrouping(), repo.path, id));
      })
    );
    menu.addSeparator();
    menu.addItem((item) => item.setTitle("Hide repo").onClick(() => void this.hideRepo(repo.name, repo.path)));
    menu.addItem((item) => item.setTitle("Delete repo…").onClick(() => this.deleteRepo(repo.name, repo.path)));
    menu.showAtMouseEvent(event);
  }

  private refreshDashboards(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(DASHBOARD_VIEW_TYPE)) {
      (leaf.view as DashboardView).refreshNow();
    }
  }

  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) ?? {};
    // Fresh array/object per load so the shared defaults are never mutated.
    const grouping = readGrouping(saved);
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...saved,
      hiddenRepos: saved.hiddenRepos ?? [],
      gasCache: saved.gasCache ?? {},
      trunkOf: saved.trunkOf ?? {},
      repoGroups: grouping.groups,
      repoGroupOf: grouping.assignment,
    };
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

    new Setting(this.containerEl)
      .setName("gh path")
      .setDesc("Where the GitHub CLI lives, used by New project to create and clone repos. Leave blank to find it automatically.")
      .addText((text) =>
        text
          .setPlaceholder("/opt/homebrew/bin/gh")
          .setValue(this.plugin.settings.ghPath)
          .onChange(async (value) => {
            this.plugin.settings.ghPath = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(this.containerEl)
      .setName("glab path")
      .setDesc("Where the GitLab CLI lives, used to show open merge requests on repos with a gitlab.com origin. Leave blank to find it automatically.")
      .addText((text) =>
        text
          .setPlaceholder("/opt/homebrew/bin/glab")
          .setValue(this.plugin.settings.glabPath)
          .onChange(async (value) => {
            this.plugin.settings.glabPath = value.trim();
            await this.plugin.saveSettings();
          })
      );

    this.displayGroups();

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
  private displayGroups(): void {
    new Setting(this.containerEl)
      .setName("Dashboard groups")
      .setHeading()
      .addButton((button) =>
        button.setButtonText("Add group").onClick(async () => {
          button.setDisabled(true);
          await this.plugin.createGroup();
          this.display();
        })
      );
    const { groups } = this.plugin.getGrouping();
    if (groups.length === 0) {
      this.containerEl.createEl("p", {
        text: "None yet. Use the ⋯ on a repo in the dashboard, or add one here.",
        cls: "setting-item-description",
      });
    }
    for (const group of groups) {
      const palette = GROUP_COLORS.some((c) => c.value === group.color) ? GROUP_COLORS : [...GROUP_COLORS, { name: "Custom", value: group.color }];
      new Setting(this.containerEl)
        .addText((text) =>
          text.setValue(group.name).onChange((value) => void this.plugin.setGrouping(renameGroup(this.plugin.getGrouping(), group.id, value)))
        )
        .addDropdown((dropdown) => {
          for (const c of palette) dropdown.addOption(c.value, c.name);
          dropdown.setValue(group.color).onChange((value) => void this.plugin.setGrouping(recolorGroup(this.plugin.getGrouping(), group.id, value)));
        })
        .addButton((button) =>
          button.setButtonText("Delete").onClick(async () => {
            const ok = await confirmDialog(
              this.app,
              {
                title: `Delete ${group.name}?`,
                message: "Its repos move to Other. No repo or folder is touched.",
                confirmText: "Delete",
                busyText: "Deleting…",
              },
              async () => {
                await this.plugin.setGrouping(deleteGroup(this.plugin.getGrouping(), group.id));
              }
            );
            if (ok) this.display();
          })
        );
    }
  }
}
