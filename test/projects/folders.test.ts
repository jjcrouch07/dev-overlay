import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listFolders } from "../../src/projects/folders";

describe("listFolders", () => {
  let root: string;
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "coding-dashboard-folders-")));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("lists the plain subfolders, sorted, and leaves out repos, dot folders and files", async () => {
    await mkdir(join(root, "Personal"));
    await mkdir(join(root, "Alpha"));
    await mkdir(join(root, "loose-repo", ".git"), { recursive: true });
    await mkdir(join(root, ".obsidian"));
    await writeFile(join(root, "Welcome.md"), "hi");
    expect(await listFolders(root)).toEqual(["Alpha", "Personal"]);
  });

  it("is empty when there are no subfolders", async () => {
    expect(await listFolders(root)).toEqual([]);
  });
});
