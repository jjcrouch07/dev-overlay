import { describe, it, expect } from "vitest";
import { buildPrMarkers, prReservePx, PR_BADGE_GAP_PX } from "../../src/graph/pr-markers";
import type { OpenPr } from "../../src/github/github-status";
import type { Ledger } from "../../src/graph/ledger-model";
import type { LedgerScene } from "../../src/graph/ledger-scene";

const pr = (over: Partial<OpenPr> = {}): OpenPr => ({
  number: 42, title: "Add login form", url: "https://github.com/a/b/pull/42", author: "pat",
  head: "feature/login-form", base: "dev", headHash: "h1", ...over,
});

const ledger = {
  mainName: "main",
  branches: [
    { id: "lane:1", names: [{ name: "dev" }], sides: [{ side: "machine", tipHash: "devtip" }] },
    { id: "lane:2", names: [{ name: "feature/login-form" }], sides: [{ side: "machine", tipHash: "m2" }, { side: "github", tipHash: "g2" }] },
    { id: "lane:3", names: [{ name: "fix/date" }], sides: [{ side: "machine", tipHash: "t3" }] },
  ],
} as unknown as Ledger;

function sceneOf(xs: Record<string, number | undefined>, left = 100, right = 700): LedgerScene {
  return {
    rows: [
      { id: "main", y: 60 }, { id: "lane:1", y: 110 }, { id: "lane:2", y: 154 }, { id: "lane:3", y: 198 },
    ],
    strands: [
      { rowId: "lane:1", side: "machine", x0: 150, x1: 450, y: 113 },
      { rowId: "lane:2", side: "machine", x0: 200, x1: 330, y: 157 },
    ],
    trunk: { left, right, rows: [{ strands: [{ x1: 520 }, { x1: 480 }] }] },
    xOfHash: (h: string) => xs[h],
  } as unknown as LedgerScene;
}
const XS = { g2: 330, m2: 300, t3: 250, devtip: 450 };

describe("buildPrMarkers", () => {
  it("puts a badge after the branch tip on the branch's row, with a ring at the target's line end", () => {
    const [m] = buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf(XS) });
    expect(m).toMatchObject({ id: "pr:42", tipX: 330, rowY: 154, badgeX: 330 + PR_BADGE_GAP_PX, badgeY: 154, numText: "#42", targetText: "→ dev" });
    expect(m.target).toEqual({ x: 450, y: 110 });
  });

  it("prefers the GitHub side's tip, since the PR lives on GitHub", () => {
    const [m] = buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf({ ...XS, g2: 400, m2: 300 }) });
    expect(m.tipX).toBe(400);
  });

  it("uses the trunk row's line end when the PR targets the trunk", () => {
    const [m] = buildPrMarkers({ prs: [pr({ base: "main" })], ledger, scene: sceneOf(XS) });
    expect(m.target).toEqual({ x: 520, y: 60 });
  });

  it("shows the badge but no ring when the target is not drawn", () => {
    const [m] = buildPrMarkers({ prs: [pr({ base: "release/9" })], ledger, scene: sceneOf(XS) });
    expect(m.targetText).toBe("→ release/9");
    expect(m.target).toBeNull();
  });

  it("gives no ring when the target row is the branch's own row", () => {
    const [m] = buildPrMarkers({ prs: [pr({ base: "feature/login-form" })], ledger, scene: sceneOf(XS) });
    expect(m.target).toBeNull();
  });

  it("skips a PR whose branch has no row", () => {
    expect(buildPrMarkers({ prs: [pr({ head: "gone/branch" })], ledger, scene: sceneOf(XS) })).toEqual([]);
  });

  it("skips a PR whose tip is not in the graph or is outside the window", () => {
    expect(buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf({}) })).toEqual([]);
    expect(buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf({ ...XS, g2: 900 }) })).toEqual([]);
    expect(buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf({ ...XS, g2: 50 }) })).toEqual([]);
  });

  it("clamps the ring into the window", () => {
    const [m] = buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf({ ...XS, devtip: 450 }, 100, 400) });
    expect(m.target?.x).toBe(400);
  });

  it("lays two PRs from one branch side by side on the row, so neither spills into the next row", () => {
    const out = buildPrMarkers({ prs: [pr(), pr({ number: 43, base: "main" })], ledger, scene: sceneOf(XS) });
    expect(out.map((m) => m.badgeY)).toEqual([154, 154]);
    expect(out[1].badgeX).toBe(out[0].badgeX + out[0].width + PR_BADGE_GAP_PX);
  });

  it("always puts the badge to the right of the tip, even at the window's right edge", () => {
    const [m] = buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf({ ...XS, g2: 690 }) });
    expect(m.badgeX).toBe(690 + PR_BADGE_GAP_PX);
  });

  it("keeps a side-by-side group to the right of the tip at the right edge", () => {
    const out = buildPrMarkers({ prs: [pr(), pr({ number: 43, base: "main" })], ledger, scene: sceneOf({ ...XS, g2: 690 }) });
    expect(out[0].badgeX).toBe(690 + PR_BADGE_GAP_PX);
    expect(out[1].badgeX).toBe(out[0].badgeX + out[0].width + PR_BADGE_GAP_PX);
  });

  it("puts the badge after the furthest side's tip, so unpushed commits stay uncovered, while the ring stays on the GitHub tip", () => {
    const [m] = buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf({ ...XS, g2: 330, m2: 420 }) });
    expect(m.tipX).toBe(330);
    expect(m.badgeX).toBe(420 + PR_BADGE_GAP_PX);
  });

  it("reads CI from the status map by head commit, defaulting to none", () => {
    const status = { h1: { ciStatus: "failing" as const } };
    expect(buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf(XS), status })[0].ci).toBe("failing");
    expect(buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf(XS) })[0].ci).toBe("none");
  });

  it("shows a GitLab merge request as !N, with the CI it brought along", () => {
    const [m] = buildPrMarkers({ prs: [pr({ number: 6, prefix: "!", ci: "running" })], ledger, scene: sceneOf(XS), status: { h1: { ciStatus: "failing" } } });
    expect(m.numText).toBe("!6");
    expect(m.ci).toBe("running");
    expect(m.tooltip).toContain("!6 Add login form");
  });

  it("writes a tooltip with number, title, branches, author and CI", () => {
    const status = { h1: { ciStatus: "passing" as const } };
    const [m] = buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf(XS), status });
    expect(m.tooltip).toBe("#42 Add login form · feature/login-form → dev · by pat · CI passing");
  });

  it("sizes the pill from its text", () => {
    const [m] = buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf(XS) });
    expect(m.width).toBeGreaterThan(m.numWidth);
    expect(m.numWidth).toBeGreaterThan(0);
  });
});

describe("prReservePx", () => {
  it("is zero when there are no open PRs", () => {
    expect(prReservePx([])).toBe(0);
  });

  it("makes room for one badge plus its gap", () => {
    const [m] = buildPrMarkers({ prs: [pr()], ledger, scene: sceneOf(XS) });
    expect(prReservePx([pr()])).toBe(m.width + PR_BADGE_GAP_PX);
  });

  it("makes room for the widest group on one branch, badges side by side", () => {
    const a = buildPrMarkers({ prs: [pr(), pr({ number: 43, base: "release/long-name" })], ledger, scene: sceneOf(XS) });
    const other = pr({ number: 50, head: "fix/date", base: "main" });
    const reserve = prReservePx([pr(), pr({ number: 43, base: "release/long-name" }), other]);
    expect(reserve).toBe(a[0].width + PR_BADGE_GAP_PX + a[1].width + PR_BADGE_GAP_PX);
  });
});
