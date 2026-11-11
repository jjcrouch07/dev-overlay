import { shellQuote, type ExecFileAsync } from "./claude-launcher";

/** The shell command that runs the launcher script (builds the web view, opens the cmux workspace). */
export function buildDashboardCommand(scriptPath: string): string {
  return `bash ${shellQuote(scriptPath)}`;
}

/**
 * Opens the web dashboard in cmux by running scripts/cmux-dashboard.sh. It goes through a login shell because
 * Obsidian is started from Finder and has no node or npm on its PATH. A failure carries the script's own message.
 */
export async function openDashboardInCmux(scriptPath: string, exec: ExecFileAsync, shell: string): Promise<void> {
  try {
    await exec(shell, ["-lc", buildDashboardCommand(scriptPath)]);
  } catch (err) {
    const stderr = (err as { stderr?: unknown }).stderr;
    const said = typeof stderr === "string" ? stderr.trim() : "";
    throw new Error(said || (err instanceof Error ? err.message : String(err)));
  }
}
