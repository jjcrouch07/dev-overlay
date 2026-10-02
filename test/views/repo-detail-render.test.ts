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

  it("groups the header and graph in their own flex column, exactly as tall as the view itself — not sized by hand in JS", () => {
    // header + .cd-graph live inside .cd-page-wrapper (flex-direction: column, height: 100%),
    // with the graph as the flex: 1 / min-height: 0 item — the browser's own flex layout
    // distributes "whatever's left after the header" natively, which is what makes the graph
    // fill the view exactly (a hand-rolled container.clientHeight-minus-header-height version
    // left a residual gap, since clientHeight includes padding children can't render into).
    // pageLayout (the file tree panel) stays OUTSIDE this wrapper, reached by scrolling past the
    // graph instead of competing with it for space.
    const container = document.createElement("div");
    renderRepoDetail(container, data, {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (c) => c,
    });
    const wrapper = container.querySelector(".cd-page-wrapper") as HTMLElement;
    expect(wrapper).not.toBeNull();
    expect(Array.from(wrapper.children).map((c) => c.className)).toEqual([
      "cd-detail-header",
      "cd-graph",
    ]);
    expect(container.querySelector(".cd-layout")!.parentElement).toBe(container); // not inside the wrapper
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

  it("labels each commit with a truncated message and an absolute date + short hash", () => {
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
    // An absolute date, not relative time ("1d ago") — easier to scan when comparing commits
    // across different zoom levels instead of mentally converting "3mo ago" against "now".
    // Computed via the same local-time getters the implementation uses, so this isn't sensitive
    // to the test runner's own timezone offset from the fixture's UTC midnight timestamp.
    const c2Date = new Date("2026-01-02T00:00:00Z");
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const expectedDate = `${monthNames[c2Date.getMonth()]} ${c2Date.getDate()}, ${c2Date.getFullYear()}`;
    expect(metas[1].textContent).toContain(expectedDate);
    expect(metas[1].textContent).not.toContain("ago");
  });

  it("hides a commit's message/meta labels when it's too close to its neighbor for them to fit, but keeps the dot", () => {
    // anchor(t=0) and far2(t=20min) set pxPerMinute to exactly 800/20 = 40 at full-history zoom.
    // a/b/c sit 1 minute apart (40px gaps) — above the 20px dot-merge threshold, so they stay
    // separate dots, but well under a label's width, so every other label must be dropped to
    // avoid the kind of illegible overlapping text a full label row would produce here.
    const graph: CommitGraph = {
      lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
      commits: [
        { hash: "anchor", message: "anchor", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "a", message: "a", authorDate: "2026-01-01T00:09:00Z", lane: 0, x: 1, isMerge: false },
        { hash: "b", message: "b", authorDate: "2026-01-01T00:10:00Z", lane: 0, x: 2, isMerge: false },
        { hash: "c", message: "c", authorDate: "2026-01-01T00:11:00Z", lane: 0, x: 3, isMerge: false },
        { hash: "far2", message: "far2", authorDate: "2026-01-01T00:20:00Z", lane: 0, x: 4, isMerge: false },
      ],
    };
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    expect(container.querySelectorAll(".cd-capsule")).toHaveLength(0); // confirms these are dots, not a bubble
    expect(container.querySelectorAll(".cd-node")).toHaveLength(5); // every dot still renders
    const bNode = container.querySelector('[data-hash="b"]')!;
    expect(bNode).not.toBeNull(); // the dot itself is never hidden
    const messages = Array.from(container.querySelectorAll(".cd-node-message"));
    expect(messages.some((m) => m.textContent === "b")).toBe(false); // its label is dropped
    expect(messages.some((m) => m.textContent === "a")).toBe(true); // its neighbors keep theirs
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

  it("wraps a long commit message onto two lines instead of just truncating one", () => {
    const longMessageGraph: CommitGraph = {
      lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
      commits: [
        {
          hash: "c1",
          message: "this is a very long commit message that will not fit on one line",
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
    const tspans = message.querySelectorAll("tspan");
    expect(tspans).toHaveLength(2);
    // Together the two lines show more of the message than the old single truncated line did.
    expect(message.textContent!.length).toBeGreaterThan(20);
    expect(tspans[1].getAttribute("dy")).not.toBeNull(); // second line offset down from the first

    // A short message still renders as a single line, with no second (empty) tspan.
    const container2 = document.createElement("div");
    renderRepoDetail(container2, data, {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (c) => c,
    });
    const shortMessage = container2.querySelector(".cd-node-message")!;
    expect(shortMessage.querySelectorAll("tspan")).toHaveLength(1);
    expect(shortMessage.textContent).toBe("init");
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

    it("clicking a worktree row narrows the visible range to bring its tip commit into view and flashes it", () => {
      // The old scroll-container-based centering is gone — panning/zooming is viewBox-driven
      // now, so there's nothing to scroll. jumpToCommitHash instead narrows [visibleStartMs,
      // visibleEndMs] around the target and flashes it; this asserts on that instead.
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
      (rows[0] as HTMLElement).click(); // "main", tip = c2

      expect(container.querySelector('.cd-node[data-hash="c2"]')).not.toBeNull();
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
      expect(container.querySelector('.cd-node[data-hash="c2"]')).not.toBeNull();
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
      const graphCanvas = container.querySelector(".cd-graph-canvas") as HTMLElement;
      const row = container.querySelector(".cd-worktree-row") as HTMLElement;
      expect(() => row.click()).not.toThrow();
      expect(graphCanvas.scrollLeft).toBe(0);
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

  describe("timeline zoom (viewBox-driven)", () => {
    const basicCallbacks = {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (c: string) => c,
    };

    function denseGraph(): CommitGraph {
      return {
        lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
        commits: [
          { hash: "a", message: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "b", message: "b", authorDate: "2026-01-01T00:01:00Z", lane: 0, x: 1, isMerge: false },
          { hash: "c", message: "c", authorDate: "2026-01-02T00:00:00Z", lane: 0, x: 2, isMerge: false },
        ],
      };
    }

    it("renders close-together commits as one bubble at full-history zoom", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      expect(container.querySelectorAll(".cd-capsule")).toHaveLength(1);
      // Just the count — "2 commits" repeated under every bubble added visual noise with no
      // extra information (hovering the bubble gives the full "N commits on <branch>" text).
      expect(container.querySelector(".cd-capsule-label")!.textContent).toBe("2");
    });

    it("zooming in via the + button narrows the range until the bubble dissolves into dots", () => {
      // The + button narrows symmetrically around the CURRENT center, not toward a cursor
      // position (that's wheel-zoom, added later) — so this fixture places the close pair
      // exactly at the epoch's midpoint (far1..far2 span 1000 minutes, a sits at minute 500,
      // b half a second after) so repeated center-preserving narrowing converges on them.
      const symmetricGraph: CommitGraph = {
        lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
        commits: [
          { hash: "far1", message: "far1", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "a", message: "a", authorDate: "2026-01-01T08:20:00Z", lane: 0, x: 1, isMerge: false },
          { hash: "b", message: "b", authorDate: "2026-01-01T08:20:00.500Z", lane: 0, x: 2, isMerge: false },
          { hash: "far2", message: "far2", authorDate: "2026-01-01T16:40:00Z", lane: 0, x: 3, isMerge: false },
        ],
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: symmetricGraph, originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
      for (let i = 0; i < 60; i++) zoomIn.click();
      expect(container.querySelectorAll(".cd-node[data-hash='a'], .cd-node[data-hash='b']")).toHaveLength(2);
    });

    it("reset returns to the full-history bubble view after zooming in", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
      for (let i = 0; i < 60; i++) zoomIn.click();
      (container.querySelector(".cd-zoom-reset") as HTMLElement).click();
      expect(container.querySelectorAll(".cd-capsule")).toHaveLength(1);
    });

    it("zooming out from full history does not widen the range past the (unfiltered) full history", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const zoomOut = container.querySelector(".cd-zoom-out") as HTMLElement;
      for (let i = 0; i < 10; i++) zoomOut.click();
      // Repeated zoom-out from full history must not widen the range further — the view stays
      // exactly what full history already shows: a,b still clustered, c still its own dot.
      expect(container.querySelectorAll(".cd-capsule")).toHaveLength(1);
      expect(container.querySelector('[data-hash="c"]')).not.toBeNull();
    });

    it("the SVG's width attribute stays constant across zoom — only the mapped date range narrows", () => {
      // The viewBox is real screen pixels now (0..containerWidth), so it no longer shrinks with
      // zoom the way a "minutes" viewBox would — the window narrows internally (visibleStartMs/
      // visibleEndMs), observable as previously-bubbled commits dissolving into their own dots.
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const widthBefore = Number(svg.getAttribute("width"));
      expect(container.querySelectorAll(".cd-capsule")).toHaveLength(1); // a,b start clustered
      const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
      for (let i = 0; i < 60; i++) zoomIn.click();
      const widthAfter = Number(svg.getAttribute("width"));
      const vb = svg.getAttribute("viewBox")!.split(" ").map(Number);
      expect(widthAfter).toBe(widthBefore); // no CSS-multiplier zoom, ever
      expect(vb[2]).toBeCloseTo(widthAfter, 5); // viewBox stays real screen pixels, 1:1
      expect(container.querySelectorAll(".cd-capsule")).toHaveLength(0); // proof zoom narrowed
    });

    it("wheel-zoom (ctrl+wheel) keeps the date under the cursor at the same screen position across a zoom step", () => {
      // far1 (t=0) and far2 (t=1000min) bound the epoch; anchor sits exactly at its midpoint
      // (t=500min), so it lands at screen x=400 (center of the 800px fallback width) both
      // before and after a cursor-centered zoom step — the cursor-anchor invariant.
      const symmetricGraph: CommitGraph = {
        lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
        commits: [
          { hash: "far1", message: "far1", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "anchor", message: "anchor", authorDate: "2026-01-01T08:20:00Z", lane: 0, x: 1, isMerge: false },
          { hash: "far2", message: "far2", authorDate: "2026-01-01T16:40:00Z", lane: 0, x: 2, isMerge: false },
        ],
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: symmetricGraph, originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const anchorBefore = container.querySelector('[data-hash="anchor"]') as SVGCircleElement;
      const cxBefore = Number(anchorBefore.getAttribute("cx"));
      expect(container.querySelector('[data-hash="far1"]')).not.toBeNull(); // both edges visible at full zoom

      // happy-dom's getBoundingClientRect() returns an all-zero rect (no real layout engine) —
      // the implementation falls back to DEFAULT_GRAPH_WIDTH_PX (800), so the cursor's clientX
      // must target that same fallback width's midpoint to land on the anchor.
      const event = ctrlWheelEvent(-50);
      Object.defineProperty(event, "clientX", { value: 400, configurable: true });
      svg.dispatchEvent(event);

      const anchorAfter = container.querySelector('[data-hash="anchor"]') as SVGCircleElement;
      const cxAfter = Number(anchorAfter.getAttribute("cx"));
      expect(cxAfter).toBeCloseTo(cxBefore, 0); // anchor stays under the cursor
      expect(container.querySelector('[data-hash="far1"]')).toBeNull(); // proof the window narrowed
    });

    it("wheel-zoom holds an OFF-CENTER cursor position across REPEATED steps (a naive center-anchored zoom would drift)", () => {
      // off sits at 20% of the full epoch (t=200min of 0..1000min), so the cursor lands at
      // clientX=160 (20% of the 800px fallback width) — a center-anchored implementation would
      // pass a single center-cursor test but drift "off" away from the cursor here.
      const offCenterGraph: CommitGraph = {
        lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
        commits: [
          { hash: "far1", message: "far1", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "off", message: "off", authorDate: "2026-01-01T03:20:00Z", lane: 0, x: 1, isMerge: false },
          { hash: "far2", message: "far2", authorDate: "2026-01-01T16:40:00Z", lane: 0, x: 2, isMerge: false },
        ],
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: offCenterGraph, originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const offBefore = container.querySelector('[data-hash="off"]') as SVGCircleElement;
      const cxBefore = Number(offBefore.getAttribute("cx"));

      for (let i = 0; i < 5; i++) {
        const event = ctrlWheelEvent(-50);
        Object.defineProperty(event, "clientX", { value: 160, configurable: true });
        svg.dispatchEvent(event);
      }

      const offAfter = container.querySelector('[data-hash="off"]') as SVGCircleElement;
      const cxAfter = Number(offAfter.getAttribute("cx"));
      expect(cxAfter).toBeCloseTo(cxBefore, 0);
    });

    it("plain wheel scroll (no ctrlKey) pans the visible range using deltaX, without changing the zoom width", () => {
      const symmetricGraph: CommitGraph = {
        lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
        commits: [
          { hash: "far1", message: "far1", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "mid", message: "mid", authorDate: "2026-01-01T08:20:00Z", lane: 0, x: 1, isMerge: false },
          { hash: "far2", message: "far2", authorDate: "2026-01-01T16:40:00Z", lane: 0, x: 2, isMerge: false },
        ],
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: symmetricGraph, originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      // Panning needs slack: at full-zoom the visible range already equals the filter range.
      (container.querySelector(".cd-zoom-in") as HTMLElement).click();
      (container.querySelector(".cd-zoom-in") as HTMLElement).click();
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const widthBefore = Number(svg.getAttribute("width"));
      const midBefore = container.querySelector('[data-hash="mid"]') as SVGCircleElement;
      const cxBefore = Number(midBefore.getAttribute("cx"));

      const event = new WheelEvent("wheel", { ctrlKey: false, deltaX: 100, deltaY: 0, cancelable: true });
      svg.dispatchEvent(event);

      const widthAfter = Number(svg.getAttribute("width"));
      const midAfter = container.querySelector('[data-hash="mid"]') as SVGCircleElement;
      const cxAfter = Number(midAfter.getAttribute("cx"));
      expect(widthAfter).toBe(widthBefore); // no zoom change from a plain scroll
      expect(cxAfter).toBeLessThan(cxBefore); // positive deltaX scrolls the view forward in time
      expect(event.defaultPrevented).toBe(true); // don't let the page itself scroll
    });

    it("plain wheel scroll falls back to deltaY when deltaX is zero (a vertical-scroll mouse wheel)", () => {
      const symmetricGraph: CommitGraph = {
        lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
        commits: [
          { hash: "far1", message: "far1", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "mid", message: "mid", authorDate: "2026-01-01T08:20:00Z", lane: 0, x: 1, isMerge: false },
          { hash: "far2", message: "far2", authorDate: "2026-01-01T16:40:00Z", lane: 0, x: 2, isMerge: false },
        ],
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: symmetricGraph, originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      (container.querySelector(".cd-zoom-in") as HTMLElement).click();
      (container.querySelector(".cd-zoom-in") as HTMLElement).click();
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const midBefore = container.querySelector('[data-hash="mid"]') as SVGCircleElement;
      const cxBefore = Number(midBefore.getAttribute("cx"));

      const event = new WheelEvent("wheel", { ctrlKey: false, deltaX: 0, deltaY: 100, cancelable: true });
      svg.dispatchEvent(event);

      const midAfter = container.querySelector('[data-hash="mid"]') as SVGCircleElement;
      const cxAfter = Number(midAfter.getAttribute("cx"));
      expect(cxAfter).toBeLessThan(cxBefore);
    });

    it("the viewBox is in real screen pixels, 1:1 with the width attribute — no squash/letterbox distortion", () => {
      // Node radii, labels and glyphs are drawn in the same coordinate space as the viewBox.
      // If the viewBox width is left in "minutes" (thousands of units) while the svg width
      // attribute is real pixels (~800), the browser's default preserveAspectRatio scales
      // everything down to near-invisible. The two must be numerically equal.
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const viewBoxWidth = Number(svg.getAttribute("viewBox")!.split(" ")[2]);
      const widthAttr = Number(svg.getAttribute("width"));
      expect(viewBoxWidth).toBeCloseTo(widthAttr, 5);
    });

    it("draws a date ruler with tick labels below the graph content, and a gridline through it per tick", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const labels = container.querySelectorAll(".cd-ruler-label");
      const gridLines = container.querySelectorAll(".cd-grid-line");
      expect(labels.length).toBeGreaterThan(0);
      expect(gridLines.length).toBe(labels.length); // one gridline per tick
      for (const label of Array.from(labels)) {
        expect(label.textContent!.length).toBeGreaterThan(0);
      }

      const nodeYs = Array.from(container.querySelectorAll(".cd-node")).map((n) => Number(n.getAttribute("cy")));
      const rulerLabelY = Number(labels[0].getAttribute("y"));
      expect(rulerLabelY).toBeGreaterThan(Math.max(...nodeYs)); // ruler sits below the graph content
    });

    it("the SVG grows tall enough to fit the ruler band below the graph content", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const vb = svg.getAttribute("viewBox")!.split(" ").map(Number);
      const heightAttr = Number(svg.getAttribute("height"));
      expect(heightAttr).toBeCloseTo(vb[3], 5);
      const rulerBg = container.querySelector(".cd-ruler-bg") as SVGRectElement;
      expect(rulerBg).not.toBeNull();
      const rulerTop = Number(rulerBg.getAttribute("y"));
      const rulerHeight = Number(rulerBg.getAttribute("height"));
      expect(rulerTop + rulerHeight).toBeCloseTo(vb[1] + vb[3], 1); // ruler reaches the svg's bottom edge
    });

    it("stretches the svg to fill the graph canvas when that area is taller than the content needs, ruler pinned to its bottom", () => {
      // A sparse graph's natural content height is small — once .cd-graph-canvas itself fills the
      // full view (a prior fix), the content shouldn't just sit in a short svg with dead CSS
      // padding below it; the svg itself should grow to match, with the ruler sliding down to the
      // true bottom of that space rather than floating right under the last lane.
      //
      // Mocked on `.cd-graph-canvas`, not `.cd-graph` itself — `.cd-graph` is the flex column
      // that also holds the legend/zoom-bar/filter rows above the canvas, so its clientHeight
      // includes space those rows already occupy; stretching the svg to fill ALL of it (not just
      // the canvas's own share) would make the combined content taller than the box by exactly
      // those rows' height. Safe to read .cd-graph-canvas's own clientHeight here because
      // `flex: 1; min-height: 0` sizes it purely from .cd-graph's fixed height and its other
      // rows' natural sizes, never from the canvas's own content, so there's nothing for the
      // svg's height (set from this same value, right below) to feed back into on a later render.
      // See the "does not keep growing" test below for the bug an earlier, non-flex version of
      // this had (a graph that became "miles" tall over a few minutes of 15s polling).
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const graphCanvas = container.querySelector(".cd-graph-canvas") as HTMLElement;
      const naturalHeight = Number(
        (container.querySelector(".cd-graph-svg") as SVGSVGElement).getAttribute("height")
      );
      const tallerThanContent = naturalHeight + 400;
      Object.defineProperty(graphCanvas, "clientHeight", { value: tallerThanContent, configurable: true });

      (container.querySelector(".cd-zoom-reset") as HTMLElement).click(); // forces a re-render pass

      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const heightAttr = Number(svg.getAttribute("height"));
      expect(heightAttr).toBeCloseTo(tallerThanContent, 5);
      const vb = svg.getAttribute("viewBox")!.split(" ").map(Number);
      const rulerBg = container.querySelector(".cd-ruler-bg") as SVGRectElement;
      const rulerTop = Number(rulerBg.getAttribute("y"));
      const rulerHeight = Number(rulerBg.getAttribute("height"));
      expect(rulerTop + rulerHeight).toBeCloseTo(vb[1] + vb[3], 1); // ruler still reaches the (now taller) bottom
    });

    it("does not keep growing the svg's height across repeated renders, with the graph canvas's own height held fixed", () => {
      // The bug this guards against: an earlier version gave .cd-graph a `min-height:
      // calc(100% - headerHeightPx)` CSS rule — its rendered height was then
      // max(that min-height, the svg's current content height), which DOES depend on its own
      // content. Feeding that back in as the next render's stretch target was a one-way ratchet
      // (Math.max never shrinks), so any transient bump got permanently baked in and compounded
      // on every 15s poll tick, snowballing into something "miles" tall after being left open a
      // while. Now that .cd-graph-canvas's size instead comes from flex (a function of .cd-graph's
      // fixed height, not of the canvas's own content), simulating several render passes with its
      // clientHeight held constant must converge immediately and stay flat, not keep climbing.
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const graphCanvas = container.querySelector(".cd-graph-canvas") as HTMLElement;
      Object.defineProperty(graphCanvas, "clientHeight", { value: 900, configurable: true });

      const zoomReset = container.querySelector(".cd-zoom-reset") as HTMLElement;
      const heights: number[] = [];
      for (let i = 0; i < 5; i++) {
        zoomReset.click(); // forces a fresh renderGraphContent() pass each time
        const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
        heights.push(Number(svg.getAttribute("height")));
      }
      expect(new Set(heights).size).toBe(1); // identical every pass — no growth across renders
      expect(heights[0]).toBeCloseTo(900, 5);
    });

    it("compresses lane spacing to fit a many-branch repo within the graph canvas, instead of overflowing and needing a vertical scroll", () => {
      // Scrolling the graph canvas vertically isn't really possible in practice — the svg's own
      // wheel handler claims every wheel/trackpad gesture over it, horizontal or vertical, for
      // time-panning, and the scrollbar (the only remaining way down) is easy to miss. A
      // many-branch repo's natural lane spacing (7 lanes here) is squeezed just enough to fit
      // entirely within whatever room is actually available, rather than running past it.
      const manyLanesGraph: CommitGraph = {
        lanes: Array.from({ length: 7 }, (_, i) => ({
          index: i,
          branchName: `branch-${i}`,
          merged: i !== 0,
          branchPointHash: i === 0 ? null : "root",
          mergeCommitHash: null,
        })),
        commits: Array.from({ length: 7 }, (_, i) => ({
          hash: `c${i}`,
          message: `c${i}`,
          authorDate: "2026-01-01T00:00:00Z",
          lane: i,
          x: 0,
          isMerge: false,
        })),
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: manyLanesGraph, originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const graphCanvas = container.querySelector(".cd-graph-canvas") as HTMLElement;
      const naturalHeight = Number(
        (container.querySelector(".cd-graph-svg") as SVGSVGElement).getAttribute("height")
      );
      const shorterThanContent = naturalHeight - 200;
      expect(shorterThanContent).toBeGreaterThan(0); // sanity: the fixture really does need compressing
      Object.defineProperty(graphCanvas, "clientHeight", { value: shorterThanContent, configurable: true });

      (container.querySelector(".cd-zoom-reset") as HTMLElement).click(); // forces a re-render pass

      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      expect(Number(svg.getAttribute("height"))).toBeCloseTo(shorterThanContent, 5);
      const nodeYs = Array.from(container.querySelectorAll(".cd-node")).map((n) => Number(n.getAttribute("cy")));
      expect(new Set(nodeYs).size).toBe(7); // every lane still lands at a distinct, ordered position
    });

    it("keeps the legend/zoom-bar/filter rows inside the graph box's own fixed height, not pushed out by the stretched svg", () => {
      // The legend/zoom-bar/filter rows and the svg used to share ONE scrolling box
      // (.cd-graph). Stretching the svg to fill that box's FULL clientHeight ignored that those
      // rows already occupy part of it — the combined content ended up taller than the box by
      // exactly their height, forcing a scroll past the bottom of the graph just to see
      // everything, and losing the legend/zoom-bar off the top in the process (reported as "the
      // legend disappeared" after the graph was made to fill the screen). The legend/zoom-bar/
      // filter rows must stay reachable without any scrolling at all, whatever the svg's height.
      const container = document.createElement("div");
      document.body.appendChild(container);
      try {
        renderRepoDetail(
          container,
          { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] },
          basicCallbacks
        );
        const graphBox = container.querySelector(".cd-graph") as HTMLElement;
        const graphCanvas = container.querySelector(".cd-graph-canvas") as HTMLElement;
        const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
        const legend = container.querySelector(".cd-lane-legend") as HTMLElement;
        const zoomBar = container.querySelector(".cd-zoom-bar") as HTMLElement;
        // The legend/zoom-bar rows are direct children of .cd-graph (the flex column — styles.css
        // gives overflow: auto to its own scrolling .cd-graph-canvas, not loaded in this DOM-only
        // test environment, so the structure itself is what's checked here), never nested inside
        // .cd-graph-canvas — only the svg itself lives there, so stretching ITS height can never
        // push these rows out of view the way sharing one box did.
        expect(legend.parentElement).toBe(graphBox);
        expect(zoomBar.parentElement).toBe(graphBox);
        expect(svg.parentElement).toBe(graphCanvas);
        expect(legend.parentElement).not.toBe(graphCanvas);
      } finally {
        container.remove();
      }
    });

    it("ruler ticks shift with pan, same as the commit nodes", () => {
      const symmetricGraph: CommitGraph = {
        lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
        commits: [
          { hash: "far1", message: "far1", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "mid", message: "mid", authorDate: "2026-01-01T08:20:00Z", lane: 0, x: 1, isMerge: false },
          { hash: "far2", message: "far2", authorDate: "2026-01-01T16:40:00Z", lane: 0, x: 2, isMerge: false },
        ],
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: symmetricGraph, originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      (container.querySelector(".cd-zoom-in") as HTMLElement).click();
      (container.querySelector(".cd-zoom-in") as HTMLElement).click();
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const gridXBefore = Number(container.querySelector(".cd-grid-line")!.getAttribute("x1"));
      svg.dispatchEvent(new MouseEvent("mousedown", { clientX: 400, button: 0 }));
      window.dispatchEvent(new MouseEvent("mousemove", { clientX: 300 }));
      window.dispatchEvent(new MouseEvent("mouseup"));
      const gridXAfter = Number(container.querySelector(".cd-grid-line")!.getAttribute("x1"));
      expect(gridXAfter).not.toBe(gridXBefore);
    });

    it("draws gridlines behind the graph content, not on top of it", () => {
      // Gridlines must be earlier in the SVG's child order than edges/nodes/capsules — SVG has
      // no z-index, paint order is DOM order, so a gridline appended after the graph content
      // paints over it, visually slicing through merge curves and bubbles.
      const mergeGraph: CommitGraph = {
        lanes: [
          { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null },
          { index: 1, branchName: "feature", merged: true, branchPointHash: "root", mergeCommitHash: "merge" },
        ],
        commits: [
          { hash: "root", message: "root", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "f1", message: "f1", authorDate: "2026-02-01T00:00:00Z", lane: 1, x: 1, isMerge: false },
          { hash: "merge", message: "merge", authorDate: "2026-03-01T00:00:00Z", lane: 0, x: 2, isMerge: true },
        ],
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: mergeGraph, originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const children = Array.from(svg.children);
      const lastGridLineIndex = children.reduce(
        (last, el, i) => (el.classList.contains("cd-grid-line") ? i : last),
        -1
      );
      const firstContentIndex = children.findIndex(
        (el) =>
          el.classList.contains("cd-edge") ||
          el.classList.contains("cd-node") ||
          el.classList.contains("cd-capsule") ||
          el.classList.contains("cd-branch-edge") ||
          el.classList.contains("cd-merge-edge")
      );
      expect(lastGridLineIndex).toBeGreaterThan(-1);
      expect(firstContentIndex).toBeGreaterThan(-1);
      expect(lastGridLineIndex).toBeLessThan(firstContentIndex);
    });

    it("repeats each major gridline's tick label near the top of the graph, not only in the bottom ruler", () => {
      // A gridline spans the full graph height, but its only label used to live in the ruler
      // band at the very bottom — scroll away from the ruler (a tall graph, a short pane) and
      // you see a bare, unexplained vertical line. Mirroring the major tick's label near the top
      // (same pattern as the "now"/"Start" indicators) keeps every gridline self-explanatory
      // regardless of scroll position.
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const topLabels = container.querySelectorAll(".cd-grid-label-top");
      const majorGridLines = container.querySelectorAll(".cd-grid-line-major");
      expect(topLabels.length).toBe(majorGridLines.length);
      expect(topLabels.length).toBeGreaterThan(0);

      const nodeYs = Array.from(container.querySelectorAll(".cd-node")).map((n) => Number(n.getAttribute("cy")));
      const topLabelY = Number(topLabels[0].getAttribute("y"));
      expect(topLabelY).toBeLessThan(Math.min(...nodeYs)); // sits above the graph content, near minY

      const firstMajorX = majorGridLines[0].getAttribute("x1");
      expect(topLabels[0].getAttribute("x")).toBe(firstMajorX); // aligned with its own gridline
      expect(topLabels[0].textContent!.length).toBeGreaterThan(0);
    });

    it("shows a 'now' indicator when the current moment is within the visible range", () => {
      const container = document.createElement("div");
      const nowMs = Date.parse("2026-01-01T12:00:00Z");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [], now: nowMs },
        basicCallbacks
      );
      const nowLine = container.querySelector(".cd-now-line");
      const nowLabel = container.querySelector(".cd-now-label");
      expect(nowLine).not.toBeNull();
      expect(nowLabel).not.toBeNull();
      expect(nowLabel!.textContent).toBe("now");
    });

    it("shows the 'now' indicator at the right edge: the timeline always ends today", () => {
      const container = document.createElement("div");
      const nowMs = Date.parse("2030-01-01T00:00:00Z"); // years after denseGraph's history
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [], now: nowMs },
        basicCallbacks
      );
      expect(container.querySelector(".cd-now-line")).not.toBeNull();
    });

    it("hides the 'now' indicator once the view is zoomed in away from today", () => {
      const container = document.createElement("div");
      const nowMs = Date.parse("2030-01-01T00:00:00Z");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [], now: nowMs },
        basicCallbacks
      );
      const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
      for (let i = 0; i < 60; i++) zoomIn.click(); // narrows around the middle of a 2030-wide range
      expect(container.querySelector(".cd-now-line")).toBeNull();
    });

    it("shows a 'Start' indicator at the earliest commit when it's within the visible range", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const startLine = container.querySelector(".cd-start-line");
      const startLabel = container.querySelector(".cd-start-label");
      expect(startLine).not.toBeNull();
      expect(startLabel).not.toBeNull();
      expect(startLabel!.textContent).toBe("Start");
    });

    it("hides the 'Start' indicator once zoomed away from the earliest commit", () => {
      // far1 is the epoch start; zooming in on mid (center-preserving) narrows the range until
      // far1 falls outside it.
      const symmetricGraph: CommitGraph = {
        lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
        commits: [
          { hash: "far1", message: "far1", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "mid", message: "mid", authorDate: "2026-01-01T08:20:00Z", lane: 0, x: 1, isMerge: false },
          { hash: "far2", message: "far2", authorDate: "2026-01-01T16:40:00Z", lane: 0, x: 2, isMerge: false },
        ],
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: symmetricGraph, originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      expect(container.querySelector(".cd-start-label")).not.toBeNull(); // present at full history
      const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
      for (let i = 0; i < 5; i++) zoomIn.click();
      expect(container.querySelector(".cd-start-line")).toBeNull();
    });
  });

  describe("drag-to-pan", () => {
    it("dragging left shifts the visible range forward in time without changing its width", () => {
      // The viewBox itself is now a fixed screen-pixel window (0..containerWidth) — panning
      // moves which dates map to it, not the viewBox numbers. Observe this via a mid-epoch
      // commit's rendered screen position (cx) instead.
      const container = document.createElement("div");
      const symmetricGraph: CommitGraph = {
        lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
        commits: [
          { hash: "far1", message: "far1", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "mid", message: "mid", authorDate: "2026-01-01T08:20:00Z", lane: 0, x: 1, isMerge: false },
          { hash: "far2", message: "far2", authorDate: "2026-01-01T16:40:00Z", lane: 0, x: 2, isMerge: false },
        ],
      };
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: symmetricGraph, originHash: null, ahead: 0, fileTree: [] },
        { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
      );
      // Panning needs slack: at full-zoom the visible range already equals the filter range (by
      // design — there's nowhere to pan to when everything is already shown), so zoom in first.
      (container.querySelector(".cd-zoom-in") as HTMLElement).click();
      (container.querySelector(".cd-zoom-in") as HTMLElement).click();
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const widthBefore = Number(svg.getAttribute("width"));
      const midBefore = container.querySelector('[data-hash="mid"]') as SVGCircleElement;
      const cxBefore = Number(midBefore.getAttribute("cx"));

      svg.dispatchEvent(new MouseEvent("mousedown", { clientX: 400, button: 0 }));
      window.dispatchEvent(new MouseEvent("mousemove", { clientX: 300 })); // drag left 100px
      window.dispatchEvent(new MouseEvent("mouseup"));

      const widthAfter = Number(svg.getAttribute("width"));
      const midAfter = container.querySelector('[data-hash="mid"]') as SVGCircleElement;
      const cxAfter = Number(midAfter.getAttribute("cx"));
      expect(widthAfter).toBe(widthBefore); // container width never changes with pan
      expect(cxAfter).toBeLessThan(cxBefore); // window moved forward in time, content shifts left
    });

    it("a plain mousemove with no prior mousedown does not pan", () => {
      const container = document.createElement("div");
      renderRepoDetail(container, data, {
        onStartClaudeCode: () => {},
        loadFileContent: async () => ({ isBinary: false, content: "" }),
        highlight: (c) => c,
      });
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const before = svg.getAttribute("viewBox");
      window.dispatchEvent(new MouseEvent("mousemove", { clientX: 300 }));
      expect(svg.getAttribute("viewBox")).toBe(before);
    });

    it("does not register window-level mousemove/mouseup listeners eagerly on every render — only during an active drag", () => {
      // The render function rebuilds the whole DOM on every call (github-status polls, worktree
      // switches, every data change). Registering window listeners unconditionally each time,
      // without ever removing the previous render's, leaks a growing set of closures holding the
      // old (now-detached) DOM and layout alive for the life of the pane.
      const addSpy = vi.spyOn(window, "addEventListener");
      const container = document.createElement("div");
      renderRepoDetail(container, data, {
        onStartClaudeCode: () => {},
        loadFileContent: async () => ({ isBinary: false, content: "" }),
        highlight: (c) => c,
      });
      renderRepoDetail(container, data, {
        onStartClaudeCode: () => {},
        loadFileContent: async () => ({ isBinary: false, content: "" }),
        highlight: (c) => c,
      });
      const eagerMousemoveRegistrations = addSpy.mock.calls.filter(([type]) => type === "mousemove").length;
      expect(eagerMousemoveRegistrations).toBe(0);
      addSpy.mockRestore();
    });
  });

  describe("branch/merge curve smoothness", () => {
    function curveControlPoints(
      path: Element
    ): { start: { x: number; y: number }; c1: { x: number; y: number }; c2: { x: number; y: number }; end: { x: number; y: number } } {
      const d = path.getAttribute("d") ?? "";
      const num = "(-?[\\d.]+)";
      const match = d.match(new RegExp(`^M ${num} ${num} C ${num} ${num}, ${num} ${num}, ${num} ${num}$`));
      if (!match) throw new Error(`unexpected curve path: ${d}`);
      const [x0, y0, c1x, c1y, c2x, c2y, x1, y1] = match.slice(1).map(Number);
      return { start: { x: x0, y: y0 }, c1: { x: c1x, y: c1y }, c2: { x: c2x, y: c2y }, end: { x: x1, y: y1 } };
    }

    it("keeps a minimum horizontal reach on the curve's control points, even when the branch point and the branch's first commit are chronologically close", () => {
      // A wide epoch (a far anchor commit) makes a 30-second real gap map to a near-zero screen
      // distance at full-history zoom, while the lanes are still ~70px apart vertically. A curve
      // whose control points sit at the exact horizontal midpoint of two endpoints that are
      // almost the same x collapses toward a sharp near-vertical kink instead of a smooth S.
      const graph: CommitGraph = {
        lanes: [
          { index: 0, branchName: "main", merged: false, branchPointHash: null, mergeCommitHash: null },
          { index: 1, branchName: "feature", merged: false, branchPointHash: "root", mergeCommitHash: null },
        ],
        commits: [
          { hash: "anchor", message: "anchor", authorDate: "2020-01-01T00:00:00Z", lane: 0, x: -1, isMerge: false },
          { hash: "root", message: "root", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "f1", message: "f1", authorDate: "2026-01-01T00:00:30Z", lane: 1, x: 1, isMerge: false },
        ],
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [] },
        { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
      );
      const branchEdge = container.querySelector(".cd-branch-edge")!;
      const { start, c1 } = curveControlPoints(branchEdge);
      const MIN_REACH_PX = 15; // generous lower bound under the implementation's own floor
      expect(Math.abs(c1.x - start.x)).toBeGreaterThanOrEqual(MIN_REACH_PX);
    });
  });

  describe("edges persist when one endpoint is off-screen", () => {
    function worktree(lastCommitHash: string): WorktreeInfo {
      return {
        path: `/wt/${lastCommitHash}`,
        branch: lastCommitHash,
        isMain: false,
        lastCommitHash,
        lastCommitMessage: "m",
        lastCommitDate: "2026-01-01T00:00:00Z",
      };
    }

    it("a lane-internal edge still draws toward an off-screen neighbor, not just between two on-screen dots", () => {
      // far1 (t=0), mid (t=500min), far2 (t=1000min) — one ctrl+wheel zoom step centered on mid
      // (the proven pattern from the wheel-zoom anchor tests) narrows the window enough that
      // far1 and far2 both fall off-screen, leaving mid the only visible node in its lane.
      const graph: CommitGraph = {
        lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
        commits: [
          { hash: "far1", message: "far1", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "mid", message: "mid", authorDate: "2026-01-01T08:20:00Z", lane: 0, x: 1, isMerge: false },
          { hash: "far2", message: "far2", authorDate: "2026-01-01T16:40:00Z", lane: 0, x: 2, isMerge: false },
        ],
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [] },
        { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
      );
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const event = ctrlWheelEvent(-50);
      Object.defineProperty(event, "clientX", { value: 400, configurable: true });
      svg.dispatchEvent(event);

      expect(container.querySelector('[data-hash="mid"]')).not.toBeNull();
      expect(container.querySelector('[data-hash="far1"]')).toBeNull();
      expect(container.querySelector('[data-hash="far2"]')).toBeNull();
      expect(container.querySelectorAll(".cd-edge").length).toBeGreaterThan(0);
    });

    it("still draws a lane's line across the screen when NO dot from that lane is currently visible at all", () => {
      // a (t=0) and b (t=1000min) are the lane's only two commits — far enough apart that zooming
      // in on the empty gap between them (the midpoint, t=500min) excludes BOTH from view. Every
      // edge-drawing pass keyed off byLane (which only has entries for lanes with at least one
      // visible node) would therefore skip this lane entirely — the line should vanish only
      // because you panned past its actual endpoints, not because neither endpoint happens to be
      // on screen right now; the line itself still crosses the visible window and should render.
      const graph: CommitGraph = {
        lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
        commits: [
          { hash: "a", message: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "b", message: "b", authorDate: "2026-01-01T16:40:00Z", lane: 0, x: 1, isMerge: false },
        ],
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [] },
        { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
      );
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      // Zoom in centered on the midpoint (clientX=400 = 50% of the fallback 800px width, which
      // maps to the exact midpoint of the a..b epoch) — repeated steps shrink the window around
      // that empty midpoint without ever reaching either real commit.
      for (let i = 0; i < 6; i++) {
        const event = ctrlWheelEvent(-50);
        Object.defineProperty(event, "clientX", { value: 400, configurable: true });
        svg.dispatchEvent(event);
      }

      expect(container.querySelector('[data-hash="a"]')).toBeNull();
      expect(container.querySelector('[data-hash="b"]')).toBeNull();
      expect(container.querySelectorAll(".cd-node, .cd-capsule").length).toBe(0); // confirms zero visible dots
      const edges = container.querySelectorAll(".cd-edge.cd-lane-0");
      expect(edges.length).toBeGreaterThan(0);
    });

    it("anchors a branch-off connector to the lane's true first commit (far1), not whatever's currently leftmost VISIBLE (mid)", () => {
      // The branch-off connector represents one fixed real event — where this lane actually
      // forked off — not "whatever's leftmost on screen right now." far1 is the feature lane's
      // real first commit; mid and far2 come later. Zooming in on mid excludes both far1 and
      // far2, leaving mid the only visible feature-lane item. The connector must still be anchored
      // to far1's real (here, off-screen, clamped) position — not to mid, as if the lane forked
      // off again right there.
      const graph: CommitGraph = {
        lanes: [
          { index: 0, branchName: "main", merged: false, branchPointHash: null, mergeCommitHash: null },
          { index: 1, branchName: "feature", merged: false, branchPointHash: "root", mergeCommitHash: null },
        ],
        commits: [
          { hash: "root", message: "root", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "far1", message: "far1", authorDate: "2026-01-02T00:00:00Z", lane: 1, x: 1, isMerge: false },
          { hash: "mid", message: "mid", authorDate: "2026-01-02T08:20:00Z", lane: 1, x: 2, isMerge: false },
          { hash: "far2", message: "far2", authorDate: "2026-01-02T16:40:00Z", lane: 1, x: 3, isMerge: false },
        ],
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [] },
        { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
      );
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      // mid sits at ~79.5% of the root..far2 epoch — anchor the zoom there (not the 50% used by
      // the symmetric far1/mid/far2-only fixtures elsewhere) so repeated zoom-in steps converge
      // on mid specifically, not on empty space between root and far1.
      for (let i = 0; i < 4; i++) {
        const event = ctrlWheelEvent(-50);
        Object.defineProperty(event, "clientX", { value: 636, configurable: true });
        svg.dispatchEvent(event);
      }

      expect(container.querySelector('[data-hash="mid"]')).not.toBeNull();
      expect(container.querySelector('[data-hash="far1"]')).toBeNull(); // true first — off-screen
      expect(container.querySelector('[data-hash="far2"]')).toBeNull();
      // The connector always draws as a curve now — one endpoint is far1's clamped position
      // (y=40, same lane as mid), the other is root's position (y=110, lane 0) — not mid's.
      const branchEdge = container.querySelector(".cd-branch-edge");
      expect(branchEdge).not.toBeNull();
      const d = branchEdge!.getAttribute("d") ?? "";
      const match = d.match(/^M (-?[\d.]+) (-?[\d.]+) C .*, (-?[\d.]+) (-?[\d.]+)$/);
      if (!match) throw new Error(`unexpected curve path: ${d}`);
      const ys = [Number(match[2]), Number(match[4])];
      expect(ys).toContain(40);
      expect(ys).toContain(110);
      // Just the two legitimate lane-internal stubs toward far1 and far2 — no substitute drawn
      // from mid.
      expect(container.querySelectorAll(".cd-edge.cd-lane-1").length).toBe(2);
    });

    it("a branch-off connector still draws as a curve when the branch point is off-screen", () => {
      // A connector always draws as a curve, whether or not either end is currently visible —
      // resolveAnyPoint clamps an off-screen endpoint to a bounded stand-in position, and
      // drawCurve's reach is capped to half that (possibly short, clamped) horizontal distance,
      // so it still can't dominate the viewport or kink sharply (see "branch/merge curve
      // smoothness" and the loop-prevention test below).
      const graph: CommitGraph = {
        lanes: [
          { index: 0, branchName: "main", merged: false, branchPointHash: null, mergeCommitHash: null },
          { index: 1, branchName: "feature", merged: false, branchPointHash: "root", mergeCommitHash: null },
        ],
        commits: [
          { hash: "root", message: "root", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "f1", message: "f1", authorDate: "2026-06-01T00:00:00Z", lane: 1, x: 1, isMerge: false },
        ],
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [], worktrees: [worktree("f1")] },
        { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
      );
      (container.querySelector(".cd-worktree-row") as HTMLElement).click();
      expect(container.querySelector('[data-hash="root"]')).toBeNull(); // off-screen, 5 months away
      const branchEdge = container.querySelector(".cd-branch-edge");
      expect(branchEdge).not.toBeNull();
      expect(branchEdge!.tagName.toLowerCase()).toBe("path");
    });

    it("still draws the connector as a curve when the branch point IS on-screen but the lane has ZERO visible dots of its own", () => {
      // The reverse of the test above: here it's the lane's own commit (f1) that's far enough
      // off-screen that NOTHING from its lane is visible at all — byLane has no entry for it,
      // same as the "a lane's line no longer vanishes" fix for lane-internal edges. The branch
      // point itself (root) is genuinely on-screen. The connector must still draw, anchored at
      // f1's real (off-screen, clamped) position, not disappear just because its lane currently
      // has no dot on screen to hang off of.
      const graph: CommitGraph = {
        lanes: [
          { index: 0, branchName: "main", merged: false, branchPointHash: null, mergeCommitHash: null },
          { index: 1, branchName: "feature", merged: false, branchPointHash: "root", mergeCommitHash: null },
        ],
        commits: [
          { hash: "root", message: "root", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "f1", message: "f1", authorDate: "2026-06-01T00:00:00Z", lane: 1, x: 1, isMerge: false },
        ],
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [], worktrees: [worktree("root")] },
        { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
      );
      (container.querySelector(".cd-worktree-row") as HTMLElement).click();
      expect(container.querySelector('[data-hash="root"]')).not.toBeNull(); // branch point — on-screen
      expect(container.querySelector('[data-hash="f1"]')).toBeNull(); // lane's own commit — off-screen
      expect(container.querySelectorAll(".cd-node.cd-lane-1, .cd-capsule.cd-lane-1").length).toBe(0);
      const branchEdge = container.querySelector(".cd-branch-edge");
      expect(branchEdge).not.toBeNull();
      expect(branchEdge!.tagName.toLowerCase()).toBe("path");
    });

    it("bounds how far off-screen a connector's curve reaches toward, instead of scaling with the real distance", () => {
      // A branch point YEARS before its on-screen branch commit has a real position millions of
      // screen-px off to the left at any reasonable zoom — resolveAnyPoint clamps it to a bounded
      // distance past the viewport edge rather than the literal real gap, or the curve would be
      // drawn (and clipped by the viewBox) from somewhere absurdly far away.
      const graph: CommitGraph = {
        lanes: [
          { index: 0, branchName: "main", merged: false, branchPointHash: null, mergeCommitHash: null },
          { index: 1, branchName: "feature", merged: false, branchPointHash: "root", mergeCommitHash: null },
        ],
        commits: [
          { hash: "root", message: "root", authorDate: "2010-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "f1", message: "f1", authorDate: "2026-01-01T00:00:00Z", lane: 1, x: 1, isMerge: false },
        ],
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [], worktrees: [worktree("f1")] },
        { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
      );
      (container.querySelector(".cd-worktree-row") as HTMLElement).click();
      // The curve's "M" start point is root's (possibly-clamped) resolved position.
      const branchEdge = container.querySelector(".cd-branch-edge")!;
      const d = branchEdge.getAttribute("d") ?? "";
      const match = d.match(/^M (-?[\d.]+) /);
      if (!match) throw new Error(`unexpected curve path: ${d}`);
      const clampedX = Number(match[1]);
      expect(Math.abs(clampedX)).toBeLessThan(200); // clamped near the edge, not millions of px away
    });

    it("never draws a self-intersecting loop for an off-screen branch point, at any lane gap", () => {
      // The old bug: a curve toward an off-screen stub could get bezier control points that cross
      // each other in x, producing a self-intersecting loop instead of a smooth line. Verifies
      // drawCurve's reach-capping (half the real horizontal distance, once that distance reads as
      // visually distinct) holds even at a large lane gap (lane 3 vs lane 0, 140px apart).
      const graph: CommitGraph = {
        lanes: [
          { index: 0, branchName: "main", merged: false, branchPointHash: null, mergeCommitHash: null },
          { index: 1, branchName: "b1", merged: false, branchPointHash: null, mergeCommitHash: null },
          { index: 2, branchName: "b2", merged: false, branchPointHash: null, mergeCommitHash: null },
          { index: 3, branchName: "feature", merged: false, branchPointHash: "root", mergeCommitHash: null },
        ],
        commits: [
          { hash: "root", message: "root", authorDate: "2010-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "f1", message: "f1", authorDate: "2026-01-01T00:00:00Z", lane: 3, x: 1, isMerge: false },
        ],
      };
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [], worktrees: [worktree("f1")] },
        { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
      );
      (container.querySelector(".cd-worktree-row") as HTMLElement).click();
      const branchEdge = container.querySelector(".cd-branch-edge")!;
      const d = branchEdge.getAttribute("d") ?? "";
      const match = d.match(/^M (-?[\d.]+) (-?[\d.]+) C (-?[\d.]+) (-?[\d.]+), (-?[\d.]+) (-?[\d.]+), (-?[\d.]+) (-?[\d.]+)/);
      if (!match) throw new Error(`unexpected curve path: ${d}`);
      const [, fromX, , c1x, , c2x, , toX] = match.map(Number);
      const forward = toX >= fromX;
      if (forward) expect(c1x).toBeLessThanOrEqual(c2x);
      else expect(c1x).toBeGreaterThanOrEqual(c2x);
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

describe("jumpToCommitHash", () => {
  // A far anchor widens the epoch so the burst's own tight internal gaps are small relative to
  // pxPerMinute at full-history zoom — otherwise (as with GitHub-status-on-a-capsule above) the
  // burst never clusters into a bubble in the first place, and there'd be nothing to dissolve.
  function burstGraph(): CommitGraph {
    return {
      lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
      commits: [
        { hash: "anchor", message: "anchor", authorDate: "2020-01-01T00:00:00Z", lane: 0, x: -1, isMerge: false },
        { hash: "a1", message: "a1", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "a2", message: "a2", authorDate: "2026-01-01T00:00:30Z", lane: 0, x: 1, isMerge: false },
        { hash: "a3", message: "a3", authorDate: "2026-01-01T00:01:00Z", lane: 0, x: 2, isMerge: false },
      ],
    };
  }

  function worktree(lastCommitHash: string): WorktreeInfo {
    return {
      path: `/wt/${lastCommitHash}`,
      branch: lastCommitHash,
      isMain: false,
      lastCommitHash,
      lastCommitMessage: "m",
      lastCommitDate: "2026-01-01T00:00:00Z",
    };
  }

  it("narrows the visible range until the target's own cluster has dissolved to a dot", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: burstGraph(), originHash: null, ahead: 0, fileTree: [], worktrees: [worktree("a2")] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    (container.querySelector(".cd-worktree-row") as HTMLElement).click();
    expect(container.querySelectorAll(".cd-node[data-hash='a2']")).toHaveLength(1);
  });

  it("dissolves a 1-second-apart burst (real git timestamp resolution) into its own dot", () => {
    // git commits have second, not minute, resolution (git-log.ts uses %aI) — a 60s zoom floor
    // can never narrow enough to separate a 1-second-apart burst, leaving jumpToCommitHash
    // silently unable to isolate its target (resolved stays undefined, no flash, no dot).
    function tightBurstGraph(): CommitGraph {
      return {
        lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
        commits: [
          { hash: "anchor", message: "anchor", authorDate: "2020-01-01T00:00:00Z", lane: 0, x: -1, isMerge: false },
          { hash: "b1", message: "b1", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "b2", message: "b2", authorDate: "2026-01-01T00:00:01Z", lane: 0, x: 1, isMerge: false },
        ],
      };
    }
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: tightBurstGraph(), originHash: null, ahead: 0, fileTree: [], worktrees: [worktree("b2")] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    (container.querySelector(".cd-worktree-row") as HTMLElement).click();
    expect(container.querySelectorAll(".cd-node[data-hash='b2']")).toHaveLength(1);
    expect(container.querySelector(".cd-node-jump-flash")).not.toBeNull();
  });

  it("lands within the current filter bounds, not outside them", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: burstGraph(), originHash: null, ahead: 0, fileTree: [], worktrees: [worktree("a1")] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    (container.querySelector(".cd-worktree-row") as HTMLElement).click();
    const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
    const vb = svg.getAttribute("viewBox")!.split(" ").map(Number);
    const epochStartX = -((Date.parse("2026-01-01T00:00:00Z") - Date.parse("2020-01-01T00:00:00Z")) / 60000);
    expect(vb[0]).toBeGreaterThanOrEqual(epochStartX - 1);
  });

  it("a target with no neighbors on its lane falls back to the minimum visible range, no NaN", () => {
    const container = document.createElement("div");
    const graph: CommitGraph = {
      lanes: [
        { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null },
        { index: 1, branchName: "solo", merged: false, branchPointHash: "a", mergeCommitHash: null },
      ],
      commits: [
        { hash: "a", message: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "lonely", message: "lonely", authorDate: "2026-03-01T00:00:00Z", lane: 1, x: 1, isMerge: false },
      ],
    };
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [], worktrees: [worktree("lonely")] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    expect(() => (container.querySelector(".cd-worktree-row") as HTMLElement).click()).not.toThrow();
    const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
    const vb = svg.getAttribute("viewBox")!.split(" ").map(Number);
    expect(Number.isNaN(vb[2])).toBe(false);
    expect(vb[2]).toBeGreaterThan(0);
  });
});

describe("GitHub status on a capsule", () => {
  // Under the new linear/viewBox model, whether a,b,c cluster at full-history zoom depends on
  // their real-time gap relative to the *whole* epoch (pxPerMinute = containerWidth / epoch
  // span), not a fixed compression constant — so two far anchor commits widen the epoch enough
  // that a,b,c's 5-minute gaps are negligible by comparison and reliably cluster into one bubble.
  const sessionGraph: CommitGraph = {
    lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
    commits: [
      { hash: "anchor-early", message: "anchor-early", authorDate: "2020-01-01T00:00:00Z", lane: 0, x: -1, isMerge: false },
      { hash: "a", message: "a", authorDate: "2026-01-01T09:00:00Z", lane: 0, x: 0, isMerge: false },
      { hash: "b", message: "b", authorDate: "2026-01-01T09:05:00Z", lane: 0, x: 1, isMerge: false },
      { hash: "c", message: "c", authorDate: "2026-01-01T09:10:00Z", lane: 0, x: 2, isMerge: false },
      { hash: "anchor-late", message: "anchor-late", authorDate: "2032-01-01T00:00:00Z", lane: 0, x: 3, isMerge: false },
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

describe("date-range filter", () => {
  function twoMonthGraph(): CommitGraph {
    return {
      lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
      commits: [
        { hash: "jan", message: "jan", authorDate: "2026-01-15T00:00:00Z", lane: 0, x: 0, isMerge: false },
        { hash: "mar", message: "mar", authorDate: "2026-03-15T18:00:00Z", lane: 0, x: 1, isMerge: false },
      ],
    };
  }

  it("typing a filter range that excludes all commits shows the empty state, not a blank SVG", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: twoMonthGraph(), originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    const startInput = container.querySelector(".cd-filter-date-start") as HTMLInputElement;
    const endInput = container.querySelector(".cd-filter-date-end") as HTMLInputElement;
    startInput.value = "2026-02-01";
    startInput.dispatchEvent(new Event("change"));
    endInput.value = "2026-02-15";
    endInput.dispatchEvent(new Event("change"));
    expect(container.querySelectorAll(".cd-node, .cd-capsule")).toHaveLength(0);
    expect(container.querySelector(".cd-graph-empty-state")).not.toBeNull();
    expect(container.querySelector(".cd-graph-empty-state")!.hidden).toBe(false);
  });

  it("Reset after an empty-matching filter brings commits back and hides the empty state", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: twoMonthGraph(), originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    const startInput = container.querySelector(".cd-filter-date-start") as HTMLInputElement;
    startInput.value = "2026-02-01";
    startInput.dispatchEvent(new Event("change"));
    (container.querySelector(".cd-filter-reset") as HTMLElement).click();
    expect(container.querySelectorAll(".cd-node, .cd-capsule").length).toBeGreaterThan(0);
    const emptyState = container.querySelector(".cd-graph-empty-state") as HTMLElement | null;
    expect(emptyState === null || emptyState.hidden).toBe(true);
  });

  it("narrowing the filter auto-fits the visible range to the new bounds", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: twoMonthGraph(), originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    expect(container.querySelector('[data-hash="jan"]')).not.toBeNull();
    const startInput = container.querySelector(".cd-filter-date-start") as HTMLInputElement;
    startInput.value = "2026-03-01";
    startInput.dispatchEvent(new Event("change"));
    // the viewBox itself is a fixed screen-pixel window now — auto-fit is observed via which
    // commits are in view, not via viewBox numbers.
    expect(container.querySelector('[data-hash="jan"]')).toBeNull(); // no longer in the filtered range
    expect(container.querySelector('[data-hash="mar"]')).not.toBeNull();
  });

  it("a single-commit repo's filter stays non-degenerate (Reset doesn't blank the graph)", () => {
    // layout.epochStartMs === layout.epochEndMs for one commit — the render pads filterStartMs/
    // filterEndMs to a ±1 day window, but the filter UI must be built from that padded window,
    // not the raw (zero-width) epoch, or its Reset (and any date-input change) collapses the
    // filter back to zero width and blanks the graph.
    const container = document.createElement("div");
    const oneCommitGraph: CommitGraph = {
      lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
      commits: [{ hash: "only", message: "only", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false }],
    };
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: oneCommitGraph, originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    expect(container.querySelector('[data-hash="only"]')).not.toBeNull();
    (container.querySelector(".cd-filter-reset") as HTMLElement).click();
    expect(container.querySelector('[data-hash="only"]')).not.toBeNull();
    expect(container.querySelector(".cd-graph-empty-state")).toBeNull();
    const startInput = container.querySelector(".cd-filter-date-start") as HTMLInputElement;
    const endInput = container.querySelector(".cd-filter-date-end") as HTMLInputElement;
    expect(startInput.value).not.toBe(endInput.value); // filter range stays non-degenerate
  });

  it("picking an end date includes commits made on that day, not just before its midnight", () => {
    // Date.parse("YYYY-MM-DD") gives UTC midnight at the START of that day — treating the
    // picked end date as that exact instant excludes every commit actually made on it.
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: twoMonthGraph(), originHash: null, ahead: 0, fileTree: [] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    const endInput = container.querySelector(".cd-filter-date-end") as HTMLInputElement;
    endInput.value = "2026-03-15"; // the exact day the "mar" commit was made
    endInput.dispatchEvent(new Event("change"));
    expect(container.querySelector('[data-hash="mar"]')).not.toBeNull();
  });

  describe("cluster popup", () => {
    const basicCallbacks = {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (c: string) => c,
    };

    function denseGraph(): CommitGraph {
      return {
        lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
        commits: [
          { hash: "a", message: "first of the pair", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "b", message: "second of the pair", authorDate: "2026-01-01T00:01:00Z", lane: 0, x: 1, isMerge: false },
          { hash: "c", message: "a lone commit", authorDate: "2026-01-02T00:00:00Z", lane: 0, x: 2, isMerge: false },
        ],
      };
    }

    it("clicking a capsule opens a popup listing each of its commits", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const popup = container.querySelector(".cd-cluster-popup") as HTMLElement;
      expect(popup.hidden).toBe(true);

      const capsule = container.querySelector(".cd-capsule") as SVGElement;
      capsule.dispatchEvent(new MouseEvent("click", { clientX: 50, clientY: 50 }));

      expect(popup.hidden).toBe(false);
      const rows = popup.querySelectorAll(".cd-cluster-popup-row");
      expect(rows).toHaveLength(2);
      expect(popup.textContent).toContain("first of the pair");
      expect(popup.textContent).toContain("second of the pair");
    });

    it("clicking a commit row in the popup jumps to that commit and closes the popup", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const capsule = container.querySelector(".cd-capsule") as SVGElement;
      capsule.dispatchEvent(new MouseEvent("click", { clientX: 50, clientY: 50 }));
      const popup = container.querySelector(".cd-cluster-popup") as HTMLElement;
      const row = popup.querySelector('.cd-cluster-popup-row[data-hash="b"]') as HTMLElement;

      row.click();

      expect(popup.hidden).toBe(true);
      // Isolating "b" zooms in until it's no longer merged into the capsule with "a".
      expect(container.querySelector('[data-hash="b"]')).not.toBeNull();
      expect(container.querySelectorAll(".cd-capsule")).toHaveLength(0);
    });

    it("clicking outside the popup closes it", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const capsule = container.querySelector(".cd-capsule") as SVGElement;
      capsule.dispatchEvent(new MouseEvent("click", { clientX: 50, clientY: 50 }));
      const popup = container.querySelector(".cd-cluster-popup") as HTMLElement;
      expect(popup.hidden).toBe(false);

      container.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

      expect(popup.hidden).toBe(true);
    });

    // The plugin re-renders into the same container on every poll and view switch, so the popup
    // that is on screen is not the one the first render created.
    it("clicking outside still closes the popup after the view has re-rendered", () => {
      const container = document.createElement("div");
      const input = { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] };
      renderRepoDetail(container, input, basicCallbacks);
      renderRepoDetail(container, input, basicCallbacks);
      const capsule = container.querySelector(".cd-capsule") as SVGElement;
      capsule.dispatchEvent(new MouseEvent("click", { clientX: 50, clientY: 50 }));
      const popup = container.querySelector(".cd-cluster-popup") as HTMLElement;
      expect(popup.hidden).toBe(false);

      container.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

      expect(popup.hidden).toBe(true);
    });

    it("Escape still closes the popup after the view has re-rendered", () => {
      const container = document.createElement("div");
      const input = { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] };
      renderRepoDetail(container, input, basicCallbacks);
      renderRepoDetail(container, input, basicCallbacks);
      const capsule = container.querySelector(".cd-capsule") as SVGElement;
      capsule.dispatchEvent(new MouseEvent("click", { clientX: 50, clientY: 50 }));
      const popup = container.querySelector(".cd-cluster-popup") as HTMLElement;

      container.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

      expect(popup.hidden).toBe(true);
    });
  });

  describe("graph edge padding", () => {
    it("keeps the first and last commit inset from the viewBox edge, not flush against it", () => {
      // At full-history zoom, the first/last commit sits exactly at visibleStartMs/visibleEndMs —
      // without a reserved margin its circle (and a capsule's larger radius) would be clipped by
      // the viewBox boundary, as seen with a capsule rendered half-off-screen at the left edge.
      const container = document.createElement("div");
      renderRepoDetail(container, data, {
        onStartClaudeCode: () => {},
        loadFileContent: async () => ({ isBinary: false, content: "" }),
        highlight: (c) => c,
      });
      const nodes = container.querySelectorAll(".cd-node");
      const firstCx = Number((nodes[0] as SVGCircleElement).getAttribute("cx"));
      const lastCx = Number((nodes[nodes.length - 1] as SVGCircleElement).getAttribute("cx"));
      expect(firstCx).toBeGreaterThan(0);
      expect(lastCx).toBeLessThan(800); // DEFAULT_GRAPH_WIDTH_PX fallback used in this test environment
    });
  });

  describe("off-screen navigation arrows", () => {
    const basicCallbacks = {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (c: string) => c,
    };

    // a (t=0) and b (t=1000min) are the only two commits, far enough apart that zooming in on
    // their empty midpoint (the proven pattern from the off-screen-edge tests above) excludes
    // both from view while both remain within the (unfiltered) filter range.
    function gappedGraph(): CommitGraph {
      return {
        lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
        commits: [
          { hash: "a", message: "a", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
          { hash: "b", message: "b", authorDate: "2026-01-01T16:40:00Z", lane: 0, x: 1, isMerge: false },
        ],
      };
    }

    function zoomToEmptyMidpoint(svg: SVGSVGElement): void {
      for (let i = 0; i < 6; i++) {
        const event = ctrlWheelEvent(-50);
        Object.defineProperty(event, "clientX", { value: 400, configurable: true });
        svg.dispatchEvent(event);
      }
    }

    it("shows both nav arrows are hidden while commits are visible", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: gappedGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      expect((container.querySelector(".cd-nav-arrow-left") as HTMLElement).hidden).toBe(true);
      expect((container.querySelector(".cd-nav-arrow-right") as HTMLElement).hidden).toBe(true);
    });

    it("hides an arrow via an explicit inline display:none, not just the hidden attribute", () => {
      // Obsidian's own theme CSS resets `display` on every <button> for consistent icon-button
      // layout — any author rule for `display`, at any specificity, beats the UA default
      // `[hidden] { display: none }` in the cascade, so the `hidden` attribute alone silently
      // fails to hide a real <button> inside the app even though it reads as hidden here. An
      // inline style can't be beaten by an external stylesheet rule, so it must be set too.
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: gappedGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const left = container.querySelector(".cd-nav-arrow-left") as HTMLElement;
      expect(left.style.display).toBe("none");

      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      zoomToEmptyMidpoint(svg);
      expect(left.hidden).toBe(false);
      expect(left.style.display).not.toBe("none");
    });

    it("shows both arrows when panned to a gap with no commits on screen, between two real commits", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: gappedGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      zoomToEmptyMidpoint(svg);
      expect(container.querySelectorAll(".cd-node, .cd-capsule").length).toBe(0); // confirms the gap

      expect((container.querySelector(".cd-nav-arrow-left") as HTMLElement).hidden).toBe(false);
      expect((container.querySelector(".cd-nav-arrow-right") as HTMLElement).hidden).toBe(false);
    });

    it("clicking the right arrow jumps forward to the next commit", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: gappedGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      zoomToEmptyMidpoint(svg);

      (container.querySelector(".cd-nav-arrow-right") as HTMLElement).click();

      expect(container.querySelector('[data-hash="b"]')).not.toBeNull();
    });

    it("clicking the left arrow jumps backward to the previous commit", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: gappedGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      zoomToEmptyMidpoint(svg);

      (container.querySelector(".cd-nav-arrow-left") as HTMLElement).click();

      expect(container.querySelector('[data-hash="a"]')).not.toBeNull();
    });

    it("hides the side arrow when there is no commit in that direction within the active filter", () => {
      // Narrowing the date filter to exclude "jan" leaves "mar" as the only candidate, sitting
      // at the very right edge of the (now narrower) filter range. Repeated center-zoom shrinks
      // the visible window symmetrically around its midpoint, converging away from that edge —
      // "mar" falls out of view with nothing before it left in the filter to jump back to.
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: twoMonthGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const startInput = container.querySelector(".cd-filter-date-start") as HTMLInputElement;
      startInput.value = "2026-02-01";
      startInput.dispatchEvent(new Event("change"));
      const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
      for (let i = 0; i < 60; i++) zoomIn.click();

      expect(container.querySelectorAll(".cd-node, .cd-capsule").length).toBe(0);
      expect((container.querySelector(".cd-nav-arrow-left") as HTMLElement).hidden).toBe(true);
      expect((container.querySelector(".cd-nav-arrow-right") as HTMLElement).hidden).toBe(false);
    });
  });
});
