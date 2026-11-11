import { shellQuote, type ExecFileAsync } from "./claude-launcher";

/**
 * The shell command that runs the launcher script. `--new-workspace` because Obsidian isn't inside a cmux workspace;
 * without it, an Obsidian started from a cmux terminal would put the page in that terminal's workspace.
 */
export function buildDashboardCommand(scriptPath: string): string {
  return `bash ${shellQuote(scriptPath)} --new-workspace`;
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
