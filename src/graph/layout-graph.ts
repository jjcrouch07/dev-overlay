import type { CommitGraph, GraphCommit } from "../types";
import { findSessions, type CommitSession } from "./cluster-commits";

export const SPACING_MIN_PX = 40;
export const SPACING_MAX_PX = 220;
export const SPACING_K = 26;
export const BUBBLE_RADIUS_PX = 14;

const BASELINE_Y = 110;
const LANE_HEIGHT = 70;
export const VIEWBOX_MARGIN = 30;
export const LABEL_HEIGHT = 40; // room for the message + meta text below each node

export interface LaidOutCommit extends GraphCommit {
  kind: "commit";
  px: number;
  py: number;
}

export interface LaidOutCapsule {
  kind: "capsule";
  laneIndex: number;
  hashes: string[]; // chronological, oldest first
  count: number;
  px: number; // left edge of the capsule's footprint (center = px + radius)
  py: number;
  radius: number;
}

export type LaidOutNode = LaidOutCommit | LaidOutCapsule;

export interface ViewBox {
  minX: number;
  minY: number;
  width: number;
  height: number;
}

export interface GraphLayout {
  nodes: LaidOutNode[];
  viewBox: ViewBox;
}

export interface ClusteredLayout {
  collapsed: GraphLayout;
  expanded: GraphLayout;
}

function laneY(laneIndex: number): number {
  const laneGroup = Math.ceil(laneIndex / 2);
  const direction = laneIndex === 0 ? 0 : laneIndex % 2 === 1 ? -1 : 1;
  return BASELINE_Y + direction * laneGroup * LANE_HEIGHT;
}

function gapPxFor(gapMinutes: number): number {
  const raw = SPACING_K * Math.sqrt(Math.max(0, gapMinutes));
  return Math.min(SPACING_MAX_PX, Math.max(SPACING_MIN_PX, raw));
}

interface CommitUnit {
  type: "commit";
  commit: GraphCommit;
  startMs: number;
}
interface CapsuleUnit {
  type: "capsule";
  laneIndex: number;
  hashes: string[];
  startMs: number;
  endMs: number;
}
type Unit = CommitUnit | CapsuleUnit;

function buildLayout(graph: CommitGraph, sessions: CommitSession[]): GraphLayout {
  const byHash = new Map(graph.commits.map((c) => [c.hash, c]));
  const sessionByHash = new Map<string, CommitSession>();
  for (const session of sessions) {
    for (const hash of session.hashes) sessionByHash.set(hash, session);
  }

  const units: Unit[] = [];
  const placedSessions = new Set<CommitSession>();
  for (const commit of graph.commits) {
    const session = sessionByHash.get(commit.hash);
    if (!session) {
      units.push({ type: "commit", commit, startMs: Date.parse(commit.authorDate) });
      continue;
    }
    if (placedSessions.has(session)) continue; // a later member of an already-placed session
    placedSessions.add(session);
    const memberDates = session.hashes.map((h) => Date.parse(byHash.get(h)!.authorDate));
    units.push({
      type: "capsule",
      laneIndex: session.laneIndex,
      hashes: session.hashes,
      startMs: Math.min(...memberDates),
      endMs: Math.max(...memberDates),
    });
  }
  units.sort((a, b) => a.startMs - b.startMs);

  // Interval-merge sweep. Units are walked in start-time order; an "open span" is a run of
  // units whose time windows overlap (transitively). Every unit joining a span is aligned to
  // the span's px — that's what puts a multi-lane session's capsules on the same x-span, and
  // what keeps a plain commit made during another lane's session inside that session's span
  // instead of past its right edge. Only a unit that starts after the span's (possibly
  // extended) end advances the cursor, from the span's rightmost visual extent.
  //
  // Alignment alone can draw a branch-off or merge-back curve backward once 3+ lanes share a
  // span: a unit with nothing earlier on its own lane in the span falls back to the span's base
  // px, even when the unit it's connected to was already placed further right. So a unit
  // joining a span is also pushed right, just enough, to clear the units with an edge into it:
  //   - a lane's first unit is never left of its branch point (a capsule holding the branch
  //     point counts from its left edge — `px`, not its visual center — since that's the point
  //     every other unit in a span aligns against, and what the render layer's blended position
  //     for a hidden member is anchored to as well);
  //   - a unit holding a merge commit never ends left of the merging lane's last unit's right
  //     edge (`px + radius * 2`, the same footprint used everywhere else in this sweep).
  // Only real edges push. Pushing unrelated units too — e.g. anything that starts after some
  // other span member finished — spreads the span out past capsules already placed, and a
  // merge into one of those capsules then draws backward instead.
  const lanesByIndex = new Map(graph.lanes.map((lane) => [lane.index, lane]));
  const lanesMergingInto = new Map<string, number[]>();
  for (const lane of graph.lanes) {
    if (!lane.merged || !lane.mergeCommitHash) continue;
    const merging = lanesMergingInto.get(lane.mergeCommitHash) ?? [];
    merging.push(lane.index);
    lanesMergingInto.set(lane.mergeCommitHash, merging);
  }
  const placedPxByHash = new Map<string, number>(); // a commit's px, or its capsule's left edge
  const laneExitPx = new Map<number, number>(); // right edge of each lane's latest-placed unit

  const nodes: LaidOutNode[] = [];
  let span: {
    px: number; // where every unit joining this span is aligned to
    endMs: number; // latest time covered so far — a unit starting at/before this joins the span
    rightPx: number; // rightmost visual extent so far — the next span advances from here
    // Per-lane tail inside this span, so two units on the same lane (e.g. two plain commits
    // made during another lane's long session) are spaced along the lane instead of stacked.
    laneTails: Map<number, { rightPx: number; endMs: number }>;
  } | null = null;
  for (const unit of units) {
    const lane = unit.type === "commit" ? unit.commit.lane : unit.laneIndex;
    const unitEndMs = unit.type === "commit" ? unit.startMs : unit.endMs;
    const unitWidth = unit.type === "commit" ? 0 : BUBBLE_RADIUS_PX * 2;
    const unitHashes = unit.type === "commit" ? [unit.commit.hash] : unit.hashes;

    let px: number;
    if (span !== null && unit.startMs <= span.endMs) {
      const tail = span.laneTails.get(lane);
      px = tail ? tail.rightPx + gapPxFor((unit.startMs - tail.endMs) / 60000) : span.px;

      const branchPointHash = lanesByIndex.get(lane)?.branchPointHash;
      if (!laneExitPx.has(lane) && branchPointHash) {
        const branchPointPx = placedPxByHash.get(branchPointHash);
        if (branchPointPx !== undefined) px = Math.max(px, branchPointPx);
      }
      for (const hash of unitHashes) {
        for (const mergingLane of lanesMergingInto.get(hash) ?? []) {
          const exitPx = laneExitPx.get(mergingLane);
          if (exitPx !== undefined) px = Math.max(px, exitPx - unitWidth);
        }
      }

      span.endMs = Math.max(span.endMs, unitEndMs);
    } else {
      // starting past span.rightPx already clears every unit placed so far
      px = span === null ? 0 : span.rightPx + gapPxFor((unit.startMs - span.endMs) / 60000);
      span = { px, endMs: unitEndMs, rightPx: px, laneTails: new Map() };
    }
    span.rightPx = Math.max(span.rightPx, px + unitWidth);
    span.laneTails.set(lane, { rightPx: px + unitWidth, endMs: unitEndMs });
    laneExitPx.set(lane, px + unitWidth);
    for (const hash of unitHashes) placedPxByHash.set(hash, px);

    if (unit.type === "commit") {
      nodes.push({ ...unit.commit, kind: "commit", px, py: laneY(lane) });
    } else {
      nodes.push({
        kind: "capsule",
        laneIndex: unit.laneIndex,
        hashes: unit.hashes,
        count: unit.hashes.length,
        px,
        py: laneY(lane),
        radius: BUBBLE_RADIUS_PX,
      });
    }
  }

  const rightEdges = nodes.map((n) => (n.kind === "capsule" ? n.px + n.radius * 2 : n.px));
  const xs = nodes.map((n) => n.px);
  const ys = nodes.map((n) => n.py);
  const minX = (xs.length ? Math.min(...xs) : 0) - VIEWBOX_MARGIN;
  const maxX = (rightEdges.length ? Math.max(...rightEdges) : 0) + VIEWBOX_MARGIN;
  const minY = (ys.length ? Math.min(...ys) : 0) - VIEWBOX_MARGIN;
  const maxY = (ys.length ? Math.max(...ys) : 0) + VIEWBOX_MARGIN + LABEL_HEIGHT;

  return { nodes, viewBox: { minX, minY, width: maxX - minX, height: maxY - minY } };
}

export function layoutGraph(graph: CommitGraph): ClusteredLayout {
  const sessions = findSessions(graph);
  return {
    collapsed: buildLayout(graph, sessions),
    expanded: buildLayout(graph, []),
  };
}
