import {
  layoutGraph,
  ZOOM_EXPAND_THRESHOLD,
  type LaidOutCommit,
  type LaidOutCapsule,
  type GraphLayout,
} from "../graph/layout-graph";
import { formatRelativeTime, shortHash, truncate } from "../format";
import type { CommitGraph, FileTreeNode, WorktreeInfo } from "../types";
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
  const layout = layoutGraph(data.graph);

  const NODE_RADIUS = 6;
  const CAPSULE_HEIGHT = 28;
  const ZOOM_STEP = 0.2;
  const ZOOM_MIN = 0.4;
  const ZOOM_MAX = 3;
  let zoom = 1;
  let usingExpanded = zoom >= ZOOM_EXPAND_THRESHOLD;

  function activeLayout(): GraphLayout {
    return usingExpanded ? layout.expanded : layout.collapsed;
  }

  function setSvgSize(): void {
    const vb = activeLayout().viewBox;
    svg.setAttribute("viewBox", `${vb.minX} ${vb.minY} ${vb.width} ${vb.height}`);
    svg.setAttribute("width", String(vb.width * zoom));
    svg.setAttribute("height", String(vb.height * zoom));
  }

  function applyZoom(): void {
    const wasExpanded = usingExpanded;
    usingExpanded = zoom >= ZOOM_EXPAND_THRESHOLD;
    if (usingExpanded !== wasExpanded) {
      renderGraphContent();
    } else {
      setSvgSize();
    }
  }
  // Rounds to avoid binary floating-point drift (e.g. 1 + 0.2*5 landing on
  // 1.9999999999999998 instead of exactly 2) so repeated zoom steps land
  // exactly on ZOOM_EXPAND_THRESHOLD instead of narrowly missing it.
  function roundZoom(z: number): number {
    return Math.round(z * 100) / 100;
  }
  zoomInButton.addEventListener("click", () => {
    zoom = Math.min(ZOOM_MAX, roundZoom(zoom + ZOOM_STEP));
    applyZoom();
  });
  zoomOutButton.addEventListener("click", () => {
    zoom = Math.max(ZOOM_MIN, roundZoom(zoom - ZOOM_STEP));
    applyZoom();
  });
  zoomResetButton.addEventListener("click", () => {
    zoom = 1;
    applyZoom();
  });

  function forceExpand(): void {
    if (usingExpanded) return;
    zoom = Math.max(zoom, ZOOM_EXPAND_THRESHOLD);
    usingExpanded = true;
    renderGraphContent();
  }

  // Scrolls the graph so the given commit is centered, and flashes an
  // expanding ring at it. Used both by an immediate worktree-row click and
  // by data.scrollToHash on a fresh render (a worktree switch tears the
  // previous render's DOM down before the click's own scroll would land).
  function jumpToCommitHash(hash: string): void {
    if (!usingExpanded) {
      const capsule = layout.collapsed.nodes.find(
        (n): n is LaidOutCapsule => n.kind === "capsule" && n.hashes.includes(hash)
      );
      if (capsule) forceExpand();
    }
    const target = activeLayout().nodes.find(
      (n): n is LaidOutCommit => n.kind === "commit" && n.hash === hash
    );
    if (!target) return;
    const targetScrollLeft = (target.px - activeLayout().viewBox.minX) * zoom - graphContainer.clientWidth / 2;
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

  function capsuleContaining(hash: string, capsules: LaidOutCapsule[]): LaidOutCapsule | undefined {
    return capsules.find((c) => c.hashes.includes(hash));
  }

  // Resolves a commit hash to a drawable point for an edge endpoint. `edge` picks which side of
  // a capsule to use when the hash is hidden inside one: "right" for a point flow exits from
  // (already happened — a branch point, a branch's own last commit), "left" for a point flow
  // enters (a branch's first commit, a merge target). Ignored for a plain commit node.
  //
  // `otherPx` is the curve's opposite endpoint, when there is one. The layout aligns units that
  // overlap in time to the same x-span, so the other endpoint can sit *inside* this capsule's
  // span (e.g. a feature branch that lived entirely within a trunk session). There the
  // preferred edge would draw the curve backward, so it flips to the capsule's other edge: a
  // source exits from its left edge when the target isn't past its right edge, and a target is
  // entered at its right edge when the source isn't strictly before its left edge.
  function resolveEdgePoint(
    hash: string,
    commitsByHash: Map<string, LaidOutCommit>,
    capsules: LaidOutCapsule[],
    edge: "left" | "right",
    otherPx?: number
  ): { px: number; py: number } | undefined {
    const commit = commitsByHash.get(hash);
    if (commit) return { px: commit.px, py: commit.py };
    const capsule = capsuleContaining(hash, capsules);
    if (!capsule) return undefined;
    const left = capsule.px;
    const right = capsule.px + capsule.width;
    let px = edge === "left" ? left : right;
    if (otherPx !== undefined) {
      if (edge === "right" && otherPx < right) px = left;
      if (edge === "left" && otherPx >= left) px = right;
    }
    return { px, py: capsule.py };
  }

  function renderGraphContent(): void {
    // Removing the hovered node below never fires its mouseleave, which would otherwise leave
    // the tooltip showing for a node that no longer exists.
    hideTooltip();

    // A threshold crossing swaps layouts, which can change the SVG's width drastically. Keep the
    // viewport's center anchored at the same fraction of the scrollable width across the swap.
    // Skipped on the initial render: the container isn't attached yet, so it has no width.
    const oldScrollWidth = graphContainer.scrollWidth;
    const centerFraction =
      oldScrollWidth > 0 ? (graphContainer.scrollLeft + graphContainer.clientWidth / 2) / oldScrollWidth : null;
    setSvgSize();
    if (centerFraction !== null) {
      graphContainer.scrollLeft = Math.max(
        0,
        centerFraction * graphContainer.scrollWidth - graphContainer.clientWidth / 2
      );
    }

    while (svg.firstChild) svg.removeChild(svg.firstChild);

    const { nodes } = activeLayout();
    const commitNodes = nodes.filter((n): n is LaidOutCommit => n.kind === "commit");
    const capsuleNodes = nodes.filter((n): n is LaidOutCapsule => n.kind === "capsule");
    const commitsByHash = new Map(commitNodes.map((c) => [c.hash, c]));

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

    function laneOf(n: LaidOutCommit | LaidOutCapsule): number {
      return n.kind === "commit" ? n.lane : n.laneIndex;
    }
    const byLane = new Map<number, (LaidOutCommit | LaidOutCapsule)[]>();
    for (const n of [...commitNodes, ...capsuleNodes]) {
      const lane = laneOf(n);
      if (!byLane.has(lane)) byLane.set(lane, []);
      byLane.get(lane)!.push(n);
    }
    for (const laneItems of byLane.values()) laneItems.sort((a, b) => a.px - b.px);

    // edges within each lane, oldest to newest — capsule ends use their edge, not their center
    for (const [laneIndex, laneItems] of byLane) {
      for (let i = 1; i < laneItems.length; i++) {
        const from = laneItems[i - 1];
        const to = laneItems[i];
        const fromPoint = { px: from.kind === "capsule" ? from.px + from.width : from.px, py: from.py };
        // entering a capsule always uses its left edge, which is just `to.px` either way
        const toPoint = { px: to.px, py: to.py };
        drawEdge(fromPoint, toPoint, `cd-edge cd-lane-${laneIndex}`);
      }
    }

    // branch-off and merge-back edges connecting a lane to its parent lane
    for (const lane of data.graph.lanes) {
      if (lane.index === 0) continue;
      const laneItems = byLane.get(lane.index);
      if (!laneItems || laneItems.length === 0) continue;
      const first = laneItems[0];
      const last = laneItems[laneItems.length - 1];
      const firstEntry = { px: first.px, py: first.py }; // entering a capsule uses its left edge (= px) either way
      const lastExit = { px: last.kind === "capsule" ? last.px + last.width : last.px, py: last.py };

      if (lane.branchPointHash) {
        const branchPoint = resolveEdgePoint(lane.branchPointHash, commitsByHash, capsuleNodes, "right", firstEntry.px);
        if (branchPoint) drawCurve(branchPoint, firstEntry, `cd-branch-edge cd-lane-${lane.index}`);
      }
      if (lane.merged && lane.mergeCommitHash) {
        const mergeCommit = resolveEdgePoint(lane.mergeCommitHash, commitsByHash, capsuleNodes, "left", lastExit.px);
        if (mergeCommit) drawCurve(lastExit, mergeCommit, `cd-merge-edge cd-lane-${lane.index}`);
      }
    }

    let originPoint: { px: number; py: number } | undefined;
    if (data.originHash) {
      originPoint = resolveEdgePoint(data.originHash, commitsByHash, capsuleNodes, "right");
    }
    if (originPoint && data.ahead > 0) {
      const trunkItems = byLane.get(0) ?? [];
      const trunkTip = trunkItems[trunkItems.length - 1];
      if (trunkTip) {
        const trunkTipHash = trunkTip.kind === "commit" ? trunkTip.hash : undefined;
        // the trunk's current tip is its rightmost point — a capsule's right edge, not its left
        const tipPoint = { px: trunkTip.kind === "capsule" ? trunkTip.px + trunkTip.width : trunkTip.px, py: trunkTip.py };
        if (trunkTipHash !== data.originHash) drawEdge(originPoint, tipPoint, "cd-ahead-edge");
      }
    }

    const MAX_MESSAGE_CHARS = 20;

    for (const commit of commitNodes) {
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
          appendSvgText("cd-node-ci", commit.px, commit.py + NODE_RADIUS + 44, ciGlyphFor(status.ciStatus));
        }
        if (status.prNumber !== undefined) {
          appendSvgText("cd-node-pr", commit.px, commit.py - NODE_RADIUS - 8, `#${status.prNumber}`);
        }
      }
    }

    for (const capsule of capsuleNodes) {
      const rect = document.createElementNS(SVG_NS, "rect");
      rect.setAttribute("class", `cd-capsule cd-lane-${capsule.laneIndex}`);
      rect.setAttribute("x", String(capsule.px));
      rect.setAttribute("y", String(capsule.py - CAPSULE_HEIGHT / 2));
      rect.setAttribute("width", String(capsule.width));
      rect.setAttribute("height", String(CAPSULE_HEIGHT));
      rect.setAttribute("rx", String(CAPSULE_HEIGHT / 2));
      const tooltipText = `${capsule.count} commits on ${data.graph.lanes.find((l) => l.index === capsule.laneIndex)?.branchName ?? "this branch"}`;
      rect.addEventListener("mouseenter", (event) => showTooltip(event as MouseEvent, tooltipText));
      rect.addEventListener("mousemove", (event) => showTooltip(event as MouseEvent, tooltipText));
      rect.addEventListener("mouseleave", hideTooltip);
      svg.appendChild(rect);

      const label = document.createElementNS(SVG_NS, "text");
      label.setAttribute("class", "cd-capsule-label");
      label.setAttribute("x", String(capsule.px + capsule.width / 2));
      label.setAttribute("y", String(capsule.py + 4));
      label.setAttribute("text-anchor", "middle");
      label.textContent = `${capsule.count} commits`;
      svg.appendChild(label);

      if (capsule.hashes.some((h) => worktreeTipsByHash.has(h))) {
        const side = 8;
        const cx = capsule.px + capsule.width - side / 2 - 4;
        const cy = capsule.py - CAPSULE_HEIGHT / 2 + side / 2 + 4;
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
        appendSvgText("cd-node-ci", capsule.px + capsule.width / 2, capsule.py + CAPSULE_HEIGHT / 2 + 16, ciGlyphFor(worstCi));
      }
      if (prNumber !== undefined) {
        appendSvgText("cd-node-pr", capsule.px + capsule.width / 2, capsule.py - CAPSULE_HEIGHT / 2 - 8, `#${prNumber}`);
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
  }

  renderGraphContent();

  graphContainer.appendChild(svg);
  container.appendChild(graphContainer);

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
