# Names on main commits (was: fast-forward indicator)

## Problem

A branch name that points at a `main` commit has no commits of its own, so the graph drew it as a 14px
stub hanging off `main`, one row per name. It looked like the branch never returned to `main`.

## What git can and cannot say

A branch is a label holding one commit hash. A fast-forward moves the `main` label forward and leaves
the branch label where it was; git never deletes a branch on its own. So a label on a `main` commit can
mean any of: it was fast-forwarded in, it was created and never committed to, or `main` moved on past
it. Git stores the same thing in all three cases. The graph must not claim which.

An earlier version labelled these "fast-forwarded" and drew an estimated span of commits behind them.
Both were guesses presented as facts, and were removed.

## Design

A *name on a main commit* is a stub track that is not the trunk, has no stale local copy, and whose tip
commit is on the trunk.

- **Pill on `main`.** The name sits in a pill above `main`, over the commit it points at, joined to it
  by a thin stem. Pills that would overlap merge into one: `first-name +N`.
- **Hover.** "<names> is a branch name on main commit <hash> (<date>). No commits of its own: it was
  fast-forwarded in, never committed to, or left behind as the trunk moved on. Git does not record which."
- **No row.** These tracks leave `rowOrder`, so they get no row, rail entry or stub.
- **Rail.** Under `main`'s own names the rail lists these names, smaller.
- **Legend.** "Pill: name on a main commit".
- Real branches (own commits) and stubs whose tip is on another branch are unchanged.
- No pills while a branch is focused.

## Not done

Detecting copies (cherry-picks, rebased copies) with patch equivalence, and reading merged GitHub PRs
for exact commit lists, would give facts where this gives none. Neither is built.
