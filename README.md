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

## Development

```
npm install
npm test        # unit tests (vitest)
npm run build   # produces main.js
```

Manual verification (view rendering, the actual plugin running inside
Obsidian) has to be done by hand in a dev vault — see the plan's Task 11
for the checklist.

## Deleted branches

A branch that was merged with a merge commit and then deleted still shows on the graph as a hollow square on its merge commit. Point at it to preview the branch above the line it merged into, click it (or press Enter) to keep it open, and press Esc or click empty graph to close it. The branch's name comes from the merge message (`Merge <name>: …`, `Merge branch '<name>'` or a GitHub pull request merge).

This needs a merge commit. Fast-forward, squash and rebase merges leave nothing to recover, so deleted branches merged that way do not appear. Only the newest 300 merges in a repo are checked.
