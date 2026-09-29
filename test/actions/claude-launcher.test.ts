// test/actions/claude-launcher.test.ts
import { describe, it, expect } from "vitest";
import {
  shellQuote,
  buildStartClaudeCodeScript,
  startClaudeCode,
  type ExecFileAsync,
} from "../../src/actions/claude-launcher";

describe("claude-launcher", () => {
  it("shell-quotes a plain path", () => {
    expect(shellQuote("/Users/josiahcrouch/dev/Coding/sample-repo")).toBe(
      "'/Users/josiahcrouch/dev/Coding/sample-repo'"
    );
  });

  it("shell-quotes a path containing a single quote", () => {
    expect(shellQuote("/tmp/foo's repo")).toBe("'/tmp/foo'\\''s repo'");
  });

  it("builds an AppleScript do-script command that cds into the repo and runs claude", () => {
    const script = buildStartClaudeCodeScript("/Users/josiahcrouch/dev/Coding/sample-repo");
    expect(script).toBe(
      'tell application "Terminal" to do script "cd \'/Users/josiahcrouch/dev/Coding/sample-repo\' && claude"'
    );
  });

  it("invokes osascript with the built script", async () => {
    const calls: [string, string[]][] = [];
    const fakeExec: ExecFileAsync = async (command, args) => {
      calls.push([command, args]);
      return { stdout: "", stderr: "" };
    };

    await startClaudeCode("/Users/josiahcrouch/dev/Coding/sample-repo", fakeExec);

    expect(calls).toEqual([
      ["osascript", ["-e", buildStartClaudeCodeScript("/Users/josiahcrouch/dev/Coding/sample-repo")]],
    ]);
  });

  it("propagates a rejection when osascript fails (e.g. Automation permission denied)", async () => {
    const failingExec: ExecFileAsync = async () => {
      throw new Error("osascript is not allowed to send keystrokes");
    };
    await expect(startClaudeCode("/repo", failingExec)).rejects.toThrow(
      "osascript is not allowed"
    );
  });
});
