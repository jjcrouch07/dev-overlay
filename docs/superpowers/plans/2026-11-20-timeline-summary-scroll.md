# Timeline scroll fix, summary boxes, no file tree: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the web view, vertical wheel scrolls over the timeline, the file tree and viewer are gone, and three summary boxes replace the attention banner.

**Architecture:** One pure function decides what a wheel event does (`wheelAction`), used by the existing handler. A new `glance?: boolean` field on `RepoDetailData` switches the shared renderer into the web layout (summary boxes instead of the banner, worktree list only, no file tree or viewer). Only `src/web/app.ts` sets it, so the Obsidian view is unchanged apart from the wheel fix.

**Tech Stack:** TypeScript, DOM rendering without a framework, vitest with happy-dom, esbuild (`npm run build:web`).

**Spec:** `docs/superpowers/specs/2026-11-20-timeline-summary-scroll-design.md`

## Global Constraints

- Obsidian view keeps its file tree and its attention banner; only the wheel fix is shared.
- Summary boxes are display-only (no click handlers).
- Ctrl+wheel zooms time, Cmd+wheel magnifies, magnified plain wheel scrolls the canvas: all unchanged.
- No new git calls; use `computeBranchAttention` and `graph.commits[].authorDate`.
- Labels in plain sentence case; the remote's name comes from `data.remoteName ?? "GitHub"`.
- `repoDetailRenderKey` must include `glance` so a poll still redraws when it changes.

## Review Focus

- A diagonal trackpad swipe (both deltas non-zero): the larger axis decides; equal deltas scroll natively.
- A repo with no commits or no branches (empty graph): the boxes show their "nothing" wording, no crash, no `NaN`.
- A branch whose unpublished count is unknown (`count === null`): it counts as a branch, adds nothing to the commit total.
- A non-GitHub remote (`remoteName: "origin"`): box 1 says "origin", not "GitHub".
- A newest commit dated in the future (clock skew): shows "just now", never a negative age.

---

### Task 1: Wheel rule

**Files:**
- Create: `src/views/wheel.ts`, `test/views/wheel.test.ts`
- Modify: `src/views/repo-detail-render.ts:784-811` (the `svg.addEventListener("wheel", ...)` handler)
- Modify (test): `test/views/repo-detail-render.test.ts:1056-1090` (the "falls back to deltaY" test)

**Interfaces:**
- Produces: `export type WheelAction = "magnify" | "zoom" | "scrollCanvas" | "panTime" | "native"` and `export function wheelAction(e: { deltaX: number; deltaY: number; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }, magnified: boolean): WheelAction`

- [ ] **Step 1: Write the failing tests in `test/views/wheel.test.ts`.** Cases, each `wheelAction({...}, magnified)`:
  - `metaKey` only, not magnified or magnified → `"magnify"`; `ctrlKey` → `"zoom"` (also with `metaKey` set, ctrl wins as in today's code: meta without ctrl is magnify).
  - magnified, plain `deltaY: 100` → `"scrollCanvas"`.
  - not magnified, `deltaX: 120, deltaY: 5` → `"panTime"`; `deltaX: 5, deltaY: 120` → `"native"`; `deltaX: 50, deltaY: 50` → `"native"`; `shiftKey: true, deltaY: 100` → `"panTime"`; all zero → `"native"`.
- [ ] **Step 2: Run** `npx vitest run test/views/wheel.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `wheelAction` in `src/views/wheel.ts`.** Order: ctrl → zoom; meta → magnify; magnified → scrollCanvas; shift, or `|deltaX| > |deltaY|` → panTime; else native.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Use it in the handler.** Compute `action = wheelAction(event, magnify > 1)` first. Call `event.preventDefault()` for every action except `"native"` (return before it for `"native"`). Keep each branch's existing body. For `panTime` use `deltaPx = event.deltaX !== 0 ? event.deltaX : event.deltaY` (Shift+wheel on some browsers arrives as deltaY).
- [ ] **Step 6: Update the existing test at `repo-detail-render.test.ts:1056`.** Rename it to "plain vertical wheel is left to the browser (not prevented, range unchanged)"; assert `event.defaultPrevented === false` and the ruler/range is unchanged. Add a sibling test "Shift + wheel pans time using deltaY" using `Object.defineProperty(event, "shiftKey", { value: true })` (happy-dom drops modifiers at construction, as `magnify-view.test.ts` notes). Review Focus test: diagonal `deltaX: 50, deltaY: 50` is not prevented.
- [ ] **Step 7: Run** `npx vitest run test/views`. Expected: all PASS.
- [ ] **Step 8: Commit** `fix: plain vertical wheel over the timeline scrolls instead of panning time`.

### Task 2: Glance layout (no file tree)

**Files:**
- Modify: `src/views/repo-detail-render.ts` (`RepoDetailData`, `repoDetailRenderKey`, the `pageLayout` block at ~1276-1433)
- Modify: `styles.css` (add `.cd-layout-glance`)
- Test: `test/views/repo-detail-render.test.ts`

**Interfaces:**
- Produces: `glance?: boolean` on `RepoDetailData` (default false); key includes `glance: data.glance`.

- [ ] **Step 1: Write failing tests** (reuse the file's existing mount helper): with `glance: true` and two worktrees, the container has `.cd-worktree-panel` with two rows, no `.cd-tree-panel`, no `.cd-content-panel`, and no "Files" label; with `glance` unset, `.cd-tree-panel` and `.cd-content-panel` exist as before. Also: `repoDetailRenderKey` differs between `glance: true` and unset.
- [ ] **Step 2: Run** `npx vitest run test/views/repo-detail-render.test.ts -t glance`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add the field and key entry. In the layout block, when `data.glance`: build only the worktree panel (same rows and click handler as today, extracted so both paths share it), append it to a `div.cd-layout-glance`, add that to `container`, and skip the tree, content panel and file viewer wiring (return before them, after the `scrollToHash` call). `styles.css`: `.cd-layout-glance` is a single column, no min-height, so it sits under the timeline.
- [ ] **Step 4: Run** the new tests, then `npx vitest run test/views`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: glance layout shows worktrees only, no file tree or viewer`.

### Task 3: Summary boxes

**Files:**
- Create: `src/graph/glance-summary.ts`, `test/graph/glance-summary.test.ts`
- Modify: `src/views/repo-detail-render.ts` (the attention block at ~351-398), `styles.css`
- Test: `test/views/repo-detail-render.test.ts`

**Interfaces:**
- Consumes: `computeBranchAttention(graph, branchSync, remote)` from `src/graph/branch-attention.ts`; `formatRelativeTime(iso, now)` from `src/format.ts`.
- Produces: `export interface GlanceSummary { unpublishedCommits: number; unpublishedBranches: number; waitingToMerge: number; newestCommitIso: string | null }` and `export function summarize(graph: CommitGraph, branchSync: BranchSync[], remote: string): GlanceSummary`.

- [ ] **Step 1: Write failing tests for `summarize`.** (a) Two lanes with attention `unpublished: {count: 2}` and `{count: null}` → `unpublishedBranches: 2`, `unpublishedCommits: 2`. (b) One unmerged lane → `waitingToMerge: 1`. (c) `newestCommitIso` is the maximum `authorDate` over `graph.commits`. (d) Empty graph → zeros and `null`. Build graphs with `commit`/`modelFor` from `test/graph/track-fixtures` and a hand-made `BranchSync[]` (`state: "ahead", ahead: 2, behind: 0`, and one `state: "noUpstream"` with no `notOnGithub`).
- [ ] **Step 2: Run** `npx vitest run test/graph/glance-summary.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `summarize`** using `computeBranchAttention`; compare dates with `Date.parse`, ignoring unparseable ones.
- [ ] **Step 4: Failing render tests.** With `glance: true`: `.cd-summary` has three `.cd-summary-box` children and no `.cd-attention-bar`. Box texts: box 1 `"2 commits only on this machine"` / with none `"Everything is on GitHub"` (and `"origin"` when `remoteName: "origin"`); box 2 `"1 branch waiting to merge"` / `"2 branches…"` / `"Nothing waiting to merge"`; box 3 `"Last commit"` label with the relative time of the newest commit, and `"just now"` when that commit is after `now`; an empty graph shows `"No commits yet"`. Without `glance`, `.cd-attention-bar` renders as today. Boxes have no click handler (they are `div`s, not `button`s).
- [ ] **Step 5: Run** them. Expected: FAIL.
- [ ] **Step 6: Implement the render.** When `data.glance`, replace the banner block with `div.cd-summary` holding three `div.cd-summary-box` (a big `.cd-summary-n` line and a small `.cd-summary-l` line). Unpublished box uses `--color-red` when non-zero, waiting box `--color-orange` when non-zero, otherwise normal text. `formatRelativeTime` already returns "just now" for a future date, so no clamping is needed. CSS in `styles.css`: a three-column grid that wraps below ~480px.
- [ ] **Step 7: Run** `npx vitest run`. Expected: all PASS.
- [ ] **Step 8: Commit** `feat: three summary boxes replace the attention banner in the glance layout`.

### Task 4: Web page uses it, then verify in the running app

**Files:**
- Modify: `src/web/app.ts:191` (the `payload` object in `refreshDetail`)

- [ ] **Step 1: Set `glance: true`** in `const payload: RepoDetailData = { ...detail, now: Date.now(), scrollToHash: pendingScrollToHash, glance: true }`.
- [ ] **Step 2: Run** `npx vitest run` and `npx tsc --noEmit`. Expected: all pass, no errors.
- [ ] **Step 3: Build and run** `npm run build:web`, then `node dist/server.cjs --port 47323` in the background.
- [ ] **Step 4: Check in the browser pane:** `cmux browser --surface <dock surface> goto "http://127.0.0.1:47323/#follow"`. Confirm by eye: the three boxes show, no file tree, mouse-wheel over the timeline scrolls the page, Shift+wheel pans, pinch zooms. Report exactly which of these were seen and which were only built.
- [ ] **Step 5: Commit** `feat: web view uses the glance layout`.
