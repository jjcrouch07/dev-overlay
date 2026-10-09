import { describe, it, expect } from "vitest";
import { gasBarContent, renderGasBar } from "../../src/views/gas-bar";
import type { GasMarkers, GasMark } from "../../src/graph/gas-markers";
import type { GasLive, GasView } from "../../src/gas/types";

const mark = (over: Partial<GasMark> = {}): GasMark => ({ hash: "4be91d0aaaa", shortHash: "4be91d0", rowId: "main", x: 0, y: 0, label: "v97", ver: "97", onMain: true, notLive: 0, ...over });
const dep = (ver: string, matchHash: string | null, extra = {}) => ({ ver, label: ver === "HEAD" ? "pushed" : `v${ver}`, matchHash, differing: [], ...extra });
// totalVersions counts numbered versions only, like the real checker (@HEAD is not a version).
const live = (...deployments: ReturnType<typeof dep>[]): GasLive => ({
  projects: [{ name: "", deployments, totalVersions: deployments.filter((d) => d.ver !== "HEAD").length }],
});
const view = (l: GasLive): GasView => ({ checking: false, live: l });
const text = (c: ReturnType<typeof gasBarContent>) => c.lines.map((l) => l.map((s) => s.text).join("")).join("\n");
const none: GasMarkers = { marks: [], zone: null, noMatch: [] };

describe("gasBarContent", () => {
  it("says it is checking on the first check", () => {
    const c = gasBarContent({ checking: true }, none, "main");
    expect(c).toMatchObject({ tone: "idle", checking: true });
    expect(text(c)).toBe("Checking Apps Script…");
  });
  it("shows the error when there is no earlier result", () => {
    const c = gasBarContent({ checking: false, error: "clasp not found. Set its path in plugin settings." }, none, "main");
    expect(c.tone).toBe("bad");
    expect(text(c)).toContain("clasp not found. Set its path in plugin settings.");
  });
  it("up to date: tone ok", () => {
    const l = live(dep("97", "4be91d0aaaa"));
    const c = gasBarContent(view(l), { marks: [mark()], zone: null, noMatch: [] }, "main");
    expect(c.tone).toBe("ok");
    expect(text(c)).toBe("Live: v97 matches 4be91d0 on main. Up to date.");
  });
  it("behind main: tone warn with the count", () => {
    const l = live(dep("97", "4be91d0aaaa"));
    const c = gasBarContent(view(l), { marks: [mark({ notLive: 4 })], zone: { x: 0, notLive: 4 }, noMatch: [] }, "main");
    expect(c.tone).toBe("warn");
    expect(text(c)).toBe("Live: v97 matches 4be91d0 on main. 4 commits on main not live yet.");
  });
  it("on a branch: names the branch", () => {
    const l = live(dep("97", "4be91d0aaaa"));
    const c = gasBarContent(view(l), { marks: [mark({ onMain: false, rowId: "lane:1", branchName: "feature/x" })], zone: null, noMatch: [] }, "main");
    expect(c.tone).toBe("warn");
    expect(text(c)).toBe("Live: v97 matches 4be91d0 on feature/x. Not on main yet.");
  });
  it("no match: tone bad, lists differing files (max 4)", () => {
    const l = live(dep("7", null, { differing: ["A.js", "B.js", "C.js", "D.js", "E.js"] }));
    const c = gasBarContent(view(l), { marks: [], zone: null, noMatch: [{ label: "v7", ver: "7", differing: ["A.js", "B.js", "C.js", "D.js", "E.js"] }] }, "main");
    expect(c.tone).toBe("bad");
    expect(text(c)).toBe("Live: v7 matches no commit. Differs from the newest commit on main: A.js, B.js, C.js, D.js and 1 more.");
  });
  it("a version that failed to check, and a project that failed", () => {
    const l: GasLive = {
      projects: [
        { name: "builder", deployments: [dep("6", null, { error: "quota" })], totalVersions: 1 },
        { name: "runner", error: "Not logged in.", deployments: [], totalVersions: 0 },
      ],
    };
    const c = gasBarContent(view(l), none, "main");
    expect(c.tone).toBe("bad");
    expect(text(c)).toBe("v6 · builder couldn't be checked: quota\nrunner: couldn't check. Not logged in.");
  });
  it("says only the newest of several live versions is shown, in one short line", () => {
    const l: GasLive = { projects: [{ name: "", deployments: [dep("97", "4be91d0aaaa")], totalVersions: 10 }] };
    const c = gasBarContent(view(l), { marks: [mark()], zone: null, noMatch: [] }, "main");
    expect(text(c)).toContain("Showing the newest of 10 live versions.");
  });
  it("says nothing extra when the only live version is the one shown", () => {
    const l: GasLive = { projects: [{ name: "", deployments: [dep("97", "4be91d0aaaa")], totalVersions: 1 }] };
    expect(text(gasBarContent(view(l), { marks: [mark()], zone: null, noMatch: [] }, "main"))).not.toContain("Showing the newest");
  });
  it("keeps the last good result and adds the failure when a later check fails", () => {
    const l = live(dep("97", "4be91d0aaaa"));
    const c = gasBarContent({ checking: false, live: l, error: "offline" }, { marks: [mark()], zone: null, noMatch: [] }, "main");
    expect(c.tone).toBe("warn");
    expect(text(c)).toContain("Last check failed: offline");
  });
  it("an approximate match names the files that differ, and stays up to date", () => {
    const l = live(dep("42", "4be91d0aaaa", { differing: ["server/Build.js"], same: 91, total: 92 }));
    const c = gasBarContent(view(l), { marks: [mark({ ver: "42", label: "v42" })], zone: null, noMatch: [] }, "main");
    expect(c.tone).toBe("ok");
    expect(text(c)).toBe("Live: v42 matches 4be91d0 on main, except 1 file: server/Build.js. Up to date.");
  });
  it("an approximate match that is behind keeps the count", () => {
    const l = live(dep("42", "4be91d0aaaa", { differing: ["a.js", "b.js"], same: 90, total: 92 }));
    const c = gasBarContent(view(l), { marks: [mark({ ver: "42", label: "v42", notLive: 4 })], zone: null, noMatch: [] }, "main");
    expect(text(c)).toBe("Live: v42 matches 4be91d0 on main, except 2 files: a.js, b.js. 4 commits on main not live yet.");
  });
  it("explains a version whose files are almost all in no commit as built at deploy time", () => {
    const l = live(dep("113", null, { differing: ["pages/Index.html"], same: 0, total: 25 }));
    const c = gasBarContent(view(l), { marks: [], zone: null, noMatch: [{ label: "v113", ver: "113", differing: ["pages/Index.html"] }] }, "main");
    expect(c.tone).toBe("bad");
    expect(text(c)).toBe("Live: v113 matches no commit. Only 0 of its 25 files are in any commit, so it was probably built at deploy time and not committed.");
  });
  it("only warns about the newest numbered version being behind, not an older lagging one", () => {
    const l: GasLive = { projects: [{ name: "", totalVersions: 2, deployments: [dep("97", "4be91d0aaaa"), dep("90", "1d7a5c3bbbb")] }] };
    const markers: GasMarkers = {
      marks: [mark({ x: 400 }), mark({ hash: "1d7a5c3bbbb", shortHash: "1d7a5c3", ver: "90", label: "v90", x: 100, notLive: 3 })],
      zone: null,
      noMatch: [],
    };
    expect(gasBarContent(view(l), markers, "main").tone).toBe("ok");
  });
  it("keeps showing a result and adds the reason when a refresh failed (stale)", () => {
    const l: GasLive = {
      projects: [{ name: "", totalVersions: 1, staleError: "offline", deployments: [{ ver: "97", label: "v97", matchHash: "4be91d0aaaa", differing: [], staleError: "quota" }] }],
    };
    const c = gasBarContent(view(l), { marks: [mark()], zone: null, noMatch: [] }, "main");
    expect(c.tone).toBe("warn");
    expect(text(c)).toContain("Live: v97 matches 4be91d0 on main. Up to date.");
    expect(text(c)).toContain("Couldn't refresh v97: quota");
    expect(text(c)).toContain("Couldn't refresh Apps Script: offline");
  });
  it("labels @HEAD as pushed code", () => {
    const l = live(dep("HEAD", "4be91d0aaaa"));
    const c = gasBarContent(view(l), { marks: [mark({ ver: "HEAD", label: "pushed" })], zone: null, noMatch: [] }, "main");
    expect(text(c)).toBe("Pushed code matches 4be91d0 on main.");
  });
});

describe("renderGasBar", () => {
  it("fills the host with tone class, a line per row, and bold/code spans", () => {
    const host = document.createElement("div");
    renderGasBar(host, { tone: "warn", checking: false, lines: [[{ text: "Live: ", kind: "b" }, { text: "4be91d0", kind: "code" }, { text: " ok" }]] });
    expect(host.className).toBe("cd-gas-bar cd-gas-warn");
    expect(host.querySelectorAll(".cd-gas-line")).toHaveLength(1);
    expect(host.querySelector("b")!.textContent).toBe("Live: ");
    expect(host.querySelector("code")!.textContent).toBe("4be91d0");
  });
  it("shows an animated loading bar while checking", () => {
    const host = document.createElement("div");
    renderGasBar(host, { tone: "idle", checking: true, lines: [[{ text: "Checking Apps Script…" }]] });
    expect(host.querySelector(".cd-loading-bar.cd-loading-on")).not.toBeNull();
  });
  it("replaces its old content on every call", () => {
    const host = document.createElement("div");
    renderGasBar(host, { tone: "ok", checking: false, lines: [[{ text: "a" }]] });
    renderGasBar(host, { tone: "ok", checking: false, lines: [[{ text: "b" }]] });
    expect(host.querySelectorAll(".cd-gas-line")).toHaveLength(1);
  });
});
