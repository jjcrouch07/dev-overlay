import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClasp, resetClaspLookup, GasError } from "../../src/gas/clasp";
import type { Exec } from "../../src/gas/types";

describe("createClasp().createProject", () => {
  let base: string;
  beforeEach(async () => {
    resetClaspLookup();
    base = await mkdtemp(join(tmpdir(), "coding-dashboard-create-"));
  });
  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it("makes the folder and runs `clasp create --type standalone` in it", async () => {
    const target = join(base, "apps", "demo");
    const exec = vi.fn().mockResolvedValue({ stdout: "Created new standalone script", stderr: "" });
    await createClasp(() => "/n/bin/clasp", exec as unknown as Exec).createProject(target, "demo");
    expect((await stat(target)).isDirectory()).toBe(true);
    const [cmd, args, opts] = exec.mock.calls[0];
    expect(cmd).toBe("/n/bin/clasp");
    expect(args).toEqual(["create", "--type", "standalone", "--title", "demo"]);
    expect(opts.cwd).toBe(target);
    expect(opts.env.PATH.startsWith("/n/bin:")).toBe(true);
  });

  it("reports clasp's first error line, such as not being logged in", async () => {
    const exec = vi.fn().mockRejectedValue(Object.assign(new Error("boom"), { stderr: "Could not read API credentials.\nRun clasp login" }));
    const api = createClasp(() => "/n/bin/clasp", exec as unknown as Exec);
    await expect(api.createProject(join(base, "x"), "x")).rejects.toMatchObject({
      code: "clasp-failed",
      message: "Could not read API credentials.",
    });
  });

  it("throws clasp-missing when clasp cannot be found", async () => {
    const exec = vi.fn().mockRejectedValue(new Error("nope"));
    const api = createClasp(() => "", exec as unknown as Exec);
    await expect(api.createProject(join(base, "x"), "x")).rejects.toBeInstanceOf(GasError);
  });
});
