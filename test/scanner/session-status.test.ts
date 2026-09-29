// test/scanner/session-status.test.ts
import { describe, it, expect } from "vitest";
import { mkdtemp, rm, mkdir, writeFile, utimes, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  encodeProjectPath,
  getActivityLevel,
  combineActivity,
  hasSessionHistory,
} from "../../src/scanner/session-status";

async function withProjectDir(
  repoPath: string,
  setup: (dir: string) => Promise<void>
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "coding-dashboard-sessions-"));
  const dir = join(root, encodeProjectPath(repoPath));
  await mkdir(dir, { recursive: true });
  await setup(dir);
  return root;
}

describe("session-status", () => {
  const repoPath = "/Users/test/dev/Coding/sample-repo";

  it("classifies active when the newest jsonl mtime is under 5 minutes old", async () => {
    const now = Date.now();
    const root = await withProjectDir(repoPath, async (dir) => {
      const file = join(dir, "session.jsonl");
      await writeFile(file, "{}");
      await utimes(file, new Date(now - 60_000), new Date(now - 60_000));
    });
    expect(await getActivityLevel(repoPath, root, now)).toBe("active");
    await rm(root, { recursive: true, force: true });
  });

  it("classifies recent when the newest jsonl mtime is under 1 hour old", async () => {
    const now = Date.now();
    const root = await withProjectDir(repoPath, async (dir) => {
      const file = join(dir, "session.jsonl");
      await writeFile(file, "{}");
      await utimes(file, new Date(now - 20 * 60_000), new Date(now - 20 * 60_000));
    });
    expect(await getActivityLevel(repoPath, root, now)).toBe("recent");
    await rm(root, { recursive: true, force: true });
  });

  it("classifies idle when the newest jsonl mtime is over 1 hour old", async () => {
    const now = Date.now();
    const root = await withProjectDir(repoPath, async (dir) => {
      const file = join(dir, "session.jsonl");
      await writeFile(file, "{}");
      await utimes(file, new Date(now - 2 * 60 * 60_000), new Date(now - 2 * 60 * 60_000));
    });
    expect(await getActivityLevel(repoPath, root, now)).toBe("idle");
    await rm(root, { recursive: true, force: true });
  });

  it("classifies idle when no project directory exists for the repo", async () => {
    const root = await mkdtemp(join(tmpdir(), "coding-dashboard-sessions-"));
    expect(await getActivityLevel(repoPath, root)).toBe("idle");
    await rm(root, { recursive: true, force: true });
  });

  it("encodes every non-alphanumeric character, matching Claude Code's real project-directory convention", () => {
    // Claude Code's own encoding turns "/Users/x/.claude/worktrees/y" into
    // "-Users-x--claude-worktrees-y" — every non-alphanumeric char becomes
    // "-", not just "/". A worktree path always contains a "." (".claude"),
    // so this is the common case, not an edge case.
    expect(encodeProjectPath("/Users/test/dev/Coding/repo/.claude/worktrees/feat-x")).toBe(
      "-Users-test-dev-Coding-repo--claude-worktrees-feat-x"
    );
  });

  it("skips a jsonl entry that disappears between listing and stat instead of throwing", async () => {
    const now = Date.now();
    const root = await withProjectDir(repoPath, async (dir) => {
      const goodFile = join(dir, "good.jsonl");
      await writeFile(goodFile, "{}");
      await utimes(goodFile, new Date(now - 60_000), new Date(now - 60_000));
      // a broken symlink appears in readdir but throws ENOENT on stat,
      // simulating a file removed between the two calls
      await symlink(join(dir, "does-not-exist"), join(dir, "broken.jsonl"));
    });
    expect(await getActivityLevel(repoPath, root, now)).toBe("active");
    await rm(root, { recursive: true, force: true });
  });
});

describe("hasSessionHistory", () => {
  const repoPath = "/Users/test/dev/Coding/sample-repo";

  it("returns true when the repo has at least one session file, however old", async () => {
    const now = Date.now();
    const root = await withProjectDir(repoPath, async (dir) => {
      const file = join(dir, "session.jsonl");
      await writeFile(file, "{}");
      await utimes(file, new Date(now - 365 * 24 * 60 * 60_000), new Date(now - 365 * 24 * 60 * 60_000));
    });
    expect(await hasSessionHistory(repoPath, root)).toBe(true);
    await rm(root, { recursive: true, force: true });
  });

  it("returns false when no project directory exists for the repo", async () => {
    const root = await mkdtemp(join(tmpdir(), "coding-dashboard-sessions-"));
    expect(await hasSessionHistory(repoPath, root)).toBe(false);
    await rm(root, { recursive: true, force: true });
  });
});

describe("combineActivity", () => {
  it("returns the most-active level among several", () => {
    expect(combineActivity(["idle", "active", "recent"])).toBe("active");
    expect(combineActivity(["idle", "recent"])).toBe("recent");
    expect(combineActivity(["idle", "idle"])).toBe("idle");
  });

  it("returns idle for an empty list", () => {
    expect(combineActivity([])).toBe("idle");
  });
});
