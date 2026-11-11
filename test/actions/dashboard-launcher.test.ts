import { describe, it, expect } from "vitest";
import { buildDashboardCommand, openDashboardInCmux } from "../../src/actions/dashboard-launcher";
import type { ExecFileAsync } from "../../src/actions/claude-launcher";

const SCRIPT = "/Users/me/dev/Coding/obsidian-coding-dashboard/scripts/cmux-dashboard.sh";

describe("dashboard-launcher", () => {
  it("runs the launcher script with bash, quoting the path, always asking for a new workspace", () => {
    expect(buildDashboardCommand(SCRIPT)).toBe(`bash '${SCRIPT}' --new-workspace`);
    expect(buildDashboardCommand("/tmp/it's here/s.sh")).toBe("bash '/tmp/it'\\''s here/s.sh' --new-workspace");
  });

  it("runs it in a login shell so node and npm are on the PATH, which Obsidian does not have", async () => {
    const calls: [string, string[]][] = [];
    const exec: ExecFileAsync = async (command, args) => {
      calls.push([command, args]);
      return { stdout: "", stderr: "" };
    };
    await openDashboardInCmux(SCRIPT, exec, "/bin/zsh");
    expect(calls).toEqual([["/bin/zsh", ["-lc", buildDashboardCommand(SCRIPT)]]]);
  });

  it("reports what the script said when it fails, not just 'Command failed'", async () => {
    const exec: ExecFileAsync = async () => {
      throw Object.assign(new Error("Command failed: bash ..."), { stderr: "cmux not found. Install it.\n" });
    };
    await expect(openDashboardInCmux(SCRIPT, exec, "/bin/zsh")).rejects.toThrow("cmux not found. Install it.");
  });

  it("falls back to the error's own message when the script printed nothing", async () => {
    const exec: ExecFileAsync = async () => {
      throw new Error("spawn /bin/zsh ENOENT");
    };
    await expect(openDashboardInCmux(SCRIPT, exec, "/bin/zsh")).rejects.toThrow("spawn /bin/zsh ENOENT");
  });
});
