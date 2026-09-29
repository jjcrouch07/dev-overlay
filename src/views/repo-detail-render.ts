import { layoutGraph } from "../graph/layout-graph";
import type { CommitGraph, FileTreeNode } from "../types";

export type { CommitGraph, FileTreeNode };

export interface RepoDetailData {
  repoName: string;
  repoPath: string;
  graph: CommitGraph;
  originHash: string | null;
  ahead: number;
  fileTree: FileTreeNode[];
}

export interface RepoDetailCallbacks {
  onStartClaudeCode: (repoPath: string) => void;
  loadFileContent: (node: FileTreeNode) => Promise<{ isBinary: boolean; content: string }>;
  highlight: (code: string, fileName: string) => string;
}

const SVG_NS = "http://www.w3.org/2000/svg";

export function renderRepoDetail(
  container: HTMLElement,
  data: RepoDetailData,
  callbacks: RepoDetailCallbacks
): void {
  container.innerHTML = "";

  const header = document.createElement("div");
  header.className = "cd-detail-header";
  const title = document.createElement("h1");
  title.textContent = data.repoName;
  header.appendChild(title);
  const path = document.createElement("div");
  path.className = "cd-detail-path";
  path.textContent = data.repoPath;
  header.appendChild(path);
  const startButton = document.createElement("button");
  startButton.className = "cd-start-claude";
  startButton.textContent = "Start Claude Code";
  startButton.addEventListener("click", () => callbacks.onStartClaudeCode(data.repoPath));
  header.appendChild(startButton);
  container.appendChild(header);

  const graphContainer = document.createElement("div");
  graphContainer.className = "cd-graph";
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "cd-graph-svg");
  const laidOut = layoutGraph(data.graph);

  for (const commit of laidOut) {
    const circle = document.createElementNS(SVG_NS, "circle");
    circle.setAttribute("cx", String(commit.px));
    circle.setAttribute("cy", String(commit.py));
    circle.setAttribute("r", "6");
    circle.setAttribute("class", `cd-node cd-lane-${commit.lane}`);
    circle.dataset.hash = commit.hash;
    svg.appendChild(circle);
  }

  if (data.originHash) {
    const originCommit = laidOut.find((c) => c.hash === data.originHash);
    if (originCommit) {
      const tick = document.createElementNS(SVG_NS, "line");
      tick.setAttribute("class", "cd-origin-tick");
      tick.setAttribute("x1", String(originCommit.px));
      tick.setAttribute("x2", String(originCommit.px));
      tick.setAttribute("y1", String(originCommit.py + 12));
      tick.setAttribute("y2", String(originCommit.py + 36));
      svg.appendChild(tick);
    }
  }

  graphContainer.appendChild(svg);
  container.appendChild(graphContainer);

  const layout = document.createElement("div");
  layout.className = "cd-layout";

  const treePanel = document.createElement("div");
  treePanel.className = "cd-tree-panel";

  const contentPanel = document.createElement("div");
  contentPanel.className = "cd-content-panel";
  const contentHead = document.createElement("div");
  contentHead.className = "cd-file-head";
  const preEl = document.createElement("pre");
  contentPanel.appendChild(contentHead);
  contentPanel.appendChild(preEl);

  function renderNode(node: FileTreeNode, parent: HTMLElement, depth: number): void {
    const row = document.createElement("div");
    row.className = "cd-tree-row";
    row.style.paddingLeft = `${depth * 16}px`;
    row.textContent = node.name;
    if (!node.isDirectory) {
      row.addEventListener("click", async () => {
        contentHead.textContent = node.relativePath;
        const result = await callbacks.loadFileContent(node);
        preEl.innerHTML = "";
        if (result.isBinary) {
          const msg = document.createElement("div");
          msg.className = "cd-binary-message";
          msg.textContent = "Binary file — preview not available";
          preEl.appendChild(msg);
        } else {
          const code = document.createElement("code");
          code.innerHTML = callbacks.highlight(result.content, node.name);
          preEl.appendChild(code);
        }
      });
    }
    parent.appendChild(row);
    if (node.children) {
      for (const child of node.children) {
        renderNode(child, parent, depth + 1);
      }
    }
  }

  for (const node of data.fileTree) {
    renderNode(node, treePanel, 0);
  }

  layout.appendChild(treePanel);
  layout.appendChild(contentPanel);
  container.appendChild(layout);
}
