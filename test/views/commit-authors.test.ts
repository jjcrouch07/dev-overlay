// test/views/commit-authors.test.ts
import { describe, it, expect } from "vitest";
import { renderRepoDetail } from "../../src/views/repo-detail-render";
import type { CommitGraph, RepoDetailData } from "../../src/views/repo-detail-render";

const lane0 = { index: 0, branchName: "main", merged: true, branchPointHash: null, mergeCommitHash: null };

// Three commits far apart (separate dots), by two authors.
const spread: CommitGraph = {
  lanes: [lane0],
  commits: [
    { hash: "a", message: "first", authorDate: "2026-01-01T00:00:00Z", authorName: "Josh May", lane: 0, x: 0, isMerge: false },
    { hash: "b", message: "second", authorDate: "2026-01-10T00:00:00Z", authorName: "jjcrouch07", lane: 0, x: 1, isMerge: false },
    { hash: "c", message: "third", authorDate: "2026-01-20T00:00:00Z", authorName: "Josh May", lane: 0, x: 2, isMerge: false },
  ],
};

// Two commits a minute apart (one capsule), then a far one.
const clustered: CommitGraph = {
  lanes: [lane0],
  commits: [
    { hash: "p", message: "pair one", authorDate: "2026-01-01T00:00:00Z", authorName: "Josh May", lane: 0, x: 0, isMerge: false },
    { hash: "q", message: "pair two", authorDate: "2026-01-01T00:01:00Z", authorName: "jjcrouch07", lane: 0, x: 1, isMerge: false },
    { hash: "r", message: "alone", authorDate: "2026-01-02T00:00:00Z", authorName: "Josh May", lane: 0, x: 2, isMerge: false },
  ],
};

const deps = {
  onStartClaudeCode: () => {},
  loadFileContent: async () => ({ isBinary: false as const, content: "" }),
  highlight: (c: string) => c,
};

function render(graph: CommitGraph): HTMLElement {
  const data: RepoDetailData = { repoName: "r", repoPath: "/r", graph, originHash: null, ahead: 0, fileTree: [] };
  const container = document.createElement("div");
  renderRepoDetail(container, data, deps);
  return container;
}

const node = (c: HTMLElement, hash: string) => c.querySelector(`.cd-node[data-hash='${hash}']`) as SVGElement;
const hover = (el: Element) => el.dispatchEvent(new MouseEvent("mouseenter", { clientX: 10, clientY: 10 }));

describe("commit authors", () => {
  it("names the author in a commit's hover text", () => {
    const c = render(spread);
    hover(node(c, "b"));
    expect((c.querySelector(".cd-tooltip") as HTMLElement).textContent).toBe("second · jjcrouch07");
  });

  it("leaves the hover text alone when the author is unknown", () => {
    const noAuthor: CommitGraph = {
      ...spread,
      commits: spread.commits.map(({ authorName: _a, ...rest }) => rest),
    };
    const c = render(noAuthor);
    hover(node(c, "b"));
    expect((c.querySelector(".cd-tooltip") as HTMLElement).textContent).toBe("second");
  });

  it("summarises who is inside a cluster bubble on hover", () => {
    const c = render(clustered);
    hover(c.querySelector(".cd-capsule") as Element);
    expect((c.querySelector(".cd-tooltip") as HTMLElement).textContent).toBe(
      "2 commits on main · Josh May 1, jjcrouch07 1"
    );
  });

  it("shows the author on each row of the cluster popup", () => {
    const c = render(clustered);
    (c.querySelector(".cd-capsule") as Element).dispatchEvent(new MouseEvent("click", { clientX: 5, clientY: 5 }));
    const authors = Array.from(c.querySelectorAll(".cd-cluster-popup-row .cd-cluster-popup-author")).map(
      (e) => e.textContent
    );
    expect(authors).toEqual(["Josh May", "jjcrouch07"]);
  });
});

describe("author filter", () => {
  const chips = (c: HTMLElement) => Array.from(c.querySelectorAll(".cd-author-chip"));

  it("lists each author with a commit count, busiest first", () => {
    expect(chips(render(spread)).map((e) => e.textContent)).toEqual(["Josh May · 2", "jjcrouch07 · 1"]);
  });

  it("is hidden when only one person (or nobody) authored the commits", () => {
    const solo: CommitGraph = { ...spread, commits: spread.commits.map((x) => ({ ...x, authorName: "Josh May" })) };
    expect(chips(render(solo))).toHaveLength(0);
    const none: CommitGraph = { ...spread, commits: spread.commits.map(({ authorName: _a, ...rest }) => rest) };
    expect(chips(render(none))).toHaveLength(0);
  });

  it("fades everyone else's commits when an author is picked, and restores them on a second click", () => {
    const c = render(spread);
    (chips(c)[1] as HTMLElement).click(); // jjcrouch07
    expect(node(c, "a").classList.contains("cd-dimmed")).toBe(true);
    expect(node(c, "b").classList.contains("cd-dimmed")).toBe(false);
    expect(node(c, "c").classList.contains("cd-dimmed")).toBe(true);
    expect(chips(c)[1].getAttribute("aria-pressed")).toBe("true");

    (chips(c)[1] as HTMLElement).click();
    expect(c.querySelectorAll(".cd-dimmed")).toHaveLength(0);
    expect(chips(c)[1].getAttribute("aria-pressed")).toBe("false");
  });

  it("only fades a cluster bubble when every commit inside is by someone else", () => {
    const c = render(clustered);
    (chips(c)[0] as HTMLElement).click(); // Josh May is in the bubble, so it stays lit
    expect(c.querySelector(".cd-capsule")?.classList.contains("cd-dimmed")).toBe(false);
  });
});
