import { describe, it, expect } from "vitest";
import { buildGasMarkers, deployLabel } from "../../src/graph/gas-markers";
import type { GasLive } from "../../src/gas/types";
import { APP_PALETTE, LEGACY_COLOR } from "../../src/gas/gas-colors";

const commit = (hash: string, lane: number, authorDate: string) => ({ hash, lane, authorDate, message: "", x: 0, isMerge: false });
const graph = {
  lanes: [],
  commits: [
    commit("m1", 0, "2026-09-01T00:00:00Z"),
    commit("m2", 0, "2026-09-02T00:00:00Z"),
    commit("m3", 0, "2026-09-03T00:00:00Z"),
    commit("m4", 0, "2026-09-04T00:00:00Z"),
    commit("b1", 1, "2026-09-03T12:00:00Z"),
  ],
} as never;
const xs: Record<string, number> = { m1: 100, m2: 200, m3: 300, m4: 400, b1: 350 };
const scene = {
  rows: [
    { id: "main", kind: "main", top: 40, height: 40, y: 60 },
    { id: "lane:1", kind: "branch", top: 80, height: 44, y: 102 },
  ],
  xOfHash: (h: string) => xs[h],
} as never;
const ledger = { mainName: "main", branches: [{ id: "lane:1", commitHashes: ["b1"], names: [{ name: "feature/x" }] }], names: [] } as never;
const dep = (ver: string, matchHash: string | null, extra = {}) => ({ ver, label: ver === "HEAD" ? "pushed" : `v${ver}`, matchHash, differing: [], ...extra });
const live = (...deployments: ReturnType<typeof dep>[]): GasLive => ({ projects: [{ name: "", deployments, totalVersions: deployments.length }] });

describe("deployLabel", () => {
  it("adds the project name when there is one", () => {
    expect(deployLabel("", { label: "v97" })).toBe("v97");
    expect(deployLabel("builder", { label: "v97" })).toBe("v97 · builder");
  });
});

describe("buildGasMarkers", () => {
  it("returns nothing without a result", () => {
    expect(buildGasMarkers({ scene, ledger, graph, live: undefined })).toEqual({ marks: [], noMatch: [] });
  });

  it("marks a commit on main with the app's colour and counts the main commits after it", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("97", "m2")) });
    expect(m.marks).toEqual([{ hash: "m2", shortHash: "m2", rowId: "main", x: 200, y: 60, label: "v97", ver: "97", project: "", onMain: true, notLive: 2, color: APP_PALETTE[0], legacy: false }]);
  });

  it("has no zone any more: nothing is drawn for commits that are not live", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("97", "m1")) });
    expect(m).not.toHaveProperty("zone");
  });

  it("puts a branch commit on its own row", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("97", "b1")) });
    expect(m.marks[0]).toMatchObject({ rowId: "lane:1", y: 102, onMain: false, notLive: 0, branchName: "feature/x" });
  });

  it("counts only the commits that touched the app", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("97", "m1", { relevantBehind: 2 })) });
    expect(m.marks[0]).toMatchObject({ notLive: 3, relevant: 2 });
  });

  it("does not count commits after @HEAD", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("HEAD", "m1")) });
    expect(m.marks[0].notLive).toBe(0);
  });

  it("gives each app its own colour and flags the legacy script", () => {
    const two: GasLive = {
      projects: [
        { name: "", legacy: true, deployments: [dep("97", "m1")], totalVersions: 1 },
        { name: "fan", deployments: [dep("42", "m4")], totalVersions: 1 },
        { name: "parent", deployments: [dep("7", "m3")], totalVersions: 1 },
      ],
    };
    const m = buildGasMarkers({ scene, ledger, graph, live: two });
    const by = (p: string) => m.marks.find((x) => x.project === p)!;
    expect(by("").legacy).toBe(true);
    expect(by("").color).toBe(LEGACY_COLOR);
    expect(by("fan")).toMatchObject({ legacy: false, color: APP_PALETTE[0] });
    expect(by("parent").color).toBe(APP_PALETTE[1]);
  });

  it("lists no-match versions and skips errored ones", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("7", null, { differing: ["Code.js"] }), dep("8", null, { error: "quota" })) });
    expect(m.marks).toEqual([]);
    expect(m.noMatch).toEqual([{ label: "v7", ver: "7", differing: ["Code.js"] }]);
  });

  it("skips a matched commit the graph does not draw", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("97", "ghost")) });
    expect(m.marks).toEqual([]);
  });
});
