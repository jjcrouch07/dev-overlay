import { describe, it, expect, beforeEach } from "vitest";
import { buildBranchTreeModel } from "../../src/graph/branch-tree-model";
import { createBranchTreeState, mountBranchTree } from "../../src/views/branch-tree-draw";
import type { BranchTip, CommitInfo } from "../../src/types";

const day = (n: number) => `2026-10-${String(n).padStart(2, "0")}T12:00:00Z`;
const c = (hash: string, parents: string[], d: number, message = hash): CommitInfo => ({ hash, parents, refs: [], message, authorDate: day(d) });
const tip = (name: string, tipHash: string): BranchTip => ({ name, tipHash });

const model = buildBranchTreeModel({
  repoName: "app",
  commits: [c("o1", ["m2"], 8), c("m2", ["m1"], 7), c("f1", ["m1"], 6), c("m1", [], 1)],
  localTips: [tip("main", "m2"), tip("feat/open", "o1"), tip("feat/other", "f1")],
  remoteTips: [],
  trunkName: "main",
  mergeTarget: "main",
  hasOrigin: false,
});

let host: HTMLElement;
const bar = () => host.querySelector<HTMLElement>('[data-r="bar"]')!;
const row = (name: string) => host.querySelector<HTMLElement>(`.bt-row[data-i="${indexOf(name)}"]`)!;
const indexOf = (name: string) => [...host.querySelectorAll<HTMLElement>(".bt-row")].findIndex((r) => r.textContent?.includes(name));
const click = (el: Element) => el.dispatchEvent(new MouseEvent("click", { bubbles: true }));

beforeEach(() => {
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.append(host);
});

describe("mountBranchTree: the Branch Dashboard", () => {
  it("draws the tiles, the health pills, the zoom controls, the overview strip, the board and the detail bar", () => {
    mountBranchTree(host, model, createBranchTreeState(), { now: Date.parse(day(9)) });
    expect(host.querySelectorAll(".bt-gb")).toHaveLength(3);
    expect(host.querySelector(".bt-hl")).not.toBeNull();
    expect([...host.querySelectorAll(".bt-z .bt-btn")].map((b) => b.textContent)).toEqual(["−", "Full", "Last commit", "+"]);
    expect(host.querySelector(".bt-ov svg")).not.toBeNull();
    expect(host.querySelectorAll(".bt-oc")).toHaveLength(2);
    expect(bar().textContent).toContain("2 open, 0 merged.");
  });

  it("shows the open branches as cards with their commit count", () => {
    mountBranchTree(host, model, createBranchTreeState());
    expect(host.textContent).toContain("OPEN · 1 commit");
    expect(host.textContent).toContain("feat/open");
  });

  it("opens the detail bar when a row is clicked and switches when another is", () => {
    mountBranchTree(host, model, createBranchTreeState());
    click(row("feat/open"));
    expect(bar().textContent).toContain("feat/open");
    expect(bar().textContent).toContain("open");
    expect(host.querySelector('[data-r="clr"]')).not.toBeNull();
    click(row("feat/other"));
    expect(bar().textContent).toContain("feat/other");
  });

  it("closes on a second click of the same row, the Clear button, Escape, or a click on empty space", () => {
    mountBranchTree(host, model, createBranchTreeState());
    click(row("feat/open"));
    click(row("feat/open"));
    expect(host.querySelector('[data-r="clr"]')).toBeNull();

    click(row("feat/open"));
    click(host.querySelector('[data-r="clr"]')!);
    expect(host.querySelector('[data-r="clr"]')).toBeNull();

    click(row("feat/open"));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(host.querySelector('[data-r="clr"]')).toBeNull();

    click(row("feat/open"));
    click(host.querySelector(".bt")!);
    expect(host.querySelector('[data-r="clr"]')).toBeNull();

    click(row("feat/open"));
    click(document.body);
    expect(host.querySelector('[data-r="clr"]')).toBeNull();
  });

  it("keeps the selection and the zoom across a redraw, and stops listening once unmounted", () => {
    const state = createBranchTreeState();
    const unmount = mountBranchTree(host, model, state);
    click(row("feat/open"));
    click(host.querySelector('[data-k="in"]')!);
    const range = state.range;
    unmount();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(state.selected).toBe("feat/open");
    mountBranchTree(host, model, state);
    expect(state.range).toEqual(range);
    expect(host.querySelector('[data-r="clr"]')).not.toBeNull();
  });

  it("says what is wrong: deleted on GitHub, uncommitted files, stashes, never pushed", () => {
    const m = buildBranchTreeModel({
      repoName: "app",
      commits: [c("a", ["m1"], 5), c("b", ["m1"], 6), c("m1", [], 1)],
      localTips: [tip("main", "m1"), tip("feat/gone", "a"), tip("feat/dirty", "b")],
      remoteTips: [tip("main", "m1")],
      trunkName: "main",
      mergeTarget: "main",
      gone: ["feat/gone"],
      dirty: { "feat/dirty": 4 },
      stashes: 2,
      checkedOut: ["feat/dirty"],
      hasOrigin: true,
    });
    mountBranchTree(host, m, createBranchTreeState());
    const text = host.textContent ?? "";
    expect(text).toContain("deleted on GitHub, unmerged");
    expect(text).toContain("4 files uncommitted");
    expect(text).toContain("4 uncommitted files");
    expect(text).toContain("2 stashes");
  });

  it("calls the remote by its own name", () => {
    mountBranchTree(host, model, createBranchTreeState(), { remoteName: "GitLab" });
    expect(host.textContent).not.toContain("GitHub");
  });

  it("shows a merged branch as a slim row with where it went", () => {
    const m = buildBranchTreeModel({
      repoName: "app",
      commits: [c("mg", ["m1", "f1"], 9, "Merge feat/done"), c("f1", ["m1"], 5), c("m1", [], 1)],
      localTips: [tip("main", "mg"), tip("feat/done", "f1")],
      remoteTips: [],
      trunkName: "main",
      mergeTarget: "main",
      hasOrigin: false,
    });
    mountBranchTree(host, m, createBranchTreeState());
    expect(host.textContent).toContain("✓ merged into main");
    expect(host.querySelectorAll(".bt-mk").length).toBe(1);
  });

  it("escapes branch names", () => {
    const evil = buildBranchTreeModel({
      repoName: "app",
      commits: [c("a", ["m1"], 3), c("m1", [], 1)],
      localTips: [tip("main", "m1"), tip("<img src=x onerror=alert(1)>", "a")],
      remoteTips: [],
      trunkName: "main",
      mergeTarget: "main",
      hasOrigin: false,
    });
    mountBranchTree(host, evil, createBranchTreeState());
    expect(host.querySelector("img")).toBeNull();
  });
});
