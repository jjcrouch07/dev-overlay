// test/actions/claude-launcher.test.ts
import { describe, it, expect } from "vitest";
import {
  shellQuote,
  buildStartClaudeCodeScript,
  buildCmuxArgs,
  startClaudeCode,
  CMUX_BUNDLED_BIN,
  type ExecFileAsync,
} from "../../src/actions/claude-launcher";

const REPO = "/Users/josiahcrouch/dev/Coding/sample-repo";

function notFound(): Error {
  return Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" });
}

describe("claude-launcher", () => {
  it("shell-quotes a plain path", () => {
    expect(shellQuote(REPO)).toBe(`'${REPO}'`);
  });

  it("shell-quotes a path containing a single quote", () => {
    expect(shellQuote("/tmp/foo's repo")).toBe("'/tmp/foo'\\''s repo'");
  });

  it("builds an AppleScript do-script command that cds into the repo and runs claude", () => {
    expect(buildStartClaudeCodeScript(REPO)).toBe(
      `tell application "Terminal" to do script "cd '${REPO}' && claude"`
    );
  });

  it("builds cmux args that open a focused workspace named after the repo, running claude in it", () => {
    expect(buildCmuxArgs(REPO)).toEqual([
      "new-workspace",
      "--name",
      "sample-repo",
      "--cwd",
      REPO,
      "--command",
      "claude",
      "--focus",
      "true",
    ]);
  });

  it("starts Claude Code in a cmux workspace and does not touch Terminal", async () => {
    const calls: [string, string[]][] = [];
    const exec: ExecFileAsync = async (command, args) => {
      calls.push([command, args]);
      return { stdout: "", stderr: "" };
    };

    await startClaudeCode(REPO, exec);

    expect(calls).toEqual([[CMUX_BUNDLED_BIN, buildCmuxArgs(REPO)]]);
  });

  it("falls back to cmux on the PATH when the bundled binary is missing", async () => {
    const calls: string[] = [];
    const exec: ExecFileAsync = async (command) => {
      calls.push(command);
      if (command === CMUX_BUNDLED_BIN) throw notFound();
      return { stdout: "", stderr: "" };
    };

    await startClaudeCode(REPO, exec);

    expect(calls).toEqual([CMUX_BUNDLED_BIN, "cmux"]);
  });

  it("falls back to Terminal.app when cmux is not installed at all", async () => {
    const calls: [string, string[]][] = [];
    const exec: ExecFileAsync = async (command, args) => {
      calls.push([command, args]);
      if (command !== "osascript") throw notFound();
      return { stdout: "", stderr: "" };
    };

    await startClaudeCode(REPO, exec);

    expect(calls).toEqual([
      [CMUX_BUNDLED_BIN, buildCmuxArgs(REPO)],
      ["cmux", buildCmuxArgs(REPO)],
      ["osascript", ["-e", buildStartClaudeCodeScript(REPO)]],
    ]);
  });

  it("does not fall back to Terminal when cmux is there but fails (e.g. cmux is not running)", async () => {
    const calls: string[] = [];
    const exec: ExecFileAsync = async (command) => {
      calls.push(command);
      throw new Error("Failed to connect to the cmux socket");
    };

    await expect(startClaudeCode(REPO, exec)).rejects.toThrow("cmux socket");
    expect(calls).toEqual([CMUX_BUNDLED_BIN]);
  });

  it("propagates a rejection when the Terminal fallback fails (e.g. Automation permission denied)", async () => {
    const exec: ExecFileAsync = async (command) => {
      if (command === "osascript") throw new Error("osascript is not allowed to send keystrokes");
      throw notFound();
    };
    await expect(startClaudeCode("/repo", exec)).rejects.toThrow("osascript is not allowed");
  });
});
