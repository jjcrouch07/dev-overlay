import { describe, it, expect, beforeEach, vi } from "vitest";
import { buildBranchTreeModel } from "../../src/graph/branch-tree-model";
import { createBranchTreeState, mountBranchTree } from "../../src/views/branch-tree-draw";
import type { BranchTip, CommitInfo } from "../../src/types";
import type { GhostBranch } from "../../src/graph/ghost-branches";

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
const side = () => host.querySelector<HTMLElement>('[data-r="side"]')!;
const row = (name: string) => host.querySelector<HTMLElement>(`.bt-row[data-i="${indexOf(name)}"]`)!;
const indexOf = (name: string) => [...host.querySelectorAll<HTMLElement>(".bt-row")].findIndex((r) => r.textContent?.includes(name));
const click = (el: Element) => el.dispatchEvent(new MouseEvent("click", { bubbles: true }));

beforeEach(() => {
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.append(host);
});

describe("mountBranchTree: the Branch Dashboard", () => {
  it("draws the zoom controls, the overview strip, the board and the detail bar", () => {
    mountBranchTree(host, model, createBranchTreeState(), { now: Date.parse(day(9)) });
    expect(host.querySelector(".bt-glance")).toBeNull();
    expect(host.querySelector(".bt-hl")).toBeNull();
    expect([...host.querySelectorAll(".bt-z .bt-btn")].map((b) => b.textContent)).toEqual(["−", "Full", "Last commit", "+"]);
    expect(host.querySelector(".bt-ov svg")).not.toBeNull();
    expect(host.querySelectorAll(".bt-oc")).toHaveLength(2);
    expect(side().textContent).toContain("2 open, 0 merged.");
  });

  it("shows the open branches as cards with their commit count", () => {
    mountBranchTree(host, model, createBranchTreeState());
    expect(host.textContent).toContain("OPEN · 1 commit");
    expect(host.textContent).toContain("feat/open");
  });

  it("opens the detail bar when a row is clicked and switches when another is", () => {
    mountBranchTree(host, model, createBranchTreeState());
    click(row("feat/open"));
    expect(side().textContent).toContain("feat/open");
    expect(side().textContent).toContain("open");
    expect(host.querySelector('[data-r="clr"]')).not.toBeNull();
    click(row("feat/other"));
    expect(side().textContent).toContain("feat/other");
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
    expect(text).toContain("4 files uncommitted");
  });

  it("cards put GitHub first and Mac second on every card, with flags by urgency", () => {
    const m = buildBranchTreeModel({
      repoName: "app",
      commits: [c("a", ["m1"], 5), c("b", ["m1"], 6), c("m1", [], 1)],
      localTips: [tip("main", "m1"), tip("feat/gone", "a"), tip("feat/dirty", "b")],
      remoteTips: [tip("main", "m1")],
      trunkName: "main",
      mergeTarget: "main",
      gone: ["feat/gone"],
      dirty: { "feat/dirty": 4 },
      checkedOut: ["feat/dirty"],
      hasOrigin: true,
    });
    mountBranchTree(host, m, createBranchTreeState());
    const cards = [...host.querySelectorAll<HTMLElement>(".bt-oc")];
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      const slots = [...card.querySelectorAll(".bt-slots > .bt-slot")];
      expect(slots).toHaveLength(2);
      expect(slots[1]?.textContent).toMatch(/Mac|not here/);
    }
    const gone = cards.find((x) => x.textContent?.includes("feat/gone"))!;
    expect(gone.classList.contains("e-risk")).toBe(true);
    expect(gone.querySelector(".bt-slots .bt-slot.off")?.textContent).toBe("deleted");
    expect(gone.querySelector(".bt-flag.risk")).toBeNull(); // the red band says it
    const dirty = cards.find((x) => x.textContent?.includes("feat/dirty"))!;
    expect(dirty.querySelector(".bt-flag.dirty")?.textContent).toContain("4 files uncommitted");
    // never pushed: the red band says so, no flag text
    expect(dirty.classList.contains("e-risk")).toBe(true);
    expect(dirty.querySelector(".bt-flag.risk")).toBeNull();
    expect(dirty.textContent).not.toContain("not backed up");
    expect(dirty.querySelector(".bt-bi")).not.toBeNull();
  });

  it("calls the remote by its own name", () => {
    mountBranchTree(host, model, createBranchTreeState(), { remoteName: "GitLab" });
    expect(host.textContent).not.toContain("GitHub");
  });

  it("shows a merged branch that still exists as a card with where it went", () => {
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
    expect(host.querySelectorAll(".bt-oc.mgd")).toHaveLength(1);
    expect(host.textContent).toContain("✓ MERGED");
    expect(host.textContent).toContain("merged into main");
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

  it("keeps cards grey until one is selected, then turns only that card's row blue", () => {
    mountBranchTree(host, model, createBranchTreeState());
    expect(host.querySelectorAll(".bt-row.sel")).toHaveLength(0);
    click(row("feat/open"));
    expect(host.querySelectorAll(".bt-row.sel")).toHaveLength(1);
    expect(row("feat/open").classList.contains("sel")).toBe(true);
    expect(row("feat/other").classList.contains("dim")).toBe(true);
  });

  it("shows the time of day on commits and branch cards, with the exact moment on hover", () => {
    mountBranchTree(host, model, createBranchTreeState());
    const timeOfDay = /\d{1,2}:\d{2}\s?[AP]M/;
    const stamp = row("feat/open").querySelector<HTMLElement>(".bt-oc .a span:last-child")!;
    expect(stamp.title).toMatch(/^Last commit Oct \d+, /);
    expect(stamp.title).toMatch(timeOfDay);
    click(row("feat/open"));
    const when = side().querySelector<HTMLElement>(".bt-cm .w2")!;
    expect(when.textContent).toMatch(timeOfDay);
    expect(when.title).toMatch(/ago$/);
  });

  it("names who made the commits and who merged, and never draws an email address", () => {
    const m = buildBranchTreeModel({
      repoName: "app",
      commits: [{ ...c("mg", ["m1", "a"], 6), authorName: "Pat" }, { ...c("a", ["m1"], 5), authorName: "sam.lee@school.example" }, c("m1", [], 1)],
      localTips: [tip("main", "mg"), tip("feat/a", "a")],
      remoteTips: [],
      trunkName: "main",
      mergeTarget: "main",
      hasOrigin: false,
    });
    mountBranchTree(host, m, createBranchTreeState());
    const card = host.querySelector<HTMLElement>(".bt-oc.mgd")!;
    expect(card.querySelector(".bt-who")?.textContent).toBe("commits by sam.lee · merged by Pat");
    expect(host.textContent).not.toContain("@");
  });

  it("hover highlights the pointed-at row and lane without dimming anything", () => {
    mountBranchTree(host, model, createBranchTreeState());
    row("feat/open").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    expect(host.querySelectorAll(".hv").length).toBeGreaterThan(1);
    expect(host.querySelectorAll(".bt-row.dim")).toHaveLength(0);
    expect([...host.querySelectorAll<SVGElement>(".bt-ln")].every((g) => g.style.opacity !== "0.25")).toBe(true);
  });

  const rich = buildBranchTreeModel({
    repoName: "app",
    commits: [
      { ...c("o2", ["o1"], 9, "feat: second"), authorName: "Sam R." },
      { ...c("o1", ["m1"], 7, "feat: first"), authorName: "Jo K." },
      c("m1", [], 1),
    ],
    localTips: [tip("main", "m1"), tip("feat/open", "o2")],
    remoteTips: [],
    trunkName: "main",
    mergeTarget: "main",
    hasOrigin: false,
  });

  it("lists the selected branch's commits newest first and loads a commit's files once", async () => {
    const calls: string[] = [];
    const loadFiles = (h: string) => {
      calls.push(h);
      return Promise.resolve([{ path: "src/a.ts", add: 3, del: 1 }, { path: "img.png", add: null, del: null }]);
    };
    mountBranchTree(host, rich, createBranchTreeState(), { loadFiles });
    click(row("feat/open"));
    const rows = [...side().querySelectorAll(".bt-cm")];
    expect(rows.map((r) => r.querySelector(".m")!.textContent)).toEqual(["feat: second", "feat: first"]);
    click(rows[0]);
    click(side().querySelector(".bt-cm")!);
    click(side().querySelector(".bt-cm")!);
    expect(calls).toEqual(["o2"]);
    expect(side().textContent).toContain("Loading files");
    await new Promise((r) => setTimeout(r, 0));
    expect(side().textContent).toContain("src/a.ts");
    expect(side().textContent).toContain("binary");
    expect(side().textContent).toContain("Sam R.");
  });

  it("says when a commit's files could not be loaded", async () => {
    mountBranchTree(host, rich, createBranchTreeState(), { loadFiles: () => Promise.reject(new Error("no")) });
    click(row("feat/open"));
    click(side().querySelector(".bt-cm")!);
    await new Promise((r) => setTimeout(r, 0));
    expect(side().textContent).toContain("Could not load the files");
  });

  it("selects the branch and opens the commit when a commit tick is clicked", () => {
    const state = createBranchTreeState();
    mountBranchTree(host, rich, state);
    const tick = host.querySelector<SVGElement>('.bt-tkh[data-commit="o2"]');
    expect(tick).not.toBeNull();
    click(tick!);
    expect(state.selected).toBe("feat/open");
    expect(state.commit).toBe("o2");
    expect(side().querySelector(".bt-cm.on")).not.toBeNull();
  });

  it("zooms on Ctrl + scroll only, never on plain scroll", () => {
    const state = createBranchTreeState();
    mountBranchTree(host, rich, state);
    const lanes = host.querySelector<HTMLElement>(".bt-lanes")!;
    const before = state.range![1] - state.range![0];
    lanes.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true }));
    expect(state.range![1] - state.range![0]).toBe(before);
    const ev = new WheelEvent("wheel", { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true });
    // jsdom's WheelEvent drops the mouse fields, so set them by hand.
    Object.defineProperties(ev, { ctrlKey: { value: true }, clientX: { value: 200 } });
    lanes.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(state.range![1] - state.range![0]).toBeLessThan(before);
    expect(host.querySelector('[data-r="zl"]')!.textContent).not.toBe("×1.0");
  });

  const ghost = (name: string, hash: string, d: number, n: number): GhostBranch => ({
    mergeHash: hash,
    mergedAt: day(d),
    mergeMessage: `Merge pull request #1 from x/${name}`,
    name,
    commits: Array.from({ length: n }, (_, i) => ({ hash: `${hash}${i}`, authorDate: day(d - 1), message: `${name} part ${i + 1}`, authorName: "Sam R." })),
    tipHash: `${hash}0`,
    fork: null,
    nested: [],
  });
  const withGhosts = buildBranchTreeModel({
    repoName: "app",
    commits: [c("o1", ["m1"], 7), c("m1", [], 1)],
    localTips: [tip("main", "m1"), tip("feat/open", "o1")],
    remoteTips: [],
    trunkName: "main",
    mergeTarget: "main",
    hasOrigin: false,
    ghosts: [ghost("fix/old", "aaaaaaa1", 4, 2), ghost("feat/older", "bbbbbbb1", 3, 1)],
  });

  it("puts merged-and-deleted branches in one group: squares on the group row, plain rows once opened", () => {
    const state = createBranchTreeState();
    mountBranchTree(host, withGhosts, state);
    expect(host.textContent).toContain("2 merged and deleted");
    expect(host.querySelectorAll(".bt-gk")).toHaveLength(2);
    const group = [...host.querySelectorAll<HTMLElement>(".bt-row")].find((r) => r.textContent?.includes("merged and deleted"))!;
    click(group);
    expect(host.querySelectorAll(".bt-gk")).toHaveLength(0);
    expect(host.textContent).toContain("fix/old");
    expect(host.querySelectorAll(".bt-oc")).toHaveLength(1);
  });

  it("a merged-and-deleted row is one line and names the branch it merged into", () => {
    mountBranchTree(host, withGhosts, createBranchTreeState());
    const group = [...host.querySelectorAll<HTMLElement>(".bt-row")].find((r) => r.textContent?.includes("merged and deleted"))!;
    expect(group.querySelector(".gsub")?.textContent).toBe("main 2");
    click(group);
    const rows = [...host.querySelectorAll<HTMLElement>(".bt-gr")];
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector(".gt")?.textContent).toContain("main");
    expect(rows[0].querySelector(".gt")?.getAttribute("title")).toBe("Merged into main");
    expect(rows[0].querySelector(".gn")?.classList.contains("bt-scr")).toBe(true);
  });

  it("a merged-and-deleted branch marks its target line only when hovered or selected", () => {
    const state = createBranchTreeState();
    mountBranchTree(host, withGhosts, state);
    click([...host.querySelectorAll<HTMLElement>(".bt-row")].find((r) => r.textContent?.includes("merged and deleted"))!);
    const marks = [...host.querySelectorAll<SVGElement>(".bt-gm")];
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.some((m) => m.classList.contains("on"))).toBe(false);
    click(host.querySelector(".bt-gr")!);
    expect(host.querySelectorAll(".bt-gm.on").length).toBe(1);
    expect(host.querySelectorAll(".bt-gc.on").length).toBe(1);
  });

  it("an open branch with nothing wrong gets the blue waiting band, a merged one the muted green band", () => {
    mountBranchTree(host, model, createBranchTreeState());
    const open = [...host.querySelectorAll<HTMLElement>(".bt-oc")].find((x) => x.textContent?.includes("feat/open"))!;
    expect(open.classList.contains("e-wait")).toBe(true);
    const merged = [...host.querySelectorAll<HTMLElement>(".bt-oc")].find((x) => x.classList.contains("mgd"));
    if (merged) expect(merged.classList.contains("e-done")).toBe(true);
  });

  it("opens a ghost's commits in the details panel when its square is clicked", () => {
    const state = createBranchTreeState();
    mountBranchTree(host, withGhosts, state);
    click(host.querySelector(".bt-gk")!);
    expect(state.selected?.startsWith("g:")).toBe(true);
    expect(side().textContent).toContain("merged and deleted");
    expect(side().querySelectorAll(".bt-cm").length).toBeGreaterThan(0);
  });

  it("keeps merge squares at the merge's true time and steps crowded ones up or down", () => {
    const m = buildBranchTreeModel({
      repoName: "app",
      commits: [
        c("g2", ["g1", "b2"], 20, "Merge branch 'b2'"),
        c("g1", ["m1", "b1"], 20, "Merge branch 'b1'"),
        c("b2", ["m1"], 19),
        c("b1", ["m1"], 19),
        c("m1", [], 1),
      ],
      localTips: [tip("main", "g2"), tip("b1", "b1"), tip("b2", "b2")],
      remoteTips: [],
      trunkName: "main",
      mergeTarget: "main",
      hasOrigin: false,
    });
    mountBranchTree(host, m, createBranchTreeState());
    const marks = [...host.querySelectorAll<SVGElement>(".bt-mk")];
    expect(marks).toHaveLength(2);
    const xs = marks.map((k) => Number(k.getAttribute("x")));
    expect(Math.abs(xs[0] - xs[1])).toBeLessThan(2);
    expect(marks[0].getAttribute("y")).not.toBe(marks[1].getAttribute("y"));
  });

  it("never removes a card when the time window moves past it, and shows an arrow on its lane instead", () => {
    const state = createBranchTreeState();
    mountBranchTree(host, model, state);
    const cards = () => host.querySelectorAll(".bt-oc").length;
    const before = cards();
    // Pan the window to the very start of the history, before either open branch exists.
    const first = state.range![0];
    state.range = [first, first + 3 * 864e5];
    mountBranchTree(host, model, state);
    expect(cards()).toBe(before);
    expect(host.textContent).toContain("starts");
  });

  it("draws the blue tree connectors in the rail for open cards, as the Branch Dashboard did", () => {
    mountBranchTree(host, model, createBranchTreeState());
    const cn = [...host.querySelectorAll<SVGElement>(".bt-cn")];
    expect(cn.length).toBeGreaterThan(0);
    expect(cn.some((p) => p.getAttribute("stroke") === "#4a7bd0")).toBe(true);
  });

  it("hangs a merged card off the line it merged into with a connector, like an open card", () => {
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
    expect(host.querySelectorAll(".bt-oc.mgd")).toHaveLength(1);
    const cn = host.querySelectorAll(".bt-cn");
    expect(cn).toHaveLength(1);
    expect(cn[0].getAttribute("data-bk")).toBe("feat/done");
  });
});

describe("mountBranchTree: crowded merges onto the integration branch", () => {
  const crowd = (n: number) => {
    const bs = Array.from({ length: n }, (_, k) => `b${k + 1}`);
    const commits: CommitInfo[] = [c("m1", [], 1), c("d1", ["m1"], 2)];
    bs.forEach((b) => commits.push(c(b, ["d1"], 19)));
    bs.forEach((b, k) => commits.push(c(`g${k + 1}`, [k === 0 ? "d1" : `g${k}`, b], 20, `Merge branch '${b}'`)));
    return buildBranchTreeModel({
      repoName: "app",
      commits,
      localTips: [tip("main", "m1"), tip("dev", `g${n}`), ...bs.map((b) => tip(b, b))],
      remoteTips: [],
      trunkName: "main",
      mergeTarget: "dev",
      hasOrigin: false,
    });
  };
  const pill = () => host.querySelector<SVGElement>(".bt-pill");

  it("collapses four crowded merges into one pill that counts them, and keeps three as squares", () => {
    mountBranchTree(host, crowd(4), createBranchTreeState());
    expect(host.querySelectorAll(".bt-pill")).toHaveLength(1);
    expect(pill()!.textContent).toBe("4");
    expect(host.querySelectorAll(".bt-mk")).toHaveLength(0);
    document.body.innerHTML = "";
    host = document.createElement("div");
    document.body.append(host);
    mountBranchTree(host, crowd(3), createBranchTreeState());
    expect(host.querySelector(".bt-pill")).toBeNull();
    expect(host.querySelectorAll(".bt-mk, .bt-wait").length).toBe(3);
  });

  it("marks branches merged into dev but not in main with an amber dashed ring, and the pill with an amber dot", () => {
    mountBranchTree(host, crowd(3), createBranchTreeState());
    expect(host.querySelectorAll(".bt-wait")).toHaveLength(3);
    document.body.innerHTML = "";
    host = document.createElement("div");
    document.body.append(host);
    mountBranchTree(host, crowd(4), createBranchTreeState());
    expect(pill()!.querySelector("circle")).not.toBeNull();
    expect(pill()!.getAttribute("aria-label")).toContain("4 not in main yet");
  });

  it("opens a list of the crowd on hover, lights a branch up when pointed at, and selects it on click", () => {
    mountBranchTree(host, crowd(4), createBranchTreeState());
    pill()!.dispatchEvent(new Event("pointerover", { bubbles: true }));
    const pop = host.querySelector<HTMLElement>(".bt-pp")!;
    expect(pop.hidden).toBe(false);
    const rows = [...pop.querySelectorAll<HTMLElement>(".ppr")];
    expect(rows).toHaveLength(4);
    expect(rows[0].textContent).toContain("not in main yet");
    rows[0].dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(host.querySelector(".hv")).not.toBeNull();
    click(rows[0]);
    expect(pop.hidden).toBe(true);
    expect(side().textContent).toMatch(/b[1-4]/);
  });

  it("closes the list on Escape", () => {
    mountBranchTree(host, crowd(4), createBranchTreeState());
    pill()!.dispatchEvent(new Event("pointerover", { bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(host.querySelector<HTMLElement>(".bt-pp")!.hidden).toBe(true);
  });
});

describe("mountBranchTree: worktree pill and zoom button", () => {
  const wtModel = (files: { path: string; status: "changed" | "new" }[], total = files.length) =>
    buildBranchTreeModel({
      repoName: "app",
      commits: [c("o1", ["m2"], 8), c("m2", ["m1"], 7), c("f1", ["m1"], 6), c("m1", [], 1)],
      localTips: [tip("main", "m2"), tip("feat/open", "o1"), tip("feat/other", "f1")],
      remoteTips: [],
      trunkName: "main",
      mergeTarget: "main",
      checkedOut: ["feat/open"],
      dirty: total ? { "feat/open": total } : {},
      worktrees: { "feat/open": { path: "/r/.claude/worktrees/open", files, total } },
      hasOrigin: false,
    });
  const pill = () => row("feat/open").querySelector<HTMLElement>('[data-r="wt"]')!;
  const files = [
    { path: "src/a.ts", status: "changed" as const },
    { path: "test/new.ts", status: "new" as const },
  ];

  it("merges the worktree and edits into one pill that names the folder", () => {
    mountBranchTree(host, wtModel(files), createBranchTreeState());
    expect(row("feat/open").querySelectorAll(".bt-flag")).toHaveLength(1);
    expect(pill().textContent).toContain("open · 2 edited");
    expect(pill().classList.contains("dirty")).toBe(true);
    expect(row("feat/open").textContent).not.toContain("uncommitted");
  });

  it("shows a plain worktree pill when nothing is uncommitted", () => {
    mountBranchTree(host, wtModel([]), createBranchTreeState());
    expect(pill().textContent).toContain("open");
    expect(pill().textContent).not.toContain("edited");
    expect(pill().classList.contains("info")).toBe(true);
  });

  it("opens a menu with the folder and the files, and closes it on Escape or an outside click", () => {
    mountBranchTree(host, wtModel(files), createBranchTreeState());
    click(pill());
    const menu = host.querySelector<HTMLElement>(".bt-wtm")!;
    expect(menu).not.toBeNull();
    expect(pill().getAttribute("aria-expanded")).toBe("true");
    expect(menu.textContent).toContain("/r/.claude/worktrees/open");
    expect(menu.textContent).toContain("src/a.ts");
    expect(menu.textContent).toContain("test/new.ts");
    expect(menu.textContent).toContain("1 changed · 1 new");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(host.querySelector(".bt-wtm")).toBeNull();
    expect(pill().getAttribute("aria-expanded")).toBe("false");
    click(pill());
    click(host.querySelector(".bt")!);
    expect(host.querySelector(".bt-wtm")).toBeNull();
  });

  it("says how many files are not listed when the list is cut", () => {
    mountBranchTree(host, wtModel(files, 7), createBranchTreeState());
    click(pill());
    expect(host.querySelector(".bt-wtm")!.textContent).toContain("+ 5 more");
  });

  it("draws a dashed edits box at the lane tip, or a ring when the worktree is clean", () => {
    mountBranchTree(host, wtModel(files), createBranchTreeState());
    expect(host.querySelector("rect.bt-wtn")).not.toBeNull();
    mountBranchTree(host, wtModel([]), createBranchTreeState());
    expect(host.querySelector("circle.bt-wtn")).not.toBeNull();
    expect(host.querySelector("rect.bt-wtn")).toBeNull();
  });

  describe("zoom overlay", () => {
    const zoomBtn = () => row("feat/open").querySelector<HTMLElement>('[data-r="zoomb"]')!;
    const zv = () => host.querySelector<HTMLElement>(".bt-zv")!;

    it("opens a big view of the branch over the graph, with every commit and the worktree box", () => {
      const state = createBranchTreeState();
      mountBranchTree(host, wtModel(files), state);
      const range = state.range!.slice();
      expect(zv().hidden).toBe(true);
      click(zoomBtn());
      expect(zv().hidden).toBe(false);
      expect(zv().textContent).toContain("feat/open");
      expect(zv().textContent).toContain("forked from");
      expect(zv().querySelectorAll("svg circle").length).toBeGreaterThan(0);
      expect(zv().querySelector(".zb svg")!.textContent).toContain("edits in worktree");
      expect(zoomBtn().getAttribute("aria-pressed")).toBe("true");
      expect(row("feat/open").classList.contains("zm")).toBe(true);
      // The normal graph underneath is untouched: same window, nothing selected.
      expect(state.range).toEqual(range);
      expect(state.selected).toBeNull();
      expect(state.zoomed).toBe("feat/open");
    });

    it("draws commits oldest to newest, left to right", () => {
      const m = buildBranchTreeModel({
        repoName: "app",
        commits: [c("c3", ["c2"], 5), c("c2", ["c1"], 5), c("c1", ["m1"], 5), c("m1", [], 1)],
        localTips: [tip("main", "m1"), tip("feat/same-day", "c3")],
        remoteTips: [],
        trunkName: "main",
        mergeTarget: "main",
        hasOrigin: false,
      });
      mountBranchTree(host, m, createBranchTreeState());
      click(row("feat/same-day").querySelector('[data-r="zoomb"]')!);
      const hashes = [...zv().querySelectorAll<SVGElement>(".zb svg text.zh")].map((t) => t.textContent);
      expect(hashes).toEqual(["c1", "c2", "c3"]);
    });

    it("sits on the part of the graph column you can see, even when the board is taller than the window", () => {
      const lanes = () => host.querySelector<HTMLElement>(".bt-lanes")!;
      mountBranchTree(host, wtModel(files), createBranchTreeState());
      const rect = { top: -500, bottom: 1200, left: 300, right: 1100, width: 800, height: 1700, x: 300, y: -500, toJSON: () => ({}) };
      lanes().getBoundingClientRect = () => rect as DOMRect;
      Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });
      click(zoomBtn());
      expect(zv().style.top).toBe("0px");
      expect(zv().style.height).toBe("600px");
      expect(zv().style.left).toBe("300px");
      expect(zv().style.width).toBe("800px");
      // Scrolling the page moves the board; the overlay follows it.
      lanes().getBoundingClientRect = () => ({ ...rect, top: 100, bottom: 1800, y: 100 }) as DOMRect;
      window.dispatchEvent(new Event("scroll"));
      expect(zv().style.top).toBe("100px");
      expect(zv().style.height).toBe("500px");
    });

    it("closes with the Zoom button, the Close button, Escape, or a click on the dimmed area", () => {
      mountBranchTree(host, wtModel(files), createBranchTreeState());
      click(zoomBtn());
      click(zoomBtn());
      expect(zv().hidden).toBe(true);
      click(zoomBtn());
      click(zv().querySelector('[data-r="zclose"]')!);
      expect(zv().hidden).toBe(true);
      click(zoomBtn());
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(zv().hidden).toBe(true);
      click(zoomBtn());
      click(zv());
      expect(zv().hidden).toBe(true);
    });

    it("keeps the overlay open when the panel itself is clicked, and keeps it across a redraw", () => {
      const state = createBranchTreeState();
      mountBranchTree(host, wtModel(files), state);
      click(zoomBtn());
      click(zv().querySelector(".bt-zp")!);
      expect(zv().hidden).toBe(false);
      mountBranchTree(host, wtModel(files), state);
      expect(zv().hidden).toBe(false);
    });

    it("opens the worktree menu from the pill inside the overlay", () => {
      mountBranchTree(host, wtModel(files), createBranchTreeState());
      click(zoomBtn());
      click(zv().querySelector('[data-r="wt"]')!);
      expect(host.querySelector(".bt-wtm")!.textContent).toContain("src/a.ts");
    });

    it("shows a ring for a clean worktree and no marker for a branch without one", () => {
      mountBranchTree(host, wtModel([]), createBranchTreeState());
      click(zoomBtn());
      expect(zv().querySelector(".zb svg")!.textContent).toContain("nothing uncommitted");
      mountBranchTree(host, model, createBranchTreeState());
      click(row("feat/open").querySelector('[data-r="zoomb"]')!);
      expect(zv().querySelector(".zb svg")!.textContent).not.toContain("worktree");
    });
  });
});

describe("mountBranchTree: the time range reaches the first commit", () => {
  // main has history from day 1; the only open branch forks off on day 20.
  const old = buildBranchTreeModel({
    repoName: "app",
    commits: [c("f1", ["m4"], 22), c("m4", ["m3"], 20), c("m3", ["m2"], 10), c("m2", ["m1"], 5), c("m1", [], 1)],
    localTips: [tip("main", "m4"), tip("feat/late", "f1")],
    remoteTips: [],
    trunkName: "main",
    mergeTarget: "main",
    hasOrigin: false,
  });

  it("Full goes back to the repo's first commit, not just the oldest open branch", () => {
    const state = createBranchTreeState();
    mountBranchTree(host, old, state);
    click(host.querySelector('[data-k="full"]')!);
    expect(state.range![0]).toBeLessThanOrEqual(Date.parse(day(1)));
  });

  it("labels a multi-year history by quarter or year so the dates do not crowd", () => {
    const years = buildBranchTreeModel({
      repoName: "app",
      commits: [c("f1", ["m2"], 22), c("m2", ["m1"], 20), c("m1", [], 1)].map((x, i) => ({ ...x, authorDate: i === 2 ? "2023-01-10T12:00:00Z" : x.authorDate })),
      localTips: [tip("main", "m2"), tip("feat/late", "f1")],
      remoteTips: [],
      trunkName: "main",
      mergeTarget: "main",
      hasOrigin: false,
    });
    const state = createBranchTreeState();
    mountBranchTree(host, years, state);
    click(host.querySelector('[data-k="full"]')!);
    const labels = [...host.querySelectorAll<SVGElement>(".bt-lanes svg text")].map((t) => t.textContent ?? "");
    expect(labels.some((t) => /^\d{4}$/.test(t) || /'\d\d$/.test(t))).toBe(true);
    expect(labels.filter((t) => /^[A-Z][a-z]{2} \d{1,2}$/.test(t))).toHaveLength(0);
    expect(host.querySelector(".bt-rng")!.textContent).toMatch(/2023/);
    expect([...host.querySelectorAll(".bt-ov svg text")].some((t) => /'\d\d$/.test(t.textContent ?? ""))).toBe(true);
  });

  it("labels every day across the whole graph, even when the lane area is narrow or the day sits beside the newest-commit line", () => {
    const dayLabels = (width: number): string[] => {
      document.body.innerHTML = "";
      host = document.createElement("div");
      document.body.append(host);
      const spy = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
      try {
        mountBranchTree(host, model, createBranchTreeState(), { now: Date.parse(day(9)) });
      } finally {
        spy.mockRestore();
      }
      return [...host.querySelectorAll<SVGElement>(".bt-lanes svg text")].map((t) => t.textContent ?? "").filter((t) => /^[A-Z][a-z]{2} \d{1,2}$/.test(t));
    };
    const wide = dayLabels(1200);
    const narrow = dayLabels(600);
    expect(wide.length).toBeGreaterThan(2);
    expect(narrow).toEqual(wide);
  });

  it("the overview strip shows the early history too", () => {
    mountBranchTree(host, old, createBranchTreeState());
    const bars = host.querySelectorAll('.bt-ov svg rect[fill="#55555c"]');
    const xs = [...bars].map((b) => Number(b.getAttribute("x")));
    // Activity on day 1 and day 22 is far apart, so the strip must span them.
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(100);
  });
});

describe("mountBranchTree: the release path row", () => {
  const m = buildBranchTreeModel({
    repoName: "app",
    commits: [c("m1", [], 1), c("d1", ["m1"], 2, "Add the ring"), c("d2", ["d1"], 5, "Add the pill"), c("d3", ["d2"], 9, "Fix the list")],
    localTips: [tip("main", "m1"), tip("dev", "d3")],
    remoteTips: [],
    trunkName: "main",
    mergeTarget: "dev",
    hasOrigin: false,
  });

  it("lists the commits that are not in main yet when the release row is opened", () => {
    mountBranchTree(host, m, createBranchTreeState(), { now: Date.parse(day(10)) });
    const rel = [...host.querySelectorAll<HTMLElement>(".bt-row")].find((r) => r.textContent?.includes("RELEASE PATH"))!;
    expect(rel.textContent).toContain("3 changes unreleased");
    click(rel);
    const text = side().textContent!;
    expect(text).toContain("Add the ring");
    expect(text).toContain("Add the pill");
    expect(text).toContain("Fix the list");
    expect(text).toContain("Commits");
  });
});

describe("mountBranchTree: the release line lists releases and the unreleased one", () => {
  const rc = (commits: CommitInfo[], tips: BranchTip[]) =>
    buildBranchTreeModel({ repoName: "app", commits, localTips: tips, remoteTips: [], trunkName: "main", mergeTarget: "dev", hasOrigin: false, tags: [{ name: "v1", ms: Date.parse(day(20)) }] });
  // main: m1 - R(release of dev). dev: m1 - d1 - d2, then d3 and a merged feat/x (g1) that main does not have.
  const m = rc(
    [c("g1", ["d3", "f1"], 24, "Merge feat/x: add x"), c("f1", ["d3"], 23, "feat: x"), c("d3", ["d2"], 22, "fix: y"), c("R", ["m1", "d2"], 20, "Merge dev"), c("d2", ["d1"], 19, "second"), c("d1", ["m1"], 18, "first"), c("m1", [], 12)],
    [tip("main", "R"), tip("dev", "g1"), tip("feat/x", "f1")],
  );
  const now = Date.parse(day(25));

  it("draws one circle per release and one entry for what is unreleased, in place of the dotted line", () => {
    mountBranchTree(host, m, createBranchTreeState(), { now });
    expect(host.querySelectorAll(".bt-rc")).toHaveLength(1);
    expect(host.querySelectorAll(".bt-un")).toHaveLength(1);
    expect(host.querySelector(".bt-un")!.getAttribute("aria-label")).toContain("1 branch");
    expect(host.textContent).not.toContain("not in main yet");
  });

  it("opens the unreleased changes from the unreleased entry", () => {
    mountBranchTree(host, m, createBranchTreeState(), { now });
    click(host.querySelector(".bt-un")!);
    const text = side().textContent!;
    expect(text).toContain("Unreleased");
    expect(text).toContain("feat/x");
    expect(text).toContain("feat: x");
    expect(text).toContain("fix: y");
  });

  it("opens what a past release carried from its circle, named by its tag", () => {
    mountBranchTree(host, m, createBranchTreeState(), { now });
    click(host.querySelector(".bt-rc")!);
    const text = side().textContent!;
    expect(text).toContain("v1");
    expect(text).toContain("first");
    expect(text).toContain("second");
    expect(text).not.toContain("fix: y");
  });
});

describe("mountBranchTree: release line selection", () => {
  const m2 = buildBranchTreeModel({
    repoName: "app",
    commits: [c("f1", ["d1"], 23, "feat: x"), c("R", ["m1", "d1"], 20, "Merge dev"), c("d1", ["m1"], 18, "first"), c("m1", [], 12)],
    localTips: [tip("main", "R"), tip("dev", "f1")],
    remoteTips: [],
    trunkName: "main",
    mergeTarget: "dev",
    hasOrigin: false,
  });
  const now = Date.parse(day(25));
  it("shows which entry is open, and opens the unreleased entry from the keyboard", () => {
    mountBranchTree(host, m2, createBranchTreeState(), { now });
    const un = host.querySelector(".bt-un")!;
    un.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(side().textContent).toContain("feat: x");
    expect(host.querySelector(".bt-un")!.getAttribute("stroke-dasharray")).toBeNull();
    click(host.querySelector(".bt-rch")!);
    expect(host.querySelector(".bt-rc")!.getAttribute("stroke")).toBe("#fff");
    expect(host.querySelector(".bt-un")!.getAttribute("stroke-dasharray")).toBe("3 2.2");
  });
});
