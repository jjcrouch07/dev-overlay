import type { CommitGraph, Track, TrackModel } from "../types";
import { trackNames, type TrackName } from "./build-tracks";
import { formatShortDate } from "../format";

export interface LedgerBranchRow {
  kind: "branch";
  id: string;
  laneIndex: number;
  depth: number;
  names: TrackName[];
  colorSlot: number;
  commitHashes: string[];
  startedFrom: string;
  parentLane: number;
  forkHash: string | null;
  mergeHash: string | null;
  targetLane: number | null;
  inMain: boolean;
  /** The branch picked as the trunk (e.g. dev): work is merged into it, so it is never "not merged" itself. */
  isMergeTarget: boolean;
  endedText: string;
  where: string;
  tips: string[];
  /** One per side the branch name exists on; the scene draws one line for each. */
  sides: Array<{ side: "github" | "machine"; tipHash: string; runsOnTo?: string }>;
  /** Merged earlier, then kept going: where it merged and the commits added since. */
  partial?: { mergeHash: string; aheadHashes: string[]; targetName: string; targetRowId: string; dateText: string };
}

export interface LedgerNameRow {
  kind: "name";
  id: string;
  name: string;
  colorSlot: number;
  hash: string;
  onMain: boolean;
  dateText: string;
  where: string;
  tips: string[];
}

export interface Ledger {
  mainName: string;
  mainWhere: string;
  hasGithub: boolean;
  branches: LedgerBranchRow[];
  names: LedgerNameRow[];
}

function sidesWords(github: boolean, machine: boolean, hasGithub: boolean): string {
  if (!hasGithub) return "only on your machine";
  return github && machine ? "GitHub and your machine" : github ? "only on GitHub" : "only on your machine";
}

function whereOf(track: Track, hasGithub: boolean): string {
  const github = track.strands.find((s) => s.side === "github");
  const machine = track.strands.find((s) => s.side === "machine");
  let words = sidesWords(Boolean(github), Boolean(machine), hasGithub);
  if (github && machine && github.tipHash !== machine.tipHash) words += ", at different commits";
  if (track.staleLocal) words += `; your copy of ${track.staleLocal.name} is at a different commit`;
  return words;
}

/**
 * The rows of the ledger: the trunk's own facts, one row per branch that has commits of its own (a branch sits under the
 * branch it merged into, or under its fork parent when it has not merged), and one row per branch name that has no commits.
 */
export function buildLedger(graph: CommitGraph, model: TrackModel): Ledger {
  const byHash = new Map(graph.commits.map((c) => [c.hash, c]));
  const trackByLane = new Map(model.tracks.map((t) => [t.laneIndex, t]));
  const laneOf = (hash: string | null | undefined): number | undefined => (hash ? byHash.get(hash)?.lane : undefined);
  const dateOf = (hash: string | null | undefined): string => (hash ? (byHash.get(hash)?.authorDate ?? "") : "");
  const laneName = (lane: number): string => {
    const track = trackByLane.get(lane);
    return track ? (trackNames(track, model.hasGithub)[0]?.name ?? "") : "";
  };
  const trunk = trackByLane.get(0);
  // Where a branch that merged and kept going merged: the merge target picked for the repo when it is another branch with a
  // row of its own, else the trunk. (The target itself, and a branch whose merge went into main, point at main.)
  const partialTarget = (own: number, mergeHash: string): { targetName: string; targetRowId: string } => {
    // The link lands on the row that holds the merge commit, which is where the merge happened. The name is the picked target
    // (the branch the work is meant to reach), or the trunk when there is none or the branch is the target itself.
    const lane = laneOf(mergeHash) ?? 0;
    const targetLane = graph.lanes.find((l) => l.isMergeTarget)?.index;
    const named = targetLane !== undefined && targetLane !== own && targetLane !== 0 ? targetLane : lane;
    return { targetName: laneName(named), targetRowId: lane === 0 || !trackByLane.has(lane) ? "main" : `lane:${lane}` };
  };
  // A lane that is not a track (an alias pair gave up its lane) counts as main.
  const knownLane = (lane: number | undefined, own: number): number => (lane !== undefined && lane !== own && trackByLane.has(lane) ? lane : 0);

  const drafts = model.tracks
    .filter((t) => t.laneIndex !== 0 && !t.stub)
    .map((t) => ({
      t,
      parentLane: knownLane(laneOf(t.forkHash), t.laneIndex),
      targetLane: t.mergeHash ? knownLane(laneOf(t.mergeHash), t.laneIndex) : null,
    }));
  type Draft = (typeof drafts)[number];
  const draftByLane = new Map(drafts.map((d) => [d.t.laneIndex, d]));

  const inMain = (lane: number): boolean => {
    const seen = new Set<number>();
    let cursor = lane;
    while (cursor !== 0 && !seen.has(cursor)) {
      seen.add(cursor);
      const d = draftByLane.get(cursor);
      if (!d || d.targetLane === null) return false;
      cursor = d.targetLane;
    }
    return cursor === 0;
  };

  const forkTime = (d: Draft): number => Date.parse(dateOf(d.t.forkHash)) || 0;
  const childrenOf = (lane: number): Draft[] =>
    drafts
      .filter((d) => (d.targetLane ?? d.parentLane) === lane)
      .sort((a, b) => forkTime(a) - forkTime(b) || a.t.strands[0].name.localeCompare(b.t.strands[0].name));
  const ordered: Array<{ d: Draft; depth: number }> = [];
  const placed = new Set<number>();
  const visit = (lane: number, depth: number): void => {
    for (const d of childrenOf(lane)) {
      if (placed.has(d.t.laneIndex)) continue;
      placed.add(d.t.laneIndex);
      ordered.push({ d, depth });
      visit(d.t.laneIndex, depth + 1);
    }
  };
  // The branch picked as the trunk (e.g. Development) is the first row under main, with the branches that went into it below it.
  const pickedLane = graph.lanes.find((l) => l.isMergeTarget)?.index;
  const pickedDraft = pickedLane === undefined ? undefined : draftByLane.get(pickedLane);
  if (pickedDraft) {
    placed.add(pickedDraft.t.laneIndex);
    ordered.push({ d: pickedDraft, depth: 0 });
    visit(pickedDraft.t.laneIndex, 1);
  }
  visit(0, 0);
  for (const d of drafts) {
    if (placed.has(d.t.laneIndex)) continue; // two branches merged into each other: leave the loop at the top
    placed.add(d.t.laneIndex);
    ordered.push({ d, depth: 0 });
  }

  const branches: LedgerBranchRow[] = ordered.map(({ d, depth }) => {
    const { t } = d;
    const forkAt = dateOf(t.forkHash);
    const mergeAt = dateOf(t.mergeHash);
    return {
      kind: "branch",
      id: `lane:${t.laneIndex}`,
      laneIndex: t.laneIndex,
      depth,
      names: trackNames(t, model.hasGithub),
      colorSlot: t.strands[0].colorSlot,
      commitHashes: [...t.ticks],
      startedFrom: forkAt ? `${laneName(d.parentLane)} · ${formatShortDate(forkAt)}` : "—",
      parentLane: d.parentLane,
      forkHash: t.forkHash,
      mergeHash: t.mergeHash,
      targetLane: d.targetLane,
      inMain: inMain(t.laneIndex),
      isMergeTarget: graph.lanes.find((l) => l.index === t.laneIndex)?.isMergeTarget === true,
      endedText: d.targetLane === null ? "" : `→ ${laneName(d.targetLane)}${mergeAt ? ` · ${formatShortDate(mergeAt)}` : ""}`,
      where: whereOf(t, model.hasGithub),
      tips: [...new Set(t.strands.map((s) => s.tipHash))],
      sides: t.strands.map((s) => ({ side: s.side, tipHash: s.tipHash, ...(s.runsOnTo ? { runsOnTo: s.runsOnTo } : {}) })),
      ...(t.partialMerge
        ? {
            partial: {
              mergeHash: t.partialMerge.hash,
              aheadHashes: [...t.partialMerge.aheadHashes],
              ...partialTarget(t.laneIndex, t.partialMerge.hash),
              dateText: formatShortDate(dateOf(t.partialMerge.hash)),
            },
          }
        : {}),
    };
  });

  const names: LedgerNameRow[] = [];
  for (const n of model.namesOnTrunk ?? []) {
    names.push({
      kind: "name",
      id: `name:${n.name}@${n.hash.slice(0, 7)}`,
      name: n.name,
      colorSlot: n.colorSlot,
      hash: n.hash,
      onMain: true,
      dateText: formatShortDate(dateOf(n.hash)),
      where: sidesWords(n.side !== "machine", n.side !== "github", model.hasGithub),
      tips: [n.hash],
    });
  }
  for (const t of model.tracks) {
    if (t.laneIndex === 0 || !t.stub || t.onTrunk) continue; // a stub on another branch's commit
    // One row per name and commit; a name on both sides at the same commit is one row.
    const grouped = new Map<string, { name: string; colorSlot: number; hash: string; github: boolean; machine: boolean }>();
    for (const s of t.strands) {
      const key = `${s.name}\u0000${s.tipHash}`;
      const g = grouped.get(key) ?? { name: s.name, colorSlot: s.colorSlot, hash: s.tipHash, github: false, machine: false };
      g[s.side] = true;
      grouped.set(key, g);
    }
    for (const g of grouped.values()) {
      names.push({
        kind: "name",
        id: `name:${g.name}@${g.hash.slice(0, 7)}`,
        name: g.name,
        colorSlot: g.colorSlot,
        hash: g.hash,
        onMain: laneOf(g.hash) === 0,
        dateText: formatShortDate(dateOf(g.hash)),
        where: sidesWords(g.github, g.machine, model.hasGithub),
        tips: [g.hash],
      });
    }
  }
  names.sort((a, b) => (Date.parse(dateOf(a.hash)) || 0) - (Date.parse(dateOf(b.hash)) || 0) || a.name.localeCompare(b.name));

  return {
    mainName: trunk ? laneName(0) || "main" : "main",
    mainWhere: trunk ? whereOf(trunk, model.hasGithub) : "",
    hasGithub: model.hasGithub,
    branches,
    names,
  };
}
