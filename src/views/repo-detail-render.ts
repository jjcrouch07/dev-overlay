import { layoutTimeline, type LaidOutCommit } from "../graph/layout-graph";
import { computeTimelineTicks } from "../graph/timeline-ticks";
import { dayRangeFor, defaultWeek, lastCommitWeek, type WeekWindow } from "../graph/week-window";
import { computeBranchAttention } from "../graph/branch-attention";
import { remoteWords } from "../remote-label";
import { tracksFromGraph } from "../graph/build-tracks";
import type { BranchTreeModel } from "../graph/branch-tree-model";
import { buildLedger } from "../graph/ledger-model";
import { highlightFor } from "../graph/ledger-highlight";
import { buildLedgerScene } from "../graph/ledger-scene";
import { makeReach } from "../graph/reach";
import { TICK_FADE_FULL_PX_PER_DAY, TICK_FADE_START_PX_PER_DAY } from "../graph/track-geometry";
import type { BranchSync } from "../scanner/git-log";
import { renderGraphFilter } from "./graph-filter";
import { drawTrackScene, wireHairline, type TrackDrawEnv } from "./track-graph-draw";
import { columnLayout, drawLedger } from "./ledger-draw";
import { nextMagnify, railTransform, scrollForAnchor, svgUserScale } from "./magnify";
import { wheelAction } from "./wheel";
import { renderSummaryBoxes } from "./glance-boxes";
import { summarize } from "../graph/glance-summary";
import { describeMergeRoute, laneMergeSentence } from "./merge-route-text";
import { formatCommitDate, formatRelativeTime, formatShortDate, shortHash } from "../format";
import type { CommitGraph, FileTreeNode, WorktreeInfo } from "../types";
import type { GithubStatusMap, OpenPr } from "../github/github-status";
import type { GasView } from "../gas/types";
import { buildGasMarkers } from "../graph/gas-markers";
import { drawGasMarks, type GasBounds } from "./gas-draw";
import { drawGhosts, type GhostUi } from "./ghost-draw";
import { buildGhostMarkers } from "../graph/ghost-scene";
import { drawPrMarks, type PrUi } from "./pr-draw";
import { buildPrMarkers, prReservePx } from "../graph/pr-markers";
import type { GhostBranch } from "../graph/ghost-branches";
import { gasBarContent, renderGasBar } from "./gas-bar";

export type { CommitGraph, FileTreeNode };

export type GithubSyncStatus =
  | { state: "disabled" }
  | { state: "synced"; lastSyncedAt: number }
  | { state: "error"; lastAttemptAt: number };

export interface RepoDetailData {
  repoName: string;
  repoPath: string;
  graph: CommitGraph;
  originHash: string | null;
  ahead: number;
  fileTree: FileTreeNode[];
  /** Injectable for deterministic tests; defaults to Date.now(). */
  now?: number;
  /** Omit to hide the worktree panel entirely (e.g. a repo with just one worktree). */
  worktrees?: WorktreeInfo[];
  selectedWorktreePath?: string;
  githubStatus?: GithubStatusMap;
  githubSyncStatus?: GithubSyncStatus;
  /** What origin is called in the text: "GitHub" (the default) or "origin" for any other host. */
  remoteName?: string;
  /** The branch work is merged into when it isn't the trunk (e.g. Development); drives "not merged" and its wording. */
  mergeTarget?: string;
  /** The picker: the branch merging is measured against, the branches to choose from, and what Automatic would pick. `chosen` is false when it was picked automatically (absent counts as chosen). */
  trunk?: { current: string; options: string[]; chosen?: boolean; auto?: string };
  /** Per-branch comparison with origin; feeds the attention banner above the graph. */
  branchSync?: BranchSync[];
  /** Apps Script live-version check. Absent when the repo has no .clasp.json. */
  gas?: GasView;
  /** Merged branches whose name is gone, rebuilt from their merge commits. */
  ghosts?: GhostBranch[];
  /** Local branches that are not reachable from the merge target but whose whole change landed on it as one new commit (squash merge). */
  squashMerged?: string[];
  /** What the Branch tree view draws: every branch, who it forked from, where it merged. */
  branchTree?: BranchTreeModel;
  /** Open GitHub pull requests, drawn as badges on their branches' tips. */
  openPrs?: OpenPr[];
  /** The last fetch of the remote failed because it would not accept the saved sign-in (or had none). */
  signInFailed?: boolean;
  /**
   * One-shot instruction: scroll to and flash this commit hash on this
   * render. Set by the caller right after a worktree-switch click, which
   * causes a full re-render (selectedWorktreePath changed) that would
   * otherwise wipe out any scroll position a click handler set on the
   * previous render's now-destroyed DOM. Deliberately excluded from
   * repoDetailRenderKey — it's an action for this render, not state to
   * diff on.
   */
  scrollToHash?: string;
  /**
   * The compact web layout: the worktree list under the timeline, and no file tree or viewer. Off (the
   * Obsidian view) shows the file tree and viewer as before.
   */
  glance?: boolean;
}

/**
 * Identity of the data that actually affects the rendered DOM — excludes
 * `now`, which changes on every poll tick regardless of real state change.
 * Callers use this to skip a re-render (and the state loss a full DOM
 * rebuild causes: open file, zoom, scroll, collapsed folders) when nothing
 * meaningful changed since the last render.
 */
export function repoDetailRenderKey(data: RepoDetailData): string {
  return JSON.stringify({
    repoName: data.repoName,
    repoPath: data.repoPath,
    graph: data.graph,
    originHash: data.originHash,
    ahead: data.ahead,
    // The glance layout does not show the file tree, so a file appearing must not redraw it (that would reset zoom and scroll).
    fileTree: data.glance ? undefined : data.fileTree,
    worktrees: data.worktrees,
    selectedWorktreePath: data.selectedWorktreePath,
    githubStatus: data.githubStatus,
    branchSync: data.branchSync,
    remoteName: data.remoteName,
    trunk: data.trunk,
    mergeTarget: data.mergeTarget,
    gas: data.gas,
    ghosts: data.ghosts,
    squashMerged: data.squashMerged,
    branchTree: data.branchTree,
    openPrs: data.openPrs,
    signInFailed: data.signInFailed,
    glance: data.glance,
    // Only the state, not the timestamp — a sync attempt that lands on the
    // same state (e.g. still "synced") must not force a re-render just
    // because time passed, or the diff guard above stops protecting
    // viewer/zoom/scroll state on every poll tick.
    githubSyncStatusState: data.githubSyncStatus?.state,
    // The timeline ends today, so a new day needs a redraw; time within a day must not (the
    // 15s poll would otherwise rebuild the view every tick).
    day: data.now === undefined ? undefined : new Date(data.now).toDateString(),
  });
}

export interface RepoDetailCallbacks {
  onStartClaudeCode: (repoPath: string) => void;
  loadFileContent: (node: FileTreeNode) => Promise<{ isBinary: boolean; content: string; truncated?: boolean }>;
  /** The whole file, for Copy all when the preview was cut off. Without it a truncated file copies its preview. */
  loadFullText?: (node: FileTreeNode) => Promise<string>;
  highlight: (code: string, fileName: string) => string;
  onSelectWorktree?: (path: string) => void;
  onHideRepo?: (repoPath: string) => void;
  /** Delete repo button (moves the folder to the Trash after a confirm). Hidden when this is missing. */
  onDeleteRepo?: (repoPath: string) => void;
  /** Refresh button: fetch origin and re-read the repo. The button is hidden when this is missing. */
  onRefresh?: () => Promise<void>;
  /** Trunk picker: a branch name, or null to go back to picking automatically. The picker is hidden when this is missing. */
  onChangeTrunk?: (branch: string | null) => void;
}

const SVG_NS = "http://www.w3.org/2000/svg";

/** Repos whose old root-level Apps Script is shown right now. Kept here so a re-render does not hide it again. */
const legacyShown = new Set<string>();
// Ghost branches pinned open per repo, kept here because every redraw rebuilds the svg.
const ghostPins = new Map<string, GhostUi>();
function ghostUiFor(repoPath: string): GhostUi {
  let ui = ghostPins.get(repoPath);
  if (!ui) {
    ui = { pinned: [] };
    ghostPins.set(repoPath, ui);
  }
  return ui;
}
// The PR pinned open per repo, kept here because every redraw rebuilds the svg.
const prPins = new Map<string, PrUi>();
function prUiFor(repoPath: string): PrUi {
  let ui = prPins.get(repoPath);
  if (!ui) {
    ui = { pinned: null };
    prPins.set(repoPath, ui);
  }
  return ui;
}

// Sets the `hidden` attribute AND forces `display` inline. Obsidian's own theme CSS resets
// `display` on <button> elements (for consistent icon-button layout) — ANY author rule for
// `display`, at any specificity, beats the UA default `[hidden] { display: none }` in the
// cascade, so toggling just the attribute silently fails to hide a <button> inside Obsidian even
// though it works fine in a plain DOM/test environment with no such rule loaded. An inline
// `!important` style can't be beaten by an external stylesheet rule.
function setHidden(el: HTMLElement, hidden: boolean): void {
  el.hidden = hidden;
  if (hidden) el.style.setProperty("display", "none", "important");
  else el.style.removeProperty("display");
}

export function renderRepoDetail(
  container: HTMLElement,
  data: RepoDetailData,
  callbacks: RepoDetailCallbacks
): void {
  container.innerHTML = "";
  // The tooltip below is positioned absolutely against this element, which
  // needs a positioned ancestor to anchor to. Set directly rather than via
  // CSS since `container` is Obsidian's raw contentEl — no selector in this
  // plugin's stylesheet targets it.
  container.style.position = "relative";
  const now = data.now ?? Date.now();

  const mainLabel = data.graph.lanes[0]?.branchName ?? "main";
  const targetLabel = data.mergeTarget ?? mainLabel;
  const model = data.graph.tracks ?? tracksFromGraph(data.graph);
  const graphCommitsByHash = new Map(data.graph.commits.map((c) => [c.hash, c]));
  const laneByIndex = new Map(data.graph.lanes.map((l) => [l.index, l]));
  const trackByLane = new Map(model.tracks.map((t) => [t.laneIndex, t]));
  const reducedMotion = (): boolean =>
    typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ledger = buildLedger(data.graph, model);
  const reach = makeReach(data.graph);
  const highlightOf = (rowId: string) => highlightFor(data.graph, model, ledger, rowId, reach);

  // Groups the header + graph as their own flex column, exactly as tall as the view itself
  // (height: 100% of `container`, which Obsidian already gives a real, non-auto height) — the
  // header takes its natural size and the graph (flex: 1, min-height: 0) gets exactly whatever's
  // left, computed natively by the browser's own flex layout. This replaces an earlier approach
  // that tried to reproduce the same number by hand in JS (container.clientHeight minus a
  // measured header height): that calculation didn't account for `container`'s own padding, which
  // clientHeight includes but which children can't actually render into, leaving a small residual
  // gap below the graph even after the worse bugs (dead space, then a runaway feedback loop) were
  // fixed. Flexbox's free-space distribution accounts for all of that correctly by construction.
  // pageLayout (the file tree / worktree panel) deliberately stays OUTSIDE this wrapper, as a
  // plain sibling below it — it's reached by scrolling past the graph, not squeezed to share
  // space with it.
  const pageWrapper = document.createElement("div");
  pageWrapper.className = "cd-page-wrapper";
  container.appendChild(pageWrapper);

  const header = document.createElement("div");
  header.className = "cd-detail-header";
  const title = document.createElement("h1");
  title.textContent = data.repoName;
  header.appendChild(title);
  const path = document.createElement("div");
  path.className = "cd-detail-path";
  path.textContent = data.repoPath;
  header.appendChild(path);

  if (data.githubSyncStatus && data.githubSyncStatus.state !== "disabled") {
    const syncEl = document.createElement("div");
    syncEl.className = "cd-github-sync";
    if (data.githubSyncStatus.state === "synced") {
      syncEl.classList.add("cd-github-sync-ok");
      syncEl.textContent = `GitHub: synced ${formatRelativeTime(new Date(data.githubSyncStatus.lastSyncedAt).toISOString(), now)}`;
    } else {
      syncEl.classList.add("cd-github-sync-error");
      syncEl.textContent = `GitHub: sync failed ${formatRelativeTime(new Date(data.githubSyncStatus.lastAttemptAt).toISOString(), now)} — showing last known status`;
    }
    header.appendChild(syncEl);
  }

  const startButton = document.createElement("button");
  startButton.className = "cd-start-claude";
  startButton.textContent = "Start Claude Code";
  startButton.addEventListener("click", () => {
    if (startButton.disabled) return;
    startButton.disabled = true;
    callbacks.onStartClaudeCode(data.repoPath);
    setTimeout(() => {
      startButton.disabled = false;
    }, 3000);
  });
  header.appendChild(startButton);
  if (callbacks.onHideRepo) {
    const hideButton = document.createElement("button");
    hideButton.className = "cd-hide-repo-detail";
    hideButton.textContent = "Hide repo";
    hideButton.addEventListener("click", () => {
      if (hideButton.disabled) return;
      hideButton.disabled = true; // the modal is async; one click opens one modal
      callbacks.onHideRepo?.(data.repoPath);
      setTimeout(() => {
        hideButton.disabled = false;
      }, 1000);
    });
    header.appendChild(hideButton);
  }
  if (callbacks.onDeleteRepo) {
    const deleteButton = document.createElement("button");
    deleteButton.className = "cd-delete-repo-detail";
    deleteButton.textContent = "Delete repo";
    deleteButton.title = "Move this repo's folder to the Trash";
    deleteButton.addEventListener("click", () => {
      if (deleteButton.disabled) return;
      deleteButton.disabled = true; // the modal is async; one click opens one modal
      callbacks.onDeleteRepo?.(data.repoPath);
      setTimeout(() => {
        deleteButton.disabled = false;
      }, 1000);
    });
    header.appendChild(deleteButton);
  }
  if (data.trunk && callbacks.onChangeTrunk) {
    const { current, options } = data.trunk;
    const onChangeTrunk = callbacks.onChangeTrunk;
    const picker = document.createElement("label");
    picker.className = "cd-trunk-picker";
    picker.title = "The branch work is merged into: \"not merged\" is measured against it";
    const pickerLabel = document.createElement("span");
    pickerLabel.textContent = "Trunk";
    const pickerSelect = document.createElement("select");
    pickerSelect.className = "cd-trunk-select";
    const auto = document.createElement("option");
    auto.value = "";
    auto.textContent = `Automatic (${data.trunk.auto ?? current})`;
    pickerSelect.appendChild(auto);
    for (const name of options) {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = name;
      pickerSelect.appendChild(option);
    }
    pickerSelect.value = data.trunk.chosen === false ? "" : current;
    pickerSelect.addEventListener("change", () => {
      if (pickerSelect.disabled) return;
      pickerSelect.disabled = true; // the graph is redrawn from scratch once the choice lands
      onChangeTrunk(pickerSelect.value === "" ? null : pickerSelect.value);
    });
    picker.append(pickerLabel, pickerSelect);
    header.appendChild(picker);
  }
  pageWrapper.appendChild(header);

  // A single shared tooltip, absolutely positioned relative to `container`
  // (which has position: relative in CSS) and computed from the mouse
  // event's viewport coordinates minus the container's own bounding rect.
  // `position: fixed` was tried first but renders offset inside Obsidian's
  // pane wrapper, which applies a CSS transform for tab/resize animations —
  // a transformed ancestor becomes the containing block for fixed-position
  // descendants, so `fixed` coordinates end up relative to that pane's
  // on-screen offset instead of the real viewport. Computing the offset
  // ourselves against `container`'s rect sidesteps that entirely. Replaces
  // native SVG <title> tooltips, which are slow to appear and can't be styled.
  const tooltip = document.createElement("div");
  tooltip.className = "cd-tooltip";
  tooltip.hidden = true;
  container.appendChild(tooltip);
  function showTooltip(event: MouseEvent, text: string): void {
    tooltip.textContent = text;
    tooltip.hidden = false;
    const rect = container.getBoundingClientRect();
    tooltip.style.left = `${event.clientX - rect.left + 14}px`;
    tooltip.style.top = `${event.clientY - rect.top + 14}px`;
  }
  function hideTooltip(): void {
    tooltip.hidden = true;
  }
  const graphContainer = document.createElement("div");
  graphContainer.className = "cd-graph";

  // A worktree points at exactly one commit (its current HEAD) — this maps
  // that commit's hash back to the worktree, and separately tracks which
  // branch names currently have a live worktree, for the legend glyph.
  // Excludes isMain: git's own worktree list always includes the primary
  // checkout as its first entry — that's not an extra worktree someone set
  // up for parallel work, it's just the repo, and it's always "checked
  // out" by definition. Marking it would mark every repo's current branch
  // permanently, which isn't the "multiple worktrees open right now" signal
  // this is meant to give.
  const worktreeTipsByHash = new Map<string, WorktreeInfo>();
  const worktreeBranches = new Set<string>();
  for (const wt of data.worktrees ?? []) {
    if (wt.isMain) continue;
    if (wt.lastCommitHash) worktreeTipsByHash.set(wt.lastCommitHash, wt);
    if (wt.branch) worktreeBranches.add(wt.branch);
  }

  // Which branches are waiting to be merged into the trunk, and which have work that isn't on
  // GitHub: a banner above the graph names them (the graph shows them only when zoomed in).
  const remote = data.remoteName ?? "GitHub";
  const attention = computeBranchAttention(data.graph, data.branchSync ?? [], remote);
  const unmergedLanes = data.graph.lanes.filter((l) => attention.get(l.index)?.unmerged);
  const unpublishedLanes = data.graph.lanes.filter((l) => attention.get(l.index)?.unpublished);
  if (data.glance) {
    graphContainer.appendChild(renderSummaryBoxes(summarize(data.graph, data.branchSync ?? [], remote), remote, data.now ?? Date.now()));
  } else if (unmergedLanes.length > 0 || unpublishedLanes.length > 0) {
    const bar = document.createElement("div");
    bar.className = "cd-attention-bar";
    bar.setAttribute("role", "status");
    const addLine = (cls: string, label: string, items: string[]): void => {
      const line = document.createElement("div");
      line.className = `cd-attention-line ${cls}`;
      const strong = document.createElement("strong");
      strong.textContent = label;
      const names = document.createElement("span");
      names.textContent = items.join(" · ");
      line.append(strong, names);
      bar.appendChild(line);
    };
    if (unpublishedLanes.length > 0) {
      addLine(
        "cd-attention-unpublished",
        `Not on ${remote}`,
        unpublishedLanes.map((l) => {
          const n = attention.get(l.index)!.unpublished!.count;
          return n === null ? l.branchName : `${l.branchName} (${n})`;
        })
      );
    }
    if (unmergedLanes.length > 0) {
      addLine("cd-attention-unmerged", `Not merged into ${targetLabel}`, unmergedLanes.map((l) => (l.partialMerge ? `${l.branchName} (${l.partialMerge.aheadHashes.length} commit${l.partialMerge.aheadHashes.length === 1 ? "" : "s"})` : l.branchName)));
    }
    graphContainer.appendChild(bar);
  }

  // Author filter: one chip per person, busiest first. Picking one fades everyone else's commits.
  // Only worth showing when there is more than one author to choose between.
  let selectedAuthor: string | null = null;
  const authorCounts = new Map<string, number>();
  for (const c of data.graph.commits) {
    if (c.authorName) authorCounts.set(c.authorName, (authorCounts.get(c.authorName) ?? 0) + 1);
  }
  if (authorCounts.size > 1) {
    const authorRow = document.createElement("div");
    authorRow.className = "cd-author-row";
    for (const [name, count] of [...authorCounts].sort((a, b) => b[1] - a[1])) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "cd-author-chip";
      chip.textContent = `${name} · ${count}`;
      chip.setAttribute("aria-pressed", "false");
      chip.title = `Show only ${name}'s commits`;
      chip.addEventListener("click", () => {
        selectedAuthor = selectedAuthor === name ? null : name;
        authorRow.querySelectorAll<HTMLElement>(".cd-author-chip").forEach((other) => {
          other.setAttribute("aria-pressed", String(other === chip && selectedAuthor === name));
        });
        renderGraphContent();
      });
      authorRow.appendChild(chip);
    }
    graphContainer.appendChild(authorRow);
  }

  const zoomBar = document.createElement("div");
  zoomBar.className = "cd-zoom-bar";
  const zoomOutButton = document.createElement("button");
  zoomOutButton.className = "cd-zoom-out";
  zoomOutButton.textContent = "−";
  zoomOutButton.type = "button";
  const zoomResetButton = document.createElement("button");
  zoomResetButton.className = "cd-zoom-reset";
  zoomResetButton.textContent = "Full";
  zoomResetButton.title = "Show the whole history";
  zoomResetButton.type = "button";
  const lastCommitButton = document.createElement("button");
  lastCommitButton.className = "cd-zoom-last-commit";
  lastCommitButton.textContent = "Last commit";
  lastCommitButton.title = "Jump to the week of the newest commit";
  lastCommitButton.type = "button";
  const todayButton = document.createElement("button");
  todayButton.className = "cd-zoom-today";
  todayButton.textContent = "Today";
  todayButton.title = "Zoom to today";
  todayButton.type = "button";
  const zoomInButton = document.createElement("button");
  zoomInButton.className = "cd-zoom-in";
  zoomInButton.textContent = "+";
  zoomInButton.type = "button";
  zoomBar.append(zoomOutButton, zoomResetButton, lastCommitButton, todayButton, zoomInButton);

  if (data.signInFailed) {
    const remoteWord = data.remoteName ?? "GitHub";
    const warning = document.createElement("span");
    warning.className = "cd-signin-warning";
    warning.setAttribute("role", "status");
    warning.title = `Couldn't sign in to ${remoteWord}, so remote branches may be out of date. Run git fetch once in a terminal for this repo to sign in again.`;
    warning.textContent = `⚠ ${remoteWord} sign-in failed`;
    zoomBar.appendChild(warning);
  }

  const onRefresh = callbacks.onRefresh;
  if (onRefresh) {
    const refreshButton = document.createElement("button");
    refreshButton.className = "cd-refresh";
    refreshButton.type = "button";
    refreshButton.title = "Fetch origin and re-read this repo now";
    const refreshIcon = document.createElement("span");
    refreshIcon.className = "cd-refresh-icon";
    refreshIcon.setAttribute("aria-hidden", "true");
    refreshIcon.textContent = "↻";
    const refreshLabel = document.createElement("span");
    refreshLabel.textContent = "Refresh";
    refreshButton.append(refreshIcon, refreshLabel);
    refreshButton.addEventListener("click", () => {
      if (refreshButton.disabled) return;
      refreshButton.disabled = true;
      refreshButton.classList.add("cd-refreshing");
      refreshButton.setAttribute("aria-busy", "true");
      const done = () => {
        refreshButton.disabled = false;
        refreshButton.classList.remove("cd-refreshing");
        refreshButton.removeAttribute("aria-busy");
      };
      onRefresh().then(done, done);
    });
    zoomBar.appendChild(refreshButton);
  }

  graphContainer.appendChild(zoomBar);

  // Shown only when the current visible window holds zero commits/capsules but the active
  // filter still has commits elsewhere — lets the user jump straight to the nearest one instead
  // of hunting for it by hand via zoom/drag.
  const navArrowLeft = document.createElement("button");
  navArrowLeft.className = "cd-nav-arrow cd-nav-arrow-left";
  navArrowLeft.type = "button";
  navArrowLeft.textContent = "←";
  setHidden(navArrowLeft, true);
  const navArrowRight = document.createElement("button");
  navArrowRight.className = "cd-nav-arrow cd-nav-arrow-right";
  navArrowRight.type = "button";
  navArrowRight.textContent = "→";
  setHidden(navArrowRight, true);
  graphContainer.append(navArrowLeft, navArrowRight);

  const filterContainer = document.createElement("div");
  graphContainer.appendChild(filterContainer);

  // The legend/zoom-bar/filter rows above are fixed-size (flex-shrink: 0) and always stay
  // visible — only this canvas scrolls internally when a tall multi-lane graph needs more room
  // than it has. It's a dedicated flex: 1 child of `graphContainer` (itself flex-column) rather
  // than those rows and the svg all sharing one scrolling box: stretching the svg to fill
  // graphContainer's FULL height (ignoring that the legend/zoom-bar/filter rows already take up
  // part of it) made the combined content taller than the box by exactly their height, forcing a
  // scroll past the bottom of the graph just to reach content that should've been visible
  // immediately — and losing the legend/zoom-bar off the top in the process.
  const graphCanvas = document.createElement("div");
  graphCanvas.className = "cd-graph-canvas";
  // The graph is operable from the keyboard: arrows step between commits and tracks, +/- zoom.
  graphCanvas.tabIndex = 0;
  graphCanvas.setAttribute("role", "application");
  graphCanvas.setAttribute("aria-label", "Branch ledger. Arrow up and down move between branches, arrow left and right move through time, plus and minus zoom.");
  // The branch row the keyboard is on. Every redraw rebuilds the svg and drops browser focus, so it is put back after drawing.
  let focusedRowId: string | null = null;
  // Cmd + scroll magnifies the drawing like an image (the time range is untouched). View state only.
  let magnify = 1;
  const magnifyBar = document.createElement("div");
  magnifyBar.className = "cd-magnify-bar";
  magnifyBar.hidden = true;
  graphCanvas.addEventListener("keydown", (event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "0") {
      event.preventDefault();
      setMagnify(1);
      return;
    }
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoomByFactor(1 - ZOOM_STEP_FACTOR);
      return;
    }
    if (event.key === "-") {
      event.preventDefault();
      zoomByFactor(1 + ZOOM_STEP_FACTOR);
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const step = (visibleEndMs - visibleStartMs) * 0.1 * (event.key === "ArrowRight" ? 1 : -1);
      setVisibleRange(visibleStartMs + step, visibleEndMs + step);
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const cells = Array.from(svg.querySelectorAll<SVGGElement>("g.cd-ledger-name"));
      if (cells.length === 0) return;
      event.preventDefault();
      const at = cells.findIndex((c) => c === document.activeElement);
      const next = event.key === "ArrowDown" ? Math.min(at + 1, cells.length - 1) : Math.max(at < 0 ? 0 : at - 1, 0);
      focusedRowId = cells[next].getAttribute("data-row-id");
      (cells[next] as unknown as HTMLElement).focus();
    }
  });
  graphContainer.appendChild(magnifyBar);
  graphContainer.appendChild(graphCanvas);

  // The route to the branch pointed at, in words. Always present (idle text when nothing is pointed at) so the graph's
  // height never changes on hover, which would redraw it and lose the hover.
  const routeBar = document.createElement("div");
  routeBar.className = "cd-route-bar";
  graphContainer.appendChild(routeBar);
  function showRoute(rowId: string | null): void {
    routeBar.replaceChildren();
    const row = rowId === null ? undefined : ledger.branches.find((r) => r.id === rowId);
    routeBar.classList.toggle("cd-route-idle", !row);
    if (!row) {
      routeBar.textContent = rowId === null ? "Point at a branch to see how its commits got there and where it went next." : "A name with no commits of its own has no route.";
      return;
    }
    const h = highlightOf(row.id);
    const nameOf = (id: string): string => (id === "main" ? mainLabel : (ledger.branches.find((r) => r.id === id)?.names[0]?.name ?? id));
    const slotOf = (id: string): number => ledger.branches.find((r) => r.id === id)?.colorSlot ?? 0;
    const add = (cls: string, text: string): void => {
      const e = document.createElement("span");
      e.className = cls;
      e.textContent = text;
      routeBar.appendChild(e);
    };
    const chip = (id: string): void => {
      const c = document.createElement("span");
      c.className = "cd-route-chip";
      const dot = document.createElement("i");
      dot.className = `cd-route-dot cd-lane-${slotOf(id)}`;
      c.append(dot, nameOf(id));
      routeBar.appendChild(c);
    };
    const when = (hash: string): string => formatShortDate(graphCommitsByHash.get(hash)?.authorDate ?? "");
    add("cd-route-label", "Came in");
    if (h.route.feeders.length === 0) add("cd-route-text", "only its own commits");
    h.route.feeders.forEach((f, i) => {
      if (i > 0) add("cd-route-text", "·");
      chip(f.rowId);
      add("cd-route-text", "→");
      chip(f.intoRowId);
      add("cd-route-when", when(f.hash));
    });
    add("cd-route-label cd-route-gap", "Went on");
    if (h.route.exit.length === 0) add("cd-route-text", "nowhere yet: not merged");
    else {
      chip(row.id);
      for (const step of h.route.exit) {
        add("cd-route-text", "→");
        chip(step.intoRowId);
        add("cd-route-when", when(step.hash));
      }
    }
  }
  showRoute(null);

  // Apps Script: only for repos that deploy there. Always present for them, so the height never changes.
  const gasBar = data.gas ? document.createElement("div") : null;
  if (gasBar) graphContainer.appendChild(gasBar);

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "cd-graph-svg");
  const layout = layoutTimeline(data.graph, data.now);

  const ONE_DAY_MS = 24 * 60 * 60 * 1000;
  // Practical zoom-in floor (spec: Scope decisions). The spec assumed commit timestamps have no
  // sub-minute resolution; git-log.ts actually reads %aI (second resolution), and a 60s floor
  // can force a window wider than a tight real burst needs, silently re-merging the very commit
  // jumpToCommitHash is trying to isolate. 2s is comfortably below any real single-second gap.
  const MIN_VISIBLE_RANGE_MS = 2_000;
  const DEFAULT_GRAPH_WIDTH_PX = 800; // fallback when the container has no real layout yet (e.g. tests, first paint)
  const ZOOM_STEP_FACTOR = 0.2; // 20% of current range per +/- button click
  const RULER_HEIGHT = 28; // date ruler band below the graph content

  // Ledger columns: names and start on the left, where it ended and who has it on the right, the time axis between.
  let columns = columnLayout(DEFAULT_GRAPH_WIDTH_PX);
  let graphLeftPx = columns.left + 24;
  // Open PRs hang their badges to the right of the last tip, so the graph leaves room for the widest group.
  const prRoomPx = prReservePx(data.openPrs ?? []);
  let graphRightPx = columns.right + 24 + prRoomPx;

  // Empty repo / single commit: epochEndMs - epochStartMs is 0. Clamp to a ±1 day window around
  // the single timestamp so pxPerMinute never divides by zero.
  const hasZeroSpan = layout.epochEndMs - layout.epochStartMs === 0;
  let filterStartMs = hasZeroSpan ? layout.epochStartMs - ONE_DAY_MS : layout.epochStartMs;
  let filterEndMs = hasZeroSpan ? layout.epochEndMs + ONE_DAY_MS : layout.epochEndMs;
  let visibleStartMs = filterStartMs;
  let visibleEndMs = filterEndMs;

  function currentContainerWidth(): number {
    // The canvas, not the container: the container's padding is not drawable room, and an svg as wide as the
    // container is clipped on the right, which cut off the Ended and Where columns.
    return graphCanvas.clientWidth || graphContainer.clientWidth || DEFAULT_GRAPH_WIDTH_PX;
  }

  // Reads graphCanvas (the dedicated scrollable area below the legend/zoom-bar/filter rows), not
  // graphContainer (.cd-graph) itself — graphContainer's clientHeight includes those rows, which
  // would make the svg stretch to fill space they're already occupying. Safe to read without
  // reintroducing the old feedback loop: graphCanvas's own size comes from `flex: 1; min-height: 0`
  // in graphContainer's flex column, purely a function of graphContainer's fixed height and its
  // other rows' natural sizes — never of graphCanvas's own content — so there's no self-reference
  // for the svg's height (set right below, from this same value) to feed back into on the next
  // render. No fallback constant here (unlike width) — 0 (its default outside a real layout, e.g.
  // tests) is already the correct "no extra room to stretch into" value via the Math.max() below.
  function currentContainerHeight(): number {
    return graphCanvas.clientHeight;
  }

  // The actual pixel span the visible time range maps onto — the full container width minus the
  // blank margin reserved on each side (see GRAPH_EDGE_PADDING_PX). Every px-per-minute
  // computation and every time-to-screen-x formula in this file must use this, not the raw
  // container width, and must add GRAPH_EDGE_PADDING_PX back as a constant offset when producing
  // a final screen x — otherwise the padding would just shrink the drawing without actually
  // moving it off the edges.
  function currentEffectiveWidth(): number {
    return Math.max(currentContainerWidth() - graphLeftPx - graphRightPx, 1);
  }

  function setVisibleRange(startMs: number, endMs: number): void {
    let s = Math.min(startMs, endMs);
    let e = Math.max(startMs, endMs);
    if (e - s < MIN_VISIBLE_RANGE_MS) {
      const mid = (s + e) / 2;
      s = mid - MIN_VISIBLE_RANGE_MS / 2;
      e = mid + MIN_VISIBLE_RANGE_MS / 2;
    }
    const width = e - s;
    const filterWidth = filterEndMs - filterStartMs;
    if (width >= filterWidth) {
      s = filterStartMs;
      e = filterEndMs;
    } else {
      if (s < filterStartMs) {
        s = filterStartMs;
        e = s + width;
      }
      if (e > filterEndMs) {
        e = filterEndMs;
        s = e - width;
      }
    }
    visibleStartMs = s;
    visibleEndMs = e;
    renderGraphContent();
  }

  function updateMagnifyBar(): void {
    magnifyBar.replaceChildren();
    magnifyBar.hidden = magnify <= 1;
    graphCanvas.classList.toggle("cd-magnified", magnify > 1);
    if (magnify <= 1) return;
    const label = document.createElement("span");
    label.className = "cd-magnify-label";
    label.textContent = `Magnified ${Math.round(magnify * 100)}%`;
    const reset = document.createElement("button");
    reset.className = "cd-magnify-reset";
    reset.type = "button";
    reset.textContent = "Reset (⌘0)";
    reset.addEventListener("click", () => setMagnify(1));
    magnifyBar.append(label, reset);
  }

  // Changes the magnification and keeps the point under the pointer (or the middle of the view) where it was.
  function setMagnify(next: number, clientX?: number, clientY?: number): void {
    if (next === magnify) return;
    const old = magnify;
    const rect = graphCanvas.getBoundingClientRect();
    const px = clientX !== undefined ? clientX - rect.left : rect.width / 2;
    const py = clientY !== undefined ? clientY - rect.top : rect.height / 2;
    const left = scrollForAnchor(graphCanvas.scrollLeft, px, old, next);
    const top = scrollForAnchor(graphCanvas.scrollTop, py, old, next);
    magnify = next;
    updateMagnifyBar();
    renderGraphContent();
    graphCanvas.scrollLeft = left;
    graphCanvas.scrollTop = top;
    pinColumns();
  }

  // The ledger's two column groups are drawn inside the magnified svg, so each is shifted by the scroll and shrunk
  // back to 1x to stay on its edge at normal size.
  function pinColumns(): void {
    const left = svg.querySelector("g.cd-ledger-left");
    if (magnify > 1) {
      left?.setAttribute("transform", railTransform(graphCanvas.scrollLeft, magnify));
    } else {
      left?.removeAttribute("transform");
    }
  }
  graphCanvas.addEventListener("scroll", () => {
    if (magnify > 1) pinColumns();
  });

  function zoomByFactor(factor: number): void {
    const mid = (visibleStartMs + visibleEndMs) / 2;
    const halfWidth = ((visibleEndMs - visibleStartMs) * factor) / 2;
    setVisibleRange(mid - halfWidth, mid + halfWidth);
  }

  zoomInButton.addEventListener("click", () => zoomByFactor(1 - ZOOM_STEP_FACTOR));
  zoomOutButton.addEventListener("click", () => zoomByFactor(1 + ZOOM_STEP_FACTOR));
  zoomResetButton.addEventListener("click", () => setVisibleRange(filterStartMs, filterEndMs));

  // Calendar weeks are the default and Last commit views, and Today is the current day: the default opens on this week (or the newest commit's week when this one is
  // empty), since a repo's whole history is usually far too long to read at a glance.
  function commitTimesInFilter(): number[] {
    return layout.commits.map((c) => Date.parse(c.authorDate)).filter((ms) => ms >= filterStartMs && ms <= filterEndMs);
  }
  function showWeek(week: WeekWindow | null): void {
    // The timeline ends now. A window running past it would be slid back to keep its width, turning "today" into the last
    // 24 hours and "this week" into the last 7 days, so the end is trimmed to where the timeline stops instead.
    if (week) setVisibleRange(week.startMs, Math.min(week.endMs, filterEndMs));
    else setVisibleRange(filterStartMs, filterEndMs);
  }
  lastCommitButton.addEventListener("click", () => showWeek(lastCommitWeek(commitTimesInFilter())));
  todayButton.addEventListener("click", () => showWeek(dayRangeFor(now)));

  const WHEEL_ZOOM_SENSITIVITY = 0.01;

  function dateAtClientX(clientX: number): number {
    const rect = svg.getBoundingClientRect();
    const x = (clientX - (rect.left || 0)) / svgUserScale(svg);
    const fraction = (x - graphLeftPx) / currentEffectiveWidth();
    return visibleStartMs + Math.min(1, Math.max(0, fraction)) * (visibleEndMs - visibleStartMs);
  }

  // Trackpad pinch reaches the page as a `wheel` event with ctrlKey set (the Chromium/Electron
  // convention this desktop app runs on) — negative deltaY is pinch-out (zoom in), positive is
  // pinch-in (zoom out). A plain scroll (no ctrlKey) pans instead: deltaX from a trackpad's
  // horizontal swipe, falling back to deltaY for a plain vertical-scroll mouse wheel — this is a
  // horizontal timeline, so either gesture reads naturally as "move through time."
  svg.addEventListener(
    "wheel",
    (event: WheelEvent) => {
      const action = wheelAction(event, magnify > 1);
      if (action === "native") return; // a plain vertical wheel: let the page scroll
      event.preventDefault();
      if (action === "magnify") {
        setMagnify(nextMagnify(magnify, event.deltaY), event.clientX, event.clientY);
        return;
      }
      if (action === "zoom") {
        const anchorMs = dateAtClientX(event.clientX);
        const currentWidth = visibleEndMs - visibleStartMs;
        const factor = 1 + event.deltaY * WHEEL_ZOOM_SENSITIVITY;
        const newWidth = Math.max(MIN_VISIBLE_RANGE_MS, currentWidth * factor);
        const anchorFraction = currentWidth > 0 ? (anchorMs - visibleStartMs) / currentWidth : 0.5;
        const newStart = anchorMs - anchorFraction * newWidth;
        setVisibleRange(newStart, newStart + newWidth);
        return;
      }
      if (action === "scrollCanvas") {
        // Magnified, plain scroll moves around the drawing; dragging still pans time.
        graphCanvas.scrollLeft += event.deltaX;
        graphCanvas.scrollTop += event.deltaY;
        return;
      }
      const deltaPx = event.deltaX !== 0 ? event.deltaX : event.deltaY;
      const deltaMs = (deltaPx / currentEffectiveWidth()) * (visibleEndMs - visibleStartMs);
      setVisibleRange(visibleStartMs + deltaMs, visibleEndMs + deltaMs);
    },
    { passive: false }
  );

  // Listeners are attached to `window` only for the duration of an active drag, and removed on
  // mouseup — never left registered between renders. `renderRepoDetail` rebuilds the whole DOM on
  // every call (github-status polls, worktree switches, any data change); unconditionally
  // registering window-level listeners each time, with nothing ever removing the previous
  // render's, would leak a growing set of closures holding stale (detached) DOM and layout alive
  // for the life of the pane.
  function onDragMove(event: MouseEvent): void {
    const deltaPx = (event.clientX - dragStartClientX) / svgUserScale(svg); // screen px -> drawing units
    const deltaMs = (deltaPx / currentEffectiveWidth()) * (dragStartVisibleEnd - dragStartVisibleStart);
    setVisibleRange(dragStartVisibleStart - deltaMs, dragStartVisibleEnd - deltaMs);
  }
  function onDragEnd(): void {
    window.removeEventListener("mousemove", onDragMove);
    window.removeEventListener("mouseup", onDragEnd);
  }
  let dragStartClientX = 0;
  let dragStartVisibleStart = 0;
  let dragStartVisibleEnd = 0;
  svg.addEventListener("mousedown", (event: MouseEvent) => {
    if (event.button !== 0) return;
    focusedRowId = null; // a click moves the user off the keyboard's row
    dragStartClientX = event.clientX;
    dragStartVisibleStart = visibleStartMs;
    dragStartVisibleEnd = visibleEndMs;
    window.addEventListener("mousemove", onDragMove);
    window.addEventListener("mouseup", onDragEnd);
  });

  function jumpToCommitHash(hash: string): void {
    const target = layout.commits.find((c) => c.hash === hash);
    if (!target) return;
    const targetMs = Date.parse(target.authorDate);
    // Zoom until ticks are at full strength, so the commit is clearly a tick on its own track.
    const pxPerMinute = TICK_FADE_FULL_PX_PER_DAY / 1440;
    const widthMs = Math.max(MIN_VISIBLE_RANGE_MS, (currentEffectiveWidth() / pxPerMinute) * 60000);
    setVisibleRange(targetMs - widthMs / 2, targetMs + widthMs / 2);
    flashCommitAtHash(hash);
  }

  // Confirms a jump landed: the commit's tick pulses once it is on screen. Shared by jumpToCommitHash
  // (which first zooms in) and panToCommitHash (which doesn't change zoom at all).
  function flashCommitAtHash(hash: string): void {
    const tick = svg.querySelector(`g.cd-tick[data-hash="${hash}"]`);
    if (!tick) return;
    tick.classList.add("cd-tick-flash");
    tick.addEventListener("animationend", () => tick.classList.remove("cd-tick-flash"), { once: true });
  }

  const sideWords = (side: string | undefined): string => remoteWords(sideWordsOnGithub(side), remote);
  const sideWordsOnGithub = (side: string | undefined): string =>
    !model.hasGithub
      ? "on your machine"
      : side === "github"
        ? "only on GitHub (you haven't pulled it)"
        : side === "local"
          ? "only on your machine (not pushed)"
          : "on GitHub and your machine";

  function tickText(hash: string): string {
    const c = graphCommitsByHash.get(hash);
    if (!c) return "";
    const parts = [`${formatCommitDate(c.authorDate)} · ${shortHash(c.hash)} · ${c.message}`];
    if (c.authorName) parts.push(c.authorName);
    parts.push(sideWords(c.side));
    const lane = laneByIndex.get(c.lane);
    if (c.isMerge && lane?.route) parts.push(remoteWords(describeMergeRoute(lane.branchName, mainLabel, lane.route, lane.mergedInto), remote));
    return parts.join(" · ");
  }

  function rowTooltip(rowId: string): string {
    const branch = ledger.branches.find((r) => r.id === rowId);
    if (branch) {
      const lane = laneByIndex.get(branch.laneIndex);
      const at = branch.mergeHash ? graphCommitsByHash.get(branch.mergeHash) : undefined;
      const sentence = lane
        ? laneMergeSentence({
            lane,
            mainLabel,
            ...(at ? { mergeDate: formatCommitDate(at.authorDate) } : {}),
            ...(lane.mergedInto && lane.mergedInto.hash === branch.mergeHash ? { mergedHereInto: lane.mergedInto.branchName } : {}),
            unmerged: attention.get(branch.laneIndex)?.unmerged ?? false,
            targetLabel,
          })
        : "";
      const hasWorktree = branch.names.some((n) => worktreeBranches.has(n.name));
      return [branch.names.map((n) => n.name).join(" / "), sentence, remoteWords(branch.where, remote), hasWorktree ? "has an active worktree" : ""].filter(Boolean).join(" · ");
    }
    const name = ledger.names.find((r) => r.id === rowId);
    if (name) {
      return `${name.name} is a branch name on a ${name.onMain ? mainLabel : "branch"} commit from ${name.dateText}, ${remoteWords(name.where, remote)}. No commits of its own: it was fast-forwarded in, never committed to, or left behind as the trunk moved on. Git does not record which.`;
    }
    return "";
  }

  // A bar zoomed out stands for several commits: when, how many, which side has them, and the first few.
  function groupText(hashes: string[]): string {
    const commits = hashes
      .flatMap((h) => {
        const c = graphCommitsByHash.get(h);
        return c ? [c] : [];
      })
      .sort((a, b) => Date.parse(b.authorDate) - Date.parse(a.authorDate));
    if (commits.length === 0) return "";
    const first = formatCommitDate(commits[commits.length - 1].authorDate);
    const last = formatCommitDate(commits[0].authorDate);
    const github = commits.filter((c) => c.side === "github").length;
    const local = commits.filter((c) => c.side === "local").length;
    const where = !model.hasGithub
      ? "on your machine"
      : github === commits.length
        ? "only on GitHub"
        : local === commits.length
          ? "only on your machine"
          : github > 0
            ? `${github} only on GitHub, the rest on both`
            : local > 0
              ? `${local} only on your machine, the rest on both`
              : "on both";
    return [
      `${first === last ? first : `${first} to ${last}`} · ${commits.length} commits · ${remoteWords(where, remote)}`,
      ...commits.slice(0, 3).map((c) => `${shortHash(c.hash)} ${c.message}`),
      ...(commits.length > 3 ? [`+ ${commits.length - 3} more`] : []),
    ].join(" · ");
  }

  const drawEnv: TrackDrawEnv = {
    showTooltip,
    hideTooltip,
    tickText,
    groupText,
    rowText: () => "",
    connectorText: () => undefined,
    isDimmed: (hash) => selectedAuthor !== null && graphCommitsByHash.get(hash)?.authorName !== selectedAuthor,
    isWorktreeTip: (hash) => worktreeTipsByHash.has(hash),
    status(hash) {
      const s = data.githubStatus?.[hash];
      if (!s) return undefined;
      return {
        ...(s.ciStatus !== "none" ? { ci: s.ciStatus === "passing" ? "✓" : s.ciStatus === "failing" ? "✗" : "◐" } : {}),
        ...(s.prNumber !== undefined ? { pr: s.prNumber } : {}),
      };
    },
  };


  // Re-centers the visible window on a commit at the CURRENT zoom level, rather than zooming in
  // to isolate it like jumpToCommitHash does — used by the off-screen nav arrows, where the user
  // just skipped past the edge of their current view and wants to keep that same context, not
  // get dropped into a tight close-up of a single commit.
  function panToCommitHash(hash: string): void {
    const target = layout.commits.find((c) => c.hash === hash);
    if (!target) return;
    const targetMs = Date.parse(target.authorDate);
    const currentWidthMs = visibleEndMs - visibleStartMs;
    setVisibleRange(targetMs - currentWidthMs / 2, targetMs + currentWidthMs / 2);
    flashCommitAtHash(hash);
  }

  // Nearest commit strictly before/after the current visible window, restricted to the active
  // date filter (not the full unfiltered history) — layout.commits is already x-ascending, i.e.
  // chronological, so a single linear scan finds it without sorting.
  function findNearestOutsideView(direction: "prev" | "next"): LaidOutCommit | undefined {
    const candidates = layout.commits.filter((c) => {
      const ms = Date.parse(c.authorDate);
      return ms >= filterStartMs && ms <= filterEndMs;
    });
    if (direction === "prev") {
      let nearest: LaidOutCommit | undefined;
      for (const c of candidates) {
        if (Date.parse(c.authorDate) < visibleStartMs) nearest = c;
      }
      return nearest;
    }
    for (const c of candidates) {
      if (Date.parse(c.authorDate) > visibleEndMs) return c;
    }
    return undefined;
  }

  navArrowLeft.addEventListener("click", () => {
    const target = findNearestOutsideView("prev");
    if (target) panToCommitHash(target.hash);
  });
  navArrowRight.addEventListener("click", () => {
    const target = findNearestOutsideView("next");
    if (target) panToCommitHash(target.hash);
  });

  function renderGraphContent(): void {
    // Removing the hovered node below never fires its mouseleave, which would otherwise leave
    // the tooltip showing for a node that no longer exists.
    hideTooltip();
    showRoute(null); // the svg is rebuilt below, so no row is pointed at any more

    columns = columnLayout(currentContainerWidth());
    graphLeftPx = columns.left + 24;
    graphRightPx = columns.right + 24 + prRoomPx;
    const containerWidth = currentContainerWidth();
    const effectiveWidth = currentEffectiveWidth();
    const rangeMinutes = (visibleEndMs - visibleStartMs) / 60000;
    const pxPerMinute = rangeMinutes > 0 ? effectiveWidth / rangeMinutes : effectiveWidth;

    const hasAnyCommitsInFilter = layout.commits.some(
      (c) => Date.parse(c.authorDate) >= filterStartMs && Date.parse(c.authorDate) <= filterEndMs
    );
    if (!hasAnyCommitsInFilter && layout.commits.length > 0) {
      while (svg.firstChild) svg.removeChild(svg.firstChild);
      svg.setAttribute("viewBox", "0 0 1 1");
      svg.setAttribute("width", "1");
      svg.setAttribute("height", "1");
      let emptyState = graphContainer.querySelector(".cd-graph-empty-state") as HTMLElement | null;
      if (!emptyState) {
        emptyState = document.createElement("div");
        emptyState.className = "cd-graph-empty-state";
        graphContainer.appendChild(emptyState);
      }
      emptyState.textContent = "No commits in the selected date range.";
      emptyState.hidden = false;
      return;
    }
    const existingEmptyState = graphContainer.querySelector(".cd-graph-empty-state") as HTMLElement | null;
    if (existingEmptyState) existingEmptyState.hidden = true;


    const pxPerDay = pxPerMinute * 1440;
    const xOfMs = (ms: number): number => ((ms - visibleStartMs) / 60000) * pxPerMinute + graphLeftPx;

    // Room above the first row for the top labels ("now", "Start", gridline dates, the newest-commit label).
    const TOP_MARGIN_PX = 44;
    const BOTTOM_PAD_PX = 12;
    // Last draw's growth is undone first, so the pane's own height is what gets measured, not the height this drawing asked for.
    graphCanvas.style.minHeight = "";
    graphContainer.style.minHeight = "";
    const availableHeight = currentContainerHeight();
    const ledgerScene = buildLedgerScene({
      graph: data.graph,
      model,
      ledger,
      xOfMs,
      pxPerDay,
      top: TOP_MARGIN_PX,
      left: graphLeftPx,
      right: containerWidth - graphRightPx,
      reducedMotion: reducedMotion(),
    });
    const contentHeight = ledgerScene.bottom + BOTTOM_PAD_PX + RULER_HEIGHT;
    const totalHeight = Math.max(contentHeight, availableHeight);
    // More rows than the pane holds: the pane grows to fit them (the page scrolls) rather than hiding the rows below, which
    // nothing could scroll to (the canvas has no scrollbar and plain scroll pans time).
    if (contentHeight * magnify > availableHeight) {
      graphCanvas.style.minHeight = `${contentHeight * magnify}px`;
      graphContainer.style.minHeight = "min-content";
    }
    const minX = 0;
    const minY = 0;
    const maxX = containerWidth;
    svg.setAttribute("viewBox", `${minX} ${minY} ${maxX - minX} ${totalHeight}`);
    // Magnified: the same drawing at a larger size; the viewBox keeps the drawing's own units.
    svg.setAttribute("width", String(containerWidth * magnify));
    svg.setAttribute("height", String(totalHeight * magnify));

    while (svg.firstChild) svg.removeChild(svg.firstChild);

    // Date ruler: a fixed band pinned to the bottom of the (possibly stretched) svg, with a
    // gridline running up from each tick through the full graph height — drawn in the same
    // screen-pixel space as the commit nodes, so it pans/zooms exactly in sync and always shows
    // "what point in time" is on screen. Drawn first so it paints behind the graph content (SVG
    // has no z-index; paint order is DOM order) — appending it last would draw gridlines on top
    // of edges, curves, and bubbles.
    const rulerTop = minY + totalHeight - RULER_HEIGHT;
    const rulerBg = document.createElementNS(SVG_NS, "rect");
    rulerBg.setAttribute("class", "cd-ruler-bg");
    rulerBg.setAttribute("x", String(minX));
    rulerBg.setAttribute("y", String(rulerTop));
    rulerBg.setAttribute("width", String(maxX - minX));
    rulerBg.setAttribute("height", String(RULER_HEIGHT));
    svg.appendChild(rulerBg);

    const ticks = computeTimelineTicks(visibleStartMs, visibleEndMs);
    for (const tick of ticks) {
      const tickX = ((tick.ms - visibleStartMs) / 60000) * pxPerMinute + graphLeftPx;

      const gridLine = document.createElementNS(SVG_NS, "line");
      gridLine.setAttribute("class", tick.major ? "cd-grid-line cd-grid-line-major" : "cd-grid-line");
      gridLine.setAttribute("x1", String(tickX));
      gridLine.setAttribute("x2", String(tickX));
      gridLine.setAttribute("y1", String(minY));
      gridLine.setAttribute("y2", String(rulerTop));
      svg.appendChild(gridLine);

      const label = document.createElementNS(SVG_NS, "text");
      label.setAttribute("class", tick.major ? "cd-ruler-label cd-ruler-label-major" : "cd-ruler-label");
      label.setAttribute("x", String(tickX));
      label.setAttribute("y", String(rulerTop + RULER_HEIGHT - 10));
      label.setAttribute("text-anchor", "middle");
      label.textContent = tick.label;
      svg.appendChild(label);

      // A gridline spans the full graph height, but its only label used to live down in the
      // ruler band — scroll (or pan a tall graph) away from the ruler and a major gridline reads
      // as an unexplained bare vertical line. Mirroring the label near the top too (same pattern
      // as the "now"/"Start" indicators below) keeps it self-explanatory regardless of scroll
      // position. Minor ticks are left alone — repeating all of them here would clutter the top
      // of the graph without adding much (they're already spaced closely together).
      if (tick.major) {
        const topLabel = document.createElementNS(SVG_NS, "text");
        topLabel.setAttribute("class", "cd-grid-label-top");
        topLabel.setAttribute("x", String(tickX));
        topLabel.setAttribute("y", String(minY + 10));
        topLabel.setAttribute("text-anchor", "middle");
        topLabel.textContent = tick.label;
        svg.appendChild(topLabel);
      }
    }

    // "now" — highlights the current moment when it's within the visible window, so it's always
    // clear where "the present" sits relative to whatever range of history is on screen.
    const nowMs = data.now ?? Date.now();
    if (nowMs >= visibleStartMs && nowMs <= visibleEndMs) {
      const nowX = ((nowMs - visibleStartMs) / 60000) * pxPerMinute + graphLeftPx;
      const nowLine = document.createElementNS(SVG_NS, "line");
      nowLine.setAttribute("class", "cd-now-line");
      nowLine.setAttribute("x1", String(nowX));
      nowLine.setAttribute("x2", String(nowX));
      nowLine.setAttribute("y1", String(minY));
      nowLine.setAttribute("y2", String(rulerTop));
      svg.appendChild(nowLine);

      const nowLabel = document.createElementNS(SVG_NS, "text");
      nowLabel.setAttribute("class", "cd-now-label");
      nowLabel.setAttribute("x", String(nowX));
      nowLabel.setAttribute("y", String(minY + 12));
      nowLabel.setAttribute("text-anchor", "middle");
      nowLabel.textContent = "now";
      svg.appendChild(nowLabel);
    }

    // "Start" — marks the repo's very first commit, so there's always a clear anchor for where
    // the history begins, the same way "now" anchors the other end.
    if (layout.commits.length > 0) {
      const startMs = layout.epochStartMs;
      if (startMs >= visibleStartMs && startMs <= visibleEndMs) {
        const startX = ((startMs - visibleStartMs) / 60000) * pxPerMinute + graphLeftPx;
        const startLine = document.createElementNS(SVG_NS, "line");
        startLine.setAttribute("class", "cd-start-line");
        startLine.setAttribute("x1", String(startX));
        startLine.setAttribute("x2", String(startX));
        startLine.setAttribute("y1", String(minY));
        startLine.setAttribute("y2", String(rulerTop));
        svg.appendChild(startLine);

        const startLabel = document.createElementNS(SVG_NS, "text");
        startLabel.setAttribute("class", "cd-start-label");
        startLabel.setAttribute("x", String(startX));
        startLabel.setAttribute("y", String(minY + 24));
        startLabel.setAttribute("text-anchor", "middle");
        startLabel.textContent = "Start";
        svg.appendChild(startLabel);
      }
    }

    // Main's row is drawn as the trunk scene, but its newest-commit line and the hairline run the whole height of the ledger.
    const gasMarkers = buildGasMarkers({ scene: ledgerScene, ledger, graph: data.graph, live: data.gas?.live });
    const gasBounds: GasBounds = {
      top: ledgerScene.rows[0].top,
      bottom: ledgerScene.bottom,
      left: graphLeftPx,
      right: containerWidth - graphRightPx,
      headerY: ledgerScene.headerY,
      mainY: ledgerScene.rows[0].y,
    };
    const showLegacy = legacyShown.has(data.repoPath);
    if (gasBar && data.gas) {
      renderGasBar(gasBar, gasBarContent(data.gas, gasMarkers, ledger.mainName, { showLegacy }), {
        svg,
        onToggleLegacy: () => {
          if (legacyShown.has(data.repoPath)) legacyShown.delete(data.repoPath);
          else legacyShown.add(data.repoPath);
          renderGraphContent();
        },
      });
    }
    drawTrackScene(svg, { ...ledgerScene.trunk, top: ledgerScene.top, bottom: ledgerScene.bottom }, drawEnv);
    wireHairline(svg);
    drawLedger(
      svg,
      ledgerScene,
      ledger,
      { width: containerWidth, columns, timelineLeft: graphLeftPx, timelineRight: containerWidth - graphRightPx, yScale: magnify, remoteName: data.remoteName },
      { showTooltip, hideTooltip, rowTooltip, tickText, isDimmed: drawEnv.isDimmed, worktreeBranches, highlightOf, onRoute: showRoute }
    );
    drawGasMarks(svg, gasMarkers, gasBounds, { showLegacy, hover: { show: showTooltip, hide: hideTooltip } });
    drawGhosts(
      svg,
      buildGhostMarkers({
        ghosts: data.ghosts ?? [],
        scene: ledgerScene,
        ledger,
        graph: data.graph,
        occupied: new Set(gasMarkers.marks.filter((m) => m.ver !== "HEAD" && (showLegacy || !m.legacy)).map((m) => m.hash)),
      }),
      ghostUiFor(data.repoPath),
      { hover: { show: showTooltip, hide: hideTooltip }, window: { left: graphLeftPx, right: containerWidth - graphRightPx, xOfMs }, ghosts: data.ghosts ?? [] }
    );
    drawPrMarks(svg, buildPrMarkers({ prs: data.openPrs ?? [], scene: ledgerScene, ledger, status: data.githubStatus }), prUiFor(data.repoPath), {
      hover: { show: showTooltip, hide: hideTooltip },
      openUrl: (url) => window.open(url),
      known: (data.openPrs ?? []).map((p) => `pr:${p.number}`),
    });
    pinColumns();
    if (focusedRowId) {
      const cell = Array.from(svg.querySelectorAll<SVGGElement>("g.cd-ledger-name")).find((c) => c.getAttribute("data-row-id") === focusedRowId);
      (cell as unknown as { focus?: () => void } | undefined)?.focus?.();
    }

    // The nav arrows show when the window holds no commit at all but the filter still has some elsewhere.
    const anyInWindow = layout.commits.some((c) => {
      const ms = Date.parse(c.authorDate);
      return ms >= visibleStartMs && ms <= visibleEndMs;
    });
    setHidden(navArrowLeft, anyInWindow || !findNearestOutsideView("prev"));
    setHidden(navArrowRight, anyInWindow || !findNearestOutsideView("next"));
  }

  renderGraphFilter(
    filterContainer,
    // Use the padded filterStartMs/filterEndMs, not the raw layout.epochStartMs/epochEndMs — for
    // a single-commit repo those are equal, and using them here would give the filter its own
    // zero-width epoch: Reset (and the brush's initial handle placement) would collapse back to
    // a degenerate range instead of the ±1 day window the render itself already established.
    { epochStartMs: filterStartMs, epochEndMs: filterEndMs, initialFilterStartMs: filterStartMs, initialFilterEndMs: filterEndMs },
    {
      onRangeChange: (newFilterStartMs, newFilterEndMs) => {
        filterStartMs = newFilterStartMs;
        filterEndMs = newFilterEndMs;
        setVisibleRange(filterStartMs, filterEndMs); // auto-fit per the brainstorming decision
      },
    }
  );

  // Attached to the live document BEFORE the first renderGraphContent() call — currentContainerWidth()
  // reads graphContainer.clientWidth, which is always 0 for a detached element regardless of CSS,
  // so measuring it one statement too early would silently break the width-dependent layout math
  // on every initial render (it'd only pick up a real value after some later re-render).
  graphCanvas.appendChild(svg);
  pageWrapper.appendChild(graphContainer);

  showWeek(defaultWeek(commitTimesInFilter(), now)); // draws the graph

  // The room for the branches is measured at draw time, and the pane may not have its final size
  // yet (or may be resized later), so re-fit whenever the graph's area changes size. One observer
  // per container: drawing the view again drops the previous one.
  const watched = container as HTMLElement & { _cdResizeObserver?: ResizeObserver };
  watched._cdResizeObserver?.disconnect();
  watched._cdResizeObserver = undefined;
  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(() => renderGraphContent());
    observer.observe(graphCanvas);
    watched._cdResizeObserver = observer;
  }

  /** The list of worktrees, or null when there are none to show. */
  function buildWorktreePanel(): HTMLElement | null {
    if (!data.worktrees || data.worktrees.length === 0) return null;
    const worktreePanel = document.createElement("div");
    worktreePanel.className = "cd-worktree-panel";
    const label = document.createElement("div");
    label.className = "cd-panel-label";
    label.textContent = "Worktrees";
    worktreePanel.appendChild(label);

    for (const wt of data.worktrees) {
      const row = document.createElement("div");
      row.className = "cd-worktree-row";
      if (wt.path === data.selectedWorktreePath) {
        row.classList.add("cd-worktree-row-selected");
      }
      const branchLabel = wt.branch ?? wt.lastCommitHash.slice(0, 7);
      row.textContent = branchLabel;
      row.addEventListener("click", () => {
        callbacks.onSelectWorktree?.(wt.path);
        if (wt.lastCommitHash) jumpToCommitHash(wt.lastCommitHash);
      });
      worktreePanel.appendChild(row);
    }
    return worktreePanel;
  }

  if (data.glance) {
    const worktreePanel = buildWorktreePanel();
    if (worktreePanel) {
      const glanceLayout = document.createElement("div");
      glanceLayout.className = "cd-layout-glance";
      glanceLayout.appendChild(worktreePanel);
      container.appendChild(glanceLayout);
    }
    if (data.scrollToHash) jumpToCommitHash(data.scrollToHash);
    return;
  }

  const pageLayout = document.createElement("div");
  pageLayout.className = "cd-layout";

  const treePanel = document.createElement("div");
  treePanel.className = "cd-tree-panel";

  const worktreePanel = buildWorktreePanel();
  if (worktreePanel) {
    treePanel.appendChild(worktreePanel);
    const filesLabel = document.createElement("div");
    filesLabel.className = "cd-panel-label";
    filesLabel.textContent = "Files";
    treePanel.appendChild(filesLabel);
  }

  const contentPanel = document.createElement("div");
  contentPanel.className = "cd-content-panel";
  const contentHead = document.createElement("div");
  contentHead.className = "cd-file-head";
  const filePath = document.createElement("span");
  filePath.className = "cd-file-path";
  const copyAll = document.createElement("button");
  copyAll.type = "button";
  copyAll.className = "cd-copy-all";
  copyAll.textContent = "Copy all";
  copyAll.hidden = true; // only while a text file is open
  contentHead.append(filePath, copyAll);
  // The plain text of the open file, for Copy all. Null while loading, for a binary file or after an error.
  let openText: string | null = null;
  // The open file, when its preview was cut off: Copy all must read the rest rather than copy the preview.
  let openTruncatedNode: FileTreeNode | null = null;
  copyAll.addEventListener("click", async () => {
    if (copyAll.disabled || openText === null) return;
    copyAll.disabled = true; // one copy at a time
    let label = "Copied";
    let showFor = 1500;
    try {
      if (!navigator.clipboard) throw new Error("no clipboard");
      let text = openText;
      if (openTruncatedNode && callbacks.loadFullText) {
        copyAll.textContent = "Copying…";
        text = await callbacks.loadFullText(openTruncatedNode);
      }
      await navigator.clipboard.writeText(text);
    } catch {
      label = "Couldn't copy";
      showFor = 2000;
    }
    copyAll.textContent = label;
    setTimeout(() => {
      copyAll.textContent = "Copy all";
      copyAll.disabled = false;
    }, showFor);
  });
  const preEl = document.createElement("pre");
  contentPanel.appendChild(contentHead);
  contentPanel.appendChild(preEl);

  let currentSelectionToken = 0;

  function renderNode(node: FileTreeNode, parent: HTMLElement, depth: number): void {
    const row = document.createElement("div");
    row.className = "cd-tree-row";
    row.style.paddingLeft = `${depth * 16}px`;
    row.textContent = node.name;

    if (node.isDirectory) {
      const childrenContainer = document.createElement("div");
      childrenContainer.className = "cd-tree-children";
      row.classList.add("cd-tree-row-dir");
      row.addEventListener("click", () => {
        childrenContainer.hidden = !childrenContainer.hidden;
        row.classList.toggle("cd-tree-row-collapsed", childrenContainer.hidden);
      });
      parent.appendChild(row);
      if (node.children) {
        for (const child of node.children) {
          renderNode(child, childrenContainer, depth + 1);
        }
      }
      parent.appendChild(childrenContainer);
      return;
    }

    row.addEventListener("click", async () => {
        const token = ++currentSelectionToken;
        filePath.textContent = node.relativePath;
        openText = null;
        openTruncatedNode = null;
        copyAll.hidden = true;
        preEl.innerHTML = "";
        const loadingMsg = document.createElement("div");
        loadingMsg.className = "cd-loading-message";
        loadingMsg.textContent = "Loading…";
        preEl.appendChild(loadingMsg);

        let result: { isBinary: boolean; content: string; truncated?: boolean } | undefined;
        let error: Error | undefined;
        try {
          result = await callbacks.loadFileContent(node);
        } catch (err) {
          error = err as Error;
        }

        // a newer selection has already started loading — this response is stale
        if (token !== currentSelectionToken) return;

        preEl.innerHTML = "";
        if (error) {
          const errorEl = document.createElement("div");
          errorEl.className = "cd-load-error";
          errorEl.textContent = `Couldn't load ${node.relativePath}: ${error.message}`;
          preEl.appendChild(errorEl);
        } else if (result!.isBinary) {
          const msg = document.createElement("div");
          msg.className = "cd-binary-message";
          msg.textContent = "Binary file — preview not available";
          preEl.appendChild(msg);
        } else {
          const code = document.createElement("code");
          code.innerHTML = callbacks.highlight(result!.content, node.name);
          preEl.appendChild(code);
          openText = result!.content;
          openTruncatedNode = result!.truncated ? node : null;
          copyAll.hidden = false;
        }
      });
    parent.appendChild(row);
  }

  for (const node of data.fileTree) {
    renderNode(node, treePanel, 0);
  }

  pageLayout.appendChild(treePanel);
  pageLayout.appendChild(contentPanel);
  container.appendChild(pageLayout);

  if (data.scrollToHash) jumpToCommitHash(data.scrollToHash);
}
