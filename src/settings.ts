export interface CodingDashboardSettings {
  pollIntervalMs: number;
  githubToken: string;
}

export const DEFAULT_SETTINGS: CodingDashboardSettings = {
  pollIntervalMs: 15_000,
  githubToken: "",
};
