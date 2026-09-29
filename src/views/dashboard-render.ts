import type { RepoSummary } from "../types";

export interface DashboardCallbacks {
  onOpenRepo: (repo: RepoSummary) => void;
  onStartClaudeCode: (repoPath: string) => void;
}

export function renderDashboard(
  container: HTMLElement,
  repos: RepoSummary[],
  callbacks: DashboardCallbacks
): void {
  container.innerHTML = "";
  const grid = document.createElement("div");
  grid.className = "cd-grid";

  for (const repo of repos) {
    const card = document.createElement("div");
    card.className = "cd-card";
    card.dataset.repoPath = repo.path;
    card.addEventListener("click", () => callbacks.onOpenRepo(repo));

    const head = document.createElement("div");
    head.className = "cd-card-head";

    const name = document.createElement("div");
    name.className = "cd-repo-name";
    name.textContent = repo.name;
    head.appendChild(name);

    const badge = document.createElement("span");
    badge.className = `cd-status cd-status-${repo.activity}`;
    badge.textContent = repo.activity;
    head.appendChild(badge);

    card.appendChild(head);

    const worktreeList = document.createElement("div");
    worktreeList.className = "cd-worktrees";
    for (const wt of repo.worktrees) {
      const row = document.createElement("div");
      row.className = "cd-worktree-row";
      const label = wt.branch ?? wt.lastCommitHash.slice(0, 7);
      row.textContent = `${label} · ${wt.lastCommitMessage}`;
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
      callbacks.onStartClaudeCode(repo.path);
    });
    actions.appendChild(startButton);
    card.appendChild(actions);

    grid.appendChild(card);
  }

  container.appendChild(grid);
}
