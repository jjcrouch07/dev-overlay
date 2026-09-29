// test/views/dashboard-render.test.ts
import { describe, it, expect, vi } from "vitest";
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
    expect(cards[0].querySelector(".cd-status")?.textContent).toBe("active");
    expect(cards[0].querySelectorAll(".cd-worktree-row")).toHaveLength(1);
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
});
