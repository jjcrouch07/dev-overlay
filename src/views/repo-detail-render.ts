import { layoutGraph } from "../graph/layout-graph";
import { formatRelativeTime, shortHash, truncate } from "../format";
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
    // Only the state, not the timestamp — a sync attempt that lands on the
    // same state (e.g. still "synced") must not force a re-render just
    // because time passed, or the diff guard above stops protecting
    // viewer/zoom/scroll state on every poll tick.
    githubSyncStatusState: data.githubSyncStatus?.state,
  });
}

export interface RepoDetailCallbacks {
  onStartClaudeCode: (repoPath: string) => void;
  loadFileContent: (node: FileTreeNode) => Promise<{ isBinary: boolean; content: string }>;
  highlight: (code: string, fileName: string) => string;
  onSelectWorktree?: (path: string) => void;
}

const SVG_NS = "http://www.w3.org/2000/svg";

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
  container.appendChild(header);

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

  if (data.graph.lanes.length > 0) {
    const legend = document.createElement("div");
    legend.className = "cd-lane-legend";
    for (const lane of data.graph.lanes) {
      const item = document.createElement("div");
      item.className = "cd-legend-item";
      const swatch = document.createElement("span");
      swatch.className = lane.index === 0 ? "cd-legend-swatch" : `cd-legend-swatch cd-lane-${lane.index}`;
      const label = document.createElement("span");
      label.className = "cd-legend-label";
      label.textContent = lane.branchName;
      item.append(swatch, label);
      if (worktreeBranches.has(lane.branchName)) {
        const glyph = document.createElement("span");
        glyph.className = "cd-legend-worktree-glyph";
        glyph.textContent = "\u{1F4C1}";
        glyph.title = "Has an active worktree";
        item.appendChild(glyph);
      }
      legend.appendChild(item);
    }
    graphContainer.appendChild(legend);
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

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "cd-graph-svg");
  const laidOut = layoutGraph(data.graph);

  const NODE_RADIUS = 6;
  const PADDING = NODE_RADIUS + 20;
  const LABEL_HEIGHT = 40; // room for the message + meta text below each node
  const xs = laidOut.map((c) => c.px);
  const ys = laidOut.map((c) => c.py);
  const minX = Math.min(0, ...xs) - PADDING;
  const maxX = Math.max(0, ...xs) + PADDING;
  const minY = Math.min(0, ...ys) - PADDING;
  const maxY = Math.max(0, ...ys) + PADDING + LABEL_HEIGHT;
  const baseWidth = maxX - minX;
  const baseHeight = maxY - minY;
  svg.setAttribute("viewBox", `${minX} ${minY} ${baseWidth} ${baseHeight}`);
  svg.setAttribute("width", String(baseWidth));
  svg.setAttribute("height", String(baseHeight));

  const ZOOM_STEP = 0.2;
  const ZOOM_MIN = 0.4;
  const ZOOM_MAX = 3;
  let zoom = 1;
  function applyZoom(): void {
    svg.setAttribute("width", String(baseWidth * zoom));
    svg.setAttribute("height", String(baseHeight * zoom));
  }
  zoomInButton.addEventListener("click", () => {
    zoom = Math.min(ZOOM_MAX, zoom + ZOOM_STEP);
    applyZoom();
  });
  zoomOutButton.addEventListener("click", () => {
    zoom = Math.max(ZOOM_MIN, zoom - ZOOM_STEP);
    applyZoom();
  });
  zoomResetButton.addEventListener("click", () => {
    zoom = 1;
    applyZoom();
  });

  // Scrolls the graph so the given commit is centered, and flashes an
  // expanding ring at it. Used both by an immediate worktree-row click and
  // by data.scrollToHash on a fresh render (a worktree switch tears the
  // previous render's DOM down before the click's own scroll would land).
  function jumpToCommitHash(hash: string): void {
    const target = laidOut.find((c) => c.hash === hash);
    if (!target) return;
    const targetScrollLeft = (target.px - minX) * zoom - graphContainer.clientWidth / 2;
    graphContainer.scrollLeft = Math.max(0, targetScrollLeft);

    const flash = document.createElementNS(SVG_NS, "circle");
    flash.setAttribute("cx", String(target.px));
    flash.setAttribute("cy", String(target.py));
    flash.setAttribute("r", String(NODE_RADIUS));
    flash.setAttribute("class", "cd-node-jump-flash");
    flash.addEventListener("animationend", () => flash.remove());
    svg.appendChild(flash);
  }

  // Trackpad pinch reaches the page as a `wheel` event with ctrlKey set
  // (the Chromium/Electron convention this desktop app runs on) — negative
  // deltaY is pinch-out (zoom in), positive is pinch-in (zoom out). A plain
  // two-finger scroll has no ctrlKey and is left alone so panning still works.
  const WHEEL_ZOOM_SENSITIVITY = 0.01;
  graphContainer.addEventListener(
    "wheel",
    (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom - event.deltaY * WHEEL_ZOOM_SENSITIVITY));
      applyZoom();
    },
    { passive: false }
  );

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
  function drawCurve(
    from: { px: number; py: number },
    to: { px: number; py: number },
    className: string
  ): void {
    const path = document.createElementNS(SVG_NS, "path");
    const midX = (from.px + to.px) / 2;
    path.setAttribute(
      "d",
      `M ${from.px} ${from.py} C ${midX} ${from.py}, ${midX} ${to.py}, ${to.px} ${to.py}`
    );
    path.setAttribute("class", className);
    svg.appendChild(path);
  }

  const byLane = new Map<number, typeof laidOut>();
  for (const commit of laidOut) {
    if (!byLane.has(commit.lane)) byLane.set(commit.lane, []);
    byLane.get(commit.lane)!.push(commit);
  }
  for (const laneCommits of byLane.values()) {
    laneCommits.sort((a, b) => a.x - b.x);
  }

  // edges within each lane, oldest to newest
  for (const [laneIndex, laneCommits] of byLane) {
    for (let i = 1; i < laneCommits.length; i++) {
      drawEdge(laneCommits[i - 1], laneCommits[i], `cd-edge cd-lane-${laneIndex}`);
    }
  }

  // branch-off and merge-back edges connecting a lane to its parent lane
  for (const lane of data.graph.lanes) {
    if (lane.index === 0) continue;
    const laneCommits = byLane.get(lane.index);
    if (!laneCommits || laneCommits.length === 0) continue;
    const first = laneCommits[0];
    const last = laneCommits[laneCommits.length - 1];

    if (lane.branchPointHash) {
      const branchPoint = laidOut.find((c) => c.hash === lane.branchPointHash);
      if (branchPoint) drawCurve(branchPoint, first, `cd-branch-edge cd-lane-${lane.index}`);
    }
    if (lane.merged && lane.mergeCommitHash) {
      const mergeCommit = laidOut.find((c) => c.hash === lane.mergeCommitHash);
      if (mergeCommit) drawCurve(last, mergeCommit, `cd-merge-edge cd-lane-${lane.index}`);
    }
  }

  let originCommit: (typeof laidOut)[number] | undefined;
  if (data.originHash) {
    originCommit = laidOut.find((c) => c.hash === data.originHash);
  }

  // dashed segment from origin/<trunk> to local trunk tip, when local is ahead
  if (originCommit && data.ahead > 0) {
    const trunkCommits = byLane.get(0) ?? [];
    const trunkTip = trunkCommits[trunkCommits.length - 1];
    if (trunkTip && trunkTip.hash !== originCommit.hash) {
      drawEdge(originCommit, trunkTip, "cd-ahead-edge");
    }
  }

  const MAX_MESSAGE_CHARS = 20;

  for (const commit of laidOut) {
    const isWorktreeTip = worktreeTipsByHash.has(commit.hash);
    const nodeClass = commit.isMerge
      ? `cd-node cd-node-merge cd-lane-${commit.lane}`
      : `cd-node cd-lane-${commit.lane}`;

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
    nodeEl.setAttribute("class", nodeClass);
    nodeEl.dataset.hash = commit.hash;
    nodeEl.addEventListener("mouseenter", (event) => showTooltip(event as MouseEvent, commit.message));
    nodeEl.addEventListener("mousemove", (event) => showTooltip(event as MouseEvent, commit.message));
    nodeEl.addEventListener("mouseleave", hideTooltip);
    svg.appendChild(nodeEl);

    const messageText = document.createElementNS(SVG_NS, "text");
    messageText.setAttribute("class", "cd-node-message");
    messageText.setAttribute("x", String(commit.px));
    messageText.setAttribute("y", String(commit.py + NODE_RADIUS + 16));
    messageText.setAttribute("text-anchor", "middle");
    messageText.textContent = truncate(commit.message, MAX_MESSAGE_CHARS);
    messageText.addEventListener("mouseenter", (event) => showTooltip(event, commit.message));
    messageText.addEventListener("mousemove", (event) => showTooltip(event, commit.message));
    messageText.addEventListener("mouseleave", hideTooltip);
    svg.appendChild(messageText);

    const metaText = document.createElementNS(SVG_NS, "text");
    metaText.setAttribute("class", "cd-node-meta");
    metaText.setAttribute("x", String(commit.px));
    metaText.setAttribute("y", String(commit.py + NODE_RADIUS + 30));
    metaText.setAttribute("text-anchor", "middle");
    metaText.textContent = `${formatRelativeTime(commit.authorDate, now)} · ${shortHash(commit.hash)}`;
    svg.appendChild(metaText);

    const status = data.githubStatus?.[commit.hash];
    if (status) {
      if (status.ciStatus !== "none") {
        const glyphText = status.ciStatus === "passing" ? "✓" : status.ciStatus === "failing" ? "✗" : "◐";
        const ciGlyph = document.createElementNS(SVG_NS, "text");
        ciGlyph.setAttribute("class", "cd-node-ci");
        ciGlyph.setAttribute("x", String(commit.px));
        ciGlyph.setAttribute("y", String(commit.py + NODE_RADIUS + 44));
        ciGlyph.setAttribute("text-anchor", "middle");
        ciGlyph.textContent = glyphText;
        svg.appendChild(ciGlyph);
      }
      if (status.prNumber !== undefined) {
        const prPill = document.createElementNS(SVG_NS, "text");
        prPill.setAttribute("class", "cd-node-pr");
        prPill.setAttribute("x", String(commit.px));
        prPill.setAttribute("y", String(commit.py - NODE_RADIUS - 8));
        prPill.setAttribute("text-anchor", "middle");
        prPill.textContent = `#${status.prNumber}`;
        svg.appendChild(prPill);
      }
    }
  }

  if (originCommit) {
    const tick = document.createElementNS(SVG_NS, "line");
    tick.setAttribute("class", "cd-origin-tick");
    tick.setAttribute("x1", String(originCommit.px));
    tick.setAttribute("x2", String(originCommit.px));
    tick.setAttribute("y1", String(originCommit.py + NODE_RADIUS));
    tick.setAttribute("y2", String(originCommit.py + NODE_RADIUS + 24));
    svg.appendChild(tick);
  }

  graphContainer.appendChild(svg);
  container.appendChild(graphContainer);

  const layout = document.createElement("div");
  layout.className = "cd-layout";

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

  layout.appendChild(treePanel);
  layout.appendChild(contentPanel);
  container.appendChild(layout);

  if (data.scrollToHash) jumpToCommitHash(data.scrollToHash);
}
