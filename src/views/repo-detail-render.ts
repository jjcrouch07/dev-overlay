import { layoutTimeline, type LaidOutCommit } from "../graph/layout-graph";
import { computeTimelineTicks } from "../graph/timeline-ticks";
import { computeBranchAttention } from "../graph/branch-attention";
import { trackNames, tracksFromGraph } from "../graph/build-tracks";
import { fitRangeToFilter, focusRange, focusRowsHeight } from "../graph/track-focus";
import { stepFocus, type NavFocus, type NavKey } from "../graph/track-nav";
import { buildScene, naturalRowsHeight, describeTrackAt, MIN_ROW_SCALE, type Scene } from "../graph/track-scene";
import { TICK_FADE_FULL_PX_PER_DAY, TICK_FADE_START_PX_PER_DAY } from "../graph/track-geometry";
import type { BranchSync } from "../scanner/git-log";
import { renderGraphFilter } from "./graph-filter";
import { drawTrackScene, wireHairline, type TrackDrawEnv } from "./track-graph-draw";
import { drawTrackRail, railWidthFor } from "./track-rail";
import { nextMagnify, railTransform, scaleSceneRows, scrollForAnchor, svgUserScale } from "./magnify";
import { renderTrackLegend } from "./track-legend";
import { describeMergeRoute, laneMergeSentence } from "./merge-route-text";
import { formatCommitDate, formatRelativeTime, shortHash } from "../format";
import type { CommitGraph, FileTreeNode, WorktreeInfo } from "../types";
import type { GithubStatusMap } from "../github/github-status";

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
  /** Per-branch comparison with origin; feeds the attention banner above the graph. */
  branchSync?: BranchSync[];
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
    fileTree: data.fileTree,
    worktrees: data.worktrees,
    selectedWorktreePath: data.selectedWorktreePath,
    githubStatus: data.githubStatus,
    branchSync: data.branchSync,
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
  loadFileContent: (node: FileTreeNode) => Promise<{ isBinary: boolean; content: string }>;
  highlight: (code: string, fileName: string) => string;
  onSelectWorktree?: (path: string) => void;
}

const SVG_NS = "http://www.w3.org/2000/svg";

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
  const model = data.graph.tracks ?? tracksFromGraph(data.graph);
  const graphCommitsByHash = new Map(data.graph.commits.map((c) => [c.hash, c]));
  const laneByIndex = new Map(data.graph.lanes.map((l) => [l.index, l]));
  const trackByLane = new Map(model.tracks.map((t) => [t.laneIndex, t]));
  const reducedMotion = (): boolean =>
    typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let currentScene: Scene | undefined;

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
  const attention = computeBranchAttention(data.graph, data.branchSync ?? []);
  const unmergedLanes = data.graph.lanes.filter((l) => attention.get(l.index)?.unmerged);
  const unpublishedLanes = data.graph.lanes.filter((l) => attention.get(l.index)?.unpublished);
  if (unmergedLanes.length > 0 || unpublishedLanes.length > 0) {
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
        "Not on GitHub",
        unpublishedLanes.map((l) => {
          const n = attention.get(l.index)!.unpublished!.count;
          return n === null ? l.branchName : `${l.branchName} (${n})`;
        })
      );
    }
    if (unmergedLanes.length > 0) {
      addLine("cd-attention-unmerged", `Not merged into ${mainLabel}`, unmergedLanes.map((l) => l.branchName));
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
  zoomResetButton.textContent = "Reset";
  zoomResetButton.type = "button";
  const zoomInButton = document.createElement("button");
  zoomInButton.className = "cd-zoom-in";
  zoomInButton.textContent = "+";
  zoomInButton.type = "button";
  zoomBar.append(zoomOutButton, zoomResetButton, zoomInButton);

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
  graphCanvas.setAttribute("aria-label", "Commit graph. Arrow keys move between commits and branches, plus and minus zoom.");
  let keyboardFocus: NavFocus | null = null;
  // One branch shown big. View state only, like pan/zoom: a data refresh rebuilds the page and drops it.
  let focusedLane: number | null = null;
  let savedRange: { startMs: number; endMs: number } | null = null;
  const focusBar = document.createElement("div");
  focusBar.className = "cd-focus-bar";
  focusBar.hidden = true;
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
    if (event.key === "Escape") {
      if (focusedLane === null) return;
      event.preventDefault();
      leaveFocus();
      return;
    }
    if ((event.key === "f" || event.key === "F") && !event.metaKey && !event.ctrlKey && !event.altKey) {
      if (focusedLane !== null || !keyboardFocus) return;
      event.preventDefault();
      enterFocus(keyboardFocus.laneIndex);
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    if (focusedLane !== null && (event.key === "ArrowUp" || event.key === "ArrowDown")) return;
    const from = keyboardFocus ?? (focusedLane !== null ? { laneIndex: focusedLane, hash: null } : null);
    const next = stepFocus(model, data.graph, from, event.key as NavKey);
    if (!next) return;
    keyboardFocus = next;
    const ms = next.hash ? Date.parse(graphCommitsByHash.get(next.hash)?.authorDate ?? "") : NaN;
    const rangeMinutes = (visibleEndMs - visibleStartMs) / 60000;
    const ticksShown = focusedLane !== null || (rangeMinutes > 0 && (currentEffectiveWidth() / rangeMinutes) * 1440 >= TICK_FADE_START_PX_PER_DAY);
    if (next.hash && !ticksShown) {
      // Zoomed out no commit is drawn, so there would be nothing to focus: zoom to the commit.
      jumpToCommitHash(next.hash);
    } else if (next.hash && Number.isFinite(ms) && (ms < visibleStartMs || ms > visibleEndMs)) {
      // A commit off screen is brought into view at the current zoom.
      panToCommitHash(next.hash);
    } else {
      renderGraphContent();
    }
  });
  graphContainer.appendChild(focusBar);
  graphContainer.appendChild(magnifyBar);
  graphContainer.appendChild(graphCanvas);

  // Under the graph, in plain words: what the lines mean zoomed out, what the ticks mean zoomed in.
  const legendHost = document.createElement("div");
  graphContainer.appendChild(legendHost);
  const legend = renderTrackLegend(legendHost, { hasGithub: model.hasGithub });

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
  // Blank margin reserved on each side of the time-to-pixel mapping so a node sitting exactly at
  // visibleStartMs/visibleEndMs (e.g. the very first/last commit at full-history zoom, or the
  // "Start" marker) draws fully on screen instead of being clipped by the viewBox edge. Sized for
  // the node's text label, not just its circle — the message/meta label is centered under the
  // node (text-anchor: middle) and can run ~120px wide at MAX_MESSAGE_CHARS, so an edge-most
  // node's label needs roughly half that on each side to avoid getting clipped itself.
  const GRAPH_EDGE_PADDING_PX = 70;

  // Branch name rail: a column at the left of the drawing, one row per track, so names never sit
  // on top of the graph. The time axis starts to its right. Without tracks there is no rail and
  // the left margin stays the plain edge padding.
  const railWidth = railWidthFor(model);
  const graphLeftPx = railWidth > 0 ? railWidth + 24 : GRAPH_EDGE_PADDING_PX;

  // Empty repo / single commit: epochEndMs - epochStartMs is 0. Clamp to a ±1 day window around
  // the single timestamp so pxPerMinute never divides by zero.
  const hasZeroSpan = layout.epochEndMs - layout.epochStartMs === 0;
  let filterStartMs = hasZeroSpan ? layout.epochStartMs - ONE_DAY_MS : layout.epochStartMs;
  let filterEndMs = hasZeroSpan ? layout.epochEndMs + ONE_DAY_MS : layout.epochEndMs;
  let visibleStartMs = filterStartMs;
  let visibleEndMs = filterEndMs;

  function currentContainerWidth(): number {
    return graphContainer.clientWidth || DEFAULT_GRAPH_WIDTH_PX;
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
    return Math.max(currentContainerWidth() - graphLeftPx - GRAPH_EDGE_PADDING_PX, 1);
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

  function updateFocusBar(): void {
    focusBar.replaceChildren();
    const track = focusedLane === null ? undefined : trackByLane.get(focusedLane);
    focusBar.hidden = !track;
    if (!track) return;
    const names = trackNames(track, model.hasGithub).map((n) => n.name).join(" / ");
    const range = focusRange(data.graph, model, track.laneIndex);
    const sides = new Set(track.strands.map((s) => s.side));
    const where = !model.hasGithub
      ? "on your machine"
      : sides.has("github") && sides.has("machine")
        ? "on GitHub and your machine"
        : sides.has("github")
          ? "only on GitHub"
          : "only on your machine";
    const when = range ? `${formatCommitDate(new Date(range.startMs).toISOString())} to ${formatCommitDate(new Date(range.endMs).toISOString())}` : "";
    const title = document.createElement("span");
    title.className = "cd-focus-title";
    title.textContent = `Focus: ${names}`;
    const detail = document.createElement("span");
    detail.className = "cd-focus-detail";
    detail.textContent = [`${track.ticks.length} commit${track.ticks.length === 1 ? "" : "s"}`, when, where].filter(Boolean).join(" · ");
    const close = document.createElement("button");
    close.className = "cd-focus-close";
    close.type = "button";
    close.textContent = "Leave focus (Esc)";
    close.addEventListener("click", leaveFocus);
    focusBar.append(title, detail, close);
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
    pinRail();
  }

  // The rail is drawn inside the magnified svg, so it is shifted by the scroll and shrunk back to 1x
  // to stay on the left edge at normal size.
  function pinRail(): void {
    const rail = svg.querySelector("g.cd-rail");
    if (!rail) return;
    if (magnify > 1) rail.setAttribute("transform", railTransform(graphCanvas.scrollLeft, magnify));
    else rail.removeAttribute("transform");
  }
  graphCanvas.addEventListener("scroll", () => {
    if (magnify > 1) pinRail();
  });

  function enterFocus(laneIndex: number): void {
    const whole = focusRange(data.graph, model, laneIndex);
    // The date filter bounds what can be shown: a branch entirely outside it has nothing to blow up.
    const range = whole ? fitRangeToFilter(whole, filterStartMs, filterEndMs) : null;
    if (!range) return;
    if (focusedLane === null) savedRange = { startMs: visibleStartMs, endMs: visibleEndMs };
    focusedLane = laneIndex;
    keyboardFocus = null;
    updateFocusBar();
    setVisibleRange(range.startMs, range.endMs);
  }

  function leaveFocus(): void {
    if (focusedLane === null) return;
    focusedLane = null;
    keyboardFocus = null;
    updateFocusBar();
    const back = savedRange;
    savedRange = null;
    if (back) setVisibleRange(back.startMs, back.endMs);
    else renderGraphContent();
  }

  function zoomByFactor(factor: number): void {
    const mid = (visibleStartMs + visibleEndMs) / 2;
    const halfWidth = ((visibleEndMs - visibleStartMs) * factor) / 2;
    setVisibleRange(mid - halfWidth, mid + halfWidth);
  }

  zoomInButton.addEventListener("click", () => zoomByFactor(1 - ZOOM_STEP_FACTOR));
  zoomOutButton.addEventListener("click", () => zoomByFactor(1 + ZOOM_STEP_FACTOR));
  zoomResetButton.addEventListener("click", () => setVisibleRange(filterStartMs, filterEndMs));

  const WHEEL_ZOOM_SENSITIVITY = 0.01;

  function dateAtClientX(clientX: number): number {
    const rect = svg.getBoundingClientRect();
    const width = rect.width || currentContainerWidth();
    const fraction = width > 0 ? (clientX - rect.left) / width : 0.5;
    return visibleStartMs + fraction * (visibleEndMs - visibleStartMs);
  }

  // Trackpad pinch reaches the page as a `wheel` event with ctrlKey set (the Chromium/Electron
  // convention this desktop app runs on) — negative deltaY is pinch-out (zoom in), positive is
  // pinch-in (zoom out). A plain scroll (no ctrlKey) pans instead: deltaX from a trackpad's
  // horizontal swipe, falling back to deltaY for a plain vertical-scroll mouse wheel — this is a
  // horizontal timeline, so either gesture reads naturally as "move through time."
  svg.addEventListener(
    "wheel",
    (event: WheelEvent) => {
      event.preventDefault();
      if (event.metaKey && !event.ctrlKey) {
        setMagnify(nextMagnify(magnify, event.deltaY), event.clientX, event.clientY);
        return;
      }
      if (event.ctrlKey) {
        const anchorMs = dateAtClientX(event.clientX);
        const currentWidth = visibleEndMs - visibleStartMs;
        const factor = 1 + event.deltaY * WHEEL_ZOOM_SENSITIVITY;
        const newWidth = Math.max(MIN_VISIBLE_RANGE_MS, currentWidth * factor);
        const anchorFraction = currentWidth > 0 ? (anchorMs - visibleStartMs) / currentWidth : 0.5;
        const newStart = anchorMs - anchorFraction * newWidth;
        setVisibleRange(newStart, newStart + newWidth);
        return;
      }
      if (magnify > 1) {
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

  const sideWords = (side: string | undefined): string =>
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
    if (c.isMerge && lane?.route) parts.push(describeMergeRoute(lane.branchName, mainLabel, lane.route, lane.mergedInto));
    return parts.join(" · ");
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
      `${first === last ? first : `${first} to ${last}`} · ${commits.length} commits · ${where}`,
      ...commits.slice(0, 3).map((c) => `${shortHash(c.hash)} ${c.message}`),
      ...(commits.length > 3 ? [`+ ${commits.length - 3} more`] : []),
    ].join(" · ");
  }

  const drawEnv: TrackDrawEnv = {
    showTooltip,
    hideTooltip,
    tickText,
    groupText,
    rowText(laneIndex, event) {
      const row = currentScene?.rows.find((r) => r.laneIndex === laneIndex);
      const track = trackByLane.get(laneIndex);
      if (!row || !track) return "";
      const names = row.names.map((n) => n.name).join(" / ");
      if (row.stub) {
        const c = graphCommitsByHash.get(track.strands[0].tipHash);
        return `${names} points at ${shortHash(track.strands[0].tipHash)}${c ? ` (${formatCommitDate(c.authorDate)})` : ""}. It has no commits of its own.`;
      }
      const x = (event.clientX - svg.getBoundingClientRect().left) / svgUserScale(svg);
      const date = new Date(visibleStartMs + ((x - graphLeftPx) / currentEffectiveWidth()) * (visibleEndMs - visibleStartMs));
      return [
        Number.isFinite(date.getTime()) ? formatCommitDate(date.toISOString()) : "",
        names,
        describeTrackAt(row, x, model.hasGithub),
        ...row.names.flatMap((n) => (n.note ? [n.note] : [])),
      ]
        .filter(Boolean)
        .join(" · ");
    },
    connectorText(laneIndex, kind) {
      const lane = laneByIndex.get(laneIndex);
      return kind === "merge" && lane?.route ? describeMergeRoute(lane.branchName, mainLabel, lane.route, lane.mergedInto) : undefined;
    },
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
    const availableHeight = currentContainerHeight();
    const naturalRows = naturalRowsHeight(model);
    const fixedChrome = TOP_MARGIN_PX + BOTTOM_PAD_PX + RULER_HEIGHT;
    // Squeeze rows together (never below 80%) when they would not fit; past that the graph scrolls.
    const rowScale =
      availableHeight > 0 && naturalRows > 0
        ? Math.min(1, Math.max(MIN_ROW_SCALE, (availableHeight - fixedChrome) / naturalRows))
        : 1;
    const focusing = focusedLane !== null && trackByLane.has(focusedLane);
    const rowsHeight = focusing ? focusRowsHeight(data.graph, model, focusedLane!) : naturalRows * rowScale;
    const totalHeight = Math.max(TOP_MARGIN_PX + rowsHeight + BOTTOM_PAD_PX + RULER_HEIGHT, availableHeight);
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

    currentScene = buildScene({
      graph: data.graph,
      model,
      xOfMs,
      pxPerDay,
      top: TOP_MARGIN_PX,
      left: graphLeftPx,
      right: maxX,
      rowScale,
      reducedMotion: reducedMotion(),
      ...(focusing ? { focusLane: focusedLane! } : {}),
    });
    drawTrackScene(svg, currentScene, drawEnv);
    wireHairline(svg);
    legend.setZoomedIn(focusing || pxPerDay >= TICK_FADE_START_PX_PER_DAY);

    // The nav arrows show when the window holds no commit at all but the filter still has some elsewhere.
    const anyInWindow = layout.commits.some((c) => {
      const ms = Date.parse(c.authorDate);
      return ms >= visibleStartMs && ms <= visibleEndMs;
    });
    setHidden(navArrowLeft, anyInWindow || !findNearestOutsideView("prev"));
    setHidden(navArrowRight, anyInWindow || !findNearestOutsideView("next"));

    // The rail is drawn last so it also hides anything panned underneath it.
    const mergeTarget = (laneIndex: number): string | null => trackByLane.get(laneIndex)?.mergeHash ?? null;
    // Magnified, the rail's rows are spread out to meet the rows they name, but its text stays 1x (see pinRail).
    drawTrackRail(svg, magnify > 1 ? scaleSceneRows(currentScene, magnify) : currentScene, {
      width: railWidth,
      top: minY * magnify,
      bottom: rulerTop * magnify,
      worktreeBranches,
      showTooltip,
      hideTooltip,
      focusedLane,
      focus: enterFocus,
      rowText(laneIndex) {
        const lane = laneByIndex.get(laneIndex);
        if (!lane) return "";
        const mergeHash = mergeTarget(laneIndex);
        const at = mergeHash ? graphCommitsByHash.get(mergeHash) : undefined;
        const sentence = laneMergeSentence({
          lane,
          mainLabel,
          ...(at ? { mergeDate: formatCommitDate(at.authorDate) } : {}),
          ...(lane.mergedInto && lane.mergedInto.hash === mergeHash ? { mergedHereInto: lane.mergedInto.branchName } : {}),
          unmerged: attention.get(laneIndex)?.unmerged ?? false,
        });
        const names = currentScene?.rows.find((r) => r.laneIndex === laneIndex)?.names.map((n) => n.name) ?? [lane.branchName];
        const hasWorktree = names.some((n) => worktreeBranches.has(n));
        return [names.join(" / "), sentence, hasWorktree ? "has an active worktree" : ""].filter(Boolean).join(" · ");
      },
      focusLane(laneIndex, on) {
        svg.querySelectorAll(`[data-lane='${laneIndex}'].cd-connector`).forEach((el) => el.classList.toggle("cd-connector-focus", on));
      },
      canGoTo: (laneIndex) => mergeTarget(laneIndex) !== null,
      goTo(laneIndex) {
        const hash = mergeTarget(laneIndex);
        if (hash) panToCommitHash(hash);
      },
    });

    pinRail();

    // The keyboard-focused commit gets an outline, and its words for screen readers.
    if (keyboardFocus) {
      const { hash, laneIndex } = keyboardFocus;
      if (hash) svg.querySelector(`g.cd-tick[data-hash="${hash}"]`)?.classList.add("cd-tick-focus");
      const names = currentScene?.rows.find((r) => r.laneIndex === laneIndex)?.names.map((n) => n.name).join(" / ") ?? "branch";
      graphCanvas.setAttribute("aria-description", hash ? tickText(hash) : `${names}: no commits of its own`);
    }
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

  renderGraphContent();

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

  const pageLayout = document.createElement("div");
  pageLayout.className = "cd-layout";

  const treePanel = document.createElement("div");
  treePanel.className = "cd-tree-panel";

  if (data.worktrees && data.worktrees.length > 0) {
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
        contentHead.textContent = node.relativePath;
        preEl.innerHTML = "";
        const loadingMsg = document.createElement("div");
        loadingMsg.className = "cd-loading-message";
        loadingMsg.textContent = "Loading…";
        preEl.appendChild(loadingMsg);

        let result: { isBinary: boolean; content: string } | undefined;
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
