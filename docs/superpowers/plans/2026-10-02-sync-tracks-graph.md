# Sync Tracks Commit Graph Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the repo-detail commit graph (bubbles, sync bands, view switch) with "sync tracks": one track per branch, a top strand for the name on GitHub, a bottom dashed strand for the name on your machine, ticks for commits when zoomed in, and one vertical line at your newest commit.

**Architecture:** Three pure layers that never touch the DOM, then thin SVG/HTML drawers. `build-tracks.ts` turns the existing union `CommitGraph` plus both tip lists into a `TrackModel` (strands, ticks, stubs, alias pairs, row order). `track-geometry.ts` holds the number-crunching (pinch zones, strand and connector paths, tick fade). `track-scene.ts` turns a model plus a time-to-pixel function into a `Scene` of rows, paths and ticks. `track-graph-draw.ts`, `track-rail.ts` and `track-legend.ts` draw a scene. `repo-detail-render.ts` keeps pan, zoom, brush, nav arrows, author filter and the page shell, and calls the drawers.

**Tech Stack:** TypeScript (strict), SVG built with `document.createElementNS`, vitest + happy-dom, esbuild. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-10-02-sync-tracks-graph-design.md` (read it first; this plan implements it and says where it adds detail). Parent spec for the time axis, zoom and brush that stay: `docs/superpowers/specs/2026-09-30-linear-timeline-infinite-zoom-design.md`.

## Global Constraints

- Plugin is **read-only**: no git command that writes (no pull, push, branch move or delete). Everything run against `~/dev/Coding/talon-hub` is read-only git.
- **Never touch `~/dev/Coding/talon-hub` worktrees.** `.claude/worktrees/physicals-notify` there has 7 uncommitted files that are the user's work.
- Lane assignment in `src/graph/build-graph.ts` is **not changed** (which lane first claims a commit). Only a derivation on top of lanes (alias pairs) is added, in `build-tracks.ts`.
- Strands: top = branch name exists on GitHub, solid; bottom = branch name exists on your machine, dashed. Same weight, 1.7px. **Dashes mean nothing else**; connectors are always solid.
- Strand colour = `colorSlot` of the branch name on that side (existing; trunk is slot 0). Colours are theme tokens (`--color-*`, `--text-normal`), never hard-coded hex.
- Pinch: ~9px each side of an attach point; attach points closer together than 18px form one stretch; the solid GitHub strand is clipped away ~3px either side of the attach centre so the dashed strand shows through.
- Connectors: rounded corners, radius 12px or less, landing at the exact x of the commit. No elbows with hard angles, no S-curves.
- Commits are **not drawn** zoomed out. Ticks fade in from 30 px/day to fully visible at 60 px/day. Tick size is screen pixels, does not scale with zoom: **15px each way, 1.5px wide**; attach ticks **22px each way, 3px wide**. Do not go back to 10px/14px.
- Tick reaches **up** = commit on GitHub, **down** = commit on your machine, both = both. Down half is dashed.
- Stub length 14px, fixed.
- Vertical line = newest commit on your machine by author date among commits whose `side` is not `"github"` (made or pulled). Label "your newest commit · <date>". Not drawn without a GitHub copy of the trunk.
- Row height 50px; a track that carries two names is 64px. Trunk is the top row, every other track below.
- Rail names in their colour; "name only on your machine" / "name only on GitHub" written under a one-sided name. That is the only place that fact is written in words.
- Information is never carried by colour alone (dash style, strand position, tick direction, written names all carry it). Tick fade respects `prefers-reduced-motion` (instant switch at the 30 px/day threshold, no animation).
- No native `alert`/`confirm`/`prompt`. The graph issues no async user actions, so no new loading state.
- Keep: `branch-attention.ts` and the attention banner, `describeMergeRoute` text, `mergedInto`, `route`, `colorSlot`, `branchTags`, date-range brush (`graph-filter.ts`), `timeline-ticks.ts`, pan/zoom, linear time axis.
- User is in caveman mode for chat; commits, code and docs are normal prose. Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. `git add` files individually.
- CSS and layout are invisible to vitest. Never claim visual correctness; the user's screenshot in Obsidian is the proof.

## Review Focus

Inputs the spec implies but no spec section tests; each has a test in the task named in brackets.

1. **One commit, zero time span** (a brand-new repo or a one-commit window): one track, no `NaN` in any path, the tick still draws when zoomed in. [Task 4 scene test, Task 8 mount test]
2. **No GitHub remote at all** (this very repo has none): only bottom strands, no vertical line, no up-ticks, legend never mentions GitHub. [Task 1 model test, Task 5 draw test, Task 6 legend test]
3. **A local-only branch whose tip equals GitHub's trunk tip while local `main` is behind** (a "working branch fully pushed under main", likely common): rule 3 makes it the trunk's bottom strand and local `main` becomes the stale stub. Must not throw or lose the track. [Task 2]
4. **Author dates out of order**: a branch tip dated before its fork commit, or a merge commit dated before the branch's last commit (clock skew, rebases). Strand and connector paths must not run backwards or loop. [Task 3 geometry, Task 4 scene]
5. **Tens of thousands of commits, zoomed out**: no tick or path per commit; the scene holds zero ticks below 30 px/day. [Task 4]

Also covered: a branch tip that is not in the commit log (truncated log) drops that strand instead of throwing [Task 4]; two strands on a stub that point at different commits (rare) draw each stub at its own x [known limit, see Task 4 note].

## Execution notes

- Per the user's global rules: work in an isolated worktree, one per merge group below, not on `main`. `EnterWorktree` with a name, then `ln -s ../../../node_modules node_modules` (the worktree lives at `.claude/worktrees/<name>`), run `npm test` once to record the baseline (446 passing at `86404fa`), then work. Merge groups: **A** = Tasks 1-4 (pure modules, no UI change), **B** = Tasks 5-7 (drawers built and unit-tested, not yet mounted), **C** = Tasks 8-9 (the swap, deletions, styles), **D** = Tasks 10-11 (keyboard, real-repo check). After each group: `ExitWorktree keep`, `git merge --no-ff <branch>` from `main`, `git worktree remove --force .claude/worktrees/<name>`, `git branch -d <branch>`, `npm test`, `npx tsc --noEmit`, `npm run build` (the repo directory is the live plugin; `main.js` is gitignored).
- Every task: failing test first, run it and see it fail for the stated reason, then implement. `npm test` and `npx tsc --noEmit` are green at the end of every task (Task 8 is one atomic change; its steps are not individually green and it commits once).
- Obsidian must reload the plugin to pick up a rebuild. No agent can do that; ask the user for a fresh screenshot when a group that changes pixels lands (C and D).
- Play `afplay /System/Library/Sounds/Funk.aiff` after each response (global rule).

## File Structure

| File | Responsibility |
|---|---|
| `src/types.ts` (modify) | add `TrackStrand`, `Track`, `TrackModel`; add `tracks?: TrackModel` to `CommitGraph`; later remove `trunkLabel`, `newestLocalHash` |
| `src/graph/build-tracks.ts` (new) | pure; the six model rules, row order, `tracksFromGraph` fallback, `trackNames` |
| `src/graph/track-geometry.ts` (new) | pure; constants, `pinchZones`, `strandPath`, `solidClipRanges`, `forkPath`, `mergePath`, `tickOpacityFor` |
| `src/graph/track-scene.ts` (new) | pure; `buildScene`, `naturalRowsHeight`, `describeTrackAt` |
| `src/graph/track-nav.ts` (new) | pure; keyboard focus stepping |
| `src/views/track-graph-draw.ts` (new) | SVG: connectors, strands, ticks, newest line, hairline |
| `src/views/track-rail.ts` (new) | SVG: fixed left rail |
| `src/views/track-legend.ts` (new) | HTML legend under the graph |
| `src/views/merge-route-text.ts` (new) | `describeMergeRoute`, `routeCommitText`, `laneMergeSentence` moved out of `repo-detail-render.ts` |
| `src/graph/graph-view.ts` (modify) | attach `tracks`; later drop the view switch |
| `src/graph/layout-graph.ts` (modify) | later: keep epoch/x only; drop `laneY`, `BUBBLE_RADIUS_PX`, `LANE_HEIGHT`, `LABEL_HEIGHT`, `y` |
| `src/graph/cluster-visible.ts`, `src/graph/sync-zones.ts` (delete) | with their tests |
| `src/views/repo-detail-render.ts` (modify) | shrinks to shell + interactions; calls the drawers |
| `src/views/repo-detail-view.ts` (modify) | drops `graphView`; always asks for the union |
| `styles.css` (modify) | add track rules (Tasks 5, 6); remove dead rules (Task 9) |
| `test/graph/track-fixtures.ts` (new) | shared builders: `commit`, `ancestors`, `modelFor`, `trackNamed`, `talonShaped` |

---

### Task 1: Track model core (strands, ticks, stubs, newest commits)

**Files:**
- Modify: `src/types.ts` (add types after `GraphLane`; add `tracks?` to `CommitGraph`)
- Create: `src/graph/build-tracks.ts`
- Create: `test/graph/track-fixtures.ts`
- Test: `test/graph/build-tracks.test.ts`

**Interfaces:**
- Consumes: `CommitGraph`, `BranchTip`, `GraphLane`, `GraphCommit` from `src/types.ts`; `buildGraphForView` from `src/graph/graph-view.ts` (test fixture only, still has the `view` option at this point).
- Produces:
  - `types.ts`: `TrackStrand`, `Track`, `TrackModel` (shapes below), `CommitGraph.tracks?: TrackModel`.
  - `buildTracks(input: { graph: CommitGraph; localTips: BranchTip[]; remoteTips: BranchTip[]; trunkName: string }): TrackModel`
  - `test/graph/track-fixtures.ts`: `commit(hash, parents, authorDate, message?) => CommitInfo`, `ancestors(commits, tips) => Set<string>`, `modelFor(commits, localTips, remoteTips, trunkName?) => { graph: CommitGraph; model: TrackModel }`, `trackNamed(model, name) => Track | undefined`.

- [ ] **Step 1: Add the types**

In `src/types.ts`, add this block after the `GraphLane` interface and add `tracks?: TrackModel;` as the last field of `CommitGraph` (before its closing brace):

```ts
/** One drawn line on a track: a branch name on one side. Top strand = GitHub, bottom = your machine. */
export interface TrackStrand {
  side: "github" | "machine";
  /** The branch name on that side. */
  name: string;
  colorSlot: number;
  /** The commit the branch left from; null for the trunk (it starts at its first commit). */
  fromHash: string | null;
  /** Where that name ends on that side. */
  tipHash: string;
  /** A merged branch whose merge commit is on this strand's side only: the strand runs on to it. */
  runsOnTo?: string;
}

export interface Track {
  laneIndex: number;
  /** 1 or 2 strands, GitHub first. Never empty. */
  strands: TrackStrand[];
  /** Hashes of the commits drawn on this track (the lane's own commits), oldest first. */
  ticks: string[];
  /** True when the branch has no commits of its own: its tip is a commit on another track. */
  stub: boolean;
  /** Where the fork connector leaves from (the parent commit); null for the trunk. A stub's is its tip. */
  forkHash: string | null;
  /** Where the merge connector lands, when the branch merged and has commits of its own. */
  mergeHash: string | null;
  /** Your copy of this track's GitHub name, when it points somewhere else (alias pairs only). */
  staleLocal?: { name: string; tipHash: string };
}

export interface TrackModel {
  tracks: Track[];
  /** Lane indexes, top row first; the trunk is first. */
  rowOrder: number[];
  /** GitHub has a copy of the trunk, so there is something to compare with. */
  hasGithub: boolean;
  /** Newest commit on your machine (author date) among commits not only on GitHub. */
  newestLocalHash?: string;
  /** Newest commit on GitHub (author date) among commits not only on your machine. */
  githubNewestHash?: string;
}
```

- [ ] **Step 2: Write the test fixtures**

Create `test/graph/track-fixtures.ts`:

```ts
import { buildGraphForView } from "../../src/graph/graph-view";
import { buildTracks } from "../../src/graph/build-tracks";
import type { BranchTip, CommitGraph, CommitInfo, Track, TrackModel } from "../../src/types";

export function commit(hash: string, parents: string[], authorDate: string, message = hash): CommitInfo {
  return { hash, parents, refs: [], message, authorDate };
}

export function ancestors(commits: CommitInfo[], tips: BranchTip[]): Set<string> {
  const byHash = new Map(commits.map((c) => [c.hash, c]));
  const seen = new Set<string>();
  const stack = tips.map((t) => t.tipHash);
  while (stack.length > 0) {
    const hash = stack.pop()!;
    if (seen.has(hash)) continue;
    seen.add(hash);
    stack.push(...(byHash.get(hash)?.parents ?? []));
  }
  return seen;
}

/** The union graph the app draws, plus the track model built from it. */
export function modelFor(
  commits: CommitInfo[],
  localTips: BranchTip[],
  remoteTips: BranchTip[],
  trunkName = "main"
): { graph: CommitGraph; model: TrackModel } {
  const graph = buildGraphForView({
    commits,
    localTips,
    remoteTips,
    trunkName,
    view: "compare",
    localReach: ancestors(commits, localTips),
    remoteReach: ancestors(commits, remoteTips),
  });
  return { graph, model: buildTracks({ graph, localTips, remoteTips, trunkName }) };
}

/** The track that has a strand with this branch name. */
export function trackNamed(model: TrackModel, name: string): Track | undefined {
  return model.tracks.find((t) => t.strands.some((s) => s.name === name));
}
```

- [ ] **Step 3: Write the failing tests**

Create `test/graph/build-tracks.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { commit, modelFor, trackNamed } from "./track-fixtures";

// main: c1 - c2. Branch "feat" forks from c2.
const base = [
  commit("c1", [], "2026-01-01T00:00:00Z"),
  commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
  commit("f1", ["c2"], "2026-01-03T00:00:00Z"),
];

describe("buildTracks: strands follow branch names", () => {
  it("a name on both sides gets a GitHub strand and a machine strand in the same colour", () => {
    const { model } = modelFor(
      base,
      [{ name: "main", tipHash: "c2" }, { name: "feat", tipHash: "f1" }],
      [{ name: "main", tipHash: "c2" }, { name: "feat", tipHash: "f1" }]
    );
    const feat = trackNamed(model, "feat")!;
    expect(feat.strands.map((s) => s.side)).toEqual(["github", "machine"]);
    expect(feat.strands.map((s) => s.tipHash)).toEqual(["f1", "f1"]);
    expect(feat.strands[0].colorSlot).toBe(feat.strands[1].colorSlot);
    expect(feat.strands[0].colorSlot).toBeGreaterThan(0);
    expect(feat.strands[0].fromHash).toBe("c2");
    expect(feat.stub).toBe(false);
    expect(feat.ticks).toEqual(["f1"]);
  });

  it("a name only GitHub has gets a top strand and nothing else", () => {
    const { model } = modelFor(
      base,
      [{ name: "main", tipHash: "c2" }],
      [{ name: "main", tipHash: "c2" }, { name: "feat", tipHash: "f1" }]
    );
    expect(trackNamed(model, "feat")!.strands.map((s) => s.side)).toEqual(["github"]);
  });

  it("a name only your machine has gets a bottom strand and nothing else", () => {
    const { model } = modelFor(
      base,
      [{ name: "main", tipHash: "c2" }, { name: "feat", tipHash: "f1" }],
      [{ name: "main", tipHash: "c2" }]
    );
    expect(trackNamed(model, "feat")!.strands.map((s) => s.side)).toEqual(["machine"]);
  });

  it("the trunk's machine strand ends at your local main even when you hold newer commits", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("g1", ["c2"], "2026-01-03T00:00:00Z"),
      commit("g2", ["g1"], "2026-01-04T00:00:00Z"),
    ];
    const { model } = modelFor(commits, [{ name: "main", tipHash: "c2" }], [{ name: "main", tipHash: "g2" }]);
    const trunk = trackNamed(model, "main")!;
    expect(trunk.strands.find((s) => s.side === "github")!.tipHash).toBe("g2");
    expect(trunk.strands.find((s) => s.side === "machine")!.tipHash).toBe("c2");
    expect(trunk.strands[0].fromHash).toBeNull();
    expect(trunk.ticks).toEqual(["c1", "c2", "g1", "g2"]);
  });

  it("a branch whose two sides point at unrelated commits gets two strands that end at their own tips", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("l1", ["c1"], "2026-01-03T00:00:00Z"),
      commit("g1", ["c1"], "2026-01-04T00:00:00Z"),
    ];
    const { model } = modelFor(
      commits,
      [{ name: "main", tipHash: "c1" }, { name: "feat", tipHash: "l1" }],
      [{ name: "main", tipHash: "c1" }, { name: "feat", tipHash: "g1" }]
    );
    const feat = trackNamed(model, "feat")!;
    expect(feat.strands.find((s) => s.side === "github")!.tipHash).toBe("g1");
    expect(feat.strands.find((s) => s.side === "machine")!.tipHash).toBe("l1");
    expect(feat.ticks.sort()).toEqual(["g1", "l1"]);
  });
});

describe("buildTracks: stubs", () => {
  const commits = [
    commit("c1", [], "2026-01-01T00:00:00Z"),
    commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
    commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
  ];
  const { model } = modelFor(
    commits,
    [{ name: "main", tipHash: "c3" }, { name: "old", tipHash: "c2" }],
    [{ name: "main", tipHash: "c3" }]
  );

  it("a branch with no commits of its own is a stub that hangs from the commit it points to", () => {
    const old = trackNamed(model, "old")!;
    expect(old.stub).toBe(true);
    expect(old.ticks).toEqual([]);
    expect(old.forkHash).toBe("c2");
    expect(old.mergeHash).toBeNull();
    expect(old.strands).toHaveLength(1);
    expect(old.strands[0]).toMatchObject({ side: "machine", tipHash: "c2", fromHash: "c2" });
  });
});

describe("buildTracks: merge connectors", () => {
  // f1 is merged into main by m3, a commit only GitHub has.
  const commits = [
    commit("c1", [], "2026-01-01T00:00:00Z"),
    commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
    commit("f1", ["c2"], "2026-01-03T00:00:00Z"),
    commit("m3", ["c2", "f1"], "2026-01-05T00:00:00Z"),
  ];
  const { model } = modelFor(
    commits,
    [{ name: "main", tipHash: "c2" }, { name: "feat", tipHash: "f1" }],
    [{ name: "main", tipHash: "m3" }, { name: "feat", tipHash: "f1" }]
  );

  it("lands the merge connector on the merge commit", () => {
    expect(trackNamed(model, "feat")!.mergeHash).toBe("m3");
  });

  it("lets the GitHub strand run on to a merge only GitHub has, while the machine strand stops at its tip", () => {
    const feat = trackNamed(model, "feat")!;
    expect(feat.strands.find((s) => s.side === "github")!.runsOnTo).toBe("m3");
    expect(feat.strands.find((s) => s.side === "machine")!.runsOnTo).toBeUndefined();
  });
});

describe("buildTracks: newest commits and the remote", () => {
  it("newest local is the latest commit not only on GitHub; GitHub's newest ignores your local-only commits", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("l1", ["c2"], "2026-01-03T00:00:00Z"),
      commit("g1", ["c2"], "2026-01-04T00:00:00Z"),
    ];
    const { model } = modelFor(
      commits,
      [{ name: "main", tipHash: "c2" }, { name: "wip", tipHash: "l1" }],
      [{ name: "main", tipHash: "g1" }]
    );
    expect(model.hasGithub).toBe(true);
    expect(model.newestLocalHash).toBe("l1");
    expect(model.githubNewestHash).toBe("g1");
  });

  it("without a GitHub copy of the trunk there are only machine strands and no GitHub newest", () => {
    const { model } = modelFor(base, [{ name: "main", tipHash: "c2" }, { name: "feat", tipHash: "f1" }], []);
    expect(model.hasGithub).toBe(false);
    expect(model.tracks.every((t) => t.strands.every((s) => s.side === "machine"))).toBe(true);
    expect(model.githubNewestHash).toBeUndefined();
  });

  it("an empty graph builds an empty model", () => {
    const { model } = modelFor([], [], []);
    expect(model.tracks).toEqual([]);
    expect(model.rowOrder).toEqual([]);
  });
});
```

The last test passes no commits and no tips, and `buildCommitGraph` throws when the trunk is missing. So `modelFor` in `track-fixtures.ts` (Step 2) must start with this guard: `if (localTips.length === 0 && remoteTips.length === 0) { const graph = { lanes: [], commits: [] }; return { graph, model: buildTracks({ graph, localTips, remoteTips, trunkName }) }; }`. Add it when you create the file. It is a fixture detail, not product code.

- [ ] **Step 4: Run the tests to verify they fail**

Run: `npx vitest run test/graph/build-tracks.test.ts`
Expected: FAIL, cannot resolve `../../src/graph/build-tracks` (module not found).

- [ ] **Step 5: Implement `build-tracks.ts`**

Create `src/graph/build-tracks.ts`:

```ts
import type { BranchTip, CommitGraph, GraphCommit, GraphLane, Track, TrackModel, TrackStrand } from "../types";

export interface BuildTracksInput {
  graph: CommitGraph;
  localTips: BranchTip[];
  remoteTips: BranchTip[];
  trunkName: string;
}

const NEVER = "￿"; // sorts after every date: a branch that never landed comes last

// Where a branch's merge connector lands: the merge into the branch it joined on its way to the
// trunk when that merge is drawn, otherwise the commit where it entered the trunk.
function mergePointHash(lane: GraphLane, drawn: Map<string, GraphCommit>): string | null {
  const hash = lane.mergedInto && drawn.has(lane.mergedInto.hash) ? lane.mergedInto.hash : lane.mergeCommitHash;
  return hash && drawn.has(hash) ? hash : null;
}

const byDate = (a: GraphCommit, b: GraphCommit): number => a.authorDate.localeCompare(b.authorDate) || a.x - b.x;

export function buildTracks({ graph, localTips, remoteTips, trunkName }: BuildTracksInput): TrackModel {
  const hasGithub = remoteTips.some((tip) => tip.name === trunkName);
  const commitByHash = new Map(graph.commits.map((c) => [c.hash, c]));
  const ownByLane = new Map<number, GraphCommit[]>();
  for (const commit of graph.commits) {
    const list = ownByLane.get(commit.lane);
    if (list) list.push(commit);
    else ownByLane.set(commit.lane, [commit]);
  }
  const localByName = new Map(localTips.map((tip) => [tip.name, tip]));
  const remoteByName = new Map(remoteTips.map((tip) => [tip.name, tip]));
  const laneByName = new Map(graph.lanes.map((lane) => [lane.branchName, lane]));
  const laneMeta = new Map(graph.lanes.map((lane) => [lane.index, lane]));
  const slotOf = (name: string): number => laneByName.get(name)?.colorSlot ?? 0;

  const tracks: Track[] = [];
  for (const lane of graph.lanes) {
    const own = ownByLane.get(lane.index) ?? [];
    const stub = own.length === 0;
    const githubTip = remoteByName.get(lane.branchName);
    const machineTip = localByName.get(lane.branchName);
    const strand = (side: TrackStrand["side"], tip: BranchTip): TrackStrand => ({
      side,
      name: tip.name,
      colorSlot: slotOf(tip.name),
      fromHash: lane.index === 0 ? null : stub ? tip.tipHash : lane.branchPointHash,
      tipHash: tip.tipHash,
    });
    const strands: TrackStrand[] = [];
    if (githubTip) strands.push(strand("github", githubTip));
    if (machineTip) strands.push(strand("machine", machineTip));
    if (strands.length === 0) continue;

    const mergeHash = !stub && lane.index !== 0 && lane.merged ? mergePointHash(lane, commitByHash) : null;
    if (mergeHash) {
      // A merge that exists on one side only is carried by that side's strand running on to it.
      const side = commitByHash.get(mergeHash)?.side;
      const carrier =
        side === "github"
          ? strands.find((s) => s.side === "github")
          : side === "local"
            ? strands.find((s) => s.side === "machine")
            : undefined;
      if (carrier) carrier.runsOnTo = mergeHash;
    }
    tracks.push({
      laneIndex: lane.index,
      strands,
      ticks: own.map((c) => c.hash),
      stub,
      forkHash: lane.index === 0 ? null : stub ? strands[0].tipHash : lane.branchPointHash,
      mergeHash,
    });
  }

  const rowOrder = orderRows(tracks, laneMeta, commitByHash, new Map());

  const newest = (include: (c: GraphCommit) => boolean): string | undefined =>
    graph.commits
      .filter(include)
      .reduce<GraphCommit | undefined>((best, c) => (!best || byDate(c, best) > 0 ? c : best), undefined)?.hash;
  const newestLocalHash = newest((c) => c.side !== "github");
  const githubNewestHash = hasGithub ? newest((c) => c.side !== "local") : undefined;

  return {
    tracks,
    rowOrder,
    hasGithub,
    ...(newestLocalHash ? { newestLocalHash } : {}),
    ...(githubNewestHash ? { githubNewestHash } : {}),
  };
}

/**
 * Top row first. The trunk is the root. A stub sits directly below the track its tip commit is on,
 * and a branch that merged into another branch sits below that branch; everything else sits below
 * the trunk. Siblings keep the existing reading order: when they landed, then last touched, then name.
 */
function orderRows(
  tracks: Track[],
  laneMeta: Map<number, GraphLane>,
  commitByHash: Map<string, GraphCommit>,
  laneRemap: Map<number, number>
): number[] {
  const trackByLane = new Map(tracks.map((t) => [t.laneIndex, t]));
  const dateOf = (hash: string | null | undefined): string => (hash ? (commitByHash.get(hash)?.authorDate ?? "") : "");

  const anchorOf = (track: Track): number => {
    const lane = laneMeta.get(track.laneIndex)!;
    const raw = track.stub
      ? commitByHash.get(track.strands[0].tipHash)?.lane
      : lane.mergedInto && commitByHash.has(lane.mergedInto.hash)
        ? commitByHash.get(lane.mergedInto.hash)!.lane
        : 0;
    const resolved = raw === undefined ? 0 : (laneRemap.get(raw) ?? raw);
    return resolved !== track.laneIndex && trackByLane.has(resolved) ? resolved : 0;
  };

  const anchors = new Map(tracks.filter((t) => t.laneIndex !== 0).map((t) => [t.laneIndex, anchorOf(t)]));
  // Two branches that merged into each other would loop: send the one that closes the loop to the trunk.
  for (const laneIndex of anchors.keys()) {
    const seen = new Set([laneIndex]);
    let cursor = anchors.get(laneIndex)!;
    while (cursor !== 0) {
      if (seen.has(cursor)) {
        anchors.set(laneIndex, 0);
        break;
      }
      seen.add(cursor);
      cursor = anchors.get(cursor) ?? 0;
    }
  }

  const rank = (t: Track) => {
    const lane = laneMeta.get(t.laneIndex)!;
    return {
      landed: lane.mergeCommitHash ? dateOf(lane.mergeCommitHash) : NEVER,
      tipped: t.strands.map((s) => dateOf(s.tipHash)).reduce((a, b) => (b > a ? b : a), ""),
      name: t.strands[0].name,
    };
  };
  const compare = (a: Track, b: Track): number => {
    const ra = rank(a);
    const rb = rank(b);
    return ra.landed.localeCompare(rb.landed) || ra.tipped.localeCompare(rb.tipped) || ra.name.localeCompare(rb.name);
  };

  const children = new Map<number, Track[]>();
  for (const track of tracks) {
    if (track.laneIndex === 0) continue;
    const anchor = anchors.get(track.laneIndex) ?? 0;
    children.set(anchor, [...(children.get(anchor) ?? []), track]);
  }
  const rowOrder: number[] = [];
  const visit = (laneIndex: number): void => {
    rowOrder.push(laneIndex);
    for (const child of [...(children.get(laneIndex) ?? [])].sort(compare)) visit(child.laneIndex);
  };
  if (trackByLane.has(0)) visit(0);
  return rowOrder;
}
```

(The empty `new Map()` passed to `orderRows` is the lane remap Task 2 fills in for alias pairs. Leaving it as an argument now keeps Task 2 a small diff.)

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run test/graph/build-tracks.test.ts`
Expected: PASS (all tests in the file).

- [ ] **Step 7: Full suite and types**

Run: `npm test && npx tsc --noEmit`
Expected: all green (the new `tracks?` field is optional, nothing else changed).

- [ ] **Step 8: Commit**

```bash
git add src/types.ts src/graph/build-tracks.ts test/graph/track-fixtures.ts test/graph/build-tracks.test.ts
git commit -m "$(cat <<'EOF'
feat: track model with strands, stubs, merge carriers, newest commits

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Alias pairs, stale local names, row order, rail names

**Files:**
- Modify: `src/graph/build-tracks.ts` (alias pass, `trackNames`, `tracksFromGraph`, pass the lane remap to `orderRows`)
- Modify: `test/graph/track-fixtures.ts` (add `talonShaped`)
- Test: `test/graph/build-tracks.test.ts` (append), `test/graph/talon-shaped.test.ts` (new)

**Interfaces:**
- Consumes: Task 1's `buildTracks`, `modelFor`, `trackNamed`.
- Produces:
  - `trackNames(track: Track, hasGithub: boolean): TrackName[]`, `TrackName = { name: string; colorSlot: number; note?: "name only on your machine" | "name only on GitHub" }`
  - `tracksFromGraph(graph: CommitGraph): TrackModel` (fallback for graphs built without tips, such as hand-built test graphs)
  - `talonShaped(): { commits: CommitInfo[]; localTips: BranchTip[]; remoteTips: BranchTip[] }` in the fixtures file.

- [ ] **Step 1: Add the talon-hub-shaped fixture**

Append to `test/graph/track-fixtures.ts` (add `import type { BranchTip, CommitInfo }` if not already imported; they are):

```ts
/**
 * A trimmed history that reproduces the verified facts about ~/dev/Coding/talon-hub (spec: "Verified
 * facts"). No real messages or authors. Names of commits are the hashes below.
 *   m1..m5  trunk (m2 = your local main, m3 = jv + stale local expiry-tracking, m4 = notify, m5 = merges n1)
 *   s1, t1  standings / tryout, local-only names (t1 sits on s1)
 *   n1      newest-as-of-8/26, a GitHub-only name whose commit you hold
 *   x       your own merge of m5 and t1 (Sep 3): local `merge/all-features-into-physicals`
 *           and GitHub `feature/physical-expiry-tracking`
 *   j       Josh's merge of x into trunk (Sep 6), only on GitHub; top = newest on GitHub
 */
export function talonShaped(): { commits: CommitInfo[]; localTips: BranchTip[]; remoteTips: BranchTip[] } {
  const commits = [
    commit("m1", [], "2026-07-08T12:00:00Z"),
    commit("m2", ["m1"], "2026-08-20T12:00:00Z"),
    commit("m3", ["m2"], "2026-08-21T12:00:00Z"),
    commit("m4", ["m3"], "2026-08-24T09:00:00Z"),
    commit("s1", ["m3"], "2026-08-24T10:00:00Z"),
    commit("t1", ["s1"], "2026-08-25T12:00:00Z"),
    commit("n1", ["m4"], "2026-08-26T12:00:00Z"),
    commit("m5", ["m4", "n1"], "2026-08-29T12:00:00Z"),
    commit("x", ["m5", "t1"], "2026-09-03T12:00:00Z"),
    commit("j", ["m5", "x"], "2026-09-06T12:00:00Z"),
    commit("top", ["j"], "2026-09-22T12:00:00Z"),
  ];
  const localTips: BranchTip[] = [
    { name: "main", tipHash: "m2" },
    { name: "feature/physical-expiry-tracking", tipHash: "m3" },
    { name: "feature/jv-roster-promotion", tipHash: "m3" },
    { name: "feature/physical-notify-digest", tipHash: "m4" },
    { name: "feature/standings-inclusion", tipHash: "s1" },
    { name: "feature/tryout-event-builder", tipHash: "t1" },
    { name: "merge/all-features-into-physicals", tipHash: "x" },
  ];
  const remoteTips: BranchTip[] = [
    { name: "main", tipHash: "top" },
    { name: "feature/physical-expiry-tracking", tipHash: "x" },
    { name: "newest-as-of-8/26", tipHash: "n1" },
  ];
  return { commits, localTips, remoteTips };
}
```

- [ ] **Step 2: Write the failing tests**

Append to `test/graph/build-tracks.test.ts`:

```ts
import { trackNames, tracksFromGraph } from "../../src/graph/build-tracks";

describe("buildTracks: alias pairs (rule 3)", () => {
  const commits = [
    commit("c1", [], "2026-01-01T00:00:00Z"),
    commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
    commit("a1", ["c2"], "2026-01-03T00:00:00Z"),
  ];

  it("draws a local-only name with the same tip as a GitHub name as that track's bottom strand", () => {
    const { model } = modelFor(
      commits,
      [{ name: "main", tipHash: "c2" }, { name: "local-name", tipHash: "a1" }],
      [{ name: "main", tipHash: "c2" }, { name: "gh-name", tipHash: "a1" }]
    );
    expect(model.tracks).toHaveLength(2); // the alias gets no track of its own
    const pair = trackNamed(model, "gh-name")!;
    expect(pair).toBe(trackNamed(model, "local-name"));
    expect(pair.strands.map((s) => [s.side, s.name])).toEqual([
      ["github", "gh-name"],
      ["machine", "local-name"],
    ]);
    expect(pair.strands[0].colorSlot).not.toBe(pair.strands[1].colorSlot); // two names, two colours
    expect(pair.ticks).toEqual(["a1"]);
    expect(pair.staleLocal).toBeUndefined();
  });

  it("keeps working when the local-only name is the one that claimed the commits", () => {
    // Same tip date on both sides: the local name is walked first and owns a1; gh-name has no lane commits.
    const { model, graph } = modelFor(
      commits,
      [{ name: "main", tipHash: "c2" }, { name: "local-name", tipHash: "a1" }],
      [{ name: "main", tipHash: "c2" }, { name: "gh-name", tipHash: "a1" }]
    );
    const pair = trackNamed(model, "local-name")!;
    expect(pair.ticks).toEqual(["a1"]);
    expect(graph.commits.find((c) => c.hash === "a1")!.lane).toBe(pair.laneIndex);
  });

  it("does not alias when GitHub's name also exists locally at the same commit", () => {
    const { model } = modelFor(
      commits,
      [{ name: "main", tipHash: "c2" }, { name: "gh-name", tipHash: "a1" }, { name: "other", tipHash: "a1" }],
      [{ name: "main", tipHash: "c2" }, { name: "gh-name", tipHash: "a1" }]
    );
    expect(model.tracks).toHaveLength(3);
    expect(trackNamed(model, "other")!.stub).toBe(true);
  });

  it("makes your stale copy of the GitHub name a staleLocal marker", () => {
    const more = [...commits, commit("old", ["c1"], "2026-01-01T12:00:00Z")];
    const { model } = modelFor(
      more,
      [{ name: "main", tipHash: "c2" }, { name: "gh-name", tipHash: "old" }, { name: "local-name", tipHash: "a1" }],
      [{ name: "main", tipHash: "c2" }, { name: "gh-name", tipHash: "a1" }]
    );
    const pair = trackNamed(model, "gh-name")!;
    expect(pair.staleLocal).toEqual({ name: "gh-name", tipHash: "old" });
    expect(pair.strands.find((s) => s.side === "machine")!.name).toBe("local-name");
  });

  it("aliases onto the trunk when a local-only branch sits on GitHub's trunk tip and local main is behind", () => {
    const trunk = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
    ];
    const { model } = modelFor(
      trunk,
      [{ name: "main", tipHash: "c2" }, { name: "Josiah", tipHash: "c3" }],
      [{ name: "main", tipHash: "c3" }]
    );
    expect(model.tracks).toHaveLength(1);
    const t = model.tracks[0];
    expect(t.strands.map((s) => [s.side, s.name, s.tipHash])).toEqual([
      ["github", "main", "c3"],
      ["machine", "Josiah", "c3"],
    ]);
    expect(t.staleLocal).toEqual({ name: "main", tipHash: "c2" });
    expect(model.rowOrder).toEqual([0]);
  });
});

describe("buildTracks: row order", () => {
  it("puts the trunk first, a stub under the track its tip is on, and a branch that merged into another under it", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("a1", ["c2"], "2026-01-03T00:00:00Z"),
      commit("b1", ["a1"], "2026-01-04T00:00:00Z"),
      commit("ma", ["c2", "a1"], "2026-01-05T00:00:00Z"),
      commit("mb", ["ma", "b1"], "2026-01-06T00:00:00Z"),
    ];
    const tips = [
      { name: "main", tipHash: "mb" },
      { name: "alpha", tipHash: "a1" },
      { name: "beta", tipHash: "b1" },
      { name: "pointer", tipHash: "c2" },
    ];
    const { model } = modelFor(commits, tips, tips);
    const names = model.rowOrder.map((i) => model.tracks.find((t) => t.laneIndex === i)!.strands[0].name);
    expect(names[0]).toBe("main");
    expect(new Set(names)).toEqual(new Set(["main", "alpha", "beta", "pointer"]));
    // beta's work went into main through alpha's merge, so it sits right under alpha
    expect(names.indexOf("beta")).toBe(names.indexOf("alpha") + 1);
  });
});

describe("trackNames", () => {
  it("names a name that exists on both sides once, with no note", () => {
    const { model } = modelFor(
      base,
      [{ name: "main", tipHash: "c2" }, { name: "mine", tipHash: "f1" }],
      [{ name: "main", tipHash: "c2" }, { name: "theirs", tipHash: "f1" }]
    );
    expect(trackNames(trackNamed(model, "main")!, true)).toEqual([{ name: "main", colorSlot: 0 }]);
  });

  it("lists both names of an alias pair, each with the note for the side it exists on", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("a1", ["c2"], "2026-01-03T00:00:00Z"),
      commit("old", ["c1"], "2026-01-01T12:00:00Z"),
    ];
    const { model } = modelFor(
      commits,
      [{ name: "main", tipHash: "c2" }, { name: "gh-name", tipHash: "old" }, { name: "local-name", tipHash: "a1" }],
      [{ name: "main", tipHash: "c2" }, { name: "gh-name", tipHash: "a1" }]
    );
    const names = trackNames(trackNamed(model, "gh-name")!, true);
    expect(names.map((n) => n.name)).toEqual(["gh-name", "local-name"]);
    expect(names[0].note).toBeUndefined(); // gh-name exists on both sides (stale copy on your machine)
    expect(names[1].note).toBe("name only on your machine");
  });

  it("writes no notes when there is no GitHub copy to compare with", () => {
    const { model } = modelFor(base, [{ name: "main", tipHash: "c2" }, { name: "feat", tipHash: "f1" }], []);
    expect(model.tracks.flatMap((t) => trackNames(t, model.hasGithub)).every((n) => n.note === undefined)).toBe(true);
  });
});

describe("tracksFromGraph", () => {
  it("builds machine-only tracks for a hand-built graph that carries no tip lists", () => {
    const model = tracksFromGraph({
      lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
      commits: [
        { hash: "a", message: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "b", message: "b", authorDate: "2026-01-02T00:00:00Z", lane: 0, x: 1, isMerge: false },
      ],
    });
    expect(model.hasGithub).toBe(false);
    expect(model.tracks[0].strands).toEqual([
      { side: "machine", name: "main", colorSlot: 0, fromHash: null, tipHash: "b" },
    ]);
    expect(model.tracks[0].ticks).toEqual(["a", "b"]);
  });
});
```

Create `test/graph/talon-shaped.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { trackNames } from "../../src/graph/build-tracks";
import { modelFor, talonShaped, trackNamed } from "./track-fixtures";

describe("talon-hub shaped history", () => {
  const { commits, localTips, remoteTips } = talonShaped();
  const { graph, model } = modelFor(commits, localTips, remoteTips);
  const nameOf = (laneIndex: number) => model.tracks.find((t) => t.laneIndex === laneIndex)!.strands[0].name;

  it("has seven tracks: the alias gets no row of its own", () => {
    expect(model.tracks).toHaveLength(7);
    expect(model.tracks.filter((t) => t.stub)).toHaveLength(2);
  });

  it("main's machine strand stops at your local main while GitHub's runs to the newest commit", () => {
    const main = trackNamed(model, "main")!;
    expect(main.strands.find((s) => s.side === "machine")!.tipHash).toBe("m2");
    expect(main.strands.find((s) => s.side === "github")!.tipHash).toBe("top");
    expect(main.ticks).toEqual(["m1", "m2", "m3", "m4", "m5", "j", "top"]);
  });

  it("the two zero-commit branches are machine-only stubs on commits main already has", () => {
    const jv = trackNamed(model, "feature/jv-roster-promotion")!;
    const notify = trackNamed(model, "feature/physical-notify-digest")!;
    expect(jv).toMatchObject({ stub: true, forkHash: "m3", mergeHash: null });
    expect(notify).toMatchObject({ stub: true, forkHash: "m4", mergeHash: null });
    expect(jv.strands.map((s) => s.side)).toEqual(["machine"]);
  });

  it("the alias pair is one track: orange-style GitHub name on top, your merge name below, stale local marked", () => {
    const pair = trackNamed(model, "feature/physical-expiry-tracking")!;
    expect(pair).toBe(trackNamed(model, "merge/all-features-into-physicals"));
    expect(pair.ticks).toEqual(["x"]);
    expect(pair.staleLocal).toEqual({ name: "feature/physical-expiry-tracking", tipHash: "m3" });
    expect(pair.strands.map((s) => [s.side, s.name])).toEqual([
      ["github", "feature/physical-expiry-tracking"],
      ["machine", "merge/all-features-into-physicals"],
    ]);
    // Josh's merge exists only on GitHub, so the GitHub strand runs on to it.
    expect(pair.strands[0].runsOnTo).toBe("j");
    expect(pair.mergeHash).toBe("j");
    expect(trackNames(pair, true).map((n) => n.note)).toEqual([undefined, "name only on your machine"]);
  });

  it("branches that merged through another branch sit under it, not under the trunk", () => {
    const names = model.rowOrder.map(nameOf);
    expect(names).toEqual([
      "main",
      "feature/jv-roster-promotion",
      "feature/physical-notify-digest",
      "newest-as-of-8/26",
      "feature/physical-expiry-tracking",
      "feature/standings-inclusion",
      "feature/tryout-event-builder",
    ]);
    expect(trackNamed(model, "feature/standings-inclusion")!.mergeHash).toBe("x");
  });

  it("names only GitHub has and names only your machine has read as such", () => {
    expect(trackNamed(model, "newest-as-of-8/26")!.strands.map((s) => s.side)).toEqual(["github"]);
    expect(trackNamed(model, "feature/tryout-event-builder")!.strands.map((s) => s.side)).toEqual(["machine"]);
  });

  it("the vertical line is at your own merge (newest on your machine), GitHub's newest is the tip", () => {
    expect(model.newestLocalHash).toBe("x");
    expect(model.githubNewestHash).toBe("top");
    expect(graph.commits.find((c) => c.hash === "j")!.side).toBe("github");
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run test/graph/build-tracks.test.ts test/graph/talon-shaped.test.ts`
Expected: FAIL: `trackNames` / `tracksFromGraph` are not exported; alias tests find 3 tracks instead of 2.

- [ ] **Step 4: Implement the alias pass, `trackNames`, `tracksFromGraph`**

In `src/graph/build-tracks.ts`, add the alias pass and use it in the track loop. Replace the top of `buildTracks` (from `const slotOf` through the end of the `for (const lane of graph.lanes)` loop) so it reads as follows. The unchanged pieces are kept; the changes are the alias block, `consumed` skip, `pair` handling and `staleLocal`:

```ts
  const slotOf = (name: string): number => laneByName.get(name)?.colorSlot ?? 0;

  // Rule 3: a local-only name L whose tip equals the tip of a different-named GitHub branch G,
  // where G's own local copy is absent or elsewhere, is G's bottom strand. They share one track.
  // The track is the lane that owns the commits (either lane may, depending on walk order).
  const pairByLane = new Map<number, { github: string; machine: string }>();
  const laneRemap = new Map<number, number>(); // the lane an alias pair gave up -> the lane that carries it
  const consumed = new Set<number>();
  const taken = new Set<string>();
  for (const local of [...localTips].sort((a, b) => a.name.localeCompare(b.name))) {
    if (remoteByName.has(local.name)) continue;
    const twin = remoteTips
      .filter((remote) => remote.tipHash === local.tipHash && remote.name !== local.name && !taken.has(remote.name))
      .filter((remote) => localByName.get(remote.name)?.tipHash !== remote.tipHash)
      .sort((a, b) => a.name.localeCompare(b.name))[0];
    const localLane = laneByName.get(local.name);
    const githubLane = twin ? laneByName.get(twin.name) : undefined;
    if (!twin || !localLane || !githubLane) continue;
    taken.add(twin.name);
    const githubOwns = (ownByLane.get(githubLane.index)?.length ?? 0) > 0;
    const localOwns = (ownByLane.get(localLane.index)?.length ?? 0) > 0;
    const primary = githubOwns || !localOwns ? githubLane : localLane;
    const other = primary === githubLane ? localLane : githubLane;
    consumed.add(other.index);
    laneRemap.set(other.index, primary.index);
    pairByLane.set(primary.index, { github: twin.name, machine: local.name });
  }

  const tracks: Track[] = [];
  for (const lane of graph.lanes) {
    if (consumed.has(lane.index)) continue;
    const own = ownByLane.get(lane.index) ?? [];
    const stub = own.length === 0;
    const pair = pairByLane.get(lane.index);
    const githubTip = remoteByName.get(pair?.github ?? lane.branchName);
    const machineTip = localByName.get(pair?.machine ?? lane.branchName);
    const strand = (side: TrackStrand["side"], tip: BranchTip): TrackStrand => ({
      side,
      name: tip.name,
      colorSlot: slotOf(tip.name),
      fromHash: lane.index === 0 ? null : stub ? tip.tipHash : lane.branchPointHash,
      tipHash: tip.tipHash,
    });
    const strands: TrackStrand[] = [];
    if (githubTip) strands.push(strand("github", githubTip));
    if (machineTip) strands.push(strand("machine", machineTip));
    if (strands.length === 0) continue;

    const mergeHash = !stub && lane.index !== 0 && lane.merged ? mergePointHash(lane, commitByHash) : null;
    if (mergeHash) {
      const side = commitByHash.get(mergeHash)?.side;
      const carrier =
        side === "github"
          ? strands.find((s) => s.side === "github")
          : side === "local"
            ? strands.find((s) => s.side === "machine")
            : undefined;
      if (carrier) carrier.runsOnTo = mergeHash;
    }
    const staleCopy = pair ? localByName.get(pair.github) : undefined;
    tracks.push({
      laneIndex: lane.index,
      strands,
      ticks: own.map((c) => c.hash),
      stub,
      forkHash: lane.index === 0 ? null : stub ? strands[0].tipHash : lane.branchPointHash,
      mergeHash,
      ...(pair && staleCopy && githubTip && staleCopy.tipHash !== githubTip.tipHash
        ? { staleLocal: { name: staleCopy.name, tipHash: staleCopy.tipHash } }
        : {}),
    });
  }

  const rowOrder = orderRows(tracks, laneMeta, commitByHash, laneRemap);
```

(The old `const rowOrder = orderRows(..., new Map())` line is replaced by the last line above.)

Add `trackNames` and `tracksFromGraph` at the bottom of the file:

```ts
export interface TrackName {
  name: string;
  colorSlot: number;
  /** Set when the name exists on one side only (and GitHub has a copy of the trunk to compare with). */
  note?: "name only on your machine" | "name only on GitHub";
}

/**
 * The names a track speaks for, in strand order, for the rail. A name on both sides (including a
 * stale copy of a GitHub name on your machine) has no note.
 */
export function trackNames(track: Track, hasGithub: boolean): TrackName[] {
  const order: string[] = [];
  const info = new Map<string, { colorSlot: number; github: boolean; machine: boolean }>();
  const add = (name: string, colorSlot: number, side: TrackStrand["side"]): void => {
    let entry = info.get(name);
    if (!entry) {
      entry = { colorSlot, github: false, machine: false };
      info.set(name, entry);
      order.push(name);
    }
    entry[side] = true;
  };
  for (const s of track.strands) add(s.name, s.colorSlot, s.side);
  if (track.staleLocal) {
    const stale = track.staleLocal;
    add(stale.name, track.strands.find((s) => s.name === stale.name)?.colorSlot ?? 0, "machine");
  }
  return order.map((name) => {
    const e = info.get(name)!;
    const note: TrackName["note"] =
      !hasGithub || (e.github && e.machine) ? undefined : e.machine ? "name only on your machine" : "name only on GitHub";
    return { name, colorSlot: e.colorSlot, ...(note ? { note } : {}) };
  });
}

/**
 * A model for a graph that was built without tip lists (a hand-made graph in a test, say): every
 * lane is on your machine unless it says it is on GitHub, ending at its newest commit.
 */
export function tracksFromGraph(graph: CommitGraph): TrackModel {
  const localTips: BranchTip[] = [];
  const remoteTips: BranchTip[] = [];
  for (const lane of graph.lanes) {
    const own = graph.commits.filter((c) => c.lane === lane.index);
    const tipHash = own.length > 0 ? own[own.length - 1].hash : lane.branchPointHash;
    if (!tipHash) continue;
    if (lane.onGithub) remoteTips.push({ name: lane.branchName, tipHash });
    if (lane.onMachine ?? !lane.onGithub) localTips.push({ name: lane.branchName, tipHash });
  }
  return buildTracks({ graph, localTips, remoteTips, trunkName: graph.lanes[0]?.branchName ?? "main" });
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run test/graph/build-tracks.test.ts test/graph/talon-shaped.test.ts`
Expected: PASS. If the row-order assertion in `talon-shaped.test.ts` fails, print `model.rowOrder.map(nameOf)` and check against the walk order derived in the fixture's header comment before changing anything; the expected order was worked out by hand from `build-graph.ts` (trunk children ranked by when they landed: jv Aug 21, notify Aug 24, newest Aug 29, expiry Sep 6; standings and tryout hang under the track their merge went through).

- [ ] **Step 6: Full suite and types**

Run: `npm test && npx tsc --noEmit`
Expected: green.

- [ ] **Step 7: Commit**

```bash
git add src/graph/build-tracks.ts test/graph/track-fixtures.ts test/graph/build-tracks.test.ts test/graph/talon-shaped.test.ts
git commit -m "$(cat <<'EOF'
feat: alias pairs, stale local names, row order and rail names for tracks

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: Track geometry (pure maths)

**Files:**
- Create: `src/graph/track-geometry.ts`
- Test: `test/graph/track-geometry.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: constants `STRAND_OFFSET_PX = 4`, `PINCH_HALF_PX = 9`, `PINCH_HOLE_PX = 3`, `STUB_LENGTH_PX = 14`, `CORNER_RADIUS_PX = 12`, `TICK_HALF_PX = 15`, `ATTACH_TICK_HALF_PX = 22`, `TICK_FADE_START_PX_PER_DAY = 30`, `TICK_FADE_FULL_PX_PER_DAY = 60`; `interface PinchZone { start: number; end: number; first: number; last: number; centers: number[] }`; `pinchZones(attachXs: number[], span: [number, number]): PinchZone[]`; `strandPath(x0: number, x1: number, y: number, rowY: number, zones: PinchZone[]): string`; `solidClipRanges(x0: number, x1: number, centers: number[], hole?: number): Array<[number, number]>`; `forkPath(px: number, py: number, cy: number, radius?: number): string`; `mergePath(ex: number, ey: number, tx: number, ty: number, radius?: number): string`; `tickOpacityFor(pxPerDay: number, reducedMotion: boolean): number`.

- [ ] **Step 1: Write the failing tests**

Create `test/graph/track-geometry.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import {
  pinchZones,
  strandPath,
  solidClipRanges,
  forkPath,
  mergePath,
  tickOpacityFor,
} from "../../src/graph/track-geometry";

describe("pinchZones", () => {
  it("makes a zone 9px either side of an attach point inside the span", () => {
    expect(pinchZones([110], [100, 200])).toEqual([{ start: 101, end: 119, first: 110, last: 110, centers: [110] }]);
  });

  it("joins attach points closer together than twice the pinch width into one stretch", () => {
    const zones = pinchZones([100, 112], [0, 1000]);
    expect(zones).toHaveLength(1);
    expect(zones[0]).toMatchObject({ start: 91, end: 121, first: 100, last: 112, centers: [100, 112] });
  });

  it("keeps attach points 18px or more apart as separate zones", () => {
    expect(pinchZones([100, 118], [0, 1000])).toHaveLength(2);
  });

  it("ignores attach points at or beyond the ends of the stretch where both strands exist", () => {
    expect(pinchZones([100, 200], [100, 200])).toEqual([]);
    expect(pinchZones([50, 500], [100, 200])).toEqual([]);
  });

  it("clips a zone to the stretch", () => {
    const [zone] = pinchZones([104], [100, 200]);
    expect(zone.start).toBe(100);
    expect(zone.end).toBe(113);
  });

  it("makes no zones when the stretch is too short to pinch", () => {
    expect(pinchZones([100], [100, 101])).toEqual([]);
  });
});

describe("strandPath", () => {
  it("is a straight line without zones", () => {
    expect(strandPath(10, 90, 46, 50, [])).toBe("M 10 46 L 90 46");
  });

  it("tapers to the row centre at an attach point and opens again", () => {
    const d = strandPath(100, 200, 46, 50, pinchZones([150], [100, 200]));
    expect(d.startsWith("M 100 46 L 141 46 C ")).toBe(true);
    expect(d).toContain("150 50"); // reaches the row centre at the attach point
    expect(d.endsWith("L 200 46")).toBe(true);
  });

  it("never emits NaN", () => {
    expect(strandPath(0, 0, 0, 0, [])).not.toContain("NaN");
  });
});

describe("solidClipRanges", () => {
  it("keeps the whole strand when there is nothing to hide", () => {
    expect(solidClipRanges(100, 200, [])).toEqual([[100, 200]]);
  });

  it("cuts 3px either side of each attach centre", () => {
    expect(solidClipRanges(100, 200, [150])).toEqual([
      [100, 147],
      [153, 200],
    ]);
  });

  it("merges holes that touch and drops ranges that vanish", () => {
    expect(solidClipRanges(100, 200, [102, 106])).toEqual([[111, 200]]);
    expect(solidClipRanges(100, 200, [101])).toEqual([[104, 200]]);
  });
});

describe("forkPath", () => {
  it("drops vertically at the parent x and turns into the child with a 12px corner", () => {
    expect(forkPath(110, 65, 111)).toBe("M 110 65 V 99 Q 110 111 122 111");
  });

  it("shrinks the corner when the rows are close together", () => {
    expect(forkPath(10, 0, 6)).toBe("M 10 0 V 0 Q 10 6 16 6");
  });

  it("goes upward when the child row is above the parent", () => {
    expect(forkPath(10, 100, 40)).toBe("M 10 100 V 52 Q 10 40 22 40");
  });
});

describe("mergePath", () => {
  it("runs along the child, turns at the target x and rises to the target", () => {
    expect(mergePath(115, 111, 130, 65)).toBe("M 115 111 H 118 Q 130 111 130 99 V 65");
  });

  it("does not run backwards or loop when the merge is dated before the branch's last commit", () => {
    const d = mergePath(130, 111, 115, 65);
    expect(d).toBe("M 130 111 H 127 Q 115 111 115 99 V 65");
    expect(d).not.toContain("NaN");
  });

  it("shrinks the corner when there is little horizontal room", () => {
    expect(mergePath(100, 111, 104, 65)).toBe("M 100 111 H 100 Q 104 111 104 107 V 65");
  });

  it("falls back to a plain elbow when there is no room for a corner", () => {
    expect(mergePath(100, 111, 100, 65)).toBe("M 100 111 H 100 V 65");
  });
});

describe("tickOpacityFor", () => {
  it("is 0 below 30 px/day, 1 from 60 px/day, and ramps in between", () => {
    expect(tickOpacityFor(10, false)).toBe(0);
    expect(tickOpacityFor(30, false)).toBe(0);
    expect(tickOpacityFor(45, false)).toBeCloseTo(0.5);
    expect(tickOpacityFor(60, false)).toBe(1);
    expect(tickOpacityFor(500, false)).toBe(1);
  });

  it("switches instantly at the threshold when the user prefers reduced motion", () => {
    expect(tickOpacityFor(29.9, true)).toBe(0);
    expect(tickOpacityFor(30, true)).toBe(1);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run test/graph/track-geometry.test.ts`
Expected: FAIL: cannot resolve `../../src/graph/track-geometry`.

- [ ] **Step 3: Implement**

Create `src/graph/track-geometry.ts`:

```ts
// Pure geometry for the sync-tracks graph: nothing here touches the DOM.

export const STRAND_OFFSET_PX = 4; // the GitHub strand sits this far above the row centre, the machine strand this far below
export const PINCH_HALF_PX = 9;
export const PINCH_HOLE_PX = 3;
export const STUB_LENGTH_PX = 14;
export const CORNER_RADIUS_PX = 12;
export const TICK_HALF_PX = 15;
export const ATTACH_TICK_HALF_PX = 22;
export const TICK_FADE_START_PX_PER_DAY = 30;
export const TICK_FADE_FULL_PX_PER_DAY = 60;

const f = (n: number): string => String(Math.round(n * 100) / 100);

export interface PinchZone {
  /** Where the strands start to close. */
  start: number;
  /** Where they have opened again. */
  end: number;
  /** The first and last attach point inside the zone; between them the strands are one line. */
  first: number;
  last: number;
  centers: number[];
}

/**
 * Where two strands pinch into one: around each attach point, inside the stretch where both strands
 * exist. Attach points less than twice the pinch width apart share one zone. An attach point within
 * 1px of either end of the stretch is ignored (the connector just lands on the strand's end).
 */
export function pinchZones(attachXs: number[], span: [number, number]): PinchZone[] {
  const [lo, hi] = span;
  if (hi - lo < 2) return [];
  const xs = attachXs.filter((x) => x >= lo + 1 && x <= hi - 1).sort((a, b) => a - b);
  const groups: number[][] = [];
  for (const x of xs) {
    const group = groups[groups.length - 1];
    if (group && x - group[group.length - 1] < PINCH_HALF_PX * 2) group.push(x);
    else groups.push([x]);
  }
  return groups.map((centers) => {
    const first = centers[0];
    const last = centers[centers.length - 1];
    return {
      start: Math.max(first - PINCH_HALF_PX, lo),
      end: Math.min(last + PINCH_HALF_PX, hi),
      first,
      last,
      centers,
    };
  });
}

/** One strand as an SVG path: level at `y`, closing to `rowY` through each pinch zone. */
export function strandPath(x0: number, x1: number, y: number, rowY: number, zones: PinchZone[]): string {
  const parts = [`M ${f(x0)} ${f(y)}`];
  for (const z of zones) {
    const t0 = z.first - z.start;
    const t1 = z.end - z.last;
    parts.push(`L ${f(z.start)} ${f(y)}`);
    parts.push(`C ${f(z.start + t0 / 2)} ${f(y)} ${f(z.start + t0 / 2)} ${f(rowY)} ${f(z.first)} ${f(rowY)}`);
    if (z.last > z.first) parts.push(`L ${f(z.last)} ${f(rowY)}`);
    parts.push(`C ${f(z.last + t1 / 2)} ${f(rowY)} ${f(z.last + t1 / 2)} ${f(y)} ${f(z.end)} ${f(y)}`);
  }
  parts.push(`L ${f(x1)} ${f(y)}`);
  return parts.join(" ");
}

/**
 * The x ranges where the solid GitHub strand is kept: the whole strand minus `hole` px either side
 * of each attach centre, so the dashed machine strand shows through in a pinch.
 */
export function solidClipRanges(x0: number, x1: number, centers: number[], hole = PINCH_HOLE_PX): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let cursor = x0;
  for (const [h0, h1] of [...centers].sort((a, b) => a - b).map((c): [number, number] => [c - hole, c + hole])) {
    if (h1 <= cursor) continue;
    if (h0 > cursor) out.push([cursor, Math.min(h0, x1)]);
    cursor = Math.max(cursor, h1);
    if (cursor >= x1) break;
  }
  if (cursor < x1) out.push([cursor, x1]);
  return out.filter(([a, b]) => b > a);
}

/** Fork: vertical at the parent commit's x, then a rounded corner into the child row. */
export function forkPath(px: number, py: number, cy: number, radius = CORNER_RADIUS_PX): string {
  const dy = Math.abs(cy - py);
  if (dy < 0.5) return `M ${f(px)} ${f(py)}`;
  const dir = cy > py ? 1 : -1;
  const r = Math.min(radius, dy);
  return `M ${f(px)} ${f(py)} V ${f(cy - dir * r)} Q ${f(px)} ${f(cy)} ${f(px + r)} ${f(cy)}`;
}

/** Merge: along the child row, a rounded corner at the target commit's x, then vertical to the target. */
export function mergePath(ex: number, ey: number, tx: number, ty: number, radius = CORNER_RADIUS_PX): string {
  const dirX = tx >= ex ? 1 : -1;
  const dirY = ty >= ey ? 1 : -1;
  const r = Math.min(radius, Math.abs(tx - ex), Math.abs(ty - ey));
  if (r < 0.5) return `M ${f(ex)} ${f(ey)} H ${f(tx)} V ${f(ty)}`;
  return `M ${f(ex)} ${f(ey)} H ${f(tx - dirX * r)} Q ${f(tx)} ${f(ey)} ${f(tx)} ${f(ey + dirY * r)} V ${f(ty)}`;
}

/** 0 below the start threshold, 1 from the full threshold, linear between. Instant when motion is reduced. */
export function tickOpacityFor(pxPerDay: number, reducedMotion: boolean): number {
  if (reducedMotion) return pxPerDay >= TICK_FADE_START_PX_PER_DAY ? 1 : 0;
  const t = (pxPerDay - TICK_FADE_START_PX_PER_DAY) / (TICK_FADE_FULL_PX_PER_DAY - TICK_FADE_START_PX_PER_DAY);
  return Math.min(1, Math.max(0, t));
}
```

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run test/graph/track-geometry.test.ts`
Expected: PASS. Two expectations worth re-deriving if one fails (do not loosen them): the "shrinks the corner when the rows are close together" fork case (`dy = 6`, radius 6, so `V 0` then `Q 10 6 16 6`), and the merge case with `tx - ex = 4` (radius 4, `H 100`).

- [ ] **Step 5: Full suite and types, commit**

Run: `npm test && npx tsc --noEmit` (green), then:

```bash
git add src/graph/track-geometry.ts test/graph/track-geometry.test.ts
git commit -m "$(cat <<'EOF'
feat: pure geometry for pinches, strands, connectors and tick fade

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: Track scene (rows, strands, connectors, ticks, newest line)

**Files:**
- Create: `src/graph/track-scene.ts`
- Test: `test/graph/track-scene.test.ts`

**Interfaces:**
- Consumes: `TrackModel`, `CommitGraph` (`src/types.ts`); `trackNames`, `TrackName` (`build-tracks.ts`); everything from `track-geometry.ts`; `formatCommitDate`, `shortHash` from `src/format.ts`.
- Produces:
  - Constants `ROW_PX = 50`, `ROW_TWO_NAMES_PX = 64`, `MIN_ROW_SCALE = 0.8`.
  - `interface SceneInput { graph: CommitGraph; model: TrackModel; xOfMs: (ms: number) => number; pxPerDay: number; top: number; left: number; right: number; rowScale?: number; reducedMotion?: boolean }`
  - `interface SceneStrand { side: "github" | "machine"; name: string; colorSlot: number; y: number; x0: number; x1: number; d: string; solidRanges: Array<[number, number]> | null }`
  - `interface SceneRow { laneIndex: number; top: number; height: number; y: number; stub: boolean; stubHash?: string; names: TrackName[]; strands: SceneStrand[]; zones: PinchZone[]; staleStub?: { name: string; colorSlot: number; hash: string; x0: number; x1: number; y: number } }`
  - `interface SceneConnector { kind: "fork" | "merge" | "stale"; laneIndex: number; colorSlot: number; d: string }`
  - `interface SceneTick { hash: string; laneIndex: number; colorSlot: number; x: number; y: number; up: boolean; down: boolean; attach: boolean }`
  - `interface SceneNewestLine { x: number; label: string; hover: string }`
  - `interface Scene { rows: SceneRow[]; connectors: SceneConnector[]; ticks: SceneTick[]; tickOpacity: number; newestLine?: SceneNewestLine; left: number; right: number; top: number; bottom: number }`
  - `buildScene(input: SceneInput): Scene`, `naturalRowsHeight(model: TrackModel): number`, `describeTrackAt(row: SceneRow, x: number, hasGithub: boolean): string`.

Known limit (spec: edge cases): a stub that has two strands pointing at different commits draws each stub at its own x; only the first strand's commit gets the fork connector. Do not build more for it.

- [ ] **Step 1: Write the failing tests**

Create `test/graph/track-scene.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { buildScene, naturalRowsHeight, describeTrackAt, ROW_PX, ROW_TWO_NAMES_PX } from "../../src/graph/track-scene";
import { tracksFromGraph } from "../../src/graph/build-tracks";
import { commit, modelFor, talonShaped, trackNamed } from "./track-fixtures";
import type { CommitGraph } from "../../src/types";

const DAY = 86_400_000;

// x = 100 + days since the first commit * pxPerDay, so a commit's x is easy to read in a test.
function sceneFor(
  fixture: ReturnType<typeof modelFor>,
  opts: { pxPerDay?: number; right?: number; rowScale?: number } = {}
) {
  const { graph, model } = fixture;
  const start = Math.min(...graph.commits.map((c) => Date.parse(c.authorDate)));
  const pxPerDay = opts.pxPerDay ?? 10;
  const xOfMs = (ms: number) => 100 + ((ms - start) / DAY) * pxPerDay;
  const scene = buildScene({ graph, model, xOfMs, pxPerDay, top: 40, left: 0, right: opts.right ?? 100000, rowScale: opts.rowScale });
  return { graph, model, scene, xOfMs };
}

// main c1 c2 c3 m4; branch f from c2 merged by m4. Both sides everywhere. Days 0,1,2,3 and f1 at 1.5.
const both = (name: string, tip: string) => [{ name, tipHash: tip }];
const mergedFixture = () => {
  const commits = [
    commit("c1", [], "2026-01-01T00:00:00Z"),
    commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
    commit("f1", ["c2"], "2026-01-02T12:00:00Z"),
    commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
    commit("m4", ["c3", "f1"], "2026-01-04T00:00:00Z"),
  ];
  const tips = [...both("main", "m4"), ...both("f", "f1")];
  return modelFor(commits, tips, tips);
};

describe("buildScene rows", () => {
  it("stacks rows from the top margin in model order: trunk first, 50px each", () => {
    const { scene } = sceneFor(mergedFixture());
    expect(scene.rows).toHaveLength(2);
    expect(scene.rows[0]).toMatchObject({ top: 40, height: ROW_PX, y: 65 });
    expect(scene.rows[1]).toMatchObject({ top: 90, height: ROW_PX, y: 115 });
    expect(scene.bottom).toBe(140);
  });

  it("gives a track that carries two names a taller row", () => {
    const f = talonShaped();
    const { scene } = sceneFor(modelFor(f.commits, f.localTips, f.remoteTips));
    const pair = scene.rows.find((r) => r.names.length === 2)!;
    expect(pair.height).toBe(ROW_TWO_NAMES_PX);
  });

  it("scales row heights when asked to squeeze", () => {
    const { scene } = sceneFor(mergedFixture(), { rowScale: 0.8 });
    expect(scene.rows[0].height).toBeCloseTo(40);
  });

  it("naturalRowsHeight sums the unscaled heights", () => {
    expect(naturalRowsHeight(mergedFixture().model)).toBe(100);
  });
});

describe("buildScene strands", () => {
  it("puts the GitHub strand above the row centre and the machine strand below, and starts a branch at its fork", () => {
    const { scene } = sceneFor(mergedFixture());
    const f = scene.rows[1];
    expect(f.strands.map((s) => [s.side, s.y])).toEqual([
      ["github", 111],
      ["machine", 119],
    ]);
    expect(f.strands[0]).toMatchObject({ x0: 110, x1: 115 }); // c2 is day 1, f1 is day 1.5
  });

  it("starts the trunk at its first commit and ends each side at that side's tip", () => {
    const f = talonShaped();
    const { scene, graph } = sceneFor(modelFor(f.commits, f.localTips, f.remoteTips), { pxPerDay: 1 });
    const trunk = scene.rows[0];
    const start = Date.parse(graph.commits.find((c) => c.hash === "m1")!.authorDate);
    const xOf = (h: string) => 100 + ((Date.parse(graph.commits.find((c) => c.hash === h)!.authorDate) - start) / DAY) * 1;
    expect(trunk.strands.find((s) => s.side === "github")).toMatchObject({ x0: xOf("m1"), x1: xOf("top") });
    expect(trunk.strands.find((s) => s.side === "machine")).toMatchObject({ x0: xOf("m1"), x1: xOf("m2") });
  });

  it("draws a stub 14px long at the commit it points to", () => {
    const f = talonShaped();
    const { scene, graph } = sceneFor(modelFor(f.commits, f.localTips, f.remoteTips));
    const jv = scene.rows.find((r) => r.names[0].name === "feature/jv-roster-promotion")!;
    expect(jv.stub).toBe(true);
    expect(jv.strands).toHaveLength(1);
    expect(jv.strands[0].x1 - jv.strands[0].x0).toBe(14);
    const start = Math.min(...graph.commits.map((c) => Date.parse(c.authorDate)));
    expect(jv.strands[0].x0).toBeCloseTo(100 + ((Date.parse("2026-08-21T12:00:00Z") - start) / DAY) * 10);
  });

  it("pinches where a branch forks off and both strands exist, clipping the solid strand around the centre", () => {
    const { scene } = sceneFor(mergedFixture());
    const trunk = scene.rows[0];
    expect(trunk.zones).toHaveLength(1);
    expect(trunk.zones[0].centers).toEqual([110]);
    const github = trunk.strands[0];
    expect(github.solidRanges).toEqual([
      [100, 107],
      [113, 130],
    ]);
    expect(trunk.strands[1].d).toContain("C"); // the dashed strand tapers through the pinch
    expect(scene.rows[1].zones).toEqual([]);
    expect(scene.rows[1].strands[0].d).not.toContain("C");
  });

  it("does not pinch where only one strand exists at the attach point", () => {
    const f = talonShaped();
    const { scene } = sceneFor(modelFor(f.commits, f.localTips, f.remoteTips));
    // main's machine strand stops at m2; every branch attaches after that
    expect(scene.rows[0].zones).toEqual([]);
  });

  it("drops a strand whose tip is not in the log instead of throwing", () => {
    const fixture = mergedFixture();
    fixture.model.tracks[1].strands[0].tipHash = "not-in-the-log";
    const { scene } = sceneFor(fixture);
    expect(scene.rows[1].strands.map((s) => s.side)).toEqual(["machine"]);
  });

  it("never lets a strand run backwards when its tip is dated before its fork", () => {
    const commits = [
      commit("c1", [], "2026-01-05T00:00:00Z"),
      commit("f1", ["c1"], "2026-01-01T00:00:00Z"), // dated before its parent (clock skew)
    ];
    const tips = [...both("main", "c1"), ...both("f", "f1")];
    const { scene } = sceneFor(modelFor(commits, tips, tips));
    for (const s of scene.rows[1].strands) expect(s.x1).toBeGreaterThanOrEqual(s.x0);
    expect(JSON.stringify(scene)).not.toContain("NaN");
  });

  it("marks your stale copy of a GitHub name with a short dashed stub on the pair's track", () => {
    const f = talonShaped();
    const { scene } = sceneFor(modelFor(f.commits, f.localTips, f.remoteTips));
    const pair = scene.rows.find((r) => r.names.length === 2)!;
    expect(pair.staleStub).toMatchObject({ name: "feature/physical-expiry-tracking", hash: "m3" });
    expect(pair.staleStub!.x1 - pair.staleStub!.x0).toBe(14);
    expect(scene.connectors.some((c) => c.kind === "stale")).toBe(true);
  });
});

describe("buildScene connectors", () => {
  it("drops from the parent at the exact x of the fork commit into the child row", () => {
    const { scene } = sceneFor(mergedFixture());
    const fork = scene.connectors.find((c) => c.kind === "fork")!;
    expect(fork.d).toBe("M 110 65 V 99 Q 110 111 122 111");
  });

  it("runs along the child and rises at the exact x of the merge commit", () => {
    const { scene } = sceneFor(mergedFixture());
    const merge = scene.connectors.find((c) => c.kind === "merge")!;
    expect(merge.d).toBe("M 115 111 H 118 Q 130 111 130 99 V 65");
  });

  it("a stub gets a fork connector and no merge connector", () => {
    const f = talonShaped();
    const { scene } = sceneFor(modelFor(f.commits, f.localTips, f.remoteTips));
    const jvLane = trackNamed(modelFor(f.commits, f.localTips, f.remoteTips).model, "feature/jv-roster-promotion")!.laneIndex;
    expect(scene.connectors.filter((c) => c.laneIndex === jvLane).map((c) => c.kind)).toEqual(["fork"]);
  });
});

describe("buildScene ticks", () => {
  it("draws no ticks below 30 px/day", () => {
    const { scene } = sceneFor(mergedFixture(), { pxPerDay: 10 });
    expect(scene.ticks).toEqual([]);
    expect(scene.tickOpacity).toBe(0);
  });

  it("draws a tick per commit at full strength from 60 px/day, up and down for a commit on both sides", () => {
    const { scene } = sceneFor(mergedFixture(), { pxPerDay: 60 });
    expect(scene.tickOpacity).toBe(1);
    expect(scene.ticks).toHaveLength(5);
    expect(scene.ticks.every((t) => t.up && t.down)).toBe(true);
  });

  it("makes the commits a branch attaches to thicker (attach)", () => {
    const { scene } = sceneFor(mergedFixture(), { pxPerDay: 60 });
    expect(scene.ticks.filter((t) => t.attach).map((t) => t.hash).sort()).toEqual(["c2", "m4"]);
  });

  it("reaches up only for a commit only GitHub has, down only for one only you have", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("l1", ["c1"], "2026-01-02T00:00:00Z"),
      commit("g1", ["c1"], "2026-01-03T00:00:00Z"),
    ];
    const { scene } = sceneFor(
      modelFor(commits, [{ name: "main", tipHash: "c1" }, { name: "wip", tipHash: "l1" }], [{ name: "main", tipHash: "g1" }]),
      { pxPerDay: 60 }
    );
    const tick = (h: string) => scene.ticks.find((t) => t.hash === h)!;
    expect([tick("g1").up, tick("g1").down]).toEqual([true, false]);
    expect([tick("l1").up, tick("l1").down]).toEqual([false, true]);
    expect([tick("c1").up, tick("c1").down]).toEqual([true, true]);
  });

  it("only draws ticks near the visible window", () => {
    const { scene } = sceneFor(mergedFixture(), { pxPerDay: 60, right: 150 });
    // c3 and m4 are at x = 220, 280: beyond right + 30
    expect(scene.ticks.map((t) => t.hash).sort()).toEqual(["c1", "c2", "f1"]);
  });

  it("draws no up ticks at all without a GitHub copy of the trunk", () => {
    const commits = [commit("c1", [], "2026-01-01T00:00:00Z"), commit("c2", ["c1"], "2026-01-02T00:00:00Z")];
    const { scene } = sceneFor(modelFor(commits, [{ name: "main", tipHash: "c2" }], []), { pxPerDay: 60 });
    expect(scene.ticks.every((t) => !t.up && t.down)).toBe(true);
  });
});

describe("buildScene newest line", () => {
  it("sits at your newest commit and says how many commits GitHub has past it", () => {
    const f = talonShaped();
    const { scene } = sceneFor(modelFor(f.commits, f.localTips, f.remoteTips));
    expect(scene.newestLine!.label).toMatch(/^your newest commit · /);
    expect(scene.newestLine!.hover).toContain("2 newer commits"); // j and top
  });

  it("says you are level when GitHub has nothing newer", () => {
    const { scene } = sceneFor(mergedFixture());
    expect(scene.newestLine!.hover).toContain("level with GitHub");
  });

  it("is absent without a GitHub copy of the trunk", () => {
    const commits = [commit("c1", [], "2026-01-01T00:00:00Z")];
    const { scene } = sceneFor(modelFor(commits, [{ name: "main", tipHash: "c1" }], []));
    expect(scene.newestLine).toBeUndefined();
  });
});

describe("review focus", () => {
  it("draws a single commit with no NaN anywhere (zero time span)", () => {
    const commits = [commit("c1", [], "2026-01-01T00:00:00Z")];
    const { scene } = sceneFor(modelFor(commits, [{ name: "main", tipHash: "c1" }], [{ name: "main", tipHash: "c1" }]), {
      pxPerDay: 60,
    });
    expect(scene.rows).toHaveLength(1);
    expect(scene.ticks).toHaveLength(1);
    expect(JSON.stringify(scene)).not.toContain("NaN");
  });

  it("holds no ticks for tens of thousands of commits when zoomed out", () => {
    const n = 20000;
    const graph: CommitGraph = {
      lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
      commits: Array.from({ length: n }, (_, i) => ({
        hash: `h${i}`,
        message: "m",
        authorDate: new Date(Date.UTC(2020, 0, 1) + i * 3_600_000).toISOString(),
        lane: 0,
        x: i,
        isMerge: false,
      })),
    };
    const model = tracksFromGraph(graph);
    const scene = buildScene({ graph, model, xOfMs: (ms) => ms / DAY, pxPerDay: 1, top: 0, left: 0, right: 1000 });
    expect(scene.ticks).toEqual([]);
    expect(scene.rows[0].strands).toHaveLength(1);
  });

  it("draws a merge dated before the branch's last commit without running backwards", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("f1", ["c2"], "2026-01-05T00:00:00Z"),
      commit("m3", ["c2", "f1"], "2026-01-03T00:00:00Z"), // dated before f1
    ];
    const tips = [...both("main", "m3"), ...both("f", "f1")];
    const { scene } = sceneFor(modelFor(commits, tips, tips));
    expect(JSON.stringify(scene.connectors)).not.toContain("NaN");
  });
});

describe("describeTrackAt", () => {
  it("says which sides have the branch at a point", () => {
    const { scene } = sceneFor(mergedFixture());
    const trunk = scene.rows[0];
    expect(describeTrackAt(trunk, 120, true)).toBe("on GitHub and your machine");
    expect(describeTrackAt(trunk, 5000, true)).toBe("this branch has no line here");
    expect(describeTrackAt(trunk, 120, false)).toBe("on your machine");
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run test/graph/track-scene.test.ts`
Expected: FAIL: cannot resolve `../../src/graph/track-scene`.

- [ ] **Step 3: Implement `track-scene.ts`**

Create `src/graph/track-scene.ts`:

```ts
import type { CommitGraph, TrackModel } from "../types";
import { trackNames, type TrackName } from "./build-tracks";
import { formatCommitDate, shortHash } from "../format";
import {
  CORNER_RADIUS_PX,
  STRAND_OFFSET_PX,
  STUB_LENGTH_PX,
  forkPath,
  mergePath,
  pinchZones,
  solidClipRanges,
  strandPath,
  tickOpacityFor,
  type PinchZone,
} from "./track-geometry";

export const ROW_PX = 50;
export const ROW_TWO_NAMES_PX = 64;
export const MIN_ROW_SCALE = 0.8;
const TICK_CULL_MARGIN_PX = 30;

export interface SceneInput {
  graph: CommitGraph;
  model: TrackModel;
  /** Time to screen x. */
  xOfMs: (ms: number) => number;
  pxPerDay: number;
  /** y of the top edge of the first row. */
  top: number;
  /** The visible x window; ticks outside it (plus a margin) are not built. */
  left: number;
  right: number;
  /** 1 = natural row heights; the renderer passes less to squeeze many rows into a short pane. */
  rowScale?: number;
  reducedMotion?: boolean;
}

export interface SceneStrand {
  side: "github" | "machine";
  name: string;
  colorSlot: number;
  y: number;
  x0: number;
  x1: number;
  d: string;
  /** GitHub strand only: the x ranges kept solid (cut around pinch centres); null = the whole strand. */
  solidRanges: Array<[number, number]> | null;
}

export interface SceneRow {
  laneIndex: number;
  top: number;
  height: number;
  y: number;
  stub: boolean;
  names: TrackName[];
  strands: SceneStrand[];
  zones: PinchZone[];
  /** Your copy of the GitHub name, stopped short: a 14px dashed stub at the commit it points to. */
  staleStub?: { name: string; colorSlot: number; hash: string; x0: number; x1: number; y: number };
}

export interface SceneConnector {
  kind: "fork" | "merge" | "stale";
  laneIndex: number;
  colorSlot: number;
  d: string;
}

export interface SceneTick {
  hash: string;
  laneIndex: number;
  colorSlot: number;
  x: number;
  y: number;
  up: boolean;
  down: boolean;
  /** A branch attaches here: drawn thicker and taller. */
  attach: boolean;
}

export interface SceneNewestLine {
  x: number;
  label: string;
  hover: string;
}

export interface Scene {
  rows: SceneRow[];
  connectors: SceneConnector[];
  ticks: SceneTick[];
  tickOpacity: number;
  newestLine?: SceneNewestLine;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function rowHeightFor(nameCount: number): number {
  return nameCount >= 2 ? ROW_TWO_NAMES_PX : ROW_PX;
}

/** Height of every row at natural size, so the renderer can work out how much to squeeze. */
export function naturalRowsHeight(model: TrackModel): number {
  const trackByLane = new Map(model.tracks.map((t) => [t.laneIndex, t]));
  return model.rowOrder.reduce((sum, laneIndex) => {
    const track = trackByLane.get(laneIndex);
    return sum + (track ? rowHeightFor(trackNames(track, model.hasGithub).length) : 0);
  }, 0);
}

export function buildScene(input: SceneInput): Scene {
  const { graph, model, xOfMs, pxPerDay, top, left, right, rowScale = 1 } = input;
  const commitByHash = new Map(graph.commits.map((c) => [c.hash, c]));
  const trackByLane = new Map(model.tracks.map((t) => [t.laneIndex, t]));
  const xOfHash = (hash: string | null | undefined): number | undefined => {
    const commit = hash ? commitByHash.get(hash) : undefined;
    return commit ? xOfMs(Date.parse(commit.authorDate)) : undefined;
  };
  const laneOfHash = (hash: string | null | undefined): number | undefined => (hash ? commitByHash.get(hash)?.lane : undefined);

  // Every x where something attaches to a track (a fork leaves it, a merge lands on it, a stub or a
  // stale name hangs from it), so the track's two strands can pinch there.
  const attachXs = new Map<number, number[]>();
  const attachHashes = new Set<string>();
  for (const track of model.tracks) {
    for (const hash of [track.forkHash, track.mergeHash, track.staleLocal?.tipHash]) {
      if (!hash) continue;
      attachHashes.add(hash);
      const lane = laneOfHash(hash);
      const x = xOfHash(hash);
      if (lane !== undefined && x !== undefined) attachXs.set(lane, [...(attachXs.get(lane) ?? []), x]);
    }
  }

  const rows: SceneRow[] = [];
  let cursor = top;
  for (const laneIndex of model.rowOrder) {
    const track = trackByLane.get(laneIndex);
    if (!track) continue;
    const names = trackNames(track, model.hasGithub);
    const height = rowHeightFor(names.length) * rowScale;
    const y = cursor + height / 2;
    cursor += height;

    const strands: SceneStrand[] = [];
    for (const s of track.strands) {
      const tipX = xOfHash(s.tipHash);
      if (!track.stub && tipX === undefined) continue; // a tip that is not in the log: draw nothing for it
      const x0 = track.stub ? tipX : s.fromHash ? xOfHash(s.fromHash) : xOfHash(track.ticks[0]);
      if (x0 === undefined) continue;
      const runX = s.runsOnTo ? xOfHash(s.runsOnTo) : undefined;
      const rawEnd = track.stub ? x0 + STUB_LENGTH_PX : Math.max(tipX ?? x0, runX ?? x0);
      strands.push({
        side: s.side,
        name: s.name,
        colorSlot: s.colorSlot,
        y: y + (s.side === "github" ? -STRAND_OFFSET_PX : STRAND_OFFSET_PX),
        x0,
        x1: Math.max(x0, rawEnd), // a tip dated before its fork must not run backwards
        d: "",
        solidRanges: null,
      });
    }

    const github = strands.find((s) => s.side === "github");
    const machine = strands.find((s) => s.side === "machine");
    const zones =
      github && machine
        ? pinchZones(attachXs.get(laneIndex) ?? [], [Math.max(github.x0, machine.x0), Math.min(github.x1, machine.x1)])
        : [];
    for (const s of strands) s.d = strandPath(s.x0, s.x1, s.y, y, zones);
    if (github && zones.length > 0) github.solidRanges = solidClipRanges(github.x0, github.x1, zones.flatMap((z) => z.centers));

    let staleStub: SceneRow["staleStub"];
    if (track.staleLocal) {
      const x0 = xOfHash(track.staleLocal.tipHash);
      if (x0 !== undefined) {
        staleStub = {
          name: track.staleLocal.name,
          colorSlot: track.strands.find((s) => s.name === track.staleLocal!.name)?.colorSlot ?? 0,
          hash: track.staleLocal.tipHash,
          x0,
          x1: x0 + STUB_LENGTH_PX,
          y: y + STRAND_OFFSET_PX,
        };
      }
    }
    rows.push({ laneIndex, top: cursor - height, height, y, stub: track.stub, names, strands, zones, ...(staleStub ? { staleStub } : {}) });
  }

  // Where on a row a connector meets it: the pinched centre inside a pinch, otherwise the one strand that is there.
  const rowByLane = new Map(rows.map((r) => [r.laneIndex, r]));
  const yAt = (row: SceneRow, x: number): number => {
    if (row.zones.some((z) => x >= z.start && x <= z.end)) return row.y;
    const covering = row.strands.filter((s) => x >= s.x0 - 0.5 && x <= s.x1 + 0.5);
    return covering.length === 1 ? covering[0].y : row.y;
  };

  const connectors: SceneConnector[] = [];
  for (const row of rows) {
    const track = trackByLane.get(row.laneIndex)!;
    const slot = row.strands[0]?.colorSlot ?? 0;
    const landingY = row.strands[0]?.y ?? row.y;

    const forkRow = rowByLane.get(laneOfHash(track.forkHash) ?? -1);
    const forkX = xOfHash(track.forkHash);
    if (forkRow && forkX !== undefined && forkRow.laneIndex !== row.laneIndex && row.strands.length > 0) {
      connectors.push({ kind: "fork", laneIndex: row.laneIndex, colorSlot: slot, d: forkPath(forkX, yAt(forkRow, forkX), landingY, CORNER_RADIUS_PX) });
    }

    const mergeRow = rowByLane.get(laneOfHash(track.mergeHash) ?? -1);
    const mergeX = xOfHash(track.mergeHash);
    if (mergeRow && mergeX !== undefined && mergeRow.laneIndex !== row.laneIndex && row.strands.length > 0) {
      const longest = row.strands.reduce((a, b) => (b.x1 > a.x1 ? b : a));
      connectors.push({ kind: "merge", laneIndex: row.laneIndex, colorSlot: slot, d: mergePath(longest.x1, longest.y, mergeX, yAt(mergeRow, mergeX), CORNER_RADIUS_PX) });
    }

    if (row.staleStub) {
      const parentRow = rowByLane.get(laneOfHash(row.staleStub.hash) ?? -1);
      if (parentRow && parentRow.laneIndex !== row.laneIndex) {
        connectors.push({
          kind: "stale",
          laneIndex: row.laneIndex,
          colorSlot: row.staleStub.colorSlot,
          d: forkPath(row.staleStub.x0, yAt(parentRow, row.staleStub.x0), row.staleStub.y, CORNER_RADIUS_PX),
        });
      }
    }
  }

  // Ticks: none at all below the fade threshold, so a repo with tens of thousands of commits does no per-commit work.
  const tickOpacity = tickOpacityFor(pxPerDay, input.reducedMotion ?? false);
  const ticks: SceneTick[] = [];
  if (tickOpacity > 0) {
    for (const row of rows) {
      const track = trackByLane.get(row.laneIndex)!;
      const slot = row.strands[0]?.colorSlot ?? 0;
      for (const hash of track.ticks) {
        const x = xOfHash(hash);
        if (x === undefined || x < left - TICK_CULL_MARGIN_PX || x > right + TICK_CULL_MARGIN_PX) continue;
        const side = commitByHash.get(hash)?.side;
        ticks.push({
          hash,
          laneIndex: row.laneIndex,
          colorSlot: slot,
          x,
          y: row.y,
          up: model.hasGithub ? side !== "local" : false,
          down: model.hasGithub ? side !== "github" : true,
          attach: attachHashes.has(hash),
        });
      }
    }
  }

  let newestLine: SceneNewestLine | undefined;
  if (model.hasGithub && model.newestLocalHash) {
    const newest = commitByHash.get(model.newestLocalHash);
    const x = xOfHash(model.newestLocalHash);
    if (newest && x !== undefined) {
      const past = graph.commits.filter((c) => c.side === "github" && c.authorDate > newest.authorDate).length;
      const when = formatCommitDate(newest.authorDate);
      newestLine = {
        x,
        label: `your newest commit · ${when}`,
        hover:
          `The newest commit on your machine: ${shortHash(newest.hash)} "${newest.message}" (${when}). ` +
          (past > 0 ? `GitHub has ${past} newer commit${past === 1 ? "" : "s"}.` : "Your machine is level with GitHub."),
      };
    }
  }

  return { rows, connectors, ticks, tickOpacity, ...(newestLine ? { newestLine } : {}), left, right, top, bottom: cursor };
}

/** What a pointer at screen x on a row is over, in plain words (used by the zoomed-out hover). */
export function describeTrackAt(row: SceneRow, x: number, hasGithub: boolean): string {
  const here = row.strands.filter((s) => x >= s.x0 && x <= s.x1);
  const github = here.some((s) => s.side === "github");
  const machine = here.some((s) => s.side === "machine");
  if (!hasGithub) return machine ? "on your machine" : "";
  if (github && machine) return "on GitHub and your machine";
  if (github) return "only on GitHub here";
  if (machine) return "only on your machine here";
  return "this branch has no line here";
}
```

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run test/graph/track-scene.test.ts`
Expected: PASS. If the "starts the trunk at its first commit" test is off by a rounding amount, compare with `toBeCloseTo` rather than loosening the assertion's meaning; the x values are exact floating-point products of the same formula.

- [ ] **Step 5: Full suite, types, commit**

Run: `npm test && npx tsc --noEmit` (green), then:

```bash
git add src/graph/track-scene.ts test/graph/track-scene.test.ts
git commit -m "$(cat <<'EOF'
feat: pure scene builder for tracks (rows, strands, pinches, connectors, ticks)

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
EOF
)"
```

**Merge group A done here.** `ExitWorktree keep`, merge `--no-ff`, remove the worktree and branch, `npm test`, `npm run build`. No pixel changed.

---

### Task 5: Draw connectors, strands, ticks, newest line, hairline

**Files:**
- Create: `src/views/track-graph-draw.ts`
- Modify: `styles.css` (append the track rules block at the end of the file)
- Test: `test/views/track-graph-draw.test.ts`

**Interfaces:**
- Consumes: `Scene`, `SceneRow`, `SceneTick` from `track-scene.ts`; `TICK_HALF_PX`, `ATTACH_TICK_HALF_PX` from `track-geometry.ts`.
- Produces:
  - `interface TrackDrawEnv { showTooltip(event: MouseEvent, text: string): void; hideTooltip(): void; tickText(hash: string): string; rowText(laneIndex: number, event: MouseEvent): string; connectorText(laneIndex: number, kind: "fork" | "merge" | "stale"): string | undefined; isDimmed(hash: string): boolean; isWorktreeTip(hash: string): boolean; status(hash: string): { ci?: string; pr?: number } | undefined }`
  - `drawTrackScene(svg: SVGSVGElement, scene: Scene, env: TrackDrawEnv): void` (appends, never clears)
  - `wireHairline(svg: SVGSVGElement): void` (once per svg; follows the pointer, hides on leave)

DOM contract (tests and later tasks rely on these class names): row hit `rect.cd-track-hit[data-lane]`; connectors `path.cd-connector.cd-connector-{fork|merge|stale}.cd-lane-{slot}[data-lane]`; strands `path.cd-strand.cd-strand-{github|machine}.cd-lane-{slot}[data-lane][data-name]` (+ `cd-strand-stub` when the row is a stub, `cd-strand-stale` for a stale stub); a GitHub strand with `solidRanges` gets `clip-path="url(#cd-solid-<lane>)"`; ticks `g.cd-tick.cd-lane-{slot}[data-hash][data-lane]` with `line.cd-tick-up`, `line.cd-tick-down`, `rect.cd-tick-hit`, `cd-tick-attach`, `cd-dimmed`; worktree tip `rect.cd-tick-worktree`; CI `text.cd-node-ci`, PR `text.cd-node-pr`; newest line `g.cd-newest-line` with `line`, `text.cd-newest-label`, `rect.cd-newest-hit`; hairline `line.cd-hairline`.

- [ ] **Step 1: Write the failing tests**

Create `test/views/track-graph-draw.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import { buildScene } from "../../src/graph/track-scene";
import { drawTrackScene, wireHairline, type TrackDrawEnv } from "../../src/views/track-graph-draw";
import { commit, modelFor } from "../graph/track-fixtures";

const DAY = 86_400_000;
const SVG_NS = "http://www.w3.org/2000/svg";

function fixture(opts: { pxPerDay?: number; remote?: boolean } = {}) {
  const commits = [
    commit("c1", [], "2026-01-01T00:00:00Z"),
    commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
    commit("f1", ["c2"], "2026-01-02T12:00:00Z"),
    commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
    commit("m4", ["c3", "f1"], "2026-01-04T00:00:00Z"),
  ];
  const tips = [{ name: "main", tipHash: "m4" }, { name: "f", tipHash: "f1" }];
  const { graph, model } = modelFor(commits, tips, opts.remote === false ? [] : tips);
  const start = Date.parse("2026-01-01T00:00:00Z");
  const pxPerDay = opts.pxPerDay ?? 60;
  const scene = buildScene({ graph, model, xOfMs: (ms) => 100 + ((ms - start) / DAY) * pxPerDay, pxPerDay, top: 40, left: 0, right: 2000 });
  return { scene };
}

const env = (over: Partial<TrackDrawEnv> = {}): TrackDrawEnv => ({
  showTooltip: () => {},
  hideTooltip: () => {},
  tickText: (h) => `tick ${h}`,
  rowText: () => "row",
  connectorText: () => undefined,
  isDimmed: () => false,
  isWorktreeTip: () => false,
  status: () => undefined,
  ...over,
});

function draw(scene: ReturnType<typeof fixture>["scene"], e: TrackDrawEnv = env()) {
  const svg = document.createElementNS(SVG_NS, "svg") as SVGSVGElement;
  drawTrackScene(svg, scene, e);
  return svg;
}

describe("drawTrackScene strands", () => {
  it("draws one path per strand with its side and colour class", () => {
    const svg = draw(fixture().scene);
    const strands = svg.querySelectorAll("path.cd-strand");
    expect(strands).toHaveLength(4);
    expect(svg.querySelectorAll("path.cd-strand-github")).toHaveLength(2);
    expect(svg.querySelectorAll("path.cd-strand-machine")).toHaveLength(2);
    expect(svg.querySelector("path.cd-strand-github")!.classList.contains("cd-lane-0")).toBe(true);
  });

  it("clips the solid GitHub strand only where a pinch exists", () => {
    const svg = draw(fixture().scene);
    const clipped = [...svg.querySelectorAll("path.cd-strand-github")].filter((p) => p.hasAttribute("clip-path"));
    expect(clipped).toHaveLength(1); // the trunk, which has the fork attach
    const id = clipped[0].getAttribute("clip-path")!.match(/url\(#(.+)\)/)![1];
    expect(svg.querySelector(`clipPath[id="${id}"]`)!.querySelectorAll("rect")).toHaveLength(2);
  });

  it("draws no GitHub strand and no up tick when GitHub has no copy of the trunk", () => {
    const svg = draw(fixture({ remote: false }).scene);
    expect(svg.querySelectorAll("path.cd-strand-github")).toHaveLength(0);
    expect(svg.querySelectorAll(".cd-tick-up")).toHaveLength(0);
    expect(svg.querySelector(".cd-newest-line")).toBeNull();
  });
});

describe("drawTrackScene connectors", () => {
  it("draws the fork and merge connectors tagged with their lane, solid (no dash attribute)", () => {
    const svg = draw(fixture().scene);
    const fork = svg.querySelector("path.cd-connector-fork")!;
    // c2 is day 1 at 60 px/day: x = 100 + 60 = 160; the trunk row's centre is y 65; the branch's top strand is y 111.
    expect(fork.getAttribute("d")).toBe("M 160 65 V 99 Q 160 111 172 111");
    expect(fork.hasAttribute("data-lane")).toBe(true);
    expect(svg.querySelector("path.cd-connector-merge")).not.toBeNull();
    expect(fork.hasAttribute("stroke-dasharray")).toBe(false);
  });

  it("shows the merge route sentence when hovering a merge connector", () => {
    const show = vi.fn();
    const svg = draw(fixture().scene, env({ showTooltip: show, connectorText: (_l, kind) => (kind === "merge" ? "f is in main" : undefined) }));
    const hit = svg.querySelector("path.cd-connector-hit")!;
    hit.dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
    expect(show).toHaveBeenCalledWith(expect.anything(), "f is in main");
  });
});

describe("drawTrackScene ticks", () => {
  it("draws nothing per commit when zoomed out", () => {
    expect(draw(fixture({ pxPerDay: 10 }).scene).querySelectorAll(".cd-tick")).toHaveLength(0);
  });

  it("draws a tick per commit when zoomed in, up and down halves, attach ticks marked", () => {
    const svg = draw(fixture().scene);
    expect(svg.querySelectorAll("g.cd-tick")).toHaveLength(5);
    expect(svg.querySelectorAll(".cd-tick-up")).toHaveLength(5);
    expect(svg.querySelectorAll(".cd-tick-down")).toHaveLength(5);
    expect(svg.querySelectorAll("g.cd-tick-attach")).toHaveLength(2);
  });

  it("makes the tick reach 15px each way, and an attach tick 22px", () => {
    const svg = draw(fixture().scene);
    const plain = svg.querySelector('g.cd-tick[data-hash="c1"] .cd-tick-up')!;
    expect(Number(plain.getAttribute("y2"))).toBe(Number(plain.getAttribute("y1")) - 15);
    const attach = svg.querySelector('g.cd-tick[data-hash="c2"] .cd-tick-up')!;
    expect(Number(attach.getAttribute("y2"))).toBe(Number(attach.getAttribute("y1")) - 22);
  });

  it("shows the commit text on hover and fades commits by someone else", () => {
    const show = vi.fn();
    const svg = draw(fixture().scene, env({ showTooltip: show, isDimmed: (h) => h === "c1" }));
    svg.querySelector('g.cd-tick[data-hash="c2"] .cd-tick-hit')!.dispatchEvent(new MouseEvent("mouseenter"));
    expect(show).toHaveBeenCalledWith(expect.anything(), "tick c2");
    expect(svg.querySelector('g.cd-tick[data-hash="c1"]')!.classList.contains("cd-dimmed")).toBe(true);
  });

  it("marks a worktree's tip commit and shows CI and PR status", () => {
    const svg = draw(
      fixture().scene,
      env({ isWorktreeTip: (h) => h === "c3", status: (h) => (h === "c2" ? { ci: "✓", pr: 7 } : undefined) })
    );
    expect(svg.querySelectorAll(".cd-tick-worktree")).toHaveLength(1);
    expect(svg.querySelector(".cd-node-ci")!.textContent).toBe("✓");
    expect(svg.querySelector(".cd-node-pr")!.textContent).toBe("#7");
  });
});

describe("drawTrackScene newest line and hover", () => {
  it("draws one dashed vertical line with its label at the newest commit", () => {
    const svg = draw(fixture().scene);
    const line = svg.querySelector("g.cd-newest-line")!;
    expect(line.querySelector("text")!.textContent).toMatch(/^your newest commit · /);
    expect(Number(line.querySelector("line")!.getAttribute("x1"))).toBe(Number(line.querySelector("line")!.getAttribute("x2")));
  });

  it("gives each row a hover area that reports through the env", () => {
    const show = vi.fn();
    const svg = draw(fixture().scene, env({ showTooltip: show, rowText: (l) => `row ${l}` }));
    expect(svg.querySelectorAll("rect.cd-track-hit")).toHaveLength(2);
    svg.querySelector("rect.cd-track-hit")!.dispatchEvent(new MouseEvent("mousemove"));
    expect(show).toHaveBeenCalledWith(expect.anything(), expect.stringMatching(/^row /));
  });
});

describe("wireHairline", () => {
  it("moves the hairline to the pointer and hides it when the pointer leaves", () => {
    const svg = draw(fixture().scene);
    wireHairline(svg);
    const line = svg.querySelector("line.cd-hairline") as SVGLineElement;
    svg.getBoundingClientRect = () => ({ left: 10, top: 0, width: 1000, height: 300, right: 1010, bottom: 300, x: 10, y: 0, toJSON() {} }) as DOMRect;
    svg.dispatchEvent(new MouseEvent("mousemove", { clientX: 110 }));
    expect(line.getAttribute("x1")).toBe("100");
    expect(line.style.display).not.toBe("none");
    svg.dispatchEvent(new MouseEvent("mouseleave"));
    expect(line.style.display).toBe("none");
  });

  it("is wired only once per svg", () => {
    const svg = draw(fixture().scene);
    const add = vi.spyOn(svg, "addEventListener");
    wireHairline(svg);
    wireHairline(svg);
    expect(add.mock.calls.filter(([type]) => type === "mousemove")).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run test/views/track-graph-draw.test.ts`
Expected: FAIL: cannot resolve `../../src/views/track-graph-draw`.

- [ ] **Step 3: Implement `track-graph-draw.ts`**

Create `src/views/track-graph-draw.ts`:

```ts
import type { Scene, SceneRow } from "../graph/track-scene";
import { ATTACH_TICK_HALF_PX, TICK_HALF_PX } from "../graph/track-geometry";

const SVG_NS = "http://www.w3.org/2000/svg";

export interface TrackDrawEnv {
  showTooltip(event: MouseEvent, text: string): void;
  hideTooltip(): void;
  /** Hover text for a commit tick. */
  tickText(hash: string): string;
  /** Hover text for a track at the pointer (zoomed out). */
  rowText(laneIndex: number, event: MouseEvent): string;
  /** Hover text for a connector; only merge connectors carry words today. */
  connectorText(laneIndex: number, kind: "fork" | "merge" | "stale"): string | undefined;
  isDimmed(hash: string): boolean;
  isWorktreeTip(hash: string): boolean;
  status(hash: string): { ci?: string; pr?: number } | undefined;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  className?: string
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
  if (className) el.setAttribute("class", className);
  return el;
}

function hover(el: Element, env: TrackDrawEnv, text: (event: MouseEvent) => string): void {
  const show = (event: Event): void => {
    const words = text(event as MouseEvent);
    if (words) env.showTooltip(event as MouseEvent, words);
  };
  el.addEventListener("mouseenter", show);
  el.addEventListener("mousemove", show);
  el.addEventListener("mouseleave", () => env.hideTooltip());
}

/** Appends the track drawing for one scene to `svg`: row hover areas, connectors, strands, ticks, the newest-commit line, the hairline. */
export function drawTrackScene(svg: SVGSVGElement, scene: Scene, env: TrackDrawEnv): void {
  const defs = svgEl("defs");
  svg.appendChild(defs);

  // Whole-row hover areas sit underneath everything so a strand or tick still gets its own hover.
  for (const row of scene.rows) {
    const hit = svgEl(
      "rect",
      { x: scene.left, y: row.top, width: Math.max(scene.right - scene.left, 0), height: row.height, "data-lane": row.laneIndex },
      "cd-track-hit"
    );
    hover(hit, env, (event) => env.rowText(row.laneIndex, event));
    svg.appendChild(hit);
  }

  for (const connector of scene.connectors) {
    const path = svgEl(
      "path",
      { d: connector.d, "data-lane": connector.laneIndex, fill: "none" },
      `cd-connector cd-connector-${connector.kind} cd-lane-${connector.colorSlot}`
    );
    svg.appendChild(path);
    const words = env.connectorText(connector.laneIndex, connector.kind);
    if (words) {
      const wide = svgEl("path", { d: connector.d, "data-lane": connector.laneIndex, fill: "none" }, "cd-connector-hit");
      hover(wide, env, () => words);
      svg.appendChild(wide);
    }
  }

  for (const row of scene.rows) drawStrands(svg, defs, row);

  const half = (attach: boolean): number => (attach ? ATTACH_TICK_HALF_PX : TICK_HALF_PX);
  for (const tick of scene.ticks) {
    const h = half(tick.attach);
    const g = svgEl(
      "g",
      { "data-hash": tick.hash, "data-lane": tick.laneIndex, opacity: scene.tickOpacity },
      `cd-tick cd-lane-${tick.colorSlot}${tick.attach ? " cd-tick-attach" : ""}${env.isDimmed(tick.hash) ? " cd-dimmed" : ""}`
    );
    if (tick.up) g.appendChild(svgEl("line", { x1: tick.x, x2: tick.x, y1: tick.y, y2: tick.y - h }, "cd-tick-up"));
    if (tick.down) g.appendChild(svgEl("line", { x1: tick.x, x2: tick.x, y1: tick.y, y2: tick.y + h }, "cd-tick-down"));
    const hit = svgEl("rect", { x: tick.x - 6, y: tick.y - h, width: 12, height: h * 2 }, "cd-tick-hit");
    hover(hit, env, () => env.tickText(tick.hash));
    g.appendChild(hit);
    if (env.isWorktreeTip(tick.hash)) {
      const side = 8;
      const cx = tick.x + 9;
      const cy = tick.y - h + 3;
      g.appendChild(
        svgEl("rect", { x: cx - side / 2, y: cy - side / 2, width: side, height: side, transform: `rotate(45 ${cx} ${cy})` }, "cd-tick-worktree")
      );
    }
    const status = env.status(tick.hash);
    if (status?.ci) g.appendChild(textAt("cd-node-ci", tick.x, tick.y + h + 12, status.ci));
    if (status?.pr !== undefined) g.appendChild(textAt("cd-node-pr", tick.x, tick.y - h - 4, `#${status.pr}`));
    svg.appendChild(g);
  }

  if (scene.newestLine) {
    const { x, label, hover: words } = scene.newestLine;
    const g = svgEl("g", {}, "cd-newest-line");
    g.appendChild(svgEl("line", { x1: x, x2: x, y1: scene.top - 4, y2: scene.bottom }));
    const nearRightEdge = x > scene.right - 180;
    const text = textAt("cd-newest-label", x + (nearRightEdge ? -6 : 6), scene.top - 8, label);
    text.setAttribute("text-anchor", nearRightEdge ? "end" : "start");
    g.appendChild(text);
    const hit = svgEl("rect", { x: x - 6, y: scene.top - 20, width: 12, height: scene.bottom - scene.top + 20 }, "cd-newest-hit");
    hover(hit, env, () => words);
    g.appendChild(hit);
    svg.appendChild(g);
  }

  const hairline = svgEl("line", { x1: 0, x2: 0, y1: scene.top, y2: scene.bottom }, "cd-hairline");
  hairline.style.display = "none";
  svg.appendChild(hairline);
}

function textAt(className: string, x: number, y: number, content: string): SVGTextElement {
  const el = svgEl("text", { x, y, "text-anchor": "middle" }, className);
  el.textContent = content;
  return el;
}

function drawStrands(svg: SVGSVGElement, defs: SVGDefsElement, row: SceneRow): void {
  for (const strand of row.strands) {
    const path = svgEl(
      "path",
      { d: strand.d, fill: "none", "data-lane": row.laneIndex, "data-name": strand.name },
      `cd-strand cd-strand-${strand.side} cd-lane-${strand.colorSlot}${row.stub ? " cd-strand-stub" : ""}`
    );
    if (strand.solidRanges) {
      const id = `cd-solid-${row.laneIndex}`;
      const clip = svgEl("clipPath", { id });
      for (const [a, b] of strand.solidRanges) {
        clip.appendChild(svgEl("rect", { x: a, y: row.top, width: b - a, height: row.height }));
      }
      defs.appendChild(clip);
      path.setAttribute("clip-path", `url(#${id})`);
    }
    svg.appendChild(path);
  }
  if (row.staleStub) {
    const s = row.staleStub;
    svg.appendChild(
      svgEl(
        "path",
        { d: `M ${s.x0} ${s.y} L ${s.x1} ${s.y}`, fill: "none", "data-lane": row.laneIndex, "data-name": s.name },
        `cd-strand cd-strand-machine cd-strand-stale cd-lane-${s.colorSlot}`
      )
    );
  }
}

/** Makes a thin vertical line follow the pointer across every track, so what else happened then can be read. Once per svg. */
export function wireHairline(svg: SVGSVGElement): void {
  const wired = svg as SVGSVGElement & { _cdHairlineWired?: boolean };
  if (wired._cdHairlineWired) return;
  wired._cdHairlineWired = true;
  svg.addEventListener("mousemove", (event) => {
    const line = svg.querySelector<SVGLineElement>("line.cd-hairline");
    if (!line) return;
    const x = (event as MouseEvent).clientX - svg.getBoundingClientRect().left;
    line.setAttribute("x1", String(x));
    line.setAttribute("x2", String(x));
    line.style.display = "";
  });
  svg.addEventListener("mouseleave", () => {
    const line = svg.querySelector<SVGLineElement>("line.cd-hairline");
    if (line) line.style.display = "none";
  });
}
```

- [ ] **Step 4: Add the track rules to `styles.css`**

Append to the end of `styles.css`. These are additive: the old rules stay until Task 9.

```css
/* ── Sync tracks ───────────────────────────────────────────────────────────
   One custom property per branch colour slot; strands, connectors, ticks and rail names read it. */
.cd-lane-0 { --cd-lane-color: var(--text-normal); }
.cd-lane-1 { --cd-lane-color: var(--color-cyan); }
.cd-lane-2 { --cd-lane-color: var(--color-orange); }
.cd-lane-3 { --cd-lane-color: var(--color-pink); }
.cd-lane-4 { --cd-lane-color: var(--color-green); }
.cd-lane-5 { --cd-lane-color: var(--color-red); }
.cd-lane-6 { --cd-lane-color: var(--color-yellow); }
.cd-lane-7 { --cd-lane-color: var(--color-blue); }

.cd-graph-svg path.cd-strand {
  stroke: var(--cd-lane-color, var(--text-normal));
  stroke-width: 1.7;
  stroke-linecap: butt;
  fill: none;
}
/* Dashes mean one thing: the branch name is on your machine. */
.cd-graph-svg path.cd-strand-machine { stroke-dasharray: 5 4; }
.cd-graph-svg path.cd-connector {
  stroke: var(--cd-lane-color, var(--text-normal));
  stroke-width: 1.7;
  fill: none;
  opacity: 0.55;
}
.cd-graph-svg path.cd-connector.cd-connector-focus { opacity: 1; stroke-width: 2.4; }
.cd-graph-svg path.cd-connector-hit { stroke: transparent; stroke-width: 12; fill: none; pointer-events: stroke; }
.cd-graph-svg rect.cd-track-hit { fill: transparent; pointer-events: all; }

.cd-graph-svg g.cd-tick line { stroke: var(--cd-lane-color, var(--text-normal)); stroke-width: 1.5; }
.cd-graph-svg g.cd-tick.cd-tick-attach line { stroke-width: 3; }
.cd-graph-svg g.cd-tick line.cd-tick-down { stroke-dasharray: 3 2; }
.cd-graph-svg g.cd-tick rect.cd-tick-hit { fill: transparent; pointer-events: all; }
.cd-graph-svg g.cd-tick:hover rect.cd-tick-hit { stroke: var(--text-muted); stroke-width: 1; }
.cd-graph-svg g.cd-tick.cd-dimmed { opacity: 0.2 !important; }
.cd-graph-svg rect.cd-tick-worktree { fill: var(--cd-lane-color, var(--text-normal)); stroke: var(--background-primary); stroke-width: 1; }

.cd-graph-svg g.cd-newest-line line { stroke: var(--text-normal); stroke-width: 1.5; stroke-dasharray: 6 4; }
.cd-graph-svg text.cd-newest-label { fill: var(--text-normal); font-size: 11px; font-family: var(--font-monospace); }
.cd-graph-svg rect.cd-newest-hit { fill: transparent; pointer-events: all; }

.cd-graph-svg line.cd-hairline { stroke: var(--text-muted); stroke-width: 1; opacity: 0.5; pointer-events: none; }
```

- [ ] **Step 5: Run to verify pass, then suite and types**

Run: `npx vitest run test/views/track-graph-draw.test.ts` then `npm test && npx tsc --noEmit`
Expected: PASS and green (nothing mounts this module yet).

- [ ] **Step 6: Commit**

```bash
git add src/views/track-graph-draw.ts test/views/track-graph-draw.test.ts styles.css
git commit -m "$(cat <<'EOF'
feat: SVG drawer for tracks: strands, connectors, ticks, newest-commit line

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 6: Rail, legend and merge-route text

**Files:**
- Create: `src/views/merge-route-text.ts`, `src/views/track-rail.ts`, `src/views/track-legend.ts`
- Modify: `src/views/repo-detail-render.ts` (import the moved functions; delete the originals)
- Modify: `styles.css` (append rail and legend rules)
- Test: `test/views/merge-route-text.test.ts`, `test/views/track-rail.test.ts`, `test/views/track-legend.test.ts`

**Interfaces:**
- Consumes: `Scene`, `SceneRow` (Task 4); `TrackName` (Task 2); `GraphLane`, `MergeRoute`, `RouteCommit` from `src/types.ts`; `formatCommitDate`, `truncate` from `src/format.ts`.
- Produces:
  - `merge-route-text.ts`: `routeCommitText(commit: RouteCommit): string`, `describeMergeRoute(branchName: string, mainLabel: string, route: MergeRoute, mergedInto?: GraphLane["mergedInto"]): string`, `laneMergeSentence(input: { lane: GraphLane; mainLabel: string; mergeDate?: string; mergedHereInto?: string; unmerged: boolean }): string`
  - `track-rail.ts`: `railWidthFor(model: TrackModel): number`, `interface RailEnv { width: number; top: number; bottom: number; worktreeBranches: Set<string>; showTooltip(event: MouseEvent, text: string): void; hideTooltip(): void; rowText(laneIndex: number): string; focusLane(laneIndex: number, on: boolean): void; canGoTo(laneIndex: number): boolean; goTo(laneIndex: number): void }`, `drawTrackRail(svg: SVGSVGElement, scene: Scene, env: RailEnv): void`
  - `track-legend.ts`: `renderTrackLegend(parent: HTMLElement, opts: { hasGithub: boolean }): { setZoomedIn(zoomedIn: boolean): void }`

- [ ] **Step 1: Move the merge-route text out of the renderer (behaviour unchanged)**

Create `src/views/merge-route-text.ts` by moving `routeCommitText`, `whereCommitLives` and `describeMergeRoute` verbatim from `repo-detail-render.ts` (lines ~144-184 at `963accb`), exporting `routeCommitText` and `describeMergeRoute`, and adding `laneMergeSentence`:

```ts
import { formatCommitDate } from "../format";
import type { GraphLane, MergeRoute, RouteCommit } from "../types";

// A commit on the way into main, exactly as git records it: its message, who made it and when.
export function routeCommitText(commit: RouteCommit): string {
  const when = formatCommitDate(commit.authorDate);
  return `"${commit.message}" (${commit.authorName ? `${commit.authorName}, ${when}` : when})`;
}

function whereCommitLives(onMachine: boolean | undefined, onGithub: boolean | undefined): string {
  return onMachine && onGithub
    ? ", which is on your machine and on GitHub"
    : onGithub
      ? ", which is only on GitHub (you haven't pulled it)"
      : onMachine
        ? ", which is only on your machine (not pushed)"
        : "";
}

/**
 * How a branch got into main, in plain words: the commit on main's own line it first entered at
 * (with its author and date and which main has it), and every merge it passed through to get there.
 * All of it comes straight from the commit history.
 */
export function describeMergeRoute(
  branchName: string,
  mainLabel: string,
  route: MergeRoute,
  mergedInto?: GraphLane["mergedInto"]
): string {
  /* body copied unchanged from repo-detail-render.ts */
}

/** The line in a branch's rail tooltip about merging. */
export function laneMergeSentence(input: {
  lane: GraphLane;
  mainLabel: string;
  /** Formatted date of the commit the merge connector lands on, when it is drawn. */
  mergeDate?: string;
  /** Set when the connector lands on a merge into another branch (not on the trunk). */
  mergedHereInto?: string;
  unmerged: boolean;
}): string {
  const { lane, mainLabel, mergeDate, mergedHereInto, unmerged } = input;
  if (lane.index === 0) return "";
  if (lane.merged) {
    if (mergedHereInto) return `in ${mainLabel} through ${mergedHereInto}, merged into it ${mergeDate}`;
    return mergeDate ? `in ${mainLabel}, entered ${mergeDate}` : `in ${mainLabel}`;
  }
  return unmerged ? `not merged into ${mainLabel}` : "";
}
```

(Copy the `describeMergeRoute` body exactly; do not retype it.) In `repo-detail-render.ts` delete the three originals, add `import { describeMergeRoute, routeCommitText } from "./merge-route-text";` (the renderer still uses both until Task 8), run `npm test` and `npx tsc --noEmit`: expected green with no behaviour change.

- [ ] **Step 2: Write the failing tests**

Create `test/views/merge-route-text.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { laneMergeSentence } from "../../src/views/merge-route-text";
import type { GraphLane } from "../../src/types";

const lane = (over: Partial<GraphLane>): GraphLane => ({ index: 1, branchName: "feat", merged: true, branchPointHash: null, mergeCommitHash: null, ...over });

describe("laneMergeSentence", () => {
  it("says nothing for the trunk", () => {
    expect(laneMergeSentence({ lane: lane({ index: 0 }), mainLabel: "main", unmerged: false })).toBe("");
  });
  it("says when a branch entered main", () => {
    expect(laneMergeSentence({ lane: lane({}), mainLabel: "main", mergeDate: "Jan 5", unmerged: false })).toBe("in main, entered Jan 5");
  });
  it("says which branch it went through", () => {
    expect(laneMergeSentence({ lane: lane({}), mainLabel: "main", mergeDate: "Jan 5", mergedHereInto: "alpha", unmerged: false })).toBe(
      "in main through alpha, merged into it Jan 5"
    );
  });
  it("says plainly when a branch has not merged", () => {
    expect(laneMergeSentence({ lane: lane({ merged: false }), mainLabel: "main", unmerged: true })).toBe("not merged into main");
    expect(laneMergeSentence({ lane: lane({ merged: false }), mainLabel: "main", unmerged: false })).toBe("");
  });
});
```

Create `test/views/track-rail.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import { buildScene } from "../../src/graph/track-scene";
import { drawTrackRail, railWidthFor, type RailEnv } from "../../src/views/track-rail";
import { commit, modelFor, talonShaped } from "../graph/track-fixtures";

const DAY = 86_400_000;
const SVG_NS = "http://www.w3.org/2000/svg";

function sceneOf(f: ReturnType<typeof modelFor>) {
  const start = Math.min(...f.graph.commits.map((c) => Date.parse(c.authorDate)));
  return buildScene({ graph: f.graph, model: f.model, xOfMs: (ms) => 300 + ((ms - start) / DAY) * 10, pxPerDay: 10, top: 40, left: 0, right: 2000 });
}
const env = (width: number, over: Partial<RailEnv> = {}): RailEnv => ({
  width,
  top: 40,
  bottom: 400,
  worktreeBranches: new Set(),
  showTooltip: () => {},
  hideTooltip: () => {},
  rowText: (l) => `lane ${l}`,
  focusLane: () => {},
  canGoTo: () => false,
  goTo: () => {},
  ...over,
});
function draw(f: ReturnType<typeof modelFor>, over: Partial<RailEnv> = {}) {
  const svg = document.createElementNS(SVG_NS, "svg") as SVGSVGElement;
  drawTrackRail(svg, sceneOf(f), env(railWidthFor(f.model), over));
  return svg;
}
const talon = () => {
  const t = talonShaped();
  return modelFor(t.commits, t.localTips, t.remoteTips);
};

describe("rail", () => {
  it("has one row per track, level with it, trunk first", () => {
    const svg = draw(talon());
    const rows = [...svg.querySelectorAll(".cd-rail-row")];
    expect(rows).toHaveLength(7);
    expect(rows[0].getAttribute("data-branch")).toBe("main");
  });

  it("lists both names of a two-name track, each in its own colour", () => {
    const svg = draw(talon());
    const pair = svg.querySelector('.cd-rail-row[data-branch="feature/physical-expiry-tracking"]')!;
    const names = [...pair.querySelectorAll("text.cd-rail-name")];
    expect(names.map((n) => n.textContent)).toEqual(["feature/physical-expiry-tracking", "merge/all-features-into-physicals"]);
    expect(names[0].getAttribute("class")).not.toBe(names[1].getAttribute("class"));
  });

  it("writes where a one-sided name exists, under the name, and nowhere else", () => {
    const svg = draw(talon());
    const notes = [...svg.querySelectorAll("text.cd-rail-note")].map((n) => n.textContent);
    expect(notes).toContain("name only on your machine");
    expect(notes).toContain("name only on GitHub");
    expect(svg.querySelector('.cd-rail-row[data-branch="main"] text.cd-rail-note')).toBeNull();
  });

  it("writes no notes without a GitHub copy of the trunk", () => {
    const commits = [commit("c1", [], "2026-01-01T00:00:00Z")];
    const svg = draw(modelFor(commits, [{ name: "main", tipHash: "c1" }], []));
    expect(svg.querySelectorAll("text.cd-rail-note")).toHaveLength(0);
  });

  it("is wide enough for the longest name or note, and zero for an empty model", () => {
    expect(railWidthFor(talon().model)).toBeGreaterThan(22 + "merge/all-features-into-physicals".length * 7 - 40);
    expect(railWidthFor({ tracks: [], rowOrder: [], hasGithub: false })).toBe(0);
  });

  it("shortens a very long name but keeps the whole thing in the tooltip", () => {
    const long = "feature/" + "x".repeat(60);
    const commits = [commit("c1", [], "2026-01-01T00:00:00Z"), commit("f1", ["c1"], "2026-01-02T00:00:00Z")];
    const tips = [{ name: "main", tipHash: "c1" }, { name: long, tipHash: "f1" }];
    const show = vi.fn();
    const svg = draw(modelFor(commits, tips, tips), { showTooltip: show, rowText: (l) => `row for ${l}` });
    const row = svg.querySelector(`.cd-rail-row[data-branch="${long}"]`)!;
    expect(row.querySelector("text.cd-rail-name")!.textContent!.length).toBeLessThan(long.length);
    row.dispatchEvent(new MouseEvent("mouseenter"));
    expect(show).toHaveBeenCalled();
  });

  it("lights a track's connectors while its row is hovered and puts them back after", () => {
    const focus = vi.fn();
    const svg = draw(talon(), { focusLane: focus });
    const row = svg.querySelector('.cd-rail-row[data-branch="feature/standings-inclusion"]')!;
    row.dispatchEvent(new MouseEvent("mouseenter"));
    row.dispatchEvent(new MouseEvent("mouseleave"));
    expect(focus.mock.calls.map(([, on]) => on)).toEqual([true, false]);
  });

  it("makes a merged row a keyboard-operable button that goes to where it merged", () => {
    const goTo = vi.fn();
    const svg = draw(talon(), { canGoTo: () => true, goTo });
    const row = svg.querySelector('.cd-rail-row[data-branch="feature/standings-inclusion"]')!;
    expect(row.getAttribute("role")).toBe("button");
    expect(row.getAttribute("tabindex")).toBe("0");
    row.dispatchEvent(new MouseEvent("click"));
    row.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(goTo).toHaveBeenCalledTimes(2);
  });

  it("does not turn a row into a button when there is nowhere to go", () => {
    const svg = draw(talon());
    expect(svg.querySelector('.cd-rail-row[data-branch="main"]')!.getAttribute("role")).toBeNull();
  });

  it("marks a branch that has an active worktree with a folder", () => {
    const svg = draw(talon(), { worktreeBranches: new Set(["feature/standings-inclusion"]) });
    expect(svg.querySelectorAll(".cd-rail-worktree")).toHaveLength(1);
  });

  it("is painted last so it hides anything panned underneath it: one group with a background", () => {
    const svg = draw(talon());
    expect(svg.querySelectorAll("g.cd-rail")).toHaveLength(1);
    expect(svg.querySelector("g.cd-rail rect.cd-rail-bg")).not.toBeNull();
  });
});
```

Create `test/views/track-legend.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { renderTrackLegend } from "../../src/views/track-legend";

function mount(hasGithub: boolean) {
  const parent = document.createElement("div");
  const handle = renderTrackLegend(parent, { hasGithub });
  return { parent, handle };
}

describe("track legend", () => {
  it("has two groups written in plain words: zoomed out and zoomed in", () => {
    const { parent } = mount(true);
    expect(parent.querySelector(".cd-legend-out")!.textContent).toContain("branch is on GitHub");
    expect(parent.querySelector(".cd-legend-out")!.textContent).toContain("branch is on your machine");
    expect(parent.querySelector(".cd-legend-in")!.textContent).toContain("commit is on GitHub");
  });

  it("shows only the group that matches the zoom", () => {
    const { parent, handle } = mount(true);
    handle.setZoomedIn(false);
    expect((parent.querySelector(".cd-legend-out") as HTMLElement).hidden).toBe(false);
    expect((parent.querySelector(".cd-legend-in") as HTMLElement).hidden).toBe(true);
    handle.setZoomedIn(true);
    expect((parent.querySelector(".cd-legend-out") as HTMLElement).hidden).toBe(true);
    expect((parent.querySelector(".cd-legend-in") as HTMLElement).hidden).toBe(false);
  });

  it("never mentions GitHub when there is no GitHub copy of the trunk", () => {
    const { parent } = mount(false);
    expect(parent.textContent).not.toMatch(/github/i);
    expect(parent.textContent).toContain("your machine");
  });

  it("explains pinch, two names on one track, stub and the vertical line", () => {
    const text = mount(true).parent.querySelector(".cd-legend-out")!.textContent!;
    for (const word of ["pinch", "two names", "stub", "newest commit"]) expect(text.toLowerCase()).toContain(word);
  });
});
```

- [ ] **Step 3: Run to verify failure**

Run: `npx vitest run test/views/merge-route-text.test.ts test/views/track-rail.test.ts test/views/track-legend.test.ts`
Expected: FAIL: modules `track-rail`, `track-legend` do not exist (and `laneMergeSentence` is unexported until Step 1's edit is typed in).

- [ ] **Step 4: Implement the rail**

Create `src/views/track-rail.ts`:

```ts
import { trackNames } from "../graph/build-tracks";
import type { Scene } from "../graph/track-scene";
import type { TrackModel } from "../types";
import { truncate } from "../format";

const SVG_NS = "http://www.w3.org/2000/svg";
export const RAIL_NAME_MAX_CHARS = 30;
const RAIL_CHAR_PX = 7;
const RAIL_NOTE_CHAR_PX = 5.6;

export interface RailEnv {
  width: number;
  top: number;
  bottom: number;
  worktreeBranches: Set<string>;
  showTooltip(event: MouseEvent, text: string): void;
  hideTooltip(): void;
  rowText(laneIndex: number): string;
  /** Light up (or put back) the connectors of one track. */
  focusLane(laneIndex: number, on: boolean): void;
  /** A row is a button only when the branch has a merge to go to. */
  canGoTo(laneIndex: number): boolean;
  goTo(laneIndex: number): void;
}

/** Wide enough for the longest name or note on any track; 0 when there is nothing to list. */
export function railWidthFor(model: TrackModel): number {
  const names = model.tracks.flatMap((t) => trackNames(t, model.hasGithub));
  if (names.length === 0) return 0;
  const widest = Math.max(
    ...names.map((n) => Math.max(Math.min(n.name.length, RAIL_NAME_MAX_CHARS) * RAIL_CHAR_PX, (n.note?.length ?? 0) * RAIL_NOTE_CHAR_PX))
  );
  return Math.ceil(22 + widest + 28);
}

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, className?: string): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
  if (className) el.setAttribute("class", className);
  return el;
}

const NAME_LINE_PX = 15;
const NOTE_LINE_PX = 11;

/**
 * The fixed left column: one entry per track, level with it, names in their colours and, under a
 * name that exists on one side only, where it exists. Drawn last so it hides anything panned under it.
 */
export function drawTrackRail(svg: SVGSVGElement, scene: Scene, env: RailEnv): void {
  if (env.width <= 0) return;
  const rail = svgEl("g", {}, "cd-rail");
  rail.appendChild(svgEl("rect", { x: 0, y: env.top, width: env.width, height: Math.max(env.bottom - env.top, 0) }, "cd-rail-bg"));

  for (const row of scene.rows) {
    const g = svgEl("g", { "data-branch": row.names[0]?.name ?? "", "data-lane": row.laneIndex }, "cd-rail-row");
    const text = env.rowText(row.laneIndex);
    g.addEventListener("mouseenter", (event) => {
      env.focusLane(row.laneIndex, true);
      if (text) env.showTooltip(event as MouseEvent, text);
    });
    g.addEventListener("mousemove", (event) => {
      if (text) env.showTooltip(event as MouseEvent, text);
    });
    g.addEventListener("mouseleave", () => {
      env.focusLane(row.laneIndex, false);
      env.hideTooltip();
    });
    if (env.canGoTo(row.laneIndex)) {
      g.setAttribute("role", "button");
      g.setAttribute("tabindex", "0");
      g.setAttribute("aria-label", `${row.names.map((n) => n.name).join(" and ")}: go to where it merged`);
      g.addEventListener("click", () => env.goTo(row.laneIndex));
      g.addEventListener("keydown", (event) => {
        if ((event as KeyboardEvent).key === "Enter" || (event as KeyboardEvent).key === " ") {
          event.preventDefault();
          env.goTo(row.laneIndex);
        }
      });
    }
    // A transparent strip so the whole row answers to the pointer, not just its glyphs.
    g.appendChild(svgEl("rect", { x: 0, y: row.top, width: env.width, height: row.height }, "cd-rail-hit"));

    const entryHeights = row.names.map((n) => (n.note ? NAME_LINE_PX + NOTE_LINE_PX : NAME_LINE_PX));
    let cursor = row.y - entryHeights.reduce((a, b) => a + b, 0) / 2;
    row.names.forEach((entry, i) => {
      const baseline = cursor + 11;
      g.appendChild(svgEl("circle", { cx: 10, cy: baseline - 4, r: 4 }, `cd-rail-dot cd-lane-${entry.colorSlot}`));
      const name = svgEl("text", { x: 22, y: baseline }, `cd-rail-name cd-lane-${entry.colorSlot}`);
      name.textContent = truncate(entry.name, RAIL_NAME_MAX_CHARS);
      g.appendChild(name);
      if (env.worktreeBranches.has(entry.name)) {
        const fx = 22 + Math.min(entry.name.length, RAIL_NAME_MAX_CHARS) * RAIL_CHAR_PX + 6;
        g.appendChild(svgEl("path", { d: `M${fx} ${baseline - 9} h4 l1.5 1.5 h5.5 v6.5 h-11 z` }, "cd-rail-worktree"));
      }
      if (entry.note) {
        const note = svgEl("text", { x: 22, y: baseline + NOTE_LINE_PX }, "cd-rail-note");
        note.textContent = entry.note;
        g.appendChild(note);
      }
      cursor += entryHeights[i];
    });
    rail.appendChild(g);
  }
  svg.appendChild(rail);
}
```

Note the row's `data-branch` is its first name; the two-name track is found in tests by that first name (the GitHub name).

- [ ] **Step 5: Implement the legend**

Create `src/views/track-legend.ts`:

```ts
const SVG_NS = "http://www.w3.org/2000/svg";

function swatch(draw: (svg: SVGSVGElement) => void): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "cd-legend-swatch");
  svg.setAttribute("width", "34");
  svg.setAttribute("height", "26");
  svg.setAttribute("viewBox", "0 0 34 26");
  svg.setAttribute("aria-hidden", "true");
  draw(svg);
  return svg;
}
function line(svg: SVGSVGElement, x1: number, y1: number, x2: number, y2: number, cls: string): void {
  const l = document.createElementNS(SVG_NS, "line");
  l.setAttribute("x1", String(x1));
  l.setAttribute("y1", String(y1));
  l.setAttribute("x2", String(x2));
  l.setAttribute("y2", String(y2));
  l.setAttribute("class", cls);
  svg.appendChild(l);
}
function path(svg: SVGSVGElement, d: string, cls: string): void {
  const p = document.createElementNS(SVG_NS, "path");
  p.setAttribute("d", d);
  p.setAttribute("class", cls);
  svg.appendChild(p);
}

interface Entry {
  swatch: (svg: SVGSVGElement) => void;
  text: string;
}

function group(className: string, entries: Entry[]): HTMLElement {
  const el = document.createElement("div");
  el.className = `cd-legend-group ${className}`;
  for (const entry of entries) {
    const item = document.createElement("span");
    item.className = "cd-legend-item";
    item.appendChild(swatch(entry.swatch));
    const words = document.createElement("span");
    words.textContent = entry.text;
    item.appendChild(words);
    el.appendChild(item);
  }
  return el;
}

/** Two short groups under the graph in plain words: what the lines mean zoomed out, what the ticks mean zoomed in. */
export function renderTrackLegend(parent: HTMLElement, opts: { hasGithub: boolean }): { setZoomedIn(zoomedIn: boolean): void } {
  const wrap = document.createElement("div");
  wrap.className = "cd-legend";

  const topLine = (svg: SVGSVGElement): void => line(svg, 2, 9, 32, 9, "cd-legend-github");
  const bottomLine = (svg: SVGSVGElement): void => line(svg, 2, 17, 32, 17, "cd-legend-machine");
  const out: Entry[] = opts.hasGithub
    ? [
        { swatch: topLine, text: "Top line: this branch is on GitHub" },
        { swatch: bottomLine, text: "Bottom dashed line: this branch is on your machine" },
        { swatch: (s) => { topLine(s); bottomLine(s); }, text: "Both lines: the name is on both" },
        { swatch: (s) => path(s, "M2 9 L10 9 C14 9 14 13 17 13 C20 13 20 9 24 9 L32 9 M2 17 L10 17 C14 17 14 13 17 13 C20 13 20 17 24 17 L32 17", "cd-legend-machine"), text: "Lines pinch together where another branch attaches" },
        { swatch: (s) => { line(s, 2, 9, 32, 9, "cd-legend-github"); line(s, 2, 17, 32, 17, "cd-legend-machine-b"); }, text: "One track with two names: your name differs from GitHub's" },
        { swatch: (s) => line(s, 2, 13, 16, 13, "cd-legend-machine"), text: "Short stub: a branch name with no commits of its own" },
        { swatch: (s) => line(s, 17, 2, 17, 24, "cd-legend-newest"), text: "Dashed vertical line: your newest commit" },
      ]
    : [
        { swatch: bottomLine, text: "Dashed line: this branch is on your machine" },
        { swatch: (s) => line(s, 2, 13, 16, 13, "cd-legend-machine"), text: "Short stub: a branch name with no commits of its own" },
      ];
  const tick = (up: boolean, down: boolean, thick = false) => (svg: SVGSVGElement): void => {
    const cls = thick ? "cd-legend-tick cd-legend-tick-thick" : "cd-legend-tick";
    if (up) line(svg, 17, 13, 17, 2, cls);
    if (down) line(svg, 17, 13, 17, 24, `${cls} cd-legend-tick-down`);
  };
  const into: Entry[] = opts.hasGithub
    ? [
        { swatch: tick(true, false), text: "Tick up: the commit is on GitHub" },
        { swatch: tick(false, true), text: "Tick down: the commit is on your machine" },
        { swatch: tick(true, true), text: "Both: the commit is on both" },
        { swatch: tick(true, true, true), text: "Thick tick: another branch attaches here" },
      ]
    : [
        { swatch: tick(false, true), text: "Tick down: the commit is on your machine" },
        { swatch: tick(false, true, true), text: "Thick tick: another branch attaches here" },
      ];

  const outEl = group("cd-legend-out", out);
  const inEl = group("cd-legend-in", into);
  wrap.append(outEl, inEl);
  parent.appendChild(wrap);

  const set = (el: HTMLElement, hidden: boolean): void => {
    el.hidden = hidden;
    // Obsidian's theme resets `display` on some elements; an inline !important beats any stylesheet rule.
    if (hidden) el.style.setProperty("display", "none", "important");
    else el.style.removeProperty("display");
  };
  set(inEl, true);
  return {
    setZoomedIn(zoomedIn: boolean): void {
      set(outEl, zoomedIn);
      set(inEl, !zoomedIn);
    },
  };
}
```

(The "two names" swatch uses a second class `cd-legend-machine-b` so the CSS can draw it in a different colour from the first line. Define both in CSS below.)

- [ ] **Step 6: Add rail and legend rules to `styles.css`**

Append:

```css
/* Rail names take their strand's colour; the dot beside them too. */
.cd-rail-name.cd-lane-0, .cd-rail-name.cd-lane-1, .cd-rail-name.cd-lane-2, .cd-rail-name.cd-lane-3,
.cd-rail-name.cd-lane-4, .cd-rail-name.cd-lane-5, .cd-rail-name.cd-lane-6, .cd-rail-name.cd-lane-7 {
  fill: var(--cd-lane-color, var(--text-normal));
}
.cd-rail-dot { fill: var(--cd-lane-color, var(--text-normal)); }
text.cd-rail-note { fill: var(--text-muted); font-size: 10px; font-family: var(--font-monospace); pointer-events: none; }

.cd-legend { display: flex; flex-direction: column; gap: 4px; margin-top: 8px; flex-shrink: 0; }
.cd-legend-group { display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: 12px; color: var(--text-muted); }
.cd-legend-item { display: inline-flex; align-items: center; gap: 6px; }
.cd-legend-swatch { flex: none; }
.cd-legend-swatch line, .cd-legend-swatch path { stroke-width: 1.7; fill: none; }
.cd-legend-github { stroke: var(--text-normal); }
.cd-legend-machine { stroke: var(--text-normal); stroke-dasharray: 5 4; }
.cd-legend-machine-b { stroke: var(--color-orange); stroke-dasharray: 5 4; }
.cd-legend-newest { stroke: var(--text-normal); stroke-dasharray: 6 4; }
.cd-legend-tick { stroke: var(--text-normal); stroke-width: 1.5 !important; }
.cd-legend-tick-thick { stroke-width: 3 !important; }
.cd-legend-tick-down { stroke-dasharray: 3 2; }
```

- [ ] **Step 7: Run to verify pass, suite, types, commit**

Run: `npx vitest run test/views/merge-route-text.test.ts test/views/track-rail.test.ts test/views/track-legend.test.ts && npm test && npx tsc --noEmit`
Expected: PASS and green.

```bash
git add src/views/merge-route-text.ts src/views/track-rail.ts src/views/track-legend.ts src/views/repo-detail-render.ts styles.css test/views/merge-route-text.test.ts test/views/track-rail.test.ts test/views/track-legend.test.ts
git commit -m "$(cat <<'EOF'
feat: track rail, legend, and merge-route text moved out of the renderer

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 7: Attach the track model to every graph

**Files:**
- Modify: `src/graph/graph-view.ts` (compute `tracks` at the end of `buildGraphForView`)
- Modify: `test/graph/track-fixtures.ts` (`modelFor` reads `graph.tracks`)
- Test: `test/graph/graph-view.test.ts` (append one `describe`)

**Interfaces:**
- Consumes: `buildTracks` (Task 1/2).
- Produces: `buildGraphForView(...)` now returns `CommitGraph` with `tracks` set. The Compare path (the one the app keeps) carries sides, so `tracks` is accurate there; the "mine"/"gh" paths still compute a model from the graph they drew (removed in Task 8).

- [ ] **Step 1: Write the failing test**

Append to `test/graph/graph-view.test.ts` (it already defines `commits`, `localTips`, `remoteTips`, `localReach`, `remoteReach`, `base`):

```ts
describe("buildGraphForView attaches the track model", () => {
  it("carries a model with a strand per name in the compare view", () => {
    const graph = buildGraphForView({ ...base, view: "compare" });
    expect(graph.tracks).toBeDefined();
    const names = graph.tracks!.tracks.flatMap((t) => t.strands.map((s) => `${s.side}:${s.name}`));
    expect(names).toContain("github:main");
    expect(names).toContain("machine:main");
    expect(names).toContain("machine:feat");
    expect(names).toContain("github:gh-branch");
    expect(graph.tracks!.hasGithub).toBe(true);
  });

  it("has no GitHub strands when GitHub has no copy of the trunk", () => {
    const graph = buildGraphForView({ ...base, remoteTips: [], view: "compare" });
    expect(graph.tracks!.hasGithub).toBe(false);
    expect(graph.tracks!.tracks.every((t) => t.strands.every((s) => s.side === "machine"))).toBe(true);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run test/graph/graph-view.test.ts`
Expected: FAIL: `graph.tracks` is undefined.

- [ ] **Step 3: Implement**

In `src/graph/graph-view.ts`, add `import { buildTracks } from "./build-tracks";` and replace the final `return { ...graph, lanes, trunkLabel, branchTags: ..., ...(newestLocal ? ... : {}) };` with:

```ts
  const withLanes: CommitGraph = {
    ...graph,
    lanes,
    trunkLabel,
    branchTags: tags.filter((tag) => drawn.has(tag.hash)),
    ...(newestLocal ? { newestLocalHash: newestLocal.tipHash } : {}),
  };
  return { ...withLanes, tracks: buildTracks({ graph: withLanes, localTips, remoteTips, trunkName }) };
```

In `test/graph/track-fixtures.ts`, change `modelFor` to read the model the app builds, so the fixture and the product cannot drift:

```ts
  return { graph, model: graph.tracks! };
```

and remove the now-unused `buildTracks` import there. Keep the empty-input guard from Task 1 (it still calls `buildTracks` directly for `[]` inputs; keep that import).

- [ ] **Step 4: Run to verify pass, suite, types, commit**

Run: `npm test && npx tsc --noEmit`
Expected: green. (`repoDetailRenderKey` serializes the graph, so `tracks` is included in the redraw key automatically, which is what the spec's performance section asks for.)

```bash
git add src/graph/graph-view.ts test/graph/track-fixtures.ts test/graph/graph-view.test.ts
git commit -m "$(cat <<'EOF'
feat: every built graph carries its track model

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
EOF
)"
```

**Merge group B done here.** Merge back, rebuild. Still no pixel changed: the old graph renders.

---

### Task 8: Swap the graph (one atomic change)

This is the spec's phase 2 + the view-switch removal: the renderer draws tracks, and the old graph code, its modules and its tests go in the same commit so the repo never carries both. The steps below are **not individually green**; run the full suite and `tsc` at the end of Step 9 and commit once.

**Files:**
- Modify: `src/types.ts`, `src/graph/graph-view.ts`, `src/graph/layout-graph.ts`, `src/views/repo-detail-render.ts`, `src/views/repo-detail-view.ts`
- Delete: `src/graph/cluster-visible.ts`, `src/graph/sync-zones.ts`, `test/graph/cluster-visible.test.ts`, `test/graph/sync-zones.test.ts`, `test/views/sync-shading.test.ts`, `test/views/graph-view-switch.test.ts`, `test/views/newest-local.test.ts`, `test/graph/newest-local.test.ts`, `test/views/branch-rail.test.ts` (ported to `track-rail.test.ts` and the mount test)
- Create: `test/views/track-graph-mount.test.ts`
- Modify (tests): `test/graph/graph-view.test.ts`, `test/graph/merge-route.test.ts`, `test/graph/layout-graph.test.ts`, `test/graph/lane-order.test.ts`, `test/graph/track-fixtures.ts`, `test/views/repo-detail-render.test.ts`, `test/views/branch-attention.test.ts`, `test/views/merge-into-branch.test.ts`, `test/views/commit-authors.test.ts`, `test/views/compaction.test.ts`

**Interfaces:**
- Consumes: Tasks 1-7.
- Produces:
  - `buildGraphForView(input: { commits; localTips; remoteTips; trunkName; localReach?; remoteReach? }): CommitGraph`: the union when GitHub has a trunk, your branches only otherwise; no `view`.
  - `RepoDetailData` without `graphView` / `canSwitchGraphView`; `RepoDetailCallbacks` without `onSelectGraphView`.
  - `CommitGraph` without `trunkLabel` / `newestLocalHash`; `GraphView` type removed; `hasRemoteTrunk` kept.
  - `layout-graph.ts` exports `PX_PER_MINUTE_BASE`, `layoutTimeline`, `LaidOutCommit` (x only), `TimelineLayout`.

- [ ] **Step 1: Make `buildGraphForView` always the union**

In `src/graph/graph-view.ts`:
- Delete `export type GraphView`, the `view` field of `GraphViewInput`, `githubTags`, and the `mine`/`gh` branches.
- Body becomes: `const canUseRemote = hasRemoteTrunk(remoteTips, trunkName);` then `graph = canUseRemote ? buildCommitGraph(commits, unionTips(localTips, remoteTips), trunkName) : buildCommitGraph(commits, localTips, trunkName);` and, only when `canUseRemote && localReach && remoteReach`, tag each commit's `side` exactly as the compare path does today. `tags = compareTags(localTips, remoteTips)` in both cases (`branchTags` is kept per the spec).
- Delete `trunkLabel` and the `newestLocal` computation from the return; the return is `{ ...graph, lanes, branchTags: ..., tracks: buildTracks(...) }`.
- In `src/types.ts` delete `trunkLabel?` and `newestLocalHash?` from `CommitGraph`.

- [ ] **Step 2: Update the graph-level tests for the new signature**

- `test/graph/track-fixtures.ts`: drop `view: "compare"` from `modelFor`.
- `test/graph/graph-view.test.ts`: remove every `view: ...` argument. Delete the tests that only make sense with the switch: "my machine shows only what local branches reach, with no side tags", "GitHub shows only what origin's branches reach", and any assertion about `trunkLabel`. The union/sides tests (the old "compare" ones), colour-slot stability across views (reduce to: slots come from the union of names and are stable), and `hasRemoteTrunk` tests stay.
- `test/graph/merge-route.test.ts`: remove `view` arguments; delete the three `trunkLabel` assertions (lines ~175-177) and the `"mine"`-view test (line ~170); the compare-based route tests stay.
- Delete `test/graph/newest-local.test.ts` (the rule now lives in `build-tracks.test.ts`, "newest local is the latest commit not only on GitHub").

- [ ] **Step 3: Trim `layout-graph.ts`**

Keep `PX_PER_MINUTE_BASE`, `LaidOutCommit` (drop `y`), `TimelineLayout`, `layoutTimeline` (drop the `y` assignment). Delete `BUBBLE_RADIUS_PX`, `BASELINE_Y`, `LANE_HEIGHT`, `VIEWBOX_MARGIN`, `LABEL_HEIGHT`, `laneY`. Update tests:
- `test/graph/layout-graph.test.ts`: delete the "uses today's laneY() math for y" test and the `laneY` import.
- `test/graph/lane-order.test.ts` measures the order lanes were handed out through `laneY`. That index contract (odd = above, even = below the trunk) still belongs to `build-graph.ts`, so keep the assertions and give the test a local helper instead of the import:

```ts
// The display index alternates above/below the trunk (odd above, even below), further out as it grows.
function laneY(laneIndex: number): number {
  const group = Math.ceil(laneIndex / 2);
  const direction = laneIndex === 0 ? 0 : laneIndex % 2 === 1 ? -1 : 1;
  return 110 + direction * group * 70;
}
```

- [ ] **Step 4: Delete the old modules and their tests**

```bash
git rm src/graph/cluster-visible.ts src/graph/sync-zones.ts \
  test/graph/cluster-visible.test.ts test/graph/sync-zones.test.ts \
  test/views/sync-shading.test.ts test/views/graph-view-switch.test.ts test/views/newest-local.test.ts \
  test/views/branch-rail.test.ts
```

- [ ] **Step 5: The view stops choosing a graph**

In `src/views/repo-detail-view.ts`:
- Remove `import { ... type GraphView }` (keep `buildGraphForView`, `hasRemoteTrunk`), the `private graphView` field, and the `onSelectGraphView` callback.
- Replace the block from `const canSwitchGraphView = ...` through the `buildGraphForView({...})` call with:

```ts
      const remoteTips = await getRemoteBranchTips(this.repoPath);
      // With a GitHub copy of the trunk both sides are drawn together, so each commit knows which
      // sides it is on; without one there is nothing to compare with.
      const [localReach, remoteReach] = hasRemoteTrunk(remoteTips, trunkName)
        ? await Promise.all([
            getReachableHashes(this.repoPath, branchTips.map((t) => t.tipHash)),
            getReachableHashes(this.repoPath, remoteTips.map((t) => t.tipHash)),
          ])
        : [undefined, undefined];
      const graph = buildGraphForView({ commits, localTips: branchTips, remoteTips, trunkName, localReach, remoteReach });
```

- In `lastLocalData` delete `graphView,` and `canSwitchGraphView,`.

- [ ] **Step 6: Swap the drawing in `repo-detail-render.ts`**

Imports at the top become:

```ts
import { layoutTimeline, PX_PER_MINUTE_BASE } from "../graph/layout-graph";
import { computeTimelineTicks } from "../graph/timeline-ticks";
import { computeBranchAttention } from "../graph/branch-attention";
import { tracksFromGraph } from "../graph/build-tracks";
import { buildScene, naturalRowsHeight, describeTrackAt, MIN_ROW_SCALE, type Scene } from "../graph/track-scene";
import { TICK_FADE_FULL_PX_PER_DAY, TICK_FADE_START_PX_PER_DAY } from "../graph/track-geometry";
import type { BranchSync } from "../scanner/git-log";
import { renderGraphFilter } from "./graph-filter";
import { drawTrackScene, wireHairline, type TrackDrawEnv } from "./track-graph-draw";
import { drawTrackRail, railWidthFor } from "./track-rail";
import { renderTrackLegend } from "./track-legend";
import { describeMergeRoute, laneMergeSentence, routeCommitText } from "./merge-route-text";
import { formatCommitDate, formatRelativeTime, shortHash } from "../format";
import type { CommitGraph, FileTreeNode, WorktreeInfo } from "../types";
import type { GithubStatusMap } from "../github/github-status";
```

**Delete** from the file (by name, not line number):
`SYNC_LABEL_CHAR_PX`, `syncZoneLabel`, `isFullyOnGithub`, `mergePointHash`, `unmergedPillText`, `laneSyncChip`, `authorSummary`; the `graphView` / `canSwitchGraphView` fields (type, key, callbacks); the `clusterPopup` element, `hideClusterPopup`, `showClusterPopup`, the `wiredContainer` popup wiring and its mousedown/keydown listeners; `const syncZones = computeSyncZones(...)`; the view-switch block (`graphView`, `cd-view-switch`); `sideClassFor`; `NODE_RADIUS`, `BUBBLE_RADIUS`; `drawEdge`, `drawCurve`, `MIN_CURVE_REACH_PX`, `resolvePoint`; the entire old body of `renderGraphContent` from `const deferredSyncLabels` onward except the ruler/grid/now/start code that Step 7 re-states; the `RAIL_*` constants and `longestStatus`/`railWidth` computation; `slotByLane`/`laneSlot`.

**Keep** unchanged: the header, Start button, tooltip element and `showTooltip`/`hideTooltip`/`attachTooltip`, the attention banner (`computeBranchAttention`, `unmergedLanes`, `unpublishedLanes`, the `cd-attention-bar`; change its `data.graph.trunkLabel ?? "main"` to the `mainLabel` constant below), the author filter chips, the zoom bar buttons, `setVisibleRange`, `zoomByFactor`, wheel, drag, nav arrows, `findNearestOutsideView`, `panToCommitHash`, `renderGraphFilter`, the resize observer, the file tree and the worktree panel.

Add near the top of `renderRepoDetail`, after `const now`:

```ts
  const mainLabel = data.graph.lanes[0]?.branchName ?? "main";
  const model = data.graph.tracks ?? tracksFromGraph(data.graph);
  const graphCommitsByHash = new Map(data.graph.commits.map((c) => [c.hash, c]));
  const laneByIndex = new Map(data.graph.lanes.map((l) => [l.index, l]));
  const trackByLane = new Map(model.tracks.map((t) => [t.laneIndex, t]));
  const reducedMotion = (): boolean =>
    typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let currentScene: Scene | undefined;
```

Mount the legend (replaces the view switch) right after `graphContainer.appendChild(zoomBar);`, and keep the handle:

```ts
  const legendHost = document.createElement("div");
  graphContainer.appendChild(legendHost);
  const legend = renderTrackLegend(legendHost, { hasGithub: model.hasGithub });
```

Tooltip text and drawing environment, defined once (before `renderGraphContent`):

```ts
  const sideWords = (side: string | undefined): string =>
    !model.hasGithub
      ? "on your machine"
      : side === "github"
        ? "only on GitHub (you haven't pulled it)"
        : side === "local"
          ? "only on your machine (not pushed)"
          : "on GitHub and your machine";

  function tickText(hash: string): string {
    const c = graphCommitsByHash.get(hash);
    if (!c) return "";
    const parts = [`${formatCommitDate(c.authorDate)} · ${shortHash(c.hash)} · ${c.message}`];
    if (c.authorName) parts.push(c.authorName);
    parts.push(sideWords(c.side));
    const lane = laneByIndex.get(c.lane);
    if (c.isMerge && lane?.route) parts.push(describeMergeRoute(lane.branchName, mainLabel, lane.route, lane.mergedInto));
    return parts.join(" · ");
  }

  const drawEnv: TrackDrawEnv = {
    showTooltip,
    hideTooltip,
    tickText,
    rowText(laneIndex, event) {
      const row = currentScene?.rows.find((r) => r.laneIndex === laneIndex);
      const track = trackByLane.get(laneIndex);
      if (!row || !track) return "";
      const names = row.names.map((n) => n.name).join(" / ");
      if (row.stub) {
        const c = graphCommitsByHash.get(track.strands[0].tipHash);
        return `${names} points at ${shortHash(track.strands[0].tipHash)}${c ? ` (${formatCommitDate(c.authorDate)})` : ""}. It has no commits of its own.`;
      }
      const x = event.clientX - svg.getBoundingClientRect().left;
      const date = new Date(visibleStartMs + ((x - graphLeftPx) / currentEffectiveWidth()) * (visibleEndMs - visibleStartMs));
      return [formatCommitDate(date.toISOString()), names, describeTrackAt(row, x, model.hasGithub), ...row.names.flatMap((n) => (n.note ? [n.note] : []))]
        .filter(Boolean)
        .join(" · ");
    },
    connectorText(laneIndex, kind) {
      const lane = laneByIndex.get(laneIndex);
      return kind === "merge" && lane?.route ? describeMergeRoute(lane.branchName, mainLabel, lane.route, lane.mergedInto) : undefined;
    },
    isDimmed: (hash) => selectedAuthor !== null && graphCommitsByHash.get(hash)?.authorName !== selectedAuthor,
    isWorktreeTip: (hash) => worktreeTipsByHash.has(hash),
    status(hash) {
      const s = data.githubStatus?.[hash];
      if (!s) return undefined;
      return {
        ...(s.ciStatus !== "none" ? { ci: s.ciStatus === "passing" ? "✓" : s.ciStatus === "failing" ? "✗" : "◐" } : {}),
        ...(s.prNumber !== undefined ? { pr: s.prNumber } : {}),
      };
    },
  };
```

`railWidth` and `graphLeftPx` become:

```ts
  const railWidth = railWidthFor(model);
  const graphLeftPx = railWidth > 0 ? railWidth + 24 : GRAPH_EDGE_PADDING_PX;
```

- [ ] **Step 7: The new `renderGraphContent`**

Replace the whole function with the following. The empty-state block, ruler, gridlines, "now" and "Start" code are the old code with `minY = 0`; copy them from the old body verbatim, changing only the vertical variables as shown here:

```ts
  function renderGraphContent(): void {
    hideTooltip();
    const containerWidth = currentContainerWidth();
    const effectiveWidth = currentEffectiveWidth();
    const rangeMinutes = (visibleEndMs - visibleStartMs) / 60000;
    const pxPerMinute = rangeMinutes > 0 ? effectiveWidth / rangeMinutes : effectiveWidth;
    const pxPerDay = pxPerMinute * 1440;

    /* ...empty-state block exactly as before (hasAnyCommitsInFilter, "No commits in the selected date range.") ... */

    const xOfMs = (ms: number): number => ((ms - visibleStartMs) / 60000) * pxPerMinute + graphLeftPx;

    // Room above the first row for the top labels ("now", "Start", gridline dates, the newest-commit label).
    const TOP_MARGIN_PX = 44;
    const BOTTOM_PAD_PX = 12;
    const availableHeight = currentContainerHeight();
    const naturalRows = naturalRowsHeight(model);
    const fixedChrome = TOP_MARGIN_PX + BOTTOM_PAD_PX + RULER_HEIGHT;
    // Squeeze rows together (never below 80%) when they would not fit; past that the graph scrolls.
    const rowScale =
      availableHeight > 0 && naturalRows > 0
        ? Math.min(1, Math.max(MIN_ROW_SCALE, (availableHeight - fixedChrome) / naturalRows))
        : 1;
    const totalHeight = Math.max(TOP_MARGIN_PX + naturalRows * rowScale + BOTTOM_PAD_PX + RULER_HEIGHT, availableHeight);
    const minX = 0;
    const minY = 0;
    const maxX = containerWidth;
    svg.setAttribute("viewBox", `${minX} ${minY} ${maxX - minX} ${totalHeight}`);
    svg.setAttribute("width", String(containerWidth));
    svg.setAttribute("height", String(totalHeight));
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    const rulerTop = minY + totalHeight - RULER_HEIGHT;
    /* ...ruler background, gridlines + labels, "now" line, "Start" line: unchanged old code, using minY/rulerTop/maxX above and xOfMs(ms) in place of the inline ((ms - visibleStartMs)/60000)*pxPerMinute+graphLeftPx ... */

    currentScene = buildScene({
      graph: data.graph,
      model,
      xOfMs,
      pxPerDay,
      top: TOP_MARGIN_PX,
      left: graphLeftPx,
      right: maxX,
      rowScale,
      reducedMotion: reducedMotion(),
    });
    drawTrackScene(svg, currentScene, drawEnv);
    wireHairline(svg);
    legend.setZoomedIn(pxPerDay >= TICK_FADE_START_PX_PER_DAY);

    // The nav arrows show when the window holds no commit at all but the filter still has some elsewhere.
    const anyInWindow = layout.commits.some((c) => {
      const ms = Date.parse(c.authorDate);
      return ms >= visibleStartMs && ms <= visibleEndMs;
    });
    setHidden(navArrowLeft, anyInWindow || !findNearestOutsideView("prev"));
    setHidden(navArrowRight, anyInWindow || !findNearestOutsideView("next"));

    // The rail is drawn last so it also hides anything panned underneath it.
    const mergeTarget = (laneIndex: number): string | null => trackByLane.get(laneIndex)?.mergeHash ?? null;
    drawTrackRail(svg, currentScene, {
      width: railWidth,
      top: minY,
      bottom: rulerTop,
      worktreeBranches,
      showTooltip,
      hideTooltip,
      rowText(laneIndex) {
        const lane = laneByIndex.get(laneIndex);
        if (!lane) return "";
        const mergeHash = mergeTarget(laneIndex);
        const at = mergeHash ? graphCommitsByHash.get(mergeHash) : undefined;
        const sentence = laneMergeSentence({
          lane,
          mainLabel,
          ...(at ? { mergeDate: formatCommitDate(at.authorDate) } : {}),
          ...(lane.mergedInto && lane.mergedInto.hash === mergeHash ? { mergedHereInto: lane.mergedInto.branchName } : {}),
          unmerged: attention.get(laneIndex)?.unmerged ?? false,
        });
        const names = currentScene?.rows.find((r) => r.laneIndex === laneIndex)?.names.map((n) => n.name).join(" / ") ?? lane.branchName;
        const hasWorktree = [...worktreeBranches].some((b) => names.split(" / ").includes(b));
        return [names, sentence, hasWorktree ? "has an active worktree" : ""].filter(Boolean).join(" · ");
      },
      focusLane(laneIndex, on) {
        svg.querySelectorAll(`[data-lane='${laneIndex}'].cd-connector`).forEach((el) => el.classList.toggle("cd-connector-focus", on));
      },
      canGoTo: (laneIndex) => mergeTarget(laneIndex) !== null,
      goTo(laneIndex) {
        const hash = mergeTarget(laneIndex);
        if (hash) panToCommitHash(hash);
      },
    });
  }
```

Delete the now-unused `focusLaneConnectors` function and its call sites.

`jumpToCommitHash` and `flashCommitAtHash` change to fit ticks (the commit is isolated enough once ticks are fully visible):

```ts
  function jumpToCommitHash(hash: string): void {
    const target = layout.commits.find((c) => c.hash === hash);
    if (!target) return;
    const targetMs = Date.parse(target.authorDate);
    // Zoom until ticks are at full strength, so the commit is clearly a tick on its own track.
    const pxPerMinute = TICK_FADE_FULL_PX_PER_DAY / 1440;
    const widthMs = Math.max(MIN_VISIBLE_RANGE_MS, (currentEffectiveWidth() / pxPerMinute) * 60000);
    setVisibleRange(targetMs - widthMs / 2, targetMs + widthMs / 2);
    flashCommitAtHash(hash);
  }

  // Confirms a jump landed: the commit's tick pulses once it is on screen.
  function flashCommitAtHash(hash: string): void {
    const tick = svg.querySelector(`g.cd-tick[data-hash="${hash}"]`);
    if (!tick) return;
    tick.classList.add("cd-tick-flash");
    tick.addEventListener("animationend", () => tick.classList.remove("cd-tick-flash"), { once: true });
  }
```

`panToCommitHash` stays as it is. `layout` still comes from `layoutTimeline(data.graph, data.now)`; delete the `PX_PER_MINUTE_BASE` uses that remain (`visibleStartLayoutX`, `screenScale`).

Also delete `originPoint` handling: `data.originHash` and `data.ahead` stay in `RepoDetailData` (the view still fills them; removing them is a follow-up) but nothing draws the origin tick or the ahead edge any more.

- [ ] **Step 8: Add the mount test, then migrate the existing view tests**

Create `test/views/track-graph-mount.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { renderRepoDetail, type RepoDetailData } from "../../src/views/repo-detail-render";
import { commit, modelFor, talonShaped } from "../graph/track-fixtures";

const callbacks = { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c: string) => c };
function render(data: Partial<RepoDetailData> & Pick<RepoDetailData, "graph">): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  renderRepoDetail(container, { repoName: "r", repoPath: "/r", originHash: null, ahead: 0, fileTree: [], now: Date.parse("2026-09-30T00:00:00Z"), ...data }, callbacks);
  return container;
}
const talon = () => {
  const t = talonShaped();
  return modelFor(t.commits, t.localTips, t.remoteTips).graph;
};

describe("the tracks graph in the page", () => {
  it("draws one strand per name per track and one rail row per track", () => {
    const c = render({ graph: talon() });
    // main 2, jv 1, notify 1, newest 1, the alias pair 2, standings 1, tryout 1 (the stale stub is excluded)
    expect(c.querySelectorAll("path.cd-strand:not(.cd-strand-stale)")).toHaveLength(9);
    expect(c.querySelectorAll(".cd-rail-row")).toHaveLength(7);
  });

  it("draws the vertical newest-commit line and no sync bands, bubbles or view switch", () => {
    const c = render({ graph: talon() });
    expect(c.querySelector(".cd-newest-line")).not.toBeNull();
    for (const gone of [".cd-sync-zone", ".cd-capsule", ".cd-view-switch", ".cd-newest-local", ".cd-cluster-popup"]) {
      expect(c.querySelector(gone)).toBeNull();
    }
  });

  it("draws no commits at the whole-timeline zoom and shows the zoomed-out legend", () => {
    const c = render({ graph: talon() });
    expect(c.querySelectorAll("g.cd-tick")).toHaveLength(0);
    expect((c.querySelector(".cd-legend-out") as HTMLElement).hidden).toBe(false);
  });

  it("draws ticks once zoomed in on a short history and shows the zoomed-in legend", () => {
    const commits = [commit("c1", [], "2026-09-28T00:00:00Z"), commit("c2", ["c1"], "2026-09-29T00:00:00Z")];
    const tips = [{ name: "main", tipHash: "c2" }];
    const c = render({ graph: modelFor(commits, tips, tips).graph });
    expect(c.querySelectorAll("g.cd-tick")).toHaveLength(2);
    expect((c.querySelector(".cd-legend-in") as HTMLElement).hidden).toBe(false);
  });

  it("draws a one-commit repo without throwing and without NaN", () => {
    const commits = [commit("c1", [], "2026-09-29T00:00:00Z")];
    const tips = [{ name: "main", tipHash: "c1" }];
    const c = render({ graph: modelFor(commits, tips, tips).graph });
    expect(c.querySelector("svg")!.outerHTML).not.toContain("NaN");
  });

  it("draws a hand-built graph that carries no track model", () => {
    const c = render({
      graph: {
        lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
        commits: [{ hash: "a", message: "a", authorDate: "2026-09-28T00:00:00Z", lane: 0, x: 0, isMerge: false }],
      },
    });
    expect(c.querySelectorAll("path.cd-strand")).toHaveLength(1);
  });

  it("draws no GitHub strands and no newest line without a GitHub copy of the trunk", () => {
    const commits = [commit("c1", [], "2026-09-28T00:00:00Z"), commit("c2", ["c1"], "2026-09-29T00:00:00Z")];
    const c = render({ graph: modelFor(commits, [{ name: "main", tipHash: "c2" }], []).graph });
    expect(c.querySelector(".cd-strand-github")).toBeNull();
    expect(c.querySelector(".cd-newest-line")).toBeNull();
    expect(c.querySelector(".cd-legend")!.textContent).not.toMatch(/github/i);
  });
});
```

If the strand count disagrees, recount against the talon fixture's header comment and fix the test to the counted value rather than the other way round.

Now bring the existing view tests in line. Run `npx vitest run test/views` and handle every failure with this table. **Rule: a test is deleted only if its feature is in the "Removed" column; every other failing test is rewritten to assert the same behaviour against the new DOM.**

| Test file / block | Action |
|---|---|
| `repo-detail-render.test.ts`: header, flex-column layout, file loading/binary/stale/error, Start Claude Code + double-submit, file tree collapse, worktree rows/select/panel, GitHub sync indicator, `repoDetailRenderKey` tests, date-range filter tests, graph edge padding (rewrite to: first/last strand inset from the viewBox edge), drag-to-pan, wheel zoom/pan, zoom +/-/reset range tests, ruler/gridline/now/Start tests, svg sizing tests, off-screen nav arrows | **Keep.** Where a test counts `.cd-node`, count `g.cd-tick` after giving the test a zoomed-in window (small test graphs span days, so ticks are already visible by default) |
| "renders the header, one SVG node per commit, the origin tick, and the file tree" | **Rewrite**: one `path.cd-strand`, no `.cd-origin-tick` |
| tooltip tests (hover the node circle, positions against the container, no native `<title>`) | **Rewrite** onto `g.cd-tick .cd-tick-hit`; the same three properties |
| "labels each commit with a truncated message...", "hides a commit's message/meta labels...", "truncates a long commit message...", "wraps a long commit message..." | **Removed** (commit labels are gone; the tick tooltip carries date, hash, message, author) |
| "draws a branch-point edge...", "draws a merge-back edge as a curved path too", "branch/merge curve smoothness", "edges persist when one endpoint is off-screen" | **Removed** (S-curves and clustered edges); connector landing x is covered in `track-scene.test.ts` |
| "draws a dashed ahead segment from the origin marker..." | **Removed** (origin tick and ahead edge replaced by the vertical line) |
| "renders a diamond (rect), not a circle, for the commit that is a worktree's current tip" | **Rewrite**: `g.cd-tick .cd-tick-worktree` exists for that commit |
| "adds a worktree glyph to the legend for a branch with a secondary worktree..." | **Rewrite** onto `.cd-rail-worktree` |
| worktree click jumps / `scrollToHash` / missing tip | **Keep**, assert the visible range narrowed and `g.cd-tick[data-hash]` exists / flashes (`cd-tick-flash`) |
| "renders close-together commits as one bubble...", "zooming in dissolves the bubble", "reset returns to the full-history bubble view" | **Rewrite** as ticks: none at full-history zoom on a long history, appear after zooming in, gone after Reset |
| "marks a merge commit's node distinctly" | **Removed** (merge commits are ticks; the merge is the connector) |
| "GitHub status rendering" (CI glyphs, PR pill, none when absent) | **Keep**, selectors `.cd-node-ci` / `.cd-node-pr` are unchanged |
| "GitHub status on a capsule" | **Removed** (capsules) |
| "branch legend: one legend entry per lane" | **Removed** (rail is the only list, now covered by `track-rail.test.ts`) |
| "jumpToCommitHash": "narrows until the target's own cluster has dissolved to a dot", "1-second-apart burst" | **Rewrite**: after the jump `pxPerDay >= 60` (assert via a tick present for the hash) and the range is centred on the commit |
| "jumpToCommitHash: lands within the filter bounds", "no neighbors falls back to minimum range, no NaN" | **Keep** |
| "cluster popup" block | **Removed** |
| `branch-attention.test.ts`: banner tests (`describe("attention banner above the graph")`) | **Keep**; the "Not merged into ..." line now says `main` |
| `branch-attention.test.ts`: rail row status pills, amber/red bar, "keeps the rail wide enough for the longest status line", "which main 'not merged' means in each view" | **Removed** (the rail shows names and where they exist; the banner is the summary of unmerged/unpublished) |
| `merge-into-branch.test.ts` | **Rewrite**: the route sentences move to the hover text of the merge connector (`path.cd-connector-hit` mouseenter shows the `describeMergeRoute` text) and the `laneMergeSentence` rail text; the "falls back to the main commit when the merge into the other branch is not drawn" case becomes a `build-tracks` assertion that `mergeHash` is the lane's `mergeCommitHash` |
| `commit-authors.test.ts`: hover text names the author, author filter list/hidden/fade | **Keep/Rewrite**: hover text via the tick tooltip; fade checks `g.cd-tick.cd-dimmed`. Cluster-bubble and cluster-popup tests are **Removed** |
| `compaction.test.ts`: ResizeObserver tests | **Keep**; "squeezes rows together, never closer than a readable gap" and "does not squeeze rows that already fit" **Rewrite** against `rowScale` (row pitch between two `.cd-track-hit` rects never drops below 80% of 50px) |
| `timeline-today.test.ts`, `graph-filter.test.ts` | **Keep** |
| ported from the deleted `branch-rail.test.ts` | Row per track, level with it, long names shortened with full tooltip, rail painted on top, no rail for an empty graph, connector lights on row hover, keyboard-operable merged rows, no button when nowhere to go: all in `track-rail.test.ts` already. Any case not covered there (rail clear of the graph: the first strand starts right of `railWidth`; no floating name pills) goes into `track-graph-mount.test.ts` |

Remove `trunkLabel: "..."` from the graph literals in the test files that set it (`merge-into-branch`, `branch-attention`), because the field no longer exists on `CommitGraph`.

- [ ] **Step 9: Verify, then commit once**

Run: `npm test && npx tsc --noEmit && npm run build`
Expected: all green; the build succeeds. If a rewritten test is red, fix the code or the test so it asserts the same behaviour; do not delete a test that is not in the "Removed" column.

```bash
git add -A src test
git commit -m "$(cat <<'EOF'
feat: draw the commit graph as sync tracks; remove bubbles, sync bands and the view switch

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
EOF
)"
```

(`git add -A src test` is allowed here because this one change both adds and deletes many files; run `git status` first and confirm nothing outside `src/` and `test/` is staged, and that `HANDOFF.md` is not.)

---

### Task 9: Styles cleanup and reduced motion

**Files:**
- Modify: `styles.css`
- Test: `test/views/styles-contract.test.ts` (new)

**Interfaces:** none. Pure CSS; the tests read `styles.css` as text so a dead rule that comes back, or a missing rule for a class the drawers emit, is caught. They cannot judge how it looks.

- [ ] **Step 1: Write the failing test**

Create `test/views/styles-contract.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const css = readFileSync(resolve(__dirname, "../../styles.css"), "utf8");

describe("styles.css", () => {
  it("no longer styles the removed graph pieces", () => {
    for (const dead of [
      ".cd-sync-", ".cd-side-", ".cd-capsule", ".cd-newest-local", ".cd-cluster-popup", ".cd-view-switch",
      ".cd-edge", ".cd-branch-edge", ".cd-merge-edge", ".cd-merge-marker", ".cd-flag-leader", ".cd-flag-offscreen",
      ".cd-origin-tick", ".cd-ahead-edge", ".cd-rail-sync", ".cd-rail-stripe", ".cd-rail-flag", ".cd-node-message", ".cd-node-meta",
    ]) {
      expect(css, dead).not.toContain(dead);
    }
  });

  it("styles every class the track drawers emit", () => {
    for (const live of [
      "cd-strand", "cd-strand-machine", "cd-connector", "cd-connector-hit", "cd-tick", "cd-tick-attach", "cd-tick-hit",
      "cd-tick-flash", "cd-tick-focus", "cd-newest-line", "cd-newest-label", "cd-hairline", "cd-track-hit",
      "cd-rail-note", "cd-legend", "cd-lane-7",
    ]) {
      expect(css, live).toContain(live);
    }
  });

  it("only animates the tick flash when motion is allowed", () => {
    const flash = css.slice(css.indexOf(".cd-tick-flash"));
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\)[\s\S]*cd-tick-flash/);
    expect(flash.length).toBeGreaterThan(0);
  });

  it("keeps the attention banner styles", () => {
    expect(css).toContain(".cd-attention-");
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run test/views/styles-contract.test.ts`
Expected: FAIL: dead selectors still present; `cd-tick-flash` and `cd-tick-focus` missing.

- [ ] **Step 3: Edit `styles.css`**

Delete these rule groups (search by selector; delete the whole rule and its comment):
`.cd-view-switch*`; `.cd-graph-svg .cd-node.cd-side-*` and `.cd-capsule.cd-side-*`; `.cd-node-jump-flash`; `.cd-cluster-popup*`; `.cd-node.cd-dimmed, .cd-capsule.cd-dimmed`; the whole `.cd-node` / `.cd-edge` / `.cd-lane-N` fill-stroke blocks and the `.cd-capsule*` blocks; `.cd-branch-edge`, `.cd-merge-edge` and `.cd-connector-focus` for them (the new `.cd-connector.cd-connector-focus` stays); `.cd-node-merge`; `.cd-ahead-edge`; `.cd-origin-tick`; `.cd-rail-stripe-*`, `.cd-rail-flag*`, `text.cd-rail-flag`, `.cd-rail-row-attention`; `.cd-rail-more*`; `.cd-merge-marker*`, `.cd-merge-check`; `.cd-newest-local*`; `.cd-rail-worktree` stays; `text.cd-rail-sync*`; `line.cd-flag-leader*`; `.cd-flag-offscreen*`; `.cd-sync-*` and the sync-hatch/quiet/held rules; `.cd-node-message`, `.cd-node-meta`, `.cd-capsule-label`, `.cd-capsule-worktree-marker`. Keep `.cd-node-ci` and `.cd-node-pr` (the new ticks reuse them) and every `.cd-attention-*` rule. The old `.cd-rail-dot.cd-lane-N` fill rules are superseded by the Task 6 rule; delete them. `.cd-rail-name` base rule stays.

Append:

```css
/* Jump flash and keyboard focus on a tick. The flash only animates when motion is allowed;
   with reduced motion the tick just shows the focus outline. */
.cd-graph-svg g.cd-tick.cd-tick-flash rect.cd-tick-hit { stroke: var(--interactive-accent); stroke-width: 2; }
@media (prefers-reduced-motion: no-preference) {
  .cd-graph-svg g.cd-tick.cd-tick-flash rect.cd-tick-hit { animation: cd-tick-pulse 0.9s ease-out 1; }
  @keyframes cd-tick-pulse {
    from { stroke-width: 6; stroke-opacity: 1; }
    to { stroke-width: 2; stroke-opacity: 0.6; }
  }
}
.cd-graph-svg g.cd-tick.cd-tick-focus rect.cd-tick-hit { stroke: var(--interactive-accent); stroke-width: 2; }
.cd-graph-canvas:focus-visible { outline: 2px solid var(--interactive-accent); outline-offset: -2px; }
```

- [ ] **Step 4: Run to verify pass, suite, build, commit**

Run: `npx vitest run test/views/styles-contract.test.ts && npm test && npx tsc --noEmit && npm run build`
Expected: green.

```bash
git add styles.css test/views/styles-contract.test.ts
git commit -m "$(cat <<'EOF'
style: drop the old graph rules, add tick focus/flash with reduced-motion guard

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
EOF
)"
```

**Merge group C done here.** Merge back, `npm test`, `npm run build`, then **stop and ask the user for a screenshot** of talon-hub in Obsidian after reloading the plugin: this is the first time pixels change. Look at: strand positions, pinch look, connector corners, rail width, legend wrap, the vertical line label. Fix spacing constants (`STRAND_OFFSET_PX`, `TOP_MARGIN_PX`, rail widths, tick sizes) from what the screenshot shows, not from guesses; keep tick sizes at or above 15/22px.

---

### Task 10: Keyboard operation

**Files:**
- Create: `src/graph/track-nav.ts`
- Modify: `src/views/repo-detail-render.ts` (key handler on the graph canvas, focus state, focus class on the focused tick)
- Test: `test/graph/track-nav.test.ts`, `test/views/track-keyboard.test.ts`

**Interfaces:**
- Consumes: `TrackModel`, `CommitGraph`.
- Produces: `type NavKey = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown"`, `interface NavFocus { laneIndex: number; hash: string | null }`, `stepFocus(model: TrackModel, graph: CommitGraph, focus: NavFocus | null, key: NavKey): NavFocus | null`.

Rules: Left/Right step to the previous/next commit on the focused track, oldest to newest; from no focus they land on the trunk's newest (Left) or oldest (Right) commit. Up/Down move to the row above/below in `model.rowOrder` and land on the commit nearest in time to the current one (or `hash: null` when that track has no commits of its own: a stub). `+`/`=` and `-` zoom (reuse `zoomByFactor`). The focusable element is the graph canvas.

- [ ] **Step 1: Write the failing tests**

Create `test/graph/track-nav.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { stepFocus } from "../../src/graph/track-nav";
import { commit, modelFor, trackNamed } from "./track-fixtures";

const commits = [
  commit("c1", [], "2026-01-01T00:00:00Z"),
  commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
  commit("f1", ["c2"], "2026-01-02T12:00:00Z"),
  commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
  commit("old", ["c1"], "2026-01-01T06:00:00Z"),
];
const tips = [
  { name: "main", tipHash: "c3" },
  { name: "f", tipHash: "f1" },
  { name: "pointer", tipHash: "c1" },
];
const { graph, model } = modelFor(commits, tips, tips);
const trunk = trackNamed(model, "main")!.laneIndex;
const f = trackNamed(model, "f")!.laneIndex;

describe("stepFocus", () => {
  it("starts on the trunk's newest commit with Left and its oldest with Right", () => {
    expect(stepFocus(model, graph, null, "ArrowLeft")).toEqual({ laneIndex: trunk, hash: "c3" });
    expect(stepFocus(model, graph, null, "ArrowRight")).toEqual({ laneIndex: trunk, hash: "c1" });
  });

  it("steps along the focused track and stops at its ends", () => {
    expect(stepFocus(model, graph, { laneIndex: trunk, hash: "c1" }, "ArrowRight")).toEqual({ laneIndex: trunk, hash: "c2" });
    expect(stepFocus(model, graph, { laneIndex: trunk, hash: "c3" }, "ArrowRight")).toEqual({ laneIndex: trunk, hash: "c3" });
    expect(stepFocus(model, graph, { laneIndex: trunk, hash: "c1" }, "ArrowLeft")).toEqual({ laneIndex: trunk, hash: "c1" });
  });

  it("moves down a row to the commit nearest in time, and back up", () => {
    const down = stepFocus(model, graph, { laneIndex: trunk, hash: "c2" }, "ArrowDown")!;
    expect(model.rowOrder.indexOf(down.laneIndex)).toBe(model.rowOrder.indexOf(trunk) + 1);
    const back = stepFocus(model, graph, down, "ArrowUp")!;
    expect(back.laneIndex).toBe(trunk);
  });

  it("lands on a stub with no commit", () => {
    const pointer = trackNamed(model, "pointer")!.laneIndex;
    const result = stepFocus(model, graph, { laneIndex: trunk, hash: "c1" }, "ArrowDown");
    const rows = model.rowOrder;
    const target = rows[rows.indexOf(trunk) + 1];
    expect(result!.laneIndex).toBe(target);
    if (target === pointer) expect(result!.hash).toBeNull();
  });

  it("stays put at the top and bottom row", () => {
    expect(stepFocus(model, graph, { laneIndex: trunk, hash: "c2" }, "ArrowUp")).toEqual({ laneIndex: trunk, hash: "c2" });
    const last = model.rowOrder[model.rowOrder.length - 1];
    expect(stepFocus(model, graph, { laneIndex: last, hash: null }, "ArrowDown")).toEqual({ laneIndex: last, hash: null });
  });

  it("returns null for an empty model", () => {
    expect(stepFocus({ tracks: [], rowOrder: [], hasGithub: false }, { lanes: [], commits: [] }, null, "ArrowLeft")).toBeNull();
  });
});
```

Create `test/views/track-keyboard.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import { commit, modelFor } from "../graph/track-fixtures";

function mount() {
  const commits = [
    commit("c1", [], "2026-09-27T00:00:00Z"),
    commit("c2", ["c1"], "2026-09-28T00:00:00Z"),
    commit("c3", ["c2"], "2026-09-29T00:00:00Z"),
  ];
  const tips = [{ name: "main", tipHash: "c3" }];
  const container = document.createElement("div");
  document.body.appendChild(container);
  renderRepoDetail(
    container,
    { repoName: "r", repoPath: "/r", graph: modelFor(commits, tips, tips).graph, originHash: null, ahead: 0, fileTree: [], now: Date.parse("2026-09-30T00:00:00Z") },
    { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
  );
  return container;
}
const press = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));

describe("graph keyboard", () => {
  it("the graph canvas is focusable and named", () => {
    const canvas = mount().querySelector(".cd-graph-canvas")!;
    expect(canvas.getAttribute("tabindex")).toBe("0");
    expect(canvas.getAttribute("aria-label")).toMatch(/commit graph/i);
  });

  it("arrow keys step through commits and mark the focused tick", () => {
    const c = mount();
    const canvas = c.querySelector(".cd-graph-canvas")!;
    press(canvas, "ArrowLeft");
    expect(c.querySelector("g.cd-tick-focus")!.getAttribute("data-hash")).toBe("c3");
    press(canvas, "ArrowLeft");
    expect(c.querySelector("g.cd-tick-focus")!.getAttribute("data-hash")).toBe("c2");
  });

  it("+ and - zoom the visible range", () => {
    const c = mount();
    const canvas = c.querySelector(".cd-graph-canvas")!;
    const before = c.querySelector("svg")!.getAttribute("viewBox");
    press(canvas, "+");
    expect(c.querySelector("g.cd-tick")).not.toBeNull();
    press(canvas, "-");
    expect(c.querySelector("svg")!.getAttribute("viewBox")).toBe(before);
  });

  it("ignores keys it does not own", () => {
    const c = mount();
    press(c.querySelector(".cd-graph-canvas")!, "a");
    expect(c.querySelector("g.cd-tick-focus")).toBeNull();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run test/graph/track-nav.test.ts test/views/track-keyboard.test.ts`
Expected: FAIL: `track-nav` does not exist; the canvas has no `tabindex`.

- [ ] **Step 3: Implement `track-nav.ts`**

Create `src/graph/track-nav.ts`:

```ts
import type { CommitGraph, TrackModel } from "../types";

export type NavKey = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown";
export interface NavFocus {
  laneIndex: number;
  /** null when the focused track has no commits of its own (a stub). */
  hash: string | null;
}

/** Where a keypress moves the keyboard focus. Left/Right step along a track, Up/Down switch track. */
export function stepFocus(model: TrackModel, graph: CommitGraph, focus: NavFocus | null, key: NavKey): NavFocus | null {
  if (model.rowOrder.length === 0) return null;
  const byLane = new Map(model.tracks.map((t) => [t.laneIndex, t]));
  const dateOf = new Map(graph.commits.map((c) => [c.hash, Date.parse(c.authorDate)]));

  if (!focus) {
    const trunk = byLane.get(model.rowOrder[0]);
    if (!trunk || trunk.ticks.length === 0) return { laneIndex: model.rowOrder[0], hash: null };
    return { laneIndex: trunk.laneIndex, hash: key === "ArrowLeft" ? trunk.ticks[trunk.ticks.length - 1] : trunk.ticks[0] };
  }

  const track = byLane.get(focus.laneIndex);
  if (!track) return focus;

  if (key === "ArrowLeft" || key === "ArrowRight") {
    if (track.ticks.length === 0) return focus;
    const at = focus.hash ? track.ticks.indexOf(focus.hash) : -1;
    const next = key === "ArrowRight" ? Math.min(at + 1, track.ticks.length - 1) : Math.max(at < 0 ? track.ticks.length - 1 : at - 1, 0);
    return { laneIndex: track.laneIndex, hash: track.ticks[next] };
  }

  const row = model.rowOrder.indexOf(focus.laneIndex);
  const targetRow = key === "ArrowDown" ? Math.min(row + 1, model.rowOrder.length - 1) : Math.max(row - 1, 0);
  if (targetRow === row) return focus;
  const target = byLane.get(model.rowOrder[targetRow]);
  if (!target) return focus;
  if (target.ticks.length === 0) return { laneIndex: target.laneIndex, hash: null };
  const here = focus.hash ? (dateOf.get(focus.hash) ?? 0) : 0;
  const nearest = target.ticks.reduce((best, hash) =>
    Math.abs((dateOf.get(hash) ?? 0) - here) < Math.abs((dateOf.get(best) ?? 0) - here) ? hash : best
  );
  return { laneIndex: target.laneIndex, hash: nearest };
}
```

- [ ] **Step 4: Wire it into the renderer**

In `src/views/repo-detail-render.ts`: import `stepFocus` and `type NavFocus`/`NavKey`. After `graphCanvas` is created, add:

```ts
  graphCanvas.tabIndex = 0;
  graphCanvas.setAttribute("role", "application");
  graphCanvas.setAttribute("aria-label", "Commit graph. Arrow keys move between commits and branches, plus and minus zoom.");
  let keyboardFocus: NavFocus | null = null;
  graphCanvas.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoomByFactor(1 - ZOOM_STEP_FACTOR);
      return;
    }
    if (event.key === "-") {
      event.preventDefault();
      zoomByFactor(1 + ZOOM_STEP_FACTOR);
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const next = stepFocus(model, data.graph, keyboardFocus, event.key as NavKey);
    if (!next) return;
    keyboardFocus = next;
    if (next.hash) {
      const ms = Date.parse(graphCommitsByHash.get(next.hash)?.authorDate ?? "");
      if (Number.isFinite(ms) && (ms < visibleStartMs || ms > visibleEndMs)) panToCommitHash(next.hash);
      else renderGraphContent();
    } else renderGraphContent();
  });
```

At the end of `renderGraphContent`, after `drawTrackRail(...)`, mark the focused tick and say what it is for screen readers:

```ts
    if (keyboardFocus?.hash) {
      const tick = svg.querySelector(`g.cd-tick[data-hash="${keyboardFocus.hash}"]`);
      tick?.classList.add("cd-tick-focus");
      graphCanvas.setAttribute("aria-description", tick ? tickText(keyboardFocus.hash) : "");
    }
```

Note for the `+` test: at 3 days the ticks are already visible by default; pressing `+` zooms in (narrower range, same ticks), `-` restores the original range, so the viewBox width is unchanged. If `zoomByFactor(1 - 0.2)` then `(1 + 0.2)` does not return exactly to the start because of the clamp, assert on the visible range through the first date label instead; do not weaken the test to "does not throw".

- [ ] **Step 5: Run to verify pass, suite, types, build, commit**

Run: `npx vitest run test/graph/track-nav.test.ts test/views/track-keyboard.test.ts && npm test && npx tsc --noEmit && npm run build`
Expected: green.

```bash
git add src/graph/track-nav.ts src/views/repo-detail-render.ts test/graph/track-nav.test.ts test/views/track-keyboard.test.ts
git commit -m "$(cat <<'EOF'
feat: keyboard operation for the track graph (arrows, +/-, focus ring)

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 11: Real-repo check and handoff to the user's screenshot

**Files:**
- Create then delete: `test/diag.test.ts` (throwaway; **never committed**)

**Interfaces:** none produced. This task verifies the model against plain git on real repositories, read-only.

- [ ] **Step 1: Write the throwaway diagnostic**

Create `test/diag.test.ts`:

```ts
import { it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { getCommitLog, getBranchTips, getRemoteBranchTips, getReachableHashes, pickTrunkBranch } from "../src/scanner/git-log";
import { buildGraphForView, hasRemoteTrunk } from "../src/graph/graph-view";

const REPOS = ["/Users/josiahcrouch/dev/Coding/talon-hub", "/Users/josiahcrouch/dev/Coding/obsidian-coding-dashboard"];

for (const repo of REPOS) {
  it(`track model matches git for ${repo}`, async () => {
    const commits = await getCommitLog(repo);
    const localTips = await getBranchTips(repo);
    const remoteTips = await getRemoteBranchTips(repo);
    const trunkName = pickTrunkBranch(localTips);
    const remote = hasRemoteTrunk(remoteTips, trunkName);
    const [localReach, remoteReach] = remote
      ? await Promise.all([getReachableHashes(repo, localTips.map((t) => t.tipHash)), getReachableHashes(repo, remoteTips.map((t) => t.tipHash))])
      : [undefined, undefined];
    const graph = buildGraphForView({ commits, localTips, remoteTips, trunkName, localReach, remoteReach });
    const model = graph.tracks!;

    // Name facts: a strand exists on a side iff plain git lists that branch name there.
    const gitLocal = execFileSync("git", ["-C", repo, "for-each-ref", "--format=%(refname:short)", "refs/heads"]).toString().split("\n").filter(Boolean);
    const gitRemote = execFileSync("git", ["-C", repo, "for-each-ref", "--format=%(refname:short)", "refs/remotes/origin"]).toString().split("\n").filter(Boolean).map((n) => n.replace(/^origin\//, "")).filter((n) => n !== "HEAD");
    const machineNames = new Set(model.tracks.flatMap((t) => t.strands.filter((s) => s.side === "machine").map((s) => s.name)));
    const githubNames = new Set(model.tracks.flatMap((t) => t.strands.filter((s) => s.side === "github").map((s) => s.name)));
    expect([...machineNames].sort()).toEqual([...gitLocal].sort());
    if (remote) expect([...githubNames].sort()).toEqual([...gitRemote].sort());

    // Newest commit on the machine: newest author date among commits reachable from local refs.
    const newestByGit = execFileSync("git", ["-C", repo, "log", "--branches", "-1", "--format=%H", "--author-date-order"]).toString().trim();
    console.log(JSON.stringify({
      repo,
      trunkName,
      remote,
      tracks: model.tracks.length,
      stubs: model.tracks.filter((t) => t.stub).length,
      pairs: model.tracks.filter((t) => t.strands.map((s) => s.name).length === 2 && new Set(t.strands.map((s) => s.name)).size === 2).map((t) => t.strands.map((s) => s.name)),
      rowOrder: model.rowOrder.map((i) => model.tracks.find((t) => t.laneIndex === i)!.strands[0].name),
      newestLocalHash: model.newestLocalHash,
      newestByGit,
      githubNewestHash: model.githubNewestHash,
      sides: graph.commits.reduce<Record<string, number>>((n, c) => ({ ...n, [c.side ?? "none"]: (n[c.side ?? "none"] ?? 0) + 1 }), {}),
    }, null, 2));
    expect(model.rowOrder[0]).toBe(0);
    expect(model.tracks.every((t) => t.strands.length >= 1 && t.strands.length <= 2)).toBe(true);
  }, 60_000);
}
```

(`--author-date-order` makes `git log -1` pick the newest author date among all local branches. `newestByGit` is a cross-check printed next to the model's value, not an `expect`, because an equal author date can make git pick a different one of two commits.)

- [ ] **Step 2: Run it and compare with the verified facts**

Run: `npx vitest run test/diag.test.ts`
Expected: both repos pass the name checks. For talon-hub compare the printed values with the spec's "Verified facts": 7 tracks, 2 stubs, one pair `[feature/physical-expiry-tracking, merge/all-features-into-physicals]`, `newestLocalHash` starting `8664f31`, `githubNewestHash` starting `3fb5ca8`, 114 commits with side `github`, 0 `local`, 592 `shared`, `rowOrder` starting `main`. The second repo (this one) has no GitHub remote: `remote: false`, only machine strands, no `githubNewestHash`. Any disagreement is a bug in the model or a changed repo; look at it before touching tests. Do not run any git command that writes, and do not touch the talon-hub worktrees.

- [ ] **Step 3: Delete the diagnostic and rebuild**

```bash
rm test/diag.test.ts
git status --short   # must show nothing for test/diag.test.ts
npm test && npx tsc --noEmit && npm run build
```

Expected: green; `git status` shows no `diag.test.ts`.

- [ ] **Step 4: Ask the user for the final screenshot**

Say, in caveman style: rebuilt; reload plugin in Obsidian; open talon-hub; need screenshot zoomed out and one zoomed in (a stretch around Sep 3 shows the alias pair, the merge ticks and the vertical line). Name what to look at: strand positions and dashes, pinch near attach points, stub row spacing, rail width and the "name only on…" lines, legend wrap, tick size (15px/22px must not read as too small), the vertical line label at "your newest commit · Sep 3". Do not claim visual correctness.

- [ ] **Step 5: Merge group D back and record follow-ups**

`ExitWorktree keep`, `git merge --no-ff <branch>`, remove the worktree and branch, `npm test`, `npm run build`. Then write nothing new to the spec; list these follow-ups for the user in the final message, as they are outside this plan: uncommitted-worktree marks, `RepoDetailData.originHash`/`ahead` now unused by the drawing, `CommitGraph.branchTags` kept per spec but unused by the new renderer, a branch deleted on GitHub reading as "never pushed" (needs `git branch -vv` "gone").

---

## Self-review (run against the spec)

**Spec coverage**

| Spec section | Task |
|---|---|
| Time axis, pan/zoom/brush kept | Task 8 (kept code listed) |
| Tracks, trunk top, row order, variable row height | Task 1 (`orderRows`), Task 4 (heights) |
| Strands: top GitHub solid / bottom machine dashed; end where the name ends | Tasks 1, 4, 5 (CSS dash) |
| Colour by name slot; alias pair two colours | Tasks 1, 2 |
| Pinch (9px, clip 3px, 18px join) | Tasks 3, 4, 5 |
| Connectors, rounded, exact x, solid | Tasks 3, 4, 5 |
| Commits as ticks, fade 30-60, sizes 15/22, up/down/dashed down | Tasks 3, 4, 5 |
| Stubs (14px, own row) | Tasks 1, 4 |
| Alias pairs + stale local stub | Tasks 2, 4 |
| Merge points, `describeMergeRoute` as connector hover, GitHub-only merge carried by the top strand | Tasks 1 (`runsOnTo`), 5, 6, 8 |
| Local vertical line (label, hover, hidden without GitHub) | Tasks 1, 4, 5 |
| Rail (names, notes) | Tasks 2, 6 |
| Hover table (tick, track zoomed out, stub, vertical line), hairline | Tasks 4, 5, 8 (`drawEnv`) |
| Keyboard (+/-, arrows, up/down, focus ring) | Task 10 |
| Legend (two groups, plain words) | Task 6 |
| Removed / kept table | Task 8 (deletions), Task 9 (CSS) |
| Data model rules 1-6 each with a test | Tasks 1, 2 |
| Components table | File Structure section |
| Reduced motion, theme tokens, no native dialogs, read-only | Global Constraints; Tasks 3, 5, 9 |
| Performance (no per-commit work zoomed out; render key) | Task 4 test, Task 7 note |
| Testing: per-rule tests, talon-shaped fixture, happy-dom renderer tests, real-repo diag deleted before commit | Tasks 1-2, 4-6, 8, 11 |
| Phasing 1-4 | Groups A (1), B+C (2-3), D (4) |
| Edge cases: >7 colours repeat (existing `colorSlot`), diverged, no remote, detached worktrees not drawn, squash not detected | Task 1 (diverged), Task 5/6/8 (no remote); the rest unchanged by design |

Gaps found while checking: the spec's "Tick stub hover: which commit it points to and what that means for the name" is covered by `rowText` for stub rows in Task 8 (text names the commit and says it has no commits of its own); it does not say "what that means for the name" beyond that, which matches the spec's own brevity. Rail attention pills and stripes are dropped (spec lists the rail as names + notes and keeps the banner as the summary); this is called out in Task 8's table and should be confirmed by the user in review.

**Type consistency**: `TrackStrand`, `Track`, `TrackModel` (Task 1) are used with the same field names in Tasks 2-8, 10. `buildTracks`, `trackNames`, `tracksFromGraph` (Tasks 1-2) are imported under those names in Tasks 4, 6, 8. Scene types (`Scene`, `SceneRow`, `SceneTick`, `SceneConnector`, `SceneStrand`, `SceneNewestLine`) are defined once in Task 4 and consumed unchanged in Tasks 5, 6, 8. `TrackDrawEnv`/`RailEnv` method names match between their definitions (Tasks 5, 6) and the `drawEnv` / `drawTrackRail` call in Task 8. `pinchZones`/`PinchZone` fields (`start`, `end`, `first`, `last`, `centers`) are the same in Tasks 3 and 4. `modelFor` (fixtures) changes its body in Task 7 and its signature in Task 8 (drops `view`); both edits are listed.

**Placeholders**: the only intentionally elided bodies are the verbatim moves in Task 6 Step 1 (`describeMergeRoute` body) and the verbatim-kept ruler/grid/now/Start/empty-state code in Task 8 Step 7, each marked as "copy unchanged, do not retype" with the source named. Everything else is written out.
