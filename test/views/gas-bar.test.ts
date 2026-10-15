import { describe, it, expect, vi } from "vitest";
import { gasBarContent, renderGasBar } from "../../src/views/gas-bar";
import type { GasMarkers, GasMark } from "../../src/graph/gas-markers";
import type { GasLive, GasView, GasDeploymentResult } from "../../src/gas/types";
import { APP_PALETTE, LEGACY_COLOR } from "../../src/gas/gas-colors";

const mark = (over: Partial<GasMark> = {}): GasMark => ({ hash: "4be91d0aaaa", shortHash: "4be91d0", rowId: "main", x: 0, y: 0, label: "v97", ver: "97", project: "", onMain: true, notLive: 0, color: "#4f9df0", legacy: false, ...over });
const dep = (ver: string, matchHash: string | null, extra: Partial<GasDeploymentResult> = {}): GasDeploymentResult => ({ ver, label: ver === "HEAD" ? "pushed" : `v${ver}`, matchHash, differing: [], ...extra });
const live = (...deployments: GasDeploymentResult[]): GasLive => ({ projects: [{ name: "", deployments, totalVersions: deployments.filter((d) => d.ver !== "HEAD").length }] });
const view = (l: GasLive): GasView => ({ checking: false, live: l });
const none: GasMarkers = { marks: [], noMatch: [] };
const markers = (...m: GasMark[]): GasMarkers => ({ marks: m, noMatch: [] });

describe("gasBarContent", () => {
  it("says it is checking on the first check", () => {
    const c = gasBarContent({ checking: true }, none, "main");
    expect(c).toMatchObject({ tone: "idle", checking: true, chips: [] });
    expect(c.notes).toEqual(["Checking Apps Script…"]);
  });
  it("shows the error as a note when there is no earlier result", () => {
    const c = gasBarContent({ checking: false, error: "clasp not found. Set its path in plugin settings." }, none, "main");
    expect(c.tone).toBe("bad");
    expect(c.chips).toEqual([]);
    expect(c.notes[0]).toContain("clasp not found. Set its path in plugin settings.");
  });

  it("up to date: a green chip", () => {
    const c = gasBarContent(view(live(dep("97", "4be91d0aaaa"))), markers(mark()), "main");
    expect(c.chips).toHaveLength(1);
    expect(c.chips[0]).toMatchObject({ label: "v97", text: "up to date", tone: "ok", badge: "✓", title: "v97 matches 4be91d0 on main. Up to date.", pushedAhead: false });
    expect(c.tone).toBe("ok");
  });
  it("behind main: an amber chip with the count", () => {
    const c = gasBarContent(view(live(dep("97", "4be91d0aaaa"))), markers(mark({ notLive: 4 })), "main");
    expect(c.chips[0]).toMatchObject({ text: "4 behind", tone: "warn", badge: "4" });
    expect(c.chips[0].title).toBe("v97 matches 4be91d0 on main. 4 commits on main not live yet.");
  });
  it("behind counts only the commits that touched the app, and says how many main has in total", () => {
    const c = gasBarContent(view(live(dep("97", "4be91d0aaaa", { relevantBehind: 2 }))), markers(mark({ notLive: 40, relevant: 2 })), "main");
    expect(c.chips[0]).toMatchObject({ text: "2 behind", tone: "warn" });
    expect(c.chips[0].title).toBe("v97 matches 4be91d0 on main. 2 commits on main changed this app since it was deployed (40 on main in total).");
  });
  it("is up to date when newer commits on main never touched the app", () => {
    const c = gasBarContent(view(live(dep("97", "4be91d0aaaa", { relevantBehind: 0 }))), markers(mark({ notLive: 40, relevant: 0 })), "main");
    expect(c.chips[0]).toMatchObject({ text: "up to date", tone: "ok" });
    expect(c.chips[0].title).toBe("v97 matches 4be91d0 on main. Up to date: none of the 40 newer commits on main changed this app.");
  });
  it("falls back to every commit on main when the count for the app is unknown", () => {
    const c = gasBarContent(view(live(dep("97", "4be91d0aaaa"))), markers(mark({ notLive: 4 })), "main");
    expect(c.chips[0]).toMatchObject({ text: "4 behind" });
  });
  it("an approximate match names the files that differ in the tooltip", () => {
    const c = gasBarContent(view(live(dep("42", "4be91d0aaaa", { differing: ["server/Build.js"], same: 91, total: 92 }))), markers(mark({ ver: "42", label: "v42", notLive: 6 })), "main");
    expect(c.chips[0]).toMatchObject({ text: "6 behind", tone: "warn" });
    expect(c.chips[0].title).toBe("v42 matches 4be91d0 on main, except 1 file: server/Build.js. 6 commits on main not live yet.");
  });
  it("on a branch: an amber chip naming the branch in the tooltip", () => {
    const c = gasBarContent(view(live(dep("97", "4be91d0aaaa"))), markers(mark({ onMain: false, rowId: "lane:1", branchName: "feature/x" })), "main");
    expect(c.chips[0]).toMatchObject({ text: "on a branch", tone: "warn", badge: "branch" });
    expect(c.chips[0].title).toBe("v97 matches 4be91d0 on feature/x. Not on main yet.");
  });
  it("on a backup branch: says so, and that main may have been rebased since", () => {
    const m = mark({ onMain: false, rowId: "lane:1", branchName: "backup-before-rebase-20260918154824" });
    const c = gasBarContent(view(live(dep("97", "4be91d0aaaa"))), markers(m), "main");
    expect(c.chips[0]).toMatchObject({ text: "on a backup branch", tone: "warn", badge: "branch" });
    expect(c.chips[0].title).toBe("v97 matches 4be91d0 on backup-before-rebase-20260918154824, a backup branch. It is not on main, which may have been rebased since.");
  });
  it("almost no files in any commit: grey 'built at deploy', not red", () => {
    const c = gasBarContent(view(live(dep("113", null, { differing: ["pages/Index.html"], same: 0, total: 25 }))), none, "main");
    expect(c.chips[0]).toMatchObject({ text: "built at deploy", tone: "idle", badge: "–" });
    expect(c.chips[0].title).toBe("v113 matches no commit. Only 0 of its 25 files are in any commit, so it was probably built at deploy time and not committed.");
    expect(c.tone).toBe("idle");
  });
  it("no close commit: a red chip listing the files that differ (max 4)", () => {
    const c = gasBarContent(view(live(dep("7", null, { differing: ["A.js", "B.js", "C.js", "D.js", "E.js"], same: 15, total: 30 }))), none, "main");
    expect(c.chips[0]).toMatchObject({ text: "no match", tone: "bad", badge: "!" });
    expect(c.chips[0].title).toBe("v7 matches no commit. Differs from the newest commit on main: A.js, B.js, C.js, D.js and 1 more.");
    expect(c.tone).toBe("bad");
  });
  it("a version that failed to check, and a project that failed", () => {
    const l: GasLive = {
      projects: [
        { name: "builder", deployments: [dep("6", null, { error: "quota" })], totalVersions: 1 },
        { name: "runner", error: "Not logged in.", deployments: [], totalVersions: 0 },
      ],
    };
    const c = gasBarContent(view(l), none, "main");
    expect(c.chips.map((x) => [x.label, x.text, x.tone, x.title])).toEqual([
      ["builder v6", "can't check", "bad", "quota"],
      ["runner", "can't check", "bad", "Not logged in."],
    ]);
  });
  it("one chip per project, using the project name", () => {
    const l: GasLive = {
      projects: [
        { name: "fan", deployments: [dep("42", "4be91d0aaaa")], totalVersions: 1 },
        { name: "staff", deployments: [dep("343", "d3a4634bbbb")], totalVersions: 1 },
      ],
    };
    const c = gasBarContent(view(l), markers(mark({ ver: "42", label: "v42 · fan", project: "fan", notLive: 6 }), mark({ hash: "d3a4634bbbb", shortHash: "d3a4634", ver: "343", label: "v343 · staff", project: "staff", x: 5 })), "main");
    expect(c.chips.map((x) => [x.label, x.text])).toEqual([["fan v42", "6 behind"], ["staff v343", "up to date"]]);
  });
  it("marks a chip when the pushed code is ahead of the live version", () => {
    const l = live(dep("HEAD", "ca6b46baaaa"), dep("42", "3fb5ca8aaaa"));
    const c = gasBarContent(view(l), markers(mark({ hash: "3fb5ca8aaaa", shortHash: "3fb5ca8", ver: "42", label: "v42", notLive: 6 })), "main");
    expect(c.chips[0]).toMatchObject({ text: "6 behind · ↑ pushed", pushedAhead: true });
    expect(c.chips[0].title).toContain("Pushed ahead of live: ca6b46b.");
  });
  it("does not call pushed code ahead when it is the same commit as live", () => {
    const l = live(dep("HEAD", "3fb5ca8aaaa"), dep("42", "3fb5ca8aaaa"));
    const c = gasBarContent(view(l), markers(mark({ hash: "3fb5ca8aaaa", shortHash: "3fb5ca8", ver: "42", label: "v42" })), "main");
    expect(c.chips).toHaveLength(1);
    expect(c.chips[0].pushedAhead).toBe(false);
  });
  it("keeps the last good result, warns, and says why when a refresh failed (stale)", () => {
    const l: GasLive = { projects: [{ name: "", totalVersions: 1, staleError: "offline", deployments: [dep("97", "4be91d0aaaa", { staleError: "quota" })] }] };
    const c = gasBarContent(view(l), markers(mark()), "main");
    expect(c.chips[0].tone).toBe("warn");
    expect(c.chips[0].badge).toBe("!");
    expect(c.chips[0].title).toContain("Couldn't refresh: quota");
    expect(c.chips[0].title).toContain("Couldn't refresh: offline");
  });
  it("adds a note when a later check failed but an earlier result is still shown", () => {
    const c = gasBarContent({ checking: false, live: live(dep("97", "4be91d0aaaa")), error: "offline" }, markers(mark()), "main");
    expect(c.notes).toContain("Last check failed: offline");
    expect(c.tone).toBe("warn");
  });
  it("a project with no live deployment gets a grey 'nothing live' chip", () => {
    const c = gasBarContent(view({ projects: [{ name: "fan", deployments: [], totalVersions: 0 }] }), none, "main");
    expect(c.chips).toHaveLength(1);
    expect(c.chips[0]).toMatchObject({ label: "fan", text: "nothing live", tone: "idle", badge: "–", title: "No live deployment found.", pushedAhead: false });
  });
  it("says so when there is no project at all", () => {
    expect(gasBarContent(view({ projects: [] }), none, "main").notes).toEqual(["No live deployments found."]);
  });
});

describe("gasBarContent: app identity and the legacy script", () => {
  const two: GasLive = {
    projects: [
      { name: "", legacy: true, deployments: [dep("97", "4be91d0aaaa", { relevantBehind: 105 })], totalVersions: 1 },
      { name: "builder", deployments: [dep("144", "d3a4634bbbb")], totalVersions: 1 },
    ],
  };
  const ms = markers(mark({ notLive: 105, relevant: 105, color: "#7d8390", legacy: true }), mark({ hash: "d3a4634bbbb", shortHash: "d3a4634", ver: "144", label: "v144 · builder", project: "builder" }));
  it("gives each chip its app, a short name, its colour and a legacy flag", () => {
    const c = gasBarContent(view(two), ms, "main", { showLegacy: true });
    expect(c.chips.map((x) => [x.app, x.name, x.legacy])).toEqual([["", "root script", true], ["builder", "builder", false]]);
    expect(c.chips[1].color).toBe(APP_PALETTE[0]);
    expect(c.chips[0].color).toBe(LEGACY_COLOR);
  });
  it("leaves the legacy script out unless asked, and says it exists", () => {
    const c = gasBarContent(view(two), ms, "main");
    expect(c.chips.map((x) => x.app)).toEqual(["builder"]);
    expect(c).toMatchObject({ hasLegacy: true, legacyShown: false });
  });
  it("brings it back on request", () => {
    const c = gasBarContent(view(two), ms, "main", { showLegacy: true });
    expect(c.chips).toHaveLength(2);
    expect(c).toMatchObject({ hasLegacy: true, legacyShown: true });
  });
  it("lets a hidden legacy script have no say in the bar's overall tone", () => {
    expect(gasBarContent(view(two), ms, "main").tone).toBe("ok");
    expect(gasBarContent(view(two), ms, "main", { showLegacy: true }).tone).toBe("warn");
  });
  it("reports no legacy script when there is none", () => {
    expect(gasBarContent(view(live(dep("97", "4be91d0aaaa"))), markers(mark()), "main")).toMatchObject({ hasLegacy: false, legacyShown: false });
  });
});

describe("renderGasBar", () => {
  const chip = (over = {}) => ({ label: "fan v42", text: "6 behind", tone: "warn" as const, title: "the details", pushedAhead: false, app: "fan", name: "fan", badge: "6", color: "#e377b5", legacy: false, ...over });
  const content = { tone: "warn" as const, checking: false, notes: ["a note"], chips: [chip()], hasLegacy: false, legacyShown: false };
  it("fills the host with a chip per app, its tone, tooltip and the notes", () => {
    const host = document.createElement("div");
    renderGasBar(host, content);
    expect(host.className).toBe("cd-gas-bar cd-gas-warn");
    const el = host.querySelector(".cd-gas-chip.cd-gas-chip-warn") as HTMLElement;
    expect(el.getAttribute("title")).toBe("the details");
    expect(el.getAttribute("tabindex")).toBe("0");
    expect(host.querySelector(".cd-gas-note")!.textContent).toBe("a note");
  });
  it("shows an animated loading bar while checking", () => {
    const host = document.createElement("div");
    renderGasBar(host, { tone: "idle", checking: true, chips: [], notes: ["Checking Apps Script…"], hasLegacy: false, legacyShown: false });
    expect(host.querySelector(".cd-loading-bar.cd-loading-on")).not.toBeNull();
  });
  it("replaces its old content on every call", () => {
    const host = document.createElement("div");
    renderGasBar(host, content);
    renderGasBar(host, content);
    expect(host.querySelectorAll(".cd-gas-chip")).toHaveLength(1);
  });
  it("shows only the app's name and a status badge on a chip, with the app's colour dot", () => {
    const host = document.createElement("div");
    renderGasBar(host, content);
    const el = host.querySelector(".cd-gas-chip") as HTMLElement;
    expect(el.textContent).toBe("fan6");
    expect((el.querySelector(".cd-gas-dot") as HTMLElement).style.background).toBe("#e377b5");
    expect(el.querySelector(".cd-gas-badge")!.textContent).toBe("6");
  });
  it("says ↑ pushed on a chip whose pushed code is ahead, with no diamond", () => {
    const host = document.createElement("div");
    renderGasBar(host, { ...content, chips: [chip({ pushedAhead: true })] });
    expect(host.querySelector(".cd-gas-chip .cd-gas-pushed-mark")!.textContent).toBe("↑ pushed");
    expect(host.textContent).not.toContain("◇");
  });
  it("shows nothing about pushed code on a chip whose pushed code is not ahead", () => {
    const host = document.createElement("div");
    renderGasBar(host, { ...content, chips: [chip({ pushedAhead: false })] });
    expect(host.querySelector(".cd-gas-chip .cd-gas-pushed-mark")).toBeNull();
  });
  it("explains the colours in a legend under the chips", () => {
    const host = document.createElement("div");
    renderGasBar(host, content);
    const legend = host.querySelector(".cd-gas-legend")!;
    expect(legend.textContent).toContain("up to date");
    expect(legend.textContent).toContain("behind");
    expect(legend.textContent).toContain("no match");
    expect(legend.textContent).toContain("built at deploy");
    expect(legend.textContent).toContain("↑ pushed, not deployed");
    expect(legend.textContent).not.toContain("◇");
    expect(host.querySelector(".cd-gas-chips")!.nextElementSibling).toBe(legend);
  });
  it("has no legend when there are no chips", () => {
    const host = document.createElement("div");
    renderGasBar(host, { tone: "idle", checking: true, chips: [], notes: ["Checking Apps Script…"], hasLegacy: false, legacyShown: false });
    expect(host.querySelector(".cd-gas-legend")).toBeNull();
  });
  it("offers '+ legacy' only when there is a legacy script, and calls back on click", () => {
    const none = document.createElement("div");
    renderGasBar(none, content, { onToggleLegacy: () => {} });
    expect(none.querySelector(".cd-gas-legacy-toggle")).toBeNull();
    const host = document.createElement("div");
    const onToggleLegacy = vi.fn();
    renderGasBar(host, { ...content, hasLegacy: true }, { onToggleLegacy });
    const link = host.querySelector(".cd-gas-legacy-toggle") as HTMLButtonElement;
    expect(link.textContent).toBe("+ legacy");
    link.click();
    expect(onToggleLegacy).toHaveBeenCalledTimes(1);
  });
  it("says '− legacy' while it is shown", () => {
    const host = document.createElement("div");
    renderGasBar(host, { ...content, hasLegacy: true, legacyShown: true }, { onToggleLegacy: () => {} });
    expect(host.querySelector(".cd-gas-legacy-toggle")!.textContent).toBe("− legacy");
  });
  it("fades the other apps' marks on the graph while pointing at a chip", () => {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg") as SVGSVGElement;
    const g = document.createElementNS(NS, "g");
    g.setAttribute("class", "cd-gas-marks");
    for (const app of ["fan", "parent"]) {
      const c = document.createElementNS(NS, "circle");
      c.setAttribute("data-app", app);
      g.appendChild(c);
    }
    svg.appendChild(g);
    const host = document.createElement("div");
    renderGasBar(host, content, { svg });
    const el = host.querySelector(".cd-gas-chip") as HTMLElement;
    el.dispatchEvent(new MouseEvent("mouseenter"));
    expect(svg.querySelector('[data-app="parent"]')!.classList.contains("cd-gas-dim")).toBe(true);
    expect(svg.querySelector('[data-app="fan"]')!.classList.contains("cd-gas-dim")).toBe(false);
    el.dispatchEvent(new MouseEvent("mouseleave"));
    expect(svg.querySelector(".cd-gas-dim")).toBeNull();
  });
});
