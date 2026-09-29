# Coding Dashboard — Obsidian plugin design spec

## Purpose

An Obsidian plugin for the `~/dev/Coding` vault that gives a visual overview of the git
repos/worktrees living there and what Claude Code agents are currently doing in each, without
leaving Obsidian. Two views:

1. **Dashboard** — a card grid, one card per repo, showing branches/worktrees, last commit,
   and an agent-activity badge.
2. **Repo detail** — click a card to open a per-repo view: a branch-lane commit graph on top,
   a read-only file tree + syntax-highlighted file viewer below.

Scope is fixed to repos directly under `~/dev/Coding` (the vault root). Older repos still flat
under `~/dev` are out of scope — see the user's global CLAUDE.md convention.

## Non-goals

- Editing files from the plugin (read-only viewer only — real edits happen in the user's editor).
- Tracking any repo outside `~/dev/Coding`.
- Full GitHub integration in V1 (see Phasing).

## Phasing

**V1** — everything derivable from local git alone: dashboard, repo detail, commit graph,
file viewer, origin/ahead-behind marker (via `git status -sb` / `git rev-list --left-right`,
no network calls, no auth).

**V2** — GitHub-derived status folded into the same graph: CI check state per commit (glyph
under the commit: `✓ passing` / `◐ running` / `–` not run) and an open-PR pill on the commit
a PR currently points at. Requires a GitHub token (Checks API + PRs API) and is additive to
the V1 graph — no V1 structure changes when it lands.

## Architecture

Standard Obsidian plugin: `manifest.json` + `main.ts` bundled with esbuild. Registers one
ribbon icon / command that opens a `DashboardView` (custom `ItemView`), and a second view type
for repo detail, opened by clicking a card (`this.app.workspace.getLeaf().setViewState(...)`
with the repo path as view state, not a separate window).

```
src/
  main.ts                 plugin entry: registers views, ribbon icon, settings
  scanner/
    repo-scanner.ts        lists repos + worktrees under vault root
    git-log.ts              git log / branch / origin / ahead-behind parsing
    session-status.ts       maps repo path -> Claude Code activity level
  graph/
    build-graph.ts           turns git-log output into gitgraph.js operations
  views/
    dashboard-view.ts         ItemView: card grid
    repo-detail-view.ts        ItemView: commit graph + file browser
  settings.ts                poll interval, vault-relative scan path
```

## Components

**`repo-scanner.ts`** — `fs.readdir`s the vault root for directories containing `.git`,
returning `{ name, path }[]`. For each, resolves worktrees via
`git worktree list --porcelain` (`child_process.execFile`, never `exec` — arguments are
paths, never shell-interpolated).

**`git-log.ts`** — per repo/worktree: `git log --all --topo-order --format=...` for commit
data (hash, parents, refs, message, author date), `git status -sb` for local branch vs.
`origin/<branch>` ahead/behind counts. All read-only git commands; nothing mutates the repo.

**`session-status.ts`** — maps a repo path to its Claude Code project directory under
`~/.claude/projects/<encoded-path>/`, finds the newest `.jsonl` mtime, classifies as
`active` (< 5 min), `recent` (< 1 hr), or `idle`.

**`build-graph.ts`** — feeds parsed commits/branches into **gitgraph.js**
(`@gitgraph/js`, MIT, no other deps) rather than hand-rolling lane assignment: gitgraph.js
already solves "which lane does this commit render in" for branches/merges, which is the
genuinely hard part of this feature. We only translate `git log` output into gitgraph's
branch/commit/merge calls and let it compute layout; our code overlays the origin/main marker,
ahead/behind dashed segment, and (V2) CI/PR glyphs on top of its SVG output.

**`dashboard-view.ts`** — owns the poll timer (default 15s, configurable), calls
`repo-scanner` + `session-status`, renders the card grid via plain DOM (matching the approved
mockup: repo name, worktree/branch rows with last-commit time, last-commit summary, activity
badge). Card click opens `repo-detail-view` for that repo.

**`repo-detail-view.ts`** — renders the gitgraph.js SVG for the selected repo/worktree above
a two-pane layout: left a file tree (`fs.readdir` recursive, respecting `.gitignore` via a
simple ignore-pattern check — not a full gitignore parser), right a read-only content pane.
Selecting a file reads it (`fs.readFile`) and renders it through a bundled `highlight.js`
(npm dependency, bundled by esbuild — not loaded from a CDN, since the plugin runs offline
inside Electron). Top of the view: repo name/path, action buttons (Open in Finder, Open in
Terminal, Start Claude Code, Open in VS Code, Copy Path) via `child_process.execFile`:
- Finder: `execFile("open", [repoPath])`
- Terminal: `execFile("open", ["-a", "Terminal", repoPath])`
- Start Claude Code: `execFile("osascript", ["-e", `tell application "Terminal" to do script
  "cd '<escaped repoPath>' && claude"`])` — opens a new Terminal.app window at the repo and
  launches `claude` in it. `repoPath` is escaped for AppleScript string literals (backslash
  and double-quote escaped) through a small helper, not inlined raw, since it's going through
  `-e` as script text rather than as an argv element.
- VS Code: `execFile("code", [repoPath])`, falling back to
  `execFile("open", ["-a", "Visual Studio Code", repoPath])` if `code` isn't on `PATH`
  (VS Code's `code` CLI has to be installed via its own "Shell Command: Install 'code'
  command" action — not everyone has it); if both fail, show an inline error naming the repo
  path so the user can open it manually.
- Copy Path: `navigator.clipboard.writeText(repoPath)`

## Data flow

Poll tick (dashboard) or view-open (repo detail) → `repo-scanner` lists repos/worktrees →
`git-log` resolves commits/branches/origin state per repo → `session-status` resolves
activity level → view diffs previous render state and re-renders only what changed (simple
equality check on the scan result, not a virtual-DOM diff — the data set is small, a handful
of repos).

## Error handling

A repo scan failure (permissions, mid-rebase, corrupted `.git`) doesn't kill the whole scan:
`Promise.allSettled` across repos, and a failing repo's card/graph shows an "unavailable —
<message>" state instead of blocking the rest. A repo with no matching Claude Code project
directory just omits the activity badge, which is not an error. A file that fails to read in
the detail view shows an inline error in the content pane instead of throwing.

## Testing

`repo-scanner`, `git-log`, `session-status`, and `build-graph` are plain TypeScript functions
with no Obsidian dependency — unit-tested against a temp git repo fixture (init a repo, add a
worktree and a branch, assert the parsed output and the resulting gitgraph.js operations).
View rendering (`dashboard-view.ts`, `repo-detail-view.ts`) is checked manually in an Obsidian
dev vault, which is standard for plugin UI — there is no reliable headless Obsidian test
harness.

## Approved visual design

Dashboard: card grid, one card per repo — repo name/path, worktree/branch rows with
last-commit relative time, last-commit summary line, and an activity badge (`agent` /
`recent` / `idle`).

Both the dashboard card and the repo-detail header expose Open in Finder / Open in Terminal /
Start Claude Code / Open in VS Code / Copy Path — the same `child_process.execFile` /
`osascript` calls in both places, so a repo never has to be opened in the detail view just to
launch an editor or an agent session on it.

Repo detail: branch-lane commit graph (main runs straight across; feature/fix branches split
into colored lanes with curved connectors, merge back explicitly marked) with a "how to read
this" caption line, CI-status glyph (`✓`/`◐`/`–`, V2) under each commit, a PR pill (V2) on the
commit a PR points at, an `origin/main` tick mark on the main lane, and a dashed segment +
"↑N unpushed" label between `origin/main` and local `HEAD` when local is ahead. Below the
graph: file tree (left) + syntax-highlighted read-only file viewer (right), noting which
commit last touched the open file.
