import {
  getCommitLog,
  getBranchTips,
  pickTrunkBranch,
  pickMergeTarget,
  getOriginTipHash,
  getAheadCount,
  getBranchSync,
  getRemoteBranchTips,
  getReachableHashes,
  getRemoteHost,
  getHeadCommit,
  isSquashMerged,
  getTags,
  getGoneBranches,
  getStashCount,
  getDirtyCount,
} from "./git-log";
import { remoteLabel } from "../remote-label";
import { buildGraphForView, hasRemoteTrunk } from "../graph/graph-view";
import { findGhostBranches } from "../graph/ghost-branches";
import { buildBranchTreeModel } from "../graph/branch-tree-model";
import { buildFileTree } from "./file-tree";
import { listWorktrees } from "./repo-scanner";
import type { RepoDetailData } from "../views/repo-detail-render";
import type { WorktreeInfo } from "../types";

/** What one repo's detail page shows from the local repo alone (no GitHub, GitLab or Apps Script lookups). */
export type LocalRepoDetail = Omit<RepoDetailData, "githubStatus" | "githubSyncStatus">;

export interface RepoDetailRequest {
  repoName: string;
  repoPath: string;
  /** The worktree whose files are listed; defaults to the repo itself. */
  worktreePath?: string;
  /** The branch the user picked as the trunk, if any. */
  chosenTrunk?: string;
  /** Include the trunk picker's data. Leave off for a view that can't change the trunk. */
  withTrunkPicker?: boolean;
}

/** Reads a repo's commit graph, worktrees and file tree. Shared by the Obsidian view and the web server. */
export async function loadRepoDetail(req: RepoDetailRequest): Promise<LocalRepoDetail> {
  const { repoName, repoPath } = req;
  const worktreePath = req.worktreePath || repoPath;
  const [commits, branchTips, fileTree, rawWorktrees] = await Promise.all([
    getCommitLog(repoPath),
    getBranchTips(repoPath),
    buildFileTree(worktreePath),
    listWorktrees(repoPath),
  ]);
  const worktreeHeads = await Promise.all(rawWorktrees.map((wt) => getHeadCommit(wt.path)));
  const worktrees: WorktreeInfo[] = rawWorktrees.map((wt, i) => {
    const head = worktreeHeads[i];
    return {
      path: wt.path,
      branch: wt.branch,
      isMain: wt.path === repoPath,
      lastCommitHash: head?.hash ?? "",
      lastCommitMessage: head?.message ?? "",
      lastCommitDate: head?.authorDate ?? "",
    };
  });

  if (branchTips.length === 0 || commits.length === 0) {
    return {
      repoName,
      repoPath,
      graph: { lanes: [], commits: [] },
      originHash: null,
      ahead: 0,
      fileTree,
      worktrees,
      selectedWorktreePath: worktreePath,
    };
  }

  const trunkName = pickTrunkBranch(branchTips);
  const mergeTarget = pickMergeTarget(branchTips, req.chosenTrunk);
  const remoteTips = await getRemoteBranchTips(repoPath);
  // With a GitHub copy of the trunk both sides are drawn together, so each commit knows which
  // sides it is on; without one there is nothing to compare with.
  const [localReach, remoteReach] = hasRemoteTrunk(remoteTips, trunkName)
    ? await Promise.all([
        getReachableHashes(repoPath, branchTips.map((t) => t.tipHash)),
        getReachableHashes(repoPath, remoteTips.map((t) => t.tipHash)),
      ])
    : [undefined, undefined];
  const graph = buildGraphForView({ commits, localTips: branchTips, remoteTips, trunkName, mergeTarget, localReach, remoteReach });
  const trunkTip = branchTips.find((b) => b.name === trunkName);
  // Resolved unconditionally (not gated on the checked-out branch's upstream status): getOriginTipHash
  // already returns null when there is no origin/<trunk> ref, and the checked-out worktree may be on a
  // different branch than trunk entirely.
  const originHash = await getOriginTipHash(repoPath, trunkName);
  const ghosts = findGhostBranches({ commits, localTips: branchTips, remoteTips, trunkName });
  const [ahead, branchSync, remoteHost, tags, goneBranches, stashes, dirtyCounts] = await Promise.all([
    originHash && trunkTip ? getAheadCount(repoPath, originHash, trunkTip.tipHash) : 0,
    getBranchSync(repoPath, branchTips),
    getRemoteHost(repoPath),
    getTags(repoPath),
    getGoneBranches(repoPath),
    getStashCount(repoPath),
    Promise.all(rawWorktrees.map((wt) => getDirtyCount(wt.path))),
  ]);
  const dirty: Record<string, number> = {};
  rawWorktrees.forEach((wt, i) => {
    if (wt.branch && dirtyCounts[i]) dirty[wt.branch] = dirtyCounts[i];
  });

  // A squash merge leaves the branch looking unmerged (its commits are not in the target's history), so ask git.
  const unmerged = branchTips.filter((t) => t.name !== mergeTarget && graph.lanes.some((l) => l.branchName === t.name && !l.merged));
  const squashFlags = await Promise.all(unmerged.map((t) => isSquashMerged(repoPath, mergeTarget, t.name)));
  const squashMerged = unmerged.filter((_, i) => squashFlags[i]).map((t) => t.name);

  return {
    repoName,
    repoPath,
    graph,
    squashMerged,
    originHash,
    ahead,
    branchSync,
    remoteName: remoteLabel(remoteHost),
    mergeTarget,
    ...(req.withTrunkPicker
      ? {
          trunk: {
            current: mergeTarget,
            options: branchTips.map((t) => t.name).sort(),
            chosen: Boolean(req.chosenTrunk && req.chosenTrunk === mergeTarget),
            auto: pickMergeTarget(branchTips),
          },
        }
      : {}),
    ghosts,
    branchTree: buildBranchTreeModel({
      repoName,
      commits,
      localTips: branchTips,
      remoteTips,
      trunkName,
      mergeTarget,
      branchSync,
      squashMerged,
      ghosts,
      checkedOut: rawWorktrees.flatMap((wt) => (wt.branch ? [wt.branch] : [])),
      gone: goneBranches,
      dirty,
      stashes,
      hasOrigin: remoteHost !== null || remoteTips.length > 0,
      tags,
    }),
    fileTree,
    worktrees,
    selectedWorktreePath: worktreePath,
  };
}
