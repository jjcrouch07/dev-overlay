import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findGasProjects } from "../../src/gas/gas-projects";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "coding-dashboard-gasproj-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const clasp = (scriptId: string, rootDir = "") => JSON.stringify({ scriptId, rootDir });

describe("findGasProjects", () => {
  it("returns nothing for a repo without .clasp.json", async () => {
    expect(await findGasProjects(root)).toEqual([]);
  });

  it("finds a root project with an empty rootDir", async () => {
    await writeFile(join(root, ".clasp.json"), clasp("ROOT1"));
    expect(await findGasProjects(root)).toEqual([{ name: "", dir: root, scriptId: "ROOT1", rootDir: "", gitPrefix: "" }]);
  });

  it("treats rootDir '.' as the repo root", async () => {
    await writeFile(join(root, ".clasp.json"), clasp("ROOT1", "."));
    expect((await findGasProjects(root))[0].gitPrefix).toBe("");
  });

  it("finds apps/* projects and prefixes their rootDir", async () => {
    await mkdir(join(root, "apps", "builder"), { recursive: true });
    await mkdir(join(root, "apps", "runner"), { recursive: true });
    await writeFile(join(root, "apps", "builder", ".clasp.json"), clasp("B1", "server"));
    await writeFile(join(root, "apps", "runner", ".clasp.json"), clasp("R1"));
    const found = await findGasProjects(root);
    expect(found.map((p) => [p.name, p.scriptId, p.gitPrefix])).toEqual([
      ["builder", "B1", "apps/builder/server"],
      ["runner", "R1", "apps/runner"],
    ]);
  });

  it("ignores a .clasp.json that is not valid JSON or has no scriptId", async () => {
    await writeFile(join(root, ".clasp.json"), "{ not json");
    await mkdir(join(root, "apps", "x"), { recursive: true });
    await writeFile(join(root, "apps", "x", ".clasp.json"), JSON.stringify({ rootDir: "" }));
    expect(await findGasProjects(root)).toEqual([]);
  });
});
