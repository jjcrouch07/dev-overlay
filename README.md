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

```
npm run serve            # builds dist/ and starts the server on http://127.0.0.1:47321
npm run serve -- --port 47400 --root ~/dev/Coding
npm run cmux             # opens a cmux workspace: the server in a terminal, the dashboard in a browser pane beside it
```

In Obsidian, the **monitor** icon in the left ribbon (or the command **Open the dashboard in cmux**) runs the same launcher. It goes through a login shell, so it needs `node` and `npm` set up there (for example nvm in `~/.zprofile`) and cmux installed.

To type it from any terminal, link the script onto your PATH:

```
ln -s ~/dev/Coding/obsidian-coding-dashboard/scripts/cmux-dashboard.sh ~/.local/bin/dashboard
```

`npm run cmux` reuses a server that is already running (it just opens another browser pane). Set `PORT=…` to use a different port.

- **Local only.** It listens on `127.0.0.1`, answers only to its own host name, and the one action (start Claude Code) needs a custom header plus a matching origin. It acts only on folders it scanned itself, never on a path the page sends.
- **Read-only apart from that.** It shows the repo list and a ▶ button that opens a cmux workspace running `claude`. The per-repo graph, file viewer, New project and delete stay in Obsidian for now.
- It reads the repos you hid in Obsidian from the plugin's `data.json`, so both views agree.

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
