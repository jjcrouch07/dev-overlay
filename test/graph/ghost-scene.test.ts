import { describe, it, expect } from "vitest";
import { buildGhostMarkers, buildGhostStrand, ghostColorSlot, ghostTooltip, GAS_DOT_CLEARANCE_PX, GHOST_LIFT_PX } from "../../src/graph/ghost-scene";
import type { GhostBranch } from "../../src/graph/ghost-branches";
import type { LedgerScene } from "../../src/graph/ledger-scene";
import type { Ledger } from "../../src/graph/ledger-model";
import type { CommitGraph } from "../../src/types";

const DAY = 86_400_000;
const T0 = Date.parse("2026-10-01T00:00:00Z");
const xOfMs = (ms: number) => 100 + ((ms - T0) / DAY) * 50; // 50 px per day, Oct 1 at x = 100

const ghost = (over: Partial<GhostBranch> = {}): GhostBranch => ({
  mergeHash: "M",
  mergedAt: "2026-10-05T00:00:00Z",
  mergeMessage: "Merge feature/x: add x",
  name: "feature/x",
  commits: [
    { hash: "f1", authorDate: "2026-10-02T00:00:00Z", message: "f1 msg", authorName: "Pat" },
    { hash: "f2", authorDate: "2026-10-03T00:00:00Z", message: "f2 msg", authorName: "Sam" },
  ],
  tipHash: "f2",
  fork: { hash: "m1", authorDate: "2026-10-01T00:00:00Z", message: "m1 msg" },
  nested: [],
  ...over,
});

const scene = (xs: Record<string, number | undefined> = { M: 300 }, left = 100, right = 700): LedgerScene =>
  ({
    rows: [
      { id: "main", kind: "main", top: 40, height: 50, y: 60 },
      { id: "lane:2", kind: "branch", top: 90, height: 44, y: 112 },
    ],
    xOfHash: (hash: string) => xs[hash],
    trunk: { left, right },
  }) as unknown as LedgerScene;
const ledger = { branches: [{ id: "lane:2", commitHashes: ["d1", "M"] }] } as unknown as Ledger;
const graph = (lane = 0): CommitGraph => ({ lanes: [], commits: [{ hash: "M", message: "m", authorDate: "2026-10-05T00:00:00Z", lane, x: 0, isMerge: true }] });

describe("buildGhostMarkers", () => {
  it("puts a marker on the merge commit, in main's row", () => {
    const [m] = buildGhostMarkers({ ghosts: [ghost()], scene: scene(), ledger, graph: graph() });
    expect(m).toMatchObject({ id: "M", x: 300, y: 60, rowId: "main", name: "feature/x", commitCount: 2 });
    // The dates are formatted in local time, so only their shape is checked.
    expect(m.tooltip).toMatch(/^feature\/x · merged and deleted · 2 commits · by Pat and Sam · [A-Z][a-z]{2} \d{1,2} to [A-Z][a-z]{2} \d{1,2}$/);
  });

  it("lifts a marker above the live-version dot that sits on the same commit", () => {
    const [m] = buildGhostMarkers({ ghosts: [ghost()], scene: scene(), ledger, graph: graph(), occupied: new Set(["M"]) });
    expect(m.rowY).toBe(60);
    expect(m.y).toBe(60 - GAS_DOT_CLEARANCE_PX);
  });

  it("leaves a marker on its row when nothing else sits on the commit", () => {
    const [m] = buildGhostMarkers({ ghosts: [ghost()], scene: scene(), ledger, graph: graph(), occupied: new Set(["other"]) });
    expect(m.y).toBe(60);
    expect(m.rowY).toBe(60);
  });

  it("uses the branch's row when the merge sits on a branch", () => {
    const [m] = buildGhostMarkers({ ghosts: [ghost()], scene: scene(), ledger, graph: graph(2) });
    expect(m).toMatchObject({ rowId: "lane:2", y: 112 });
  });

  it("draws nothing when the merge commit is not in the graph or has no x", () => {
    expect(buildGhostMarkers({ ghosts: [ghost()], scene: scene({}), ledger, graph: graph() })).toEqual([]);
    expect(buildGhostMarkers({ ghosts: [ghost()], scene: scene(), ledger, graph: { lanes: [], commits: [] } })).toEqual([]);
  });

  it("draws nothing when the merge is outside the visible window", () => {
    expect(buildGhostMarkers({ ghosts: [ghost()], scene: scene({ M: 900 }), ledger, graph: graph() })).toEqual([]);
    expect(buildGhostMarkers({ ghosts: [ghost()], scene: scene({ M: 20 }), ledger, graph: graph() })).toEqual([]);
  });

  it("keeps a marker whose merge is right of the window but whose branch started inside it, flagged as out of view", () => {
    const [m] = buildGhostMarkers({ ghosts: [ghost()], scene: scene({ M: 900, m1: 150 }), ledger, graph: graph() });
    expect(m).toMatchObject({ id: "M", x: 900, inView: false });
    const [inside] = buildGhostMarkers({ ghosts: [ghost()], scene: scene({ M: 300, m1: 150 }), ledger, graph: graph() });
    expect(inside.inView).toBe(true);
  });

  it("draws nothing when the whole branch is right of the window", () => {
    expect(buildGhostMarkers({ ghosts: [ghost()], scene: scene({ M: 900, m1: 800 }), ledger, graph: graph() })).toEqual([]);
  });

  it("draws nothing when a branch-lane merge has no row", () => {
    expect(buildGhostMarkers({ ghosts: [ghost()], scene: scene(), ledger: { branches: [] } as unknown as Ledger, graph: graph(2) })).toEqual([]);
  });

  it("says one commit in the singular, and leaves the author out when none is known", () => {
    const one = ghostTooltip(ghost({ commits: [{ hash: "f1", authorDate: "2026-10-02T00:00:00Z", message: "x" }] }));
    expect(one).toContain("1 commit ·");
    expect(one).not.toContain(" by ");
  });

  it("names up to two authors and counts the rest", () => {
    const by = (...names: string[]) => ghostTooltip(ghost({ commits: names.map((n, i) => ({ hash: `c${i}`, authorDate: "2026-10-02T00:00:00Z", message: "x", authorName: n })) }));
    expect(by("Pat", "Pat")).toContain("by Pat ·");
    expect(by("Pat", "Sam", "Lee")).toContain("by Pat and 2 others ·");
  });
});

describe("ghostColorSlot", () => {
  it("is stable per name and always one of the seven branch colours", () => {
    expect(ghostColorSlot("feature/x")).toBe(ghostColorSlot("feature/x"));
    for (const name of ["a", "feature/x", "dev", "unnamed branch", ""]) {
      const slot = ghostColorSlot(name);
      expect(slot).toBeGreaterThanOrEqual(1);
      expect(slot).toBeLessThanOrEqual(7);
    }
  });
});

describe("buildGhostStrand", () => {
  const marker = () => buildGhostMarkers({ ghosts: [ghost()], scene: scene(), ledger, graph: graph() })[0];
  const win = { left: 100, right: 700, xOfMs };

  it("runs from its first commit to the merge, one lift above the marker, with a tick per commit", () => {
    const s = buildGhostStrand(marker(), win);
    expect(s.y).toBe(60 - GHOST_LIFT_PX);
    expect(s).toMatchObject({ forkX: 100, x0: 150, x1: 300, mergeX: 300, label: "feature/x · deleted" }); // the line starts at its first commit; the leg is at the fork
    expect(s.ticks.map((t) => t.x)).toEqual([150, 200]);
    expect(s.nested).toEqual([]);
  });

  it("starts at the left edge, with no fork leg, when the fork is left of the window", () => {
    const s = buildGhostStrand(marker(), { left: 160, right: 700, xOfMs });
    expect(s.forkX).toBeNull();
    expect(s.x0).toBe(160);
    expect(s.ticks.map((t) => t.x)).toEqual([200]); // the commit at x = 150 is off the left edge
    for (const x of [s.x0, s.x1, s.mergeX, ...s.ticks.map((t) => t.x)]) expect(x).toBeGreaterThanOrEqual(160);
  });

  it("runs to the right edge, with no merge leg, when the merge is right of the window", () => {
    const [m] = buildGhostMarkers({ ghosts: [ghost()], scene: scene({ M: 900, m1: 150 }), ledger, graph: graph() });
    const s = buildGhostStrand(m, { left: 100, right: 250, xOfMs });
    expect(s.x1).toBe(250);
    expect(s.mergeX).toBeNull();
    expect(s.forkX).toBe(100);
    expect(s.ticks.map((t) => t.x)).toEqual([150, 200]); // the commits inside the window stay
  });

  it("gives each tick the commit's short hash, message, author and date to show on hover", () => {
    const s = buildGhostStrand(marker(), win);
    expect(s.ticks[0].text).toMatch(/^f1 · f1 msg · Pat · [A-Z][a-z]{2} \d{1,2}$/);
    expect(s.ticks[1].text).toContain("f2 msg · Sam");
  });

  it("puts the label at the merge end of a long strand, clear of the column headings on the left", () => {
    const s = buildGhostStrand(marker(), win);
    expect(s.labelAnchor).toBe("end");
    expect(s.labelX).toBe(s.x1 - 12);
  });

  it("puts the label at the start of a strand too short to hold it", () => {
    const s = buildGhostStrand(marker(), { left: 250, right: 700, xOfMs });
    expect(s.labelAnchor).toBe("start");
    expect(s.labelX).toBe(s.x0 + 6);
  });

  it("falls back to the first commit when the fork is unknown", () => {
    const m = buildGhostMarkers({ ghosts: [ghost({ fork: null })], scene: scene(), ledger, graph: graph() })[0];
    expect(buildGhostStrand(m, win).x0).toBe(150);
  });

  it("puts a marker for each nested merge on the strand, at the strand's height", () => {
    const inner = ghost({ mergeHash: "MF", name: "feature/y", mergedAt: "2026-10-03T00:00:00Z", commits: [{ hash: "y1", authorDate: "2026-10-02T12:00:00Z", message: "y1 msg" }] });
    const m = buildGhostMarkers({ ghosts: [ghost({ nested: [inner] })], scene: scene(), ledger, graph: graph() })[0];
    const s = buildGhostStrand(m, win);
    expect(s.nested).toHaveLength(1);
    expect(s.nested[0]).toMatchObject({ id: "MF", x: 200, y: s.y, rowY: s.y, rowId: "main", name: "feature/y" });
  });

  it("leaves out a nested merge that is outside the window", () => {
    const inner = ghost({ mergeHash: "MF", mergedAt: "2026-10-03T00:00:00Z" });
    const m = buildGhostMarkers({ ghosts: [ghost({ nested: [inner] })], scene: scene(), ledger, graph: graph() })[0];
    expect(buildGhostStrand(m, { left: 250, right: 700, xOfMs }).nested).toEqual([]);
  });
});
