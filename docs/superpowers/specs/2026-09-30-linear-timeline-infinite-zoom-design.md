# Commit graph: linear timeline, infinite zoom, date-range filter — design spec

## Purpose

The just-shipped continuous-bubble-zoom feature (`docs/superpowers/specs/2026-09-30-continuous-bubble-zoom-design.md`,
merged to `main`) blends between two precomputed layouts by a `t = smoothstep(zoom, 0.4, 3)`
factor, with the whole SVG's `width` attribute CSS-scaled by `zoom`. Live testing (this
session, confirmed with real numbers via an Artifact mockup) surfaced three problems:

1. A dense burst (e.g. 1-minute commit gaps) needs `zoom ≈ 3.0` — the fixed ceiling — to ever
   separate into individual dots. Some real bursts effectively never expand.
2. "Zoomed out" (0.4×) and "default" (1×) looked nearly identical, because the CSS
   width-scaling zoom compounds with the position blend in a way that's hard to predict from
   the constants alone.
3. There was no way to jump directly to, or filter the graph down to, a specific date range —
   only pan-by-scrolling after zooming in on the right area by trial and error.

This spec replaces the collapsed/expanded blend entirely with a real, linear time axis and a
`viewBox`-driven pan/zoom (the way a map or a vector editor zooms — shrinking/growing the
visible window, not CSS-stretching a fixed drawing), plus a date-range filter UI. This is a
simplification relative to what shipped this session, not an addition on top of it: the sqrt
spacing formula, the two-layout blend, the swap hysteresis, and the time-window session
detector are all removed, not extended.

Parent specs (superseded by this one for the graph's spacing/zoom mechanism; their lane
assignment and rendering conventions elsewhere still apply):
`docs/superpowers/specs/2026-09-28-coding-dashboard-design.md` (base `GraphCommit`/`GraphLane`
types, lane assignment — untouched by this spec too),
`docs/superpowers/specs/2026-09-30-clustered-time-graph-design.md`,
`docs/superpowers/specs/2026-09-30-continuous-bubble-zoom-design.md`.

## Non-goals

- Changing lane assignment (`build-graph.ts` — untouched, same boundary every prior graph
  spec has respected).
- A non-linear (log/hybrid) time scale. Considered and rejected in brainstorming: infinite
  zoom already solves "see everything, then see detail" without needing compression, and a
  non-uniform scale would make the date-range filter's drag-to-select not correspond
  visually to the time span selected.
- Literal mathematically-unbounded zoom. "Infinite" means no artificial UX ceiling like
  today's `ZOOM_MAX = 3` — there is still a practical zoom-in floor (Scope decisions) so the
  viewBox width never degrades toward a denormal float.
- Preserving "session" as a first-class concept. `cluster-commits.ts`'s time-window session
  detector is removed outright — confirmed via `grep` that nothing outside the graph layout
  imports `findSessions`/`CommitSession`, so there is no other consumer to preserve it for.
- Changing what a GitHub CI glyph or PR pill means, or how worktree markers work — only how
  a commit or cluster's position is computed and how zoom/pan/filter are driven.

## Scope decisions (from brainstorming)

| Decision | Rationale |
|----------|-----------|
| `x = (commitTime - epochStart) * PX_PER_MINUTE_BASE` — pure linear, no sqrt compression | Equal time spans occupy equal width at any zoom — required for a date-range filter to be visually honest (dragging "select Aug 1–15" should look proportional to what you dragged). |
| Zoom is `viewBox` resize, not CSS `width` scaling | Standard mechanism for genuinely unbounded zoom (map/vector-editor pattern) — no compounding scale factor to reason about, no float-drift ceiling from repeated multiplication. |
| Clustering is recomputed every render from current px-per-minute, not precomputed sessions | A burst that's "too dense to draw as separate dots" is a property of the *current zoom*, not a fixed fact about the commits — the same 5 commits are one bubble at low zoom and 5 dots at high zoom, purely geometrically, with no state to carry between renders. |
| Cluster threshold is 2+ commits (not 3+), purely pixel-distance-based | The old `MIN_CLUSTER_SIZE = 3` encoded "was this a coding session" (a judgment about the data). The new one encodes "would these overlap on screen" (a fact about the current render) — a lower bar is correct once the semantics change. |
| Zooming out clamps at the current filter's `[start, end]` (full history if unfiltered) | Matches the user's stated model: filter and zoom are the same `[visibleStart, visibleEnd]` state — "zoomed all the way out" means "as wide as what's currently filtered in," and seeing more requires widening the filter, not just scrolling past it. |
| Filter UI is both a draggable brush strip and paired date `<input type="date">` fields, kept in sync | Brush is fast/visual; date inputs are precise/typeable. Both write the same `[filterStart, filterEnd]` state. |
| Practical zoom-in floor (~1 minute of visible range) | Prevents `pxPerMinute` blowing up and the viewBox width degrading toward zero; nothing meaningful is lost since commit timestamps have no sub-minute resolution in this app's data model. |

## Architecture

```
src/
  graph/
    cluster-commits.ts     REMOVED
    layout-graph.ts        REWRITTEN
    blend-layout.ts        REMOVED
    cluster-visible.ts     NEW
  views/
    repo-detail-render.ts  MODIFIED
    graph-filter.ts        NEW
  types.ts                 unchanged
```

### `layout-graph.ts` (rewritten)

```typescript
export interface LaidOutCommit extends GraphCommit {
  kind: "commit";
  x: number; // = (Date.parse(authorDate) - epochStartMs) / 60000 * PX_PER_MINUTE_BASE
  y: number; // unchanged lane-based baseline math from today's laneY()
}

export interface TimelineLayout {
  commits: LaidOutCommit[]; // every commit, real position, no clustering applied here
  epochStartMs: number;     // earliest commit's authorDate, in ms — the x=0 reference point
  epochEndMs: number;       // latest commit's authorDate, in ms
}

export function layoutTimeline(graph: CommitGraph): TimelineLayout;
```

No `ClusteredLayout`, no `collapsed`/`expanded` pair, no `buildLayout`'s interval-merge sweep
— lane assignment already puts each commit on a lane (`build-graph.ts`, untouched); this file
now only converts a real timestamp to a real x. `PX_PER_MINUTE_BASE` is a single constant
(replacing `SPACING_MIN_PX`/`SPACING_MAX_PX`/`SPACING_K`) — tune once, applies uniformly, no
clamp needed since `viewBox` zoom is what changes apparent density, not the formula.

### `cluster-visible.ts` (new, pure)

```typescript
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

export function clusterVisible(
  layout: TimelineLayout,
  pxPerMinute: number,
  visibleStartMs: number,
  visibleEndMs: number
): VisibleNode[];
```

Sweep commits (already sorted by x from `layoutTimeline`) per lane, left to right: a run
merges while the next commit's real-time gap, multiplied by `pxPerMinute`, is `<
MIN_DOT_GAP_PX`. A run of length 1 stays a dot; length ≥ 2 becomes a bubble at the mean x of
its members. Only commits within `[visibleStartMs, visibleEndMs]` (plus a small margin, so a
cluster straddling the edge doesn't pop in/out abruptly) are considered — this is what makes
clustering "recomputed every render" cheap: it only ever processes what's on screen, not the
whole history.

### `repo-detail-render.ts` (modified)

- Replaces `zoom`/`ZOOM_MIN`/`ZOOM_MAX`/`applyZoom()` with `visibleStartMs`/`visibleEndMs`
  state and a `setVisibleRange(startMs, endMs)` function that clamps to the current filter
  bounds (or full history) and re-renders.
- `renderGraphContent()` computes `pxPerMinute = svgPixelWidth / ((visibleEndMs -
  visibleStartMs) / 60000)`, sets `viewBox` to the corresponding window in `x`-space, sets
  `width`/`height` attributes to the container's actual pixel size (no zoom multiplier), and
  calls `clusterVisible()` for the node list.
- Wheel-zoom narrows/widens `[visibleStartMs, visibleEndMs]` around the date under the
  cursor (computed by inverting the current `viewBox`/x mapping), instead of stepping a
  `zoom` variable.
- Drag-to-pan shifts both ends of the visible range together, clamped so `visibleStartMs`
  never goes below the filter's start or `visibleEndMs` above its end.
- `resolvePoint(hash, ...)` simplifies to look up a single real `x/y` (from the dot list) or
  a bubble's `centerX/y` (if the hash's cluster is currently a bubble) — no blended-position
  case, so there is no second anchor to disagree with (the root cause of this session's
  Critical review finding cannot recur structurally).
- `jumpToCommitHash`/`forceExpand`: replaced by "set `[visibleStartMs, visibleEndMs]` to a
  window narrow enough that the target's cluster has dissolved to a dot" — a direct
  computation (invert the clustering condition for the target's own adjacent real-time gaps),
  not a binary search, since there's no longer a bounded zoom range to search over.

### `graph-filter.ts` (new)

- Renders the brush strip (a small fixed-scale overview SVG spanning full history, with two
  drag handles) and the two `<input type="date">` fields.
- Owns `filterStartMs`/`filterEndMs`, defaulting to the repo's full commit range.
- On change (drag or date-input), calls back into `repo-detail-render.ts` to update both the
  filter bounds and the visible range (auto-fit, per the brainstorming decision) in one step.
- Clearing the filter (a "Reset" control) sets both back to full history and re-fits.

## Edge cases

- **Empty repo / single commit:** `epochEndMs - epochStartMs` is 0 — clamp the minimum
  filter/visible range to e.g. ±1 day around the single timestamp so `pxPerMinute` never
  divides by zero.
- **A cluster straddling the current viewBox edge:** decided by its mean `x`, not clipped —
  a cluster whose center is on-screen renders fully even if a member's real x is just past
  the edge; one whose center is off-screen doesn't render at all. Avoids a bubble looking
  sliced at the viewport boundary.
- **Very large history at full zoom-out:** `clusterVisible()` is O(n) over only the
  currently-visible commits (see above), so this is not worse than today's per-render cost;
  the DOM node count when zoomed in far enough to show many individual dots is the same
  concern the current design already has, unchanged by this spec.
- **Filter range containing zero commits:** render an empty-state message in the graph area
  instead of an empty SVG with no explanation.
- **Multi-lane branch/merge curves:** `resolvePoint` still resolves a hash to a drawable
  point (bubble center or own position) exactly as today, just against one real layout
  instead of two blended ones — strictly simpler, and the render layer's per-lane edge/curve
  drawing logic in `renderGraphContent()` is otherwise unchanged in shape.

## Testing

- `layout-graph.ts`: pure tests for `layoutTimeline()` — linear x math from real timestamps,
  `epochStartMs`/`epochEndMs` derivation, lane `y` unchanged from today's `laneY()`.
- `cluster-visible.ts`: pure tests for `clusterVisible()` — a run under the gap threshold
  merges into one bubble; the same commits split into separate dots once `pxPerMinute` grows
  enough (parametrize by `pxPerMinute`, not by a `zoom` value, since this module has no
  concept of zoom); a cluster's center excludes commits outside `[visibleStartMs,
  visibleEndMs]`; a lone commit never clusters with itself.
- `repo-detail-render.test.ts`: wheel-zoom narrows the viewBox around the cursor's date;
  drag-pan shifts the visible range without changing its width; the visible range can't be
  zoomed out past the current filter bounds; `jumpToCommitHash` narrows the visible range
  enough that the target's own cluster has dissolved to a dot, and lands within the current
  filter bounds.
- `graph-filter.ts` tests: dragging a brush handle updates `filterStartMs`/`filterEndMs` and
  triggers auto-fit; typing a date into either input does the same; Reset restores full
  history.
- All of today's threshold/hysteresis/swap-state tests in `blend-layout.test.ts` and the
  corresponding `repo-detail-render.test.ts` describe blocks are deleted with the code they
  tested, not ported forward — there is no equivalent state to test in the new design.

## Risks / open questions carried into implementation

- `PX_PER_MINUTE_BASE`'s starting value is not yet chosen — pick something that makes a
  typical day of commits readable at a "reset to fit all history" zoom for a modestly active
  repo, then tune live in Obsidian, same as every spacing constant in the prior two specs was
  tuned late.
- `MIN_DOT_GAP_PX = 20` is a starting value carried over from this session's earlier
  discussion, not measured against the new linear-scale rendering — re-check once built.
- The exact wheel-zoom "narrow/widen around cursor's date" math (the equivalent of a map's
  "zoom toward mouse position") needs care to avoid drift after repeated zoom steps — worth a
  dedicated unit test asserting the date under the cursor stays under the cursor across a
  zoom step, not just that the range narrows.
- `jumpToCommitHash`'s new direct computation (rather than a binary search) assumes a closed
  form for "narrow enough that this cluster dissolves" is easy to invert from
  `clusterVisible()`'s condition — likely true (it's a simple threshold on `pxPerMinute`) but
  should be verified against the real implementation, not assumed, given this session's own
  history of an "obviously simple" structural claim turning out wrong (the backward-curve
  bug in the prior redesign).
