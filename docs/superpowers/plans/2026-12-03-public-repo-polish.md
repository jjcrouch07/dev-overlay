# Public Repo Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the now-public `dev-overlay` repo look and run like a sellable product (license, docs, policies, CI, release process) while stating plainly it is not for sale.

**Architecture:** Docs, policy files, two GitHub Actions workflows and one small shell script (`scripts/release-notes.sh`) that is unit-tested through vitest. No product behavior changes.

**Tech Stack:** Markdown, GitHub Actions, bash, vitest (existing), Node 20.

**Spec:** `docs/superpowers/specs/2026-12-03-public-repo-polish-design.md`

## Global Constraints

- Work only in worktree `.claude/worktrees/public-repo-polish`, branch `chore/public-repo-polish` (off `dev`).
- License: MIT. Copyright holder line: `Copyright (c) 2026 jjcrouch07` (GitHub handle only; no email, no real name, no school name).
- Tags are `vYYYY.MM.DD` (`-2`, `-3` for a second release the same day). Not SemVer. `package.json` stays `"version": "0.1.0"` and `"private": true`.
- No history rewrite, no force-push, no tag, no release, no push to `main`. Pushing the feature branch for backup/CI check is allowed.
- No feature or behavior changes. Internal names `com.codingdashboard.*`, `x-coding-dashboard`, `coding-dashboard-` stay.
- Commits: Conventional Commits, each ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Never commit `data.json`, `HANDOFF*.md`, `.env*`.
- Tone: plain and factual. No sales language, no promise of support or uptime.
- Repo description and topics are outward-facing: do NOT set them without the owner's confirmation of the text.
- Required "not for sale" wording (verbatim, reused in README, CONTRIBUTING, release footer): `Provided as is, no support, not for sale.`

## Review Focus

- Release notes for a tag with no matching `CHANGELOG.md` section: script must exit non-zero with a clear message, never publish an empty release.
- Second same-day tag `v2026.12.03-2`: must map to heading `## [2026.12.03-2]`, not match `2026.12.03`.
- `Unreleased` section content must never leak into a tagged release's notes.
- README links (to LICENSE, SECURITY, CONTRIBUTING, CHANGELOG, RELEASING, docs/README) all resolve to existing files.
- Workflow YAML must parse, and CI must pass on a clean Linux checkout (tests must not depend on macOS or the author's home folder).

---

### Task 1: License, metadata, ignore rules, personal-path scrub

**Files:**
- Create: `LICENSE`
- Modify: `package.json` (add `license`, `repository`, `bugs`, `homepage`, `description`), `.gitignore`, `test/actions/claude-launcher.test.ts:12`, `docs/superpowers/plans/2026-09-29-coding-dashboard.md`, `docs/superpowers/plans/2026-10-02-sync-tracks-graph.md`, `docs/superpowers/plans/2026-10-20-new-project.md`, `docs/superpowers/plans/2026-10-22-open-pr-markers.md`

**Interfaces:**
- Produces: `LICENSE` file (linked from README in Task 2); `package.json` `license: "MIT"`.

- [ ] **Step 1: Capture baseline.** Run `npm ci && npm test`. Expected: all tests pass. Record the count.
- [ ] **Step 2: Create `LICENSE`** with the standard MIT text, copyright line from Global Constraints.
- [ ] **Step 3: Edit `package.json`:** add `"license": "MIT"`, `"description"` (same text as the GitHub description: "Local dashboard of git repos under ~/dev/Coding: web page for a cmux pane and a floating macOS overlay."), `"repository": {"type":"git","url":"git+https://github.com/jjcrouch07/dev-overlay.git"}`, `"bugs"`, `"homepage"`. Keep `private: true` and version `0.1.0`.
- [ ] **Step 4: Append to `.gitignore`:** `.env` and `.env.*` (two lines).
- [ ] **Step 5: Scrub paths.** Replace every the owner's home-folder path with `/Users/example` in the tracked files listed above (including the test constant `REPO`). Leave other text alone. Do not touch the design doc line that names the path as the thing being removed.
- [ ] **Step 6: Verify.** Run `git grep -n "<home-folder-path>" -- . ':!docs/superpowers/specs/2026-12-03-public-repo-polish-design.md' ':!docs/superpowers/plans/2026-12-03-public-repo-polish.md'`. Expected: no output. Run `npm test`. Expected: same pass count as Step 1.
- [ ] **Step 7: Commit** `chore: add MIT license, package metadata, .env ignore, scrub local paths`.

### Task 2: README for outside readers and docs index

**Files:**
- Modify: `README.md`
- Create: `docs/README.md`

**Interfaces:**
- Consumes: `LICENSE` (Task 1). Links to `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `RELEASING.md` created in Tasks 3 and 4.

- [ ] **Step 1: Restructure `README.md`.** New order: title and one-line pitch; **Status** section; What it does; Requirements; Install and run (`npm install`, `npm test`, `npm run build`, `npm run serve`); then the existing Web view, Overlay, New project and Deleted branches sections unchanged; **Contributing, Security, Releases** link list; **License** (MIT, link). Remove nothing factual. Drop the "started as an Obsidian plugin" paragraph into a short "History" note at the bottom.
- [ ] **Step 2: Write the Status section** containing verbatim: `Provided as is, no support, not for sale.` plus two plain sentences: this is a personal tool shared publicly for transparency and learning; there is no commercial offering, roadmap commitment or support, and the author has no plans to sell it.
- [ ] **Step 3: Add a "Privacy" note** under Safety: the dashboard reads local git repos and file contents on the user's own machine and sends nothing anywhere; users must not commit or share personal, student, staff or parent data.
- [ ] **Step 4: Create `docs/README.md`:** explain that `docs/superpowers/` holds design specs and implementation plans kept as project history, are not user documentation, and may reference retired parts (the old Obsidian plugin).
- [ ] **Step 5: Verify links.** For every relative link in `README.md` and `docs/README.md`, confirm the target exists (a short `grep -o '](\([^)#h][^)]*\)' ... | xargs ls` check). Expected: after Tasks 3 and 4 exist, none missing. If run now, only the Task 3 and 4 files may be missing; re-run at Task 5.
- [ ] **Step 6: Commit** `docs: rewrite README for public readers, add docs index`.

### Task 3: Policy files and templates

**Files:**
- Create: `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `.github/pull_request_template.md`, `.github/ISSUE_TEMPLATE/bug_report.md`, `.github/ISSUE_TEMPLATE/feature_request.md`, `.github/ISSUE_TEMPLATE/config.yml`

**Interfaces:**
- Produces: `CHANGELOG.md` in Keep a Changelog form with headings `## [Unreleased]` followed by released headings of the form `## [2026.12.03] - 2026-12-03`. Consumed by `scripts/release-notes.sh` (Task 4).

- [ ] **Step 1: `SECURITY.md`:** report privately through GitHub's "Report a vulnerability" (private advisories); do not open public issues for vulnerabilities; best-effort response, no SLA; supported version is the latest `main`; scope note that the server binds to `127.0.0.1` only.
- [ ] **Step 2: `CONTRIBUTING.md`:** issues welcome, PRs reviewed on a best-effort basis and may be declined; `Provided as is, no support, not for sale.`; setup and checks (`npm ci`, `npx tsc --noEmit`, `npm test`, `npm run build`); branching (`dev` is the base, branch per change, `--no-ff` merges, `main` is go-live only); Conventional Commits; and a **Data protection** section: never include personal, student, staff, parent, PII or HIPAA-covered data in code, tests, fixtures, screenshots, issues or logs; use fake data.
- [ ] **Step 3: `CHANGELOG.md`:** header, Keep a Changelog and date-tag note, an `## [Unreleased]` section with bullets summarizing what this branch adds (license, docs, CI, release process), and no released sections yet.
- [ ] **Step 4: Templates.** Bug report asks for macOS version, Node version, steps, expected, actual, and a reminder to redact personal data. Feature request asks for the problem first. `config.yml` sets `blank_issues_enabled: false` and a contact link to `SECURITY.md` for vulnerabilities. PR template has a checklist: tests pass, types clean, changelog entry added under Unreleased, no personal data.
- [ ] **Step 5: Verify.** Parse each `.yml` with `python3 -c "import yaml,sys; yaml.safe_load(open(sys.argv[1]))" <file>`. Expected: no error. Confirm the "not for sale" sentence appears in `CONTRIBUTING.md`: `grep -c "Provided as is, no support, not for sale." CONTRIBUTING.md` prints `1`.
- [ ] **Step 6: Commit** `docs: add security policy, contributing guide, changelog and GitHub templates`.

### Task 4: CI, release notes script, release workflow, RELEASING.md

**Files:**
- Create: `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `scripts/release-notes.sh`, `test/release-notes.test.ts`, `RELEASING.md`

**Interfaces:**
- Produces: `scripts/release-notes.sh <tag> [changelog-path]` prints the notes for `<tag>` to stdout and exits 0; strips the leading `v` from the tag and prints the body of the `## [<version>]` section (excluding the heading line, up to the next `## [` heading), followed by a blank line and the footer `Provided as is, no support, not for sale.`; exits 1 with `No CHANGELOG section for <version>` on stderr when the section is missing or its body is empty. `changelog-path` defaults to `CHANGELOG.md`.
- Consumes: `CHANGELOG.md` heading format from Task 3.

- [ ] **Step 1: Write the failing test `test/release-notes.test.ts`** (uses `execFileSync("bash", ["scripts/release-notes.sh", tag, fixturePath])` and a temp fixture changelog written in the test). Tests, by name and assertion:
  - `prints the section body and footer for a tag`: tag `v2026.12.03` gives output containing that section's bullet and ending with `Provided as is, no support, not for sale.`
  - `does not include other sections`: output for `v2026.12.03` contains neither the `Unreleased` bullet nor the `2026.11.01` bullet.
  - `second same-day tag maps to its own section`: `v2026.12.03-2` returns only the `-2` bullet.
  - `missing section fails clearly`: tag `v2030.01.01` throws, and stderr contains `No CHANGELOG section for 2030.01.01`.
  - `empty section fails`: a heading with no bullets throws.
- [ ] **Step 2: Run** `npx vitest run test/release-notes.test.ts`. Expected: FAIL (script missing).
- [ ] **Step 3: Implement `scripts/release-notes.sh`** per the Interfaces contract (awk over the changelog; match the heading with a fixed-string comparison on `## [<version>]` so `2026.12.03` cannot match `2026.12.03-2`). Make it executable.
- [ ] **Step 4: Run** the test file. Expected: all 5 PASS. Then `npm test`. Expected: all pass.
- [ ] **Step 5: `.github/workflows/ci.yml`:** triggers `push` (branches `main`, `dev`, `chore/**`, `feat/**`, `fix/**`) and `pull_request`; `permissions: contents: read`; one job on `ubuntu-latest`, Node 20 with npm cache; steps `npm ci`, `npx tsc --noEmit`, `npm test`, `npm run build`. Overlay (Swift) is not built in CI; say so in a comment.
- [ ] **Step 6: `.github/workflows/release.yml`:** trigger `push` tags `v*`; `permissions: contents: write`; checkout; run `scripts/release-notes.sh "$GITHUB_REF_NAME" > notes.md` (job fails if the script fails); `gh release create "$GITHUB_REF_NAME" --title "$GITHUB_REF_NAME" --notes-file notes.md` with `GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}`. No assets attached.
- [ ] **Step 7: `RELEASING.md`:** go-live checklist matching `CLAUDE.md` (verify `dev` with tests and build; rename `Unreleased` to the new `[YYYY.MM.DD] - date` heading and add a fresh empty `Unreleased`; merge `dev` into `main` with `--no-ff`; tag `vYYYY.MM.DD`; push `main`, the tag and `dev`; the workflow creates the GitHub Release; rebuild and restart local agents). State that the tag push triggers the release and that the notes come from the changelog.
- [ ] **Step 8: Verify YAML.** Parse both workflow files with the Step 5 python one-liner. Expected: no error.
- [ ] **Step 9: Commit** `ci: add CI and tag-triggered release workflow with tested release-notes script`.

### Task 5: Verify, push branch for CI check, merge into dev

**Files:** none new.

- [ ] **Step 1: Full local check.** `npx tsc --noEmit`, `npm test`, `npm run build`. Expected: all clean; report actual output.
- [ ] **Step 2: Link check** from Task 2 Step 5, now with every target present. Expected: no missing links.
- [ ] **Step 3: Privacy re-scan.** `git grep -nIiE "<home-dir-name>|<email-name>|icloud|<school-name>" -- . ':!docs/superpowers'` returns nothing; `git ls-files | grep -iE "data\.json|HANDOFF|\.env"` returns nothing.
- [ ] **Step 4: Push the branch** `git push -u origin chore/public-repo-polish` (backup, allowed). Watch the CI run with `gh run watch`. Expected: green. If CI fails on Linux, fix the cause (not the test's intent) and re-push.
- [ ] **Step 5: Merge.** From the main checkout, with `dev` checked out in a state that allows it, `git merge --no-ff chore/public-repo-polish -m "Merge chore/public-repo-polish: license, docs, policies, CI and release process for the public repo"` into `dev`; push `dev`. Remove the worktree folder. Report what was done and checked. Branch deletion (local and GitHub) only after the owner confirms. Do not touch `main`.
- [ ] **Step 6: Report outstanding owner decisions:** repo description and topics text, enabling private vulnerability reporting in repo settings, and the first release at the next "go live".
