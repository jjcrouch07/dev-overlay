# Branch ledger with main

Status: design, not built. Mockup (real talon-hub and hcs-custom-forms data, option C):
https://claude.ai/artifact/AtMywCYgZ7arCvdJMtmbV8

## Problem

The sync-tracks graph draws every branch as a row with connectors. It cannot show the full picture:

- Commits that were merged into `main` are drawn on the branch's row, so `main`'s row never says what it contains.
- A branch that merged into another branch, or forked off one, needs several rows and connectors that the eye has to follow (talon-hub: four rows, five connectors).
- A fast-forwarded branch has no commits of its own and leaves nothing to draw (see `2026-10-06-fast-forward-indicator-design.md`).
- A merge connector can show the wrong sides when the two names point at different commits (hcs-custom-forms `response-sheet-v3`).

## Design

Replace the per-branch rows and connectors with a **ledger**: one line per branch, with `main` as the first line, all on one shared time axis. The relationship between a branch and `main` is shown by hover.

### Layout

A grid with five columns and a header row:

| Column | Content |
|---|---|
| Branch | Colour dot and short name (the part after `feature/` is not stripped; names are shown as they are, truncated with an ellipsis past 30 characters). Indented 14px per level of nesting. A name that exists on both sides under different names lists both on two lines. Worktree folder icon after the name as today. |
| Started from | `<parent> · <date>`: the track the fork commit sits on and the fork commit's date. `—` for `main`. |
| Commits over time | Commit count, then the timeline (below). |
| Ended | Chip `in main` and `→ <target> · <date>` where target is the branch it merged into, or chip `not in main`. |
| Where | `GitHub and your machine`, `only on GitHub`, `only on your machine`. A note when GitHub's and your machine's names point at different commits. |

Rows, top to bottom: `main`; every branch that has commits of its own, in tree order (a branch sits under the branch it merged into, or under `main` when it did not merge; siblings by fork date); a separator line "Names on main commits: no commits of their own"; one row per name on a main commit.

### Timeline column

One SVG spanning every row, so the vertical grid lines and the commit positions line up across rows. It uses the page's existing time axis, zoom, pan and date filter. Width is the remaining width, not fixed.

- **`main` row:** the strand, the trunk's marks (bars far away, ticks close, as the far view does today), the newest-commit line, small pill marks (no text) over the commits that names sit on, a ring where each branch merged into `main` and a short line down where each branch left it.
- **Branch row:** a bar from the fork to the merge (or to the last commit when it did not merge, with a dotted end), a tick per commit, a line up to the row's top at the fork, and a dashed line up at the merge. Dashed strands stay "name only on your machine", as today.
- **Name row:** a thin line with a ring at the commit the name points at; count 0.

### Hover and focus highlight

Pointing at any cell of a row (or moving keyboard focus to its first cell, which has `tabindex=0`) highlights on `main`'s row everything on that branch:

1. **Added commits:** the commits the branch added, which are the ones the graph draws on its own row (`track.ticks`). Branch colour, taller than a tick (24px against 16px), 2.8px wide. Only shown on `main` when the branch was merged, because only then are they in `main`.
2. **Everything else on the branch:** every `main` commit reachable from the branch's tip, plus the commits of every branch merged into it and everything those reach. A neutral highlight (the text colour at 90%), on a soft band (the accent colour at 13%) from the left edge to the last highlighted commit.
3. **The rest of `main`'s ticks** dim to 30%.
4. **A name row** has no added commits, so it is all of 2, up to a ring (r=9, the name's colour) on the commit it points at.
5. **An unmerged branch** lights its inherited `main` history (2); its own commits are not in `main` and stay on its row.

The row itself takes a soft background. Leaving the row, or blurring it, clears everything.

**This is computed from git's parent links, not from dates.** The highlighted set for a branch is the set of commits reachable from its tip(s) by following parents, intersected with the commits the graph draws on `main`. Dates are used only for x positions. A branch with two tips (GitHub's and your machine's) takes the union.

### What was verified against real repos (2026-10-07, read-only)

For every branch and name in talon-hub and hcs-custom-forms, the set of `main` commits reachable from its tip(s) was compared with a date-based guess:

- All hcs-custom-forms entries and four of six talon-hub entries matched exactly; the guess never lit a commit that is not on the branch.
- `newest-as-of-8/26` and `tryout-event-builder` differed by 52 commits, because `standings-inclusion` was merged into `newest-as-of-8/26` and brings its own history (main up to Aug 24), and `tryout-event-builder` forked off `newest-as-of-8/26`. The rule above (include merged-in and forked-from branches) matches git's count of 483 for both.

This is why reachability must come from parent links.

## Components

| Piece | Where |
|---|---|
| Ledger rows, tree order, column text | new `src/graph/ledger-model.ts`, pure, from `TrackModel` and `CommitGraph` |
| Reachable sets per track | new `src/graph/reach.ts`: parent-link walk over `graph.commits`, memoised per tip; no extra git calls |
| Rows and timeline drawing, hover wiring | new `src/views/ledger-draw.ts` |
| Page integration | `src/views/repo-detail-render.ts`: the ledger replaces `renderGraphContent`'s rows, connectors, rail and legend |
| Names on main commits | existing `model.namesOnTrunk` and `track.onTrunk` |

## What goes away, what stays

- **Removed:** branch rows, fork/merge/stale connectors, pinch zones, stale stubs, the left rail, the legend, name pills with text, branch focus (`F`, the focus bar).
- **Kept:** the time axis, zoom, pan, date filter, far-view bars on `main`'s row, the newest-commit line, worktree markers, author dimming, tooltips on ticks, keyboard navigation (rows replace the track nav).
- **Open, default chosen:** Cmd+scroll magnify stays but applies to the timeline column only; the "name only on your machine" notes move into the Where column.

## Honest wording

- Name rows say "name only" and "no commits of their own". The hover on a name still says it was fast-forwarded in, never committed to, or left behind, and that git does not record which.
- The `main` highlight is called "everything on this branch", not "commits it added", except for the coloured ones.

## Edge cases

- No origin, or no GitHub copy of the trunk: no GitHub column wording; every branch reads "only on your machine".
- A branch whose tip is not in the log: row omitted, as strands are today.
- A branch entirely outside the date filter: row stays, timeline empty, hover still highlights what is visible.
- A stale local copy of a GitHub name: the Where column says "your machine's copy is at a different commit"; no stub is drawn.
- Many branches: the grid scrolls vertically with the header and `main` row sticky.
- Two names on one commit: two name rows, one pill mark.

## Tests

- `reach`: unit tests with small graphs (linear, merge, branch off a branch, merge through a branch), and the talon-shaped fixture: standings, newest and tryout reach the same set; the trunk name reaches only its own line.
- `ledger-model`: row order, indentation, column text for merged, unmerged, machine-only, name-only rows.
- Hover: highlight set equals reachable set intersected with main ticks; added commits take the branch colour only when merged; unmerged lights history only; leave clears; focus works.
- CSS: the existing brace-balance test.
- Manual (a screenshot is the only proof of layout): talon-hub and hcs-custom-forms at far and near zoom, hover on `physical-expiry-tracking`, `response-sheet-v3` and a name row.

## Not in scope

- Detecting cherry-picked or rebased copies (patch equivalence), or reading merged PRs from GitHub.
- Showing how far GitHub's and your machine's names differ.
- Touch input.
