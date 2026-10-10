import { describe, it, expect } from "vitest";
import { buildGasMarkers, deployLabel } from "../../src/graph/gas-markers";
import type { GasLive } from "../../src/gas/types";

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
    expect(buildGasMarkers({ scene, ledger, graph, live: undefined })).toEqual({ marks: [], zone: null, noMatch: [] });
  });

  it("marks a commit on main, counts the main commits after it and starts the zone there", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("97", "m2")) });
    expect(m.marks).toEqual([{ hash: "m2", shortHash: "m2", rowId: "main", x: 200, y: 60, label: "v97", ver: "97", project: "", onMain: true, notLive: 2 }]);
    expect(m.zone).toEqual({ x: 200, x1: 400, notLive: 2 });
  });

  it("has no zone when the marker is on the newest main commit", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("97", "m4")) });
    expect(m.marks[0].notLive).toBe(0);
    expect(m.zone).toBeNull();
  });

  it("puts a branch commit on its own row, with no zone", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("97", "b1")) });
    expect(m.marks[0]).toMatchObject({ rowId: "lane:1", y: 102, onMain: false, notLive: 0, branchName: "feature/x" });
    expect(m.zone).toBeNull();
  });

  it("uses the newest main marker for the zone when several versions are live", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("97", "m3"), dep("63", "m1")) });
    expect(m.zone).toEqual({ x: 300, x1: 400, notLive: 1 });
    expect(m.marks.map((x) => x.label)).toEqual(["v97", "v63"]);
  });

  it("draws no zone when the newest numbered version is already on the newest main commit, even if an older one lags", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("97", "m4"), dep("90", "m1")) });
    expect(m.marks.find((x) => x.ver === "90")!.notLive).toBe(3);
    expect(m.zone).toBeNull();
  });

  it("counts only the commits that touched the app for the zone, and draws none when none did", () => {
    const some = buildGasMarkers({ scene, ledger, graph, live: live(dep("97", "m1", { relevantBehind: 2 })) });
    expect(some.marks[0]).toMatchObject({ notLive: 3, relevant: 2 });
    expect(some.zone).toEqual({ x: 100, x1: 400, notLive: 2 });
    const none = buildGasMarkers({ scene, ledger, graph, live: live(dep("97", "m1", { relevantBehind: 0 })) });
    expect(none.zone).toBeNull();
  });

  it("ignores @HEAD for the zone", () => {
    const m = buildGasMarkers({ scene, ledger, graph, live: live(dep("HEAD", "m1")) });
    expect(m.marks[0].notLive).toBe(0);
    expect(m.zone).toBeNull();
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
