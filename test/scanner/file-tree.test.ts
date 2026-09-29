// test/scanner/file-tree.test.ts
import { describe, it, expect } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildFileTree } from "../../src/scanner/file-tree";

describe("buildFileTree", () => {
  it("builds a nested tree, sorted, skipping ignored directories", async () => {
    const root = await mkdtemp(join(tmpdir(), "coding-dashboard-tree-"));
    await mkdir(join(root, "src"));
    await writeFile(join(root, "src", "index.ts"), "");
    await writeFile(join(root, "src", "sync.ts"), "");
    await mkdir(join(root, "node_modules", "pkg"), { recursive: true });
    await writeFile(join(root, "node_modules", "pkg", "index.js"), "");
    await mkdir(join(root, ".git"));
    await writeFile(join(root, "README.md"), "");

    const tree = await buildFileTree(root);

    expect(tree.map((n) => n.name)).toEqual(["README.md", "src"]);
    const src = tree.find((n) => n.name === "src");
    expect(src?.children?.map((n) => n.name)).toEqual(["index.ts", "sync.ts"]);

    await rm(root, { recursive: true, force: true });
  });

  it("skips .claude (the worktree convention would otherwise nest full repo copies into the tree)", async () => {
    const root = await mkdtemp(join(tmpdir(), "coding-dashboard-tree-"));
    await mkdir(join(root, ".claude", "worktrees", "feat-x"), { recursive: true });
    await writeFile(join(root, "README.md"), "");

    const tree = await buildFileTree(root);

    expect(tree.map((n) => n.name)).toEqual(["README.md"]);
    await rm(root, { recursive: true, force: true });
  });

  it("respects a top-level .gitignore's plain entries (simple name match, not a full parser)", async () => {
    const root = await mkdtemp(join(tmpdir(), "coding-dashboard-tree-"));
    await writeFile(join(root, ".gitignore"), "# comment\ndist\n\nlogs.txt\n");
    await mkdir(join(root, "dist"));
    await writeFile(join(root, "dist", "bundle.js"), "");
    await writeFile(join(root, "logs.txt"), "");
    await writeFile(join(root, "README.md"), "");

    const tree = await buildFileTree(root);

    expect(tree.map((n) => n.name)).toEqual(["README.md"]);
    await rm(root, { recursive: true, force: true });
  });
});
