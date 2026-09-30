// test/views/repo-detail-render.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// happy-dom's WheelEvent constructor drops `ctrlKey` from its init dict
// (confirmed against happy-dom 13.x directly — MouseEvent honors it fine,
// WheelEvent does not), so it has to be set after construction.
function ctrlWheelEvent(deltaY: number): WheelEvent {
  const event = new WheelEvent("wheel", { deltaY, cancelable: true });
  Object.defineProperty(event, "ctrlKey", { value: true, configurable: true });
  return event;
}

import { renderRepoDetail, repoDetailRenderKey } from "../../src/views/repo-detail-render";
import type { CommitGraph, FileTreeNode, RepoDetailData } from "../../src/views/repo-detail-render";
import type { WorktreeInfo } from "../../src/types";

const graph: CommitGraph = {
  lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
  commits: [
    { hash: "c1", message: "init", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
    { hash: "c2", message: "second", authorDate: "2026-01-02T00:00:00Z", lane: 0, x: 1, isMerge: false },
  ],
};

const fileTree: FileTreeNode[] = [
  {
    name: "src",
    path: "/repo/src",
    relativePath: "src",
    isDirectory: true,
    children: [
      { name: "index.ts", path: "/repo/src/index.ts", relativePath: "src/index.ts", isDirectory: false },
    ],
  },
];

const data: RepoDetailData = {
  repoName: "sample-repo",
  repoPath: "/repo",
  graph,
  originHash: "c1",
  ahead: 1,
  fileTree,
};

describe("renderRepoDetail", () => {
  it("renders the header, one SVG node per commit, the origin tick, and the file tree", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, data, {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (code) => code,
    });
    expect(container.querySelector(".cd-detail-header h1")?.textContent).toBe("sample-repo");
    expect(container.querySelectorAll(".cd-node")).toHaveLength(2);
    expect(container.querySelector(".cd-origin-tick")).not.toBeNull();
    expect(container.querySelectorAll(".cd-tree-row")).toHaveLength(2);
  });

  it("shows a custom tooltip with the full commit message when hovering the node circle, and hides it on mouseleave", () => {
    const longMessageGraph: CommitGraph = {
      lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
      commits: [
        {
          hash: "c1",
          message: "this is a much longer commit message than the truncated label shows",
          authorDate: "2026-01-01T00:00:00Z",
          lane: 0,
          x: 0,
          isMerge: false,
        },
      ],
    };
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: longMessageGraph, originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    const circle = container.querySelector('.cd-node[data-hash="c1"]')!;
    const tooltip = container.querySelector(".cd-tooltip") as HTMLElement;
    expect(tooltip.hidden).toBe(true);

    circle.dispatchEvent(new MouseEvent("mouseenter", { clientX: 100, clientY: 50 }));
    expect(tooltip.hidden).toBe(false);
    expect(tooltip.textContent).toBe("this is a much longer commit message than the truncated label shows");

    circle.dispatchEvent(new MouseEvent("mouseleave"));
    expect(tooltip.hidden).toBe(true);
  });

  it("positions the tooltip relative to the container's own bounding box, not raw viewport coordinates (position: fixed renders wrong inside Obsidian's transformed pane wrapper)", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, data, {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (c) => c,
    });
    container.getBoundingClientRect = () =>
      ({ left: 200, top: 100, right: 0, bottom: 0, width: 0, height: 0, x: 200, y: 100, toJSON() {} }) as DOMRect;

    const circle = container.querySelector(".cd-node")!;
    circle.dispatchEvent(new MouseEvent("mouseenter", { clientX: 250, clientY: 150 }));
    const tooltip = container.querySelector(".cd-tooltip") as HTMLElement;
    expect(tooltip.style.left).toBe("64px"); // 250 - 200 + 14
    expect(tooltip.style.top).toBe("64px"); // 150 - 100 + 14
  });

  it("does not use the native SVG title element for commit nodes or labels (replaced by the custom tooltip)", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, data, {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (c) => c,
    });
    expect(container.querySelectorAll(".cd-graph-svg title")).toHaveLength(0);
  });

  it("loads and highlights file content when a file row is clicked", async () => {
    const container = document.createElement("div");
    const loadFileContent = vi.fn(async () => ({ isBinary: false, content: "const x = 1;" }));
    const highlight = vi.fn((code: string) => `<span>${code}</span>`);
    renderRepoDetail(container, data, { onStartClaudeCode: () => {}, loadFileContent, highlight });

    const rows = Array.from(container.querySelectorAll(".cd-tree-row"));
    const fileRow = rows.find((el) => el.textContent === "index.ts") as HTMLElement;
    fileRow.click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(loadFileContent).toHaveBeenCalledWith(fileTree[0].children![0]);
    expect(container.querySelector(".cd-content-panel code")?.innerHTML).toBe(
      "<span>const x = 1;</span>"
    );
  });

  it("shows a binary-file message instead of highlighting when the file is binary", async () => {
    const container = document.createElement("div");
    const loadFileContent = vi.fn(async () => ({ isBinary: true, content: "" }));
    const highlight = vi.fn((code: string) => code);
    renderRepoDetail(container, data, { onStartClaudeCode: () => {}, loadFileContent, highlight });

    const rows = Array.from(container.querySelectorAll(".cd-tree-row"));
    const fileRow = rows.find((el) => el.textContent === "index.ts") as HTMLElement;
    fileRow.click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(container.querySelector(".cd-binary-message")?.textContent).toBe(
      "Binary file — preview not available"
    );
    expect(highlight).not.toHaveBeenCalled();
  });

  it("calls onStartClaudeCode with the repo path when the button is clicked", () => {
    const container = document.createElement("div");
    const onStartClaudeCode = vi.fn();
    renderRepoDetail(container, data, {
      onStartClaudeCode,
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (c) => c,
    });
    (container.querySelector(".cd-start-claude") as HTMLElement).click();
    expect(onStartClaudeCode).toHaveBeenCalledWith("/repo");
  });

  it("sizes the SVG viewBox to fit every node, including lanes that lay out above or below the baseline", () => {
    const multiLaneGraph: CommitGraph = {
      lanes: [
        { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null },
        { index: 1, branchName: "b1", merged: false, branchPointHash: "c1", mergeCommitHash: null },
        { index: 2, branchName: "b2", merged: false, branchPointHash: "c1", mergeCommitHash: null },
        { index: 3, branchName: "b3", merged: false, branchPointHash: "c1", mergeCommitHash: null },
      ],
      commits: [
        { hash: "c1", message: "init", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "b1c1", message: "b1 work", authorDate: "2026-01-02T00:00:00Z", lane: 1, x: 1, isMerge: false },
        { hash: "b2c1", message: "b2 work", authorDate: "2026-01-02T00:00:00Z", lane: 2, x: 2, isMerge: false },
        { hash: "b3c1", message: "b3 work", authorDate: "2026-01-02T00:00:00Z", lane: 3, x: 3, isMerge: false },
        { hash: "c20", message: "commit 20", authorDate: "2026-02-20T00:00:00Z", lane: 0, x: 20, isMerge: false },
      ],
    };
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: multiLaneGraph, originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );

    const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
    const [minX, minY, width, height] = svg.getAttribute("viewBox")!.split(" ").map(Number);
    const nodes = Array.from(container.querySelectorAll(".cd-node"));
    for (const node of nodes) {
      const cx = Number(node.getAttribute("cx"));
      const cy = Number(node.getAttribute("cy"));
      expect(cx).toBeGreaterThanOrEqual(minX);
      expect(cx).toBeLessThanOrEqual(minX + width);
      expect(cy).toBeGreaterThanOrEqual(minY);
      expect(cy).toBeLessThanOrEqual(minY + height);
    }
  });

  it("draws a branch-point edge from the shared commit to the first commit of a child lane", () => {
    const branchGraph: CommitGraph = {
      lanes: [
        { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null },
        { index: 1, branchName: "feature", merged: false, branchPointHash: "c1", mergeCommitHash: null },
      ],
      commits: [
        { hash: "c1", message: "init", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "f1", message: "feature work", authorDate: "2026-01-02T00:00:00Z", lane: 1, x: 1, isMerge: false },
      ],
    };
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: branchGraph, originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    const branchEdge = container.querySelector(".cd-branch-edge");
    expect(branchEdge).not.toBeNull();
    expect(branchEdge!.tagName.toLowerCase()).toBe("path"); // curved, not a straight line
    expect(branchEdge!.classList.contains("cd-lane-1")).toBe(true); // matches lane 1's legend color, not always the accent color
  });

  it("draws a merge-back edge as a curved path too", () => {
    const mergeGraph: CommitGraph = {
      lanes: [
        { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null },
        { index: 1, branchName: "feature", merged: true, branchPointHash: "c1", mergeCommitHash: "c2" },
      ],
      commits: [
        { hash: "c1", message: "init", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "f1", message: "feature work", authorDate: "2026-01-02T00:00:00Z", lane: 1, x: 1, isMerge: false },
        { hash: "c2", message: "merge", authorDate: "2026-01-03T00:00:00Z", lane: 0, x: 2, isMerge: true },
      ],
    };
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: mergeGraph, originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    const mergeEdge = container.querySelector(".cd-merge-edge");
    expect(mergeEdge).not.toBeNull();
    expect(mergeEdge!.tagName.toLowerCase()).toBe("path");
    expect(mergeEdge!.classList.contains("cd-lane-1")).toBe(true); // matches lane 1's legend color, not always the accent color
  });

  it("labels each commit with a truncated message and relative time + short hash", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { ...data, now: new Date("2026-01-03T00:00:00Z").getTime() },
      {
        onStartClaudeCode: () => {},
        loadFileContent: async () => ({ isBinary: false, content: "" }),
        highlight: (c) => c,
      }
    );
    const messages = Array.from(container.querySelectorAll(".cd-node-message"));
    expect(messages).toHaveLength(2);
    expect(messages[0].textContent).toBe("init");

    const metas = Array.from(container.querySelectorAll(".cd-node-meta"));
    expect(metas).toHaveLength(2);
    expect(metas[1].textContent).toContain("c2"); // short hash of the second commit
    expect(metas[1].textContent).toContain("1d ago");
  });

  it("truncates a long commit message in the label, but the tooltip shows the full text", () => {
    const longMessageGraph: CommitGraph = {
      lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
      commits: [
        {
          hash: "c1",
          message: "this is a very long commit message that will not fit on the graph",
          authorDate: "2026-01-01T00:00:00Z",
          lane: 0,
          x: 0,
          isMerge: false,
        },
      ],
    };
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: longMessageGraph, originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    const message = container.querySelector(".cd-node-message")!;
    expect(message.textContent!.length).toBeLessThan(
      "this is a very long commit message that will not fit on the graph".length
    );

    const circle = container.querySelector('.cd-node[data-hash="c1"]')!;
    circle.dispatchEvent(new MouseEvent("mouseenter", { clientX: 0, clientY: 0 }));
    const tooltip = container.querySelector(".cd-tooltip") as HTMLElement;
    expect(tooltip.textContent).toBe("this is a very long commit message that will not fit on the graph");
  });

  it("draws a dashed ahead segment from the origin marker to the trunk tip when ahead > 0", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, data, {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (c) => c,
    });
    expect(container.querySelector(".cd-ahead-edge")).not.toBeNull();
  });

  it("shows a loading indicator immediately on click, before loadFileContent resolves", async () => {
    let resolveLoad!: (v: { isBinary: boolean; content: string }) => void;
    const loadFileContent = () =>
      new Promise<{ isBinary: boolean; content: string }>((resolve) => {
        resolveLoad = resolve;
      });
    const container = document.createElement("div");
    renderRepoDetail(container, data, { onStartClaudeCode: () => {}, loadFileContent, highlight: (c) => c });

    const fileRow = Array.from(container.querySelectorAll(".cd-tree-row")).find(
      (el) => el.textContent === "index.ts"
    ) as HTMLElement;
    fileRow.click();

    expect(container.querySelector(".cd-content-panel")?.textContent).toContain("Loading");
    resolveLoad({ isBinary: false, content: "done" });
    await new Promise((r) => setTimeout(r, 0));
    expect(container.querySelector(".cd-content-panel code")?.textContent).toBe("done");
  });

  it("shows an inline error instead of stale content when loadFileContent rejects", async () => {
    const loadFileContent = vi.fn(async () => {
      throw new Error("EACCES: permission denied");
    });
    const container = document.createElement("div");
    renderRepoDetail(container, data, { onStartClaudeCode: () => {}, loadFileContent, highlight: (c) => c });

    const fileRow = Array.from(container.querySelectorAll(".cd-tree-row")).find(
      (el) => el.textContent === "index.ts"
    ) as HTMLElement;
    fileRow.click();
    await new Promise((r) => setTimeout(r, 0));

    const errorEl = container.querySelector(".cd-load-error");
    expect(errorEl?.textContent).toContain("EACCES: permission denied");
  });

  it("ignores a stale response when a second file is selected before the first one finishes loading", async () => {
    const deferred: Record<string, (v: { isBinary: boolean; content: string }) => void> = {};
    const loadFileContent = vi.fn(
      (node: FileTreeNode) =>
        new Promise<{ isBinary: boolean; content: string }>((resolve) => {
          deferred[node.name] = resolve;
        })
    );
    const twoFileTree: FileTreeNode[] = [
      { name: "a.ts", path: "/repo/a.ts", relativePath: "a.ts", isDirectory: false },
      { name: "b.ts", path: "/repo/b.ts", relativePath: "b.ts", isDirectory: false },
    ];
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { ...data, fileTree: twoFileTree },
      { onStartClaudeCode: () => {}, loadFileContent, highlight: (c) => c }
    );

    const rows = Array.from(container.querySelectorAll(".cd-tree-row"));
    (rows.find((el) => el.textContent === "a.ts") as HTMLElement).click();
    (rows.find((el) => el.textContent === "b.ts") as HTMLElement).click();

    // b resolves first (fast), then the stale a resolves after (slow network, etc.)
    deferred["b.ts"]({ isBinary: false, content: "content-b" });
    await new Promise((r) => setTimeout(r, 0));
    deferred["a.ts"]({ isBinary: false, content: "content-a" });
    await new Promise((r) => setTimeout(r, 0));

    expect(container.querySelector(".cd-content-panel code")?.textContent).toBe("content-b");
  });

  describe("double-submit guard on Start Claude Code", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("disables the button immediately on click and re-enables it after a cooldown", () => {
      const container = document.createElement("div");
      const onStartClaudeCode = vi.fn();
      renderRepoDetail(container, data, {
        onStartClaudeCode,
        loadFileContent: async () => ({ isBinary: false, content: "" }),
        highlight: (c) => c,
      });
      const button = container.querySelector(".cd-start-claude") as HTMLButtonElement;

      button.click();
      expect(onStartClaudeCode).toHaveBeenCalledTimes(1);
      expect(button.disabled).toBe(true);

      button.click();
      expect(onStartClaudeCode).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(3000);
      expect(button.disabled).toBe(false);
    });
  });

  describe("worktree switching", () => {
    const worktrees: WorktreeInfo[] = [
      {
        path: "/repo",
        branch: "main",
        isMain: true,
        lastCommitHash: "c2",
        lastCommitMessage: "second",
        lastCommitDate: "2026-01-02T00:00:00Z",
      },
      {
        path: "/repo/.claude/worktrees/feat-x",
        branch: "feat-x",
        isMain: false,
        lastCommitHash: "f1",
        lastCommitMessage: "feature work",
        lastCommitDate: "2026-01-03T00:00:00Z",
      },
    ];

    it("renders one row per worktree and marks the selected one", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { ...data, worktrees, selectedWorktreePath: "/repo" },
        {
          onStartClaudeCode: () => {},
          loadFileContent: async () => ({ isBinary: false, content: "" }),
          highlight: (c) => c,
          onSelectWorktree: () => {},
        }
      );
      const rows = Array.from(container.querySelectorAll(".cd-worktree-row"));
      expect(rows).toHaveLength(2);
      expect(rows[0].classList.contains("cd-worktree-row-selected")).toBe(true);
      expect(rows[1].classList.contains("cd-worktree-row-selected")).toBe(false);
    });

    it("calls onSelectWorktree with the clicked worktree's path", () => {
      const container = document.createElement("div");
      const onSelectWorktree = vi.fn();
      renderRepoDetail(
        container,
        { ...data, worktrees, selectedWorktreePath: "/repo" },
        {
          onStartClaudeCode: () => {},
          loadFileContent: async () => ({ isBinary: false, content: "" }),
          highlight: (c) => c,
          onSelectWorktree,
        }
      );
      const rows = Array.from(container.querySelectorAll(".cd-worktree-row"));
      (rows[1] as HTMLElement).click();
      expect(onSelectWorktree).toHaveBeenCalledWith("/repo/.claude/worktrees/feat-x");
    });

    it("renders a diamond (rect), not a circle, for the commit that is a worktree's current tip", () => {
      // git's own worktree list always includes the primary checkout as its
      // first entry (isMain: true) — that's not an "extra" worktree someone
      // spun up, it's just the repo. Only a genuine secondary worktree
      // should get the diamond marker, so its tip needs a real match in
      // the graph; main's tip (c2) must NOT get one just because main also
      // happens to be "a worktree" in git's technical sense.
      const secondaryWorktrees: WorktreeInfo[] = [
        { path: "/repo", branch: "main", isMain: true, lastCommitHash: "c2", lastCommitMessage: "second", lastCommitDate: "2026-01-02T00:00:00Z" },
        { path: "/repo/.claude/worktrees/feat-x", branch: "feat-x", isMain: false, lastCommitHash: "c1", lastCommitMessage: "init", lastCommitDate: "2026-01-01T00:00:00Z" },
      ];
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { ...data, worktrees: secondaryWorktrees, selectedWorktreePath: "/repo" },
        {
          onStartClaudeCode: () => {},
          loadFileContent: async () => ({ isBinary: false, content: "" }),
          highlight: (c) => c,
          onSelectWorktree: () => {},
        }
      );
      const mainTipNode = container.querySelector('.cd-node[data-hash="c2"]')!;
      const secondaryTipNode = container.querySelector('.cd-node[data-hash="c1"]')!;
      expect(mainTipNode.tagName.toLowerCase()).toBe("circle"); // main's own tip is not marked
      expect(secondaryTipNode.tagName.toLowerCase()).toBe("rect"); // the actual secondary worktree's tip is
    });

    it("adds a worktree glyph to the legend for a branch with a secondary worktree, not for main's own (always-present) entry", () => {
      const twoLaneGraph: CommitGraph = {
        lanes: [
          { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null },
          { index: 1, branchName: "feature/x", merged: false, branchPointHash: "c1", mergeCommitHash: null },
        ],
        commits: [
          { hash: "c1", message: "init", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "f1", message: "feature work", authorDate: "2026-01-02T00:00:00Z", lane: 1, x: 1, isMerge: false },
        ],
      };
      const secondaryWorktrees: WorktreeInfo[] = [
        { path: "/repo", branch: "main", isMain: true, lastCommitHash: "c1", lastCommitMessage: "init", lastCommitDate: "2026-01-01T00:00:00Z" },
        { path: "/repo/.claude/worktrees/feat-x", branch: "feature/x", isMain: false, lastCommitHash: "f1", lastCommitMessage: "feature work", lastCommitDate: "2026-01-02T00:00:00Z" },
      ];
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/repo", graph: twoLaneGraph, originHash: null, ahead: 0, fileTree: [], worktrees: secondaryWorktrees, selectedWorktreePath: "/repo" },
        { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c, onSelectWorktree: () => {} }
      );
      const items = Array.from(container.querySelectorAll(".cd-legend-item"));
      const mainItem = items.find((el) => el.querySelector(".cd-legend-label")?.textContent === "main")!;
      const featureItem = items.find((el) => el.querySelector(".cd-legend-label")?.textContent === "feature/x")!;
      expect(mainItem.querySelector(".cd-legend-worktree-glyph")).toBeNull();
      expect(featureItem.querySelector(".cd-legend-worktree-glyph")).not.toBeNull();
    });

    it("clicking a worktree row scrolls the graph to bring its tip commit into view and flashes it", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { ...data, worktrees, selectedWorktreePath: "/repo" },
        {
          onStartClaudeCode: () => {},
          loadFileContent: async () => ({ isBinary: false, content: "" }),
          highlight: (c) => c,
          onSelectWorktree: () => {},
        }
      );
      const graphContainer = container.querySelector(".cd-graph") as HTMLElement;
      expect(graphContainer.scrollLeft).toBe(0);

      const rows = Array.from(container.querySelectorAll(".cd-worktree-row"));
      (rows[0] as HTMLElement).click(); // "main", tip = c2

      expect(graphContainer.scrollLeft).toBeGreaterThan(0);
      expect(container.querySelector(".cd-node-jump-flash")).not.toBeNull();
    });

    it("honors data.scrollToHash to scroll/flash a commit on a fresh render, surviving the full re-render a worktree switch causes", () => {
      // Simulates the real flow: clicking a worktree row changes
      // selectedWorktreePath, which repo-detail-view.ts's refresh() detects
      // as a key change and re-renders from scratch — any scroll position
      // set by a click handler on the *previous* render's DOM is gone by
      // then. The render must be able to apply the scroll/flash itself,
      // driven by data, not by a click handler that's about to be torn down.
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { ...data, worktrees, selectedWorktreePath: "/repo" },
        {
          onStartClaudeCode: () => {},
          loadFileContent: async () => ({ isBinary: false, content: "" }),
          highlight: (c) => c,
          onSelectWorktree: () => {},
        }
      );
      // second render — the "post worktree-switch" re-render, a fresh DOM
      renderRepoDetail(
        container,
        { ...data, worktrees, selectedWorktreePath: "/repo/.claude/worktrees/feat-x", scrollToHash: "c2" },
        {
          onStartClaudeCode: () => {},
          loadFileContent: async () => ({ isBinary: false, content: "" }),
          highlight: (c) => c,
          onSelectWorktree: () => {},
        }
      );
      const graphContainer = container.querySelector(".cd-graph") as HTMLElement;
      expect(graphContainer.scrollLeft).toBeGreaterThan(0);
      expect(container.querySelector(".cd-node-jump-flash")).not.toBeNull();
    });

    it("clicking a worktree row whose tip commit isn't in the visible graph does not throw or scroll", () => {
      const offGraphWorktrees: WorktreeInfo[] = [
        { path: "/repo/wt", branch: "elsewhere", isMain: false, lastCommitHash: "not-in-graph", lastCommitMessage: "", lastCommitDate: "" },
      ];
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { ...data, worktrees: offGraphWorktrees, selectedWorktreePath: "/repo" },
        {
          onStartClaudeCode: () => {},
          loadFileContent: async () => ({ isBinary: false, content: "" }),
          highlight: (c) => c,
          onSelectWorktree: () => {},
        }
      );
      const graphContainer = container.querySelector(".cd-graph") as HTMLElement;
      const row = container.querySelector(".cd-worktree-row") as HTMLElement;
      expect(() => row.click()).not.toThrow();
      expect(graphContainer.scrollLeft).toBe(0);
      expect(container.querySelector(".cd-node-jump-flash")).toBeNull();
    });

    it("renders no worktree panel when worktrees is omitted (backward compatible)", () => {
      const container = document.createElement("div");
      renderRepoDetail(container, data, {
        onStartClaudeCode: () => {},
        loadFileContent: async () => ({ isBinary: false, content: "" }),
        highlight: (c) => c,
      });
      expect(container.querySelector(".cd-worktree-panel")).toBeNull();
    });
  });

  describe("file tree collapse/expand", () => {
    const nestedTree: FileTreeNode[] = [
      {
        name: "src",
        path: "/repo/src",
        relativePath: "src",
        isDirectory: true,
        children: [
          { name: "index.ts", path: "/repo/src/index.ts", relativePath: "src/index.ts", isDirectory: false },
        ],
      },
      { name: "README.md", path: "/repo/README.md", relativePath: "README.md", isDirectory: false },
    ];

    it("starts with directory children visible and collapses them on click", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { ...data, fileTree: nestedTree },
        { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
      );
      const dirRow = Array.from(container.querySelectorAll(".cd-tree-row")).find(
        (el) => el.textContent === "src"
      ) as HTMLElement;
      const childrenContainer = dirRow.nextElementSibling as HTMLElement;

      expect(childrenContainer.hidden).toBe(false);
      dirRow.click();
      expect(childrenContainer.hidden).toBe(true);
      dirRow.click();
      expect(childrenContainer.hidden).toBe(false);
    });
  });

  describe("zoom controls", () => {
    it("zooming in scales the SVG's rendered size without changing its viewBox", () => {
      const container = document.createElement("div");
      renderRepoDetail(container, data, {
        onStartClaudeCode: () => {},
        loadFileContent: async () => ({ isBinary: false, content: "" }),
        highlight: (c) => c,
      });
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const originalViewBox = svg.getAttribute("viewBox");
      const originalWidth = Number(svg.getAttribute("width"));

      (container.querySelector(".cd-zoom-in") as HTMLElement).click();

      expect(Number(svg.getAttribute("width"))).toBeGreaterThan(originalWidth);
      expect(svg.getAttribute("viewBox")).toBe(originalViewBox);
    });

    it("zooming out shrinks the SVG, and reset returns to the original size", () => {
      const container = document.createElement("div");
      renderRepoDetail(container, data, {
        onStartClaudeCode: () => {},
        loadFileContent: async () => ({ isBinary: false, content: "" }),
        highlight: (c) => c,
      });
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const originalWidth = Number(svg.getAttribute("width"));

      (container.querySelector(".cd-zoom-out") as HTMLElement).click();
      expect(Number(svg.getAttribute("width"))).toBeLessThan(originalWidth);

      (container.querySelector(".cd-zoom-reset") as HTMLElement).click();
      expect(Number(svg.getAttribute("width"))).toBe(originalWidth);
    });

    it("clamps zoom so it can't shrink to nothing or grow unbounded", () => {
      const container = document.createElement("div");
      renderRepoDetail(container, data, {
        onStartClaudeCode: () => {},
        loadFileContent: async () => ({ isBinary: false, content: "" }),
        highlight: (c) => c,
      });
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const zoomOut = container.querySelector(".cd-zoom-out") as HTMLElement;
      const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;

      for (let i = 0; i < 20; i++) zoomOut.click();
      const minWidth = Number(svg.getAttribute("width"));
      zoomOut.click();
      expect(Number(svg.getAttribute("width"))).toBe(minWidth);

      for (let i = 0; i < 30; i++) zoomIn.click();
      const maxWidth = Number(svg.getAttribute("width"));
      zoomIn.click();
      expect(Number(svg.getAttribute("width"))).toBe(maxWidth);
    });

    it("zooms in on a trackpad pinch-out (ctrlKey wheel with negative deltaY) and prevents the page from zooming", () => {
      const container = document.createElement("div");
      renderRepoDetail(container, data, {
        onStartClaudeCode: () => {},
        loadFileContent: async () => ({ isBinary: false, content: "" }),
        highlight: (c) => c,
      });
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const graphEl = container.querySelector(".cd-graph") as HTMLElement;
      const originalWidth = Number(svg.getAttribute("width"));

      const event = ctrlWheelEvent(-20);
      graphEl.dispatchEvent(event);

      expect(Number(svg.getAttribute("width"))).toBeGreaterThan(originalWidth);
      expect(event.defaultPrevented).toBe(true);
    });

    it("zooms out on a trackpad pinch-in (ctrlKey wheel with positive deltaY)", () => {
      const container = document.createElement("div");
      renderRepoDetail(container, data, {
        onStartClaudeCode: () => {},
        loadFileContent: async () => ({ isBinary: false, content: "" }),
        highlight: (c) => c,
      });
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const graphEl = container.querySelector(".cd-graph") as HTMLElement;
      const originalWidth = Number(svg.getAttribute("width"));

      graphEl.dispatchEvent(ctrlWheelEvent(20));

      expect(Number(svg.getAttribute("width"))).toBeLessThan(originalWidth);
    });

    it("ignores a plain wheel scroll (no ctrlKey) so normal panning/scrolling still works", () => {
      const container = document.createElement("div");
      renderRepoDetail(container, data, {
        onStartClaudeCode: () => {},
        loadFileContent: async () => ({ isBinary: false, content: "" }),
        highlight: (c) => c,
      });
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const graphEl = container.querySelector(".cd-graph") as HTMLElement;
      const originalWidth = Number(svg.getAttribute("width"));

      const event = new WheelEvent("wheel", { ctrlKey: false, deltaY: -20, cancelable: true });
      graphEl.dispatchEvent(event);

      expect(Number(svg.getAttribute("width"))).toBe(originalWidth);
      expect(event.defaultPrevented).toBe(false);
    });
  });

  describe("merge commit marker", () => {
    it("marks a merge commit's node distinctly from a regular commit", () => {
      const mergeGraph: CommitGraph = {
        lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
        commits: [
          { hash: "c1", message: "init", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "c2", message: "merge feature", authorDate: "2026-01-02T00:00:00Z", lane: 0, x: 1, isMerge: true },
        ],
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: mergeGraph, originHash: null, ahead: 0, fileTree: [] },
        { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
      );
      const nodes = Array.from(container.querySelectorAll(".cd-node"));
      const regular = nodes.find((n) => n.getAttribute("data-hash") === "c1")!;
      const merge = nodes.find((n) => n.getAttribute("data-hash") === "c2")!;
      expect(regular.classList.contains("cd-node-merge")).toBe(false);
      expect(merge.classList.contains("cd-node-merge")).toBe(true);
    });
  });

  describe("GitHub status rendering", () => {
    const callbacks = {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (code: string) => code,
    };

    it("renders a passing glyph for ciStatus 'passing'", () => {
      const container = document.createElement("div");
      renderRepoDetail(container, { ...data, githubStatus: { c1: { ciStatus: "passing" } } }, callbacks);
      expect(container.querySelector(".cd-node-ci")?.textContent).toBe("✓");
    });

    it("renders a failing glyph for ciStatus 'failing'", () => {
      const container = document.createElement("div");
      renderRepoDetail(container, { ...data, githubStatus: { c1: { ciStatus: "failing" } } }, callbacks);
      expect(container.querySelector(".cd-node-ci")?.textContent).toBe("✗");
    });

    it("renders a running glyph for ciStatus 'running'", () => {
      const container = document.createElement("div");
      renderRepoDetail(container, { ...data, githubStatus: { c1: { ciStatus: "running" } } }, callbacks);
      expect(container.querySelector(".cd-node-ci")?.textContent).toBe("◐");
    });

    it("renders no CI glyph for ciStatus 'none' (no check suite configured)", () => {
      const container = document.createElement("div");
      renderRepoDetail(container, { ...data, githubStatus: { c1: { ciStatus: "none" } } }, callbacks);
      expect(container.querySelector(".cd-node-ci")).toBeNull();
    });

    it("renders a PR pill on the commit a PR points at", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { ...data, githubStatus: { c1: { ciStatus: "none", prNumber: 42 } } },
        callbacks
      );
      expect(container.querySelector(".cd-node-pr")?.textContent).toBe("#42");
    });

    it("renders no glyph or pill anywhere when githubStatus is undefined (V1 parity)", () => {
      const container = document.createElement("div");
      renderRepoDetail(container, { ...data, githubStatus: undefined }, callbacks);
      expect(container.querySelector(".cd-node-ci")).toBeNull();
      expect(container.querySelector(".cd-node-pr")).toBeNull();
    });

    it("renders no glyph or pill for a commit missing from githubStatus entirely", () => {
      const container = document.createElement("div");
      renderRepoDetail(container, { ...data, githubStatus: {} }, callbacks);
      expect(container.querySelector(".cd-node-ci")).toBeNull();
      expect(container.querySelector(".cd-node-pr")).toBeNull();
    });
  });

  describe("branch legend", () => {
    it("renders one legend entry per lane, labeled with the branch name", () => {
      const twoLaneGraph: CommitGraph = {
        lanes: [
          { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null },
          { index: 1, branchName: "feature/foo", merged: false, branchPointHash: "c1", mergeCommitHash: null },
        ],
        commits: [
          { hash: "c1", message: "init", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "c2", message: "work", authorDate: "2026-01-02T00:00:00Z", lane: 1, x: 1, isMerge: false },
        ],
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: twoLaneGraph, originHash: null, ahead: 0, fileTree: [] },
        { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
      );
      const items = Array.from(container.querySelectorAll(".cd-legend-item"));
      expect(items).toHaveLength(2);
      expect(items[0].textContent).toBe("main");
      expect(items[1].textContent).toBe("feature/foo");
      expect(items[1].querySelector(".cd-legend-swatch")?.classList.contains("cd-lane-1")).toBe(true);
    });
  });

  describe("GitHub sync indicator", () => {
    const callbacks = {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (code: string) => code,
    };

    it("shows nothing when githubSyncStatus is 'disabled' (no token, or non-GitHub repo)", () => {
      const container = document.createElement("div");
      renderRepoDetail(container, { ...data, githubSyncStatus: { state: "disabled" } }, callbacks);
      expect(container.querySelector(".cd-github-sync")).toBeNull();
    });

    it("shows a 'synced' indicator with a relative time when the last fetch succeeded", () => {
      const container = document.createElement("div");
      const now = new Date("2026-01-01T00:01:00Z").getTime();
      const lastSyncedAt = new Date("2026-01-01T00:00:00Z").getTime();
      renderRepoDetail(
        container,
        { ...data, now, githubSyncStatus: { state: "synced", lastSyncedAt } },
        callbacks
      );
      const el = container.querySelector(".cd-github-sync");
      expect(el?.classList.contains("cd-github-sync-ok")).toBe(true);
      expect(el?.textContent).toContain("GitHub");
      expect(el?.textContent).toContain("synced");
      expect(el?.textContent).toContain("1m ago");
    });

    it("shows an 'error' indicator when the last fetch failed, without hiding previously-fetched status", () => {
      const container = document.createElement("div");
      const now = new Date("2026-01-01T00:01:00Z").getTime();
      const lastAttemptAt = new Date("2026-01-01T00:00:00Z").getTime();
      renderRepoDetail(
        container,
        { ...data, now, githubSyncStatus: { state: "error", lastAttemptAt } },
        callbacks
      );
      const el = container.querySelector(".cd-github-sync");
      expect(el?.classList.contains("cd-github-sync-error")).toBe(true);
      expect(el?.textContent).toContain("failed");
      expect(el?.textContent).toContain("1m ago");
    });
  });
});

describe("repoDetailRenderKey", () => {
  it("produces the same key for identical data regardless of the 'now' field (a poll tick with no real change must not force a re-render)", () => {
    const keyA = repoDetailRenderKey({ ...data, now: 1000 });
    const keyB = repoDetailRenderKey({ ...data, now: 2000 });
    expect(keyA).toBe(keyB);
  });

  it("produces the same key regardless of scrollToHash (a one-shot render instruction, not diffable state)", () => {
    const keyA = repoDetailRenderKey({ ...data, scrollToHash: "c1" });
    const keyB = repoDetailRenderKey({ ...data, scrollToHash: "c2" });
    expect(keyA).toBe(keyB);
  });

  it("produces a different key when githubStatus changes (e.g. a check transitions running -> passing)", () => {
    const keyA = repoDetailRenderKey({ ...data, githubStatus: { c1: { ciStatus: "running" } } });
    const keyB = repoDetailRenderKey({ ...data, githubStatus: { c1: { ciStatus: "passing" } } });
    expect(keyA).not.toBe(keyB);
  });

  it("produces a different key when selectedWorktreePath changes", () => {
    const keyA = repoDetailRenderKey({ ...data, selectedWorktreePath: "/repo" });
    const keyB = repoDetailRenderKey({ ...data, selectedWorktreePath: "/repo/other" });
    expect(keyA).not.toBe(keyB);
  });

  it("produces the same key for two 'synced' statuses with different timestamps (a sync-time tick alone must not force a re-render)", () => {
    const keyA = repoDetailRenderKey({ ...data, githubSyncStatus: { state: "synced", lastSyncedAt: 1000 } });
    const keyB = repoDetailRenderKey({ ...data, githubSyncStatus: { state: "synced", lastSyncedAt: 99999 } });
    expect(keyA).toBe(keyB);
  });

  it("produces a different key when githubSyncStatus's state changes (e.g. synced -> error)", () => {
    const keyA = repoDetailRenderKey({ ...data, githubSyncStatus: { state: "synced", lastSyncedAt: 1000 } });
    const keyB = repoDetailRenderKey({ ...data, githubSyncStatus: { state: "error", lastAttemptAt: 1000 } });
    expect(keyA).not.toBe(keyB);
  });
});

// Parses drawCurve's `M x0 y0 C cx1 cy1, cx2 cy2, x1 y1` into its numeric start and end points,
// so edge assertions compare exact coordinates instead of substring-matching the path string.
function curveEndpoints(path: Element): { start: { x: number; y: number }; end: { x: number; y: number } } {
  const d = path.getAttribute("d") ?? "";
  const num = "(-?[\\d.]+)";
  const skip = "-?[\\d.]+";
  const match = d.match(
    new RegExp(`^M ${num} ${num} C ${skip} ${skip}, ${skip} ${skip}, ${num} ${num}$`)
  );
  if (!match) throw new Error(`unexpected curve path: ${d}`);
  const [x0, y0, x1, y1] = match.slice(1).map(Number);
  return { start: { x: x0, y: y0 }, end: { x: x1, y: y1 } };
}

describe("session clustering + zoom expand", () => {
  const sessionGraph: CommitGraph = {
    lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
    commits: [
      { hash: "a", message: "a", authorDate: "2026-01-01T09:00:00Z", lane: 0, x: 0, isMerge: false },
      { hash: "b", message: "b", authorDate: "2026-01-01T09:05:00Z", lane: 0, x: 1, isMerge: false },
      { hash: "c", message: "c", authorDate: "2026-01-01T09:10:00Z", lane: 0, x: 2, isMerge: false },
    ],
  };

  function renderSession() {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: sessionGraph, originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    return container;
  }

  it("renders a session as one capsule labeled with a count only, no individual commit nodes", () => {
    const container = renderSession();
    const capsules = container.querySelectorAll(".cd-capsule");
    expect(capsules).toHaveLength(1);
    expect(container.querySelector(".cd-capsule-label")?.textContent).toBe("3 commits");
    expect(container.querySelectorAll(".cd-node")).toHaveLength(0);
  });

  it("expands the capsule into individual commit nodes once zoom crosses the threshold", () => {
    const container = renderSession();
    const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
    // ZOOM_STEP is 0.2, starting at 1 — 5 clicks lands exactly at 2.0 (ZOOM_EXPAND_THRESHOLD)
    for (let i = 0; i < 5; i++) zoomIn.click();
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(0);
    expect(container.querySelectorAll(".cd-node")).toHaveLength(3);
  });

  it("hides a visible tooltip when a threshold crossing rebuilds the graph out from under the pointer", () => {
    const container = renderSession();
    const tooltip = container.querySelector(".cd-tooltip") as HTMLElement;
    container.querySelector(".cd-capsule")!.dispatchEvent(new MouseEvent("mouseenter", { clientX: 10, clientY: 10 }));
    expect(tooltip.hidden).toBe(false);
    const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
    for (let i = 0; i < 5; i++) zoomIn.click(); // crosses ZOOM_EXPAND_THRESHOLD on the 5th click
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(0);
    expect(tooltip.hidden).toBe(true);
  });

  it("keeps the viewport's center anchored at the same fraction of the scroll width across a threshold crossing", () => {
    const container = renderSession();
    const graphContainer = container.querySelector(".cd-graph") as HTMLElement;
    const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
    // happy-dom does no layout, so model it: the scrollable width is the SVG's rendered width
    Object.defineProperty(graphContainer, "scrollWidth", {
      configurable: true,
      get: () => Number(svg.getAttribute("width")),
    });
    Object.defineProperty(graphContainer, "clientWidth", { configurable: true, value: 100 });
    const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
    for (let i = 0; i < 4; i++) zoomIn.click(); // zoom 1.8, still collapsed
    const oldWidth = graphContainer.scrollWidth;
    graphContainer.scrollLeft = 100;
    const fraction = (100 + 50) / oldWidth;

    zoomIn.click(); // zoom 2.0 -> expanded layout, different width
    const newWidth = graphContainer.scrollWidth;
    expect(newWidth).not.toBe(oldWidth);
    expect(graphContainer.scrollLeft).toBeCloseTo(fraction * newWidth - 50);
  });

  it("re-collapses back into a capsule when zooming back out below the threshold", () => {
    const container = renderSession();
    const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
    const zoomOut = container.querySelector(".cd-zoom-out") as HTMLElement;
    for (let i = 0; i < 5; i++) zoomIn.click();
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(0);
    zoomOut.click();
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(1);
    expect(container.querySelectorAll(".cd-node")).toHaveLength(0);
  });

  it("draws a branch-off curve into a capsule's left edge and a merge-back curve from its right edge", () => {
    const multiLaneSessionGraph: CommitGraph = {
      lanes: [
        { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null },
        { index: 1, branchName: "feature", merged: true, branchPointHash: "root", mergeCommitHash: "merge" },
      ],
      commits: [
        { hash: "root", message: "root", authorDate: "2026-01-01T08:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "f1", message: "f1", authorDate: "2026-01-01T09:00:00Z", lane: 1, x: 1, isMerge: false },
        { hash: "f2", message: "f2", authorDate: "2026-01-01T09:05:00Z", lane: 1, x: 2, isMerge: false },
        { hash: "f3", message: "f3", authorDate: "2026-01-01T09:10:00Z", lane: 1, x: 3, isMerge: false },
        { hash: "merge", message: "merge", authorDate: "2026-01-01T10:00:00Z", lane: 0, x: 4, isMerge: true },
      ],
    };
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: multiLaneSessionGraph, originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    const capsule = container.querySelector(".cd-capsule") as SVGGraphicsElement;
    const capsuleX = Number(capsule.getAttribute("x"));
    const capsuleWidth = Number(capsule.getAttribute("width"));
    const capsuleY = Number(capsule.getAttribute("y")) + Number(capsule.getAttribute("height")) / 2;
    const rootNode = container.querySelector('[data-hash="root"]') as SVGCircleElement;
    const mergeNode = container.querySelector('[data-hash="merge"]') as SVGCircleElement;
    const branch = curveEndpoints(container.querySelector(".cd-branch-edge")!);
    const merge = curveEndpoints(container.querySelector(".cd-merge-edge")!);
    // branch-off curve runs from the root commit to the capsule's left edge
    expect(branch.start).toEqual({ x: Number(rootNode.getAttribute("cx")), y: Number(rootNode.getAttribute("cy")) });
    expect(branch.end).toEqual({ x: capsuleX, y: capsuleY });
    // merge-back curve runs from the capsule's right edge to the merge commit
    expect(merge.start).toEqual({ x: capsuleX + capsuleWidth, y: capsuleY });
    expect(merge.end).toEqual({ x: Number(mergeNode.getAttribute("cx")), y: Number(mergeNode.getAttribute("cy")) });
    // both drawn forward in time
    expect(branch.start.x).toBeLessThan(branch.end.x);
    expect(merge.start.x).toBeLessThan(merge.end.x);
  });

  it("resolves a branch point and merge commit that are themselves inside a trunk capsule to that capsule's edges", () => {
    // trunk's own burst (x1, x2, x3) collapses into one capsule; x3 is both the last
    // member of that session AND the commit the feature branch merges back into. f1 is made
    // during that burst, so the layout aligns it into the capsule's x-span (not past its right
    // edge) — which means both curves must use the capsule edge that keeps them drawn forward.
    const trunkBurstGraph: CommitGraph = {
      lanes: [
        { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null },
        { index: 1, branchName: "feature", merged: true, branchPointHash: "x1", mergeCommitHash: "x3" },
      ],
      commits: [
        { hash: "x1", message: "x1", authorDate: "2026-01-01T09:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "f1", message: "f1", authorDate: "2026-01-01T09:02:00Z", lane: 1, x: 1, isMerge: false },
        { hash: "x2", message: "x2", authorDate: "2026-01-01T09:05:00Z", lane: 0, x: 2, isMerge: false },
        { hash: "x3", message: "x3", authorDate: "2026-01-01T09:10:00Z", lane: 0, x: 3, isMerge: true },
      ],
    };
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: trunkBurstGraph, originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    const capsule = container.querySelector(".cd-capsule") as SVGGraphicsElement;
    expect(capsule).not.toBeNull(); // x1, x2, x3 collapsed into trunk's own capsule
    const capsuleX = Number(capsule.getAttribute("x"));
    const capsuleWidth = Number(capsule.getAttribute("width"));
    const capsuleY = Number(capsule.getAttribute("y")) + Number(capsule.getAttribute("height")) / 2;
    const f1Node = container.querySelector('[data-hash="f1"]') as SVGCircleElement;
    const f1 = { x: Number(f1Node.getAttribute("cx")), y: Number(f1Node.getAttribute("cy")) };
    // f1 lies within the trunk capsule's x-span, not past its right edge
    expect(f1.x).toBeGreaterThanOrEqual(capsuleX);
    expect(f1.x).toBeLessThan(capsuleX + capsuleWidth);
    const branch = curveEndpoints(container.querySelector(".cd-branch-edge")!);
    const merge = curveEndpoints(container.querySelector(".cd-merge-edge")!);
    // x1 (branch point) is hidden inside the capsule; f1 isn't past the capsule's right edge, so
    // branch-off leaves from its left edge (its right edge would draw the curve backward)
    expect(branch.start).toEqual({ x: capsuleX, y: capsuleY });
    expect(branch.end).toEqual(f1);
    // x3 (merge commit) is hidden inside the same capsule; f1 isn't before its left edge, so
    // merge-back enters at its right edge (its left edge would draw it backward, or on top of
    // the branch-off curve)
    expect(merge.start).toEqual(f1);
    expect(merge.end).toEqual({ x: capsuleX + capsuleWidth, y: capsuleY });
    // neither curve is drawn backward
    expect(branch.start.x).toBeLessThanOrEqual(branch.end.x);
    expect(merge.start.x).toBeLessThanOrEqual(merge.end.x);
    expect(container.querySelectorAll(".cd-node")).toHaveLength(1); // only f1 has its own node
  });
});

describe("jumping into a collapsed session", () => {
  const sessionGraph: CommitGraph = {
    lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
    commits: [
      { hash: "a", message: "a", authorDate: "2026-01-01T09:00:00Z", lane: 0, x: 0, isMerge: false },
      { hash: "b", message: "b", authorDate: "2026-01-01T09:05:00Z", lane: 0, x: 1, isMerge: false },
      { hash: "c", message: "c", authorDate: "2026-01-01T09:10:00Z", lane: 0, x: 2, isMerge: false },
    ],
  };
  const worktrees: WorktreeInfo[] = [
    { path: "/repo", branch: "main", isMain: true, lastCommitHash: "c", lastCommitMessage: "c", lastCommitDate: "2026-01-01T09:10:00Z" },
    { path: "/repo/.claude/worktrees/feat-x", branch: "feat-x", isMain: false, lastCommitHash: "b", lastCommitMessage: "b", lastCommitDate: "2026-01-01T09:05:00Z" },
  ];

  it("force-expands the graph when scrollToHash targets a commit inside a collapsed capsule", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: sessionGraph, originHash: null, ahead: 0, fileTree: [], worktrees, selectedWorktreePath: "/repo/.claude/worktrees/feat-x", scrollToHash: "b" },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(0);
    expect(container.querySelector('.cd-node[data-hash="b"]')).not.toBeNull();
  });

  it("marks a capsule with a worktree marker when a member commit is a worktree's current HEAD", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: sessionGraph, originHash: null, ahead: 0, fileTree: [], worktrees, selectedWorktreePath: "/repo" },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    expect(container.querySelector(".cd-capsule-worktree-marker")).not.toBeNull();
  });

  it("clicking an already-visible worktree row's commit again (already expanded) still scrolls without error", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: sessionGraph, originHash: null, ahead: 0, fileTree: [], worktrees, scrollToHash: "b" },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    // already expanded from the first render's scrollToHash — re-triggering the same jump
    // must not throw or re-collapse
    const worktreeRow = Array.from(container.querySelectorAll(".cd-worktree-row")).find(
      (el) => el.textContent === "feat-x"
    ) as HTMLElement;
    expect(() => worktreeRow.click()).not.toThrow();
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(0);
  });
});

describe("GitHub status on a capsule", () => {
  const sessionGraph: CommitGraph = {
    lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
    commits: [
      { hash: "a", message: "a", authorDate: "2026-01-01T09:00:00Z", lane: 0, x: 0, isMerge: false },
      { hash: "b", message: "b", authorDate: "2026-01-01T09:05:00Z", lane: 0, x: 1, isMerge: false },
      { hash: "c", message: "c", authorDate: "2026-01-01T09:10:00Z", lane: 0, x: 2, isMerge: false },
    ],
  };

  it("shows the worst-of CI status across session members", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      {
        repoName: "r", repoPath: "/r", graph: sessionGraph, originHash: null, ahead: 0, fileTree: [],
        githubStatus: { a: { ciStatus: "passing" }, b: { ciStatus: "failing" }, c: { ciStatus: "running" } },
      },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    expect(container.querySelector(".cd-node-ci")?.textContent).toBe("✗");
  });

  it("surfaces a PR pill from a member buried in the middle of the session", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      {
        repoName: "r", repoPath: "/r", graph: sessionGraph, originHash: null, ahead: 0, fileTree: [],
        githubStatus: { a: { ciStatus: "none" }, b: { ciStatus: "none", prNumber: 42 }, c: { ciStatus: "none" } },
      },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    expect(container.querySelector(".cd-node-pr")?.textContent).toBe("#42");
  });

  it("shows no glyph or pill when no member has any GitHub status", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: sessionGraph, originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    expect(container.querySelector(".cd-node-ci")).toBeNull();
    expect(container.querySelector(".cd-node-pr")).toBeNull();
  });
});
