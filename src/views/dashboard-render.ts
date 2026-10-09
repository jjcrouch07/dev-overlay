import type { RepoSummary } from "../types";
import { formatRelativeTime } from "../format";

export interface DashboardCallbacks {
  onOpenRepo: (repo: RepoSummary) => void;
  onStartClaudeCode: (repoPath: string) => void;
  onHideRepo?: (repo: RepoSummary) => void;
}

function addHideButton(card: HTMLElement, repo: RepoSummary, onHideRepo?: (repo: RepoSummary) => void): void {
  if (!onHideRepo) return;
  const button = document.createElement("button");
  button.className = "cd-hide-repo";
  button.textContent = "✕";
  button.setAttribute("aria-label", `Hide ${repo.name}`);
  button.title = "Hide from dashboard";
  button.addEventListener("click", (e) => {
    e.stopPropagation();
    if (button.disabled) return;
    button.disabled = true; // the modal is async; one click opens one modal
    onHideRepo(repo);
    setTimeout(() => {
      button.disabled = false;
    }, 1000);
  });
  card.appendChild(button);
}

const BADGE_LABEL: Record<string, string> = { active: "agent" };

export function renderDashboard(
  container: HTMLElement,
  repos: RepoSummary[],
  callbacks: DashboardCallbacks,
  now: number = Date.now()
): void {
  container.innerHTML = "";

  if (repos.length === 0) {
    const empty = document.createElement("div");
    empty.className = "cd-empty";
    empty.textContent = "No repos found under this vault.";
    container.appendChild(empty);
    return;
  }

  const grid = document.createElement("div");
  grid.className = "cd-grid";

  for (const repo of repos) {
    const card = document.createElement("div");
    card.className = repo.error ? "cd-card cd-card-error" : "cd-card";
    card.dataset.repoPath = repo.path;

    if (repo.error) {
      const name = document.createElement("div");
      name.className = "cd-repo-name";
      name.textContent = repo.name;
      card.appendChild(name);

      const message = document.createElement("div");
      message.className = "cd-error-message";
      message.textContent = `unavailable — ${repo.error}`;
      card.appendChild(message);
      addHideButton(card, repo, callbacks.onHideRepo);

      grid.appendChild(card);
      continue;
    }

    card.addEventListener("click", () => callbacks.onOpenRepo(repo));

    const head = document.createElement("div");
    head.className = "cd-card-head";

    const name = document.createElement("div");
    name.className = "cd-repo-name";
    name.textContent = repo.name;
    head.appendChild(name);

    if (repo.hasSessionHistory !== false) {
      const badge = document.createElement("span");
      badge.className = `cd-status cd-status-${repo.activity}`;
      badge.textContent = BADGE_LABEL[repo.activity] ?? repo.activity;
      head.appendChild(badge);
    }

    card.appendChild(head);

    const worktreeList = document.createElement("div");
    worktreeList.className = "cd-worktrees";
    for (const wt of repo.worktrees) {
      const row = document.createElement("div");
      row.className = "cd-worktree-row";
      const label = wt.branch ?? wt.lastCommitHash.slice(0, 7);
      const time = formatRelativeTime(wt.lastCommitDate, now);
      row.textContent = time
        ? `${label} · ${wt.lastCommitMessage} · ${time}`
        : `${label} · ${wt.lastCommitMessage}`;
      worktreeList.appendChild(row);
    }
    card.appendChild(worktreeList);

    const actions = document.createElement("div");
    actions.className = "cd-actions";
    const startButton = document.createElement("button");
    startButton.className = "cd-start-claude";
    startButton.textContent = "Start Claude Code";
    startButton.addEventListener("click", (e) => {
      e.stopPropagation();
      if (startButton.disabled) return;
      startButton.disabled = true;
      callbacks.onStartClaudeCode(repo.path);
      setTimeout(() => {
        startButton.disabled = false;
      }, 3000);
    });
    actions.appendChild(startButton);
    card.appendChild(actions);
    addHideButton(card, repo, callbacks.onHideRepo);

    grid.appendChild(card);
  }

  container.appendChild(grid);
}
