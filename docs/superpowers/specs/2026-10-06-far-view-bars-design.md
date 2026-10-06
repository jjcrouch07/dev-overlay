# Far view: commits as bars that split into ticks

Mockups: "Far View Real Data" and "Bars To Ticks" artifacts (talon-hub's real history). Follow-up to
`2026-10-02-sync-tracks-graph-design.md`.

## Problem

Zoomed out (below 30 px/day) the graph drew only lines, so you could not see which commits are missing from
your machine. The close-up view (ticks) was right but unreadable at a distance.

## Design

One kind of mark, always in the same place. A mark stands for the commits in a stretch of time.

- **Stretch width** is 6px far away and shrinks to nothing as the plugin's existing tick fade runs (30 to 60
  px/day), where every commit is its own mark. `Scene.tickOpacity` now means "how far the bars have resolved
  into ticks". Under reduced motion it snaps at 30 px/day. When one branch is focused it is always 1.
- Stretches are fixed in time (`floor(t / stretchMs)`), so panning never regroups commits.
- **Halves.** Up speaks for GitHub, down for your machine, from the same strand each tick grows from today.
  - Commits on both sides: faint up and down bars far away (40% opacity, `4 + 1.5 * count` long up to 22px,
    solid not dashed), starting 3px clear of the strands so they do not blur into the double line. The gap
    closes and they strengthen into full ticks close up.
  - Commits only on GitHub: strong up bar. Only on your machine: strong dashed down bar. Height is
    `14 + 2.5 * (count - 1)`, at most 38, so one commit is exactly today's tick at any zoom. Width is 3.4px
    far away and 1.5px (3px for attach ticks) close up.
  - Without a GitHub copy of the trunk: faint machine bars only.
- No count label on the graph. Hover a bar for the span, the count, which side has them, and the first three
  commits (`groupText`).
- The legend under the graph explains bars while zoomed out.
- A single-commit mark keeps everything it had as a tick: attach thickness, worktree diamond, CI and PR
  glyphs, keyboard focus ring, hover text. A bar fades only when every commit in it is by another author.

## Not changed

Keyboard stepping still zooms in to the commit when ticks are not shown. Strands, connectors, rail, focus
mode and magnify are untouched.

## Known limits

- A strong bar can reach 38px, past its own 50px row, into a neighbour's space when many commits land in one
  stretch. Judge from a screenshot.
- Every render walks the commits of each visible row (cheap arithmetic); a repo with tens of thousands of
  commits does this on every pan or zoom.
