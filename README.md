# Coding Dashboard

Obsidian plugin for the `~/dev/Coding` vault: a dashboard of repos/worktrees and Claude Code
agent activity, plus a per-repo detail view with a branch-lane commit graph and a read-only
file viewer.

See [`docs/superpowers/specs/2026-09-28-coding-dashboard-design.md`](docs/superpowers/specs/2026-09-28-coding-dashboard-design.md)
for the design spec and [`docs/superpowers/plans/2026-09-29-coding-dashboard.md`](docs/superpowers/plans/2026-09-29-coding-dashboard.md)
for the implementation plan.

## Requirements

- macOS with Terminal.app (the "Start Claude Code" action uses `osascript`
  to open it, and needs Automation permission granted on first use).
- `git` on the PATH that launches Obsidian — typically `/usr/bin/git` from
  the Xcode Command Line Tools on a default macOS setup.
- The `claude` CLI on the same PATH, for "Start Claude Code" to find it.
- For **New project**: the GitHub CLI (`gh`), logged in (`gh auth login`); and, for the Apps Script option, `clasp`, logged in (`clasp login`) with the Apps Script API turned on.

## Development

```
npm install
npm test        # unit tests (vitest)
npm run build   # produces main.js
```

Manual verification (view rendering, the actual plugin running inside
Obsidian) has to be done by hand in a dev vault — see the plan's Task 11
for the checklist.

## Web view (cmux)

The same dashboard, as a local web page you can keep in a cmux pane.

**Open it:** type `dashboard` in a cmux terminal. It starts the server in the background if needed and opens a browser pane **in the workspace you typed it in** (a second run reuses that pane). If you typed it inside a repo (or one of its worktrees, or a subfolder), it opens **that repo's page** with the worktree preselected; anywhere else it opens the list. `dashboard --stop` stops the server. Link the script onto your PATH once:

```
ln -s ~/dev/Coding/obsidian-coding-dashboard/scripts/cmux-dashboard.sh ~/.local/bin/dashboard
```

The **monitor** icon in Obsidian's left ribbon (command **Open the dashboard in cmux**) does the same but makes a new cmux workspace with the server in a terminal beside the page, since Obsidian isn't inside a workspace. It goes through a login shell, so it needs `node` and `npm` set up there (for example nvm in `~/.zprofile`).

Other ways: `npm run serve` (http://127.0.0.1:47321, any browser), `npm run cmux` (new workspace), `npm run serve -- --port 47400 --root ~/dev/Coding`.

**What it shows**
- The repo list, grouped by folder, with ▶ to start Claude Code in cmux.
- Click a repo for its page: the branch timeline and ledger, worktrees (click to switch), and the file viewer. The address is `#repo=<path>`, so Back returns to the list.
- Not in the web view yet: GitHub and GitLab status, open PR badges, Apps Script live markers, the trunk picker, Refresh (fetch origin), hide and delete, and New project. Those stay in Obsidian. It reads the repos you hid and the trunk you picked in Obsidian from the plugin's `data.json`, so both views agree.

**Battery.** The server does nothing until a page asks. Each refresh runs git over every repo (about 0.6 CPU-seconds for 21 repos), so the page refreshes every 15 seconds while things are changing, backs off to 30 and then 60 seconds when nothing is, pauses while the pane is hidden, and goes back to fast when you return to it or anything changes.

**Safety**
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
