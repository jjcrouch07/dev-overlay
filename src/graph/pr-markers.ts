import type { GithubStatusMap, OpenPr } from "../github/github-status";
import type { Ledger } from "./ledger-model";
import type { LedgerScene } from "./ledger-scene";

export const PR_BADGE_GAP_PX = 10;
export const PR_BADGE_HEIGHT_PX = 20;
export const PR_STACK_PX = 22;
export const PR_RING_RADIUS_PX = 7;
const WINDOW_MARGIN_PX = 12;
const CHAR_PX = 6.6;
const PAD_PX = 8;
const NUM_GAP_PX = 5;

export type PrCi = "passing" | "failing" | "running" | "none";

/** An open PR drawn as a badge after its branch's tip, with where its target branch's line ends. */
export interface PrMarker {
  id: string;
  pr: OpenPr;
  ci: PrCi;
  tipX: number;
  rowY: number;
  badgeX: number;
  badgeY: number;
  width: number;
  numText: string;
  numWidth: number;
  targetText: string;
  tooltip: string;
  target: { x: number; y: number } | null;
}

const CI_WORDS: Record<PrCi, string> = { passing: "CI passing", failing: "CI failing", running: "CI running", none: "no CI result" };

/** Where a row's line ends on screen, whichever side is longer; undefined when the row draws no line. */
function lineEnd(scene: LedgerScene, rowId: string): number | undefined {
  const strands = rowId === "main" ? (scene.trunk.rows[0]?.strands ?? []) : scene.strands.filter((s) => s.rowId === rowId);
  return strands.length === 0 ? undefined : Math.max(...strands.map((s) => s.x1));
}

/**
 * One marker per open PR whose head branch has a row and a tip inside the window. The branch is found by name,
 * not by commit, so a PR still shows when its tip commit was not among those asked about for CI.
 */
export function buildPrMarkers(i: { prs: OpenPr[]; ledger: Ledger; scene: LedgerScene; status?: GithubStatusMap }): PrMarker[] {
  const { ledger, scene } = i;
  const { left, right } = scene.trunk;
  const rowY = new Map(scene.rows.map((r) => [r.id, r.y]));
  const rowOfName = (name: string): string | undefined =>
    name === ledger.mainName ? "main" : ledger.branches.find((b) => b.names.some((n) => n.name === name))?.id;
  const stacked = new Map<string, number>();
  const out: PrMarker[] = [];
  for (const pr of i.prs) {
    const row = ledger.branches.find((b) => b.names.some((n) => n.name === pr.head));
    const y = row ? rowY.get(row.id) : undefined;
    if (!row || y === undefined) continue;
    const tip = row.sides.find((s) => s.side === "github") ?? row.sides[0];
    const tipX = tip ? scene.xOfHash(tip.tipHash) : undefined;
    if (tipX === undefined || tipX < left - WINDOW_MARGIN_PX || tipX > right + WINDOW_MARGIN_PX) continue;

    const targetRow = rowOfName(pr.base);
    const targetY = targetRow === undefined ? undefined : rowY.get(targetRow);
    const endX = targetRow === undefined ? undefined : lineEnd(scene, targetRow);
    const target =
      targetRow === undefined || targetRow === row.id || targetY === undefined || endX === undefined
        ? null
        : { x: Math.min(Math.max(endX, left), right), y: targetY };

    const ci: PrCi = i.status?.[pr.headHash]?.ciStatus ?? "none";
    const numText = `#${pr.number}`;
    const targetText = `→ ${pr.base}`;
    const numWidth = numText.length * CHAR_PX;
    const index = stacked.get(row.id) ?? 0;
    stacked.set(row.id, index + 1);
    out.push({
      id: `pr:${pr.number}`,
      pr,
      ci,
      tipX,
      rowY: y,
      badgeX: tipX + PR_BADGE_GAP_PX,
      badgeY: y + index * PR_STACK_PX,
      width: PAD_PX * 2 + numWidth + NUM_GAP_PX + targetText.length * CHAR_PX,
      numText,
      numWidth,
      targetText,
      tooltip: `${numText} ${pr.title} · ${pr.head} → ${pr.base} · by ${pr.author} · ${CI_WORDS[ci]}`,
      target,
    });
  }
  return out;
}
