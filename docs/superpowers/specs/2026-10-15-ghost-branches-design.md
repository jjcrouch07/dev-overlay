# Ghost branches: history of merged, deleted branches

Date: 2026-10-15
Status: design approved in chat, spec awaiting review

## Problem

The graph draws a side branch only while a branch name points at it. When a merged branch is
deleted (locally and on GitHub), its commits disappear from the graph even though git still has
them. Measured on a copy of `Parent-Teacher Conference Scheduling` with `feature/hcs-sso-handoff`
deleted: commits drawn dropped from 21 to 7. The 14 feature commits, the fork on Jul 29 and the
orange strand all vanish; only the merge commit `2dece03` remains on `main`.

The global rules delete merged branches (local after every finish, GitHub on request). The graph
should keep the history of those branches.

## Goal

After a feature branch is merged and deleted, its history stays visible, so deleting merged
branches costs nothing on the graph.

## Scope

In:
- Branches that were merged with a merge commit (`--no-ff`) and whose name no longer exists on this
  machine or on GitHub.
- The merge can sit on `main`, on `dev`, or on any other branch's line.

Out:
- A branch that still exists, merged or not, keeps its row exactly as today. Nothing about
  existing rows, strands, connectors or ticks changes.
- Fast-forward, squash and rebase merges. They leave nothing to recover, so they get no marker.
- Changing the time scale. The graph's epoch and x positions stay computed from the drawn commits.

## How it looks

- **At rest:** a hollow square marker on the merge commit, on whichever line holds that merge. No
  extra row.
- **On hover:** a tooltip (name, commit count, dates) and a preview of the ghost branch drawn just
  above the host line, dashed and faded in its own colour, from the fork commit to the merge, with
  its commits as ticks.
- **On click:** the ghost is pinned open. Clicking the marker again, pressing Esc, or clicking
  empty graph unpins it. One ghost is pinned at a time.
- **Nested merges:** a merge among a ghost's own commits gets its own marker on the ghost strand.
  Hover or click opens the next level. Each interaction opens one level.
- **Keyboard:** the marker is focusable; Enter pins it, like the existing ledger rows.
- The marker is a new shape. It must differ from the dots (live versions), the rings (names with no
  commits) and the worktree diamond.

## Design

### 1. Detection: `src/graph/ghost-branches.ts` (pure, no I/O)

```ts
interface GhostBranch {
  mergeHash: string;      // the merge commit M; the marker sits on it
  name: string;           // parsed from the merge message
  forkHash: string | null;// merge-base of M's two parents, if drawn or known
  commits: string[];      // the branch's commits, oldest first
  tipHash: string;        // p2
  nested: GhostBranch[];  // ghosts found inside `commits`, same rule
}
findGhostBranches({ commits, localTips, remoteTips, trunkName }): GhostBranch[]
```

For a merge commit `M` with exactly two parents `(p1, p2)`:

- `branchCommits(M)` = commits reachable from `p2` and not reachable from `p1`.
- `M` is a ghost when **no live non-trunk branch tip `T`** (local or GitHub) satisfies
  `p2 ∈ reach(T)` and `M ∉ reach(T)`. In words: no existing branch still holds this work.
  - A branch extended after the merge reaches `p2` but not `M`, so it counts as alive.
  - A `dev` that already includes `M` reaches `p2` through `M`, so it does not count as holding it.
  - The trunk's tips are ignored.
- Octopus merges (more than two parents) and root commits are skipped.
- `nested` applies the same rule to merge commits inside `branchCommits(M)`.

Name parsing, first match wins:
1. `Merge <name>: …` (the format the global rules require)
2. `Merge branch '<name>'` (git's default), with ` into <target>` ignored
3. `Merge pull request #N from <owner>/<name>`
4. `Merge <name>` where `<name>` has no spaces
5. otherwise `unnamed branch`

Known limit: a branch cut from the deleted branch's tip before the merge, and still alive, makes
that merge count as alive, so it gets no marker. Documented; accepted.

### 2. Scene: marker and strand geometry

- `buildScene` accepts the ghosts and returns `ghosts: SceneGhost[]` on the scene: for each ghost
  the marker position (x, y of the host commit on its row) and enough data to draw the strand on
  demand.
- The strand is computed at hover/pin time, not for every ghost on every redraw. It sits just
  above the host row's centre line, offset so it does not touch the row above.
- Ghost commit x positions use the existing date-to-x scale: minutes since the graph's
  `epochStartMs`. The epoch is **not** moved to include ghost commits. A ghost commit older than
  the epoch start is clipped at the left edge, and the strand starts at the edge.
- The host row is the row of the track that holds the merge commit (trunk, `dev`, etc.).

### 3. Drawing and interaction: `track-graph-draw.ts` and `repo-detail-render.ts`

- A `g.cd-ghost-marker` per ghost: a hollow rounded square plus a short stem to the commit.
  Hover and focus show the preview; click toggles the pin. `tabindex=0`, `role=button`, an
  `aria-label` naming the branch and commit count.
- The preview and the pinned state draw into one overlay group (`g.cd-ghost-strand`) that is
  rebuilt on each change, so a redraw never leaves a stale strand.
- Pinned state is held in the render closure, keyed by merge hash, and survives the 15s
  refresh redraw. It is dropped if that merge hash is no longer a ghost (the branch was recreated,
  say).
- No new CSS tokens: reuse the lane colour slot for the branch name, and the existing faint/dash
  styles.

### 4. Data flow

`getCommitLog` -> `buildGraphForView` (unchanged) -> `findGhostBranches` -> `buildTracks`/`buildScene`
(ghosts attached) -> `drawTrackScene` (markers) -> hover/click handlers (strand overlay).

`getCommitLog` already returns every commit, including those of deleted branches: it runs
`git log --all`, and a deleted branch's commits stay reachable from the merge commit's second
parent. Verified on the Parent-Teacher copy: 21 commits in the log with the branch and 21 with it
deleted, while the graph drew 21 and 7.

### 5. Errors and limits shown to the user

- A merge whose name cannot be parsed shows "unnamed branch" in the tooltip.
- If `branchCommits` is empty (the second parent is already in the first parent's history), there
  is nothing to draw and no marker.
- Fast-forward, squash and rebase merges have no marker; the README states this next to the
  no-fast-forward rule.

## Testing

Unit (pure, no DOM):
- Detection: a deleted-branch merge is a ghost; the same merge with a live branch at `p2` is not;
  a branch extended after the merge is alive; a `dev` that includes the merge does not hide it;
  octopus and root commits are skipped.
- Nesting: a merge of a deleted branch inside a deleted branch is found as nested.
- Name parsing: each of the five formats, plus the fallback.
- Commit set: `commits` is exactly `reach(p2) \ reach(p1)`, oldest first.
- Fixture from real history: the Parent-Teacher merge `2dece03` gives 14 commits, fork
  `f5c8909` (Jul 29), name `feature/hcs-sso-handoff`.

Scene and DOM (happy-dom):
- A marker appears at the merge commit's x on the host row; none when the branch is alive.
- Hover draws the strand above the host row; leaving removes it.
- Click pins; a redraw keeps it pinned; click again, Esc and background click unpin it.
- Enter on the focused marker pins it.
- A ghost commit older than the epoch is clipped at the left edge.

Manual: reload the plugin on a repo with a deleted merged branch and check marker, hover and pin.

## Out of scope for the first version

- Recovering fast-forwarded, squashed or rebased branches.
- Showing ghost commits in the author chips or commit counts.
- Pinning more than one ghost.
