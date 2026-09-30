import type { CommitGraph, GraphCommit } from "../types";

export const SESSION_GAP_MINUTES = 20;
export const MIN_CLUSTER_SIZE = 3;

export interface CommitSession {
  laneIndex: number;
  hashes: string[]; // chronological, oldest first
}

export function findSessions(graph: CommitGraph): CommitSession[] {
  const byLane = new Map<number, GraphCommit[]>();
  for (const commit of graph.commits) {
    if (!byLane.has(commit.lane)) byLane.set(commit.lane, []);
    byLane.get(commit.lane)!.push(commit);
  }

  const sessions: CommitSession[] = [];
  for (const [laneIndex, laneCommits] of byLane) {
    const sorted = [...laneCommits].sort(
      (a, b) => Date.parse(a.authorDate) - Date.parse(b.authorDate)
    );
    let run: string[] = [];
    const flush = (): void => {
      if (run.length >= MIN_CLUSTER_SIZE) sessions.push({ laneIndex, hashes: run });
      run = [];
    };
    for (let i = 0; i < sorted.length; i++) {
      if (i === 0) {
        run = [sorted[i].hash];
        continue;
      }
      const gapMinutes =
        (Date.parse(sorted[i].authorDate) - Date.parse(sorted[i - 1].authorDate)) / 60000;
      if (gapMinutes <= SESSION_GAP_MINUTES) {
        run.push(sorted[i].hash);
      } else {
        flush();
        run = [sorted[i].hash];
      }
    }
    flush();
  }
  return sessions;
}
