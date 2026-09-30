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
  const strictStartX = msToX(visibleStartMs, layout.epochStartMs);
  const strictEndX = msToX(visibleEndMs, layout.epochStartMs);

  // Runs are built over every commit in a lane, not just ones within a margin of the visible
  // window — a chain of mergeable gaps can legitimately extend further than any fixed margin
  // (e.g. a long dense burst), and windowing candidates by margin truncates that chain, reporting
  // a smaller "count" than the run actually holds and making it drift/change as you pan. Only the
  // *output* (a dot's own x, or a bubble's mean x) is filtered to the strict visible range below.
  const byLane = new Map<number, LaidOutCommit[]>();
  for (const commit of layout.commits) {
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
