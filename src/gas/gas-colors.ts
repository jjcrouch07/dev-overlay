import type { GasLive } from "./types";

/** One colour per app. Green, amber and red are left out: they mean status. */
export const APP_PALETTE = ["#4f9df0", "#e377b5", "#2fc4b8", "#a487f0", "#d4bf3f", "#b58a64", "#8d99ae"];
export const LEGACY_COLOR = "#7d8390";

/** App colour by project name, in project order. The legacy script is grey and does not use up a palette colour. */
export function gasAppColors(live: GasLive | undefined): Map<string, string> {
  const colors = new Map<string, string>();
  let next = 0;
  for (const project of live?.projects ?? []) {
    if (project.legacy) {
      colors.set(project.name, LEGACY_COLOR);
      continue;
    }
    colors.set(project.name, APP_PALETTE[next % APP_PALETTE.length]);
    next++;
  }
  return colors;
}
