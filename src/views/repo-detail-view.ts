import { ItemView, WorkspaceLeaf, Notice } from "obsidian";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import hljs from "highlight.js";
import {
  getCommitLog,
  getOriginStatus,
  getBranchTips,
  pickTrunkBranch,
  getOriginTipHash,
} from "../scanner/git-log";
import { buildCommitGraph } from "../graph/build-graph";
import { buildFileTree } from "../scanner/file-tree";
import { readFileForViewer } from "../scanner/file-content";
import { renderRepoDetail } from "./repo-detail-render";
import { startClaudeCode } from "../actions/claude-launcher";
import type { FileTreeNode } from "../types";

export const REPO_DETAIL_VIEW_TYPE = "coding-dashboard-repo-detail-view";

const execFileAsync = promisify(execFile);

export class RepoDetailView extends ItemView {
  private repoName = "";
  private repoPath = "";

  getViewType(): string {
    return REPO_DETAIL_VIEW_TYPE;
  }

  getDisplayText(): string {
    return this.repoName || "Repo Detail";
  }

  async setRepo(name: string, path: string): Promise<void> {
    this.repoName = name;
    this.repoPath = path;
    await this.refresh();
  }

  async onOpen(): Promise<void> {
    if (this.repoPath) await this.refresh();
  }

  private async refresh(): Promise<void> {
    const [commits, branchTips, originStatus, fileTree] = await Promise.all([
      getCommitLog(this.repoPath),
      getBranchTips(this.repoPath),
      getOriginStatus(this.repoPath),
      buildFileTree(this.repoPath),
    ]);

    if (branchTips.length === 0 || commits.length === 0) {
      renderRepoDetail(
        this.contentEl,
        {
          repoName: this.repoName,
          repoPath: this.repoPath,
          graph: { lanes: [], commits: [] },
          originHash: null,
          ahead: 0,
          fileTree,
        },
        this.callbacks()
      );
      return;
    }

    const trunkName = pickTrunkBranch(branchTips);
    const graph = buildCommitGraph(commits, branchTips, trunkName);
    // originHash is the commit origin/<trunk> actually points at — not the local
    // trunk tip, which diverges from it whenever there are unpushed commits
    // (see ledger pre-flight ruling for 2026-09-29-coding-dashboard).
    const originHash = originStatus.hasUpstream
      ? await getOriginTipHash(this.repoPath, trunkName)
      : null;

    renderRepoDetail(
      this.contentEl,
      {
        repoName: this.repoName,
        repoPath: this.repoPath,
        graph,
        originHash,
        ahead: originStatus.ahead,
        fileTree,
      },
      this.callbacks()
    );
  }

  private callbacks() {
    return {
      onStartClaudeCode: (repoPath: string) => {
        startClaudeCode(repoPath, execFileAsync).catch((err: Error) => {
          new Notice(`Couldn't start Claude Code: ${err.message}`);
        });
      },
      loadFileContent: async (node: FileTreeNode) => readFileForViewer(node.path),
      highlight: (code: string, fileName: string) => {
        try {
          const language = fileName.split(".").pop() ?? "";
          return hljs.highlight(code, { language, ignoreIllegals: true }).value;
        } catch {
          return hljs.highlightAuto(code).value;
        }
      },
    };
  }
}
