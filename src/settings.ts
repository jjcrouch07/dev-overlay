export interface CodingDashboardSettings {
  pollIntervalMs: number;
}

export const DEFAULT_SETTINGS: CodingDashboardSettings = {
  pollIntervalMs: 15_000,
};
