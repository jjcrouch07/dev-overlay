// test/views/dashboard-render.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderDashboard, renderToolbar } from "../../src/views/dashboard-render";
import { addGroup, assignRepo, type Grouping } from "../../src/repo-groups";
import type { RepoSummary } from "../../src/types";

const wt = (over = {}) => ({
  path: "/vault/sample-repo",
  branch: "main",
  isMain: true,
  lastCommitHash: "abc1234",
  lastCommitMessage: "init",
  lastCommitDate: "2026-01-01T00:00:00Z",
  ...over,
});
const repo = (name: string, over: Partial<RepoSummary> = {}): RepoSummary => ({
  name,
  path: `/vault/${name}`,
  activity: "idle",
  worktrees: [wt({ path: `/vault/${name}` })],
  ...over,
});
const repos: RepoSummary[] = [repo("sample-repo", { activity: "active" })];
const noop = { onOpenRepo: () => {}, onStartClaudeCode: () => {} };
const empty: Grouping = { groups: [], assignment: {} };

describe("renderDashboard: rows", () => {
  it("renders one row per repo with its name inside a single plain section when there are no groups", () => {
    const container = document.createElement("div");
    renderDashboard(container, repos, noop);
    expect(container.querySelectorAll(".cd-group")).toHaveLength(1);
    expect(container.querySelector(".cd-group-name")!.textContent).toBe("Repos");
    const rows = container.querySelectorAll(".cd-group-row");
    expect(rows).toHaveLength(1);
    expect(rows[0].querySelector(".cd-row-name")!.textContent).toBe("sample-repo");
    expect(container.querySelector(".cd-card")).toBeNull();
  });

  it("shows the newest commit time across the repo's worktrees", () => {
    const container = document.createElement("div");
    const r = repo("a", { worktrees: [wt({ lastCommitDate: "2026-01-01T00:00:00Z" }), wt({ isMain: false, lastCommitDate: "2026-01-01T00:20:00Z" })] });
    renderDashboard(container, [r], noop, new Date("2026-01-01T00:30:00Z").getTime());
    expect(container.querySelector(".cd-row-time")!.textContent).toBe("10m ago");
  });

  it("marks a repo with an agent running with a green dot, a recent one differently and the rest plain", () => {
    const container = document.createElement("div");
    renderDashboard(container, [repo("a", { activity: "active" }), repo("b", { activity: "recent" }), repo("c", { activity: "idle" })], noop);
    const dots = [...container.querySelectorAll(".cd-row-dot")].map((d) => d.className);
    expect(dots[0]).toContain("cd-row-dot-active");
    expect(dots[1]).toContain("cd-row-dot-recent");
    expect(dots[2]).toContain("cd-row-dot-idle");
  });

  it("shows no activity dot colour for a repo that never had a Claude Code session", () => {
    const container = document.createElement("div");
    renderDashboard(container, [repo("a", { activity: "idle", hasSessionHistory: false })], noop);
    expect(container.querySelector(".cd-row-dot")!.className).toContain("cd-row-dot-idle");
  });

  it("keeps the branch and last commit message in the row's tooltip", () => {
    const container = document.createElement("div");
    renderDashboard(container, repos, noop);
    const title = container.querySelector(".cd-group-row")!.getAttribute("title")!;
    expect(title).toContain("sample-repo");
    expect(title).toContain("main · init");
  });

  it("falls back to the short commit hash for a detached HEAD in the tooltip", () => {
    const container = document.createElement("div");
    renderDashboard(container, [repo("a", { worktrees: [wt({ branch: null })] })], noop);
    expect(container.querySelector(".cd-group-row")!.getAttribute("title")).toContain("abc1234 · init");
  });

  it("shows an empty-state message when there are no repos", () => {
    const container = document.createElement("div");
    renderDashboard(container, [], noop);
    expect(container.querySelector(".cd-empty")).not.toBeNull();
    expect(container.querySelectorAll(".cd-group-row")).toHaveLength(0);
  });

  it("shows an unavailable repo with a red dot and its error in the tooltip, and does not open it", () => {
    const container = document.createElement("div");
    const onOpenRepo = vi.fn();
    renderDashboard(container, [repo("broken", { worktrees: [], error: "EACCES" })], { ...noop, onOpenRepo });
    const row = container.querySelector(".cd-group-row") as HTMLElement;
    expect(row.querySelector(".cd-row-dot")!.className).toContain("cd-row-dot-error");
    expect(row.getAttribute("title")).toContain("unavailable — EACCES");
    expect(row.querySelector(".cd-row-start")).toBeNull();
    row.click();
    expect(onOpenRepo).not.toHaveBeenCalled();
  });
});

describe("renderDashboard: row details", () => {
  const two = repo("multi", {
    worktrees: [wt({ path: "/vault/multi", branch: "main", lastCommitMessage: "Fix the tick", lastCommitDate: "2026-01-01T00:00:00Z" }), wt({ path: "/vault/multi/.claude/worktrees/x", isMain: false, branch: "feature/x", lastCommitMessage: "WIP" })],
  });

  it("shows the main worktree's branch and last commit message on the row", () => {
    const container = document.createElement("div");
    renderDashboard(container, [two], noop);
    expect(container.querySelector(".cd-row-branch")!.textContent).toBe("main");
    expect(container.querySelector(".cd-row-message")!.textContent).toBe("Fix the tick");
  });

  it("falls back to the short hash as the branch for a detached HEAD", () => {
    const container = document.createElement("div");
    renderDashboard(container, [repo("a", { worktrees: [wt({ branch: null })] })], noop);
    expect(container.querySelector(".cd-row-branch")!.textContent).toBe("abc1234");
  });

  it("counts worktrees only when there is more than one", () => {
    const container = document.createElement("div");
    renderDashboard(container, [two, repo("solo")], noop);
    const rows = container.querySelectorAll(".cd-group-row");
    expect(rows[0].querySelector(".cd-row-worktrees")!.textContent).toBe("2 worktrees");
    expect(rows[1].querySelector(".cd-row-worktrees")).toBeNull();
  });

  it("lists the details in a fixed order: dot, name, branch, message, worktrees, time, actions", () => {
    const container = document.createElement("div");
    renderDashboard(container, [two], { ...noop, onRepoMenu: () => {} });
    const order = [...container.querySelector(".cd-group-row")!.children].map((c) => c.className.split(" ")[0]);
    expect(order).toEqual(["cd-row-dot", "cd-row-name", "cd-row-branch", "cd-row-message", "cd-row-worktrees", "cd-row-time", "cd-row-actions"]);
  });

  it("keeps the columns when a repo has no worktrees to describe", () => {
    const container = document.createElement("div");
    renderDashboard(container, [repo("empty", { worktrees: [] })], noop);
    const row = container.querySelector(".cd-group-row")!;
    expect(row.querySelector(".cd-row-branch")!.textContent).toBe("");
    expect(row.querySelector(".cd-row-message")!.textContent).toBe("");
  });

  it("shows only the name and an error dot for an unavailable repo", () => {
    const container = document.createElement("div");
    renderDashboard(container, [repo("bad", { worktrees: [], error: "boom" })], noop);
    const row = container.querySelector(".cd-group-row")!;
    expect(row.querySelector(".cd-row-branch")).toBeNull();
    expect(row.querySelector(".cd-row-message")).toBeNull();
    expect(row.querySelector(".cd-row-worktrees")).toBeNull();
  });
});

describe("renderDashboard: groups", () => {
  const names = ["a", "b", "c", "d"];
  const list = names.map((n) => repo(n));
  let g: Grouping = empty;
  g = addGroup(addGroup(g, "HCS").grouping, "Personal").grouping;
  g = assignRepo(assignRepo(assignRepo(g, "/vault/d", "hcs"), "/vault/b", "hcs"), "/vault/a", "personal");

  it("draws one card per group in order, then Other, each with a coloured square and a repo count", () => {
    const container = document.createElement("div");
    renderDashboard(container, list, noop, Date.now(), g);
    const cards = [...container.querySelectorAll<HTMLElement>(".cd-group")];
    expect(cards.map((c) => c.querySelector(".cd-group-name")!.textContent)).toEqual(["HCS", "Personal", "Other"]);
    expect(cards.map((c) => c.querySelector(".cd-group-count")!.textContent)).toEqual(["2 repos", "1 repo", "1 repo"]);
    expect(cards[0].style.getPropertyValue("--cd-group-color")).toBe(g.groups[0].color);
    expect(cards[0].dataset.groupId).toBe("hcs");
    expect([...cards[0].querySelectorAll(".cd-row-name")].map((n) => n.textContent)).toEqual(["b", "d"]);
  });

  it("lists every repo of a group, however many: nothing is folded away", () => {
    const many = Array.from({ length: 30 }, (_, i) => repo(`r${i}`));
    let big = addGroup(empty, "HCS").grouping;
    for (const r of many) big = assignRepo(big, r.path, "hcs");
    const container = document.createElement("div");
    renderDashboard(container, many, noop, Date.now(), big);
    expect(container.querySelectorAll(".cd-group-row")).toHaveLength(30);
    expect(container.querySelector(".cd-group-more")).toBeNull();
  });

  it("tells you how to fill an empty group", () => {
    const container = document.createElement("div");
    const only = addGroup(empty, "Empty").grouping;
    renderDashboard(container, [repo("x")], noop, Date.now(), only);
    const card = container.querySelector('.cd-group[data-group-id="empty"]')!;
    expect(card.querySelector(".cd-group-empty")!.textContent).toContain("⋯");
    expect(card.querySelector(".cd-group-count")!.textContent).toBe("0 repos");
  });
});

describe("renderDashboard: actions", () => {
  it("opens the repo when its row is clicked, or Enter is pressed on it", () => {
    const container = document.createElement("div");
    const onOpenRepo = vi.fn();
    renderDashboard(container, repos, { ...noop, onOpenRepo });
    const row = container.querySelector(".cd-group-row") as HTMLElement;
    expect(row.tabIndex).toBe(0);
    row.click();
    row.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(onOpenRepo).toHaveBeenCalledTimes(2);
    expect(onOpenRepo).toHaveBeenCalledWith(repos[0]);
  });

  it("starts Claude Code from the row's ▶ button without opening the repo", () => {
    const container = document.createElement("div");
    const onOpenRepo = vi.fn();
    const onStartClaudeCode = vi.fn();
    renderDashboard(container, repos, { onOpenRepo, onStartClaudeCode });
    const button = container.querySelector(".cd-row-start") as HTMLButtonElement;
    expect(button.getAttribute("aria-label")).toBe("Start Claude Code in sample-repo");
    button.click();
    expect(onStartClaudeCode).toHaveBeenCalledWith("/vault/sample-repo");
    expect(onOpenRepo).not.toHaveBeenCalled();
  });

  it("opens the repo menu from ⋯ and from a right click, never opening the repo", () => {
    const container = document.createElement("div");
    const onOpenRepo = vi.fn();
    const onRepoMenu = vi.fn();
    renderDashboard(container, repos, { ...noop, onOpenRepo, onRepoMenu });
    const more = container.querySelector(".cd-row-more") as HTMLButtonElement;
    expect(more.getAttribute("aria-label")).toBe("More actions for sample-repo");
    more.click();
    expect(onRepoMenu).toHaveBeenCalledWith(repos[0], expect.any(MouseEvent));
    (container.querySelector(".cd-group-row") as HTMLElement).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(onRepoMenu).toHaveBeenCalledTimes(2);
    expect(onOpenRepo).not.toHaveBeenCalled();
  });

  it("has no ⋯ button when no menu handler is given", () => {
    const container = document.createElement("div");
    renderDashboard(container, repos, noop);
    expect(container.querySelector(".cd-row-more")).toBeNull();
  });

  it("an unavailable repo still gets the ⋯ menu so it can be hidden", () => {
    const container = document.createElement("div");
    renderDashboard(container, [repo("bad", { worktrees: [], error: "boom" })], { ...noop, onRepoMenu: () => {} });
    expect(container.querySelector(".cd-group-row .cd-row-more")).not.toBeNull();
  });

  describe("double-submit guard on Start Claude Code", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("disables the button immediately on click and re-enables it after a cooldown", () => {
      const container = document.createElement("div");
      const onStartClaudeCode = vi.fn();
      renderDashboard(container, repos, { onOpenRepo: () => {}, onStartClaudeCode });
      const button = container.querySelector(".cd-row-start") as HTMLButtonElement;

      button.click();
      expect(onStartClaudeCode).toHaveBeenCalledTimes(1);
      expect(button.disabled).toBe(true);

      button.click(); // ignored while disabled
      expect(onStartClaudeCode).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(3000);
      expect(button.disabled).toBe(false);
    });
  });
});

describe("renderToolbar", () => {
  it("draws a New project button that calls back, with an accessible name", () => {
    const container = document.createElement("div");
    const onNew = vi.fn();
    renderToolbar(container, onNew);
    const button = container.querySelector(".cd-dash-bar .cd-new-project") as HTMLButtonElement;
    expect(button.textContent).toBe("New project");
    expect(button.getAttribute("aria-label")).toBe("Create or clone a project");
    button.click();
    expect(onNew).toHaveBeenCalledTimes(1);
  });
});
