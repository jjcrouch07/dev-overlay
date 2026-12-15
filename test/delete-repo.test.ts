import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  checkDeleteSafety,
  describeRisks,
  gatherRisks,
  runDeleteRepo,
  type SafetyContext,
} from "../src/delete-repo";

const execFileAsync = promisify(execFile);
const git = (cwd: string, ...args: string[]) => execFileAsync("git", args, { cwd });

describe("checkDeleteSafety", () => {
  const ctx = (over: Partial<SafetyContext> = {}): SafetyContext => ({
    roots: ["/Users/me/dev/Coding"],
    home: "/Users/me",
    vaultRoot: "/Users/me/dev/Coding",
    isDirectory: () => true,
    hasGit: () => true,
    ...over,
  });

  it("accepts a git repo folder strictly inside a scan root", () => {
    expect(checkDeleteSafety("/Users/me/dev/Coding/proj", ctx())).toBeNull();
  });

  it("allows a repo inside a group subfolder, and refuses the group folder itself (it has no .git)", () => {
    expect(checkDeleteSafety("/Users/me/dev/Coding/Work/forms", ctx())).toBeNull();
    expect(checkDeleteSafety("/Users/me/dev/Coding/Work", ctx({ hasGit: () => false }))).toMatch(/not a git repo/);
  });

  it("refuses a path that is not a directory", () => {
    expect(checkDeleteSafety("/Users/me/dev/Coding/proj", ctx({ isDirectory: () => false }))).toMatch(/not a folder/);
  });

  it("refuses a folder with no .git", () => {
    expect(checkDeleteSafety("/Users/me/dev/Coding/proj", ctx({ hasGit: () => false }))).toMatch(/not a git repo/);
  });

  it("refuses a scan root itself", () => {
    expect(checkDeleteSafety("/Users/me/dev/Coding", ctx({ vaultRoot: "/elsewhere" }))).toMatch(/scanned folder/);
    expect(checkDeleteSafety("/Users/me/dev/Coding/", ctx({ vaultRoot: "/elsewhere" }))).toMatch(/scanned folder/);
  });

  it("refuses a folder above a scan root", () => {
    expect(checkDeleteSafety("/Users/me/dev", ctx())).toMatch(/scanned folder/);
  });

  it("refuses a folder outside every scan root, including a look-alike prefix and .. tricks", () => {
    expect(checkDeleteSafety("/tmp/proj", ctx())).toMatch(/scanned folder/);
    expect(checkDeleteSafety("/Users/me/dev/Coding-old/proj", ctx())).toMatch(/scanned folder/);
    expect(checkDeleteSafety("/Users/me/dev/Coding/../other", ctx())).toMatch(/scanned folder/);
  });

  it("refuses when there are no scan roots", () => {
    expect(checkDeleteSafety("/Users/me/dev/Coding/proj", ctx({ roots: [] }))).toMatch(/scanned folder/);
  });

  it("refuses the home folder", () => {
    expect(checkDeleteSafety("/Users/me", ctx({ roots: ["/Users"] }))).toMatch(/home folder/);
  });

  it("refuses the vault root", () => {
    expect(
      checkDeleteSafety("/Users/me/dev/Coding/vault", ctx({ vaultRoot: "/Users/me/dev/Coding/vault" }))
    ).toMatch(/vault/);
  });

  it("refuses an empty or relative path", () => {
    expect(checkDeleteSafety("", ctx())).not.toBeNull();
    expect(checkDeleteSafety("proj", ctx())).not.toBeNull();
  });
});

describe("gatherRisks (real temporary git repos)", () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "coding-dashboard-delete-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function makeRepo(name: string): Promise<{ repo: string; origin: string }> {
    const origin = join(root, `${name}-origin.git`);
    const repo = join(root, name);
    await git(root, "init", "-q", "--bare", origin);
    await mkdir(repo);
    await git(repo, "init", "-q", "-b", "main");
    await git(repo, "config", "user.email", "test@example.com");
    await git(repo, "config", "user.name", "Test");
    await git(repo, "remote", "add", "origin", origin);
    await git(repo, "commit", "--allow-empty", "-q", "-m", "base");
    await git(repo, "push", "-q", "origin", "main");
    return { repo, origin };
  }

  it("finds nothing in a clean, pushed repo", async () => {
    const { repo } = await makeRepo("clean");
    const risks = await gatherRisks(repo);
    expect(risks).toEqual({ uncommitted: [], unpushedCommits: 0, extraWorktrees: [] });
    expect(describeRisks(risks)).toEqual(["Nothing unsaved found"]);
  });

  it("finds an uncommitted file", async () => {
    const { repo } = await makeRepo("dirty");
    await writeFile(join(repo, "notes.txt"), "hi");
    const risks = await gatherRisks(repo);
    expect(risks.uncommitted).toEqual(["?? notes.txt"]);
    expect(describeRisks(risks).join("\n")).toMatch(/1 uncommitted change/);
  });

  it("counts commits that are on no remote", async () => {
    const { repo } = await makeRepo("unpushed");
    await git(repo, "commit", "--allow-empty", "-q", "-m", "local 1");
    await git(repo, "commit", "--allow-empty", "-q", "-m", "local 2");
    const risks = await gatherRisks(repo);
    expect(risks.unpushedCommits).toBe(2);
    expect(describeRisks(risks).join("\n")).toMatch(/2 commits on no remote/);
  });

  it("lists extra worktrees", async () => {
    const { repo } = await makeRepo("wt");
    const wt = join(root, "wt-side");
    await git(repo, "worktree", "add", "-q", "-b", "side", wt);
    const risks = await gatherRisks(repo);
    expect(risks.extraWorktrees).toHaveLength(1);
    expect(risks.extraWorktrees[0]).toMatch(/wt-side$/);
    expect(describeRisks(risks).join("\n")).toMatch(/1 extra worktree/);
  });
});

describe("runDeleteRepo", () => {
  function deps(over: Partial<Parameters<typeof runDeleteRepo>[0]> = {}) {
    const state = { hiddenRepos: ["/r/a", "/r/proj"], openLeaves: ["/r/proj", "/r/a"] };
    const d = {
      path: "/r/proj",
      checkSafety: vi.fn(() => null as string | null),
      trash: vi.fn(async () => {}),
      afterDelete: vi.fn(async () => {
        state.hiddenRepos = state.hiddenRepos.filter((p) => p !== "/r/proj");
        state.openLeaves = state.openLeaves.filter((p) => p !== "/r/proj");
      }),
      ...over,
    };
    return { d, state };
  }

  it("trashes once, then updates state", async () => {
    const { d, state } = deps();
    const result = await runDeleteRepo(d);
    expect(result).toEqual({ ok: true });
    expect(d.trash).toHaveBeenCalledTimes(1);
    expect(d.trash).toHaveBeenCalledWith("/r/proj");
    expect(d.afterDelete).toHaveBeenCalledTimes(1);
    expect(state).toEqual({ hiddenRepos: ["/r/a"], openLeaves: ["/r/a"] });
  });

  it("re-checks safety right before trashing and refuses without touching anything", async () => {
    const { d, state } = deps({ checkSafety: vi.fn(() => "nope") });
    const result = await runDeleteRepo(d);
    expect(result).toEqual({ ok: false, error: "nope" });
    expect(d.trash).not.toHaveBeenCalled();
    expect(d.afterDelete).not.toHaveBeenCalled();
    expect(state.hiddenRepos).toEqual(["/r/a", "/r/proj"]);
  });

  it("on a trash failure returns the error and leaves state unchanged", async () => {
    const { d, state } = deps({ trash: vi.fn(async () => Promise.reject(new Error("disk says no"))) });
    const result = await runDeleteRepo(d);
    expect(result).toEqual({ ok: false, error: "disk says no" });
    expect(d.afterDelete).not.toHaveBeenCalled();
    expect(state).toEqual({ hiddenRepos: ["/r/a", "/r/proj"], openLeaves: ["/r/proj", "/r/a"] });
  });
});
