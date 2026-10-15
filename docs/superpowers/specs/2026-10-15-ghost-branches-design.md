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
interface GhostCommit { hash: string; authorDate: string }
interface GhostBranch {
  mergeHash: string;       // the merge commit M; the marker sits on it
  mergedAt: string;        // M's author date
  name: string;            // parsed from the merge message
  commits: GhostCommit[];  // the branch's commits, oldest first
  tipHash: string;         // p2
  fork: GhostCommit | null;// where the branch's first-parent chain leaves it
  nested: GhostBranch[];   // ghosts found inside `commits`, one level down
}
findGhostBranches({ commits, localTips, remoteTips, trunkName, maxMerges? }): GhostBranch[]
```

For a merge commit `M` with exactly two parents `(p1, p2)`:

- `branchCommits(M)` = commits reachable from `p2` and not reachable from `p1`.
- `M` is a ghost when **no live non-trunk branch tip `T`** (local or GitHub) satisfies
  `p2 ∈ reach(T)` and `M ∉ reach(T)`. In words: no existing branch still holds this work.
  - A branch extended after the merge reaches `p2` but not `M`, so it counts as alive.
  - A `dev` that already includes `M` reaches `p2` through `M`, so it does not count as holding it.
  - The trunk's tips are ignored.
- Octopus merges (more than two parents) and root commits are skipped.
- Merges that only bring the trunk in are skipped: a pull (`Merge branch 'x' of …`), and any merge
  whose parsed name is the trunk (or `origin/<trunk>`), such as "Update branch" or
  `git merge main` into a feature branch. They are not branches being merged in.
- The commit set is found by painting `p1` and `p2` from their tips, newest first, and stopping once
  only `p1`'s side is left, so the cost follows the branch and not the whole history.
- The fork is where the branch's first-parent chain leaves the branch. A later merge of the trunk
  into the branch is a side parent, so it does not move the start.
- `nested` applies the same rule to merge commits inside `branchCommits(M)`.

Name parsing, first match wins:
1. `Merge pull request #N from <owner>/<name>`
2. `Merge branch '<name>'` (git's default; also `remote-tracking branch`), with ` into <target>` ignored
3. `Merge <name>: …` (the format the global rules require)
4. `Merge <name>` where `<name>` has no spaces
5. otherwise `unnamed branch`

Known limits:
- A branch cut from the deleted branch's tip before the merge, and still alive, makes that merge
  count as alive, so it gets no marker. Documented; accepted.
- Only the newest 300 merge commits are checked (`MAX_MERGES_SCANNED`), so a large repo stays fast.

### 2. Scene: marker and strand geometry: `src/graph/ghost-scene.ts` (pure)

Like the gas markers, it reads the ledger scene. A marker sits at `scene.xOfHash(merge)` and at the
`y` of the ledger row that holds the merge: main's row when the commit is on lane 0, otherwise the
branch row whose `commitHashes` contain it. A merge that is not in the graph (filtered out) or is
outside the visible window gets no marker. `buildGhostStrand` computes the strand on demand, one
`GHOST_LIFT_PX` (22) above its marker. Ghost commits are not in the graph, so their x comes from
`xOfMs(Date.parse(authorDate))`, the same time scale the graph uses. When a live-version dot already sits
on the merge commit, the marker is raised `GAS_DOT_CLEARANCE_PX` (22) so the two do not overlap. The scale does not change, and
anything left of the window is clipped to its edge.

### 3. Drawing and interaction: `src/views/ghost-draw.ts`

- `g.cd-ghost-marker`: a hollow rounded square plus a short stem to the commit, `tabindex=0`,
  `role=button`, an `aria-label` naming the branch and commit count. Hover and focus preview the
  branch; click, Enter or Space pins it.
- The strand and any pinned state draw into `g.cd-ghost-marks`, which is rebuilt on each change, so
  a redraw never leaves a stale strand. An invisible band joins the marker to its strand so the
  pointer can travel between them.
- Pinned state is a module-level map keyed by repo path in `repo-detail-render.ts` (the same
  pattern as `legacyShown`), because every refresh rebuilds the svg. A pin whose merge is no longer
  a ghost is dropped.
- Escape and a click on empty graph unpin. The click that ends a drag-to-pan (the pointer moved more
  than 3px) does not. A click on a marker puts focus back on it, so Escape works after a mouse click.
- A pin is checked against every ghost the repo has, not only the drawn ones, so it survives the
  merge scrolling out of view.
- No new CSS tokens: the lane colour slot (taken from a hash of the name) colours the branch.

### 4. Data flow

`getCommitLog` (`git log --all`) -> `findGhostBranches` in `repo-detail-view.ts` ->
`RepoDetailData.ghosts` -> `buildGhostMarkers` with the ledger scene -> `drawGhosts`, called after
`drawGasMarks`.

`getCommitLog` already returns every commit, including those of deleted branches: a deleted
branch's commits stay reachable from the merge commit's second parent. Verified on the
Parent-Teacher copy: 21 commits in the log with the branch and 21 with it deleted, while the graph
drew 21 and 7.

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
- Synthetic fixtures with the shape of the real Parent-Teacher merge (`2dece03`: 14 branch commits,
  fork Jul 29), plus a manual check against a copy of that repo with the branch deleted.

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
