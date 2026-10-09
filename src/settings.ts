import type { GasCache } from "./gas/types";

export interface CodingDashboardSettings {
  pollIntervalMs: number;
  githubToken: string;
  /** Absolute repo paths the dashboard skips. Folders are never touched. */
  hiddenRepos: string[];
  /** Path to the clasp binary; blank means look it up in a login shell. */
  claspPath: string;
  /** Hash maps of live Apps Script versions, by scriptId then version. Versions never change, so this is safe to keep. */
  gasCache: GasCache;
}

export const DEFAULT_SETTINGS: CodingDashboardSettings = {
  pollIntervalMs: 15_000,
  githubToken: "",
  hiddenRepos: [],
  claspPath: "",
  gasCache: {},
};
