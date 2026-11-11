import hljs from "highlight.js/lib/common";
import { renderDashboard } from "../views/dashboard-render";
import { renderRepoDetail, repoDetailRenderKey, type RepoDetailData } from "../views/repo-detail-render";
import { createLoadingBar } from "../views/loading-bar";
import type { FileTreeNode, RepoSummary } from "../types";

const POLL_MS = 15_000;
const NOTICE_MS = 8_000;

const root = document.getElementById("cd-body") as HTMLElement;
const notice = document.getElementById("cd-notice") as HTMLElement;
const page = document.querySelector(".cd-web") as HTMLElement;
const { setLoading } = createLoadingBar(document.getElementById("cd-bar") as HTMLElement);

let pending = 0; // requests in flight; the bar shows while any is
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

// ---- routing: "#repo=<path>" is a repo's page, anything else is the list ----

function routedRepo(): string | null {
  const m = /^#repo=(.+)$/.exec(window.location.hash);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return null;
  }
}

function openRepo(path: string): void {
  window.location.hash = `repo=${encodeURIComponent(path)}`;
}

// ---- the list ----

let listEl: HTMLElement | null = null;
let lastListSnapshot: string | null = null;
let refreshingList = false;

function showList(): void {
  page.classList.remove("cd-web-wide");
  root.replaceChildren();
  listEl = document.createElement("div");
  root.appendChild(listEl);
  lastListSnapshot = null;
  void refreshList();
}

async function refreshList(): Promise<void> {
  if (refreshingList || !listEl) return;
  const target = listEl;
  refreshingList = true;
  busy(1);
  try {
    const res = await fetch("/api/repos");
    if (!res.ok) {
      showNotice(`Couldn't scan the repos: ${await errorOf(res)}`);
      return;
    }
    const { repos } = (await res.json()) as { repos: RepoSummary[] };
    if (target !== listEl) return; // the page changed while the scan ran
    const snapshot = JSON.stringify(repos);
    if (snapshot === lastListSnapshot) return;
    lastListSnapshot = snapshot;
    renderDashboard(target, repos, { onOpenRepo: (repo) => openRepo(repo.path), onStartClaudeCode: (path) => void startClaude(path) }, Date.now());
  } catch (err) {
    showNotice(`Couldn't reach the dashboard server: ${(err as Error).message}`);
  } finally {
    refreshingList = false;
    busy(-1);
  }
}

// ---- a repo's page ----

let detailEl: HTMLElement | null = null;
let detailRepo = "";
let detailWorktree = "";
let detailKey: string | null = null;
let lastDetail: RepoDetailData | null = null;
let pendingScrollToHash: string | undefined;
let refreshingDetail = false;

function highlight(code: string, fileName: string): string {
  try {
    const language = fileName.split(".").pop() ?? "";
    return hljs.highlight(code, { language, ignoreIllegals: true }).value;
  } catch {
    return hljs.highlightAuto(code).value;
  }
}

async function readError(res: Response): Promise<never> {
  throw new Error(await errorOf(res));
}

const detailCallbacks = {
  onStartClaudeCode: (path: string) => void startClaude(path),
  loadFileContent: async (node: FileTreeNode) => {
    const res = await fetch(`/api/file?path=${encodeURIComponent(node.path)}`);
    return res.ok ? ((await res.json()) as { isBinary: boolean; content: string; truncated?: boolean }) : readError(res);
  },
  loadFullText: async (node: FileTreeNode) => {
    const res = await fetch(`/api/file?path=${encodeURIComponent(node.path)}&full=1`);
    return res.ok ? ((await res.json()) as { text: string }).text : readError(res);
  },
  highlight,
  onSelectWorktree: (path: string) => {
    detailWorktree = path;
    pendingScrollToHash = lastDetail?.worktrees?.find((w) => w.path === path)?.lastCommitHash;
    void refreshDetail();
  },
};

function showDetail(repoPath: string): void {
  page.classList.add("cd-web-wide");
  root.replaceChildren();
  const nav = document.createElement("nav");
  nav.className = "cd-web-nav";
  const back = document.createElement("a");
  back.className = "cd-web-back";
  back.href = "#";
  back.textContent = "← All repos";
  const title = document.createElement("b");
  title.textContent = repoPath.split("/").pop() ?? repoPath;
  nav.append(back, title);
  detailEl = document.createElement("div");
  detailEl.className = "cd-web-detail";
  root.append(nav, detailEl);
  detailRepo = repoPath;
  detailWorktree = repoPath;
  detailKey = null;
  lastDetail = null;
  pendingScrollToHash = undefined;
  void refreshDetail();
}

async function refreshDetail(): Promise<void> {
  if (refreshingDetail || !detailEl) return;
  const target = detailEl;
  const repoPath = detailRepo;
  refreshingDetail = true;
  busy(1);
  try {
    const query = `path=${encodeURIComponent(repoPath)}&worktree=${encodeURIComponent(detailWorktree)}`;
    const res = await fetch(`/api/repo?${query}`);
    if (!res.ok) {
      const message = `Couldn't load ${repoPath}: ${await errorOf(res)}`;
      showNotice(message);
      if (!lastDetail) target.textContent = message;
      return;
    }
    const { detail } = (await res.json()) as { detail: RepoDetailData };
    if (target !== detailEl) return; // the page changed while it loaded
    lastDetail = detail;
    const payload: RepoDetailData = { ...detail, now: Date.now(), scrollToHash: pendingScrollToHash };
    pendingScrollToHash = undefined;
    const key = repoDetailRenderKey(payload);
    if (key === detailKey) return; // nothing changed: keep the open file, zoom and scroll
    detailKey = key;
    renderRepoDetail(target, payload, detailCallbacks);
  } catch (err) {
    showNotice(`Couldn't reach the dashboard server: ${(err as Error).message}`);
  } finally {
    refreshingDetail = false;
    busy(-1);
  }
}

// ---- start ----

function route(): void {
  const repoPath = routedRepo();
  if (repoPath) showDetail(repoPath);
  else showList();
}

window.addEventListener("hashchange", route);
window.setInterval(() => {
  if (document.hidden) return;
  if (routedRepo()) void refreshDetail();
  else void refreshList();
}, POLL_MS);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  if (routedRepo()) void refreshDetail();
  else void refreshList();
});
route();
