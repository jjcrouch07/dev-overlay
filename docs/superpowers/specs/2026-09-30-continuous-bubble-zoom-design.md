# Commit graph capsule redesign — circle bubble + continuous zoom-driven spacing

## Purpose

V3 (`docs/superpowers/specs/2026-09-30-clustered-time-graph-design.md`, merged `f998223`)
introduced session clustering (bursts collapse into a capsule) and a hard zoom threshold
(`ZOOM_EXPAND_THRESHOLD`) that swaps between two fully separate precomputed layouts —
`collapsed` (capsules) and `expanded` (every commit individual). Live-tested in Obsidian; two
problems reported:

1. The capsule is a wide pill (`CAPSULE_WIDTH_PX = 150`) with left/right edge-picking logic
   for curves (`resolveEdgePoint`) — the trickiest, buggiest part of V3.
2. Zoom today just CSS-scales the whole SVG uniformly until it crosses the threshold, at
   which point the entire layout jump-cuts to a structurally different one. A burst's
   *relative* cramping never changes with zoom below the threshold, and looks identical at
   any zoom level until the jump-cut.

This spec replaces the pill with a circle bubble (single point, no edge-picking) and replaces
the discrete `collapsed`/`expanded` swap with continuous, per-commit position blending driven
by zoom — a burst's commits visibly separate out of the bubble as you zoom in, and re-merge as
you zoom out, with the bubble→individual-dots render swap happening once a capsule's members
are legibly spaced rather than at one fixed zoom number.

Parent specs: `docs/superpowers/specs/2026-09-28-coding-dashboard-design.md` (base graph
types, lane assignment — untouched), `docs/superpowers/specs/2026-09-30-clustered-time-graph-design.md`
(session detection, time-scale spacing formula, capsule concept — all still apply; this spec
only changes the capsule's *shape* and the *transition mechanism* between clustered and
unclustered).

## Non-goals

- Changing session detection (`cluster-commits.ts`'s `findSessions` — untouched).
- Changing the underlying spacing formula's shape (`clamp(SPACING_MIN_PX, SPACING_MAX_PX,
  SPACING_K * sqrt(elapsedMinutes))`) — untouched, still drives both `buildLayout` calls.
- Changing lane assignment (`build-graph.ts` — untouched, per the parent spec's own
  non-goal).
- Per-capsule independent transition *ranges* — every capsule blends against the same global
  `t(zoom)` curve (see Scope decisions). A capsule's *swap point* (bubble→dots) is still
  per-capsule, driven by its own member spacing crossing a shared floor value — that's
  different from each capsule having its own zoom range.
- Throttling the zoom-tick rebuild. Shipping unthrottled; `renderGraphContent()` is O(n) and
  likely fine — add throttling only if real use in Obsidian shows jank (see Risks).

## Scope decisions (from brainstorming)

| Decision | Rationale |
|----------|-----------|
| `t = smoothstep(zoom, ZOOM_MIN, ZOOM_MAX)` — blend spans the *entire* zoom control range (0.4–3), one global `t` | Simplest: one formula, no new per-session config. Considered a narrow band (e.g. 1–2) closer to today's threshold, and a per-capsule range (density-dependent) — deferred as unnecessary complexity for a first cut. |
| Bubble→dots swap is per-capsule, gated on a fixed `READABLE_GAP_PX` floor over blended adjacent-member spacing | A packed capsule and a loose capsule shouldn't swap at the same zoom level — the loose one can legibly separate sooner. Global-t-threshold-for-swap was considered and rejected: it decouples the swap from what's actually being measured (legibility of the resulting spacing). |
| Capsule becomes a `<circle>` with a centered count `<text>`, fixed radius (not blended) | Confirmed by user after live-testing V3's pill. Fixed radius keeps the bubble's own visual size stable while its *position* and the *space reserved around it* blend continuously. |
| `resolveEdgePoint`'s `left`/`right`/`otherPx` edge-picking logic deleted entirely; curves target a capsule's blended center point | A circle has one point, not two edges — the whole reason that logic existed disappears. Also retires the "3+ lane backward curve" residual noted in V3's handoff as a Failed-Approaches item — to be re-verified against the existing fuzzer/canary tests once built, not assumed fixed as a side effect. |
| Bubble center itself blends by the same `t`, averaged over member positions — not frozen at the collapsed position until swap | Keeps the bubble drifting slightly as zoom approaches the swap point instead of sitting static then jump-cutting into dots. Cheap: same blend formula already computed per-member. |
| Small hysteresis band on the swap (must clear the floor by a margin before swapping in either direction) | Avoids flicker for a capsule sitting right at the floor during a slow zoom drag. |
| Ship the zoom-tick rebuild unthrottled first | `renderGraphContent()` is already a full O(n) DOM rebuild used today on every threshold crossing and every discrete zoom-button click; wheel-zoom firing it more often is a quantity change, not a new code path. Premature throttling adds complexity (rAF coalescing, stale-frame handling) for a perf problem not yet confirmed to exist at this app's typical repo sizes. |

## Architecture

```
src/
  graph/
    layout-graph.ts   MODIFIED
      - CAPSULE_WIDTH_PX (150, rect width) -> BUBBLE_RADIUS_PX (circle radius; reuses
        CAPSULE_HEIGHT/2's old value, 14px)
      - LaidOutCapsule: width removed, radius added (fixed, informational — layout math
        below treats a capsule's footprint as 2*radius, same role CAPSULE_WIDTH_PX played)
      - buildLayout()'s interval-merge sweep: UNCHANGED shape, just a smaller unit width
        for capsules (2*radius instead of 150)
      - ClusteredLayout.collapsed / .expanded: UNCHANGED as data shapes — both still
        produced by buildLayout(), one with sessions collapsed, one without. What changes
        is how the render layer *uses* them (continuous blend, not a discrete pick)
      - ZOOM_EXPAND_THRESHOLD: REMOVED
  views/
    repo-detail-render.ts   MODIFIED
      - usingExpanded / activeLayout(): REMOVED
      - blendedNodes(zoom): NEW — per-render-frame function producing one array of
        {hash/capsuleId, px, py, ...} blended by t(zoom) between collapsed and expanded
        coordinates, plus per-capsule swap state (bubble vs dots)
      - resolveEdgePoint(): edge-picking (`left`/`right`/`otherPx`) logic REMOVED; capsule
        endpoints resolve to their blended center directly
      - applyZoom(): calls renderGraphContent() every tick instead of only on threshold
        crossing
      - forceExpand()/jumpToCommitHash(): reworked to solve for a zoom value that clears
        the target capsule's own gap floor, not a fixed global threshold
      - capsule rendering block: <rect> -> <circle>, drop width/left-edge math
  styles.css   MODIFIED — .cd-capsule (rect-shaped rules) -> circle-shaped equivalents
```

## Position blending

Every commit hash gets two coordinates per render, both already produced by the existing
`buildLayout()`:

- `collapsedPx/py` — from `buildLayout(graph, sessions)` (session members collapse to their
  capsule's position; non-members keep their own time-scaled position, shifted by whatever
  space capsules in this layout occupy).
- `expandedPx/py` — from `buildLayout(graph, [])` (every commit individual, today's
  `expanded`).

```
t = smoothstep(zoom, ZOOM_MIN, ZOOM_MAX)   // 0 at zoom=0.4, 1 at zoom=3, smoothstep between
px = collapsedPx + (expandedPx - collapsedPx) * t
py = collapsedPy + (expandedPy - collapsedPy) * t   // lanes don't move today, but keep
                                                      // symmetric in case that ever changes
```

`smoothstep(zoom, a, b)`: clamp `x = (zoom - a) / (b - a)` to `[0, 1]`, return `x*x*(3 - 2*x)`.
Standard ease — flat tangent at both ends so the blend doesn't visibly "snap" starting or
finishing.

`t` is computed once per `renderGraphContent()` call, applied to every node. This is the same
per-commit blend for capsule members and non-members alike — non-member positions still move
slightly because the *other* capsules around them occupy a different footprint in the
collapsed vs. expanded layout (150px-equivalent-now-28px bubble vs. full unrolled span).

## Bubble (capsule) rendering

A capsule's own render position: average of its members' blended `px/py` (same `t`, applied
per-member as above, then averaged) — not the raw `collapsedPx` — so the bubble visibly drifts
as `t` increases, even before the swap to individual dots.

Radius is fixed at `BUBBLE_RADIUS_PX` (14px, `CAPSULE_HEIGHT/2`'s old value) — not blended.
Rendered as `<circle>` + a centered `<text>` count, both as SVG-level siblings (not nested —
V3's Failed Approaches noted a `<rect>` can't contain renderable children; a `<circle>` can't
either).

## Bubble → dots render swap

Per capsule, independent of other capsules:

```
minGap = min over adjacent (by px) member pairs of |px_i+1 - px_i|   // blended positions
showDots = minGap >= READABLE_GAP_PX + HYSTERESIS_PX   (if currently showing bubble)
         | minGap >= READABLE_GAP_PX - HYSTERESIS_PX   (if currently showing dots)
```

`READABLE_GAP_PX = 24` (roughly `NODE_RADIUS * 2 * 2` — enough room for two adjacent node
circles plus a visible gap; tune after visual check in Obsidian, not treated as load-bearing
precision). `HYSTERESIS_PX = 4`.

Swap state (`showDots` per capsule) is *not* stored across renders — recomputed fresh each
`renderGraphContent()` from the current `zoom`, using the same hysteresis math evaluated
against the *previous* rendered state read off the live DOM (does this capsule's `<circle>`
currently exist?) rather than a separate tracked variable, to avoid a second source of truth.
If simpler in practice to track a small `Map<capsuleId, boolean>` across renders instead,
that's an acceptable implementation-time substitution — behavior, not mechanism, is the spec.

While `showDots` is false: render the bubble only, at its blended center, with the aggregate
CI/PR/worktree-marker treatment V3 already has (worst-of CI rank, first PR found, diamond
marker if any member is a worktree tip) — unchanged from V3.

While `showDots` is true: render each member as an individual commit node (circle/diamond,
message, meta, CI/PR glyphs — all unchanged from how a non-clustered commit renders today) at
its own blended position, plus intra-lane edges between them. No bubble drawn for this
capsule.

## Edge resolution (`resolveEdgePoint` replacement)

Old signature took `edge: "left" | "right"` and `otherPx` to pick which side of a pill to
target and flip it when the curve would otherwise run backward. New version:

```
function resolvePoint(hash, commitsByHash, capsulesByMemberHash): {px, py} | undefined {
  const commit = commitsByHash.get(hash);
  if (commit) return {px: commit.px, py: commit.py};   // blended position, showDots or not
  const capsule = capsulesByMemberHash.get(hash);
  if (!capsule) return undefined;
  return {px: capsule.centerPx, py: capsule.centerPy};  // blended average, see above
}
```

No `edge` or `otherPx` parameter — every call site simplifies to just resolving a hash to a
point. `commitsByHash` must include commits currently rendered as dots (their own capsule's
`showDots` is true) but *not* commits whose capsule is still a bubble — those resolve via
`capsulesByMemberHash` instead. Build both maps fresh each render from the swap-state
determined above.

This is expected to reduce or eliminate the backward-curve residual noted in V3's Failed
Approaches (a merge into a commit hidden inside a trunk capsule placed first in a span) —
because the old bug was specifically about *which edge* of a two-edged pill to pick; a single
point has no such choice. Re-verify against the existing fuzzer/canary test in
`test/graph/layout-graph.test.ts` (search "residual") once built — if the fuzzer still finds
backward curves, the cause is elsewhere in the interval-merge sweep, not the edge-picking
removal, and the canary test should be updated to reflect actual findings, not assumed clean.

## Zoom / force-expand rework

`applyZoom()`: removes the `usingExpanded` branch entirely — `renderGraphContent()` runs on
every zoom change (button click or wheel tick), unthrottled.

`forceExpand(targetHash)`: previously "jump zoom to the fixed threshold." Now: find the
capsule containing `targetHash` (if any), solve for the minimum `zoom` such that `t(zoom)`
makes that capsule's `minGap >= READABLE_GAP_PX + HYSTERESIS_PX`. Since `gapPxFor()` is
monotonic in elapsed time and `t` is monotonic in `zoom`, this is solvable by binary search
over `zoom` in `[currentZoom, ZOOM_MAX]` (a fixed small number of iterations, e.g. 20, is
exact enough for pixel positioning) rather than a closed form — simpler to implement
correctly than inverting `smoothstep` composed with the per-capsule gap formula by hand.

`jumpToCommitHash`: calls `forceExpand(hash)` first if the hash's capsule isn't currently
showing dots, then proceeds as today (scroll + flash) using the post-expand blended position.

## Testing

- `test/graph/layout-graph.test.ts`: unchanged algorithm (`buildLayout` still called twice,
  same as today) beyond the capsule unit-width constant shrinking — existing alignment/
  backward-curve tests should still pass with `BUBBLE_RADIUS_PX*2` substituted for
  `CAPSULE_WIDTH_PX`. Re-run the residual-case fuzzer/canary test and update its assertion to reflect whatever
  the fuzzer actually finds once the edge-picking logic is gone.
- `test/views/repo-detail-render.test.ts`: replace the threshold-crossing tests
  (`usingExpanded` behavior) with tests sampling blended output at a few zoom values (e.g.
  `ZOOM_MIN`, midpoint, `ZOOM_MAX`) asserting monotonic separation of capsule members as zoom
  increases. New coverage: bubble-center blend (drifts between capsule bounds), per-capsule
  swap independence (a dense and sparse capsule swap at different zoom levels in the same
  graph), hysteresis (no flicker at exactly the floor), `resolvePoint` capsule-center
  resolution, `forceExpand`'s binary search converging to a `zoom` that actually clears the
  floor for a synthetic dense capsule.
- Visual-only aspects (bubble drifting smoothly, continuous zoom feel) are not test-covered by
  design, same caveat as V3's handoff — say so plainly, verify live in Obsidian.

## Risks / open questions carried into implementation

- `READABLE_GAP_PX = 24` and `HYSTERESIS_PX = 4` are starting values, not measured — expect to
  retune after the first live Obsidian check, same as V3's spacing constants were tuned late.
- Recomputing `blendedNodes()` and running a full `renderGraphContent()` on every wheel-zoom
  tick is unthrottled per the Scope decision above — if live use shows visible jank on a large
  graph, add `requestAnimationFrame` coalescing to the wheel handler as a follow-up, not a
  blocker for this spec.
- `forceExpand`'s binary search assumes `t(zoom)`'s effect on a specific capsule's `minGap` is
  monotonic — true given `smoothstep` and the linear-in-`t` blend, but worth a direct unit test
  rather than an assumption, since V3's own history shows an "obviously true" structural claim
  here was wrong before (the backward-curve residual).
