import { PX_PER_MINUTE_BASE, type LaidOutCommit, type TimelineLayout } from "./layout-graph";

export const MIN_DOT_GAP_PX = 20;

export interface VisibleDot {
  kind: "dot";
  hash: string;
  x: number;
  y: number;
}
export interface VisibleBubble {
  kind: "bubble";
  hashes: string[];
  centerX: number;
  y: number;
  count: number;
}
export type VisibleNode = VisibleDot | VisibleBubble;

function msToX(ms: number, epochStartMs: number): number {
  return ((ms - epochStartMs) / 60000) * PX_PER_MINUTE_BASE;
}

export function clusterVisible(
  layout: TimelineLayout,
  pxPerMinute: number,
  visibleStartMs: number,
  visibleEndMs: number
): VisibleNode[] {
  // A run merges when its screen gap is under MIN_DOT_GAP_PX — invert that threshold into an
  // x-space margin so a commit just outside the strict visible window, but close enough to
  // affect whether an on-screen commit clusters, is still considered when building runs.
  const marginX = pxPerMinute > 0 ? (MIN_DOT_GAP_PX / pxPerMinute) * PX_PER_MINUTE_BASE : 0;
  const visStartX = msToX(visibleStartMs, layout.epochStartMs) - marginX;
  const visEndX = msToX(visibleEndMs, layout.epochStartMs) + marginX;
  const strictStartX = msToX(visibleStartMs, layout.epochStartMs);
  const strictEndX = msToX(visibleEndMs, layout.epochStartMs);

  const candidates = layout.commits.filter((c) => c.x >= visStartX && c.x <= visEndX);

  const byLane = new Map<number, LaidOutCommit[]>();
  for (const commit of candidates) {
    if (!byLane.has(commit.lane)) byLane.set(commit.lane, []);
    byLane.get(commit.lane)!.push(commit);
  }

  const nodes: VisibleNode[] = [];
  for (const laneCommits of byLane.values()) {
    let run: LaidOutCommit[] = [];
    const flush = (): void => {
      if (run.length === 0) return;
      if (run.length === 1) {
        const c = run[0];
        if (c.x >= strictStartX && c.x <= strictEndX) {
          nodes.push({ kind: "dot", hash: c.hash, x: c.x, y: c.y });
        }
      } else {
        const centerX = run.reduce((sum, c) => sum + c.x, 0) / run.length;
        if (centerX >= strictStartX && centerX <= strictEndX) {
          nodes.push({
            kind: "bubble",
            hashes: run.map((c) => c.hash),
            centerX,
            y: run[0].y,
            count: run.length,
          });
        }
      }
      run = [];
    };
    for (const commit of laneCommits) {
      if (run.length === 0) {
        run.push(commit);
        continue;
      }
      const prev = run[run.length - 1];
      const gapMinutes = (commit.x - prev.x) / PX_PER_MINUTE_BASE;
      const screenGapPx = gapMinutes * pxPerMinute;
      if (screenGapPx < MIN_DOT_GAP_PX) {
        run.push(commit);
      } else {
        flush();
        run.push(commit);
      }
    }
    flush();
  }

  return nodes;
}
