# Coding Dashboard V3 — time-aware spacing + session clustering + zoom-expand design spec

## Purpose

Fixes the commit graph's spacing: `layout-graph.ts` currently places every commit at a fixed
`COMMIT_SPACING = 150px` regardless of real elapsed time (`x` is a chronological *index*, not a
time value). A burst of commits minutes apart consumes the same width as commits weeks apart —
a busy session renders as an unreadably long line.

Replaces index-based spacing with elapsed-time-based spacing, and adds session clustering for
genuine bursts: consecutive commits (per lane) inside a short time window collapse into one
capsule node. Capsules expand back into their individual, clickable commits when the user zooms
in past a threshold; zooming back out re-collapses them. Both regimes use the same underlying
time-scale spacing formula — clustering only changes whether a session's members get individual
positions or one shared capsule.

Parent spec: `docs/superpowers/specs/2026-09-28-coding-dashboard-design.md` (defines
`GraphCommit`/`GraphLane`/`CommitGraph`, which this spec extends, and the lane-assignment
algorithm in `build-graph.ts`, which this spec does not change).

## Non-goals

- Changing lane assignment (`build-graph.ts`'s branch/merge/trunk logic is untouched — this
  spec only changes horizontal position and, for sessions, whether a run of commits gets one
  node or many).
- Per-viewport or per-cluster independent expand/collapse. Expansion is global: crossing the
  zoom threshold flips every capsule in the graph at once. (Considered and rejected — see Scope
  decisions.)
- A fully proportional (linear) time scale. Rejected during design: sub-pixel for real bursts,
  unbounded graph width for long-lived repos. See the design artifact linked in Scope decisions.
- Changing what a GitHub CI glyph or PR pill *means* — only where they render when their commit
  is inside a collapsed capsule (see Edge cases).

## Scope decisions (from brainstorming)

Design explored visually in an Artifact-based mockup during brainstorming (options A–D plus a
zoom-dependent-spacing idea); this spec implements the combination the user picked: **D
(session clustering) + the zoom-expand idea**, not standalone sqrt-scale spacing (B) alone,
and not D without zoom.

| Decision | Rationale |
|----------|-----------|
| Spacing formula: `gapPx = clamp(SPACING_MIN_PX, SPACING_MAX_PX, SPACING_K * sqrt(elapsedMinutes))` | Compresses dense bursts, caps long idle gaps, stays proportional in between — mocked as option B. Same formula drives spacing in both collapsed and expanded regimes. |
| Session = consecutive commits on the *same lane* with gaps ≤ `SESSION_GAP_MINUTES`, collapsed only if the run has ≥ `MIN_CLUSTER_SIZE` commits | A 1–2 commit gap isn't worth a capsule — plain spacing already handles it. Per-lane (not global) so an active feature branch and a quiet trunk aren't forced into the same session. |
| Capsule label is a count only (`"5 commits"`), no duration | User call: the time range added noise without adding value at a glance. |
| Multi-lane sessions get one capsule per lane, aligned to the same x-span, with branch/merge curves connecting capsule edges instead of individual commits | Mocked and approved as-is; keeps a multi-branch burst reading as one session block. |
| Zoom-triggered expand is global, not per-viewport | Simpler and predictable — matches what was mocked. Per-viewport expand (only capsules currently visible) was considered and explicitly rejected: it would need scroll-position tracking in the render data, and partial relayout while scrolling is a much larger, jumpier feature for uncertain benefit. |
| Crossing `ZOOM_EXPAND_THRESHOLD` swaps the *entire* rendered layout (positions + `viewBox`), not just the CSS zoom scale | Today's zoom is a pure CSS scale over one fixed layout (`repo-detail-render.ts`'s `applyZoom()`). A capsule swapping for real commits is a structural change, not a bigger picture of the same one — needs two precomputed position sets and a switch between them. |
| A worktree-jump or `scrollToHash` targeting a hash inside a collapsed capsule force-expands (crosses the zoom to at least the threshold) before scrolling/flashing | User call: jump should always land on the real commit, never on "somewhere inside this capsule." |

## Architecture

```
src/
  graph/
    cluster-commits.ts     NEW — pure: CommitGraph -> CommitSession[]
    layout-graph.ts         REWRITTEN — time-scale spacing; returns both collapsed and
                             expanded layouts, each with its own node/edge list and viewBox
  types.ts                  + CommitSession, ClusteredNode; GraphCommit.x removed (was an
                             index — no longer meaningful once spacing is time-derived;
                             positions live entirely in the layout output, not the graph)
  views/
    repo-detail-render.ts   zoom crossing ZOOM_EXPAND_THRESHOLD swaps which layout is drawn;
                             capsule node rendering; jumpToCommitHash resolves a hash inside a
                             capsule to that capsule, force-expands, then scrolls/flashes
```

### `cluster-commits.ts`

```typescript
export const SESSION_GAP_MINUTES = 20;
export const MIN_CLUSTER_SIZE = 3;

export interface CommitSession {
  laneIndex: number;
  hashes: string[]; // chronological, oldest first
}

/** Consecutive-in-time runs per lane; only runs with >= MIN_CLUSTER_SIZE commits are returned. */
export function findSessions(graph: CommitGraph): CommitSession[]
```

Walks each lane's commits in chronological order (as already sorted for edge-drawing in
`repo-detail-render.ts` today — this logic gets its own home here instead), splitting into runs
wherever the gap to the previous commit exceeds `SESSION_GAP_MINUTES`, keeping only runs meeting
`MIN_CLUSTER_SIZE`.

### `layout-graph.ts`

```typescript
export const SPACING_MIN_PX = 40;
export const SPACING_MAX_PX = 220;
export const SPACING_K = 26;
export const ZOOM_EXPAND_THRESHOLD = 2.0;
export const CAPSULE_WIDTH_PX = 150;

export interface LaidOutCommit extends GraphCommit {
  kind: "commit";
  px: number;
  py: number;
}

export interface LaidOutCapsule {
  kind: "capsule";
  laneIndex: number;
  hashes: string[];
  count: number;
  px: number;      // left edge
  py: number;
  width: number;    // fixed width regardless of count — CAPSULE_WIDTH_PX
}

export type LaidOutNode = LaidOutCommit | LaidOutCapsule;

export interface GraphLayout {
  nodes: LaidOutNode[];
  viewBox: { minX: number; minY: number; width: number; height: number };
}

export interface ClusteredLayout {
  collapsed: GraphLayout;   // sessions rendered as capsules
  expanded: GraphLayout;    // every commit individually positioned
}

export function layoutGraph(graph: CommitGraph): ClusteredLayout
```

Both regimes derive x-position from the same time-scale formula over real chronological order;
they differ only in whether a session's member commits get individual `px`s (`expanded`) or are
replaced by one `LaidOutCapsule` spanning `CAPSULE_WIDTH_PX` (`collapsed`). Lane→`py` mapping is
unchanged from today's `BASELINE_Y`/`LANE_HEIGHT` math. Each regime computes its own `viewBox`
since collapsed sessions make the collapsed layout narrower than the expanded one.

## Data flow

1. `repo-detail-view.ts`'s `refresh()` calls `buildCommitGraph()` exactly as today (untouched).
2. `layoutGraph(graph)` now returns a `ClusteredLayout` instead of a flat `LaidOutCommit[]`.
3. `repo-detail-render.ts` tracks `zoom` as it does today, plus a derived `expanded = zoom >=
   ZOOM_EXPAND_THRESHOLD` boolean. It draws nodes/edges from `layout.expanded` when `expanded`
   is true, `layout.collapsed` otherwise, and sets the SVG's `viewBox` from whichever regime is
   active. Crossing the threshold (either direction) re-runs the node/edge drawing against the
   other regime; `applyZoom()`'s width/height scaling continues to apply on top, unchanged.
4. `jumpToCommitHash(hash)`: if `hash` belongs to a capsule in `layout.collapsed` and the graph
   is currently in collapsed mode, force `zoom = max(zoom, ZOOM_EXPAND_THRESHOLD)`, re-render
   against `layout.expanded`, then scroll/flash the real commit exactly as today.

## Error handling / edge cases

- A worktree's tip commit lands inside a still-collapsed capsule → the capsule itself gets the
  diamond marker (not a member commit, which isn't rendered in collapsed mode); the existing
  per-lane legend folder glyph is unaffected. On force-expand (jump), the diamond moves to the
  real commit as today.
- GitHub CI glyph / PR pill for a commit inside a collapsed capsule → aggregate onto the
  capsule: CI glyph shows the worst status across member commits (`failing` > `running` >
  `passing` > none shown); a PR pill shows if any member is a PR head, using that PR's number.
  Once expanded, glyphs/pills render per-commit exactly as today (unaffected by this spec).
- A session with a merge commit as its *last* member (i.e., the branch's own merge-back point is
  inside its own session) — the merge curve draws from the capsule's edge, matching the
  mocked multi-branch behavior, not from the individual merge commit.
- Capsule hover/tooltip: shows the commit count and lane name (no member message list — same
  "count only" minimalism as the label; a user who wants the messages zooms in).
- Repo with no session anywhere (e.g. slow-moving solo repo) → `collapsed` and `expanded`
  layouts are identical; zero behavior change from time-scale spacing alone.

## Testing

- `cluster-commits.ts`: pure unit tests — a dense burst forms one session; commits spaced past
  `SESSION_GAP_MINUTES` don't merge; a run under `MIN_CLUSTER_SIZE` isn't returned as a session;
  two lanes with overlapping timestamps produce independent per-lane sessions.
- `layout-graph.ts`: unit tests per regime — collapsed layout places a session as one capsule at
  the expected `px`/`width`; expanded layout gives every commit its own `px`; spacing between
  two individually-positioned commits matches the clamp formula at a few representative
  elapsed-time values (near-zero, mid-range, past `SPACING_MAX_PX`'s clamp point); a repo with
  no sessions produces identical `collapsed`/`expanded` output.
- `repo-detail-render.ts`: extends existing render-test suite — fixture graph with a session
  renders a capsule node in collapsed mode and individual nodes once `zoom` starts at/above
  `ZOOM_EXPAND_THRESHOLD`; crossing the threshold via the zoom buttons swaps rendered node count;
  `jumpToCommitHash` on a hash inside a capsule forces expansion before scrolling (assert `zoom`
  ends >= threshold and the target commit's own node, not the capsule, receives the scroll/flash);
  GitHub glyph aggregation onto a capsule (worst-of CI status, PR pill from any member).
- `repo-detail-view.ts` wiring is not unit tested (Obsidian dependency, same as existing V1/V2
  code) — verified via `tsc` + manual check per established pattern.

## Setup Required

None beyond what V1/V2 already require — this is a rendering/layout change only.
