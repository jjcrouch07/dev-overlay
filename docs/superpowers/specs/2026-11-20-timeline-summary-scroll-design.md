# Timeline scroll fix, summary boxes, no file tree (web view)

## Intent
The dashboard now mostly appears as an overlay panel over cmux, so it is glanced at, not read. Three things get in the way: the timeline captures the mouse wheel (the page cannot scroll while the pointer is over it), the file tree and viewer sit below it and are no longer wanted, and the answers to "what needs me?" are text lines in a banner, not something you can read in a second.

## Goals
- Plain vertical wheel over the timeline scrolls the page / canvas natively.
- Horizontal swipe or Shift+wheel pans time. Pinch or Ctrl+wheel zooms time. Cmd+wheel magnifies. Unchanged.
- The web view shows no file tree or file viewer; the timeline uses the room.
- Three summary boxes above the timeline: branches with work only on this machine, branches waiting to merge, newest commit age. (A commit total was tried and dropped: per-branch counts overlap, so summing them counted the same commit many times, e.g. 1770 on a repo of a few hundred commits.) The first two filter nothing new yet beyond what exists (see Non-goals); they are readable counts that replace the two attention lines.

## Non-goals
- No redesign of the timeline itself (lanes, zoom bar, drag-to-pan, PR and worktree markers, ghost branches).
- No vertical git-log layout (tried as a mockup, rejected in favor of the timeline).
- Obsidian view keeps its file tree.
- Filtering the timeline by clicking a box: not in this change. Clicking a box scrolls to / highlights nothing new; boxes are display only. (Revisit once they are seen in use.)

## Anti-goals
- Do not lose mouse-only users' ability to move through time: Shift+wheel and drag-to-pan remain, and the zoom bar buttons remain.
- Do not change the Obsidian view's behavior except where the wheel fix is shared code.

## Constraints
- `renderRepoDetail` is shared by the Obsidian view and the web page. The wheel handler is in that shared code, so the wheel fix applies to both. The file tree is hidden by a new render option that only the web page sets.
- Data already exists: `computeBranchAttention` (unmerged and unpublished lanes with counts), `data.graph.commits[].authorDate` for the newest commit. No new git calls.
- A `repoDetailRenderKey` change is needed if the new option affects the DOM, so a poll does not skip a needed redraw.

## Approaches
1. Patch the existing view: fix the wheel handler, add an option to omit the file layout, turn the attention banner into three boxes. Small, reuses tested code. **Chosen.**
2. Rewrite the detail page for the web only: cleaner, but two diverging implementations of a 1,400-line renderer. Rejected.
3. Vertical feed (mockup `dashboard-in-context`): answers the same questions, but loses the timeline the user prefers. Rejected by the user.

## Decisions
- Wheel rule: Ctrl+wheel zooms time; Cmd+wheel magnifies; when magnified, wheel scrolls the canvas (already native-compatible); otherwise, if `|deltaX| > |deltaY|` or Shift is held, pan time and `preventDefault`; else do not `preventDefault` so the browser scrolls. (The user's call: vertical scroll must work over the graph.)
- Summary boxes are a new row in place of `cd-attention-bar` in the web view only; the Obsidian view keeps the banner. (My call: least disruption to the plugin.)
- Option name: `showFiles?: boolean` on `RepoDetailData`, default true.

## Left to the builder
- Exact box styling (use existing CSS variables; keep the red and orange semantics of the old lines).
- Wording of box labels (plain, sentence case).
- Empty state when nothing needs attention ("Nothing waiting").
