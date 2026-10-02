import {
  layoutTimeline,
  VIEWBOX_MARGIN,
  LABEL_HEIGHT,
  LANE_HEIGHT,
  laneY,
  BUBBLE_RADIUS_PX,
  PX_PER_MINUTE_BASE,
  type LaidOutCommit,
} from "../graph/layout-graph";
import { clusterVisible, MIN_DOT_GAP_PX, type VisibleBubble, type VisibleDot } from "../graph/cluster-visible";
import { computeTimelineTicks } from "../graph/timeline-ticks";
import { computeSyncZones, type SyncZone } from "../graph/sync-zones";
import { computeBranchAttention } from "../graph/branch-attention";
import type { BranchSync } from "../scanner/git-log";
import type { GraphView } from "../graph/graph-view";
import { renderGraphFilter } from "./graph-filter";
import { formatCommitDate, formatRelativeTime, shortHash, truncate } from "../format";
import type { CommitGraph, CommitSide, FileTreeNode, GraphCommit, GraphLane, MergeRoute, RouteCommit, WorktreeInfo } from "../types";
import type { GithubStatusMap } from "../github/github-status";

type CiStatus = GithubStatusMap[string]["ciStatus"];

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
  /** Per-branch comparison with origin; omit to draw no sync shading. */
  branchSync?: BranchSync[];
  /** Which copy of the history the graph was built from. Defaults to "mine". */
  graphView?: GraphView;
  /** True when GitHub has a copy of the trunk, so choosing between views means something. */
  canSwitchGraphView?: boolean;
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
    graphView: data.graphView,
    canSwitchGraphView: data.canSwitchGraphView,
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
  onSelectGraphView?: (view: GraphView) => void;
}

const SVG_NS = "http://www.w3.org/2000/svg";

// Rough width of one character of a sync-zone label (9.5px bold monospace-ish caps plus spacing).
const SYNC_LABEL_CHAR_PX = 6.6;

// In-band wording says whose commits sit past the boundary; the chip says what to do about it.
//
// "Ahead"/"behind" compare a branch with its own origin branch, but a commit can already be on
// the other side under a different branch (a local `Josiah` branch can hold nearly everything
// origin/main is "ahead" by). When only some of the count is genuinely new, the wording says
// so instead of calling all of it "only on" one side.
function syncZoneLabel(zone: SyncZone): string {
  if (zone.state === "ahead") {
    const fresh = zone.aheadNew ?? zone.ahead;
    if (fresh === zone.ahead) return `↑ ${zone.ahead} ONLY ON YOUR MACHINE`;
    return fresh === 0
      ? `↑ ${zone.ahead} AHEAD OF ORIGIN · ALL ON OTHER GITHUB BRANCHES`
      : `↑ ${zone.ahead} AHEAD OF ORIGIN · ${fresh} NOT ON GITHUB`;
  }
  if (zone.state === "behind") {
    const fresh = zone.behindNew ?? zone.behind;
    if (fresh === zone.behind) return `↓ ${zone.behind} ONLY ON GITHUB`;
    // Split band: the part you already have is shaded and labelled on its own, so this band
    // speaks only for what is new.
    if (zone.baseAnchorHash && fresh > 0) return `↓ ${fresh} NEW TO YOUR MACHINE`;
    return fresh === 0
      ? `↓ ${zone.behind} BEHIND ORIGIN · ALL ON YOUR OTHER BRANCHES`
      : `↓ ${zone.behind} BEHIND ORIGIN · ${fresh} NEW TO YOUR MACHINE`;
  }
  if (zone.state === "diverged") return `↑${zone.ahead} YOURS · ↓${zone.behind} GITHUB’S`;
  // noUpstream: the branch NAME is not on GitHub. Its commits may still be there (merged into
  // main, or under another branch), so only a positive count is called missing.
  return zone.notOnGithub ? `${zone.notOnGithub} NOT ON GITHUB AT ALL` : "NOT ON GITHUB";
}

// A branch with no remote twin whose every commit is already on GitHub needs no action, so it
// gets a quiet chip and no shaded band.
function isFullyOnGithub(zone: SyncZone): boolean {
  return zone.state === "noUpstream" && zone.notOnGithub === 0;
}

// A commit on the way into main, exactly as git records it: its message, who made it and when.
function routeCommitText(commit: RouteCommit): string {
  const when = formatCommitDate(commit.authorDate);
  return `"${commit.message}" (${commit.authorName ? `${commit.authorName}, ${when}` : when})`;
}

/**
 * How a branch got into main, in plain words: the commit on main's own line it first entered at
 * (with its author and date and which main has it), and every merge it passed through to get there.
 * All of it comes straight from the commit history.
 */
function whereCommitLives(onMachine: boolean | undefined, onGithub: boolean | undefined): string {
  return onMachine && onGithub
    ? ", which is on your machine and on GitHub"
    : onGithub
      ? ", which is only on GitHub (you haven't pulled it)"
      : onMachine
        ? ", which is only on your machine (not pushed)"
        : "";
}

function describeMergeRoute(
  branchName: string,
  mainLabel: string,
  route: MergeRoute,
  mergedInto?: GraphLane["mergedInto"]
): string {
  const entry = route.entry;
  const entryWhere = whereCommitLives(entry.onYourMain, entry.onGithubMain);
  const joinStep = mergedInto ? route.steps.find((step) => step.hash === mergedInto.hash) : undefined;
  if (mergedInto && joinStep) {
    const joinWhere = whereCommitLives(joinStep.onMachine, joinStep.onGithub);
    const via = route.steps.length > 1 ? ` Route: ${route.steps.map(routeCommitText).join(" → ")} → entered.` : "";
    return (
      `${branchName} is in ${mainLabel}. It was merged into ${mergedInto.branchName} at ${routeCommitText(joinStep)}${joinWhere}. ` +
      `${mergedInto.branchName} then entered ${mainLabel} at ${routeCommitText(entry)}${entryWhere}.${via}`
    );
  }
  const via = route.steps.length > 0 ? ` Route: ${route.steps.map(routeCommitText).join(" → ")} → entered.` : "";
  return `${branchName} is in ${mainLabel}. It entered at ${routeCommitText(entry)}${entryWhere}.${via}`;
}

// Where a branch's merge marker and merge-back connector go: the merge into the branch it joined on
// its way to main when that merge is drawn, otherwise the commit where it entered main.
function mergePointHash(lane: GraphLane, drawn: Map<string, unknown>): string | null {
  return lane.mergedInto && drawn.has(lane.mergedInto.hash) ? lane.mergedInto.hash : lane.mergeCommitHash;
}

// Which main "not merged" means depends on the view: your main, GitHub's, or (in Compare) neither.
function unmergedPillText(trunkLabel: string | undefined): string {
  if (trunkLabel === "your main") return "NOT MERGED INTO YOUR MAIN";
  if (trunkLabel === "GitHub's main") return "NOT MERGED INTO GITHUB'S MAIN";
  return "NOT MERGED INTO MAIN";
}

// The one word at the right of a rail row: is this branch in sync with GitHub?
function laneSyncChip(
  lane: GraphLane,
  sync: BranchSync | undefined
): { text: string; cls: string; words: string } | null {
  if (lane.onMachine && !lane.onGithub) {
    // The branch NAME isn't on GitHub, but if every commit is (merged into main, say) nothing is
    // at risk, so don't raise an alarm.
    if (sync?.state === "noUpstream" && sync.notOnGithub === 0) {
      return {
        text: "ALL ON GITHUB",
        cls: "allongithub",
        words: "no branch of this name on GitHub, but all its commits are",
      };
    }
    return { text: "LOCAL ONLY", cls: "localonly", words: "only on your machine, not on GitHub" };
  }
  if (!lane.onMachine && lane.onGithub) {
    return { text: "GITHUB ONLY", cls: "githubonly", words: "only on GitHub, not on your machine" };
  }
  if (sync?.state === "ahead") {
    const fresh = sync.aheadNew !== undefined && sync.aheadNew !== sync.ahead ? ` (${sync.aheadNew} not on GitHub at all)` : "";
    return { text: `↑${sync.ahead} AHEAD`, cls: "ahead", words: `${sync.ahead} to push${fresh}` };
  }
  if (sync?.state === "behind") {
    const fresh = sync.behindNew !== undefined && sync.behindNew !== sync.behind ? ` (${sync.behindNew} new to your machine)` : "";
    return { text: `↓${sync.behind} BEHIND`, cls: "behind", words: `${sync.behind} to pull${fresh}` };
  }
  if (sync?.state === "diverged") {
    return { text: "⇅ DIVERGED", cls: "diverged", words: `${sync.ahead} to push, ${sync.behind} to pull` };
  }
  if (lane.pointersDiffer) return { text: "DIFFERS", cls: "differs", words: "your copy and GitHub's are on different commits" };
  if (lane.onMachine && lane.onGithub) return { text: "SYNCED", cls: "synced", words: "in sync with GitHub" };
  return null;
}

/** What hovering a commit says: its message, then who wrote it when git knows. */
function commitHoverText(commit: { message: string; authorName?: string }): string {
  return commit.authorName ? `${commit.message} · ${commit.authorName}` : commit.message;
}

/** "Josh May 3, jjcrouch07 1": authors of a group of commits, busiest first (ties keep first-seen order). */
function authorSummary(commits: { authorName?: string }[]): string {
  const counts = new Map<string, number>();
  for (const c of commits) if (c.authorName) counts.set(c.authorName, (counts.get(c.authorName) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name} ${n}`).join(", ");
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
  function focusLaneConnectors(laneIndex: number, on: boolean): void {
    svg.querySelectorAll(`[data-lane='${laneIndex}']`).forEach((el) => el.classList.toggle("cd-connector-focus", on));
  }
  function attachTooltip(el: Element, text: string): void {
    el.addEventListener("mouseenter", (event) => showTooltip(event as MouseEvent, text));
    el.addEventListener("mousemove", (event) => showTooltip(event as MouseEvent, text));
    el.addEventListener("mouseleave", hideTooltip);
  }

  // Lists every commit in a clicked capsule so the user can jump straight to one without
  // zooming in manually first. Positioned the same way as the tooltip above.
  const clusterPopup = document.createElement("div");
  clusterPopup.className = "cd-cluster-popup";
  setHidden(clusterPopup, true);
  container.appendChild(clusterPopup);

  function hideClusterPopup(): void {
    setHidden(clusterPopup, true);
  }

  function showClusterPopup(event: MouseEvent, commits: GraphCommit[]): void {
    clusterPopup.innerHTML = "";
    for (const commit of commits) {
      const row = document.createElement("div");
      row.className = "cd-cluster-popup-row";
      row.dataset.hash = commit.hash;
      const hashEl = document.createElement("span");
      hashEl.className = "cd-cluster-popup-hash";
      hashEl.textContent = shortHash(commit.hash);
      const msgEl = document.createElement("span");
      msgEl.textContent = commit.message;
      row.append(hashEl, msgEl);
      if (commit.authorName) {
        const authorEl = document.createElement("span");
        authorEl.className = "cd-cluster-popup-author";
        authorEl.textContent = commit.authorName;
        row.appendChild(authorEl);
      }
      row.addEventListener("click", () => {
        hideClusterPopup();
        jumpToCommitHash(commit.hash);
      });
      clusterPopup.appendChild(row);
    }
    setHidden(clusterPopup, false);
    const rect = container.getBoundingClientRect();
    clusterPopup.style.left = `${event.clientX - rect.left + 10}px`;
    clusterPopup.style.top = `${event.clientY - rect.top + 10}px`;
  }

  // Attached once per container, guarded by this flag on the DOM node itself — `container`
  // persists across repeated renderRepoDetail calls (only its children are torn down each time),
  // so an unguarded addEventListener here would register a new closure on every re-render.
  // The listeners outlive any one render, so they must reach the CURRENT popup, not the one the
  // render that first wired them created (that one is gone after the next re-render).
  const wiredContainer = container as HTMLElement & {
    _cdClusterPopupWired?: boolean;
    _cdClusterPopup?: { popup: HTMLElement; hide: () => void };
  };
  wiredContainer._cdClusterPopup = { popup: clusterPopup, hide: hideClusterPopup };
  if (!wiredContainer._cdClusterPopupWired) {
    wiredContainer._cdClusterPopupWired = true;
    container.addEventListener("mousedown", (event) => {
      const current = wiredContainer._cdClusterPopup;
      if (!current || current.popup.hidden) return;
      if (current.popup.contains(event.target as Node)) return;
      current.hide();
    });
    container.addEventListener("keydown", (event) => {
      if (event.key === "Escape") wiredContainer._cdClusterPopup?.hide();
    });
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

  const syncZones = computeSyncZones(data.graph, data.branchSync ?? []);

  // Which branches are waiting to be merged into the trunk, and which have work that isn't on
  // GitHub. Shown three ways: a banner above the graph (names), a status line on each branch's
  // rail row, and a colored bar on that row.
  const attention = computeBranchAttention(data.graph, data.branchSync ?? []);
  const syncByName = new Map((data.branchSync ?? []).map((s) => [s.name, s]));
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
      addLine("cd-attention-unmerged", `Not merged into ${data.graph.trunkLabel ?? "main"}`, unmergedLanes.map((l) => l.branchName));
    }
    graphContainer.appendChild(bar);
  }

  // A branch's color follows its name (colorSlot), so it stays put when the view changes; a graph
  // built without slots falls back to the lane's position.
  const slotByLane = new Map(data.graph.lanes.map((l) => [l.index, l.colorSlot ?? l.index]));
  const laneSlot = (laneIndex: number): number => slotByLane.get(laneIndex) ?? laneIndex;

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

  // Which copy of the history to draw. Only offered when GitHub has a copy of the trunk;
  // otherwise there is nothing to switch to.
  const graphView: GraphView = data.graphView ?? "mine";
  if (data.canSwitchGraphView) {
    const viewSwitch = document.createElement("div");
    viewSwitch.className = "cd-view-switch";
    viewSwitch.setAttribute("role", "group");
    viewSwitch.setAttribute("aria-label", "Which graph to show");
    const choices: [GraphView, string][] = [
      ["mine", "My machine"],
      ["gh", "GitHub"],
      ["compare", "Compare"],
    ];
    for (const [view, label] of choices) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `cd-view-${view === "gh" ? "gh" : view}`;
      button.textContent = label;
      button.setAttribute("aria-pressed", String(view === graphView));
      button.addEventListener("click", () => callbacks.onSelectGraphView?.(view));
      viewSwitch.appendChild(button);
    }
    zoomBar.appendChild(viewSwitch);
  }
  graphContainer.appendChild(zoomBar);

  // Hollow / ringed styling only means something when both copies are drawn together.
  function sideClassFor(side: CommitSide | undefined): string {
    if (graphView !== "compare") return "";
    return side === "github" ? " cd-side-github" : side === "local" ? " cd-side-local" : "";
  }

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
  graphContainer.appendChild(graphCanvas);

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "cd-graph-svg");
  const layout = layoutTimeline(data.graph, data.now);

  const NODE_RADIUS = 6;
  const BUBBLE_RADIUS = BUBBLE_RADIUS_PX;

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

  // Branch name rail: a column at the left of the drawing, one row per lane, so names never sit
  // on top of the graph. The time axis starts to its right. Without lanes there is no rail and
  // the left margin stays the plain edge padding.
  const RAIL_NAME_MAX_CHARS = 30;
  const RAIL_CHAR_PX = 7;
  const RAIL_SYNC_PX = 96; // the sync word at the right of each row ("GITHUB ONLY" is the longest)
  const RAIL_STATUS_CHAR_PX = 6.4;
  const longestStatus = Math.max(
    0,
    ...data.graph.lanes.flatMap((l) => {
      const a = attention.get(l.index);
      return [a?.unmerged ? unmergedPillText(data.graph.trunkLabel).length : 0, a?.unpublished?.text.length ?? 0];
    })
  );
  const railWidth =
    data.graph.lanes.length > 0
      ? Math.ceil(
          Math.max(
            22 +
              Math.max(...data.graph.lanes.map((l) => Math.min(l.branchName.length, RAIL_NAME_MAX_CHARS))) *
                RAIL_CHAR_PX +
              RAIL_SYNC_PX,
            22 + longestStatus * RAIL_STATUS_CHAR_PX + 16
          )
        )
      : 0;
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
    const deltaPx = event.clientX - dragStartClientX;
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

    const laneCommits = layout.commits.filter((c) => c.lane === target.lane); // already x-ascending
    const idx = laneCommits.findIndex((c) => c.hash === hash);
    const gapsMinutes: number[] = [];
    if (idx > 0) gapsMinutes.push(target.x - laneCommits[idx - 1].x);
    if (idx < laneCommits.length - 1) gapsMinutes.push(laneCommits[idx + 1].x - target.x);
    const minGapMinutes = gapsMinutes.length ? Math.min(...gapsMinutes) : Infinity;

    let widthMs: number;
    if (!Number.isFinite(minGapMinutes) || minGapMinutes <= 0) {
      widthMs = MIN_VISIBLE_RANGE_MS;
    } else {
      // Invert clusterVisible's merge condition (screenGapPx = gapMinutes * pxPerMinute < MIN_DOT_GAP_PX)
      // for a pxPerMinute that clears it, with a small safety margin against floating-point equality
      // at the exact threshold.
      const SAFETY_FACTOR = 1.1;
      const requiredPxPerMinute = (MIN_DOT_GAP_PX / minGapMinutes) * SAFETY_FACTOR;
      widthMs = Math.max(MIN_VISIBLE_RANGE_MS, (currentEffectiveWidth() / requiredPxPerMinute) * 60000);
    }

    setVisibleRange(targetMs - widthMs / 2, targetMs + widthMs / 2);
    flashCommitAtHash(hash);
  }

  // Draws the jump-flash ring on an already-visible commit. Shared by jumpToCommitHash (which
  // first zooms tight enough to isolate it) and panToCommitHash (which doesn't change zoom at
  // all) — both end with the same "confirm it landed" flash once the commit is on screen.
  function flashCommitAtHash(hash: string): void {
    const effectiveWidth = currentEffectiveWidth();
    const rangeMinutes = (visibleEndMs - visibleStartMs) / 60000;
    const pxPerMinute = rangeMinutes > 0 ? effectiveWidth / rangeMinutes : effectiveWidth;
    const resolved = clusterVisible(layout, pxPerMinute, visibleStartMs, visibleEndMs).find(
      (n) => n.kind === "dot" && n.hash === hash
    ) as VisibleDot | undefined;
    if (!resolved) return;

    // Same screen-space transform renderGraphContent uses — the flash is drawn after
    // setVisibleRange's own render already redrew the SVG in screen coordinates.
    const visibleStartLayoutX = ((visibleStartMs - layout.epochStartMs) / 60000) * PX_PER_MINUTE_BASE;
    const screenScale = PX_PER_MINUTE_BASE > 0 ? pxPerMinute / PX_PER_MINUTE_BASE : 0;
    const flashX = (resolved.x - visibleStartLayoutX) * screenScale + graphLeftPx;

    const flash = document.createElementNS(SVG_NS, "circle");
    flash.setAttribute("cx", String(flashX));
    flash.setAttribute("cy", String(resolved.y));
    flash.setAttribute("r", String(NODE_RADIUS));
    flash.setAttribute("class", "cd-node-jump-flash");
    flash.addEventListener("animationend", () => flash.remove());
    svg.appendChild(flash);
  }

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

  function drawEdge(
    from: { px: number; py: number },
    to: { px: number; py: number },
    className: string
  ): void {
    const line = document.createElementNS(SVG_NS, "line");
    line.setAttribute("class", className);
    line.setAttribute("x1", String(from.px));
    line.setAttribute("y1", String(from.py));
    line.setAttribute("x2", String(to.px));
    line.setAttribute("y2", String(to.py));
    svg.appendChild(line);
  }

  // curved connector for edges that cross lanes (branch-off, merge-back) —
  // a straight line reads fine within a lane, but jars when it also jumps
  // vertically, so those get an S-curve instead
  // A minimum horizontal reach for each control point, so a curve whose endpoints are close
  // together in time (but on different lanes, so still far apart vertically) doesn't collapse
  // toward a sharp near-vertical kink — a branch made seconds after its branch point is a normal,
  // real case once position is purely time-based, not an edge case to leave looking broken.
  const MIN_CURVE_REACH_PX = 24;

  function drawCurve(
    from: { px: number; py: number },
    to: { px: number; py: number },
    className: string
  ): SVGPathElement {
    const path = document.createElementNS(SVG_NS, "path");
    const dx = to.px - from.px;
    const dy = to.py - from.py;
    // Reach should widen for a large vertical gap too, not just a large horizontal one — a small
    // dx with a big dy otherwise squeezes that vertical gap into a narrow S and kinks it into a
    // tight hook. But reach must never exceed half of |dx|: c1 sits `reach` in from `from` and c2
    // sits `reach` in from `to`, and if `reach` is more than half their horizontal distance, c1
    // ends up PAST c2 in the direction of travel — the curve overshoots forward, doubles back
    // past its own start, and self-intersects into a loop, which is worse than a kink. Callers
    // that control the endpoint placement (e.g. an off-screen stub) should grow dx itself to stay
    // ahead of this cap, rather than relying on reach alone to smooth things out.
    const desiredReach = Math.max(MIN_CURVE_REACH_PX, Math.abs(dy) / 2);
    // Below a couple of screen px, `from` and `to` are visually the same point (e.g. a 30-second
    // gap at full-history zoom) — any reach just draws a small decorative loop around that single
    // spot, which is indistinguishable from a smooth curve since there's no separated position for
    // it to visibly overshoot past. Once dx is large enough to read as two distinct positions,
    // though, letting reach exceed half of it draws a curve that overshoots one endpoint, doubles
    // back past it, and only then reaches the other — a visible, broken-looking loop.
    const DX_VISUALLY_DISTINCT_PX = 2;
    const reach = Math.abs(dx) > DX_VISUALLY_DISTINCT_PX ? Math.min(desiredReach, Math.abs(dx) / 2) : desiredReach;
    const direction = dx >= 0 ? 1 : -1;
    const c1x = from.px + direction * reach;
    const c2x = to.px - direction * reach;
    path.setAttribute(
      "d",
      `M ${from.px} ${from.py} C ${c1x} ${from.py}, ${c2x} ${to.py}, ${to.px} ${to.py}`
    );
    path.setAttribute("class", className);
    svg.appendChild(path);
    return path;
  }

  // Resolves any commit hash to a single real point: its own dot position, or its cluster's
  // bubble center if it's currently hidden inside one — whichever clusterVisible() produced for
  // this render. There is only one real layout now, so there is no second blended anchor for a
  // hash to disagree with.
  function resolvePoint(
    hash: string,
    pointsByHash: Map<string, { px: number; py: number }>
  ): { px: number; py: number } | undefined {
    return pointsByHash.get(hash);
  }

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

    // The viewBox's x-axis is real screen pixels (0..containerWidth), not "minutes" — layout x
    // values (from layoutTimeline/clusterVisible) are in minute-scaled layout units and must be
    // converted before use, or the browser's default preserveAspectRatio scales the whole drawing
    // down to fit thousands of "minute" units into ~800px, shrinking every node/label to near-
    // invisible. This also keeps the transform correct if PX_PER_MINUTE_BASE is ever retuned.
    const visibleStartLayoutX = ((visibleStartMs - layout.epochStartMs) / 60000) * PX_PER_MINUTE_BASE;
    const screenScale = PX_PER_MINUTE_BASE > 0 ? pxPerMinute / PX_PER_MINUTE_BASE : 0;
    function screenXFromLayoutX(layoutX: number): number {
      return (layoutX - visibleStartLayoutX) * screenScale + graphLeftPx;
    }

    const minX = 0;
    const maxX = containerWidth;
    const rawLaneYs = layout.commits.map((c) => c.y);
    const rawMinLaneY = rawLaneYs.length ? Math.min(...rawLaneYs) : 0;
    const rawMaxLaneY = rawLaneYs.length ? Math.max(...rawLaneYs) : 0;
    const rawLaneSpread = rawMaxLaneY - rawMinLaneY;
    const laneYPivot = (rawMinLaneY + rawMaxLaneY) / 2;

    // Vertical scrolling isn't really usable in practice — the svg's own wheel handler below
    // claims every wheel/trackpad gesture over it, horizontal or vertical, for time-panning, and
    // the scrollbar (the only remaining way down) is easy to miss. Rather than let a many-branch
    // repo's lanes run past the available height, compress the spacing BETWEEN them (around their
    // own vertical midpoint) just enough that the full set always fits — never stretched apart,
    // only ever squeezed together when the natural spread wouldn't fit. availableHeight is 0
    // outside a real layout (e.g. tests), which correctly means "no constraint, use the natural
    // spread" instead of collapsing everything to a point.
    // More room above the top lane (its tip flag stands above the node) and less below the bottom
    // one: the same total, moved from the bottom to the top.
    const TOP_MARGIN_PX = VIEWBOX_MARGIN + 40;
    const BOTTOM_MARGIN_PX = Math.max(VIEWBOX_MARGIN - 20, 0);
    const fixedVerticalChrome = TOP_MARGIN_PX + BOTTOM_MARGIN_PX + LABEL_HEIGHT + RULER_HEIGHT;
    const availableHeight = currentContainerHeight();
    const desiredLaneSpread =
      availableHeight > 0 ? Math.max(availableHeight - fixedVerticalChrome, 0) : rawLaneSpread;
    // Never squeeze rows closer than a readable gap (a row can carry two lines of status): past
    // that the graph scrolls rather than the rows running into each other.
    const MIN_ROW_SPACING_PX = 40;
    const minVerticalScale = MIN_ROW_SPACING_PX / LANE_HEIGHT;
    const verticalScale =
      rawLaneSpread > 0 ? Math.max(minVerticalScale, Math.min(1, desiredLaneSpread / rawLaneSpread)) : 1;
    function screenYFromLaneY(y: number): number {
      return laneYPivot + (y - laneYPivot) * verticalScale;
    }

    const minY = laneYPivot + (rawMinLaneY - laneYPivot) * verticalScale - TOP_MARGIN_PX;
    const maxY = laneYPivot + (rawMaxLaneY - laneYPivot) * verticalScale + BOTTOM_MARGIN_PX + LABEL_HEIGHT;
    const naturalTotalHeight = maxY - minY + RULER_HEIGHT;
    // .cd-graph itself always fills the view (a prior fix), but that only stretches the CSS box —
    // left alone, a sparse graph would still just sit in a short svg with dead padding below it.
    // Stretching the svg's own height to match whenever the box has more room than the content
    // needs makes the drawing itself fill that space; a many-lane graph that still doesn't fit
    // even after the compression above is unaffected (Math.max keeps it at its natural, larger
    // height) — at that point there's no further room to squeeze without the lanes overlapping.
    const totalHeight = Math.max(naturalTotalHeight, availableHeight);

    svg.setAttribute("viewBox", `${minX} ${minY} ${maxX - minX} ${totalHeight}`);
    svg.setAttribute("width", String(containerWidth));
    svg.setAttribute("height", String(totalHeight));

    while (svg.firstChild) svg.removeChild(svg.firstChild);

    // Sync-band words are collected here and drawn after the commits, so a capsule or flag never
    // sits on top of them.
    const deferredSyncLabels: SVGElement[] = [];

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

    // Sync shading: for each out-of-sync lane, a band one lane tall from its sync point to the
    // right edge, so the background changes shade where local and GitHub stop agreeing. Drawn
    // before the gridlines, edges and nodes (SVG paints in DOM order) so everything else sits
    // on top of it. Band height follows the vertical compression, so it stays exactly one lane
    // tall however tightly the lanes are squeezed.
    if (syncZones.length > 0) {
      const defs = document.createElementNS(SVG_NS, "defs");
      const hatch = document.createElementNS(SVG_NS, "pattern");
      hatch.setAttribute("id", "cd-sync-hatch");
      hatch.setAttribute("width", "7");
      hatch.setAttribute("height", "7");
      hatch.setAttribute("patternUnits", "userSpaceOnUse");
      hatch.setAttribute("patternTransform", "rotate(45)");
      const hatchLine = document.createElementNS(SVG_NS, "line");
      hatchLine.setAttribute("class", "cd-sync-hatch-line");
      hatchLine.setAttribute("x1", "0");
      hatchLine.setAttribute("y1", "0");
      hatchLine.setAttribute("x2", "0");
      hatchLine.setAttribute("y2", "7");
      hatch.appendChild(hatchLine);
      defs.appendChild(hatch);
      svg.appendChild(defs);

      const laidOutByHash = new Map(layout.commits.map((c) => [c.hash, c]));
      // Inset each band a little from its lane's edges: neighbouring lanes' bands would
      // otherwise touch and read as one block when both are out of sync.
      const SYNC_BAND_GAP_PX = 2;
      const bandHeight = Math.max(LANE_HEIGHT * verticalScale - SYNC_BAND_GAP_PX * 2, 1);
      for (const zone of syncZones) {
        const quiet = isFullyOnGithub(zone);
        const anchor = zone.anchorHash ? laidOutByHash.get(zone.anchorHash) : undefined;
        if (!anchor) continue;
        const zoneX = Math.max(screenXFromLayoutX(anchor.x) + NODE_RADIUS + 4, minX);
        // A branch that has merged back stops at its own last commit; the rest run to the present.
        const endAt = zone.endHash ? laidOutByHash.get(zone.endHash) : undefined;
        const zoneRight = endAt ? Math.min(screenXFromLayoutX(endAt.x) + NODE_RADIUS + 4, maxX) : maxX;
        if (zoneX >= zoneRight) continue;
        const bandTop = screenYFromLaneY(laneY(zone.laneIndex)) - bandHeight / 2;

        // Quiet and merged-back lanes get a faint background strip and nothing else: no boundary
        // line, no words on the band (they are in its tooltip), so a graph full of branches stays
        // calm. A name that is not on GitHub but whose every commit is stays hatched, not orange.
        // Nothing to pull from a branch whose newest commits you already hold gets the neutral
        // "already yours" shade instead of orange.
        if (quiet || zone.endHash !== undefined) {
          const heldAll = zone.state === "behind" && zone.behindNew === 0;
          const faint = document.createElementNS(SVG_NS, "rect");
          faint.setAttribute(
            "class",
            quiet
              ? "cd-sync-quiet-band"
              : heldAll
                ? "cd-sync-held cd-sync-faint"
                : `cd-sync-zone cd-sync-${zone.state} cd-sync-faint`
          );
          faint.setAttribute("x", String(zoneX));
          faint.setAttribute("y", String(bandTop));
          faint.setAttribute("width", String(zoneRight - zoneX));
          faint.setAttribute("height", String(bandHeight));
          attachTooltip(
            faint,
            quiet ? "no branch by this name on github, but every commit is there" : syncZoneLabel(zone).toLowerCase()
          );
          svg.appendChild(faint);
          continue;
        }

        // Commits GitHub has that this machine already has under another branch: a darker,
        // neutral stretch from the merge-base up to where the new commits begin.
        const heldCount = zone.state === "behind" && zone.behindNew !== undefined ? zone.behind - zone.behindNew : 0;
        const baseAnchor = zone.baseAnchorHash ? laidOutByHash.get(zone.baseAnchorHash) : undefined;
        if (baseAnchor && heldCount > 0) {
          const heldX = Math.max(screenXFromLayoutX(baseAnchor.x) + NODE_RADIUS + 4, minX);
          if (zoneX > heldX) {
            const heldRect = document.createElementNS(SVG_NS, "rect");
            heldRect.setAttribute("class", "cd-sync-held");
            heldRect.setAttribute("x", String(heldX));
            heldRect.setAttribute("y", String(bandTop));
            heldRect.setAttribute("width", String(zoneX - heldX));
            heldRect.setAttribute("height", String(bandHeight));
            const heldText = `${heldCount} ALREADY ON YOUR OTHER BRANCHES`;
            attachTooltip(heldRect, heldText.toLowerCase());
            svg.appendChild(heldRect);
            // Only print the words when they fit; the tooltip carries them otherwise.
            if (heldX + 8 + heldText.length * SYNC_LABEL_CHAR_PX <= zoneX) {
              const heldLabel = document.createElementNS(SVG_NS, "text");
              heldLabel.setAttribute("class", "cd-sync-label cd-sync-held-label");
              heldLabel.setAttribute("x", String(heldX + 8));
              heldLabel.setAttribute("y", String(bandTop + Math.min(13, bandHeight / 2)));
              heldLabel.textContent = heldText;
              deferredSyncLabels.push(heldLabel);
            }
          }
        }

        const rect = document.createElementNS(SVG_NS, "rect");
        rect.setAttribute("class", `cd-sync-zone cd-sync-${zone.state}`);
        rect.setAttribute("x", String(zoneX));
        rect.setAttribute("y", String(bandTop));
        rect.setAttribute("width", String(maxX - zoneX));
        rect.setAttribute("height", String(bandHeight));
        svg.appendChild(rect);

        const boundary = document.createElementNS(SVG_NS, "line");
        boundary.setAttribute("class", `cd-sync-boundary cd-sync-${zone.state}`);
        boundary.setAttribute("x1", String(zoneX));
        boundary.setAttribute("x2", String(zoneX));
        boundary.setAttribute("y1", String(bandTop));
        boundary.setAttribute("y2", String(bandTop + bandHeight));
        svg.appendChild(boundary);

        const zoneLabel = document.createElementNS(SVG_NS, "text");
        zoneLabel.setAttribute("class", `cd-sync-label cd-sync-${zone.state}`);
        const labelText = syncZoneLabel(zone);
        // A boundary close to the right edge leaves no room to read the label rightward from
        // it, so flip it to end at the edge instead of being clipped.
        const labelFits = zoneX + 8 + labelText.length * SYNC_LABEL_CHAR_PX <= maxX;
        zoneLabel.setAttribute("x", String(labelFits ? zoneX + 8 : maxX - 8));
        if (!labelFits) zoneLabel.setAttribute("text-anchor", "end");
        zoneLabel.setAttribute("y", String(bandTop + Math.min(13, bandHeight / 2)));
        zoneLabel.textContent = labelText;
        deferredSyncLabels.push(zoneLabel);
      }
    }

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

    const graphCommitsByHash = new Map(data.graph.commits.map((c) => [c.hash, c]));
    const visibleNodes = clusterVisible(layout, pxPerMinute, visibleStartMs, visibleEndMs);

    if (visibleNodes.length === 0) {
      setHidden(navArrowLeft, !findNearestOutsideView("prev"));
      setHidden(navArrowRight, !findNearestOutsideView("next"));
    } else {
      setHidden(navArrowLeft, true);
      setHidden(navArrowRight, true);
    }

    const pointsByHash = new Map<string, { px: number; py: number }>();
    for (const node of visibleNodes) {
      if (node.kind === "dot") {
        pointsByHash.set(node.hash, { px: screenXFromLayoutX(node.x), py: screenYFromLaneY(node.y) });
      } else {
        const screenCenterX = screenXFromLayoutX(node.centerX);
        for (const hash of node.hashes) pointsByHash.set(hash, { px: screenCenterX, py: screenYFromLaneY(node.y) });
      }
    }

    const layoutCommitsByHash = new Map(layout.commits.map((c) => [c.hash, c]));
    // Resolves a hash to a drawable point even when it's off-screen (unlike pointsByHash, which
    // only covers what clusterVisible decided to actually render) — an edge whose target has
    // panned out of view should still point toward its real position and get clipped by the SVG's
    // own viewBox, not vanish outright.
    // An off-screen commit's real position can be arbitrarily far away (years, at typical zoom) —
    // clamping keeps the stub a bounded distance past the viewport edge instead of the literal
    // real gap. A curve whose control points scale proportionally to the real distance is mostly
    // a flat near-horizontal line for its entire visible portion, since the S-curve's actual bend
    // happens far off-canvas; clamping keeps every off-screen stub a compact, natural-looking arc.
    const OFFSCREEN_STUB_MARGIN_PX = 60;
    function resolveAnyPoint(hash: string): { px: number; py: number } | undefined {
      const visible = pointsByHash.get(hash);
      if (visible) return visible;
      const commit = layoutCommitsByHash.get(hash);
      if (!commit) return undefined;
      const realPx = screenXFromLayoutX(commit.x);
      const clampedPx = Math.min(
        Math.max(realPx, -OFFSCREEN_STUB_MARGIN_PX),
        containerWidth + OFFSCREEN_STUB_MARGIN_PX
      );
      return { px: clampedPx, py: screenYFromLaneY(commit.y) };
    }

    const visibleCommitNodes: (GraphCommit & { px: number; py: number })[] = [];
    for (const node of visibleNodes) {
      if (node.kind !== "dot") continue;
      const raw = graphCommitsByHash.get(node.hash);
      if (!raw) continue;
      visibleCommitNodes.push({ ...raw, px: screenXFromLayoutX(node.x), py: screenYFromLaneY(node.y) });
    }
    const visibleCapsules = visibleNodes
      .filter((n): n is VisibleBubble => n.kind === "bubble")
      .map((n) => ({ hashes: n.hashes, centerX: screenXFromLayoutX(n.centerX), y: screenYFromLaneY(n.y), count: n.count }));

    function ciGlyphFor(ciStatus: string): string {
      return ciStatus === "passing" ? "✓" : ciStatus === "failing" ? "✗" : "◐";
    }

    function appendSvgText(className: string, x: number, y: number, text: string): void {
      const element = document.createElementNS(SVG_NS, "text");
      element.setAttribute("class", className);
      element.setAttribute("x", String(x));
      element.setAttribute("y", String(y));
      element.setAttribute("text-anchor", "middle");
      element.textContent = text;
      svg.appendChild(element);
    }

    // VisibleBubble carries no lane field — every member shares a lane (clustering runs per
    // lane), so the first member's lane is the capsule's lane.
    function laneOf(capsule: { hashes: string[] }): number {
      return graphCommitsByHash.get(capsule.hashes[0])!.lane;
    }

    // earliestHash/latestHash track a capsule's boundary real commits (hashes is chronological,
    // set by clusterVisible) so an off-screen neighbor can be found for the visible boundary
    // items below — a plain commit's own hash is both its earliest and latest.
    type LaneItem = {
      hash: string;
      kind: "commit" | "capsule";
      px: number;
      py: number;
      earliestHash: string;
      latestHash: string;
    };
    const byLane = new Map<number, LaneItem[]>();
    for (const node of visibleCommitNodes) {
      const lane = node.lane;
      if (!byLane.has(lane)) byLane.set(lane, []);
      byLane.get(lane)!.push({ hash: node.hash, kind: "commit", px: node.px, py: node.py, earliestHash: node.hash, latestHash: node.hash });
    }
    for (const capsule of visibleCapsules) {
      const lane = laneOf(capsule);
      if (!byLane.has(lane)) byLane.set(lane, []);
      byLane.get(lane)!.push({
        hash: capsule.hashes.join(","),
        kind: "capsule",
        px: capsule.centerX,
        py: capsule.y,
        earliestHash: capsule.hashes[0],
        latestHash: capsule.hashes[capsule.hashes.length - 1],
      });
    }
    for (const laneItems of byLane.values()) laneItems.sort((a, b) => a.px - b.px);

    // edges within each lane, oldest to newest — capsules now resolve to a single center point
    for (const [laneIndex, laneItems] of byLane) {
      for (let i = 1; i < laneItems.length; i++) {
        const from = laneItems[i - 1];
        const to = laneItems[i];
        drawEdge({ px: from.px, py: from.py }, { px: to.px, py: to.py }, `cd-edge cd-lane-${laneSlot(laneIndex)}`);
      }
    }

    // An edge to an off-screen neighbor: find the visible boundary item's real predecessor/
    // successor in the full lane (not just what's currently rendered) and draw a stub toward its
    // real — possibly off-screen — position. The SVG clips anything outside its viewBox, so this
    // draws as a line running to the edge instead of vanishing outright when panned past.
    for (const [laneIndex, laneItems] of byLane) {
      if (laneItems.length === 0) continue;
      const laneCommits = layout.commits.filter((c) => c.lane === laneIndex); // x-ascending
      const first = laneItems[0];
      const firstRealIndex = laneCommits.findIndex((c) => c.hash === first.earliestHash);
      if (firstRealIndex > 0) {
        const predecessor = resolveAnyPoint(laneCommits[firstRealIndex - 1].hash);
        if (predecessor) drawEdge(predecessor, { px: first.px, py: first.py }, `cd-edge cd-lane-${laneSlot(laneIndex)}`);
      }
      const last = laneItems[laneItems.length - 1];
      const lastRealIndex = laneCommits.findIndex((c) => c.hash === last.latestHash);
      if (lastRealIndex !== -1 && lastRealIndex < laneCommits.length - 1) {
        const successor = resolveAnyPoint(laneCommits[lastRealIndex + 1].hash);
        if (successor) drawEdge({ px: last.px, py: last.py }, successor, `cd-edge cd-lane-${laneSlot(laneIndex)}`);
      }
    }

    // A lane with NO visible dot at all (zoomed into a stretch of time where this lane happens to
    // have no commits, but has them both before and after) got no edge whatsoever above — every
    // pass so far starts from byLane, which only has entries for lanes with at least one visible
    // node. If a real commit on this lane sits off-screen to the left and the very next one sits
    // off-screen to the right, with the whole visible window falling in the gap between them, the
    // connecting line should still cross the screen (same "a line shouldn't vanish just because
    // you panned past its endpoints" principle as the off-screen stubs above) — find that single
    // bracketing pair and draw it directly, bypassing byLane entirely.
    for (const lane of data.graph.lanes) {
      const laneItems = byLane.get(lane.index);
      if (laneItems && laneItems.length > 0) continue; // already handled above
      const laneCommits = layout.commits.filter((c) => c.lane === lane.index); // x-ascending
      for (let i = 0; i < laneCommits.length - 1; i++) {
        const aPx = screenXFromLayoutX(laneCommits[i].x);
        const bPx = screenXFromLayoutX(laneCommits[i + 1].x);
        if (aPx <= 0 && bPx >= containerWidth) {
          const a = resolveAnyPoint(laneCommits[i].hash);
          const b = resolveAnyPoint(laneCommits[i + 1].hash);
          if (a && b) drawEdge(a, b, `cd-edge cd-lane-${laneSlot(lane.index)}`);
          break; // only one gap can bracket the whole visible window
        }
      }
    }

    // A branch-off/merge-back connector always draws as a curve, whether or not either end is
    // currently on-screen — a deliberate, consistent look rather than switching shape as you pan.
    // resolveAnyPoint already bounds an off-screen point to a stand-in near the viewport edge
    // (not the literal, possibly huge, real distance), and drawCurve's reach is capped at half the
    // real horizontal distance between the two draw points once that distance reads as visually
    // distinct — together these keep the curve from dominating the viewport, kinking sharply, or
    // self-intersecting into a loop, the same guarantees the straight-line fallback used to exist
    // for, so there's no longer a reason to switch shape based on visibility.
    function drawLaneConnector(
      hash: string,
      anchor: { px: number; py: number },
      curveClassName: string,
      curveFrom: "anchor-to-other" | "other-to-anchor",
      laneIndex: number
    ): void {
      const resolved = resolveAnyPoint(hash);
      if (!resolved) return;
      const from = curveFrom === "anchor-to-other" ? anchor : resolved;
      const to = curveFrom === "anchor-to-other" ? resolved : anchor;
      // Connectors are faint until their branch is hovered in the rail (see focusLaneConnectors).
      drawCurve(from, to, curveClassName).setAttribute("data-lane", String(laneIndex));
    }

    // branch-off and merge-back edges connecting a lane to its parent lane. These represent a
    // single, fixed real event (where this lane actually forked off, or actually merged back) —
    // never "whatever the leftmost/rightmost currently-visible item happens to be," which would
    // redraw a brand new stub hanging off a different node every time you pan past one. The
    // anchor is always the lane's one true first/last commit, resolved via resolveAnyPoint —
    // exactly like the lane-internal off-screen stubs above — so the connector stays correctly
    // attached and still draws as a stub toward the real position even when that true boundary
    // commit (or the branch point itself) is currently off-screen, rather than vanishing outright.
    for (const lane of data.graph.lanes) {
      if (lane.index === 0) continue;
      const laneCommits = layout.commits.filter((c) => c.lane === lane.index); // x-ascending
      if (laneCommits.length === 0) continue;

      if (lane.branchPointHash) {
        const trueFirst = resolveAnyPoint(laneCommits[0].hash);
        if (trueFirst) {
          drawLaneConnector(
            lane.branchPointHash,
            trueFirst,
            `cd-branch-edge cd-lane-${laneSlot(lane.index)}`,
            "other-to-anchor",
            lane.index
          );
        }
      }
      const mergePoint = mergePointHash(lane, graphCommitsByHash);
      if (lane.merged && mergePoint) {
        const trueLast = resolveAnyPoint(laneCommits[laneCommits.length - 1].hash);
        if (trueLast) {
          drawLaneConnector(
            mergePoint,
            trueLast,
            `cd-merge-edge cd-lane-${laneSlot(lane.index)}`,
            "anchor-to-other",
            lane.index
          );
        }
      }
    }

    let originPoint: { px: number; py: number } | undefined;
    if (data.originHash) {
      originPoint = resolveAnyPoint(data.originHash);
    }
    if (originPoint && data.ahead > 0) {
      const trunkItems = byLane.get(0) ?? [];
      const trunkTip = trunkItems[trunkItems.length - 1];
      if (trunkTip) {
        const trunkTipHash = trunkTip.kind === "commit" ? trunkTip.hash : undefined;
        const tipPoint = { px: trunkTip.px, py: trunkTip.py };
        if (trunkTipHash !== data.originHash) drawEdge(originPoint, tipPoint, "cd-ahead-edge");
      }
    }

    const MAX_MESSAGE_CHARS = 20; // per line
    const MESSAGE_LINE_HEIGHT_PX = 14;

    // Greedily wraps onto at most two lines instead of just cutting a long message down to one
    // short truncated line — the second line still truncates with an ellipsis if there's more
    // than fits. Hovering the dot or the label always shows the untruncated message via tooltip.
    function wrapMessageTwoLines(message: string): [string, string] {
      if (message.length <= MAX_MESSAGE_CHARS) return [message, ""];
      const words = message.split(" ");
      let line1 = "";
      let i = 0;
      for (; i < words.length; i++) {
        const candidate = line1 ? `${line1} ${words[i]}` : words[i];
        if (candidate.length > MAX_MESSAGE_CHARS && line1) break;
        line1 = candidate;
      }
      const rest = words.slice(i).join(" ");
      return [line1, truncate(rest, MAX_MESSAGE_CHARS)];
    }

    // Below this screen-pixel gap, a commit's message+meta text would overlap its neighbor's —
    // the dot-merge threshold (MIN_DOT_GAP_PX, 20px) only keeps the small dots themselves from
    // touching, but the text labels beneath them are much wider. Labels are dropped (not the dot
    // itself — hovering it still shows the full message via tooltip) for whichever commit in a
    // lane sits too close to the last one that kept its label.
    const LABEL_MIN_GAP_PX = 70;
    const hideLabelForHash = new Set<string>();
    const commitsByLaneForLabels = new Map<number, (GraphCommit & { px: number; py: number })[]>();
    for (const commit of visibleCommitNodes) {
      if (!commitsByLaneForLabels.has(commit.lane)) commitsByLaneForLabels.set(commit.lane, []);
      commitsByLaneForLabels.get(commit.lane)!.push(commit);
    }
    for (const laneCommits of commitsByLaneForLabels.values()) {
      const sorted = [...laneCommits].sort((a, b) => a.px - b.px);
      let lastShownPx: number | null = null;
      for (const c of sorted) {
        if (lastShownPx !== null && c.px - lastShownPx < LABEL_MIN_GAP_PX) {
          hideLabelForHash.add(c.hash);
        } else {
          lastShownPx = c.px;
        }
      }
    }

    for (const commit of visibleCommitNodes) {
      const isWorktreeTip = worktreeTipsByHash.has(commit.hash);
      const nodeClass =
        (commit.isMerge
          ? `cd-node cd-node-merge cd-lane-${laneSlot(commit.lane)}`
          : `cd-node cd-lane-${laneSlot(commit.lane)}`) + sideClassFor(commit.side);

      let nodeEl: SVGElement;
      if (isWorktreeTip) {
        // A diamond, not a ring or badge, so it reads at a glance and doesn't
        // rely on color — this is the one commit a worktree currently has
        // checked out, distinct from every other commit merely belonging to
        // the same branch's history.
        const side = NODE_RADIUS * 2.2;
        const rect = document.createElementNS(SVG_NS, "rect");
        rect.setAttribute("x", String(commit.px - side / 2));
        rect.setAttribute("y", String(commit.py - side / 2));
        rect.setAttribute("width", String(side));
        rect.setAttribute("height", String(side));
        rect.setAttribute("transform", `rotate(45 ${commit.px} ${commit.py})`);
        nodeEl = rect;
      } else {
        const circle = document.createElementNS(SVG_NS, "circle");
        circle.setAttribute("cx", String(commit.px));
        circle.setAttribute("cy", String(commit.py));
        circle.setAttribute("r", String(NODE_RADIUS));
        nodeEl = circle;
      }
      nodeEl.setAttribute("class", nodeClass + (selectedAuthor !== null && commit.authorName !== selectedAuthor ? " cd-dimmed" : ""));
      nodeEl.dataset.hash = commit.hash;
      nodeEl.addEventListener("mouseenter", (event) => showTooltip(event as MouseEvent, commitHoverText(commit)));
      nodeEl.addEventListener("mousemove", (event) => showTooltip(event as MouseEvent, commitHoverText(commit)));
      nodeEl.addEventListener("mouseleave", hideTooltip);
      svg.appendChild(nodeEl);

      if (!hideLabelForHash.has(commit.hash)) {
        const [messageLine1, messageLine2] = wrapMessageTwoLines(commit.message);

        const messageText = document.createElementNS(SVG_NS, "text");
        messageText.setAttribute("class", "cd-node-message");
        messageText.setAttribute("x", String(commit.px));
        messageText.setAttribute("y", String(commit.py + NODE_RADIUS + 16));
        messageText.setAttribute("text-anchor", "middle");
        const line1Tspan = document.createElementNS(SVG_NS, "tspan");
        line1Tspan.setAttribute("x", String(commit.px));
        line1Tspan.textContent = messageLine1;
        messageText.appendChild(line1Tspan);
        if (messageLine2) {
          const line2Tspan = document.createElementNS(SVG_NS, "tspan");
          line2Tspan.setAttribute("x", String(commit.px));
          line2Tspan.setAttribute("dy", String(MESSAGE_LINE_HEIGHT_PX));
          line2Tspan.textContent = messageLine2;
          messageText.appendChild(line2Tspan);
        }
        messageText.addEventListener("mouseenter", (event) => showTooltip(event, commitHoverText(commit)));
        messageText.addEventListener("mousemove", (event) => showTooltip(event, commitHoverText(commit)));
        messageText.addEventListener("mouseleave", hideTooltip);
        svg.appendChild(messageText);

        const metaY =
          commit.py + NODE_RADIUS + 16 + MESSAGE_LINE_HEIGHT_PX + (messageLine2 ? MESSAGE_LINE_HEIGHT_PX : 0);
        const metaText = document.createElementNS(SVG_NS, "text");
        metaText.setAttribute("class", "cd-node-meta");
        metaText.setAttribute("x", String(commit.px));
        metaText.setAttribute("y", String(metaY));
        metaText.setAttribute("text-anchor", "middle");
        metaText.textContent = `${formatCommitDate(commit.authorDate)} · ${shortHash(commit.hash)}`;
        svg.appendChild(metaText);
      }

      const status = data.githubStatus?.[commit.hash];
      if (status) {
        if (status.ciStatus !== "none") {
          appendSvgText("cd-node-ci", commit.px, commit.py + NODE_RADIUS + 44, ciGlyphFor(status.ciStatus));
        }
        if (status.prNumber !== undefined) {
          appendSvgText("cd-node-pr", commit.px, commit.py - NODE_RADIUS - 8, `#${status.prNumber}`);
        }
      }
    }

    for (const capsule of visibleCapsules) {
      const circle = document.createElementNS(SVG_NS, "circle");
      // A capsule groups several commits; it only reads as GitHub-only / local-only when every
      // commit inside it is, otherwise it is left plain rather than claiming a mixed group.
      const capsuleSides = new Set(capsule.hashes.map((h) => graphCommitsByHash.get(h)?.side));
      const capsuleSide = capsuleSides.size === 1 ? [...capsuleSides][0] : undefined;
      circle.setAttribute(
        "class",
        `cd-capsule cd-lane-${laneSlot(laneOf(capsule))}${sideClassFor(capsuleSide)}` +
          (selectedAuthor !== null && !capsule.hashes.some((h) => graphCommitsByHash.get(h)?.authorName === selectedAuthor) ? " cd-dimmed" : "")
      );
      circle.setAttribute("cx", String(capsule.centerX));
      circle.setAttribute("cy", String(capsule.y));
      circle.setAttribute("r", String(BUBBLE_RADIUS));
      const capsuleAuthors = authorSummary(capsule.hashes.map((h) => graphCommitsByHash.get(h) ?? {}));
      const tooltipText =
        `${capsule.count} commits on ${data.graph.lanes.find((l) => l.index === laneOf(capsule))?.branchName ?? "this branch"}` +
        (capsuleAuthors ? ` · ${capsuleAuthors}` : "");
      circle.addEventListener("mouseenter", (event) => showTooltip(event as MouseEvent, tooltipText));
      circle.addEventListener("mousemove", (event) => showTooltip(event as MouseEvent, tooltipText));
      circle.addEventListener("mouseleave", hideTooltip);
      circle.addEventListener("click", (event) => {
        hideTooltip();
        const commits = capsule.hashes.map((h) => graphCommitsByHash.get(h)).filter((c): c is GraphCommit => c !== undefined);
        showClusterPopup(event as MouseEvent, commits);
      });
      svg.appendChild(circle);

      const label = document.createElementNS(SVG_NS, "text");
      label.setAttribute("class", "cd-capsule-label");
      label.setAttribute("x", String(capsule.centerX));
      label.setAttribute("y", String(capsule.y + 4));
      label.setAttribute("text-anchor", "middle");
      label.textContent = `${capsule.count}`;
      svg.appendChild(label);

      if (capsule.hashes.some((h) => worktreeTipsByHash.has(h))) {
        const side = 8;
        const cx = capsule.centerX + BUBBLE_RADIUS - side / 2 - 2;
        const cy = capsule.y - BUBBLE_RADIUS + side / 2 + 2;
        const marker = document.createElementNS(SVG_NS, "rect");
        marker.setAttribute("x", String(cx - side / 2));
        marker.setAttribute("y", String(cy - side / 2));
        marker.setAttribute("width", String(side));
        marker.setAttribute("height", String(side));
        marker.setAttribute("transform", `rotate(45 ${cx} ${cy})`);
        marker.setAttribute("class", "cd-capsule-worktree-marker");
        svg.appendChild(marker);
      }

      const CI_RANK: Record<CiStatus, number> = { failing: 3, running: 2, passing: 1, none: 0 };
      let worstCi: CiStatus = "none";
      let prNumber: number | undefined;
      for (const h of capsule.hashes) {
        const status = data.githubStatus?.[h];
        if (!status) continue;
        if (CI_RANK[status.ciStatus] > CI_RANK[worstCi]) worstCi = status.ciStatus;
        if (status.prNumber !== undefined && prNumber === undefined) prNumber = status.prNumber;
      }
      if (worstCi !== "none") {
        appendSvgText("cd-node-ci", capsule.centerX, capsule.y + BUBBLE_RADIUS + 16, ciGlyphFor(worstCi));
      }
      if (prNumber !== undefined) {
        appendSvgText("cd-node-pr", capsule.centerX, capsule.y - BUBBLE_RADIUS - 8, `#${prNumber}`);
      }
    }

    if (originPoint) {
      const tick = document.createElementNS(SVG_NS, "line");
      tick.setAttribute("class", "cd-origin-tick");
      tick.setAttribute("x1", String(originPoint.px));
      tick.setAttribute("x2", String(originPoint.px));
      tick.setAttribute("y1", String(originPoint.py + NODE_RADIUS));
      tick.setAttribute("y2", String(originPoint.py + NODE_RADIUS + 24));
      svg.appendChild(tick);
    }

    // Merge markers: where each branch was merged into the trunk, a badge with a check mark in the
    // branch's color on that trunk commit (side by side when several branches merged in the same
    // commit). Names live in the rail, so nothing here can overlap. If the merge commit is only on
    // GitHub (you haven't pulled it) the tooltip says so. A branch that has not merged has no marker;
    // its rail row says so in words.
    const MARKER_RADIUS_PX = 7;
    const MARKER_GAP_PX = 17;
    const MARKER_RISE_PX = 13; // from the top of the commit to the marker's center
    const OFFSCREEN_EDGE_INSET_PX = 6;
    const capsuleMemberHashes = new Set(visibleCapsules.flatMap((c) => c.hashes));

    // The newest commit on this machine: a ring round its dot and a tag under its labels, so the
    // most up-to-date local copy can be found without reading hashes. Only drawn when that commit
    // is on screen.
    const newestLocal = data.graph.newestLocalHash ? graphCommitsByHash.get(data.graph.newestLocalHash) : undefined;
    const newestLocalPoint = newestLocal ? pointsByHash.get(newestLocal.hash) : undefined;
    if (newestLocal && newestLocalPoint) {
      const ringRadius = (capsuleMemberHashes.has(newestLocal.hash) ? BUBBLE_RADIUS : NODE_RADIUS) + 4;
      const tagY = newestLocalPoint.py + NODE_RADIUS + 16 + MESSAGE_LINE_HEIGHT_PX * 3 + 8;
      const mark = document.createElementNS(SVG_NS, "g");
      mark.setAttribute("class", "cd-newest-local");
      mark.setAttribute("data-hash", newestLocal.hash);
      const ring = document.createElementNS(SVG_NS, "circle");
      ring.setAttribute("class", "cd-newest-local-ring");
      ring.setAttribute("cx", String(newestLocalPoint.px));
      ring.setAttribute("cy", String(newestLocalPoint.py));
      ring.setAttribute("r", String(ringRadius));
      const pill = document.createElementNS(SVG_NS, "rect");
      pill.setAttribute("class", "cd-newest-local-pill");
      pill.setAttribute("x", String(newestLocalPoint.px - 62));
      pill.setAttribute("y", String(tagY - 10));
      pill.setAttribute("width", "124");
      pill.setAttribute("height", "18");
      pill.setAttribute("rx", "3");
      const words = document.createElementNS(SVG_NS, "text");
      words.setAttribute("class", "cd-newest-local-text");
      words.setAttribute("x", String(newestLocalPoint.px));
      words.setAttribute("y", String(tagY + 3));
      words.setAttribute("text-anchor", "middle");
      words.textContent = "YOUR NEWEST LOCAL";
      mark.append(ring, pill, words);
      attachTooltip(
        mark,
        `The newest commit on your machine: ${routeCommitText(newestLocal)}. Commits only on GitHub are not counted.`
      );
      svg.appendChild(mark);
    }
    const laneByName = new Map(data.graph.lanes.map((l) => [l.branchName, l]));
    // Branches with no lane of their own (fast-forwarded into the trunk, say), listed on the rail
    // row of the lane their tip sits on.
    const alsoAtLane = new Map<number, string[]>();
    for (const tag of data.graph.branchTags ?? []) {
      const commit = graphCommitsByHash.get(tag.hash);
      if (!commit) continue;
      if (!laneByName.has(tag.remote ? tag.name.replace(/^origin\//, "") : tag.name)) {
        alsoAtLane.set(commit.lane, [...(alsoAtLane.get(commit.lane) ?? []), tag.name]);
      }
    }
    // Where each branch merged, so hovering its rail row can find the marker (or, for a merge
    // scrolled out of view, the edge it lies past) and a click can pan to it.
    interface MergeTarget {
      el: SVGGElement | null;
      px: number;
      py: number;
      hash: string;
      offscreen?: "left" | "right";
      date: string;
    }
    const mergeTargetsByLane = new Map<number, MergeTarget[]>();
    const mergeDateByLane = new Map<number, string>();
    const joinedBranchByLane = new Map<number, string>(); // lanes marked where they joined another branch
    const mergedAt = new Map<string, GraphLane[]>();
    for (const lane of data.graph.lanes) {
      if (lane.index === 0 || !lane.merged) continue;
      const markAt = mergePointHash(lane, graphCommitsByHash);
      if (!markAt || !graphCommitsByHash.has(markAt)) continue;
      mergedAt.set(markAt, [...(mergedAt.get(markAt) ?? []), lane]);
    }
    for (const [hash, group] of mergedAt) {
      const commit = graphCommitsByHash.get(hash)!;
      const point = pointsByHash.get(hash);
      const date = formatCommitDate(commit.authorDate);
      group.forEach((lane, i) => {
        mergeDateByLane.set(lane.index, date);
        if (lane.mergedInto?.hash === hash) joinedBranchByLane.set(lane.index, lane.mergedInto.branchName);
        const mainLabel = data.graph.trunkLabel ?? "main";
        const text = lane.route
          ? describeMergeRoute(lane.branchName, mainLabel, lane.route, lane.mergedInto)
          : `${lane.branchName} is in ${mainLabel}. It entered at ${date}.`;
        if (!point) {
          // Scrolled out of view (or filtered out): remember which edge it lies past.
          const laid = layoutCommitsByHash.get(hash);
          if (!laid) return;
          const side = screenXFromLayoutX(laid.x) < (graphLeftPx + maxX) / 2 ? "left" : "right";
          mergeTargetsByLane.set(lane.index, [
            {
              el: null,
              px: side === "left" ? graphLeftPx + OFFSCREEN_EDGE_INSET_PX : maxX - OFFSCREEN_EDGE_INSET_PX,
              py: screenYFromLaneY(laneY(commit.lane)),
              hash,
              offscreen: side,
              date,
            },
          ]);
          return;
        }
        const radius = capsuleMemberHashes.has(hash) ? BUBBLE_RADIUS : NODE_RADIUS;
        const cx = point.px + (i - (group.length - 1) / 2) * MARKER_GAP_PX;
        const cy = point.py - radius - MARKER_RISE_PX;
        const marker = document.createElementNS(SVG_NS, "g");
        marker.setAttribute("class", `cd-merge-marker cd-lane-${laneSlot(lane.index)}`);
        marker.setAttribute("data-branch", lane.branchName);
        marker.setAttribute("data-hash", hash);
        const disc = document.createElementNS(SVG_NS, "circle");
        disc.setAttribute("cx", String(cx));
        disc.setAttribute("cy", String(cy));
        disc.setAttribute("r", String(MARKER_RADIUS_PX));
        const check = document.createElementNS(SVG_NS, "path");
        check.setAttribute("class", "cd-merge-check");
        check.setAttribute("d", `M${cx - 3.5} ${cy} l2.5 2.6 l4.5 -5`);
        marker.append(disc, check);
        attachTooltip(marker, text);
        svg.appendChild(marker);
        mergeTargetsByLane.set(lane.index, [{ el: marker, px: cx, py: cy, hash, date }]);
      });
    }

    // Words for the sync bands, now that the commits and markers are down.
    for (const label of deferredSyncLabels) svg.appendChild(label);

    // The rail: drawn last so it also hides anything panned underneath it. One row per lane, level
    // with that lane, with the full branch name and two icons: a laptop (this machine has the
    // branch) and a cloud (GitHub has it). A dimmed icon means that side doesn't have it.
    if (railWidth > 0) {
      const rail = document.createElementNS(SVG_NS, "g");
      rail.setAttribute("class", "cd-rail");
      const railBg = document.createElementNS(SVG_NS, "rect");
      railBg.setAttribute("class", "cd-rail-bg");
      railBg.setAttribute("x", String(minX));
      railBg.setAttribute("y", String(minY));
      railBg.setAttribute("width", String(railWidth));
      railBg.setAttribute("height", String(rulerTop - minY));
      rail.appendChild(railBg);

      for (const lane of data.graph.lanes) {
        const y = screenYFromLaneY(laneY(lane.index));
        const row = document.createElementNS(SVG_NS, "g");
        row.setAttribute("class", "cd-rail-row");
        row.setAttribute("data-branch", lane.branchName);
        rail.appendChild(row);

        const mergeDate = mergeDateByLane.get(lane.index);
        const mergeSentence =
          lane.index === 0
            ? ""
            : lane.merged
              ? joinedBranchByLane.has(lane.index)
                ? `in ${data.graph.trunkLabel ?? "main"} through ${joinedBranchByLane.get(lane.index)}, merged into it ${mergeDate}`
                : mergeDate
                  ? `in ${data.graph.trunkLabel ?? "main"}, entered ${mergeDate}`
                  : `in ${data.graph.trunkLabel ?? "main"}`
              : attention.get(lane.index)?.unmerged
                ? `not merged into ${data.graph.trunkLabel ?? "main"}`
                : "";
        const chip = laneSyncChip(lane, syncByName.get(lane.branchName));
        attachTooltip(
          row,
          [`${lane.branchName}`, mergeSentence, chip ? chip.words : "", worktreeBranches.has(lane.branchName) ? "has an active worktree" : ""]
            .filter((part) => part !== "")
            .join(" · ")
        );
        // Hovering a branch's name brings its connectors to full strength, enlarges its merge
        // marker and draws a line from the name to it, so the name can be matched to its place on
        // the graph. A merge scrolled out of view gets the line to the edge it lies past, with its
        // date.
        const extras: Element[] = [];
        const targets = mergeTargetsByLane.get(lane.index) ?? [];
        row.addEventListener("mouseenter", () => {
          focusLaneConnectors(lane.index, true);
          for (const t of targets) {
            t.el?.classList.add("cd-merge-marker-focus");
            const leader = document.createElementNS(SVG_NS, "line");
            leader.setAttribute("class", `cd-flag-leader cd-lane-${laneSlot(lane.index)}`);
            leader.setAttribute("x1", String(railWidth));
            leader.setAttribute("y1", String(y));
            leader.setAttribute("x2", String(t.px));
            leader.setAttribute("y2", String(t.py));
            svg.appendChild(leader);
            extras.push(leader);
            if (t.offscreen) {
              const chip = document.createElementNS(SVG_NS, "g");
              chip.setAttribute(
                "class",
                `cd-flag-offscreen cd-flag-offscreen-${t.offscreen} cd-lane-${laneSlot(lane.index)}`
              );
              const words = t.offscreen === "left" ? `◀ ${t.date}` : `${t.date} ▶`;
              const w = words.length * 6.4 + 12;
              const chipX = t.offscreen === "left" ? t.px : t.px - w;
              const bg = document.createElementNS(SVG_NS, "rect");
              bg.setAttribute("x", String(chipX));
              bg.setAttribute("y", String(t.py - 10));
              bg.setAttribute("width", String(w));
              bg.setAttribute("height", "20");
              bg.setAttribute("rx", "4");
              const label = document.createElementNS(SVG_NS, "text");
              label.setAttribute("x", String(chipX + 6));
              label.setAttribute("y", String(t.py + 4));
              label.textContent = words;
              chip.append(bg, label);
              svg.appendChild(chip);
              extras.push(chip);
            }
          }
        });
        row.addEventListener("mouseleave", () => {
          focusLaneConnectors(lane.index, false);
          for (const t of targets) t.el?.classList.remove("cd-merge-marker-focus");
          extras.splice(0).forEach((e) => e.remove());
        });
        // Clicking the name brings the place the branch merged into view.
        if (targets.length > 0) {
          row.setAttribute("role", "button");
          row.setAttribute("tabindex", "0");
          row.setAttribute("aria-label", `${lane.branchName}: go to where it merged`);
          row.addEventListener("click", () => panToCommitHash(targets[0].hash));
          row.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              panToCommitHash(targets[0].hash);
            }
          });
        }
        // A transparent strip so the whole row answers to the pointer, not just its glyphs.
        const hit = document.createElementNS(SVG_NS, "rect");
        hit.setAttribute("class", "cd-rail-hit");
        hit.setAttribute("x", String(minX));
        hit.setAttribute("y", String(y - 14));
        hit.setAttribute("width", String(railWidth));
        hit.setAttribute("height", "28");
        row.appendChild(hit);

        const dot = document.createElementNS(SVG_NS, "circle");
        dot.setAttribute("class", `cd-rail-dot cd-lane-${laneSlot(lane.index)}`);
        dot.setAttribute("cx", String(minX + 10));
        dot.setAttribute("cy", String(y));
        dot.setAttribute("r", "4");
        row.appendChild(dot);

        const name = document.createElementNS(SVG_NS, "text");
        name.setAttribute("class", "cd-rail-name");
        name.setAttribute("x", String(minX + 22));
        name.setAttribute("y", String(y + 4));
        name.textContent = truncate(lane.branchName, RAIL_NAME_MAX_CHARS);
        row.appendChild(name);

        // Status lines in words, under the name: filled pills so they can't be mistaken for the
        // outlined branch colors. Red = work missing from GitHub; amber = waiting to merge.
        const laneAttention = attention.get(lane.index);
        const statuses: { cls: string; text: string }[] = [];
        if (laneAttention?.unmerged) statuses.push({ cls: "unmerged", text: unmergedPillText(data.graph.trunkLabel) });
        if (laneAttention?.unpublished) statuses.push({ cls: "unpublished", text: laneAttention.unpublished.text });
        if (statuses.length > 0) {
          row.classList.add("cd-rail-row-attention");
          const stripe = document.createElementNS(SVG_NS, "rect");
          stripe.setAttribute("class", `cd-rail-stripe cd-rail-stripe-${laneAttention?.unpublished ? "unpublished" : "unmerged"}`);
          stripe.setAttribute("x", String(minX));
          stripe.setAttribute("y", String(y - 30));
          stripe.setAttribute("width", "5");
          stripe.setAttribute("height", "60");
          row.appendChild(stripe);
          statuses.forEach((status, i) => {
            const pillY = y + 10 + i * 17;
            const pillW = status.text.length * RAIL_STATUS_CHAR_PX + 12;
            const pill = document.createElementNS(SVG_NS, "rect");
            pill.setAttribute("class", `cd-rail-flag-bg cd-rail-flag-bg-${status.cls}`);
            pill.setAttribute("x", String(minX + 22));
            pill.setAttribute("y", String(pillY));
            pill.setAttribute("width", String(pillW));
            pill.setAttribute("height", "14");
            pill.setAttribute("rx", "3");
            const words = document.createElementNS(SVG_NS, "text");
            words.setAttribute("class", `cd-rail-flag cd-rail-flag-${status.cls}`);
            words.setAttribute("x", String(minX + 28));
            words.setAttribute("y", String(pillY + 10.5));
            words.textContent = status.text;
            row.append(pill, words);
          });
        }

        // A small folder after the name when the branch has an active worktree.
        const hasWorktree = worktreeBranches.has(lane.branchName);
        if (hasWorktree) {
          const folder = document.createElementNS(SVG_NS, "path");
          folder.setAttribute("class", "cd-rail-worktree");
          const fx = minX + 22 + Math.min(lane.branchName.length, RAIL_NAME_MAX_CHARS) * RAIL_CHAR_PX + 6;
          folder.setAttribute("d", `M${fx} ${y - 3} h4 l1.5 1.5 h5.5 v6.5 h-11 z`);
          row.appendChild(folder);
        }

        // Is this branch in sync with GitHub? One plain word at the right of the row.
        if (chip) {
          const word = document.createElementNS(SVG_NS, "text");
          word.setAttribute("class", `cd-rail-sync cd-rail-sync-${chip.cls}`);
          word.setAttribute("x", String(railWidth - 8));
          word.setAttribute("y", String(y + 4));
          word.setAttribute("text-anchor", "end");
          word.textContent = chip.text;
          row.appendChild(word);
        }

        const also = alsoAtLane.get(lane.index);
        if (also && also.length > 0) {
          const more = document.createElementNS(SVG_NS, "g");
          more.setAttribute("class", "cd-rail-more");
          const moreText = document.createElementNS(SVG_NS, "text");
          const shownLength = Math.min(lane.branchName.length, RAIL_NAME_MAX_CHARS);
          moreText.setAttribute("x", String(minX + 22 + shownLength * RAIL_CHAR_PX + 8 + (hasWorktree ? 16 : 0)));
          moreText.setAttribute("y", String(y + 4));
          moreText.textContent = `+${also.length}`;
          attachTooltip(more, `Also at this branch's tip: ${also.join(", ")}`);
          // mousemove bubbles to the row, whose own tooltip would otherwise replace this one.
          more.addEventListener("mousemove", (event) => event.stopPropagation());
          more.appendChild(moreText);
          row.appendChild(more);
        }
      }
      svg.appendChild(rail);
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
