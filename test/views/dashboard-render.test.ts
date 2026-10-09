// test/views/dashboard-render.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderDashboard } from "../../src/views/dashboard-render";
import type { RepoSummary } from "../../src/types";

const repos: RepoSummary[] = [
  {
    name: "sample-repo",
    path: "/vault/sample-repo",
    activity: "active",
    worktrees: [
      {
        path: "/vault/sample-repo",
        branch: "main",
        isMain: true,
        lastCommitHash: "abc1234",
        lastCommitMessage: "init",
        lastCommitDate: "2026-01-01T00:00:00Z",
      },
    ],
  },
];

describe("renderDashboard", () => {
  it("renders one card per repo with name, activity badge, and worktree rows", () => {
    const container = document.createElement("div");
    renderDashboard(container, repos, { onOpenRepo: () => {}, onStartClaudeCode: () => {} });

    const cards = container.querySelectorAll(".cd-card");
    expect(cards).toHaveLength(1);
    expect(cards[0].querySelector(".cd-repo-name")?.textContent).toBe("sample-repo");
    expect(cards[0].querySelector(".cd-status")?.textContent).toBe("agent");
    expect(cards[0].querySelectorAll(".cd-worktree-row")).toHaveLength(1);
  });

  it("shows the worktree's relative last-commit time", () => {
    const container = document.createElement("div");
    const now = new Date("2026-01-01T00:30:00Z").getTime();
    renderDashboard(container, repos, { onOpenRepo: () => {}, onStartClaudeCode: () => {} }, now);
    expect(container.querySelector(".cd-worktree-row")?.textContent).toContain("30m ago");
  });

  it("labels recent and idle activity as-is, and active as 'agent'", () => {
    const variants: RepoSummary[] = [
      { ...repos[0], activity: "recent" },
      { ...repos[0], activity: "idle" },
    ];
    for (const repo of variants) {
      const container = document.createElement("div");
      renderDashboard(container, [repo], { onOpenRepo: () => {}, onStartClaudeCode: () => {} });
      expect(container.querySelector(".cd-status")?.textContent).toBe(repo.activity);
    }
  });

  it("omits the activity badge when the repo has never had a Claude Code session", () => {
    const neverActive: RepoSummary[] = [{ ...repos[0], hasSessionHistory: false }];
    const container = document.createElement("div");
    renderDashboard(container, neverActive, { onOpenRepo: () => {}, onStartClaudeCode: () => {} });
    expect(container.querySelector(".cd-status")).toBeNull();
  });

  it("shows an empty-state message when there are no repos", () => {
    const container = document.createElement("div");
    renderDashboard(container, [], { onOpenRepo: () => {}, onStartClaudeCode: () => {} });
    expect(container.querySelector(".cd-empty")).not.toBeNull();
    expect(container.querySelectorAll(".cd-card")).toHaveLength(0);
  });

  it("falls back to the short commit hash when a worktree is in detached HEAD", () => {
    const detached: RepoSummary[] = [
      {
        ...repos[0],
        worktrees: [{ ...repos[0].worktrees[0], branch: null }],
      },
    ];
    const container = document.createElement("div");
    renderDashboard(container, detached, { onOpenRepo: () => {}, onStartClaudeCode: () => {} });
    expect(container.querySelector(".cd-worktree-row")?.textContent).toContain("abc1234");
  });

  it("calls onOpenRepo when the card is clicked", () => {
    const container = document.createElement("div");
    const onOpenRepo = vi.fn();
    renderDashboard(container, repos, { onOpenRepo, onStartClaudeCode: () => {} });
    (container.querySelector(".cd-card") as HTMLElement).click();
    expect(onOpenRepo).toHaveBeenCalledWith(repos[0]);
  });

  it("calls onStartClaudeCode with the repo path when its button is clicked, without opening the repo", () => {
    const container = document.createElement("div");
    const onOpenRepo = vi.fn();
    const onStartClaudeCode = vi.fn();
    renderDashboard(container, repos, { onOpenRepo, onStartClaudeCode });
    (container.querySelector(".cd-start-claude") as HTMLElement).click();
    expect(onStartClaudeCode).toHaveBeenCalledWith("/vault/sample-repo");
    expect(onOpenRepo).not.toHaveBeenCalled();
  });

  it("renders an unavailable card with the error message when the repo failed to scan, and no Start Claude Code button", () => {
    const failed: RepoSummary[] = [
      { name: "broken-repo", path: "/vault/broken-repo", activity: "idle", worktrees: [], error: "EACCES" },
    ];
    const container = document.createElement("div");
    renderDashboard(container, failed, { onOpenRepo: () => {}, onStartClaudeCode: () => {} });
    const card = container.querySelector(".cd-card") as HTMLElement;
    expect(card.classList.contains("cd-card-error")).toBe(true);
    expect(card.textContent).toContain("unavailable — EACCES");
    expect(card.querySelector(".cd-start-claude")).toBeNull();
  });

  it("hide button on a card calls onHideRepo without opening the repo", () => {
    const container = document.createElement("div");
    const onOpenRepo = vi.fn();
    const onHideRepo = vi.fn();
    renderDashboard(container, repos, { onOpenRepo, onStartClaudeCode: () => {}, onHideRepo });
    const btn = container.querySelector(".cd-hide-repo") as HTMLButtonElement;
    expect(btn.getAttribute("aria-label")).toBe("Hide sample-repo");
    btn.click();
    expect(onHideRepo).toHaveBeenCalledWith(repos[0]);
    expect(onOpenRepo).not.toHaveBeenCalled();
  });

  it("renders no hide button when onHideRepo is not provided", () => {
    const container = document.createElement("div");
    renderDashboard(container, repos, { onOpenRepo: () => {}, onStartClaudeCode: () => {} });
    expect(container.querySelector(".cd-hide-repo")).toBeNull();
  });

  it("shows a hide button on error cards too", () => {
    const container = document.createElement("div");
    const broken: RepoSummary[] = [
      { name: "bad", path: "/vault/bad", activity: "idle", worktrees: [], error: "boom" },
    ];
    renderDashboard(container, broken, {
      onOpenRepo: () => {},
      onStartClaudeCode: () => {},
      onHideRepo: () => {},
    });
    expect(container.querySelector(".cd-card-error .cd-hide-repo")).not.toBeNull();
  });

  describe("double-submit guard on Start Claude Code", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("disables the button immediately on click and re-enables it after a cooldown", () => {
      const container = document.createElement("div");
      const onStartClaudeCode = vi.fn();
      renderDashboard(container, repos, { onOpenRepo: () => {}, onStartClaudeCode });
      const button = container.querySelector(".cd-start-claude") as HTMLButtonElement;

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
