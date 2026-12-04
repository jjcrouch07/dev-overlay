import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm, mkdir, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { scanRepos } from "../../src/scanner/scan-repos";

const execFileAsync = promisify(execFile);

describe("scanRepos", () => {
  let root: string;
  let good: string;

  beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "coding-dashboard-scan-")));
    good = join(root, "Work", "forms");
    await mkdir(good, { recursive: true });
    await execFileAsync("git", ["init", "-q", "-b", "main"], { cwd: good });
    await execFileAsync("git", ["-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "--allow-empty", "-q", "-m", "first"], { cwd: good });
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("summarises a repo with its group, branch and newest commit", async () => {
    const [repo] = await scanRepos([{ name: "forms", path: good, group: "Work" }]);
    expect(repo.name).toBe("forms");
    expect(repo.group).toBe("Work");
    expect(repo.error).toBeUndefined();
    expect(repo.worktrees).toHaveLength(1);
    expect(repo.worktrees[0]).toMatchObject({ branch: "main", isMain: true, lastCommitMessage: "first" });
  });

  it("turns a repo that can't be read into an error row without losing the others", async () => {
    const broken = join(root, "gone");
    const repos = await scanRepos([
      { name: "gone", path: broken },
      { name: "forms", path: good, group: "Work" },
    ]);
    expect(repos.map((r) => r.name)).toEqual(["gone", "forms"]);
    expect(repos[0].error).toBeTruthy();
    expect(repos[0].worktrees).toEqual([]);
    expect(repos[1].error).toBeUndefined();
  });
});
