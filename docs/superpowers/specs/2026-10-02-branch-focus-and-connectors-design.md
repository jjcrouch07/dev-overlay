# Branch focus, tighter strands, and styled connectors

Follow-up to `2026-10-02-sync-tracks-graph-design.md`, from the user's review of the built graph.

## Understanding

What the user said:

- The gap between the GitHub strand (top) and the machine strand (bottom) is too big. This is likely the "pinches don't pinch" complaint.
- Fork and merge connectors are always solid. They should be dashed for a machine-only branch, solid for a GitHub-only branch, and mixed for a branch on both.
- They want to zoom on one branch, not on a time range.
- Clicking a rail name must keep its current behaviour (`goTo`), so focus needs its own trigger.
- Commits-vs-branches (a commit tick can point at the machine while the branch name is GitHub-only) stays as it is.

Assumptions (correct me): the 4px to 2px strand offset is a first guess to be tuned from screenshots. Tick sizes (14px, attach 18px) are not touched.

## 1. Strand gap

- `STRAND_OFFSET_PX` in `src/graph/track-geometry.ts`: 4 -> 2. The strands sit 4px apart instead of 8px.
- `PINCH_HALF_PX`, `PINCH_HOLE_PX`, the dashed-strand opening width in `strandPath`, and the tick attach geometry are re-derived from the offset so corners stay clean. No other constants change.
- Tuned from the user's next screenshot.

## 2. Connector style

- `Scene.connectors` entries gain `sides: "github" | "machine" | "both"`, taken from the track's strands (a track with strands on both sides is `both`; a stub or stale connector follows the side of the strand it joins).
- `forkPath` and `mergePath` keep their shapes. For `both`, `track-graph-draw.ts` draws two parallel paths offset by `STRAND_OFFSET_PX` (top solid, bottom dashed with the machine strand's dash), so a corner reads as the two strands bending together. For `machine`, one dashed path. For `github`, one solid path (today's look).
- CSS: `.cd-connector-machine` gets the machine dash; `.cd-connector-github` stays solid.
- The merge hover hit path (`path.cd-connector-hit`) and the DOM contract stay. `path.cd-connector.cd-connector-{fork|merge|stale}` still matches.

## 3. Branch focus

Entry and exit:

- Each rail row gets a focus button (`button.cd-rail-focus`), hidden until row hover or keyboard focus, labelled "Focus <branch>". Rail row click keeps `env.goTo`. The button stops propagation so it does not also pan.
- `F` on the keyboard-selected track enters focus. `Esc` or the focus bar's close button leaves it.

Behaviour:

- Focus is view state held per repo tab (`focusedLane: number | null`). It is cleared on repo change or when the track no longer exists after a rebuild.
- The track model is not changed. `buildScene` gets an optional `focus: { laneIndex }`. With it:
  - the time axis is fitted so the focused track's first-to-last commit (fork, ticks, tip, merge) spans the graph width, replacing the user's pan/zoom while focused;
  - the focused row is drawn at a larger row scale;
  - other rows are drawn as thin dim lines at low opacity, with no ticks, plus a "+ N more branches" note when more than a few are hidden;
  - the fork and merge connectors of the focused track stay, plus enough of the parent row to anchor them;
  - ticks on the focused row always show (ignores the 30 px/day threshold) and carry the short hash and first line of the commit message.
- A focus bar above the graph shows the branch name, commit count, date range, the sides it is on, and a close button.
- Leaving focus restores the previous pan/zoom.
- Keyboard: arrows step ticks within the focused track; other tracks are not reachable while focused.

## Out of scope

- Uncommitted-worktree mark; deferred minors from the final review of the original design.
- Changing what a tick means (commit stored where) or what a strand means (branch name).

## Testing

- Unit: connector `sides` per track shape (GitHub-only, machine-only, both, stub, stale); focus time-range fitting (including a one-commit branch and a rebased branch); focus cleared when the lane disappears.
- DOM (happy-dom): both-sides connector draws two paths, machine-only one dashed; rail focus button enters focus and does not call `goTo`; `F` and `Esc`; focus bar contents; "+ N more branches" note.
- Visual correctness is judged from the user's Obsidian screenshots. Never claim it from tests.

## Delivery

Two worktrees, merged separately with `--no-ff`: (1) strand gap + connector style, (2) branch focus. Rebuild `main.js` on `main` after each merge.
