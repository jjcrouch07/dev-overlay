import type { BranchTip, CommitGraph, FastForward, GraphCommit, GraphLane, Track, TrackModel, TrackStrand } from "../types";

export interface BuildTracksInput {
  graph: CommitGraph;
  localTips: BranchTip[];
  remoteTips: BranchTip[];
  trunkName: string;
}

const NEVER = "￿"; // sorts after every date: a branch that never landed comes last

// Where a branch's merge connector lands: the merge into the branch it joined on its way to the
// trunk when that merge is drawn, otherwise the commit where it entered the trunk.
function mergePointHash(lane: GraphLane, drawn: Map<string, GraphCommit>): string | null {
  const hash = lane.mergedInto && drawn.has(lane.mergedInto.hash) ? lane.mergedInto.hash : lane.mergeCommitHash;
  return hash && drawn.has(hash) ? hash : null;
}

const ESTIMATE_MAX_DAYS = 21;
const DAY_MS = 86_400_000;

const byDate = (a: GraphCommit, b: GraphCommit): number => a.authorDate.localeCompare(b.authorDate) || a.x - b.x;

export function buildTracks({ graph, localTips, remoteTips, trunkName }: BuildTracksInput): TrackModel {
  const hasGithub = remoteTips.some((tip) => tip.name === trunkName);
  const commitByHash = new Map(graph.commits.map((c) => [c.hash, c]));
  const ownByLane = new Map<number, GraphCommit[]>();
  for (const commit of graph.commits) {
    const list = ownByLane.get(commit.lane);
    if (list) list.push(commit);
    else ownByLane.set(commit.lane, [commit]);
  }
  const localByName = new Map(localTips.map((tip) => [tip.name, tip]));
  const remoteByName = new Map(remoteTips.map((tip) => [tip.name, tip]));
  const laneByName = new Map(graph.lanes.map((lane) => [lane.branchName, lane]));
  const laneMeta = new Map(graph.lanes.map((lane) => [lane.index, lane]));
  const slotOf = (name: string): number => laneByName.get(name)?.colorSlot ?? 0;

  // Rule 3: a local-only name L whose tip equals the tip of a different-named GitHub branch G,
  // where G's own local copy is absent or elsewhere, is G's bottom strand. They share one track.
  // The track is the lane that owns the commits (either lane may, depending on walk order).
  const pairByLane = new Map<number, { github: string; machine: string }>();
  const laneRemap = new Map<number, number>(); // the lane an alias pair gave up -> the lane that carries it
  const consumed = new Set<number>();
  const taken = new Set<string>();
  for (const local of [...localTips].sort((a, b) => a.name.localeCompare(b.name))) {
    if (remoteByName.has(local.name)) continue;
    const twin = remoteTips
      .filter((remote) => remote.tipHash === local.tipHash && remote.name !== local.name && !taken.has(remote.name))
      .filter((remote) => localByName.get(remote.name)?.tipHash !== remote.tipHash)
      .sort((a, b) => a.name.localeCompare(b.name))[0];
    const localLane = laneByName.get(local.name);
    const githubLane = twin ? laneByName.get(twin.name) : undefined;
    if (!twin || !localLane || !githubLane) continue;
    taken.add(twin.name);
    const githubOwns = (ownByLane.get(githubLane.index)?.length ?? 0) > 0;
    const localOwns = (ownByLane.get(localLane.index)?.length ?? 0) > 0;
    const primary = githubOwns || !localOwns ? githubLane : localLane;
    const other = primary === githubLane ? localLane : githubLane;
    consumed.add(other.index);
    laneRemap.set(other.index, primary.index);
    pairByLane.set(primary.index, { github: twin.name, machine: local.name });
  }

  const tracks: Track[] = [];
  for (const lane of graph.lanes) {
    if (consumed.has(lane.index)) continue;
    const own = ownByLane.get(lane.index) ?? [];
    const stub = own.length === 0;
    const pair = pairByLane.get(lane.index);
    const githubTip = remoteByName.get(pair?.github ?? lane.branchName);
    const machineTip = localByName.get(pair?.machine ?? lane.branchName);
    const strand = (side: TrackStrand["side"], tip: BranchTip): TrackStrand => ({
      side,
      name: tip.name,
      colorSlot: slotOf(tip.name),
      fromHash: lane.index === 0 ? null : stub ? tip.tipHash : lane.branchPointHash,
      tipHash: tip.tipHash,
    });
    const strands: TrackStrand[] = [];
    if (githubTip) strands.push(strand("github", githubTip));
    if (machineTip) strands.push(strand("machine", machineTip));
    if (strands.length === 0) continue;

    const mergeHash = !stub && lane.index !== 0 && lane.merged ? mergePointHash(lane, commitByHash) : null;
    if (mergeHash) {
      // A merge that exists on one side only is carried by that side's strand running on to it.
      const side = commitByHash.get(mergeHash)?.side;
      const carrier =
        side === "github"
          ? strands.find((s) => s.side === "github")
          : side === "local"
            ? strands.find((s) => s.side === "machine")
            : undefined;
      if (carrier) carrier.runsOnTo = mergeHash;
    }
    const staleCopy = pair ? localByName.get(pair.github) : undefined;
    tracks.push({
      laneIndex: lane.index,
      strands,
      ticks: own.map((c) => c.hash),
      stub,
      forkHash: lane.index === 0 ? null : stub ? strands[0].tipHash : lane.branchPointHash,
      mergeHash,
      ...(pair && staleCopy && githubTip && staleCopy.tipHash !== githubTip.tipHash
        ? { staleLocal: { name: staleCopy.name, tipHash: staleCopy.tipHash } }
        : {}),
    });
  }

  const fastForwards = findFastForwards(tracks, graph, commitByHash, laneRemap, hasGithub);
  const gone = new Set(tracks.filter((t) => t.fastForward).map((t) => t.laneIndex));
  const rowOrder = orderRows(tracks, laneMeta, commitByHash, laneRemap).filter((lane) => !gone.has(lane));

  const newest = (include: (c: GraphCommit) => boolean): string | undefined =>
    graph.commits
      .filter(include)
      .reduce<GraphCommit | undefined>((best, c) => (!best || byDate(c, best) > 0 ? c : best), undefined)?.hash;
  const newestLocalHash = newest((c) => c.side !== "github");
  const githubNewestHash = hasGithub ? newest((c) => c.side !== "local") : undefined;

  return {
    tracks,
    rowOrder,
    hasGithub,
    ...(fastForwards.length > 0 ? { fastForwards } : {}),
    ...(newestLocalHash ? { newestLocalHash } : {}),
    ...(githubNewestHash ? { githubNewestHash } : {}),
  };
}

/**
 * Marks stubs whose tip is a trunk commit (and that have no stale local copy) as fast-forwards and returns one
 * entry per name and commit, oldest commit first. The estimate for each commit is the trunk commits since the
 * previous fast-forward commit, going back no more than ESTIMATE_MAX_DAYS.
 */
function findFastForwards(
  tracks: Track[],
  graph: CommitGraph,
  commitByHash: Map<string, GraphCommit>,
  laneRemap: Map<number, number>,
  hasGithub: boolean
): FastForward[] {
  const trunk = graph.commits.filter((c) => (laneRemap.get(c.lane) ?? c.lane) === 0).sort(byDate);
  const indexOf = new Map(trunk.map((c, i) => [c.hash, i]));
  const found: Array<{ name: string; colorSlot: number; hash: string; side: FastForward["side"] }> = [];
  for (const track of tracks) {
    if (track.laneIndex === 0 || !track.stub || track.staleLocal) continue;
    if (!track.strands.every((s) => indexOf.has(s.tipHash))) continue;
    track.fastForward = true;
    const entries = new Map<string, { name: string; colorSlot: number; hash: string; github: boolean; machine: boolean }>();
    for (const s of track.strands) {
      const key = `${s.name}\u0000${s.tipHash}`;
      const entry = entries.get(key) ?? { name: s.name, colorSlot: s.colorSlot, hash: s.tipHash, github: false, machine: false };
      entry[s.side] = true;
      entries.set(key, entry);
    }
    for (const e of entries.values()) {
      found.push({ name: e.name, colorSlot: e.colorSlot, hash: e.hash, side: !hasGithub || (e.github && e.machine) ? "both" : e.github ? "github" : "machine" });
    }
  }
  found.sort((a, b) => indexOf.get(a.hash)! - indexOf.get(b.hash)! || a.name.localeCompare(b.name));
  const hashIndexes = [...new Set(found.map((f) => indexOf.get(f.hash)!))];
  return found.map((f) => {
    const at = indexOf.get(f.hash)!;
    const previous = hashIndexes.filter((i) => i < at).pop() ?? -1;
    const oldest = Date.parse(commitByHash.get(f.hash)!.authorDate) - ESTIMATE_MAX_DAYS * DAY_MS;
    const estimate = trunk.slice(previous + 1, at + 1).filter((c) => Date.parse(c.authorDate) >= oldest).map((c) => c.hash);
    return { ...f, estimate };
  });
}

/**
 * Top row first. The trunk is the root. A stub sits directly below the track its tip commit is on,
 * and a branch that merged into another branch sits below that branch; everything else sits below
 * the trunk. Siblings keep the existing reading order: when they landed, then last touched, then name.
 */
function orderRows(
  tracks: Track[],
  laneMeta: Map<number, GraphLane>,
  commitByHash: Map<string, GraphCommit>,
  laneRemap: Map<number, number>
): number[] {
  const trackByLane = new Map(tracks.map((t) => [t.laneIndex, t]));
  const dateOf = (hash: string | null | undefined): string => (hash ? (commitByHash.get(hash)?.authorDate ?? "") : "");

  const anchorOf = (track: Track): number => {
    const lane = laneMeta.get(track.laneIndex)!;
    const raw = track.stub
      ? commitByHash.get(track.strands[0].tipHash)?.lane
      : lane.mergedInto && commitByHash.has(lane.mergedInto.hash)
        ? commitByHash.get(lane.mergedInto.hash)!.lane
        : 0;
    const resolved = raw === undefined ? 0 : (laneRemap.get(raw) ?? raw);
    return resolved !== track.laneIndex && trackByLane.has(resolved) ? resolved : 0;
  };

  const anchors = new Map(tracks.filter((t) => t.laneIndex !== 0).map((t) => [t.laneIndex, anchorOf(t)]));
  // Two branches that merged into each other would loop: send the one that closes the loop to the trunk.
  for (const laneIndex of anchors.keys()) {
    const seen = new Set([laneIndex]);
    let cursor = anchors.get(laneIndex)!;
    while (cursor !== 0) {
      if (seen.has(cursor)) {
        anchors.set(laneIndex, 0);
        break;
      }
      seen.add(cursor);
      cursor = anchors.get(cursor) ?? 0;
    }
  }

  const rank = (t: Track) => {
    const lane = laneMeta.get(t.laneIndex)!;
    return {
      landed: lane.mergeCommitHash ? dateOf(lane.mergeCommitHash) : NEVER,
      tipped: t.strands.map((s) => dateOf(s.tipHash)).reduce((a, b) => (b > a ? b : a), ""),
      name: t.strands[0].name,
    };
  };
  const compare = (a: Track, b: Track): number => {
    const ra = rank(a);
    const rb = rank(b);
    return ra.landed.localeCompare(rb.landed) || ra.tipped.localeCompare(rb.tipped) || ra.name.localeCompare(rb.name);
  };

  const children = new Map<number, Track[]>();
  for (const track of tracks) {
    if (track.laneIndex === 0) continue;
    const anchor = anchors.get(track.laneIndex) ?? 0;
    children.set(anchor, [...(children.get(anchor) ?? []), track]);
  }
  const rowOrder: number[] = [];
  const visit = (laneIndex: number): void => {
    rowOrder.push(laneIndex);
    for (const child of [...(children.get(laneIndex) ?? [])].sort(compare)) visit(child.laneIndex);
  };
  if (trackByLane.has(0)) visit(0);
  return rowOrder;
}

export interface TrackName {
  name: string;
  colorSlot: number;
  /** Set when the name exists on one side only (and GitHub has a copy of the trunk to compare with). */
  note?: "name only on your machine" | "name only on GitHub";
}

/**
 * The names a track speaks for, in strand order, for the rail. A name on both sides (including a
 * stale copy of a GitHub name on your machine) has no note.
 */
export function trackNames(track: Track, hasGithub: boolean): TrackName[] {
  const order: string[] = [];
  const info = new Map<string, { colorSlot: number; github: boolean; machine: boolean }>();
  const add = (name: string, colorSlot: number, side: TrackStrand["side"]): void => {
    let entry = info.get(name);
    if (!entry) {
      entry = { colorSlot, github: false, machine: false };
      info.set(name, entry);
      order.push(name);
    }
    entry[side] = true;
  };
  for (const s of track.strands) add(s.name, s.colorSlot, s.side);
  if (track.staleLocal) {
    const stale = track.staleLocal;
    add(stale.name, track.strands.find((s) => s.name === stale.name)?.colorSlot ?? 0, "machine");
  }
  return order.map((name) => {
    const e = info.get(name)!;
    const note: TrackName["note"] =
      !hasGithub || (e.github && e.machine) ? undefined : e.machine ? "name only on your machine" : "name only on GitHub";
    return { name, colorSlot: e.colorSlot, ...(note ? { note } : {}) };
  });
}

/**
 * A model for a graph that was built without tip lists (a hand-made graph in a test, say): every
 * lane is on your machine unless it says it is on GitHub, ending at its newest commit.
 */
export function tracksFromGraph(graph: CommitGraph): TrackModel {
  const localTips: BranchTip[] = [];
  const remoteTips: BranchTip[] = [];
  for (const lane of graph.lanes) {
    const own = graph.commits.filter((c) => c.lane === lane.index);
    const tipHash = own.length > 0 ? own[own.length - 1].hash : lane.branchPointHash;
    if (!tipHash) continue;
    if (lane.onGithub) remoteTips.push({ name: lane.branchName, tipHash });
    if (lane.onMachine ?? !lane.onGithub) localTips.push({ name: lane.branchName, tipHash });
  }
  return buildTracks({ graph, localTips, remoteTips, trunkName: graph.lanes[0]?.branchName ?? "main" });
}
