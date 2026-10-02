# Branch focus, tighter strands, and styled connectors Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the two strands closer, draw fork/merge connectors dashed/solid/mixed to match their branch, and add a "focus one branch" view started from a button on each rail row.

**Architecture:** Part A changes pure geometry/scene data (`STRAND_OFFSET_PX`, a `sides` + `machineShift` on each scene connector) and the SVG drawer. Part B adds a pure module `src/graph/track-focus.ts` (which lanes to show, which time range to fit), an optional `focusLane` input to `buildScene`, a rail focus button, and view state in `repo-detail-render.ts` (focus bar, `F`/`Esc`). The track model is not touched.

**Tech Stack:** TypeScript, SVG built with `document.createElementNS`, vitest + happy-dom, esbuild.

**Spec:** `docs/superpowers/specs/2026-10-02-branch-focus-and-connectors-design.md`

## Global Constraints

- Plugin is **read-only**: no git write commands from plugin code.
- No native `alert`/`confirm`/`prompt`. No async actions are added, so no loading states are needed.
- Tick sizes stay as they are: `TICK_HALF_PX = 14`, `ATTACH_TICK_HALF_PX = 18`, 1.5px / 3px, dash `3 3`. Do not change them.
- Clicking a rail row keeps calling `env.goTo` (pan to the merge). Focus has its own trigger.
- A strand is a branch NAME on that side; a tick is a COMMIT on that side. Do not change what either means.
- DOM contract that tests rely on stays: `rect.cd-track-hit[data-lane]`, `path.cd-connector.cd-connector-{fork|merge|stale}`, `path.cd-connector-hit`, `path.cd-strand.cd-strand-{github|machine}`, `g.cd-tick[data-hash]`, rail `g.cd-rail .cd-rail-row[data-branch]`.
- Use `style.setProperty("display", ...)`, never `style.display`, on SVG nodes (happy-dom).
- Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. `git add` files individually.
- Per the user's global rule each Part runs in its own isolated worktree and is merged `--no-ff` to `main`, then the worktree and branch are removed and `npm run build` is run on `main`.

## Review Focus

- A branch with strands on both sides but only the machine strand reaching the merge end: the merge connector must be machine-only (dashed), not "both". (Task 2)
- A connector on a repo with no GitHub at all: all strands are machine, so connectors are dashed like their strands. (Task 2)
- Focusing a branch with no commits of its own (a stub): no range, so focus must not start and nothing throws. (Task 5, 9)
- Focusing a one-commit branch: the range must not collapse to zero width. (Task 5)
- A branch whose fork or merge commit is not in the log: focus still shows the branch, with no anchor row. (Task 5, 6)
- Pressing `F` with nothing selected, or `Esc` when not focused, does nothing. (Task 9)
- The rail focus button must not also trigger `goTo`. (Task 8)
- Leaving focus restores the previous pan/zoom exactly. (Task 9)

---

# Part A: strand gap and connector styles (worktree `connector-styles`)

Start: `EnterWorktree` named `connector-styles`, then `ln -s ../../../node_modules node_modules`.

### Task 1: Tighter strands

**Files:**
- Modify: `src/graph/track-geometry.ts:3`
- Test: `test/graph/track-geometry.test.ts`, `test/graph/track-scene.test.ts` (fix expectations that hard-code the old offset, if any fail)

**Interfaces:**
- Produces: `STRAND_OFFSET_PX = 2`. Strands are `2 * STRAND_OFFSET_PX = 4px` apart. `PINCH_HALF_PX` (9) and `PINCH_HOLE_PX` (3) are x-distances and are deliberately unchanged.

- [ ] **Step 1: Write the failing test** (append to `test/graph/track-scene.test.ts`, inside a new `describe`; reuse the file's `sceneFor` and `mergedFixture`)

```ts
import { STRAND_OFFSET_PX } from "../../src/graph/track-geometry";

describe("strand gap", () => {
  it("keeps the GitHub and machine strands 4px apart, centred on the row", () => {
    const { scene } = sceneFor(mergedFixture());
    const row = scene.rows[0];
    const github = row.strands.find((s) => s.side === "github")!;
    const machine = row.strands.find((s) => s.side === "machine")!;
    expect(STRAND_OFFSET_PX).toBe(2);
    expect(machine.y - github.y).toBe(4);
    expect((machine.y + github.y) / 2).toBe(row.y);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run test/graph/track-scene.test.ts -t "strand gap"`
Expected: FAIL (`expected 4 to be 2`).

- [ ] **Step 3: Change the constant** in `src/graph/track-geometry.ts`

```ts
export const STRAND_OFFSET_PX = 2; // the GitHub strand sits this far above the row centre, the machine strand this far below
```

- [ ] **Step 4: Run the whole suite and fix only expectations that named the old offset**

Run: `npm test`
Expected: PASS. If a test fails because it hard-codes `y ± 4` or a sum derived from it, change that number to use `STRAND_OFFSET_PX` (import it). Do not loosen any other assertion.

- [ ] **Step 5: Commit**

```bash
git add src/graph/track-geometry.ts test/graph/track-scene.test.ts
git commit -m "feat: strands sit 4px apart instead of 8px"
```
(add any other test file you had to touch, by name)

### Task 2: Scene connectors know which sides they are on

**Files:**
- Modify: `src/graph/track-scene.ts` (`SceneConnector`, the connector loop at ~line 242)
- Test: `test/graph/track-scene.test.ts`

**Interfaces:**
- Consumes: `STRAND_OFFSET_PX`, `SceneRow.strands`.
- Produces:
  - `SceneConnector.sides: "github" | "machine" | "both"`
  - `SceneConnector.machineShift?: { dx: number; dy: number }`. Present only when `sides === "both"`. The drawer draws a second copy of `d`, translated by this, as the dashed machine half. `d` itself is then the GitHub half.
  - export `STRAND_GAP_PX = 2 * STRAND_OFFSET_PX` from `track-geometry.ts`.

Rules (the connector joins the strands that actually run to its end):
- fork: sides of all `row.strands`.
- merge: sides of the strands with `x1 >= longest.x1 - 0.5`.
- stale: `"machine"`.
- `both`: base path starts at the GitHub strand's y; the machine copy shifts by `dy = +gap` (machine is lower) and `dx` so the corners nest: fork going down `dx = -gap`, fork going up `dx = +gap`; merge going up `dx = +gap`, merge going down `dx = -gap`.
- `machine` only: base path starts at the machine strand's y. `github` only: at the GitHub strand's y. (A single strand: `row.strands[0].y` is already that, as the strands list holds GitHub first.)

- [ ] **Step 1: Write the failing tests** (append to `test/graph/track-scene.test.ts`; `mergedFixture()` has both sides everywhere)

```ts
describe("connector sides", () => {
  const connectorsOf = (f: ReturnType<typeof modelFor>) => sceneFor(f).scene.connectors;

  it("a branch on both sides gets a both connector with a shifted machine copy", () => {
    const fork = connectorsOf(mergedFixture()).find((c) => c.kind === "fork")!;
    expect(fork.sides).toBe("both");
    expect(fork.machineShift).toEqual({ dx: -4, dy: 4 }); // child row is below the trunk: nested, outer corner on the left
    const merge = connectorsOf(mergedFixture()).find((c) => c.kind === "merge")!;
    expect(merge.sides).toBe("both");
    expect(merge.machineShift).toEqual({ dx: 4, dy: 4 }); // lands on the trunk above: outer corner on the right
  });

  it("a branch only on your machine gets a machine connector with no shift", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("f1", ["c2"], "2026-01-02T12:00:00Z"),
    ];
    const main = [{ name: "main", tipHash: "c2" }];
    const fixture = modelFor(commits, [...main, { name: "f", tipHash: "f1" }], main);
    const fork = connectorsOf(fixture).find((c) => c.kind === "fork")!;
    expect(fork.sides).toBe("machine");
    expect(fork.machineShift).toBeUndefined();
  });

  it("a branch only on GitHub gets a github connector", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("f1", ["c2"], "2026-01-02T12:00:00Z"),
    ];
    const main = [{ name: "main", tipHash: "c2" }];
    const fixture = modelFor(commits, main, [...main, { name: "f", tipHash: "f1" }]);
    const fork = connectorsOf(fixture).find((c) => c.kind === "fork")!;
    expect(fork.sides).toBe("github");
  });

  it("with no GitHub at all every connector is machine", () => {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("f1", ["c2"], "2026-01-02T12:00:00Z"),
      commit("m3", ["c2", "f1"], "2026-01-03T00:00:00Z"),
    ];
    const tips = [{ name: "main", tipHash: "m3" }, { name: "f", tipHash: "f1" }];
    const connectors = connectorsOf(modelFor(commits, tips, []));
    expect(connectors.length).toBeGreaterThan(0);
    expect(connectors.every((c) => c.sides === "machine")).toBe(true);
  });

  it("a merge is machine-only when only the machine strand reaches its end", () => {
    // f is on both sides up to f1, then you add f2 locally and merge it into main locally.
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("f1", ["c2"], "2026-01-02T12:00:00Z"),
      commit("f2", ["f1"], "2026-01-03T00:00:00Z"),
      commit("m3", ["c2", "f2"], "2026-01-04T00:00:00Z"),
    ];
    const fixture = modelFor(commits, [{ name: "main", tipHash: "m3" }, { name: "f", tipHash: "f2" }], [{ name: "main", tipHash: "c2" }, { name: "f", tipHash: "f1" }]);
    const merge = connectorsOf(fixture).find((c) => c.kind === "merge");
    if (merge) expect(merge.sides).toBe("machine");
  });
});
```

(The last test is guarded with `if (merge)` only because the fixture's model may not attach a merge to `f`; if after Step 4 it never finds a merge, change the fixture until it does, so the assertion runs. Do not leave it vacuous.)

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run test/graph/track-scene.test.ts -t "connector sides"`
Expected: FAIL (`sides` undefined).

- [ ] **Step 3: Implement**

In `src/graph/track-geometry.ts` add under `STRAND_OFFSET_PX`:

```ts
export const STRAND_GAP_PX = 2 * STRAND_OFFSET_PX; // distance between a track's two strands
```

In `src/graph/track-scene.ts` import `STRAND_GAP_PX` from `./track-geometry`, then change the interface and the connector loop:

```ts
export type ConnectorSides = "github" | "machine" | "both";

export interface SceneConnector {
  kind: "fork" | "merge" | "stale";
  laneIndex: number;
  colorSlot: number;
  d: string;
  /** Which strands this connector speaks for: solid = GitHub, dashed = your machine, both = two parallel halves. */
  sides: ConnectorSides;
  /** `both` only: where the dashed copy of `d` sits relative to it. */
  machineShift?: { dx: number; dy: number };
}

function sidesOf(strands: SceneStrand[]): ConnectorSides {
  const github = strands.some((s) => s.side === "github");
  const machine = strands.some((s) => s.side === "machine");
  return github && machine ? "both" : machine ? "machine" : "github";
}
```

Replace the body of the `for (const row of rows)` connector loop (the part building `connectors`) with:

```ts
  const connectors: SceneConnector[] = [];
  for (const row of rows) {
    const track = trackByLane.get(row.laneIndex)!;
    const slot = row.strands[0]?.colorSlot ?? 0;

    const forkRow = rowByLane.get(laneOfHash(track.forkHash) ?? -1);
    const forkX = xOfHash(track.forkHash);
    if (forkRow && forkX !== undefined && forkRow.laneIndex !== row.laneIndex && row.strands.length > 0) {
      const sides = sidesOf(row.strands);
      const landingY = (row.strands.find((s) => s.side === "github") ?? row.strands[0]).y;
      const parentY = yAt(forkRow, forkX);
      connectors.push({
        kind: "fork",
        laneIndex: row.laneIndex,
        colorSlot: slot,
        d: forkPath(forkX, parentY, landingY, CORNER_RADIUS_PX),
        sides,
        ...(sides === "both" ? { machineShift: { dx: landingY > parentY ? -STRAND_GAP_PX : STRAND_GAP_PX, dy: STRAND_GAP_PX } } : {}),
      });
    }

    const mergeRow = rowByLane.get(laneOfHash(track.mergeHash) ?? -1);
    const mergeX = xOfHash(track.mergeHash);
    if (mergeRow && mergeX !== undefined && mergeRow.laneIndex !== row.laneIndex && row.strands.length > 0) {
      const longest = row.strands.reduce((a, b) => (b.x1 > a.x1 ? b : a));
      const reaching = row.strands.filter((s) => s.x1 >= longest.x1 - 0.5);
      const sides = sidesOf(reaching);
      const start = reaching.find((s) => s.side === "github") ?? reaching[0];
      const targetY = yAt(mergeRow, mergeX);
      connectors.push({
        kind: "merge",
        laneIndex: row.laneIndex,
        colorSlot: slot,
        d: mergePath(start.x1, start.y, mergeX, targetY, CORNER_RADIUS_PX),
        sides,
        ...(sides === "both" ? { machineShift: { dx: targetY >= start.y ? -STRAND_GAP_PX : STRAND_GAP_PX, dy: STRAND_GAP_PX } } : {}),
      });
    }

    if (row.staleStub) {
      const parentRow = rowByLane.get(laneOfHash(row.staleStub.hash) ?? -1);
      if (parentRow && parentRow.laneIndex !== row.laneIndex) {
        connectors.push({
          kind: "stale",
          laneIndex: row.laneIndex,
          colorSlot: row.staleStub.colorSlot,
          d: forkPath(row.staleStub.x0, yAt(parentRow, row.staleStub.x0), row.staleStub.y, CORNER_RADIUS_PX),
          sides: "machine",
        });
      }
    }
  }
```

Note the merge connector used to start at `longest` (x1 and y); `start` is a strand with the same `x1` (within 0.5px), so the path only changes by choosing the GitHub strand's y when both reach the end.

- [ ] **Step 4: Run tests**

Run: `npx vitest run test/graph/track-scene.test.ts`
Expected: PASS (including the old connector tests).

- [ ] **Step 5: Commit**

```bash
git add src/graph/track-geometry.ts src/graph/track-scene.ts test/graph/track-scene.test.ts
git commit -m "feat: scene connectors carry which sides they are on"
```

### Task 3: Draw connectors dashed / solid / mixed

**Files:**
- Modify: `src/views/track-graph-draw.ts` (connector loop, ~line 63), `styles.css` (~line 569)
- Test: `test/views/track-graph-draw.test.ts`

**Interfaces:**
- Consumes: `SceneConnector.sides`, `SceneConnector.machineShift`.
- Produces: class `cd-connector-machine` on a dashed connector path; class `cd-connector-github` on a solid one. A `both` connector draws two `path.cd-connector` elements: the first `cd-connector-github`, the second `cd-connector-machine` with `transform="translate(dx dy)"`. Only the first gets the merge hover hit path.

- [ ] **Step 1: Write the failing tests** (append to `test/views/track-graph-draw.test.ts`; its `fixture()` has both sides, `fixture({ remote: false })` is machine-only)

```ts
describe("connector styling", () => {
  it("a branch on both sides draws a solid half and a shifted dashed half", () => {
    const svg = draw(fixture().scene);
    const forks = [...svg.querySelectorAll("path.cd-connector-fork")];
    expect(forks).toHaveLength(2);
    expect(forks[0].classList.contains("cd-connector-github")).toBe(true);
    expect(forks[1].classList.contains("cd-connector-machine")).toBe(true);
    expect(forks[1].getAttribute("transform")).toMatch(/^translate\(/);
    expect(forks[1].getAttribute("d")).toBe(forks[0].getAttribute("d"));
  });

  it("a machine-only branch draws one dashed connector", () => {
    const svg = draw(fixture({ remote: false }).scene);
    const forks = [...svg.querySelectorAll("path.cd-connector-fork")];
    expect(forks).toHaveLength(1);
    expect(forks[0].classList.contains("cd-connector-machine")).toBe(true);
    expect(forks[0].hasAttribute("transform")).toBe(false);
  });

  it("only the first half of a merge carries the hover path", () => {
    const svg = draw(fixture().scene, env({ connectorText: (_lane, kind) => (kind === "merge" ? "merged" : undefined) }));
    expect(svg.querySelectorAll("path.cd-connector-hit")).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run test/views/track-graph-draw.test.ts -t "connector styling"`
Expected: FAIL.

- [ ] **Step 3: Implement** — replace the connector loop in `drawTrackScene`:

```ts
  for (const connector of scene.connectors) {
    const half = (side: "github" | "machine", transform?: string): SVGPathElement => {
      const path = svgEl(
        "path",
        { d: connector.d, "data-lane": connector.laneIndex, fill: "none", ...(transform ? { transform } : {}) },
        `cd-connector cd-connector-${connector.kind} cd-connector-${side} cd-lane-${connector.colorSlot}`
      );
      svg.appendChild(path);
      return path;
    };
    if (connector.sides === "both" && connector.machineShift) {
      half("github");
      half("machine", `translate(${connector.machineShift.dx} ${connector.machineShift.dy})`);
    } else {
      half(connector.sides === "machine" ? "machine" : "github");
    }
    const words = env.connectorText(connector.laneIndex, connector.kind);
    if (words) {
      const wide = svgEl("path", { d: connector.d, "data-lane": connector.laneIndex, fill: "none" }, "cd-connector-hit");
      hover(wide, env, () => words);
      svg.appendChild(wide);
    }
  }
```

`styles.css`, right after the `.cd-graph-svg path.cd-connector { ... }` rule block, add:

```css
/* Same rule as strands: dashes mean the branch name is on your machine. */
.cd-graph-svg path.cd-connector-machine { stroke-dasharray: 5 4; }
```

Check that the existing `cd-connector-focus` rule (`opacity: 1; stroke-width: 2.4`) still applies: `focusLane` toggles the class on `[data-lane].cd-connector`, which now matches both halves. Good.

- [ ] **Step 4: Run the suite**

Run: `npm test && npx tsc --noEmit`
Expected: PASS, no type errors (there is a `styles-contract` test; if it names required classes, add `cd-connector-machine` / `cd-connector-github` where it asks).

- [ ] **Step 5: Commit**

```bash
git add src/views/track-graph-draw.ts styles.css test/views/track-graph-draw.test.ts
git commit -m "feat: connectors are dashed, solid or mixed to match their branch"
```

### Task 4: Merge Part A

- [ ] **Step 1:** `ExitWorktree` with action `keep`, then on `main`: `git merge --no-ff worktree-connector-styles` (use the branch name the harness gave).
- [ ] **Step 2:** `rm .claude/worktrees/connector-styles/node_modules && git worktree remove .claude/worktrees/connector-styles && git branch -d worktree-connector-styles`
- [ ] **Step 3:** `npm test && npx tsc --noEmit && npm run build`. Expected: all pass, `main.js` rebuilt.
- [ ] **Step 4:** Ask the user to reload the plugin and send a screenshot of talon-hub (zoomed in) before starting Part B, since the gap size of 2px is a guess. Part B does not depend on the answer; continue unless they ask for a change.

---

# Part B: branch focus (worktree `branch-focus`)

Start: `EnterWorktree` named `branch-focus`, then `ln -s ../../../node_modules node_modules`.

### Task 5: Which rows and which time range a focus shows

**Files:**
- Create: `src/graph/track-focus.ts`
- Test: `test/graph/track-focus.test.ts`

**Interfaces:**
- Produces:
  - `FOCUS_ROW_PX = 150`, `DIM_ROW_PX = 30`, `FOCUS_NOTE_PX = 20`
  - `focusLanes(graph: CommitGraph, model: TrackModel, laneIndex: number): number[]`: lanes to draw, in `model.rowOrder` order: the focused lane plus the lanes holding its fork and merge commits. `[]` if the lane is not a track.
  - `focusRange(graph: CommitGraph, model: TrackModel, laneIndex: number): { startMs: number; endMs: number } | null`: fork, merge, ticks and strand tips (and strand starts), padded 4% each side; at least one day wide; `null` if no dated commit.
  - `focusRowsHeight(graph, model, laneIndex): number`: sum of the visible row heights plus `FOCUS_NOTE_PX` when some rows are hidden.

- [ ] **Step 1: Write the failing tests** (`test/graph/track-focus.test.ts`)

```ts
import { describe, it, expect } from "vitest";
import { focusLanes, focusRange, focusRowsHeight, FOCUS_ROW_PX, DIM_ROW_PX, FOCUS_NOTE_PX } from "../../src/graph/track-focus";
import { commit, modelFor } from "./track-fixtures";

const DAY = 86_400_000;
const T = (iso: string) => Date.parse(iso);

// main c1 c2 c3 m4; f from c2 merged by m4; g from c1 never merged.
export function threeBranches() {
  const commits = [
    commit("c1", [], "2026-01-01T00:00:00Z"),
    commit("g1", ["c1"], "2026-01-01T12:00:00Z"),
    commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
    commit("f1", ["c2"], "2026-01-02T12:00:00Z"),
    commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
    commit("m4", ["c3", "f1"], "2026-01-04T00:00:00Z"),
  ];
  const tips = [{ name: "main", tipHash: "m4" }, { name: "f", tipHash: "f1" }, { name: "g", tipHash: "g1" }];
  return modelFor(commits, tips, tips);
}
const laneOf = (f: ReturnType<typeof modelFor>, name: string) =>
  f.model.tracks.find((t) => t.strands.some((s) => s.name === name))!.laneIndex;

describe("focusLanes", () => {
  it("is the focused branch plus the rows its fork and merge attach to", () => {
    const f = threeBranches();
    const lanes = focusLanes(f.graph, f.model, laneOf(f, "f"));
    expect(lanes).toContain(laneOf(f, "f"));
    expect(lanes).toContain(laneOf(f, "main"));
    expect(lanes).not.toContain(laneOf(f, "g"));
    expect(lanes).toHaveLength(2);
  });
  it("is empty for a lane that is not a track", () => {
    const f = threeBranches();
    expect(focusLanes(f.graph, f.model, 999)).toEqual([]);
  });
});

describe("focusRange", () => {
  it("spans fork to merge with a little padding", () => {
    const f = threeBranches();
    const range = focusRange(f.graph, f.model, laneOf(f, "f"))!;
    expect(range.startMs).toBeLessThan(T("2026-01-02T00:00:00Z"));
    expect(range.startMs).toBeGreaterThan(T("2026-01-02T00:00:00Z") - DAY);
    expect(range.endMs).toBeGreaterThan(T("2026-01-04T00:00:00Z"));
  });
  it("never collapses to zero width for a one-commit branch", () => {
    const f = threeBranches();
    const range = focusRange(f.graph, f.model, laneOf(f, "g"))!;
    expect(range.endMs - range.startMs).toBeGreaterThanOrEqual(DAY);
  });
  it("is null for a lane that is not a track", () => {
    const f = threeBranches();
    expect(focusRange(f.graph, f.model, 999)).toBeNull();
  });
});

describe("focusRowsHeight", () => {
  it("adds room for the hidden-branches note only when rows are hidden", () => {
    const f = threeBranches();
    expect(focusRowsHeight(f.graph, f.model, laneOf(f, "f"))).toBe(FOCUS_ROW_PX + DIM_ROW_PX + FOCUS_NOTE_PX);
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run test/graph/track-focus.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement** `src/graph/track-focus.ts`

```ts
import type { CommitGraph, TrackModel } from "../types";

export const FOCUS_ROW_PX = 150;
export const DIM_ROW_PX = 30;
export const FOCUS_NOTE_PX = 20;
const PAD_FRACTION = 0.04;
const MIN_SPAN_MS = 86_400_000;

/** The rows a focus draws, in row order: the focused track plus the tracks its fork and merge commits sit on. */
export function focusLanes(graph: CommitGraph, model: TrackModel, laneIndex: number): number[] {
  const track = model.tracks.find((t) => t.laneIndex === laneIndex);
  if (!track) return [];
  const laneOfCommit = new Map(graph.commits.map((c) => [c.hash, c.lane]));
  const keep = new Set<number>([laneIndex]);
  for (const hash of [track.forkHash, track.mergeHash]) {
    const lane = hash ? laneOfCommit.get(hash) : undefined;
    if (lane !== undefined) keep.add(lane);
  }
  return model.rowOrder.filter((lane) => keep.has(lane));
}

/** The time window that makes one track fill the graph, or null when none of its commits is in the log. */
export function focusRange(graph: CommitGraph, model: TrackModel, laneIndex: number): { startMs: number; endMs: number } | null {
  const track = model.tracks.find((t) => t.laneIndex === laneIndex);
  if (!track) return null;
  const dateOf = new Map(graph.commits.map((c) => [c.hash, Date.parse(c.authorDate)]));
  const hashes = [track.forkHash, track.mergeHash, ...track.ticks, ...track.strands.flatMap((s) => [s.tipHash, s.fromHash])];
  const times = hashes.flatMap((hash) => {
    const t = hash ? dateOf.get(hash) : undefined;
    return t !== undefined && Number.isFinite(t) ? [t] : [];
  });
  if (times.length === 0) return null;
  let lo = Math.min(...times);
  let hi = Math.max(...times);
  if (hi - lo < MIN_SPAN_MS) {
    const mid = (lo + hi) / 2;
    lo = mid - MIN_SPAN_MS / 2;
    hi = mid + MIN_SPAN_MS / 2;
  }
  const pad = (hi - lo) * PAD_FRACTION;
  return { startMs: lo - pad, endMs: hi + pad };
}

/** Height of all the rows a focus draws, plus room for the "+ N more branches" note. */
export function focusRowsHeight(graph: CommitGraph, model: TrackModel, laneIndex: number): number {
  const lanes = focusLanes(graph, model, laneIndex);
  const hidden = model.rowOrder.length - lanes.length;
  return lanes.reduce((sum, lane) => sum + (lane === laneIndex ? FOCUS_ROW_PX : DIM_ROW_PX), 0) + (hidden > 0 ? FOCUS_NOTE_PX : 0);
}
```

- [ ] **Step 4: Run tests**

Run: `npx vitest run test/graph/track-focus.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/graph/track-focus.ts test/graph/track-focus.test.ts
git commit -m "feat: focus helpers (rows to draw, time range to fit)"
```

### Task 6: `buildScene` takes a focus lane

**Files:**
- Modify: `src/graph/track-scene.ts`
- Test: `test/graph/track-focus.test.ts` (append; it imports `buildScene`)

**Interfaces:**
- Consumes: `focusLanes`, `FOCUS_ROW_PX`, `DIM_ROW_PX` from `./track-focus`; `truncate`, `shortHash` from `../format`.
- Produces:
  - `SceneInput.focusLane?: number` (ignored if it is not a track).
  - `SceneRow.dim: boolean` (true for the thin context rows; their `names` keep only the first name).
  - `SceneTick.label?: string` and `SceneTick.labelUp?: boolean`: short hash plus the start of the message, alternating above/below, skipped when it would sit within 150px of the previous label on the same side.
  - `Scene.hiddenRows: number` and `Scene.focusLane?: number`.
  - With a focus: only `focusLanes(...)` rows are built (focused row `FOCUS_ROW_PX` tall, others `DIM_ROW_PX`, `rowScale` ignored); `tickOpacity` is 1 whatever the zoom; ticks only for the focused track; connectors only between built rows.

- [ ] **Step 1: Write the failing tests** (append to `test/graph/track-focus.test.ts`)

```ts
import { buildScene } from "../../src/graph/track-scene";

function focusScene(name: string, pxPerDay = 1) {
  const f = threeBranches();
  const start = Date.parse("2026-01-01T00:00:00Z");
  const lane = laneOf(f, name);
  const scene = buildScene({
    graph: f.graph,
    model: f.model,
    xOfMs: (ms) => 100 + ((ms - start) / DAY) * pxPerDay,
    pxPerDay,
    top: 40,
    left: 0,
    right: 100000,
    focusLane: lane,
  });
  return { f, scene, lane };
}

describe("buildScene with a focus", () => {
  it("builds only the focused row and its anchor rows, and counts the rest", () => {
    const { f, scene, lane } = focusScene("f");
    expect(scene.rows.map((r) => r.laneIndex).sort()).toEqual([lane, laneOf(f, "main")].sort());
    expect(scene.hiddenRows).toBe(1);
    expect(scene.focusLane).toBe(lane);
  });

  it("draws the focused row tall and the anchor row thin and dim", () => {
    const { scene, lane } = focusScene("f");
    const focused = scene.rows.find((r) => r.laneIndex === lane)!;
    const anchor = scene.rows.find((r) => r.laneIndex !== lane)!;
    expect(focused).toMatchObject({ height: FOCUS_ROW_PX, dim: false });
    expect(anchor).toMatchObject({ height: DIM_ROW_PX, dim: true });
    expect(anchor.names).toHaveLength(1);
  });

  it("shows the focused branch's ticks at any zoom, with labels, and no others", () => {
    const { scene, lane } = focusScene("f", 1); // 1 px/day: far below the normal tick threshold
    expect(scene.tickOpacity).toBe(1);
    expect(scene.ticks.length).toBeGreaterThan(0);
    expect(scene.ticks.every((t) => t.laneIndex === lane)).toBe(true);
    expect(scene.ticks[0].label).toMatch(/^f1/);
  });

  it("keeps the fork and merge connectors that join the built rows", () => {
    const { scene, lane } = focusScene("f");
    const kinds = scene.connectors.filter((c) => c.laneIndex === lane).map((c) => c.kind).sort();
    expect(kinds).toEqual(["fork", "merge"]);
    expect(scene.connectors.every((c) => c.laneIndex === lane)).toBe(true);
  });

  it("without a focus nothing is hidden and no row is dim", () => {
    const f = threeBranches();
    const scene = buildScene({ graph: f.graph, model: f.model, xOfMs: (ms) => ms / DAY, pxPerDay: 10, top: 0, left: 0, right: 100000 });
    expect(scene.hiddenRows).toBe(0);
    expect(scene.rows.every((r) => !r.dim)).toBe(true);
    expect(scene.focusLane).toBeUndefined();
  });

  it("ignores a focus lane that is not a track", () => {
    const f = threeBranches();
    const scene = buildScene({ graph: f.graph, model: f.model, xOfMs: (ms) => ms / DAY, pxPerDay: 10, top: 0, left: 0, right: 100000, focusLane: 999 });
    expect(scene.rows).toHaveLength(3);
    expect(scene.focusLane).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run test/graph/track-focus.test.ts -t "with a focus"`
Expected: FAIL.

- [ ] **Step 3: Implement** in `src/graph/track-scene.ts`

Imports: add `import { focusLanes, FOCUS_ROW_PX, DIM_ROW_PX } from "./track-focus";` and change the format import to `import { formatCommitDate, shortHash, truncate } from "../format";`.

Types:

```ts
// SceneInput:
  /** Draw one track big: only it and the rows its fork and merge sit on are built. */
  focusLane?: number;

// SceneRow:
  /** A thin context row while another track is focused. */
  dim: boolean;

// SceneTick:
  /** Focus only: short hash and the start of the message. */
  label?: string;
  labelUp?: boolean;

// Scene:
  hiddenRows: number;
  focusLane?: number;
```

In `buildScene`, right after `trackByLane`:

```ts
  const focusLane = input.focusLane !== undefined && trackByLane.has(input.focusLane) ? input.focusLane : undefined;
  const order = focusLane === undefined ? model.rowOrder : focusLanes(graph, model, focusLane);
  const heightOf = (laneIndex: number, nameCount: number): number =>
    focusLane === undefined ? rowHeightFor(nameCount) * rowScale : laneIndex === focusLane ? FOCUS_ROW_PX : DIM_ROW_PX;
```

Pre-pass (`rowCentre`): loop over `order` instead of `model.rowOrder`, and use `heightOf(laneIndex, trackNames(track, model.hasGithub).length)` instead of `rowHeightFor(...) * rowScale`.

Main loop: loop over `order`; replace the names/height lines:

```ts
    const allNames = trackNames(track, model.hasGithub);
    const dim = focusLane !== undefined && laneIndex !== focusLane;
    const names = dim ? allNames.slice(0, 1) : allNames;
    const height = heightOf(laneIndex, allNames.length);
```

and add `dim,` to the `rows.push({ ... })` object.

Tick block:

```ts
  const tickOpacity = focusLane !== undefined ? 1 : tickOpacityFor(pxPerDay, input.reducedMotion ?? false);
  const ticks: SceneTick[] = [];
  if (tickOpacity > 0) {
    for (const row of rows) {
      if (focusLane !== undefined && row.laneIndex !== focusLane) continue;
      const track = trackByLane.get(row.laneIndex)!;
      const slot = row.strands[0]?.colorSlot ?? 0;
      const lastLabelX = { up: -Infinity, down: -Infinity };
      track.ticks.forEach((hash, i) => {
        const x = xOfHash(hash);
        if (x === undefined || x < left - TICK_CULL_MARGIN_PX || x > right + TICK_CULL_MARGIN_PX) return;
        const side = commitByHash.get(hash)?.side;
        const tick: SceneTick = {
          hash, laneIndex: row.laneIndex, colorSlot: slot, x, y: row.y,
          up: model.hasGithub ? side !== "local" : false,
          down: model.hasGithub ? side !== "github" : true,
          attach: attachHashes.has(hash),
        };
        if (focusLane !== undefined) {
          const labelUp = i % 2 === 0;
          const edge = labelUp ? "up" : "down";
          if (x - lastLabelX[edge] >= FOCUS_LABEL_GAP_PX) {
            lastLabelX[edge] = x;
            tick.label = `${shortHash(hash)} ${truncate(commitByHash.get(hash)?.message ?? "", 16)}`.trim();
            tick.labelUp = labelUp;
          }
        }
        ticks.push(tick);
      });
    }
  }
```

Add the constant near the others: `const FOCUS_LABEL_GAP_PX = 150;`

Return: `return { rows, connectors, ticks, tickOpacity, hiddenRows: model.rowOrder.length - order.length, ...(focusLane !== undefined ? { focusLane } : {}), ...(newestLine ? { newestLine } : {}), left, right, top, bottom: cursor };`

(`naturalRowsHeight` keeps using `rowHeightFor` directly and is unchanged.)

- [ ] **Step 4: Run tests**

Run: `npm test && npx tsc --noEmit`
Expected: PASS. Fix any test/fixture that builds a `SceneRow`/`Scene` by hand (they now need `dim` / `hiddenRows`); add `dim: false` / `hiddenRows: 0`.

- [ ] **Step 5: Commit**

```bash
git add src/graph/track-scene.ts test/graph/track-focus.test.ts
git commit -m "feat: buildScene can focus one track"
```
(add any fixture file you edited, by name)

### Task 7: Draw dim rows, tick labels and the hidden-branches note

**Files:**
- Modify: `src/views/track-graph-draw.ts`, `styles.css`
- Test: `test/views/track-graph-draw.test.ts`

**Interfaces:**
- Consumes: `SceneRow.dim`, `SceneTick.label/labelUp`, `Scene.hiddenRows`, `Scene.focusLane`.
- Produces: `path.cd-strand-dim` on strands of dim rows; `text.cd-tick-label` per labelled tick; `text.cd-focus-note` reading `+ N more branch` / `+ N more branches`.

- [ ] **Step 1: Write the failing tests** (append to `test/views/track-graph-draw.test.ts`)

```ts
describe("focus drawing", () => {
  function focused() {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("g1", ["c1"], "2026-01-01T12:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("f1", ["c2"], "2026-01-02T12:00:00Z", "add the form"),
      commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
      commit("m4", ["c3", "f1"], "2026-01-04T00:00:00Z"),
    ];
    const tips = [{ name: "main", tipHash: "m4" }, { name: "f", tipHash: "f1" }, { name: "g", tipHash: "g1" }];
    const { graph, model } = modelFor(commits, tips, tips);
    const lane = model.tracks.find((t) => t.strands.some((s) => s.name === "f"))!.laneIndex;
    const start = Date.parse("2026-01-01T00:00:00Z");
    return buildScene({ graph, model, xOfMs: (ms) => 100 + ((ms - start) / DAY) * 40, pxPerDay: 40, top: 40, left: 0, right: 2000, focusLane: lane });
  }

  it("dims the strands of the context row only", () => {
    const svg = draw(focused());
    const dim = svg.querySelectorAll("path.cd-strand-dim");
    expect(dim.length).toBeGreaterThan(0);
    expect(svg.querySelectorAll("path.cd-strand:not(.cd-strand-dim)").length).toBeGreaterThan(0);
  });

  it("writes a label next to a focused tick", () => {
    const svg = draw(focused());
    const labels = [...svg.querySelectorAll("text.cd-tick-label")].map((t) => t.textContent);
    expect(labels.some((t) => t!.startsWith("f1") && t!.includes("add the form"))).toBe(true);
  });

  it("says how many branches are hidden", () => {
    const svg = draw(focused());
    expect(svg.querySelector("text.cd-focus-note")!.textContent).toBe("+ 1 more branch");
  });

  it("writes no note when nothing is hidden", () => {
    expect(draw(fixture().scene).querySelector("text.cd-focus-note")).toBeNull();
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run test/views/track-graph-draw.test.ts -t "focus drawing"`
Expected: FAIL.

- [ ] **Step 3: Implement** in `src/views/track-graph-draw.ts`

In `drawStrands`, extend the class string: `` `cd-strand cd-strand-${strand.side} cd-lane-${strand.colorSlot}${row.stub ? " cd-strand-stub" : ""}${row.dim ? " cd-strand-dim" : ""}` ``.

In the tick loop, after the status glyphs and before `svg.appendChild(g)`:

```ts
    if (tick.label) {
      g.appendChild(textAt("cd-tick-label", tick.x, tick.labelUp ? upFrom - h - 18 : downFrom + h + 26, tick.label));
    }
```

After the tick loop (before the newest line block):

```ts
  if (scene.hiddenRows > 0) {
    const note = textAt("cd-focus-note", scene.left + 8, scene.bottom + 14, `+ ${scene.hiddenRows} more branch${scene.hiddenRows === 1 ? "" : "es"}`);
    note.setAttribute("text-anchor", "start");
    svg.appendChild(note);
  }
```

`styles.css` (next to the tick rules):

```css
.cd-graph-svg path.cd-strand-dim { opacity: 0.35; }
.cd-graph-svg text.cd-tick-label { fill: var(--text-muted); font-size: 10px; font-family: var(--font-monospace); pointer-events: none; }
.cd-graph-svg text.cd-focus-note { fill: var(--text-muted); font-size: 11px; pointer-events: none; }
```

- [ ] **Step 4: Run tests**

Run: `npm test && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/views/track-graph-draw.ts styles.css test/views/track-graph-draw.test.ts
git commit -m "feat: draw focused branch labels, dim context rows, hidden-branches note"
```

### Task 8: Rail focus button

**Files:**
- Modify: `src/views/track-rail.ts`, `styles.css`
- Test: `test/views/track-rail.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `RailEnv.focus?: (laneIndex: number) => void` and `RailEnv.focusedLane?: number | null`. When `focus` is given and `focusedLane` is null/undefined, each rail row gets `g.cd-rail-focus[role=button][tabindex=0][data-lane]`, `aria-label="Focus <names>"`. Click and Enter/Space call `focus(lane)` and do not reach the row's own handlers (so `goTo` does not run).

- [ ] **Step 1: Write the failing tests** (append to `test/views/track-rail.test.ts`; its `env`, `draw`, `talon` helpers exist)

```ts
describe("rail focus button", () => {
  it("is on every row when focus is wired, and names the branch", () => {
    const svg = draw(talon(), { focus: () => {}, focusedLane: null });
    const buttons = [...svg.querySelectorAll("g.cd-rail-focus")];
    expect(buttons).toHaveLength(svg.querySelectorAll(".cd-rail-row").length);
    expect(buttons[0].getAttribute("role")).toBe("button");
    expect(buttons[0].getAttribute("aria-label")).toMatch(/^Focus /);
  });

  it("calls focus with the lane and not goTo", () => {
    const focus = vi.fn();
    const goTo = vi.fn();
    const svg = draw(talon(), { focus, goTo, canGoTo: () => true, focusedLane: null });
    const button = svg.querySelector<SVGGElement>("g.cd-rail-focus")!;
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(focus).toHaveBeenCalledWith(Number(button.getAttribute("data-lane")));
    expect(goTo).not.toHaveBeenCalled();
  });

  it("Enter on the button focuses and does not go to the merge", () => {
    const focus = vi.fn();
    const goTo = vi.fn();
    const svg = draw(talon(), { focus, goTo, canGoTo: () => true, focusedLane: null });
    svg.querySelector("g.cd-rail-focus")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(focus).toHaveBeenCalledTimes(1);
    expect(goTo).not.toHaveBeenCalled();
  });

  it("is absent while a branch is focused, and when focus is not wired", () => {
    expect(draw(talon(), { focus: () => {}, focusedLane: 0 }).querySelector("g.cd-rail-focus")).toBeNull();
    expect(draw(talon()).querySelector("g.cd-rail-focus")).toBeNull();
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run test/views/track-rail.test.ts -t "rail focus button"`
Expected: FAIL.

- [ ] **Step 3: Implement** in `src/views/track-rail.ts`

Add to `RailEnv`:

```ts
  /** Blow one branch up to fill the graph. Without it the rail has no focus buttons. */
  focus?: (laneIndex: number) => void;
  /** The lane being shown big, or null/undefined when none is. */
  focusedLane?: number | null;
```

In `drawTrackRail`, after the `row.names.forEach(...)` block and before `rail.appendChild(g)`:

```ts
    if (env.focus && env.focusedLane == null) {
      const focus = env.focus;
      const cx = env.width - 15;
      const button = svgEl(
        "g",
        { role: "button", tabindex: "0", "data-lane": row.laneIndex, "aria-label": `Focus ${row.names.map((n) => n.name).join(" and ")}` },
        "cd-rail-focus"
      );
      button.appendChild(svgEl("rect", { x: cx - 9, y: row.y - 9, width: 18, height: 18, rx: 3 }, "cd-rail-focus-bg"));
      button.appendChild(svgEl("circle", { cx, cy: row.y, r: 3.5 }, "cd-rail-focus-icon"));
      button.appendChild(
        svgEl("path", { d: `M${cx - 7} ${row.y} h2.5 M${cx + 4.5} ${row.y} h2.5 M${cx} ${row.y - 7} v2.5 M${cx} ${row.y + 4.5} v2.5` }, "cd-rail-focus-icon")
      );
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        focus(row.laneIndex);
      });
      button.addEventListener("keydown", (event) => {
        const key = (event as KeyboardEvent).key;
        if (key !== "Enter" && key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        focus(row.laneIndex);
      });
      g.appendChild(button);
    }
```

`styles.css` (next to the other `.cd-rail-*` rules):

```css
.cd-rail-focus { opacity: 0; cursor: pointer; }
.cd-rail-focus-bg { fill: var(--background-modifier-hover); }
.cd-rail-focus-icon { fill: none; stroke: var(--text-muted); stroke-width: 1.3; }
.cd-rail-row:hover .cd-rail-focus, .cd-rail-focus:focus, .cd-rail-focus:focus-visible { opacity: 1; outline: none; }
.cd-rail-focus:focus-visible .cd-rail-focus-bg { stroke: var(--interactive-accent); stroke-width: 2; }
.cd-rail-focus:hover .cd-rail-focus-icon { stroke: var(--text-normal); }
```

- [ ] **Step 4: Run tests**

Run: `npm test && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/views/track-rail.ts styles.css test/views/track-rail.test.ts
git commit -m "feat: focus button on each rail row"
```

### Task 9: Focus state, focus bar, keyboard

**Files:**
- Modify: `src/views/repo-detail-render.ts`, `styles.css`
- Test: `test/views/branch-focus.test.ts` (new)

**Interfaces:**
- Consumes: `focusRange`, `focusRowsHeight` from `../graph/track-focus`; `trackNames` from `../graph/build-tracks`; `RailEnv.focus`/`focusedLane`; `buildScene({ focusLane })`.
- Produces (DOM): `div.cd-focus-bar` (hidden unless focused) containing the branch name(s), commit count, date range, where it lives, and `button.cd-focus-close`. Keys on `.cd-graph-canvas`: `F` (with a keyboard-selected branch, not focused) enters; `Escape` leaves; Up/Down do nothing while focused; Left/Right step through the focused branch's ticks.
- State is local to the render, like pan/zoom: a data refresh rebuilds the page and so also drops focus (this refines the spec's "kept per repo tab").

- [ ] **Step 1: Write the failing tests** (`test/views/branch-focus.test.ts`)

```ts
import { describe, it, expect } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import { commit, modelFor } from "../graph/track-fixtures";

function mount() {
  const commits = [
    commit("c1", [], "2026-01-01T00:00:00Z"),
    commit("g1", ["c1"], "2026-01-01T12:00:00Z"),
    commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
    commit("f1", ["c2"], "2026-01-02T12:00:00Z", "add the form"),
    commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
    commit("m4", ["c3", "f1"], "2026-01-04T00:00:00Z"),
  ];
  const tips = [{ name: "main", tipHash: "m4" }, { name: "f", tipHash: "f1" }, { name: "g", tipHash: "g1" }];
  const container = document.createElement("div");
  document.body.appendChild(container);
  renderRepoDetail(
    container,
    { repoName: "r", repoPath: "/r", graph: modelFor(commits, tips, tips).graph, originHash: null, ahead: 0, fileTree: [], now: Date.parse("2026-01-10T00:00:00Z") },
    { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
  );
  return container;
}
const press = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
const bar = (c: Element) => c.querySelector<HTMLElement>(".cd-focus-bar")!;
const focusButtonFor = (c: Element, name: string) =>
  [...c.querySelectorAll<SVGGElement>(".cd-rail-row")].find((r) => r.getAttribute("data-branch") === name)!.querySelector("g.cd-rail-focus")!;
const rulerLabels = (c: Element) => [...c.querySelectorAll(".cd-ruler-label")].map((l) => l.textContent).join("|");

describe("branch focus", () => {
  it("starts out of focus: bar hidden, three rows", () => {
    const c = mount();
    expect(bar(c).hidden).toBe(true);
    expect(c.querySelectorAll("rect.cd-track-hit")).toHaveLength(3);
  });

  it("the rail button focuses that branch: bar shows its name, other rows collapse, a note says how many", () => {
    const c = mount();
    focusButtonFor(c, "f").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(bar(c).hidden).toBe(false);
    expect(bar(c).textContent).toContain("f");
    expect(c.querySelectorAll("rect.cd-track-hit")).toHaveLength(2);
    expect(c.querySelector("text.cd-focus-note")!.textContent).toBe("+ 1 more branch");
    expect(c.querySelector("g.cd-rail-focus")).toBeNull();
  });

  it("the close button and Escape leave focus and restore the zoom", () => {
    const c = mount();
    const canvas = c.querySelector(".cd-graph-canvas")!;
    const before = rulerLabels(c);
    focusButtonFor(c, "f").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(rulerLabels(c)).not.toBe(before);
    press(canvas, "Escape");
    expect(bar(c).hidden).toBe(true);
    expect(c.querySelectorAll("rect.cd-track-hit")).toHaveLength(3);
    expect(rulerLabels(c)).toBe(before);

    focusButtonFor(c, "f").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    c.querySelector<HTMLButtonElement>(".cd-focus-close")!.click();
    expect(bar(c).hidden).toBe(true);
  });

  it("Escape and F do nothing when there is nothing to leave or focus", () => {
    const c = mount();
    const canvas = c.querySelector(".cd-graph-canvas")!;
    press(canvas, "Escape");
    press(canvas, "f");
    expect(bar(c).hidden).toBe(true);
  });

  it("F focuses the keyboard-selected branch", () => {
    const c = mount();
    const canvas = c.querySelector(".cd-graph-canvas")!;
    press(canvas, "ArrowLeft"); // selects a commit on the first (trunk) row
    press(canvas, "ArrowDown"); // moves to the next row
    press(canvas, "f");
    expect(bar(c).hidden).toBe(false);
    expect(c.querySelectorAll("rect.cd-track-hit").length).toBeLessThan(3);
  });

  it("while focused, Up and Down keep the focus and Left/Right step through its ticks", () => {
    const c = mount();
    const canvas = c.querySelector(".cd-graph-canvas")!;
    focusButtonFor(c, "f").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    press(canvas, "ArrowDown");
    expect(c.querySelectorAll("rect.cd-track-hit")).toHaveLength(2);
    press(canvas, "ArrowRight");
    expect(c.querySelector("g.cd-tick-focus")!.getAttribute("data-hash")).toBe("f1");
  });
});
```

(`rulerLabels(c)` must differ when focused: the focused range is about 2.2 days against the full 3 days plus padding. If the ruler labels happen to match, compare `svg` tick x positions instead; do not delete the restore assertion.)

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run test/views/branch-focus.test.ts`
Expected: FAIL (`.cd-focus-bar` is null).

- [ ] **Step 3: Implement** in `src/views/repo-detail-render.ts`

Imports (top of file): add

```ts
import { trackNames } from "../graph/build-tracks";
import { focusRange, focusRowsHeight } from "../graph/track-focus";
```
and extend the existing `import { tracksFromGraph } from "../graph/build-tracks";` into one line instead of duplicating (`import { trackNames, tracksFromGraph } from "../graph/build-tracks";`).

State and bar, directly above `graphCanvas.addEventListener("keydown", ...)` (next to `let keyboardFocus`):

```ts
  // One branch shown big. View state only, like pan/zoom: a data refresh rebuilds the page and drops it.
  let focusedLane: number | null = null;
  let savedRange: { startMs: number; endMs: number } | null = null;
  const focusBar = document.createElement("div");
  focusBar.className = "cd-focus-bar";
  focusBar.hidden = true;
```

Append the bar before the canvas: change `graphContainer.appendChild(graphCanvas);` to

```ts
  graphContainer.appendChild(focusBar);
  graphContainer.appendChild(graphCanvas);
```

Functions (place them after `setVisibleRange`'s closing brace, as they call it; function declarations are hoisted so the keydown handler can call them):

```ts
  function updateFocusBar(): void {
    focusBar.replaceChildren();
    const track = focusedLane === null ? undefined : trackByLane.get(focusedLane);
    focusBar.hidden = !track;
    if (!track) return;
    const names = trackNames(track, model.hasGithub).map((n) => n.name).join(" / ");
    const range = focusRange(data.graph, model, track.laneIndex);
    const sides = new Set(track.strands.map((s) => s.side));
    const where = !model.hasGithub
      ? "on your machine"
      : sides.has("github") && sides.has("machine")
        ? "on GitHub and your machine"
        : sides.has("github")
          ? "only on GitHub"
          : "only on your machine";
    const when = range ? `${formatCommitDate(new Date(range.startMs).toISOString())} to ${formatCommitDate(new Date(range.endMs).toISOString())}` : "";
    const title = document.createElement("span");
    title.className = "cd-focus-title";
    title.textContent = `Focus: ${names}`;
    const detail = document.createElement("span");
    detail.className = "cd-focus-detail";
    detail.textContent = [`${track.ticks.length} commit${track.ticks.length === 1 ? "" : "s"}`, when, where].filter(Boolean).join(" · ");
    const close = document.createElement("button");
    close.className = "cd-focus-close";
    close.type = "button";
    close.textContent = "Leave focus (Esc)";
    close.addEventListener("click", leaveFocus);
    focusBar.append(title, detail, close);
  }

  function enterFocus(laneIndex: number): void {
    const range = focusRange(data.graph, model, laneIndex);
    if (!range) return; // a branch with no dated commit has nothing to blow up
    if (focusedLane === null) savedRange = { startMs: visibleStartMs, endMs: visibleEndMs };
    focusedLane = laneIndex;
    keyboardFocus = null;
    updateFocusBar();
    setVisibleRange(range.startMs, range.endMs);
  }

  function leaveFocus(): void {
    if (focusedLane === null) return;
    focusedLane = null;
    keyboardFocus = null;
    updateFocusBar();
    const back = savedRange;
    savedRange = null;
    if (back) setVisibleRange(back.startMs, back.endMs);
    else renderGraphContent();
  }
```

Keyboard handler: insert before the `if (!["ArrowLeft", ...].includes(event.key)) return;` line:

```ts
    if (event.key === "Escape") {
      if (focusedLane === null) return;
      event.preventDefault();
      leaveFocus();
      return;
    }
    if ((event.key === "f" || event.key === "F") && !event.metaKey && !event.ctrlKey && !event.altKey) {
      if (focusedLane !== null || !keyboardFocus) return;
      event.preventDefault();
      enterFocus(keyboardFocus.laneIndex);
      return;
    }
```

and replace the lines from `if (!["ArrowLeft"...` down to `const next = stepFocus(...)` so focus mode is handled:

```ts
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    if (focusedLane !== null && (event.key === "ArrowUp" || event.key === "ArrowDown")) return;
    const from = keyboardFocus ?? (focusedLane !== null ? { laneIndex: focusedLane, hash: null } : null);
    const next = stepFocus(model, data.graph, from, event.key as NavKey);
```

and change the `ticksShown` line to start with `focusedLane !== null ||`:

```ts
    const ticksShown = focusedLane !== null || (rangeMinutes > 0 && (currentEffectiveWidth() / rangeMinutes) * 1440 >= TICK_FADE_START_PX_PER_DAY);
```

`renderGraphContent`:

1. After `const naturalRows = naturalRowsHeight(model);` add:

```ts
    const focusing = focusedLane !== null && trackByLane.has(focusedLane);
    const rowsHeight = focusing ? focusRowsHeight(data.graph, model, focusedLane!) : naturalRows * rowScale;
```
   (`rowScale` is declared right after; place these two lines after the `rowScale` const instead, so `rowScale` is defined.) Then change `const totalHeight = Math.max(TOP_MARGIN_PX + naturalRows * rowScale + ...` to use `rowsHeight`.

2. In the `buildScene({ ... })` call add `...(focusing ? { focusLane: focusedLane! } : {}),`.

3. `legend.setZoomedIn(focusing || pxPerDay >= TICK_FADE_START_PX_PER_DAY);`

4. In the `drawTrackRail(svg, currentScene, { ... })` env object add:

```ts
      focusedLane,
      focus: enterFocus,
```

`styles.css`:

```css
.cd-focus-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; padding: 6px 10px; margin-bottom: 6px; border-radius: 4px; background: var(--background-modifier-hover); flex-shrink: 0; }
.cd-focus-bar[hidden] { display: none; }
.cd-focus-title { font-weight: 600; }
.cd-focus-detail { color: var(--text-muted); font-size: 12px; flex: 1; min-width: 0; }
```

- [ ] **Step 4: Run tests and type check**

Run: `npm test && npx tsc --noEmit`
Expected: PASS. In particular `test/views/track-keyboard.test.ts` and `track-graph-mount.test.ts` still pass.

- [ ] **Step 5: Commit**

```bash
git add src/views/repo-detail-render.ts styles.css test/views/branch-focus.test.ts
git commit -m "feat: focus one branch from the rail, F and Esc, focus bar"
```

### Task 10: Merge Part B and hand over

- [ ] **Step 1:** `ExitWorktree` with action `keep`, then on `main`: `git merge --no-ff worktree-branch-focus`.
- [ ] **Step 2:** `rm .claude/worktrees/branch-focus/node_modules && git worktree remove .claude/worktrees/branch-focus && git branch -d worktree-branch-focus`
- [ ] **Step 3:** `npm test && npx tsc --noEmit && npm run build`. Expected: all pass, `main.js` rebuilt.
- [ ] **Step 4:** Tell the user, in plain words, what to look at after reloading the plugin (never claim it looks right): strand gap, connector dashes at a branch that is on both sides / machine-only / GitHub-only, the focus icon on hover in the rail, focus on a branch (labels, the dim rows, "+ N more branches"), `Esc` back to the old zoom.
- [ ] **Step 5:** Offer to commit or delete the untracked `HANDOFF.md` (it is stale now).

---

## Self-review notes

- Spec coverage: gap (Task 1), connector sides incl. mixed (Tasks 2-3), rail focus button + `F`/`Esc` + focus bar + restore (Tasks 8-9), time fitting (Tasks 5, 9), taller row / dim rows / "+ N more" (Tasks 5-7), ticks always on with labels (Task 6), keyboard limits (Task 9), tests (each task). Two small departures from the spec text: the rail focus control is an SVG `g[role=button]`, not an HTML `button` (the rail is SVG), and focus lives in the render's local state so a data refresh drops it, like pan/zoom does today. `PINCH_HALF_PX`/`PINCH_HOLE_PX` are unchanged because they are x-distances, not offsets.
- Names used across tasks: `STRAND_GAP_PX`, `ConnectorSides`, `machineShift`, `focusLanes`, `focusRange`, `focusRowsHeight`, `FOCUS_ROW_PX`, `DIM_ROW_PX`, `FOCUS_NOTE_PX`, `SceneRow.dim`, `SceneTick.label/labelUp`, `Scene.hiddenRows/focusLane`, `RailEnv.focus/focusedLane`, `enterFocus`/`leaveFocus`/`updateFocusBar`: consistent.
