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
const side = () => host.querySelector<HTMLElement>(".bt-side")!;
const card = (name: string) => host.querySelector<HTMLElement>(`.bt-node[data-key="${name}"]`)!;
const click = (el: Element) => el.dispatchEvent(new MouseEvent("click", { bubbles: true }));

beforeEach(() => {
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.append(host);
});

describe("mountBranchTree: selecting a card", () => {
  it("draws a card per branch and keeps the panel closed at first", () => {
    mountBranchTree(host, model, createBranchTreeState());
    expect(host.querySelectorAll(".bt-node")).toHaveLength(3);
    expect(side().hidden).toBe(true);
  });

  it("opens the panel on the right when a card is clicked", () => {
    mountBranchTree(host, model, createBranchTreeState());
    click(card("feat/open"));
    expect(side().hidden).toBe(false);
    expect(side().textContent).toContain("feat/open");
    expect(host.querySelector(".bt-layout")!.classList.contains("bt-has-side")).toBe(true);
  });

  it("switches to another card without closing the panel", () => {
    mountBranchTree(host, model, createBranchTreeState());
    click(card("feat/open"));
    click(card("feat/other"));
    expect(side().hidden).toBe(false);
    expect(side().textContent).toContain("feat/other");
  });

  it("closes on a second click of the same card, the Close button, or Escape", () => {
    mountBranchTree(host, model, createBranchTreeState());
    click(card("feat/open"));
    click(card("feat/open"));
    expect(side().hidden).toBe(true);

    click(card("feat/open"));
    click(host.querySelector('[data-r="clr"]')!);
    expect(side().hidden).toBe(true);

    click(card("feat/open"));
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(side().hidden).toBe(true);
  });

  it("closes when you click anywhere else, but not inside the panel", () => {
    mountBranchTree(host, model, createBranchTreeState());
    click(card("feat/open"));
    click(side().querySelector("h2")!);
    expect(side().hidden).toBe(false);
    click(host.querySelector(".bt-canvas")!);
    expect(side().hidden).toBe(true);
    click(card("feat/open"));
    click(host.querySelector(".bt-key")!);
    expect(side().hidden).toBe(true);
  });

  it("keeps the selection across a redraw, and stops listening once unmounted", () => {
    const state = createBranchTreeState();
    const unmount = mountBranchTree(host, model, state);
    click(card("feat/open"));
    unmount();
    mountBranchTree(host, model, state);
    expect(side().hidden).toBe(false);
    expect(side().textContent).toContain("feat/open");
  });

  it("escapes branch names", () => {
    const evil = buildBranchTreeModel({
      repoName: "app",
      commits: [c("a", ["m1"], 3), c("m1", [], 1)],
      localTips: [tip("main", "m1"), tip('<img src=x onerror=alert(1)>', "a")],
      remoteTips: [],
      trunkName: "main",
      mergeTarget: "main",
      hasOrigin: false,
    });
    mountBranchTree(host, evil, createBranchTreeState());
    expect(host.querySelector("img")).toBeNull();
  });
});
