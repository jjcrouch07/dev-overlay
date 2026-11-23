# Branch tree: details panel, ghosts, zoom

Interactive reference: `2026-11-23-branch-tree-details-spec.html` (invented sample data, open it in a browser). It was approved as the contract.

## Why
The Branch tree needs to answer "what is in this branch?" without leaving the page, show merged-and-deleted branches instead of losing them, zoom, and stop flickering on hover. The Timeline view and the old branch view are due to be removed later; this does not touch the Timeline.

## Decisions
- Every branch that still exists is a card, open or merged. Cards are grey and turn blue only when selected. Merged cards show a green "✓ MERGED" and where and when.
- Lanes keep today's look: a stub at the fork, a tick per commit, a hollow circle at an open tip, a filled square at a merged end, a filled square on the parent row at the merge. No curved merge lines.
- Merged-and-deleted branches (ghosts) are one group row, "✓ N merged and deleted". Collapsed it shows small hollow purple squares at the merge dates. Expanded, each ghost is a plain row (not a card) with a lane and a square on main.
- Details are a sticky panel on the right, replacing the bottom bar: facts, then commits newest first (own commits, capped at 100). A commit opens its files (`GET /api/commit-files`, fetched on demand, with a loading and an error state). "Fit to branch" zooms to the branch's life. Selecting never changes the zoom.
- Zoom: Ctrl + scroll at the pointer, a floating −/×N/+/Fit all, the existing strip and buttons, drag to pan, sideways scroll pans. Plain scroll never zooms. Pinch is not handled (the user's Safari sends gesture events and asked to drop it).
- Hover only highlights the row and thickens the lane (class toggles, no redraw, nothing dims). Dimming applies to the clicked selection only.

## Non-goals
Redesigning the Timeline, the page header, or the overlay window. Pinch zoom. A "GitHub unknown" state.

## Approaches considered
Ghost lanes (one dashed lane per ghost) was rejected: it grows with the ghost count. A separate ghost strip under main was rejected in favour of the existing "merged, only on GitHub" group pattern.
