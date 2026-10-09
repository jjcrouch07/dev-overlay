# Live Apps Script version on the ledger: design

**Date**: 2026-10-09
**Status**: draft for review
**Mockup** (private): https://claude.ai/artifact/DwX8MkJ4FfQNtP9pXHk9pF

## Goal

On a repo that deploys to Google Apps Script (GAS), the branch ledger shows which commit is
live. "Live" is decided by comparing the code, not by timestamps: the files running in Apps
Script are compared with the files in each commit, and the commit whose files match is marked.
This answers "did I forget to push or deploy?" at a glance.

## What the user said

- "It should be on the graph" (the ledger on the repo detail page, not only a card badge).
- "Can you compare the code" (exact content match, not time-based).
- Marker style was not chosen. This spec uses **B, the not-live zone**, because it answers the
  forgot-to-deploy question directly. A (flag) and C (ring only) stay in the mockup and can be
  swapped later by changing one draw function.

## Facts checked while designing

- Seven repos have a root `.clasp.json`: Doc-To-Form-To-PDF (`rootDir "."`) and
  hcs-custom-forms, Library Cart Checkout, MACS-Auth, MACS-Registration-Form,
  MACS-Registration-Web, Parent-Teacher Conference Scheduling (all `rootDir ""`).
  hcs-custom-forms' root script is the legacy one. Its newer scripts live in `apps/*`
  (builder, chooser, runner-*), each with its own `.clasp.json`, and its deploy scripts run a
  build step before `clasp push`.
- clasp 3.3.0 is installed and logged in (`~/.clasprc.json`).
- `clasp deployments` lists each deployment as `- <id> @<version|HEAD> - <description>`.
  hcs-custom-forms' root script has 10.
- `clasp pull --versionNumber N` run in a scratch folder (with a copy of `.clasp.json`) fetched
  version 97's 22 files and wrote nothing to the repo.
- Repos record no deploy tags or commits, and clasp gives no deploy time. Dates are therefore
  out of scope for v1.
- Obsidian launches without the shell PATH, and no code here resolves binaries today.

## Behaviour

1. A repo is a "GAS repo" if `.clasp.json` exists at its root or in `apps/*/`. Others show
   nothing and are unchanged.
2. When the detail page opens (and every 5 minutes while open), the plugin asks clasp for each
   project's live deployments, fetches the files of each distinct live version (plus `@HEAD`,
   labelled "pushed"), and finds the matching commit.
3. The ledger gets, per live version:
   - a ring on the matching commit, on its own row (main or a branch row);
   - a vertical line and a teal pill `LIVE v97` (`v97 · builder` when a repo has several
     projects);
   - a hatched amber zone from the newest marker to the right edge, across all rows, labelled
     `N commits not live`, when commits on main come after the marker;
   - no zone when the marker is on the newest main commit, or on a branch.
4. If no commit matches, a dashed red `?` ring sits at the right edge of main labelled
   `live v97 ≠ any commit`.
5. An always-present text bar under the route bar (so height never changes while the page is
   open) says, for example: "Live now: v97. Matches `4be91d0` on main. 4 commits on main are
   not live yet." No-match lists the files that differ from the newest main commit. Several live
   versions are listed on one line each.
6. While the check runs the bar shows an indeterminate loading bar and "Checking Apps Script…".
   Failures show a one-line reason and keep the last good result.

## Matching rule

- **Live file set**: files from `clasp pull`, excluding `appsscript.json` (clasp rewrites it),
  names normalised so `.gs` and `.js` compare equal. Each file is hashed with
  `git hash-object --no-filters`, giving a name to blob map.
- **Commit match**: a commit matches when every live file exists at the same path under that
  project's `rootDir` with the same blob. Extra files in the commit (tests, tooling) are
  ignored, so `.claspignore` need not be parsed.
- **Which commit**: scan commits newest first across all branches (up to 500) and take the
  first match. That is the newest commit with identical script files, so "commits not live"
  counts only commits that changed something.
- **Why blobs**: comparing hashes needs no file diffing and no checkout.
- **No match**: report the differing file names against the newest commit on the trunk branch.

## Components

| Unit | Does | Depends on |
|---|---|---|
| `src/gas/gas-projects.ts` | `findGasProjects(repoPath)`: reads `.clasp.json` at root and `apps/*/`, returns `{name, dir, scriptId, rootDir}` | fs |
| `src/gas/clasp.ts` | `resolveClasp()` (setting, then `$SHELL -lc 'command -v clasp'`, cached), `listDeployments(project)`, `pullVersion(project, ver)` into a `mkdtemp` folder with a copy of `.clasp.json` and `rootDir` set to `""`, removed afterwards. Injected exec, 60 s timeout, never runs push or redeploy | child_process |
| `src/gas/gas-match.ts` | `hashLiveFiles`, `findMatch(live, commits, repoPath, rootDir)`, `diffAgainst(tip)` | git |
| `src/gas/gas-live.ts` | `checkGasLive(repoPath, commits, cache)`: orchestrates the above, 2 versions in parallel, caps at the 12 newest versions, returns `GasLive` | the three above |
| `src/graph/gas-markers.ts` | pure: `GasLive` + ledger scene to `{marks, zone}` positions (x from `xOfHash`, y from the row that holds the hash) | ledger-scene |
| `src/views/ledger-draw.ts` | draws the zone layer (behind ticks) and the marker layer (above ticks, below the pinned left column) | gas-markers |
| `src/views/repo-detail-render.ts` | adds `gasLive?` to `RepoDetailData` and its render key, builds `.cd-gas-bar` | existing |
| `src/views/repo-detail-view.ts` | `refreshGas()` copying the `refreshGithubStatus` and `fetchOriginIfDue` pattern: in-flight flag, throttle stamped before the call, `isClosed` check, re-render via `renderIfChanged` only when the result changes | existing |
| `src/settings.ts`, `src/main.ts` | `claspPath` (blank means auto) in settings; `gasCache` persisted via `saveData` | existing |

`GasLive` is `{ projects: { name, status: "ok"|"error", error?, deployments: { ver, label, matchHash|null, differing: string[] }[] }[] }`.

**Cache**: a deployed version never changes, so its file-hash map is cached by
`scriptId + version`, in memory and in plugin data. After the first open only new versions cost
a clasp call. `@HEAD` is never cached.

## Errors

| Case | Result |
|---|---|
| clasp not found | bar: "clasp not found. Set its path in plugin settings." No marks |
| clasp not logged in or offline | bar: "Couldn't reach Apps Script: <first line of clasp's message>". Last good marks kept |
| One version fails | other versions still shown; that one listed as "couldn't check v62" |
| More than 12 versions | newest 12 shown; bar says "12 of N versions checked" |
| No commit in the newest 500 matches | treated as no match |
| Repo closed mid-check | result dropped (`isClosed`) |

## Safety

Read-only. The plugin never pushes, redeploys or edits the repo. `clasp pull` contacts Google
with the user's existing clasp login, and only for repos with `.clasp.json`, only while their
detail page is open. The plugin reads no tokens itself. Scratch folders live under the OS temp
dir and are always removed.

## Testing

- `gas-projects`: temp dirs with root and `apps/*` `.clasp.json` files, malformed JSON, none.
- `clasp` parsing: `deployments` output fixtures, including `@HEAD` and descriptions with dashes;
  runner tests use an injected exec, never the real clasp.
- `gas-match`: real temp git repos (existing test pattern) with a fake live file set: up to
  date, behind, on a branch, no match, `.gs` vs `.js`, extra tooling files in the commit.
- `gas-markers`: pure placement, including a commit on a branch row and several marks.
- Render: bar text for each of the five situations, loading and error states, absent when
  there is no GAS project. Marker layer order.
- `npm test` and `npx tsc --noEmit` pass; `main.js` rebuilt. The UI is checked by the user
  after a plugin reload.

## Out of scope for v1

Deploy dates (clasp does not give them; needs the Apps Script API), a badge on dashboard
cards, deploying from the dashboard, marker styles A and C, and parsing `.claspignore`.

## Risks

- hcs-custom-forms apps: if the built files that `tools/wrap.js` produces are not committed,
  those apps show "no match" until they are. The bar then names the differing files, which is
  the right signal, but it needs checking per app when built.
- Line endings or trailing-newline changes by Apps Script would show as no match. Checked on
  the first real repo; if it happens, hash after normalising line endings.
- The first open of a repo with many versions takes several clasp calls (a few seconds each).
  The loading bar covers it, and later opens use the cache.
- Re-rendering from a new result rebuilds the detail DOM (existing behaviour, same as GitHub
  status), so zoom and scroll reset once when the check finishes.
