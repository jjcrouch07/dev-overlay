# New project from the dashboard — design

## Goal

Start a project without leaving the dashboard: create it (folder, git, GitHub repo under the user or an
organization, optional Apps Script project) and open Claude Code in it, or clone an existing GitHub repo into the
vault. Anything on GitHub is created only after an explicit confirmation.

## Decisions (from the brainstorm)

- **GitHub through the `gh` CLI.** Already installed and logged in; handles orgs and pushes; no second credential.
  The plugin's settings token stays read-only status polling.
- **Apps Script in `apps/<name>/`** (standalone project via clasp), so the dashboard's scanner finds it and the
  root is never flagged legacy.
- **Extras in v1:** Clone from GitHub. Not in v1: starter templates, org team/branch-protection settings, a first
  Claude prompt.
- **Claude integration:** write a baseline `CLAUDE.md`, then open Claude Code in the folder with the existing
  launcher (`startClaudeCode`).
- Approach: a step pipeline over an injected `exec` (the pattern of `gas/clasp.ts` and `actions/claude-launcher.ts`),
  not handing setup to Claude.

## UI

A **New project** command and dashboard button open a modal with two tabs.

**Create**
- Name -> `~/dev/Coding/<name>`. Validated: letters, digits, `.`, `_`, `-`; not empty; not starting with `-` or `.`;
  folder must not exist; repo must not exist for the owner.
- Description (required; GitHub repos always get one).
- Owner: dropdown of the user's account and their orgs.
- Visibility: private (default) or public.
- Apps Script project: checkbox.

**Clone**
- Owner dropdown, searchable list of that owner's repos (name, description, private badge).
- Target folder `~/dev/Coding/<name>`; refuses if it exists.

**Confirm step** (both tabs): a plain summary ("Create private repo `org/name`, folder `~/dev/Coding/name`,
Apps Script project") with Confirm / Back. Nothing on GitHub or in Apps Script happens before Confirm.

**Progress:** the modal becomes a checklist (pending / running with spinner / done / failed). All inputs and buttons are disabled
while a step runs; a pending flag guards double clicks. Failures show the first line of the tool's error and a
**Retry from this step** button. No native `alert`/`confirm`/`prompt`; the modal is the dialog.

## Create pipeline

Steps run in order through `exec(cmd, args, opts)` (`execFile`, so no shell and no injection through the name or
description). Each step is `{ id, label, run }`.

1. **preflight** — `gh api user` (who is logged in); owner and orgs via `gh api user/orgs --jq '.[].login'` (also used to fill
   the dropdown); folder and `gh repo view <owner>/<name>` are free.
2. **local** — create the folder, `git init -b main`, write `.gitignore` (`.DS_Store`, `node_modules/`, `.env`,
   build output, `.claude/worktrees/`), `README.md` (title and description), `CLAUDE.md` (project name, build/test
   placeholders, "go live" to be defined with the owner), first commit `chore: initial commit`.
3. **github** — `gh repo create <owner>/<name> --private|--public --description <d> --source . --remote origin --push`.
4. **gas** (only if ticked) — `clasp create --type standalone --title <name>` run in `apps/<name>/`, then commit
   `.clasp.json` and `appsscript.json` as `chore: add Apps Script project`, push. A missing or logged-out clasp is
   reported as such (reuses `GasError` and `resolveClasp`).
5. **finish** — trigger a dashboard rescan so the repo shows up, then `startClaudeCode(<folder>)`.

Never destructive: nothing is deleted on failure. Retry re-runs from the failed step; steps check their own
preconditions so a re-run is safe (for example, `local` skips files that exist, `github` skips if `origin` is set
and the repo exists).

## Clone pipeline

1. **preflight** — `gh api user`; target folder free.
2. **clone** — `gh repo clone <owner>/<name> <folder>`.
3. **finish** — rescan, open Claude Code in the folder. (If the clone has Apps Script projects the scanner
   already finds them.)

## Code layout

New, under `src/projects/`:
- `gh.ts` — `createGh(exec)`: `status()`, `listOrgs()`, `listRepos(owner)`, `repoExists()`, `createRepo()`,
  `cloneRepo()`; `GhError` with codes `gh-missing` / `gh-failed` / `gh-not-logged-in`.
- `baseline-files.ts` — pure: `.gitignore`, `README.md`, `CLAUDE.md` content from name and description.
- `names.ts` — pure: `validateProjectName`.
- `create-pipeline.ts` — pure-ish: builds the step lists, runs them, reports progress via a callback, supports
  resume-from-step.
- `new-project-form.ts` — the form as plain DOM (no Obsidian import, so happy-dom can test it).
- `new-project-modal.ts` — a thin Obsidian `Modal` around the form; ignores close requests while a step runs.

Changed:
- `src/gas/clasp.ts` + `types.ts` — add `createProject(dir, title)` to `ClaspApi`.
- `src/views/dashboard-render.ts` / `dashboard-view.ts` — a `New project` toolbar button (`renderToolbar`).
- `src/main.ts` — `New project` command; passes `exec`, rescan, and launcher.
- Resolving `gh` mirrors `resolveClasp` (login-shell `command -v gh`, since Obsidian doesn't inherit PATH), with a
  `ghPath` setting alongside `claspPath`.
- `README.md` — requirements gain `gh` (logged in) and clasp (logged in) for the Apps Script option.

## Errors

- `gh` missing / not logged in: the modal says so and shows `gh auth login` to run in a terminal; the form stays
  disabled.
- Name already used (folder or repo): inline message, no step runs.
- Failure mid-pipeline: checklist stops, completed steps stay, Retry offered.
- clasp not logged in or Apps Script API off: reported at step 4; the repo from steps 1-3 stays.

## Testing

- `names`, `baseline-files`: unit tests.
- `gh`, `create-pipeline`, `createProject`: fake `exec` — exact argument lists (including descriptions with quotes
  and spaces), step order, stop at the first failure, retry-from-step, skip-when-already-done, org owner path.
- Modal: happy-dom — tab switch, validation messages, confirm gate (no exec before Confirm), disabled controls while
  running.
- Manual (not automatable here): create and clone with a real throwaway repo, then delete it on GitHub.
- Run `npm run build` and the full suite before merging.

## Out of scope

Starter templates, org team access and branch protection, a first Claude prompt, deleting or archiving repos,
pushing to GitHub from existing local repos, Windows/Linux terminals.
