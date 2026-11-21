import hljs from "highlight.js/lib/common";
import { renderDashboard } from "../views/dashboard-render";
import { renderRepoDetail, repoDetailRenderKey, type RepoDetailData } from "../views/repo-detail-render";
import { createLoadingBar } from "../views/loading-bar";
import type { FileTreeNode, RepoSummary } from "../types";
import { isFollowHash, nextPollDelay, parseRoute, repoHash } from "./route";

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

// ---- routing: "#repo=<path>[&worktree=<path>]" is a repo's page, anything else is the list ----

function openRepo(path: string): void {
  window.location.hash = repoHash(path);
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

/** Refreshes the list. Resolves true when something new was drawn, false when nothing changed or it failed. */
async function refreshList(): Promise<boolean> {
  if (refreshingList || !listEl) return false;
  const target = listEl;
  refreshingList = true;
  busy(1);
  try {
    const res = await fetch("/api/repos");
    if (!res.ok) {
      showNotice(`Couldn't scan the repos: ${await errorOf(res)}`);
      return false;
    }
    const { repos } = (await res.json()) as { repos: RepoSummary[] };
    if (target !== listEl) return false; // the page changed while the scan ran
    const snapshot = JSON.stringify(repos);
    if (snapshot === lastListSnapshot) return false;
    lastListSnapshot = snapshot;
    renderDashboard(target, repos, { onOpenRepo: (repo) => openRepo(repo.path), onStartClaudeCode: (path) => void startClaude(path) }, Date.now());
    return true;
  } catch (err) {
    showNotice(`Couldn't reach the dashboard server: ${(err as Error).message}`);
    return false;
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

function showDetail(repoPath: string, worktree: string | null): void {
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
  detailWorktree = worktree ?? repoPath;
  detailKey = null;
  lastDetail = null;
  pendingScrollToHash = undefined;
  void refreshDetail();
}

/** Refreshes a repo's page. Resolves true when something new was drawn, false when nothing changed or it failed. */
async function refreshDetail(): Promise<boolean> {
  if (refreshingDetail || !detailEl) return false;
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
      return false;
    }
    const { detail } = (await res.json()) as { detail: RepoDetailData };
    if (target !== detailEl) return false; // the page changed while it loaded
    lastDetail = detail;
    const payload: RepoDetailData = { ...detail, now: Date.now(), scrollToHash: pendingScrollToHash, glance: true };
    pendingScrollToHash = undefined;
    const key = repoDetailRenderKey(payload);
    if (key === detailKey) return false; // nothing changed: keep the open file, zoom and scroll
    detailKey = key;
    renderRepoDetail(target, payload, detailCallbacks);
    return true;
  } catch (err) {
    showNotice(`Couldn't reach the dashboard server: ${(err as Error).message}`);
    return false;
  } finally {
    refreshingDetail = false;
    busy(-1);
  }
}

// ---- start ----

function refreshCurrent(): Promise<boolean> {
  if (isFollowHash(window.location.hash)) return detailEl ? refreshDetail() : Promise.resolve(false);
  return parseRoute(window.location.hash).repo ? refreshDetail() : refreshList();
}

function route(): void {
  if (isFollowHash(window.location.hash)) {
    followKey = null;
    void follow();
    return;
  }
  const { repo, worktree } = parseRoute(window.location.hash);
  if (repo) showDetail(repo, worktree);
  else showList();
}

// ---- follow mode ("#follow", for the cmux Dock): shows the repo of the workspace you're focused on ----

const FOLLOW_MS = 2_000;
let followKey: string | null = null;
let followTimer: number | undefined;

async function follow(): Promise<void> {
  window.clearTimeout(followTimer);
  if (!isFollowHash(window.location.hash)) return;
  if (!document.hidden) {
    try {
      const res = await fetch("/api/focused");
      const { focused } = (await res.json()) as { focused: { repo: string; worktree: string | null } | null };
      const key = focused ? `${focused.repo}|${focused.worktree ?? ""}` : "";
      if (key !== followKey) {
        followKey = key;
        if (focused) showDetail(focused.repo, focused.worktree);
        else showFollowIdle();
      }
    } catch {
      /* server hiccup: try again next tick */
    }
  }
  followTimer = window.setTimeout(() => void follow(), FOLLOW_MS);
}

function showFollowIdle(): void {
  detailEl = null;
  page.classList.remove("cd-web-wide");
  root.replaceChildren();
  const p = document.createElement("p");
  p.className = "cd-web-back";
  p.textContent = "The focused workspace isn't in a repo on the dashboard.";
  root.appendChild(p);
}

// Each refresh runs git over every repo, so it backs off while nothing changes (see nextPollDelay) and
// snaps back to fast when the pane is shown again, focused, or the page changes.
let unchanged = 0;
let pollTimer: number | undefined;

function schedule(): void {
  window.clearTimeout(pollTimer);
  pollTimer = window.setTimeout(() => void tick(), nextPollDelay(unchanged));
}

async function tick(): Promise<void> {
  if (!document.hidden) unchanged = (await refreshCurrent()) ? 0 : unchanged + 1;
  schedule();
}

function wake(): void {
  unchanged = 0;
  if (!document.hidden) void refreshCurrent();
  schedule();
}

window.addEventListener("hashchange", () => {
  route();
  unchanged = 0;
  schedule();
});
window.addEventListener("focus", wake);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) wake();
});
route();
schedule();
