import type { ClusteredLayout, LaidOutCommit, LaidOutCapsule } from "./layout-graph";

export const ZOOM_MIN = 0.4;
export const ZOOM_MAX = 3;
export const READABLE_GAP_PX = 24;
export const HYSTERESIS_PX = 4;

export function smoothstep(x: number, edge0: number, edge1: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function zoomT(zoom: number): number {
  return smoothstep(zoom, ZOOM_MIN, ZOOM_MAX);
}

function blend(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export interface BlendedCommit {
  kind: "commit";
  hash: string;
  px: number;
  py: number;
}

export interface BlendedCapsule {
  kind: "capsule";
  laneIndex: number;
  hashes: string[];
  count: number;
  centerPx: number;
  centerPy: number;
  showDots: boolean;
}

export interface BlendResult {
  commits: BlendedCommit[];
  capsules: BlendedCapsule[];
}

function capsuleIdFor(hashes: string[]): string {
  return hashes.join(",");
}

export function blendLayout(
  layout: ClusteredLayout,
  zoom: number,
  prevShowDots?: Map<string, boolean>
): BlendResult {
  const t = zoomT(zoom);
  const expandedByHash = new Map(
    layout.expanded.nodes
      .filter((n): n is LaidOutCommit => n.kind === "commit")
      .map((n) => [n.hash, n])
  );
  const collapsedCommitByHash = new Map(
    layout.collapsed.nodes
      .filter((n): n is LaidOutCommit => n.kind === "commit")
      .map((n) => [n.hash, n])
  );
  const collapsedCapsules = layout.collapsed.nodes.filter(
    (n): n is LaidOutCapsule => n.kind === "capsule"
  );

  const commits: BlendedCommit[] = [];
  for (const [hash, expandedNode] of expandedByHash) {
    const collapsedCommit = collapsedCommitByHash.get(hash);
    let collapsedPx: number;
    let collapsedPy: number;
    if (collapsedCommit) {
      collapsedPx = collapsedCommit.px;
      collapsedPy = collapsedCommit.py;
    } else {
      const capsule = collapsedCapsules.find((c) => c.hashes.includes(hash))!;
      collapsedPx = capsule.px + capsule.radius;
      collapsedPy = capsule.py;
    }
    commits.push({
      kind: "commit",
      hash,
      px: blend(collapsedPx, expandedNode.px, t),
      py: blend(collapsedPy, expandedNode.py, t),
    });
  }

  const commitByHash = new Map(commits.map((c) => [c.hash, c]));
  const capsules: BlendedCapsule[] = [];
  for (const capsule of collapsedCapsules) {
    const members = capsule.hashes.map((h) => commitByHash.get(h)!);
    const centerPx = members.reduce((sum, m) => sum + m.px, 0) / members.length;
    const centerPy = members.reduce((sum, m) => sum + m.py, 0) / members.length;
    const sortedPx = members.map((m) => m.px).sort((a, b) => a - b);
    let minGap = Infinity;
    for (let i = 1; i < sortedPx.length; i++) {
      minGap = Math.min(minGap, sortedPx[i] - sortedPx[i - 1]);
    }
    const capsuleId = capsuleIdFor(capsule.hashes);
    const wasShowingDots = prevShowDots?.get(capsuleId) ?? false;
    const showDots = wasShowingDots
      ? minGap >= READABLE_GAP_PX - HYSTERESIS_PX
      : minGap >= READABLE_GAP_PX + HYSTERESIS_PX;
    capsules.push({
      kind: "capsule",
      laneIndex: capsule.laneIndex,
      hashes: capsule.hashes,
      count: capsule.count,
      centerPx,
      centerPy,
      showDots,
    });
  }

  return { commits, capsules };
}

export function findZoomForCapsule(
  layout: ClusteredLayout,
  hashes: string[],
  fromZoom: number
): number {
  const capsuleId = capsuleIdFor(hashes);
  const clearsAt = (zoom: number): boolean => {
    const capsule = blendLayout(layout, zoom).capsules.find(
      (c) => capsuleIdFor(c.hashes) === capsuleId
    );
    return capsule ? capsule.showDots : true;
  };

  if (!clearsAt(ZOOM_MAX)) return ZOOM_MAX; // best effort — can't clear the floor at all

  let lo = fromZoom;
  let hi = ZOOM_MAX;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (clearsAt(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}
