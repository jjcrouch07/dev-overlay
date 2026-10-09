export interface CodingDashboardSettings {
  pollIntervalMs: number;
  githubToken: string;
  /** Absolute repo paths the dashboard skips. Folders are never touched. */
  hiddenRepos: string[];
}

export const DEFAULT_SETTINGS: CodingDashboardSettings = {
  pollIntervalMs: 15_000,
  githubToken: "",
  hiddenRepos: [],
};
