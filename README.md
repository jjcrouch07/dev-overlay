# dev-overlay

A local dashboard of the git repos under `~/dev/Coding`: repos grouped by folder, worktrees, Claude Code
activity, and a per-repo ledger of branches (main first, then the trunk branch such as `dev`). It runs as a
local web page you can keep in a cmux pane, and as a floating macOS overlay that shows over cmux.

## Status

**Provided as is, no support, not for sale.**

This is a personal tool, shared publicly for transparency and learning. There is no commercial offering,
no roadmap commitment and no support, and the author has no plans to sell it. It is maintained to a
professional standard (tests, CI, a changelog and a release process), but that is a working habit, not a
product promise. It is MIT licensed, so you are free to use and adapt it.

## Requirements

- macOS, Node 18+, `git`. cmux for the pane and focus features.
- The `claude` CLI on the PATH, for "Start Claude Code".
- Optional: `gh` (GitHub status), `glab` (GitLab merge requests), `clasp` (Apps Script markers).

## Install and run

```
npm install
npm test         # unit tests (vitest)
npx tsc --noEmit # type check
npm run build    # builds dist/server.cjs and dist/web/
npm run serve    # http://127.0.0.1:47321
```

Settings (hidden repos, each repo's chosen trunk) live in `data.json` next to `dist/`. It is not committed.
If a repo has no chosen trunk, a branch named `dev`, `develop` or `Development` is used when it exists.

## Web view (cmux)

The same dashboard, as a local web page you can keep in a cmux pane.

**Open it:** type `dashboard` in a cmux terminal. It starts the server in the background if needed and opens a browser pane **in the workspace you typed it in** (a second run reuses that pane). If you typed it inside a repo (or one of its worktrees, or a subfolder), it opens **that repo's page** with the worktree preselected; anywhere else it opens the list. `dashboard --stop` stops the server. Link the script onto your PATH once:

```
ln -s ~/dev/Coding/dev-overlay/scripts/cmux-dashboard.sh ~/.local/bin/dashboard
```

Other ways: `npm run serve` (http://127.0.0.1:47321, any browser), `npm run cmux` (new workspace), `npm run serve -- --port 47400 --root ~/dev/Coding`.

**What it shows**
- The repo list, grouped by folder, with ▶ to start Claude Code in cmux.
- Click a repo for its page: the branch timeline and ledger, worktrees (click to switch), and the file viewer. The address is `#repo=<path>`, so Back returns to the list.
- Not in the web page yet (they were Obsidian-only): GitHub and GitLab status, open PR badges, Apps Script live markers, the trunk picker, Refresh (fetch origin), hide and delete, and New project. Hidden repos and trunk picks are read from `data.json`.

**Battery.** The server does nothing until a page asks. Each refresh runs git over every repo (about 0.6 CPU-seconds for 21 repos), so the page refreshes every 15 seconds while things are changing, backs off to 30 and then 60 seconds when nothing is, pauses while the pane is hidden, and goes back to fast when you return to it or anything changes.

**Privacy and safety**
- Everything runs on your own machine. The dashboard reads your local git repos and files, and sends nothing anywhere. Do not commit or share personal, student, staff or parent data (PII, HIPAA-covered information) in any repo you point it at or in anything you publish from it.
- Local only: it listens on `127.0.0.1`, answers only to its own host name, and the one action (start Claude Code) needs a custom header plus a matching origin.
- It acts only on folders it scanned itself, never on a path the page sends. The file viewer reads only inside scanned repos and worktrees, follows symlinks before checking, and refuses git's own `.git` folder (it can hold saved credentials).

## Overlay (macOS)

A floating panel that lays the dashboard over whatever is on screen (cmux included) without taking typing focus. It shows the `#follow` page, which follows the workspace you're in.

```
./scripts/build-overlay.sh                 # needs swiftc (Xcode Command Line Tools); builds dist/DashboardOverlay
dist/DashboardOverlay --url http://127.0.0.1:47321/#follow
```

- **Show:** rest the mouse on the right screen edge for a moment, or press **Control+Option+D** (toggles).
- **Hide:** half a second after the mouse leaves the panel. After the hotkey it stays up at least 2.5 seconds.
- Options: `--width 0.7` (fraction of the screen, the default), `--show` (open at start). Quit with `pkill DashboardOverlay`.
- The dashboard server must be running (`dashboard` in a cmux terminal). If it isn't, the panel says so.

## New project

The **New project** button on the dashboard (or the command of the same name) makes or clones a project in the vault folder.

- **Folder (required):** every new project goes in a subfolder of the vault folder, which is its group on the dashboard. Pick an existing one or choose **New folder…** and type a name (letters, numbers, spaces, dots, dashes, underscores). There is no default; **Review** stays off until one is chosen. The project lands at `<vault>/<folder>/<name>`.
- **Create:** name, description, owner (you or one of your GitHub organizations), visibility (private by default) and an optional Apps Script project. After you confirm a summary it makes the project folder with `.gitignore`, `README.md` and `CLAUDE.md`, a first commit, the GitHub repo (pushed), and, if ticked, `apps/<name>/` with a standalone Apps Script project. Then it opens Claude Code in the folder.
- **Local only:** untick **Put it on GitHub** to keep the project on this machine (no repo, no owner or visibility, nothing pushed). This also works when `gh` is missing or logged out. Nothing backs a local-only project up, so add a remote yourself when you want one.
- **Clone:** pick one of an owner's repos and it is cloned into the chosen folder, then Claude Code opens.
- If a step fails the earlier work stays and **Retry from this step** picks up where it stopped. Nothing is deleted.

## Deleted branches

A branch that was merged with a merge commit and then deleted still shows on the graph as a hollow square on its merge commit. Point at it to preview the branch above the line it merged into, click it (or press Enter) to keep it open, and press Esc or click empty graph to close it. The branch's name comes from the merge message (`Merge <name>: …`, `Merge branch '<name>'` or a GitHub pull request merge).

This needs a merge commit. Fast-forward, squash and rebase merges leave nothing to recover, so deleted branches merged that way do not appear. Only the newest 300 merges in a repo are checked.

## Project

- [Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md) · [Changelog](CHANGELOG.md) · [Releasing](RELEASING.md)
- [Design history](docs/README.md): the specs and plans each feature was built from.

## History

This started as an Obsidian plugin. The plugin is retired: its Obsidian-only parts (the sidebar views, the
hide/delete/New-project modals and the trunk picker) were removed and are not in the web page yet. The
create-project, delete and trunk-pick logic is still in `src/` for porting.

## License

[MIT](LICENSE). Provided as is, no support, not for sale.
