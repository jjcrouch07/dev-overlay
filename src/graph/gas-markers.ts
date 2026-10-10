import type { GasLive } from "../gas/types";
import type { Ledger } from "./ledger-model";
import type { LedgerScene } from "./ledger-scene";
import type { CommitGraph } from "../types";

export interface GasMark {
  hash: string;
  shortHash: string;
  rowId: string;
  x: number;
  y: number;
  label: string;
  ver: string;
  /** Name of the Apps Script project (empty for a repo's root project). */
  project: string;
  onMain: boolean;
  /** Commits on main after this one, by date: every app's, not only this one's. */
  notLive: number;
  /** Of those, how many changed files in this app's own folder. Absent when git could not say. */
  relevant?: number;
  branchName?: string;
}
export interface GasNoMatch {
  label: string;
  ver: string;
  differing: string[];
}
export interface GasMarkers {
  marks: GasMark[];
  /** From the newest live version on main to main's newest commit (x of both), with the commit count between. */
  zone: { x: number; x1: number; notLive: number } | null;
  noMatch: GasNoMatch[];
}

export function deployLabel(projectName: string, d: { label: string }): string {
  return projectName ? `${d.label} · ${projectName}` : d.label;
}

export function buildGasMarkers(i: { scene: LedgerScene; ledger: Ledger; graph: CommitGraph; live: GasLive | undefined }): GasMarkers {
  const out: GasMarkers = { marks: [], zone: null, noMatch: [] };
  if (!i.live) return out;
  const byHash = new Map(i.graph.commits.map((c) => [c.hash, c]));
  const mainTimes = i.graph.commits.filter((c) => c.lane === 0).map((c) => Date.parse(c.authorDate));
  const rowY = new Map(i.scene.rows.map((r) => [r.id, r.y]));

  for (const project of i.live.projects) {
    for (const d of project.deployments) {
      if (d.error) continue;
      const label = deployLabel(project.name, d);
      if (d.matchHash === null) {
        out.noMatch.push({ label, ver: d.ver, differing: d.differing });
        continue;
      }
      const hash = d.matchHash;
      const commit = byHash.get(hash);
      const x = i.scene.xOfHash(hash);
      if (!commit || x === undefined) continue;
      const branch = commit.lane === 0 ? undefined : i.ledger.branches.find((r) => r.commitHashes.includes(hash));
      const rowId = branch ? branch.id : "main";
      const y = rowY.get(rowId) ?? rowY.get("main");
      if (y === undefined) continue;
      const onMain = rowId === "main";
      const t = Date.parse(commit.authorDate);
      const notLive = onMain && d.ver !== "HEAD" ? mainTimes.filter((m) => m > t).length : 0;
      const mark: GasMark = { hash, shortHash: hash.slice(0, 7), rowId, x, y, label, ver: d.ver, project: project.name, onMain, notLive };
      if (d.relevantBehind !== undefined) mark.relevant = d.relevantBehind;
      const branchName = branch?.names[0]?.name;
      if (branchName) mark.branchName = branchName;
      out.marks.push(mark);
    }
  }

  // The zone follows the newest numbered version on main. An older deployment lagging behind must not
  // paint a zone while the newest one is already up to date.
  const numbered = out.marks.filter((m) => m.onMain && m.ver !== "HEAD");
  if (numbered.length > 0) {
    const newest = numbered.reduce((a, b) => (b.x > a.x ? b : a));
    // Only commits that changed this app count; the rest of main's newer commits belong to other apps.
    const behind = newest.relevant ?? newest.notLive;
    if (behind > 0) {
      const mainXs = i.graph.commits.filter((c) => c.lane === 0).map((c) => i.scene.xOfHash(c.hash)).filter((x): x is number => x !== undefined);
      out.zone = { x: newest.x, x1: Math.max(newest.x, ...mainXs), notLive: behind };
    }
  }
  return out;
}
