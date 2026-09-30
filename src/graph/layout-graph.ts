import type { CommitGraph, GraphCommit } from "../types";
import { findSessions, type CommitSession } from "./cluster-commits";

export const SPACING_MIN_PX = 40;
export const SPACING_MAX_PX = 220;
export const SPACING_K = 26;
export const CAPSULE_WIDTH_PX = 150;
export const ZOOM_EXPAND_THRESHOLD = 2.0;

const BASELINE_Y = 110;
const LANE_HEIGHT = 70;
const VIEWBOX_MARGIN = 30;
const LABEL_HEIGHT = 40; // room for the message + meta text below each node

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
  px: number; // left edge
  py: number;
  width: number;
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

  const nodes: LaidOutNode[] = [];
  let cursorPx = 0;
  let prevEndMs: number | null = null;
  for (const unit of units) {
    if (prevEndMs !== null) {
      cursorPx += gapPxFor((unit.startMs - prevEndMs) / 60000);
    }
    if (unit.type === "commit") {
      nodes.push({ ...unit.commit, kind: "commit", px: cursorPx, py: laneY(unit.commit.lane) });
      prevEndMs = unit.startMs;
    } else {
      nodes.push({
        kind: "capsule",
        laneIndex: unit.laneIndex,
        hashes: unit.hashes,
        count: unit.hashes.length,
        px: cursorPx,
        py: laneY(unit.laneIndex),
        width: CAPSULE_WIDTH_PX,
      });
      cursorPx += CAPSULE_WIDTH_PX;
      prevEndMs = unit.endMs;
    }
  }

  const rightEdges = nodes.map((n) => (n.kind === "capsule" ? n.px + n.width : n.px));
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
