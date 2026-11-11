import { basename } from "node:path";

export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function buildStartClaudeCodeScript(repoPath: string): string {
  const shellCmd = `cd ${shellQuote(repoPath)} && claude`;
  const appleScriptString = shellCmd.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `tell application "Terminal" to do script "${appleScriptString}"`;
}

export type ExecFileAsync = (
  command: string,
  args: string[]
) => Promise<{ stdout: string; stderr: string }>;

/** Where the cmux app keeps its CLI. Obsidian is usually launched from Finder, so the PATH rarely has it. */
export const CMUX_BUNDLED_BIN = "/Applications/cmux.app/Contents/Resources/bin/cmux";

/** The cmux command that opens a focused workspace in the repo, named after it, running claude. */
export function buildCmuxArgs(repoPath: string): string[] {
  return [
    "new-workspace",
    "--name",
    basename(repoPath),
    "--cwd",
    repoPath,
    "--command",
    "claude",
    "--focus",
    "true",
  ];
}

function isNotFound(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "ENOENT";
}

/**
 * Starts Claude Code in a new cmux workspace. Only when cmux itself isn't installed (no binary found)
 * does it fall back to Terminal.app; if cmux is there but fails (say it isn't running), the error
 * is passed on rather than hidden by opening a different app.
 */
export async function startClaudeCode(repoPath: string, exec: ExecFileAsync): Promise<void> {
  const args = buildCmuxArgs(repoPath);
  for (const bin of [CMUX_BUNDLED_BIN, "cmux"]) {
    try {
      await exec(bin, args);
      return;
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
  }
  await exec("osascript", ["-e", buildStartClaudeCodeScript(repoPath)]);
}
