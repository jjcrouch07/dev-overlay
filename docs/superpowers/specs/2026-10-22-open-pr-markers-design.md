# Open PR markers on the graph

Date: 2026-10-22
Status: design approved in chat, spec awaiting review

## Problem

The graph shows branches and commits but not which branches have a pull request waiting. The
GitHub fetch already asks for open PRs, but only to attach a PR number to a commit hash. The number
is never tied to a branch and the target branch is not fetched.

## Goal

Show each open GitHub PR on the graph, on the tip of its branch, with the branch it merges into.

## Scope

In:
- Open PRs on repos with a `github.com` origin and a token set.
- A badge on the PR branch's tip, and on hover or pin a link to the target branch's line.

Out:
- Merged and closed PRs, GitLab, creating or editing PRs.
- PRs from forks (their branch name can clash with a local one).
- Any change to layout, scale, rows, strands or the existing CI badges.

## How it looks

- **At rest:** a purple badge `#42 → dev` after the tip of the PR's branch. The tip ring takes the
  CI colour: green passing, red failing, amber running, none when unknown.
- **On hover or focus:** a dashed purple line from the badge to a hollow ring on the target
  branch's line (at the target's tip), plus a tooltip: title, author, target, CI.
- **On click or Enter:** pins the preview open. Click again, Esc, or a click on empty graph unpins.
  One pin at a time, same as ghost branches.
- **Opening the PR:** clicking the `#42` text of a pinned badge opens the PR on GitHub. Plain click
  on an unpinned badge only pins.
- **Several PRs on one tip:** badges stack.
- The badge is a pill, a shape no other marker uses (dots, rings, diamond, ghost square).

## Design

### 1. Data: `src/github/github-client.ts`, `src/github/github-status.ts`

Widen the query `pullRequests(states: OPEN, first: 50)` to:
`number title url headRefName baseRefName headRefOid isCrossRepository author { login }`.

New type, returned beside the existing map:

```ts
interface OpenPr {
  number: number; title: string; url: string; author: string;
  head: string;            // headRefName
  base: string;            // baseRefName
  headHash: string;        // headRefOid
}
```

`parseGithubResponse` keeps returning `GithubStatusMap` unchanged and a new `parseOpenPrs`
returns `OpenPr[]` (skipping `isCrossRepository`). Both read the same response; `fetchGithubStatus`
returns `{ status, prs }`. CI colour for a PR is looked up by `headHash` in the status map; a PR
whose head commit was not in the queried hashes gets "none".

### 2. Model: `src/graph/pr-markers.ts` (pure, no I/O)

```ts
interface PrMarker {
  pr: OpenPr;
  tipHash: string;          // tip of the strand named pr.head
  targetLane: number | null;// track named pr.base, null when not drawn
  ci: "passing" | "failing" | "running" | "none";
}
buildPrMarkers({ prs, tracks, status }): PrMarker[]
```

- The branch is the track strand whose name equals `pr.head` (either side). No strand, no marker.
- The target is the track whose names include `pr.base`; the trunk counts. Not drawn gives
  `targetLane: null`, so the badge shows and the hover line and ring are left out.
- Matching is by name, not by commit hash, so a PR still shows when its tip is not among the
  queried hashes.

### 3. Scene: `src/graph/pr-scene.ts` (pure)

Reads the ledger scene like `ghost-scene.ts`. Badge x is `scene.xOfHash(tipHash)` plus a small
gap, y is the strand's row. The target ring sits at the target's tip x on the target's row.
A marker whose tip is outside the visible window gets no badge. Stacking offsets badges on the
same tip by one badge height.

### 4. Drawing and interaction: `src/views/pr-draw.ts`

- `g.cd-pr-badge`: pill plus text, `tabindex=0`, `role=button`, `aria-label` naming the PR number,
  title and target. Hover and focus preview; click or Enter pins.
- Preview line, ring and pinned state draw into `g.cd-pr-marks`, rebuilt on each change.
- Pinned state is a module-level map keyed by repo path in `repo-detail-render.ts`, like the ghost
  pin. A pin whose PR is no longer open is dropped. Esc and a click on empty graph unpin; the click
  that ends a drag-to-pan does not.
- Tooltip uses the existing `showTooltip`. Colours reuse existing tokens plus one new purple.

### 5. Data flow

`refreshGithubStatus` (repo-detail-view) -> `fetchGithubStatus` -> `RepoDetailData.openPrs` ->
`buildPrMarkers` with the tracks -> `buildPrScene` -> `drawPrMarks`, called after the ghost draw.
On fetch failure the last good `openPrs` stays, as `githubStatus` does today.

### 6. Errors and limits

- No token, a non-GitHub remote, or a failed fetch: nothing drawn, no new error UI.
- Only the newest 50 open PRs are fetched, as today.
- `refreshGithubStatus` returns early when there are no hashes; PRs follow the same path, so a repo
  with no drawn commits shows none.

## Testing

- Unit: `parseOpenPrs` (fields, fork skipped, empty), `buildPrMarkers` (match by head name, target
  found, target missing, no strand, CI lookup, several PRs on one tip), `buildPrScene` (stacking,
  out-of-window).
- Existing `github-status` tests keep passing unchanged.
- Run `npm test` and the build. Check in the running app on a repo with an open PR and say so; if
  no repo has one, say it was built and tested only.

## Delivery

Worktree `feat/open-pr-markers` off `main` (no `dev` branch here). Merge `--no-ff` into `main`
locally when build and tests pass. No push, tag or deploy.
