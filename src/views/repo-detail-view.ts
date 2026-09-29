import { ItemView, WorkspaceLeaf, Notice, type ViewStateResult } from "obsidian";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import hljs from "highlight.js";
import {
  getCommitLog,
  getBranchTips,
  pickTrunkBranch,
  getOriginTipHash,
  getAheadCount,
} from "../scanner/git-log";
import { buildCommitGraph } from "../graph/build-graph";
import { buildFileTree } from "../scanner/file-tree";
import { readFileForViewer } from "../scanner/file-content";
import { listWorktrees } from "../scanner/repo-scanner";
import { renderRepoDetail } from "./repo-detail-render";
import { startClaudeCode } from "../actions/claude-launcher";
import type { FileTreeNode, WorktreeInfo } from "../types";

export const REPO_DETAIL_VIEW_TYPE = "coding-dashboard-repo-detail-view";

const execFileAsync = promisify(execFile);

interface RepoDetailViewState {
  repoName?: string;
  repoPath?: string;
}

export class RepoDetailView extends ItemView {
  private repoName = "";
  private repoPath = "";
  private selectedWorktreePath = "";
  private isRefreshing = false;

  getViewType(): string {
    return REPO_DETAIL_VIEW_TYPE;
  }

  getDisplayText(): string {
    return this.repoName || "Repo Detail";
  }

  // Persists repoPath into Obsidian's workspace layout so this tab survives
  // an app restart instead of restoring blank (final review Important #6).
  getState(): Record<string, unknown> {
    return { repoName: this.repoName, repoPath: this.repoPath };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const typed = state as RepoDetailViewState | undefined;
    if (typed?.repoPath) {
      this.repoName = typed.repoName ?? "";
      this.repoPath = typed.repoPath;
      this.selectedWorktreePath = typed.repoPath;
      await this.refresh();
    }
    await super.setState(state, result);
  }

  async onOpen(): Promise<void> {
    if (this.repoPath) await this.refresh();
  }

  private async refresh(): Promise<void> {
    if (this.isRefreshing) return;
    this.isRefreshing = true;
    try {
      const worktreePath = this.selectedWorktreePath || this.repoPath;
      const [commits, branchTips, fileTree, rawWorktrees] = await Promise.all([
        getCommitLog(this.repoPath),
        getBranchTips(this.repoPath),
        buildFileTree(worktreePath),
        listWorktrees(this.repoPath),
      ]);
      const worktrees: WorktreeInfo[] = rawWorktrees.map((wt) => ({
        path: wt.path,
        branch: wt.branch,
        isMain: wt.path === this.repoPath,
        lastCommitHash: "",
        lastCommitMessage: "",
        lastCommitDate: "",
      }));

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
            worktrees,
            selectedWorktreePath: worktreePath,
          },
          this.callbacks()
        );
        return;
      }

      const trunkName = pickTrunkBranch(branchTips);
      const graph = buildCommitGraph(commits, branchTips, trunkName);
      const trunkTip = branchTips.find((b) => b.name === trunkName);
      // Resolved unconditionally (not gated on the checked-out branch's
      // upstream status): getOriginTipHash already returns null when there
      // is no origin/<trunk> ref, and the checked-out worktree may be on a
      // different branch than trunk entirely (final review Important #7).
      const originHash = await getOriginTipHash(this.repoPath, trunkName);
      const ahead =
        originHash && trunkTip ? await getAheadCount(this.repoPath, originHash, trunkTip.tipHash) : 0;

      renderRepoDetail(
        this.contentEl,
        {
          repoName: this.repoName,
          repoPath: this.repoPath,
          graph,
          originHash,
          ahead,
          fileTree,
          worktrees,
          selectedWorktreePath: worktreePath,
        },
        this.callbacks()
      );
    } catch (err) {
      this.contentEl.empty();
      const message = document.createElement("div");
      message.className = "cd-detail-error";
      message.textContent = `Couldn't load ${this.repoName || this.repoPath}: ${(err as Error).message}`;
      this.contentEl.appendChild(message);
    } finally {
      this.isRefreshing = false;
    }
  }

  private callbacks() {
    return {
      onStartClaudeCode: (repoPath: string) => {
        startClaudeCode(repoPath, execFileAsync).catch((err: Error) => {
          new Notice(`Couldn't start Claude Code in ${repoPath}: ${err.message}`);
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
      onSelectWorktree: (path: string) => {
        this.selectedWorktreePath = path;
        void this.refresh();
      },
    };
  }
}
