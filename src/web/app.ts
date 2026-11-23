import hljs from "highlight.js/lib/common";
import { renderDashboard } from "../views/dashboard-render";
import { renderRepoDetail, repoDetailRenderKey, type RepoDetailData } from "../views/repo-detail-render";
import { createBranchTreeState, mountBranchTree, type BranchTreeState, type CommitFileLine } from "../views/branch-tree-draw";
import { createLoadingBar } from "../views/loading-bar";
import { createManualRefresh } from "../views/manual-refresh";
import { mountDeleteRepoForm } from "../views/delete-repo-form";
import type { RepoRisks } from "../delete-risks";
import type { GithubStatusMap, OpenPr } from "../github/github-status";
import type { GithubSyncStatus } from "../views/repo-detail-render";
import type { GasView } from "../gas/types";
import type { FileTreeNode, RepoSummary } from "../types";
import { errorOf, getJson, postJson } from "./api";
import { confirmDialog, openDialog } from "./dialog";
import { renderHiddenRepos, type HiddenRepo } from "./hidden-list";
import { openMenu } from "./menu";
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
let hiddenEl: HTMLElement | null = null;
let lastListSnapshot: string | null = null;
let refreshingList = false;

function leaveTree(): void {
  unmountTree?.();
  unmountTree = null;
  treeEl = null;
  viewButtons = null;
}

function showList(): void {
  leaveTree();
  page.classList.remove("cd-web-wide");
  root.replaceChildren();
  listEl = document.createElement("div");
  hiddenEl = document.createElement("div");
  root.append(listEl, hiddenEl);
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
    let repos: RepoSummary[];
    let hidden: HiddenRepo[];
    try {
      [{ repos }, { hidden }] = await Promise.all([getJson<{ repos: RepoSummary[] }>("/api/repos"), getJson<{ hidden: HiddenRepo[] }>("/api/hidden")]);
    } catch (err) {
      showNotice(`Couldn't scan the repos: ${(err as Error).message}`);
      return false;
    }
    if (target !== listEl) return false; // the page changed while the scan ran
    const snapshot = JSON.stringify([repos, hidden]);
    if (snapshot === lastListSnapshot) return false;
    lastListSnapshot = snapshot;
    renderDashboard(
      target,
      repos,
      {
        onOpenRepo: (repo) => openRepo(repo.path),
        onStartClaudeCode: (path) => void startClaude(path),
        onRepoMenu: (repo, event) => {
          const box = (event.currentTarget as HTMLElement | null)?.getBoundingClientRect();
          // From the keyboard or the ⋯ button there is no pointer position worth using: sit under the button.
          const usable = box !== undefined && (box.width > 0 || box.height > 0); // a hidden button has an empty box
          const at = event.type === "contextmenu" || !usable ? { x: event.clientX, y: event.clientY } : { x: box.left, y: box.bottom };
          openMenu(
            [
              { label: "Hide repo", onSelect: () => void hideRepo(repo.name, repo.path) },
              { label: "Delete repo…", danger: true, onSelect: () => void deleteRepo(repo.name, repo.path) },
            ],
            at
          );
        },
      },
      Date.now()
    );
    if (hiddenEl) renderHiddenRepos(hiddenEl, hidden, async (repo) => {
      await postJson("/api/unhide", { path: repo.path });
      await refreshList();
    });
    return true;
  } catch (err) {
    showNotice(`Couldn't reach the dashboard server: ${(err as Error).message}`);
    return false;
  } finally {
    refreshingList = false;
    busy(-1);
  }
}

// ---- hide and delete (from the list's menu or a repo's page) ----

/** Leaves a repo that was just hidden or deleted: back to the list, or to the idle message when following. */
function afterRepoGone(): void {
  lastListSnapshot = null;
  if (isFollowHash(window.location.hash)) {
    followKey = null;
    void follow();
  } else if (parseRoute(window.location.hash).repo) {
    window.location.hash = "";
  } else {
    void refreshList();
  }
}

let hiding = false;

async function hideRepo(name: string, path: string): Promise<void> {
  if (hiding) return;
  hiding = true;
  try {
    const hidden = await confirmDialog({
      title: `Hide ${name}?`,
      message: "It will disappear from the dashboard. Files stay on disk. Unhide it any time from the list.",
      confirmText: "Hide",
      busyText: "Hiding…",
      action: async () => {
        await postJson("/api/hide", { path });
      },
    });
    if (hidden) afterRepoGone();
  } finally {
    hiding = false;
  }
}

let deleting = false;

async function deleteRepo(name: string, path: string): Promise<void> {
  if (deleting) return;
  deleting = true;
  let opened = false;
  busy(1);
  try {
    const check = await getJson<{ refusal: string } | { risks: RepoRisks }>(`/api/delete-check?path=${encodeURIComponent(path)}`);
    if ("refusal" in check) {
      showNotice(`Won't delete ${name}: ${check.refusal}`);
      return;
    }
    opened = true;
    const form: { isBusy: () => boolean } = { isBusy: () => false };
    const dialog = openDialog(`Delete ${name}?`, { canClose: () => !form.isBusy(), onClosed: () => (deleting = false) });
    Object.assign(
      form,
      mountDeleteRepoForm(dialog.body, {
        name,
        path,
        risks: Promise.resolve(check.risks),
        onDelete: async () => {
          try {
            await postJson("/api/delete", { path, name });
            return { ok: true };
          } catch (err) {
            return { ok: false, error: (err as Error).message };
          }
        },
        onCancel: dialog.close,
        onDone: () => {
          dialog.close();
          afterRepoGone();
        },
      })
    );
  } catch (err) {
    showNotice(`Couldn't check ${name}: ${(err as Error).message}`);
  } finally {
    busy(-1);
    if (!opened) deleting = false;
  }
}

// ---- a repo's page ----

let detailEl: HTMLElement | null = null;
let detailRepo = "";
let detailWorktree = "";
let detailKey: string | null = null;
// The page has two views of a repo: the timeline and the branch tree. Only the shown one is drawn (the tree measures its cards, which needs them on screen).
type DetailView = "timeline" | "tree";
let detailView: DetailView = readView();
let treeEl: HTMLElement | null = null;
let treeKey: string | null = null;
let treeState: BranchTreeState = createBranchTreeState();
let unmountTree: (() => void) | null = null;
let viewButtons: Record<DetailView, HTMLButtonElement> | null = null;

function readView(): DetailView {
  try {
    return window.localStorage.getItem("cd-view") === "tree" ? "tree" : "timeline";
  } catch {
    return "timeline";
  }
}

function setView(view: DetailView): void {
  detailView = view;
  try {
    window.localStorage.setItem("cd-view", view);
  } catch {
    /* the choice just isn't remembered */
  }
  detailKey = null;
  treeKey = null;
  drawDetail();
}
let lastDetail: RepoDetailData | null = null;
/** The last local data seen for each repo and worktree, so switching back to one draws at once while a fresh copy loads. */
const detailCache = new Map<string, RepoDetailData>();
const detailCacheKey = (repo: string, worktree: string): string => `${repo}\n${worktree}`;
let pendingScrollToHash: string | undefined;
let refreshingDetail = false;
let refreshAgain = false; // a forced refresh (Refresh button, new trunk) asked while one was running

/** What comes from GitHub, GitLab, Apps Script and `git fetch`, filled in behind the local graph so a slow lookup never delays it. */
interface Extras {
  githubStatus?: GithubStatusMap;
  githubSyncStatus?: GithubSyncStatus;
  githubPrs: OpenPr[];
  gitlabPrs: OpenPr[];
  gas?: GasView;
  signInFailed: boolean;
}
const EXTRAS_GAP_MS = 30_000; // the server caches too; this only avoids asking on every poll
const ORIGIN_GAP_MS = 5 * 60_000; // a network round trip per repo
let extras: Extras = { githubPrs: [], gitlabPrs: [], signInFailed: false };
let extrasAt = { github: 0, gitlab: 0, gas: 0, origin: 0 };
let extrasBusy = { github: false, gitlab: false, gas: false, origin: false };

// When each repo was last fetched, kept across page changes so flipping between repos doesn't fetch every time.
const originStamp = new Map<string, number>();
function stampOrigin(): void {
  extrasAt.origin = Date.now();
  originStamp.set(detailRepo, extrasAt.origin);
}

function resetExtras(): void {
  extras = { githubPrs: [], gitlabPrs: [], signInFailed: false };
  extrasAt = { github: 0, gitlab: 0, gas: 0, origin: originStamp.get(detailRepo) ?? 0 };
  extrasBusy = { github: false, gitlab: false, gas: false, origin: false };
}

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
  onHideRepo: (path: string) => void hideRepo(path.split("/").pop() ?? path, path),
  onDeleteRepo: (path: string) => void deleteRepo(path.split("/").pop() ?? path, path),
  onRefresh: createManualRefresh({
    fetchOrigin: () => {
      stampOrigin(); // the timer should not fetch again right behind it
      return fetchOriginTracked();
    },
    refresh: async () => {
      await refreshDetail(true);
    },
  }),
  onChangeTrunk: (branch: string | null) => {
    const repoPath = detailRepo;
    postJson("/api/trunk", { path: repoPath, branch }).then(
      () => void refreshDetail(true),
      (err: Error) => {
        showNotice(`Couldn't save the trunk: ${err.message}`);
        detailKey = null; // draw again so the picker is usable
        drawDetail();
      }
    );
  },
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
  const views = document.createElement("span");
  views.className = "cd-web-views";
  views.setAttribute("role", "group");
  views.setAttribute("aria-label", "View");
  const mkView = (view: DetailView, label: string): HTMLButtonElement => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => setView(view));
    return button;
  };
  viewButtons = { timeline: mkView("timeline", "Timeline"), tree: mkView("tree", "Branch tree") };
  views.append(viewButtons.timeline, viewButtons.tree);
  nav.append(back, title, views);
  detailEl = document.createElement("div");
  detailEl.className = "cd-web-detail";
  treeEl = document.createElement("div");
  treeEl.className = "cd-web-tree";
  unmountTree?.();
  unmountTree = null;
  treeState = createBranchTreeState();
  treeKey = null;
  root.append(nav, detailEl, treeEl);
  detailRepo = repoPath;
  detailWorktree = worktree ?? repoPath;
  detailKey = null;
  lastDetail = detailCache.get(detailCacheKey(detailRepo, detailWorktree)) ?? null;
  pendingScrollToHash = undefined;
  resetExtras();
  if (lastDetail) drawDetail(); // stale-while-revalidate: show what we had, then refresh behind it
  void refreshDetail();
}

/** Draws the page from the last local data plus whatever extras have arrived. Resolves true when it drew something new. */
function drawDetail(): boolean {
  if (!detailEl || !lastDetail) return false;
  const payload: RepoDetailData = {
    ...lastDetail,
    githubStatus: extras.githubStatus,
    githubSyncStatus: extras.githubSyncStatus,
    openPrs: [...extras.githubPrs, ...extras.gitlabPrs],
    gas: extras.gas,
    signInFailed: extras.signInFailed,
    now: Date.now(),
    scrollToHash: pendingScrollToHash,
    glance: true,
  };
  pendingScrollToHash = undefined;
  if (viewButtons) {
    for (const view of ["timeline", "tree"] as const) viewButtons[view].setAttribute("aria-pressed", String(detailView === view));
  }
  const showTree = detailView === "tree" && !!payload.branchTree && !!treeEl;
  detailEl.hidden = showTree;
  if (treeEl) treeEl.hidden = !showTree;
  if (showTree) return drawTree(payload);
  const key = repoDetailRenderKey(payload);
  if (key === detailKey) return false; // nothing changed: keep the open file, zoom and scroll
  detailKey = key;
  renderRepoDetail(detailEl, payload, detailCallbacks);
  return true;
}

/** Draws the branch tree, unless it is already showing this data. Resolves true when it drew. */
function drawTree(payload: RepoDetailData): boolean {
  if (!treeEl || !payload.branchTree) return false;
  const key = JSON.stringify([payload.branchTree, payload.remoteName]);
  if (key === treeKey) return false;
  treeKey = key;
  unmountTree?.();
  const repoPath = detailRepo;
  const loadFiles = async (hash: string): Promise<CommitFileLine[]> => (await getJson<{ files: CommitFileLine[] }>(`/api/commit-files?path=${encodeURIComponent(repoPath)}&hash=${encodeURIComponent(hash)}`)).files;
  unmountTree = mountBranchTree(treeEl, payload.branchTree, treeState, { remoteName: payload.remoteName, loadFiles });
  return true;
}

/** Refreshes a repo's page. Resolves true when something new was drawn, false when nothing changed or it failed. */
async function refreshDetail(force = false): Promise<boolean> {
  if (refreshingDetail || !detailEl) {
    if (force) refreshAgain = true;
    return false;
  }
  const target = detailEl;
  const repoPath = detailRepo;
  refreshingDetail = true;
  busy(1);
  try {
    const query = `path=${encodeURIComponent(repoPath)}&worktree=${encodeURIComponent(detailWorktree)}`;
    const res = await fetch(`/api/repo?${query}${force ? "&fresh=1" : ""}`);
    if (!res.ok) {
      const message = `Couldn't load ${repoPath}: ${await errorOf(res)}`;
      showNotice(message);
      if (!lastDetail) target.textContent = message;
      return false;
    }
    const { detail } = (await res.json()) as { detail: RepoDetailData };
    if (target !== detailEl) return false; // the page changed while it loaded
    lastDetail = detail;
    detailCache.set(detailCacheKey(repoPath, detailWorktree), detail);
    const drew = drawDetail();
    if (detail.graph.commits.length > 0) refreshExtras(repoPath);
    return drew;
  } catch (err) {
    showNotice(`Couldn't reach the dashboard server: ${(err as Error).message}`);
    return false;
  } finally {
    refreshingDetail = false;
    busy(-1);
    if (refreshAgain) {
      refreshAgain = false;
      void refreshDetail();
    }
  }
}

/** `git fetch origin`, remembering whether the sign-in was refused. Offline is normal on a laptop, so only a refused sign-in raises the chip. */
async function fetchOriginTracked(): Promise<boolean> {
  const repoPath = detailRepo;
  try {
    const result = await postJson<{ ok: boolean; reason?: string }>("/api/fetch-origin", { path: repoPath });
    if (repoPath !== detailRepo) return false;
    const failed = !result.ok && result.reason === "auth";
    if (failed !== extras.signInFailed) {
      extras.signInFailed = failed;
      drawDetail();
    }
    return result.ok;
  } catch {
    return false;
  }
}

/** Starts the lookups that are due. None of them is waited for: each redraws when it lands, and a failure keeps what was shown. */
function refreshExtras(repoPath: string): void {
  const due = (name: keyof typeof extrasAt, gap: number): boolean => !extrasBusy[name] && Date.now() - extrasAt[name] >= gap;
  const guard = <T,>(name: keyof typeof extrasAt, work: () => Promise<T>, apply: (value: T) => void): void => {
    extrasBusy[name] = true;
    extrasAt[name] = Date.now(); // stamped first, so a failing lookup is retried on the gap, not every poll
    work().then(
      (value) => {
        extrasBusy[name] = false;
        if (repoPath !== detailRepo) return;
        apply(value);
        drawDetail();
      },
      () => {
        extrasBusy[name] = false;
      }
    );
  };
  const q = `?path=${encodeURIComponent(repoPath)}`;
  if (due("github", EXTRAS_GAP_MS)) {
    guard("github", () => getJson<GithubReply>(`/api/github${q}`), (r) => {
      if (r.state === "synced") {
        extras.githubStatus = r.status;
        extras.githubPrs = r.prs;
        extras.githubSyncStatus = { state: "synced", lastSyncedAt: r.at };
      } else if (r.state === "error") {
        extras.githubSyncStatus = { state: "error", lastAttemptAt: r.at };
      } else {
        extras.githubSyncStatus = { state: "disabled" };
      }
    });
  }
  if (due("gitlab", EXTRAS_GAP_MS)) {
    guard("gitlab", () => getJson<{ prs: OpenPr[] }>(`/api/gitlab${q}`), (r) => {
      extras.gitlabPrs = r.prs;
    });
  }
  if (due("gas", EXTRAS_GAP_MS)) {
    guard("gas", () => getJson<{ gas: GasView | null }>(`/api/gas${q}`), (r) => {
      if (r.gas) extras.gas = r.gas;
    });
  }
  if (due("origin", ORIGIN_GAP_MS)) {
    extrasBusy.origin = true;
    stampOrigin();
    void fetchOriginTracked().then((fetched) => {
      extrasBusy.origin = false;
      if (fetched && repoPath === detailRepo) void refreshDetail(true);
    });
  }
}

type GithubReply =
  | { state: "disabled" }
  | { state: "synced"; at: number; status: GithubStatusMap; prs: OpenPr[] }
  | { state: "error"; at: number };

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

const FOLLOW_MS = 750; // /api/focused is a 1ms in-memory read when cmux pushes the folder, so this is cheap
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
  leaveTree();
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
