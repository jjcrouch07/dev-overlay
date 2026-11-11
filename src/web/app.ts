import { renderDashboard } from "../views/dashboard-render";
import { createLoadingBar } from "../views/loading-bar";
import type { RepoSummary } from "../types";

const POLL_MS = 15_000;
const NOTICE_MS = 8_000;

const body = document.getElementById("cd-body") as HTMLElement;
const notice = document.getElementById("cd-notice") as HTMLElement;
const { setLoading } = createLoadingBar(document.getElementById("cd-bar") as HTMLElement);

let pending = 0; // requests in flight; the bar shows while any is
let lastSnapshot: string | null = null;
let refreshing = false;
let noticeTimer: number | undefined;

function busy(delta: number): void {
  pending += delta;
  setLoading(pending > 0);
}

function showNotice(message: string): void {
  notice.textContent = message;
  notice.hidden = false;
  window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(hideNotice, NOTICE_MS);
}

function hideNotice(): void {
  notice.hidden = true;
}
notice.addEventListener("click", hideNotice);

async function errorOf(res: Response): Promise<string> {
  try {
    return ((await res.json()) as { error?: string }).error ?? `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

async function startClaude(path: string): Promise<void> {
  busy(1);
  try {
    const res = await fetch("/api/start-claude", {
      method: "POST",
      headers: { "content-type": "application/json", "x-coding-dashboard": "1" },
      body: JSON.stringify({ path }),
    });
    if (!res.ok) showNotice(`Couldn't start Claude Code in ${path}: ${await errorOf(res)}`);
  } catch (err) {
    showNotice(`Couldn't start Claude Code in ${path}: ${(err as Error).message}`);
  } finally {
    busy(-1);
  }
}

function draw(repos: RepoSummary[]): void {
  renderDashboard(
    body,
    repos,
    {
      onOpenRepo: () => {}, // the per-repo view lives in Obsidian for now
      onStartClaudeCode: (path) => void startClaude(path),
    },
    Date.now()
  );
}

async function refresh(): Promise<void> {
  if (refreshing) return;
  refreshing = true;
  busy(1);
  try {
    const res = await fetch("/api/repos");
    if (!res.ok) {
      showNotice(`Couldn't scan the repos: ${await errorOf(res)}`);
      return;
    }
    const { repos } = (await res.json()) as { repos: RepoSummary[] };
    const snapshot = JSON.stringify(repos);
    if (snapshot === lastSnapshot) return;
    lastSnapshot = snapshot;
    draw(repos);
  } catch (err) {
    showNotice(`Couldn't reach the dashboard server: ${(err as Error).message}`);
  } finally {
    refreshing = false;
    busy(-1);
  }
}

void refresh();
window.setInterval(() => {
  if (!document.hidden) void refresh();
}, POLL_MS);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void refresh();
});
