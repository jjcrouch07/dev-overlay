import type { RepoSummary } from "../types";
import { formatRelativeTime } from "../format";
import { sectionsFor, type Grouping } from "../repo-groups";

export interface DashboardCallbacks {
  onOpenRepo: (repo: RepoSummary) => void;
  onStartClaudeCode: (repoPath: string) => void;
  /** Opens the repo's actions (move to group, hide). Without it the rows have no ⋯ button. */
  onRepoMenu?: (repo: RepoSummary, event: MouseEvent) => void;
}

const START_COOLDOWN_MS = 3000;
const NO_GROUPS: Grouping = { groups: [], assignment: {} };

function newestCommit(repo: RepoSummary): string {
  let best = "";
  let bestTime = -Infinity;
  for (const wt of repo.worktrees) {
    const t = Date.parse(wt.lastCommitDate);
    if (!Number.isNaN(t) && t > bestTime) {
      best = wt.lastCommitDate;
      bestTime = t;
    }
  }
  return best;
}

function rowTitle(repo: RepoSummary): string {
  if (repo.error) return `${repo.name}\nunavailable — ${repo.error}`;
  const wt = repo.worktrees.find((w) => w.isMain) ?? repo.worktrees[0];
  if (!wt) return repo.name;
  return `${repo.name}\n${wt.branch ?? wt.lastCommitHash.slice(0, 7)} · ${wt.lastCommitMessage}`;
}

function button(cls: string, text: string, label: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.textContent = text;
  b.setAttribute("aria-label", label);
  return b;
}

/** The row above the groups. Drawn once by the view (not by renderDashboard, which clears its container on every refresh). */
export function renderToolbar(container: HTMLElement, onNewProject: () => void): void {
  const bar = document.createElement("div");
  bar.className = "cd-dash-bar";
  const create = button("cd-new-project", "New project", "Create or clone a project");
  create.addEventListener("click", onNewProject);
  bar.appendChild(create);
  container.appendChild(bar);
}

function renderRow(repo: RepoSummary, callbacks: DashboardCallbacks, now: number): HTMLElement {
  const row = document.createElement("div");
  row.className = "cd-group-row";
  row.dataset.repoPath = repo.path;
  row.title = rowTitle(repo);

  const dot = document.createElement("i");
  const state = repo.error ? "error" : repo.hasSessionHistory === false ? "idle" : repo.activity;
  dot.className = `cd-row-dot cd-row-dot-${state}`;
  row.appendChild(dot);

  const name = document.createElement("span");
  name.className = "cd-row-name";
  name.textContent = repo.name;
  row.appendChild(name);

  if (!repo.error) {
    const main = repo.worktrees.find((w) => w.isMain) ?? repo.worktrees[0];
    const branch = document.createElement("span");
    branch.className = "cd-row-branch";
    branch.textContent = main ? (main.branch ?? main.lastCommitHash.slice(0, 7)) : "";
    const message = document.createElement("span");
    message.className = "cd-row-message";
    message.textContent = main?.lastCommitMessage ?? "";
    row.append(branch, message);
    if (repo.worktrees.length > 1) {
      const worktrees = document.createElement("span");
      worktrees.className = "cd-row-worktrees";
      worktrees.textContent = `${repo.worktrees.length} worktrees`;
      row.appendChild(worktrees);
    }
    const time = document.createElement("span");
    time.className = "cd-row-time";
    time.textContent = formatRelativeTime(newestCommit(repo), now);
    row.appendChild(time);
  }

  const actions = document.createElement("span");
  actions.className = "cd-row-actions";
  if (!repo.error) {
    const start = button("cd-row-start", "▶", `Start Claude Code in ${repo.name}`);
    start.title = "Start Claude Code";
    start.addEventListener("click", (e) => {
      e.stopPropagation();
      if (start.disabled) return;
      start.disabled = true; // one click, one session
      callbacks.onStartClaudeCode(repo.path);
      setTimeout(() => {
        start.disabled = false;
      }, START_COOLDOWN_MS);
    });
    actions.appendChild(start);
  }
  const { onRepoMenu } = callbacks;
  if (onRepoMenu) {
    const more = button("cd-row-more", "⋯", `More actions for ${repo.name}`);
    more.title = "More actions";
    more.addEventListener("click", (e) => {
      e.stopPropagation();
      onRepoMenu(repo, e);
    });
    actions.appendChild(more);
    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      onRepoMenu(repo, e);
    });
  }
  row.appendChild(actions);

  if (!repo.error) {
    row.tabIndex = 0;
    row.addEventListener("click", () => callbacks.onOpenRepo(repo));
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target === row) callbacks.onOpenRepo(repo);
    });
  }
  return row;
}

export function renderDashboard(
  container: HTMLElement,
  repos: RepoSummary[],
  callbacks: DashboardCallbacks,
  now: number = Date.now(),
  grouping: Grouping = NO_GROUPS
): void {
  container.innerHTML = "";

  if (repos.length === 0) {
    const empty = document.createElement("div");
    empty.className = "cd-empty";
    empty.textContent = "No repos found under this vault.";
    container.appendChild(empty);
    return;
  }

  const groups = document.createElement("div");
  groups.className = "cd-groups";
  for (const section of sectionsFor(repos, grouping)) {
    const card = document.createElement("section");
    card.className = "cd-group";
    if (section.id !== null) card.dataset.groupId = section.id;
    if (section.color) card.style.setProperty("--cd-group-color", section.color);

    const head = document.createElement("header");
    head.className = "cd-group-head";
    const swatch = document.createElement("i");
    swatch.className = "cd-group-swatch";
    const name = document.createElement("b");
    name.className = "cd-group-name";
    name.textContent = section.name;
    const count = document.createElement("span");
    count.className = "cd-group-count";
    count.textContent = `${section.repos.length} ${section.repos.length === 1 ? "repo" : "repos"}`;
    head.append(swatch, name, count);
    card.appendChild(head);

    if (section.repos.length === 0) {
      const hint = document.createElement("div");
      hint.className = "cd-group-empty";
      hint.textContent = "No repos yet. Use ⋯ on a repo to move it here.";
      card.appendChild(hint);
    }
    for (const repo of section.repos) card.appendChild(renderRow(repo, callbacks, now));
    groups.appendChild(card);
  }
  container.appendChild(groups);
}
