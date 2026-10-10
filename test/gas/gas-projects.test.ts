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

  it("finds projects that sit directly in the repo's top-level folders (campus-control style)", async () => {
    for (const [dir, id] of [["lockdown", "L1"], ["bell-schedule", "B1"]]) {
      await mkdir(join(root, dir), { recursive: true });
      await writeFile(join(root, dir, ".clasp.json"), clasp(id, "src"));
    }
    const found = await findGasProjects(root);
    expect(found.map((p) => [p.name, p.scriptId, p.gitPrefix])).toEqual([
      ["bell-schedule", "B1", "bell-schedule/src"],
      ["lockdown", "L1", "lockdown/src"],
    ]);
  });

  it("finds the root project, top-level folders and apps/* together, root first", async () => {
    await writeFile(join(root, ".clasp.json"), clasp("ROOT1"));
    await mkdir(join(root, "door"), { recursive: true });
    await writeFile(join(root, "door", ".clasp.json"), clasp("D1"));
    await mkdir(join(root, "apps", "fan"), { recursive: true });
    await writeFile(join(root, "apps", "fan", ".clasp.json"), clasp("F1"));
    expect((await findGasProjects(root)).map((p) => p.name)).toEqual(["", "door", "fan"]);
  });

  it("does not look inside hidden folders (worktrees hold full copies of the repo), node_modules or .git", async () => {
    for (const dir of [".claude/worktrees/x", "node_modules/pkg", ".git/hooks"]) {
      await mkdir(join(root, dir), { recursive: true });
      await writeFile(join(root, dir, ".clasp.json"), clasp("HIDDEN"));
    }
    expect(await findGasProjects(root)).toEqual([]);
  });

  it("lists a script once when two folders point at the same scriptId", async () => {
    for (const dir of ["door-automation", "door-automation-old"]) {
      await mkdir(join(root, dir), { recursive: true });
      await writeFile(join(root, dir, ".clasp.json"), clasp("SAME"));
    }
    const found = await findGasProjects(root);
    expect(found).toHaveLength(1);
    expect(found[0].name).toBe("door-automation");
  });

  it("does not treat apps itself as a project folder twice", async () => {
    await mkdir(join(root, "apps", "fan"), { recursive: true });
    await writeFile(join(root, "apps", "fan", ".clasp.json"), clasp("F1"));
    expect((await findGasProjects(root)).filter((p) => p.name === "apps")).toEqual([]);
  });

  it("ignores a .clasp.json that is not valid JSON or has no scriptId", async () => {
    await writeFile(join(root, ".clasp.json"), "{ not json");
    await mkdir(join(root, "apps", "x"), { recursive: true });
    await writeFile(join(root, "apps", "x", ".clasp.json"), JSON.stringify({ rootDir: "" }));
    expect(await findGasProjects(root)).toEqual([]);
  });

  it("marks the root project as legacy when the repo has other projects too", async () => {
    await writeFile(join(root, ".clasp.json"), clasp("ROOT1"));
    await mkdir(join(root, "apps", "fan"), { recursive: true });
    await writeFile(join(root, "apps", "fan", ".clasp.json"), clasp("F1"));
    const found = await findGasProjects(root);
    expect(found.find((p) => p.name === "")!.legacy).toBe(true);
    expect(found.find((p) => p.name === "fan")!.legacy).toBeUndefined();
  });

  it("does not call the root project legacy when it is the only one", async () => {
    await writeFile(join(root, ".clasp.json"), clasp("ROOT1"));
    expect((await findGasProjects(root))[0].legacy).toBeUndefined();
  });
});
