import type { GasCache } from "./gas/types";
import type { RepoGroup } from "./repo-groups";

export interface CodingDashboardSettings {
  pollIntervalMs: number;
  githubToken: string;
  /** Absolute repo paths the dashboard skips. Folders are never touched. */
  hiddenRepos: string[];
  /** Path to the clasp binary; blank means look it up in a login shell. */
  claspPath: string;
  /** Path to the gh binary; blank means look it up in a login shell. */
  ghPath: string;
  /** Path to the glab binary, used to read GitLab merge requests; blank means look it up in a login shell. */
  glabPath: string;
  /** Hash maps of live Apps Script versions, by scriptId then version. Versions never change, so this is safe to keep. */
  gasCache: GasCache;
  /** The groups repos are sorted into on the dashboard, in display order. */
  repoGroups: RepoGroup[];
  /** Repo path -> group id. */
  repoGroupOf: Record<string, string>;
  /** Repo path -> the branch its graph is measured against, when it isn't main (e.g. a class repo that merges into Development). */
  trunkOf: Record<string, string>;
}

export const DEFAULT_SETTINGS: CodingDashboardSettings = {
  pollIntervalMs: 15_000,
  githubToken: "",
  hiddenRepos: [],
  claspPath: "",
  ghPath: "",
  glabPath: "",
  gasCache: {},
  repoGroups: [],
  repoGroupOf: {},
  trunkOf: {},
};
