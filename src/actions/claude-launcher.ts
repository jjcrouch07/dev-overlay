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

export async function startClaudeCode(repoPath: string, exec: ExecFileAsync): Promise<void> {
  const script = buildStartClaudeCodeScript(repoPath);
  await exec("osascript", ["-e", script]);
}
