import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, writeFile, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseDeployments, resolveClasp, resetClaspLookup, createClasp, GasError } from "../../src/gas/clasp";
import type { Exec, GasProject } from "../../src/gas/types";

describe("parseDeployments", () => {
  it("parses HEAD, numbered and described deployments", () => {
    const out = [
      "Found 4 deployments.",
      "- AKfyHEAD @HEAD ",
      "- AKfy62 @62 ",
      "- AKfy43 @43 - Seperate APP tab",
      "- AKfy97 @97 - Fix FACTS - folder-id detection",
    ].join("\n");
    expect(parseDeployments(out)).toEqual([
      { id: "AKfyHEAD", ver: "HEAD", description: "" },
      { id: "AKfy62", ver: "62", description: "" },
      { id: "AKfy43", ver: "43", description: "Seperate APP tab" },
      { id: "AKfy97", ver: "97", description: "Fix FACTS - folder-id detection" },
    ]);
  });
  it("returns nothing for output with no deployment lines", () => {
    expect(parseDeployments("No deployments.\n")).toEqual([]);
  });
});

describe("resolveClasp", () => {
  beforeEach(() => resetClaspLookup());
  it("uses the configured path without asking the shell", async () => {
    const exec = vi.fn();
    expect(await resolveClasp("  /opt/clasp ", exec as unknown as Exec)).toBe("/opt/clasp");
    expect(exec).not.toHaveBeenCalled();
  });
  it("asks a login shell once and caches the answer", async () => {
    const exec = vi.fn().mockResolvedValue({ stdout: "/home/u/.nvm/bin/clasp\n", stderr: "" });
    expect(await resolveClasp("", exec as unknown as Exec)).toBe("/home/u/.nvm/bin/clasp");
    expect(await resolveClasp("", exec as unknown as Exec)).toBe("/home/u/.nvm/bin/clasp");
    expect(exec).toHaveBeenCalledTimes(1);
    expect(exec.mock.calls[0][1]).toEqual(["-lc", "command -v clasp"]);
  });
  it("returns null when the shell cannot find clasp", async () => {
    const exec = vi.fn().mockRejectedValue(new Error("exit 1"));
    expect(await resolveClasp("", exec as unknown as Exec)).toBeNull();
  });
});

describe("createClasp", () => {
  let dir: string;
  let project: GasProject;
  beforeEach(async () => {
    resetClaspLookup();
    dir = await mkdtemp(join(tmpdir(), "coding-dashboard-clasp-"));
    await writeFile(join(dir, ".clasp.json"), JSON.stringify({ scriptId: "S1", rootDir: "server" }));
    project = { name: "", dir, scriptId: "S1", rootDir: "server", gitPrefix: "server" };
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("throws clasp-missing when clasp cannot be found", async () => {
    const exec = vi.fn().mockRejectedValue(new Error("nope"));
    const api = createClasp(() => "", exec as unknown as Exec);
    await expect(api.listDeployments(project)).rejects.toMatchObject({ code: "clasp-missing" });
  });

  it("runs `clasp deployments` in the project dir with node's folder on PATH", async () => {
    const exec = vi.fn().mockResolvedValue({ stdout: "- X @5 - note\n", stderr: "" });
    const api = createClasp(() => "/n/bin/clasp", exec as unknown as Exec);
    expect(await api.listDeployments(project)).toEqual([{ id: "X", ver: "5", description: "note" }]);
    const [cmd, args, opts] = exec.mock.calls[0];
    expect(cmd).toBe("/n/bin/clasp");
    expect(args).toEqual(["deployments"]);
    expect(opts.cwd).toBe(dir);
    expect(opts.env.PATH.startsWith("/n/bin:")).toBe(true);
  });

  it("reports the first line of clasp's error", async () => {
    const exec = vi.fn().mockRejectedValue(Object.assign(new Error("boom"), { stderr: "Not logged in.\nRun clasp login" }));
    const api = createClasp(() => "/n/bin/clasp", exec as unknown as Exec);
    await expect(api.listDeployments(project)).rejects.toMatchObject({ code: "clasp-failed", message: "Not logged in." });
    await expect(api.listDeployments(project)).rejects.toBeInstanceOf(GasError);
  });

  it("pulls a version into a temp dir with rootDir cleared, and cleans up", async () => {
    let pulledIn = "";
    const exec = vi.fn().mockImplementation(async (_c: string, args: string[], opts: { cwd: string }) => {
      pulledIn = opts.cwd;
      expect(args).toEqual(["pull", "--versionNumber", "97"]);
      const cfg = JSON.parse(await readFile(join(opts.cwd, ".clasp.json"), "utf8"));
      expect(cfg).toEqual({ scriptId: "S1", rootDir: "" });
      await writeFile(join(opts.cwd, "Code.js"), "x");
      return { stdout: "", stderr: "" };
    });
    const api = createClasp(() => "/n/bin/clasp", exec as unknown as Exec);
    const { dir: out, cleanup } = await api.pullVersion(project, "97");
    expect(out).toBe(pulledIn);
    expect(out).not.toBe(dir);
    await cleanup();
    await expect(stat(out)).rejects.toThrow();
  });

  it("pulls @HEAD without a version flag", async () => {
    const exec = vi.fn().mockResolvedValue({ stdout: "", stderr: "" });
    const api = createClasp(() => "/n/bin/clasp", exec as unknown as Exec);
    const { cleanup } = await api.pullVersion(project, "HEAD");
    expect(exec.mock.calls[0][1]).toEqual(["pull"]);
    await cleanup();
  });
});
