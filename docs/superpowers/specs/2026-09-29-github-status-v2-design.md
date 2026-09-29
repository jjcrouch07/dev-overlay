# Coding Dashboard V2 — GitHub CI/PR status design spec

## Purpose

Extends the V1 commit graph (repo detail view) with GitHub-derived status, per the V1 spec's
Phasing section: a CI-check glyph under each commit and an open-PR pill on the commit a PR
currently points at. Additive only — no V1 data structures (`GraphCommit`, `GraphLane`) change
shape; GitHub status is layered on top at render time.

Parent spec: `docs/superpowers/specs/2026-09-28-coding-dashboard-design.md`.

## Non-goals

- Dashboard-card-level GitHub status (V2 scope is the repo-detail graph only, per parent spec).
- Any GitHub write actions (merging, re-running checks, commenting). Read-only, same as the
  rest of the plugin's file viewer.
- Repos whose origin isn't `github.com` — silently no GitHub status, no error shown.
- A per-repo enable/disable toggle. A token being set + the repo having a GitHub origin *is*
  the toggle.

## Scope decisions (from brainstorming)

| Decision | Rationale |
|----------|-----------|
| Token stored in plugin settings (Obsidian `data.json`), plaintext | Obsidian has no keychain API; standard pattern for community plugins needing a PAT |
| Only repos with a `github.com` origin remote get API calls | Avoids wasted calls/config for non-GitHub repos; auto-detected, no user setup per repo |
| New 15s poll timer added to `repo-detail-view.ts` (it has none today — only refreshes on open/setState/worktree-switch); GitHub fetch piggybacks on it | Repo-detail view had no live-refresh loop before this feature (only `dashboard-view.ts` polls). A CI check moving running→passing needs *some* live refresh to be worth building; reusing one timer for both local-git and GitHub avoids two independent intervals. Scoped to whichever single repo is open (see rate-limit note below). |
| GraphQL, one batched query per poll (not REST per-commit) | REST would issue one call per visible commit every 15s — exceeds GitHub's 5000/hr authenticated limit on repos with more than ~15 visible commits. A single aliased GraphQL query stays near-constant cost per poll regardless of commit count. |

## Architecture

Two new modules under `src/github/`, plus additive changes to existing files. No new view
types, no changes to `GraphCommit`/`GraphLane`/`CommitGraph` shapes.

```
src/
  github/
    github-client.ts      GraphQL request builder + fetch wrapper, auth from settings token
    github-status.ts      pure mapping: GraphQL response -> GithubStatusMap
  scanner/
    git-log.ts             + getGithubRemote(repoPath): {owner, repo} | null
  views/
    repo-detail-view.ts    + new 15s setInterval; fires GitHub fetch on tick, merges into RepoDetailData
    repo-detail-render.ts  + renders glyph/pill per node if githubStatus present
  settings.ts               + githubToken field on CodingDashboardSettings
  main.ts                   + GitHub token field added to existing CodingDashboardSettingTab
```

### `getGithubRemote(repoPath)` (`git-log.ts`)

Runs `git remote get-url origin`, parses it against both SSH (`git@github.com:owner/repo.git`)
and HTTPS (`https://github.com/owner/repo.git` / no `.git` suffix) forms. Returns
`{owner, repo}` or `null` if the remote isn't GitHub or there's no origin. Pure string parsing,
no network call — this only gates whether the plugin *attempts* a GitHub fetch.

### `github-client.ts`

```typescript
export interface GithubStatusMap {
  [commitHash: string]: {
    ciStatus: "passing" | "failing" | "running" | "none";
    prNumber?: number;
  };
}

export async function fetchGithubStatus(
  owner: string,
  repo: string,
  commitHashes: string[],
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<GithubStatusMap>
```

Builds a single GraphQL POST to `https://api.github.com/graphql`:
- One aliased `object(oid: "<hash>")` field per commit hash, each resolving
  `... on Commit { checkSuites(last: 1) { nodes { conclusion status } } }`.
- One `pullRequests(states: OPEN, first: 50) { nodes { number headRefOid } }` field on the
  `repository` root, to map PR head commits to the visible graph.

`conclusion`/`status` → `ciStatus`: `SUCCESS` → `passing`, `FAILURE`/`ERROR`/`TIMED_OUT` →
`failing`, `status: IN_PROGRESS`/`QUEUED` → `running`, no check suite → `none`. `headRefOid`
matching a visible commit hash sets that commit's `prNumber`.

Auth header: `Authorization: bearer <token>`. `fetchImpl` param exists purely for testing
(inject a mock) — production call sites pass nothing and get the real `fetch`.

### `github-status.ts`

Pure function `parseGithubResponse(rawJson, commitHashes): GithubStatusMap` — isolates the
GraphQL response shape from `github-client.ts`'s request-building, so response-mapping logic
is unit tested independently of query construction.

## Data flow

1. `repo-detail-view.ts` gains a new 15s `setInterval` (mirroring `dashboard-view.ts`'s
   pattern, started in `onOpen`/`setState` and cleared in `onClose`) that calls the existing
   `refresh()` method. `refresh()` continues to do its current local-git work first.
2. After that, calls `getGithubRemote(repoPath)`. If `null`, or no token in settings, skip —
   `githubStatus` stays `undefined` on `RepoDetailData`, render path behaves exactly as V1.
3. Otherwise, collects the hash list from the just-built `CommitGraph` (all currently visible
   nodes — no separate pagination; if the graph shows N commits, the query aliases N commits).
4. Calls `fetchGithubStatus(owner, repo, hashes, token)`. On success, merges the returned
   `GithubStatusMap` into `RepoDetailData.githubStatus` before calling `renderRepoDetail`.
5. `repo-detail-render.ts`: for each node, if `githubStatus[node.hash]` exists, renders a
   glyph (`✓`/`✗`/`◐`/`–`) under the existing commit label, and if `prNumber` is set, a small
   PR pill (`#123`) next to it. No `githubStatus` entry for a hash → no glyph, no pill (exact
   V1 appearance).

## Error handling

- No token set in settings → skip GitHub fetch entirely, no error surfaced (feature is opt-in
  by nature of setting a token).
- `getGithubRemote` returns `null` (non-GitHub origin, or no origin at all — e.g. a fresh
  local-only repo) → same silent skip.
- Fetch throws, or GraphQL response contains an `errors` array (bad token, rate limit, repo
  not found/private without access) → log to console via existing plugin logger pattern,
  skip updating `githubStatus` for this poll tick, keep the last-known-good `githubStatus` on
  screen rather than clearing it. Never throws out of the poll cycle — a GitHub failure must
  not break the local-git render path, matching the "Repo scan failure" resilience pattern
  already established in V1 (parent spec's Edge Cases).
- Token present but invalid (401) → same silent-log-and-skip; no persistent error banner in
  V1 of this feature (a "GitHub token invalid" Notice is a nice-to-have, not required — can be
  added later without a spec change since it's UI-only).

## Testing

- `github-status.ts` (`parseGithubResponse`): pure unit tests against fixture GraphQL JSON
  covering each `ciStatus` value, a commit with no check suite, a commit matched to an open
  PR, and a response containing a GraphQL `errors` array.
- `github-client.ts` (`fetchGithubStatus`): unit tests with a mocked `fetchImpl` asserting (a)
  the constructed query string aliases every input hash correctly, (b) the `Authorization`
  header is set from the token, (c) a network/HTTP error propagates as a rejected promise
  rather than being swallowed at this layer (swallowing happens one level up, in
  `repo-detail-view.ts`, so it can preserve last-known state).
- `getGithubRemote`: unit tests for SSH form, HTTPS form (with and without `.git` suffix),
  non-GitHub remote (e.g. GitLab), and no-origin repo.
- `repo-detail-render.ts` additions: same pattern as existing V1 render tests — given a fixture
  `RepoDetailData` with a `githubStatus` map, assert the glyph/pill DOM nodes appear on the
  right commit; given `githubStatus: undefined`, assert no glyph/pill nodes exist anywhere
  (regression guard that V1-only rendering is unaffected).
- `repo-detail-view.ts` GitHub-fetch wiring is not unit tested (Obsidian dependency, same as
  its existing V1 code) — verified via `tsc` + manual check per the plugin's established
  pattern.

## Setup Required (new, beyond V1)

- User generates a GitHub Personal Access Token (classic or fine-grained) with `repo` scope
  (or `Checks: Read` + `Pull requests: Read` for fine-grained) and pastes it into the plugin's
  settings tab.
- No setup needed for repos without a GitHub origin — they simply never attempt a fetch.
