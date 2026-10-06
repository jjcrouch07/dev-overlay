# Fast-forward indicator

## Problem

A fast-forward leaves no merge commit. A branch name that points at a `main` commit has no commits of
its own, so the graph draws it as a 14px stub hanging off `main`. It looks like the branch never
returned to `main`, and each such name costs a whole row.

## Design

A *fast-forward* is a stub track (no commits of its own) that is not the trunk, has no stale local
copy, and whose tip commit is on the trunk.

- **Pill on `main`.** Each fast-forward name is drawn as a pill `» name` above `main`, over the commit
  the name points at, joined to it by a thin stem. Pills that would overlap merge into one:
  `» first-name +N`. Hover lists every name and the commit.
- **No row.** Fast-forward tracks leave `rowOrder`, so they get no row, rail entry or stub.
- **Rail.** Under `main`'s own names the rail lists the fast-forwarded names, each prefixed `»`, with
  the usual "name only on GitHub / your machine" note where it applies.
- **Legend.** One short entry: "» name: fast-forwarded into main".
- Real branches (own commits) and stubs whose tip is on another branch are unchanged.
- No pills while a branch is focused.

## Estimated commits

Git does not record where a fast-forwarded branch started, so its commits look like commits made on
`main`. The graph shows an **estimate**, labelled as one: the `main` commits after the previous
fast-forward pill on `main` (by commit order) up to the commit the name points at, but no further back
than 21 days before that commit. Names on the same commit share one span.

- A coloured underline on `main` spans the estimated commits, in the colour of the pill's first name.
- Each estimated commit gets a small dot in that colour on the `main` strand.
- Hover on the underline: "Estimated: N commits probably came in with <names>. Git does not record
  where a fast-forwarded branch started."
- Merged branches that have a merge commit keep their exact fork and merge connectors; nothing is
  estimated for them.
