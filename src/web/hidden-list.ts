export interface HiddenRepo {
  path: string;
  name: string;
}

/** Under the repo list: how many repos are hidden, and a way to bring each back. Draws nothing when none are hidden. */
export function renderHiddenRepos(container: HTMLElement, hidden: HiddenRepo[], onUnhide: (repo: HiddenRepo) => Promise<void>): void {
  container.replaceChildren();
  if (hidden.length === 0) return;
  const details = document.createElement("details");
  details.className = "cd-hidden";
  const summary = document.createElement("summary");
  summary.textContent = `Hidden repos (${hidden.length})`;
  details.appendChild(summary);
  for (const repo of hidden) {
    const row = document.createElement("div");
    row.className = "cd-hidden-row";
    row.title = repo.path;
    const name = document.createElement("span");
    name.textContent = repo.name;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cd-unhide";
    button.textContent = "Unhide";
    button.setAttribute("aria-label", `Unhide ${repo.name}`);
    button.addEventListener("click", async () => {
      if (button.disabled) return;
      button.disabled = true; // one click, one request
      button.textContent = "Unhiding…";
      try {
        await onUnhide(repo);
      } catch {
        button.disabled = false;
        button.textContent = "Unhide";
      }
    });
    row.append(name, button);
    details.appendChild(row);
  }
  container.appendChild(details);
}
