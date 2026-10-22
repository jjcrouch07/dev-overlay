import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getRemoteHost } from "../../src/scanner/git-log";

const execFileAsync = promisify(execFile);
const git = (cwd: string, ...args: string[]) => execFileAsync("git", args, { cwd });

describe("getRemoteHost", () => {
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "coding-dashboard-host-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function repoWith(name: string, url: string | null): Promise<string> {
    const dir = join(root, name);
    await execFileAsync("git", ["init", "-q", dir]);
    if (url) await git(dir, "remote", "add", "origin", url);
    return dir;
  }

  it("reads the host of an https remote", async () => {
    expect(await getRemoteHost(await repoWith("a", "https://gitlab.com/pcci/cs351/team04/app.git"))).toBe("gitlab.com");
  });

  it("reads the host of an ssh remote", async () => {
    expect(await getRemoteHost(await repoWith("b", "git@github.com:me/app.git"))).toBe("github.com");
    expect(await getRemoteHost(await repoWith("c", "ssh://git@git.example.org:2222/me/app.git"))).toBe("git.example.org");
  });

  it("ignores a login in an https url", async () => {
    expect(await getRemoteHost(await repoWith("d", "https://me@github.com/me/app.git"))).toBe("github.com");
  });

  it("is null with no origin", async () => {
    expect(await getRemoteHost(await repoWith("e", null))).toBeNull();
  });
});
