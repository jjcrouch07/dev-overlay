# Commit graph: sync tracks — design spec

## Purpose

The repo-detail commit graph must answer, in plain words and accurately, two questions for a
real repo (`~/dev/Coding/talon-hub` is the test case): **where is my machine compared with
GitHub, and which branch names exist where.** Today it answers them with sync bands, capsule
outlines, a "YOUR NEWEST LOCAL" ring, a three-way view switch and per-lane chips. Each round of
testing produced another overlay, and the result is hard to read: the same fact is spread over
bands, outlines, chips and tooltips.

This spec replaces that with one drawing built on a single idea: **a branch is a track with two
strands. The top strand is the branch on GitHub, the bottom strand is the branch on your
machine. Where a strand exists, that name exists on that side.** Commits are not drawn until you
zoom in, and then they are ticks at their exact time. Everything else (merge points, stale
names, branches nobody used) falls out of those rules.

The design was settled by mockups against real talon-hub data (private artifacts, listed under
References) and corrected against the repo with read-only git commands. Where the real data
disagreed with an earlier mockup, the real data won. It is recorded below.

## Scope

In scope: the repo-detail commit graph (`src/graph/*`, the graph part of
`src/views/repo-detail-render.ts`, `src/views/graph-filter.ts` where it touches the timeline,
`styles.css` graph rules, the types they use).

Out of scope, unchanged by this spec:
- The dashboard card grid (`dashboard-render.ts`, `dashboard-view.ts`). A "sync board" home
  screen was mocked up and rejected as not right; nothing from it is carried over.
- Lane assignment in `build-graph.ts` (which lane first claims a commit). Every prior graph spec
  has respected this boundary and this one does too, with one addition: a small derivation on
  top of the lanes (alias pairs, below).
- The file tree and file viewer, the Start Claude Code action, GitHub status (CI/PR) work.

## Non-goals

- **Writing to git.** The plugin stays read-only. No pull, push, branch move or delete. An
  earlier mockup showed action buttons; they are not part of this design.
- **Squash or cherry-pick detection**, deleted-branch names, "live"/deployed state (checked out
  vs `clasp push`). Not handled before, not handled now.
- **Showing uncommitted worktree changes.** Real and wanted (see Open questions), but a separate
  feature with its own data source.
- A non-linear time scale. The linear timeline from
  `2026-09-30-linear-timeline-infinite-zoom-design.md` stays.

## Verified facts about the test repo

Recorded because the design was wrong in these places before it was checked, and the spec's
fixtures must reproduce them. All read from git on 2026-10-02.

- 710 commits in the log, 706 drawn. 592 on both sides, 114 only on GitHub, **0 only on your
  machine**. Jul 8 → Sep 22 (GitHub's newest commit `3fb5ca8`).
- `main` lane: 673 commits, up to 61 in one day. 559 shared (Jul 8 → Aug 29), 114 GitHub-only
  (Aug 30 → Sep 22). The other 33 drawn commits sit on four lanes: `newest-as-of-8/26` 22, `feature/standings-inclusion` 9, `feature/tryout-event-builder` 1, `feature/physical-expiry-tracking` 1 (`8664f31`).
- Your local `main` points at `c897469` (Aug 20), 275 commits behind GitHub's. 161 of those 275
  are already on your machine through other branches. It is 0 commits ahead, so it would
  fast-forward.
- The newest commit on your machine is `8664f31` (Sep 3), your own merge of
  `feature/tryout-event-builder` and `feature/standings-inclusion` into Josh May's
  `741663b`. The next newest is a pulled commit, `741663b` (Aug 29).
- `8664f31` is `merge/all-features-into-physicals` on your machine and
  `feature/physical-expiry-tracking` on GitHub. Same commit, two names. Your local
  `feature/physical-expiry-tracking` still points at `3a4a57d` (Aug 21), 141 commits behind
  GitHub's, all 141 on your machine already.
- `feature/jv-roster-promotion` (`3a4a57d`) and `feature/physical-notify-digest` (`6c1c7d8`)
  have **no commits of their own**. Their tips are commits already in GitHub's `main`. Neither
  was ever committed to after creation. (`physical-notify-digest`'s worktree has uncommitted
  changes; see Open questions.)
- Every branch tip is in GitHub's `main`, through one commit: Josh May's `70a985e` (Sep 6),
  which exists only on GitHub. None are in your local `main`.
- `feature/standings-inclusion` (9 commits, all Aug 24) and `feature/tryout-event-builder`
  (1 commit) exist only on your machine by name. `newest-as-of-8/26` exists only on GitHub by
  name, and all 22 of its commits are on your machine too.

## The drawing

### Time axis

X is absolute time on the existing linear axis. The right edge is today. Pan and zoom reuse the
`viewBox` mechanism and the date-range brush already shipped; they are not redesigned.

### Tracks

One horizontal track per lane (the existing lane assignment, drawn as rows). **The trunk is the
top row and every other track is below it**, so every fork leaves the trunk downward. This
replaces today's layout, where lanes alternate above and below the trunk. Below the trunk, order
tracks so connectors cross as few other tracks as possible: a stub sits directly below the track
its tip commit is on, and a branch that merges into another track sits below that track. Ties
keep the existing `displayLaneOrder` ranking (when branches landed, then last touched). Row
height is variable: a track that carries two names is taller so both names fit in the rail.

### Strands

Each track has up to two strands, drawn with the same weight (1.7px at default scale):

| Strand | Meaning | Style |
|---|---|---|
| Top | this branch name exists on GitHub | solid |
| Bottom | this branch name exists on your machine | dashed |

A strand starts at the commit the branch left from (the fork) and ends at that branch's tip on
that side. Consequences:

- A branch only GitHub has: top strand only. A branch only your machine has: bottom strand
  only. A branch on both sides: both strands.
- **A strand ends where its branch name ends, not where its commits end.** Your local `main`
  strand stops at Aug 20 (`c897469`). Commits after that which you do have through other
  branches are still ticks reaching down when you zoom in, past the end of the strand. The
  strand shows the name, the ticks show the commits, and the gap between them is the
  "your main is behind but you have the commits" case.
- Dashes are used for nothing else. Connectors are always solid.

### Color

Each strand takes the color of the branch name on its side. Where both sides have the same name,
both strands share that name's color, so an ordinary branch looks like one colored track. Colors
come from the existing per-name `colorSlot` (stable across views), mapped to the existing
branch palette. The trunk keeps slot 0.

### Pinch

Where another branch attaches to a track (a fork leaves it, a merge lands on it, a stub hangs
from it) and the track has both strands there, the two strands **pinch** into one line over
about 9px either side of the attach point, then open again. Attach points closer together than
twice the pinch width form one pinched stretch. The pinched line is drawn dashed (your machine's
strand shows; GitHub's solid strand is hidden for those few pixels). If only one strand exists
at the attach point, there is nothing to pinch and the connector lands on that strand.

### Connectors

Short rounded corners, radius 12px or less, at the exact x of the commit they attach to:

- **Fork:** vertical at the parent commit's x to the child track, then a corner into the child.
- **Merge:** along the child track to a corner, then vertical at the target commit's x.

Vertical segments may cross other tracks; they never run along them. Connectors are solid and
in the child's top-strand color. No elbows with hard angles, no S-curves.

### Commits

Commits are **not drawn** when zoomed out. They fade in as ticks as the zoom increases (fully
visible by about 60px/day, starting at about 30px/day, tunable), at their exact time:

- A tick reaches **up** if the commit is on GitHub, **down** if it is on your machine, both if
  both. Nothing else encodes commit location. This is the only commit-level sync encoding.
- A commit a branch attaches to (fork point or merge target) is thicker and taller.
- The down half of a tick is dashed, matching the strand rule.
- **Size.** Ticks are sized in screen pixels and do not scale with zoom: 15px each way (30px
  tall) at 1.5px wide, and 22px each way (44px tall) at 3px wide for attach points. The first
  mockup used 10px, 1.1px and 14px, 2.2px; the user found those too small, so they were
  raised. Row height (50px) leaves room for the attach tick's full height. The pointer's
  selection box is drawn around the larger tick.

No bubbles, capsules, dots or clusters. The timeline never groups commits.

### Branch names with no commits of their own: stubs

A branch whose tip is a commit already drawn on another track has nothing to draw. It gets its
own row with a short stub, 14px long, starting at the exact commit it points to. The stub is a
strand by the strand rules (a name only your machine has is a lone dashed bottom strand). The
commit it hangs from still shows both strands, so "this commit is on GitHub, this name is not"
is read from where the stub attaches. Stubs make no claim about time; their length is fixed.

### Alias pairs: two names on one track

When a local-only branch name L has the same tip commit as GitHub's branch G (different names),
and G's own local copy, if any, points somewhere else, L is drawn as **G's bottom strand** on
G's track. The track shows two names, one per side. In talon-hub: G =
`feature/physical-expiry-tracking` (orange, top), L = `merge/all-features-into-physicals`
(yellow, bottom). No stub row for L.

G's stale local copy (`feature/physical-expiry-tracking` at `3a4a57d`) is drawn as a short
dashed stub on G's track, attached at the commit it points to, in G's color. That stub is the
one place a name pointer is drawn apart from a track's own extent: it says "your copy of this
name stops here".

### Merge points

A branch that reached the trunk through other branches keeps the existing `mergedInto` and
`route` data. A merge connector lands on `mergedInto.hash` when it is drawn, otherwise on the
trunk merge commit (existing fallback). The merge-route sentence from `describeMergeRoute`
becomes the hover text on the merge connector. A merge that only GitHub has (talon-hub's
`70a985e`) is carried by the top strand running on alone to it: the machine strand ends at the
branch's local tip, the GitHub strand continues, then the corner rises into the trunk.

### The local vertical line

One dashed vertical line across every track at **the newest commit on your machine**: the latest
author date among commits reachable from your local branches. That includes commits you pulled,
not only ones you made. A small label at the top reads "your newest commit · <date>". Hovering
it names the commit and says how far GitHub has moved past it.

It moves right as you commit or pull. When your machine is level with GitHub it sits at GitHub's
newest commit, at the right end of the commits. The gap between the line and GitHub's newest
commit is how far behind you are. It is not drawn when there is no GitHub copy of the trunk
(nothing to compare with).

This replaces `newestLocalHash` (tips only) and the ring and pill around that commit.
"Newest" is by author date, as everywhere else in the graph; a rebased commit can therefore be
older than it was.

### Rail (left column)

Fixed width, does not scroll with the timeline. One entry per track:

- The branch name in its color. A two-name track lists both names, each in its strand's color.
- Under a name that exists on one side only: "name only on your machine" or "name only on
  GitHub", in muted small text. This is the only place that fact is written; the lines carry it
  by which strand exists.

### Hover, keyboard, and what each says

| Target | Reads |
|---|---|
| A commit tick (zoomed in) | date, short hash, message, author, which side(s) it is on. Merge commits also get the route sentence where there is one. |
| A track, zoomed out | the date under the pointer, the branch name, whether the branch is on both, only GitHub, or only your machine at that point, plus the track's note |
| A stub | which commit it points to and what that means for the name |
| The vertical line | the newest local commit and how many commits GitHub has past it |

A thin vertical hairline follows the pointer across every track so what else happened at that
time can be read. Keyboard: `+`/`-` zoom, arrows step through commits on a track when zoomed in,
up/down switch track. The focusable element is the graph container.

### Legend

Two short groups under the graph. Zoomed out: top strand (branch on GitHub), bottom dashed strand
(branch on your machine), both, pinch, one track with two names, stub, the vertical line. Zoomed
in: the three tick shapes and the thick attach tick. Written in plain words, not codes.

## What is removed, kept and replaced

| Today | After |
|---|---|
| `cluster-visible.ts`, bubbles, capsules, `MIN_DOT_GAP_PX`, `BUBBLE_RADIUS_PX` | removed |
| `sync-zones.ts`, `.cd-sync-*` bands and edges, hatch, "behind" bands | removed; the strand ends carry this |
| `.cd-node.cd-side-*` outlines | removed; tick direction replaces |
| `newestLocalHash` ring and pill | replaced by the vertical line |
| View switch (My machine / GitHub / Compare) | removed. Both sides are always drawn. When there is no GitHub copy of the trunk, only bottom strands exist (the existing `hasRemoteTrunk` check). |
| Per-lane sync chips and `laneSyncChip` | removed; names, strands and the rail line carry it |
| `trunkLabel` | removed with the view switch |
| Merge markers, per-commit markers | replaced by connectors that land on the exact commit |
| `branch-attention.ts` and the attention banner | kept unchanged (see Open questions) |
| `describeMergeRoute`, `mergedInto`, `route`, `colorSlot`, `branchTags`, `getBranchSync` | kept and reused |
| Date-range brush, `timeline-ticks.ts` axis labels, pan/zoom, linear time axis | kept |

## Data model

No change to `getCommitLog`, `getBranchTips`, `getRemoteBranchTips`, `getReachableHashes`,
`build-graph.ts`. `buildGraphForView` is called once with the union of local and GitHub tips and
both reach sets (today's Compare path); the other two paths are deleted with the view switch.

New, derived in a new pure module `src/graph/build-tracks.ts` from the existing `CommitGraph`
plus the two tip lists:

```typescript
export interface TrackStrand {
  side: "github" | "machine";
  name: string;            // the branch name on that side
  colorSlot: number;
  fromHash: string | null; // the fork commit; null for the trunk (starts at its first commit)
  tipHash: string;         // where that name ends on that side
  /** Only a branch with a merge: the strand runs on to this commit. */
  runsOnTo?: string;
}

export interface Track {
  laneIndex: number;
  strands: TrackStrand[];          // 0 to 2; empty is not allowed
  ticks: string[];                 // commit hashes drawn on this track (the lane's commits)
  stub: boolean;                   // true when the track has no commits of its own
  /** Your copy of this track's name, when it points somewhere other than the commits shown. */
  staleLocal?: { name: string; tipHash: string };
}

export interface TrackModel {
  tracks: Track[];
  newestLocalHash?: string;        // newest commit reachable from your local refs
  githubNewestHash?: string;
}
```

`newestLocalHash` moves from `CommitGraph` to `TrackModel` and changes definition (latest
author date among commits whose `side` is not `"github"`, instead of among local tips).

Rules the module implements, each with a test:

1. A name exists on a side iff `getBranchTips` / `getRemoteBranchTips` has it. Strands follow.
2. A strand's tip is that name's tip on that side. The trunk's machine strand therefore ends at
   your local `main` tip even when you hold newer commits.
3. Alias pair: for a local-only name L whose tip equals the tip of a different-named GitHub
   branch G, where G's local copy is absent or at a different commit, L becomes G's machine
   strand and L gets no track of its own. If G's local copy exists at a different commit, it is
   `staleLocal`.
4. A branch with no commits of its own and no alias becomes a stub on the commit it points to.
5. A branch whose two sides point at different commits and neither is an ancestor of the other
   gets two strands that end at their own tips (diverged).
6. Colors come from `colorSlot` by name; an alias pair uses each name's own slot.

## Components

| File | Change |
|---|---|
| `src/graph/build-tracks.ts` (new) | pure; the rules above; no DOM |
| `src/graph/graph-view.ts` | drops the view switch paths and `newestLocalHash`; always builds the union |
| `src/graph/layout-graph.ts` | row heights vary; no clustering; absolute x only |
| `src/graph/cluster-visible.ts`, `sync-zones.ts` | deleted with their tests |
| `src/views/track-graph-render.ts` (new) | SVG: strands, pinches, connectors, ticks, vertical line, rail, legend, hover. Replaces the graph part of `repo-detail-render.ts` |
| `src/views/repo-detail-render.ts` | shrinks to the page shell (header, file tree, viewer) and mounts the new renderer |
| `src/views/repo-detail-view.ts` | stops passing `graphView`; keeps the poll/rebuild key |
| `styles.css` | removes `.cd-sync-*`, `.cd-side-*`, capsule, newest-local rules; adds track rules |
| `src/types.ts` | adds the track types; removes view-specific fields |

`repo-detail-render.ts` is 2,195 lines; most of the deletion is there. The new renderer is
split by concern (strand geometry, connector geometry, tick drawing, hover) so each file can be
read alone, rather than recreating one large file.

## Behaviour that follows from the rules

- Up to date: the machine strand of the trunk reaches the right end with the GitHub strand, and
  the vertical line sits at GitHub's newest commit.
- Behind and nothing local: the GitHub strand runs on past a machine strand that stopped. Zoomed
  in, the commits in the gap reach up only.
- Ahead (unpushed commits): the machine strand runs past the GitHub strand, and the commits past
  it reach down only. This case does not occur in talon-hub and needs a synthetic fixture.
- Fast-forwarding your local `main` to GitHub's: its machine strand extends to Sep 22 and the
  vertical line moves to Sep 22. Nothing else changes.
- No GitHub remote: no top strands, no vertical line, no legend entries for GitHub.

## Accessibility and project rules

- Information is never carried by color alone: dash style, strand position, tick direction and
  written names all carry it.
- Colors are theme tokens (light and dark). The mockups used their own palette; the build must
  map to the plugin's existing branch palette and Obsidian variables.
- Fade-in of ticks respects `prefers-reduced-motion` (no animation, an instant switch at the
  threshold).
- Keyboard operable as above; focus ring visible.
- No native `alert`/`confirm`/`prompt` are introduced. The graph issues no async user actions,
  so no new loading state; the existing refresh indicator stays.
- Read-only. No git command that writes is run.

## Performance

Ticks are drawn only for commits inside the visible window (the existing visible-range
mechanism). The trunk has 673 commits in talon-hub; a repo with tens of thousands must not
build a path or tick per commit when zoomed out. The track model is built once per data change
and keyed as `repoDetailRenderKey` is today so the 15s poll does not redraw an unchanged graph.

## Testing

TDD, failing test first, per the repo's convention.

- `build-tracks.test.ts`: one test per rule above, on small synthetic histories (a stale local
  name, an alias pair, a zero-commit stub, both-sides-differ, a local-only branch with unpushed
  commits, no remote, a trunk behind with commits held elsewhere).
- A **talon-hub-shaped fixture**: a trimmed synthetic history that reproduces the verified facts
  (stale `physical-expiry-tracking`, the `8664f31` alias pair, two zero-commit stubs, the Josh
  merge that only GitHub has). No real commit messages or authors are committed.
- Renderer tests with happy-dom: strand count per track, which side's strand exists, pinch at an
  attach point only when both strands exist, connectors land on the exact commit x, ticks
  absent below the threshold and present above it, the vertical line at the right commit.
- CSS and layout are invisible to vitest. Final verification is the user's screenshot in
  Obsidian, and a throwaway diagnostic against `~/dev/Coding/talon-hub` (deleted before commit)
  that compares the track model with plain git, as was done for the mockups.

## Phasing

1. `build-tracks.ts` with tests, no UI change.
2. `track-graph-render.ts` mounted behind the existing view, replacing the graph; delete the old
   graph code and its tests in the same change so the repo never carries both.
3. Styles and legend; remove the view switch.
4. Real-repo check against talon-hub and a second repo.

One plan, ordered tasks; each task leaves `npm test` and `tsc --noEmit` green and `main.js`
rebuilt on `main`.

## Edge cases and known limits

- More than 7 branch names: colors repeat, as today.
- A branch deleted on GitHub but still local: it has a machine strand and no GitHub strand,
  which reads the same as "never pushed". Telling them apart needs a "gone" check from
  `git branch -vv`; not in this spec.
- Detached worktrees have no name and are not drawn.
- Force-pushed branches: the two tips are unrelated, so the diverged rule applies.
- Several stubs or names on one commit: connectors from the same commit share one vertical;
  fixed 14px stubs do not overlap each other because they are on separate rows.
- At the whole-timeline zoom, stubs and short branches (talon-hub's standings, nine commits in
  one day) are mostly connector. They read correctly when zoomed in.
- Squash merges are not detected: a squashed branch looks unmerged.

## Decisions on the original open questions

1. **The vertical line** is the newest commit on your machine, made or pulled. Confirmed.
2. **Uncommitted changes** are deferred, not decided. The graph draws commits, and unsaved work
   in a worktree is not one. Today it is only visible by opening that worktree. The likely future
   answer is a small mark at the end of a track when its worktree has uncommitted changes,
   which needs a worktree status read and is its own spec. Nothing in this design blocks it.
3. **Shared history takes the trunk's color.** Everything before a branch split off belongs to
   `main` and to every branch that grew from it. It is drawn once, as `main` (the existing
   first-claim rule: the trunk claims a commit first). Branches that only point into that
   stretch are stubs. Example: the history up to Aug 21 is `main`'s, even though `jv-roster-promotion`
   and your local `physical-expiry-tracking` also point at its end.
4. **The attention banner is kept as it is.** It is the bar above the graph that lists branches
   not merged into the trunk and branches with commits that are on no GitHub branch
   (`branch-attention.ts`, `.cd-attention-*`). The new drawing shows the same facts only when
   zoomed in (a tick that reaches down only, a track with no merge connector), so at whole-timeline
   zoom the banner is the only summary of "work that exists only here" and "not merged". In
   talon-hub today it has little to say because every branch is merged and nothing is unpublished.
5. **Tick fade-in thresholds** (30 and 60 px/day) are accepted as drawn. **Tick size** was
   raised (see Commits). The stub length (14px) stays; tune on the real view.
6. **Rendered look** was reviewed by the user on the real-data mockup and accepted. It is a
   browser mockup, not the Obsidian plugin, so Obsidian's own fonts, theme variables and
   scrolling can still change spacing; final verification remains the user's screenshot of the
   built plugin.

## References

Private mockups made during design (real talon-hub data where noted):
- Real timeline, current: `https://claude.ai/artifact/BdACwMZE2ZmAboGGmPFiCM`
- Names on one track, two colors: `https://claude.ai/artifact/CtsEE1AAMyz5FAxJ17PMLH`
- Name-placement options (A rejected; E, F, G on graph): `https://claude.ai/artifact/MropAkibZtwSWFED3vcnoZ`
- Earlier tick-graph exploration: `https://claude.ai/artifact/VbpWYorBBPa2WDdSovTDT6`

Parent specs: `2026-09-28-coding-dashboard-design.md`, `2026-09-30-linear-timeline-infinite-zoom-design.md`
(time axis and zoom, kept), `2026-09-30-clustered-time-graph-design.md` and
`2026-09-30-continuous-bubble-zoom-design.md` (clustering, removed by this spec).
