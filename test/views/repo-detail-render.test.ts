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

// A commit's tick, and where it sits on screen (its hover area starts 6px left of the centre line).
const tickEl = (c: HTMLElement, hash: string) => c.querySelector(`g.cd-tick[data-hash="${hash}"]`);
const tickX = (c: HTMLElement, hash: string) => Number(tickEl(c, hash)!.querySelector(".cd-tick-hit")!.getAttribute("x")) + 6;
// Main's row is the trunk's hit area; every other ledger row has its own on the time axis.
const ROW_HITS = "rect.cd-track-hit, g.cd-ledger-row > rect.cd-ledger-hit";
const rowTops = (c: HTMLElement) => Array.from(c.querySelectorAll(ROW_HITS)).map((r) => Number(r.getAttribute("y")));
const rowBottoms = (c: HTMLElement) =>
  Array.from(c.querySelectorAll(ROW_HITS)).map((r) => Number(r.getAttribute("y")) + Number(r.getAttribute("height")));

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
  it("renders the header, the branch's line, and the file tree", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, data, {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (code) => code,
    });
    expect(container.querySelector(".cd-detail-header h1")?.textContent).toBe("sample-repo");
    expect(container.querySelectorAll("path.cd-strand")).toHaveLength(1);
    expect(container.querySelector(".cd-origin-tick")).toBeNull();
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

  it("shows a custom tooltip with the full commit message when hovering the commit's tick, and hides it on mouseleave", () => {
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
    const circle = container.querySelector('g.cd-tick[data-hash="c1"] .cd-tick-hit')!;
    const tooltip = container.querySelector(".cd-tooltip") as HTMLElement;
    expect(tooltip.hidden).toBe(true);

    circle.dispatchEvent(new MouseEvent("mouseenter", { clientX: 100, clientY: 50 }));
    expect(tooltip.hidden).toBe(false);
    expect(tooltip.textContent).toContain("this is a much longer commit message than the truncated label shows");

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

    const circle = container.querySelector(".cd-tick-hit")!;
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

  describe("Copy all", () => {
    const twoFiles: RepoDetailData = {
      ...data,
      fileTree: [
        {
          name: "src",
          path: "/repo/src",
          relativePath: "src",
          isDirectory: true,
          children: [
            { name: "a.ts", path: "/repo/src/a.ts", relativePath: "src/a.ts", isDirectory: false },
            { name: "b.ts", path: "/repo/src/b.ts", relativePath: "src/b.ts", isDirectory: false },
          ],
        },
      ],
    };
    const bodies: Record<string, string> = { "src/a.ts": "const a = 1;\nconst b = 2;\n", "src/b.ts": "other" };
    const open = async (container: HTMLElement, name: string) => {
      const row = Array.from(container.querySelectorAll(".cd-tree-row")).find((el) => el.textContent === name) as HTMLElement;
      row.click();
      await vi.advanceTimersByTimeAsync(0);
    };
    const mount = (over: Partial<Parameters<typeof renderRepoDetail>[2]> = {}) => {
      const container = document.createElement("div");
      renderRepoDetail(container, twoFiles, {
        onStartClaudeCode: () => {},
        loadFileContent: async (node) => ({ isBinary: false, content: bodies[node.relativePath] }),
        highlight: (c) => `<i>${c}</i>`,
        ...over,
      });
      return container;
    };
    const stubClipboard = (writeText: (t: string) => Promise<void>) => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    };
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => {
      vi.useRealTimers();
      Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    });

    it("is hidden until a text file is open, and the file path sits beside it", async () => {
      const container = mount();
      const btn = container.querySelector(".cd-file-head .cd-copy-all") as HTMLButtonElement;
      expect(btn.hidden).toBe(true);
      await open(container, "a.ts");
      expect(btn.hidden).toBe(false);
      expect(btn.textContent).toBe("Copy all");
      expect(container.querySelector(".cd-file-head .cd-file-path")!.textContent).toBe("src/a.ts");
    });

    it("copies the whole file as plain text, not the highlighted markup", async () => {
      const writeText = vi.fn(async () => {});
      stubClipboard(writeText);
      const container = mount();
      await open(container, "a.ts");
      (container.querySelector(".cd-copy-all") as HTMLButtonElement).click();
      await vi.advanceTimersByTimeAsync(0);
      expect(writeText).toHaveBeenCalledWith("const a = 1;\nconst b = 2;\n");
    });

    it("says Copied for a moment, then goes back to Copy all", async () => {
      stubClipboard(async () => {});
      const container = mount();
      await open(container, "a.ts");
      const btn = container.querySelector(".cd-copy-all") as HTMLButtonElement;
      btn.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(btn.textContent).toBe("Copied");
      await vi.advanceTimersByTimeAsync(1500);
      expect(btn.textContent).toBe("Copy all");
      expect(btn.disabled).toBe(false);
    });

    it("is disabled while the copy is in flight, so a second click copies nothing more", async () => {
      let release: () => void = () => {};
      const writeText = vi.fn(() => new Promise<void>((r) => (release = r)));
      stubClipboard(writeText);
      const container = mount();
      await open(container, "a.ts");
      const btn = container.querySelector(".cd-copy-all") as HTMLButtonElement;
      btn.click();
      expect(btn.disabled).toBe(true);
      btn.click();
      expect(writeText).toHaveBeenCalledTimes(1);
      release();
      await vi.advanceTimersByTimeAsync(1500);
      expect(btn.disabled).toBe(false);
    });

    it("says so when the clipboard refuses, and can be tried again", async () => {
      stubClipboard(async () => {
        throw new Error("denied");
      });
      const container = mount();
      await open(container, "a.ts");
      const btn = container.querySelector(".cd-copy-all") as HTMLButtonElement;
      btn.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(btn.textContent).toBe("Couldn't copy");
      await vi.advanceTimersByTimeAsync(2000);
      expect(btn.textContent).toBe("Copy all");
      expect(btn.disabled).toBe(false);
    });

    it("copies the whole file, not the cut-off preview, when the file is too big to show in full", async () => {
      const writeText = vi.fn(async () => {});
      stubClipboard(writeText);
      const loadFullText = vi.fn(async () => "the entire file, far past the preview cap");
      const container = mount({
        loadFileContent: async () => ({ isBinary: false, content: "the entire fi\n\n… truncated (file is larger than 200KB)", truncated: true }),
        loadFullText,
      });
      await open(container, "a.ts");
      (container.querySelector(".cd-copy-all") as HTMLButtonElement).click();
      await vi.advanceTimersByTimeAsync(0);
      expect(loadFullText).toHaveBeenCalledWith(twoFiles.fileTree[0].children![0]);
      expect(writeText).toHaveBeenCalledWith("the entire file, far past the preview cap");
    });

    it("shows Copying… and stays disabled while a big file is read", async () => {
      stubClipboard(async () => {});
      let release: (t: string) => void = () => {};
      const container = mount({
        loadFileContent: async () => ({ isBinary: false, content: "x", truncated: true }),
        loadFullText: () => new Promise<string>((r) => (release = r)),
      });
      await open(container, "a.ts");
      const btn = container.querySelector(".cd-copy-all") as HTMLButtonElement;
      btn.click();
      expect(btn.textContent).toBe("Copying…");
      expect(btn.disabled).toBe(true);
      release("all of it");
      await vi.advanceTimersByTimeAsync(0);
      expect(btn.textContent).toBe("Copied");
    });

    it("says Couldn't copy, and copies nothing, when the full file cannot be read", async () => {
      const writeText = vi.fn(async () => {});
      stubClipboard(writeText);
      const container = mount({
        loadFileContent: async () => ({ isBinary: false, content: "x", truncated: true }),
        loadFullText: async () => {
          throw new Error("EACCES");
        },
      });
      await open(container, "a.ts");
      const btn = container.querySelector(".cd-copy-all") as HTMLButtonElement;
      btn.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(btn.textContent).toBe("Couldn't copy");
      expect(writeText).not.toHaveBeenCalled();
    });

    it("says so when the browser has no clipboard at all", async () => {
      const container = mount();
      await open(container, "a.ts");
      const btn = container.querySelector(".cd-copy-all") as HTMLButtonElement;
      btn.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(btn.textContent).toBe("Couldn't copy");
    });

    it("copies the file that is open now, not the one before", async () => {
      const writeText = vi.fn(async () => {});
      stubClipboard(writeText);
      const container = mount();
      await open(container, "a.ts");
      await open(container, "b.ts");
      (container.querySelector(".cd-copy-all") as HTMLButtonElement).click();
      await vi.advanceTimersByTimeAsync(0);
      expect(writeText).toHaveBeenCalledWith("other");
    });

    it("is hidden again for a binary file or one that failed to load", async () => {
      const container = mount({ loadFileContent: async (node) => (node.name === "a.ts" ? { isBinary: true, content: "" } : Promise.reject(new Error("nope"))) });
      const btn = container.querySelector(".cd-copy-all") as HTMLButtonElement;
      await open(container, "a.ts");
      expect(btn.hidden).toBe(true);
      await open(container, "b.ts");
      expect(btn.hidden).toBe(true);
    });

    it("is hidden while a file is loading, so it never copies the previous file's text", async () => {
      const container = mount();
      await open(container, "a.ts");
      const btn = container.querySelector(".cd-copy-all") as HTMLButtonElement;
      expect(btn.hidden).toBe(false);
      const slow = mount({ loadFileContent: () => new Promise(() => {}) });
      await open(slow, "a.ts");
      expect((slow.querySelector(".cd-copy-all") as HTMLButtonElement).hidden).toBe(true);
    });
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

  it("shows a Hide repo button in the header only when onHideRepo is given", () => {
    const base = {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (c: string) => c,
    };
    const without = document.createElement("div");
    renderRepoDetail(without, data, base);
    expect(without.querySelector(".cd-hide-repo-detail")).toBeNull();

    const withHide = document.createElement("div");
    const onHideRepo = vi.fn();
    renderRepoDetail(withHide, data, { ...base, onHideRepo });
    (withHide.querySelector(".cd-hide-repo-detail") as HTMLElement).click();
    expect(onHideRepo).toHaveBeenCalledWith("/repo");
  });

  it("shows a Delete repo button next to Hide repo only when onDeleteRepo is given, one call per click burst", () => {
    const base = {
      onStartClaudeCode: () => {},
      loadFileContent: async () => ({ isBinary: false, content: "" }),
      highlight: (c: string) => c,
      onHideRepo: () => {},
    };
    const without = document.createElement("div");
    renderRepoDetail(without, data, base);
    expect(without.querySelector(".cd-delete-repo-detail")).toBeNull();

    const withDelete = document.createElement("div");
    const onDeleteRepo = vi.fn();
    renderRepoDetail(withDelete, data, { ...base, onDeleteRepo });
    const button = withDelete.querySelector(".cd-delete-repo-detail") as HTMLButtonElement;
    expect(button.textContent).toBe("Delete repo");
    expect(button.previousElementSibling?.classList.contains("cd-hide-repo-detail")).toBe(true);
    button.click();
    button.click();
    expect(onDeleteRepo).toHaveBeenCalledTimes(1);
    expect(onDeleteRepo).toHaveBeenCalledWith("/repo");
  });

  it("has no Apps Script bar when the repo has no .clasp.json", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, data, { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c });
    expect(container.querySelector(".cd-gas-bar")).toBeNull();
  });

  it("shows a checking bar under the route bar while the first Apps Script check runs", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, { ...data, gas: { checking: true } }, { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c });
    const bar = container.querySelector(".cd-gas-bar")!;
    expect(bar.textContent).toContain("Checking Apps Script…");
    expect(bar.previousElementSibling!.classList.contains("cd-route-bar")).toBe(true);
  });

  it("shows the clasp error when the check failed", () => {
    const container = document.createElement("div");
    renderRepoDetail(container, { ...data, gas: { checking: false, error: "clasp not found. Set its path in plugin settings." } }, { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c });
    expect(container.querySelector(".cd-gas-bar.cd-gas-bad")!.textContent).toContain("clasp not found");
    expect(container.querySelector(".cd-gas-marks")).toBeNull();
  });

  it("draws a marker on the matching commit and says so in the bar", () => {
    const container = document.createElement("div");
    const gas = { checking: false, live: { projects: [{ name: "", totalVersions: 1, deployments: [{ ver: "97", label: "v97", matchHash: "c1", differing: [] }] }] } };
    renderRepoDetail(container, { ...data, gas }, { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c });
    expect(container.querySelector(".cd-gas-marks circle.cd-gas-dot")).not.toBeNull();
    expect(container.querySelector(".cd-gas-marks .cd-gas-pill-text")).toBeNull();
    expect(container.querySelector(".cd-gas-zone")).toBeNull();
    const chip = container.querySelector(".cd-gas-bar .cd-gas-chip") as HTMLElement;
    expect(chip.textContent).toContain("root script");
    expect(chip.getAttribute("title")).toContain("v97 matches c1 on main");
    expect(container.querySelector(".cd-gas-bar .cd-gas-legend")).not.toBeNull();
  });

  it("hides the legacy root script until '+ legacy' is clicked", () => {
    const container = document.createElement("div");
    const dep = [{ ver: "97", label: "v97", matchHash: "c1", differing: [] }];
    const gas = {
      checking: false,
      live: {
        projects: [
          { name: "", legacy: true, totalVersions: 1, deployments: dep },
          { name: "fan", totalVersions: 1, deployments: dep },
        ],
      },
    };
    renderRepoDetail(container, { ...data, repoPath: "/repo-with-legacy", gas }, { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c });
    const names = () => Array.from(container.querySelectorAll(".cd-gas-bar .cd-gas-chip b")).map((n) => n.textContent);
    expect(names()).toEqual(["fan"]);
    expect(container.querySelectorAll(".cd-gas-marks circle.cd-gas-dot")).toHaveLength(1);
    (container.querySelector(".cd-gas-legacy-toggle") as HTMLElement).click();
    expect(names()).toEqual(["root script", "fan"]);
    expect(container.querySelectorAll(".cd-gas-marks circle.cd-gas-dot")).toHaveLength(2);
    expect(container.querySelector(".cd-gas-legacy-toggle")!.textContent).toBe("− legacy");
    (container.querySelector(".cd-gas-legacy-toggle") as HTMLElement).click();
    expect(names()).toEqual(["fan"]);
  });

  it("re-renders when the Apps Script result changes", () => {
    expect(repoDetailRenderKey({ ...data, gas: { checking: true } })).not.toBe(repoDetailRenderKey({ ...data, gas: { checking: false, error: "x" } }));
  });

  it("sizes the SVG viewBox to fit every row", () => {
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
    const tops = rowTops(container);
    expect(tops).toHaveLength(4);
    for (const y of tops) expect(y).toBeGreaterThanOrEqual(minY);
    for (const y of rowBottoms(container)) expect(y).toBeLessThanOrEqual(minY + height);
    expect(width).toBeGreaterThan(minX);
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

    it("marks the commit that is a worktree's current tip with a diamond on its tick", () => {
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
      const mainTip = container.querySelector('g.cd-tick[data-hash="c2"]')!;
      const secondaryTip = container.querySelector('g.cd-tick[data-hash="c1"]')!;
      expect(mainTip.querySelector(".cd-tick-worktree")).toBeNull(); // main's own tip is not marked
      expect(secondaryTip.querySelector(".cd-tick-worktree")).not.toBeNull(); // the actual secondary worktree's tip is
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
      const rowFor = (id: string) => container.querySelector(`g.cd-ledger-leftrow[data-row-id="${id}"]`)!;
      expect(rowFor("main").querySelector(".cd-ledger-worktree")).toBeNull();
      expect(rowFor("lane:1").querySelector(".cd-ledger-worktree")).not.toBeNull();
      rowFor("lane:1").querySelector("g.cd-ledger-name")!.dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
      expect((container.querySelector(".cd-tooltip") as HTMLElement).textContent).toContain("has an active worktree");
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

      expect(container.querySelector('g.cd-tick[data-hash="c2"]')).not.toBeNull();
      expect(container.querySelector(".cd-tick-flash")).not.toBeNull();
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
      expect(container.querySelector('g.cd-tick[data-hash="c2"]')).not.toBeNull();
      expect(container.querySelector(".cd-tick-flash")).not.toBeNull();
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
      expect(container.querySelector(".cd-tick-flash")).toBeNull();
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

    it("draws each commit as its own tick, never grouping close-together ones", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      expect(container.querySelectorAll("g.cd-tick")).toHaveLength(3);
      expect(container.querySelector(".cd-capsule")).toBeNull();
    });

    it("zooming in via the + button keeps narrowing the range until two close commits are separate ticks", () => {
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
      expect(container.querySelectorAll("g.cd-tick[data-hash='a'], g.cd-tick[data-hash='b']")).toHaveLength(2);
    });

    it("reset returns to the full-history view after zooming in", () => {
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
      for (let i = 0; i < 60; i++) zoomIn.click();
      expect(container.querySelectorAll("g.cd-tick").length).toBeLessThan(3); // zoomed in far: most commits are out of view
      (container.querySelector(".cd-zoom-reset") as HTMLElement).click();
      expect(container.querySelectorAll("g.cd-tick")).toHaveLength(3);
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
      // exactly what full history already shows: all three commits.
      expect(container.querySelectorAll("g.cd-tick")).toHaveLength(3);
      expect(container.querySelector('[data-hash="c"]')).not.toBeNull();
    });

    it("the SVG's width attribute stays constant across zoom — only the mapped date range narrows", () => {
      // The viewBox is real screen pixels now (0..containerWidth), so it no longer shrinks with
      // zoom the way a "minutes" viewBox would — the window narrows internally (visibleStartMs/
      // visibleEndMs), observable as commits dropping out of view.
      const container = document.createElement("div");
      renderRepoDetail(
        container,
        { repoName: "r", repoPath: "/r", graph: denseGraph(), originHash: null, ahead: 0, fileTree: [] },
        basicCallbacks
      );
      const svg = container.querySelector(".cd-graph-svg") as SVGSVGElement;
      const widthBefore = Number(svg.getAttribute("width"));
      expect(container.querySelectorAll("g.cd-tick")).toHaveLength(3); // every commit starts in view
      const zoomIn = container.querySelector(".cd-zoom-in") as HTMLElement;
      for (let i = 0; i < 60; i++) zoomIn.click();
      const widthAfter = Number(svg.getAttribute("width"));
      const vb = svg.getAttribute("viewBox")!.split(" ").map(Number);
      expect(widthAfter).toBe(widthBefore); // no CSS-multiplier zoom, ever
      expect(vb[2]).toBeCloseTo(widthAfter, 5); // viewBox stays real screen pixels, 1:1
      expect(container.querySelectorAll("g.cd-tick").length).toBeLessThan(3); // proof zoom narrowed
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
      const cxBefore = tickX(container, "anchor");
      expect(container.querySelector('[data-hash="far1"]')).not.toBeNull(); // both edges visible at full zoom

      // happy-dom's getBoundingClientRect() returns an all-zero rect (no real layout engine) —
      // the implementation falls back to DEFAULT_GRAPH_WIDTH_PX (800). The time axis runs between the ledger's
      // columns (244 to 800 - 24 = 776 at that width), so the cursor clientX must be the axis midpoint, 510.
      const event = ctrlWheelEvent(-50);
      Object.defineProperty(event, "clientX", { value: 510, configurable: true });
      svg.dispatchEvent(event);

      const cxAfter = tickX(container, "anchor");
      expect(cxAfter).toBeCloseTo(cxBefore, 0); // anchor stays under the cursor
      expect(container.querySelector('[data-hash="far1"]')).toBeNull(); // proof the window narrowed
    });

    it("wheel-zoom holds an OFF-CENTER cursor position across REPEATED steps (a naive center-anchored zoom would drift)", () => {
      // off sits at 20% of the full epoch (t=200min of 0..1000min), so the cursor lands at
      // clientX=350.4 (20% along the time axis, which runs 244 to 776 at the 800px fallback width) — a
      // center-anchored implementation would pass a single center-cursor test but drift "off" away from the cursor here.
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
      const cxBefore = tickX(container, "off");

      for (let i = 0; i < 5; i++) {
        const event = ctrlWheelEvent(-50);
        Object.defineProperty(event, "clientX", { value: 350.4, configurable: true });
        svg.dispatchEvent(event);
      }

      const cxAfter = tickX(container, "off");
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
      const cxBefore = tickX(container, "mid");

      const event = new WheelEvent("wheel", { ctrlKey: false, deltaX: 100, deltaY: 0, cancelable: true });
      svg.dispatchEvent(event);

      const widthAfter = Number(svg.getAttribute("width"));
      const cxAfter = tickX(container, "mid");
      expect(widthAfter).toBe(widthBefore); // no zoom change from a plain scroll
      expect(cxAfter).toBeLessThan(cxBefore); // positive deltaX scrolls the view forward in time
      expect(event.defaultPrevented).toBe(true); // don't let the page itself scroll
    });

    describe("a vertical wheel over the timeline", () => {
      function zoomedContainer(): { container: HTMLElement; svg: SVGSVGElement } {
        const graph: CommitGraph = {
          lanes: [{ index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null }],
          commits: [
            { hash: "far1", message: "far1", authorDate: "2026-01-01T00:00:00Z", lane: 0, x: 0, isMerge: false },
            { hash: "mid", message: "mid", authorDate: "2026-01-01T08:20:00Z", lane: 0, x: 1, isMerge: false },
            { hash: "far2", message: "far2", authorDate: "2026-01-01T16:40:00Z", lane: 0, x: 2, isMerge: false },
          ],
        };
        const container = document.createElement("div");
        renderRepoDetail(container, { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [] }, basicCallbacks);
        (container.querySelector(".cd-zoom-in") as HTMLElement).click();
        (container.querySelector(".cd-zoom-in") as HTMLElement).click();
        return { container, svg: container.querySelector(".cd-graph-svg") as SVGSVGElement };
      }

      it("is left to the browser (not prevented, time range unchanged) so the page can scroll", () => {
        const { container, svg } = zoomedContainer();
        const cxBefore = tickX(container, "mid");
        const event = new WheelEvent("wheel", { ctrlKey: false, deltaX: 0, deltaY: 100, cancelable: true });
        svg.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
        expect(tickX(container, "mid")).toBe(cxBefore);
      });

      it("pans time when Shift is held, using deltaY", () => {
        const { container, svg } = zoomedContainer();
        const cxBefore = tickX(container, "mid");
        const event = new WheelEvent("wheel", { ctrlKey: false, deltaX: 0, deltaY: 100, cancelable: true });
        Object.defineProperty(event, "shiftKey", { value: true, configurable: true }); // happy-dom drops modifiers at construction
        svg.dispatchEvent(event);
        expect(tickX(container, "mid")).toBeLessThan(cxBefore);
        expect(event.defaultPrevented).toBe(true);
      });

      it("a diagonal swipe with equal deltas is left to the browser", () => {
        const { container, svg } = zoomedContainer();
        const cxBefore = tickX(container, "mid");
        const event = new WheelEvent("wheel", { ctrlKey: false, deltaX: 50, deltaY: 50, cancelable: true });
        svg.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
        expect(tickX(container, "mid")).toBe(cxBefore);
      });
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

      const rulerLabelY = Number(labels[0].getAttribute("y"));
      expect(rulerLabelY).toBeGreaterThan(Math.max(...rowBottoms(container))); // ruler sits below the graph content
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
        const zoomBar = container.querySelector(".cd-zoom-bar") as HTMLElement;
        // The legend/zoom-bar rows are direct children of .cd-graph (the flex column — styles.css
        // gives overflow: auto to its own scrolling .cd-graph-canvas, not loaded in this DOM-only
        // test environment, so the structure itself is what's checked here), never nested inside
        // .cd-graph-canvas — only the svg itself lives there, so stretching ITS height can never
        // push these rows out of view the way sharing one box did.
        expect(zoomBar.parentElement).toBe(graphBox);
        expect(svg.parentElement).toBe(graphCanvas);
        expect(zoomBar.parentElement).not.toBe(graphCanvas);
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
      // 20px on the narrower axis; a bigger drag runs into the end of the range, where the shift can be a whole number of gridline steps
      window.dispatchEvent(new MouseEvent("mousemove", { clientX: 380 }));
      window.dispatchEvent(new MouseEvent("mouseup"));
      const gridXAfter = Number(container.querySelector(".cd-grid-line")!.getAttribute("x1"));
      expect(gridXAfter).not.toBe(gridXBefore);
    });

    it("draws gridlines behind the graph content, not on top of it", () => {
      // Gridlines must be earlier in the SVG's child order than strands/connectors/ticks — SVG has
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
          el.classList.contains("cd-track-hit") ||
          el.classList.contains("cd-strand") ||
          el.classList.contains("cd-connector") ||
          el.classList.contains("cd-tick")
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

      const topLabelY = Number(topLabels[0].getAttribute("y"));
      expect(topLabelY).toBeLessThan(Math.min(...rowTops(container))); // sits above the graph content, near minY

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
      (container.querySelector(".cd-zoom-reset") as HTMLElement).click();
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
      const cxBefore = tickX(container, "mid");

      svg.dispatchEvent(new MouseEvent("mousedown", { clientX: 400, button: 0 }));
      window.dispatchEvent(new MouseEvent("mousemove", { clientX: 300 })); // drag left 100px
      window.dispatchEvent(new MouseEvent("mouseup"));

      const widthAfter = Number(svg.getAttribute("width"));
      const cxAfter = tickX(container, "mid");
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
  describe("ghost branches", () => {
    const ghost = {
      mergeHash: "c2",
      mergedAt: "2026-01-02T00:00:00Z",
      mergeMessage: "Merge feature/gone: gone",
      name: "feature/gone",
      commits: [{ hash: "g1", authorDate: "2026-01-01T12:00:00Z", message: "a change" }],
      tipHash: "g1",
      fork: { hash: "c1", authorDate: "2026-01-01T00:00:00Z", message: "init" },
      nested: [],
    };
    const mount = (over: Partial<RepoDetailData> = {}) => {
      const container = document.createElement("div");
      renderRepoDetail(container, { ...data, repoPath: `/repo-ghost-${Math.random()}`, ...over }, {
        onStartClaudeCode: () => {},
        loadFileContent: async () => ({ isBinary: false, content: "" }),
        highlight: (code) => code,
      });
      return container;
    };

    it("draws no markers when there are no ghosts", () => {
      expect(mount().querySelector(".cd-ghost-marker")).toBeNull();
      expect(mount({ ghosts: [] }).querySelector(".cd-ghost-marker")).toBeNull();
    });

    it("draws a square on the merge commit and opens the branch when clicked", () => {
      const container = mount({ ghosts: [ghost] });
      const marker = container.querySelector("g.cd-ghost-marker")!;
      expect(marker.getAttribute("aria-label")).toContain("feature/gone");
      expect(container.querySelectorAll("g.cd-ghost-strand")).toHaveLength(0);
      marker.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(container.querySelectorAll("g.cd-ghost-strand")).toHaveLength(1);
    });

    it("draws nothing for a ghost whose merge commit is not in the graph", () => {
      expect(mount({ ghosts: [{ ...ghost, mergeHash: "elsewhere" }] }).querySelector(".cd-ghost-marker")).toBeNull();
    });

    it("counts ghosts in the render key, so a deleted branch causes a redraw", () => {
      expect(repoDetailRenderKey({ ...data, ghosts: [ghost] })).not.toBe(repoDetailRenderKey(data));
    });

    it("keeps a pinned ghost open when the same repo is drawn again", () => {
      const repoPath = "/repo-ghost-pinned";
      const first = mount({ repoPath, ghosts: [ghost] });
      first.querySelector("g.cd-ghost-marker")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      const second = mount({ repoPath, ghosts: [ghost] });
      expect(second.querySelectorAll("g.cd-ghost-strand")).toHaveLength(1);
    });
  });
});

describe("repoDetailRenderKey", () => {
  it("changes when the open PRs change", () => {
    const pr = { number: 1, title: "t", url: "u", author: "a", head: "h", base: "main", headHash: "x" };
    expect(repoDetailRenderKey({ ...data, openPrs: [pr] })).not.toBe(repoDetailRenderKey({ ...data, openPrs: [] }));
  });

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

  it("zooms until the target commit is its own tick", () => {
    const container = document.createElement("div");
    renderRepoDetail(
      container,
      { repoName: "r", repoPath: "/r", graph: burstGraph(), originHash: null, ahead: 0, fileTree: [], worktrees: [worktree("a2")] },
      { onStartClaudeCode: () => {}, loadFileContent: async () => ({ isBinary: false, content: "" }), highlight: (c) => c }
    );
    (container.querySelector(".cd-worktree-row") as HTMLElement).click();
    expect(container.querySelectorAll("g.cd-tick[data-hash='a2']")).toHaveLength(1);
  });

  it("isolates a 1-second-apart burst (real git timestamp resolution) as its own tick", () => {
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
    expect(container.querySelectorAll("g.cd-tick[data-hash='b2']")).toHaveLength(1);
    expect(container.querySelector(".cd-tick-flash")).not.toBeNull();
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
    expect(container.querySelectorAll("path.cd-strand")).toHaveLength(0);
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
    expect(container.querySelectorAll("path.cd-strand").length).toBeGreaterThan(0);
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
    (container.querySelector(".cd-zoom-reset") as HTMLElement).click();
    // two months at the width of the pane: too far out for ticks, so commits are bars (here one per stretch)
    expect(container.querySelector('[data-hash="jan"]')).not.toBeNull();
    expect(container.querySelectorAll("path.cd-strand").length).toBeGreaterThan(0);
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
    const startInput = container.querySelector(".cd-filter-date-start") as HTMLInputElement;
    const endInput = container.querySelector(".cd-filter-date-end") as HTMLInputElement;
    startInput.value = "2026-03-15"; // a one-day range: the exact day the "mar" commit was made
    startInput.dispatchEvent(new Event("change"));
    endInput.value = "2026-03-15";
    endInput.dispatchEvent(new Event("change"));
    expect(container.querySelector(".cd-graph-empty-state") === null || (container.querySelector(".cd-graph-empty-state") as HTMLElement).hidden).toBe(true);
    expect(container.querySelector('[data-hash="mar"]')).not.toBeNull();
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
      // The trunk's line is "M x0 y L x1 y": first and last commit.
      const parts = container.querySelector("path.cd-strand")!.getAttribute("d")!.split(" ");
      const firstCx = Number(parts[1]);
      const lastCx = Number(parts[4]);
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
      expect(container.querySelectorAll("g.cd-tick").length).toBe(0); // confirms the gap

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

      expect(container.querySelectorAll("g.cd-tick").length).toBe(0);
      expect((container.querySelector(".cd-nav-arrow-left") as HTMLElement).hidden).toBe(true);
      expect((container.querySelector(".cd-nav-arrow-right") as HTMLElement).hidden).toBe(false);
    });
  });
});
