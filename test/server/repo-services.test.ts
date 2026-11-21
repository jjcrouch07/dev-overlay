// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, writeFile, readFile, realpath, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createSettingsStore } from "../../src/server/settings-store";
import { createRepoServices } from "../../src/server/repo-services";
import type { RepoSummary } from "../../src/types";

let root: string;
let repoDir: string;
let settingsFile: string;
const summary = (path: string): RepoSummary => ({ name: path.split("/").pop()!, path, group: "g", activity: "idle", worktrees: [] });
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" });

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "dev-overlay-svc-")));
  repoDir = join(root, "grp", "app");
  await mkdir(repoDir, { recursive: true });
  git(repoDir, "init", "-q", "-b", "main");
  git(repoDir, "config", "user.email", "t@example.com");
  git(repoDir, "config", "user.name", "t");
  await writeFile(join(repoDir, "a.txt"), "x");
  git(repoDir, "add", ".");
  git(repoDir, "commit", "-q", "-m", "init");
  settingsFile = join(root, "data.json");
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const make = (extra: Partial<Parameters<typeof createRepoServices>[0]> = {}) =>
  createRepoServices({ store: createSettingsStore(settingsFile), root, ...extra });

describe("hide and trunk", () => {
  it("hides and unhides a repo, once", async () => {
    const s = make();
    await s.hide("/a");
    await s.hide("/a");
    expect(await s.hidden()).toEqual(["/a"]);
    await s.unhide("/a");
    expect(await s.hidden()).toEqual([]);
  });

  it("sets and clears a repo's trunk", async () => {
    const s = make();
    await s.setTrunk("/a", "dev");
    expect(JSON.parse(await readFile(settingsFile, "utf8")).trunkOf).toEqual({ "/a": "dev" });
    await s.setTrunk("/a", null);
    expect(JSON.parse(await readFile(settingsFile, "utf8")).trunkOf).toEqual({});
  });
});

describe("delete", () => {
  it("lists what would be lost, then trashes the folder and forgets the repo", async () => {
    const trashed: string[] = [];
    const s = make({ trash: async (p) => void trashed.push(p) });
    await s.hide(repoDir);
    await s.setTrunk(repoDir, "dev");
    await writeFile(join(repoDir, "new.txt"), "y");
    const check = await s.deleteCheck(summary(repoDir));
    expect("risks" in check && check.risks.uncommitted.length).toBe(1);
    expect(await s.deleteRepo(summary(repoDir))).toEqual({ ok: true });
    expect(trashed).toEqual([repoDir]);
    expect(await s.hidden()).toEqual([]);
    expect(JSON.parse(await readFile(settingsFile, "utf8")).trunkOf).toEqual({});
  });

  it("refuses the scanned folder itself, a folder outside it and a non-repo, and trashes nothing", async () => {
    const trashed: string[] = [];
    const s = make({ trash: async (p) => void trashed.push(p) });
    for (const p of [root, tmpdir(), join(root, "grp")]) {
      expect((await s.deleteRepo(summary(p))).ok).toBe(false);
      expect("refusal" in (await s.deleteCheck(summary(p)))).toBe(true);
    }
    expect(trashed).toEqual([]);
  });

  it("keeps settings when the trash fails", async () => {
    const s = make({ trash: async () => { throw new Error("no Finder"); } });
    await s.hide(repoDir);
    expect(await s.deleteRepo(summary(repoDir))).toEqual({ ok: false, error: "no Finder" });
    expect(await s.hidden()).toEqual([repoDir]);
  });
});

describe("the trash helper", () => {
  const script = async (body: string) => {
    const file = join(root, "helper.sh");
    await writeFile(file, `#!/bin/sh\n${body}\n`);
    await chmod(file, 0o755);
    return file;
  };

  it("is called with the folder, and its failure message is what the page shows", async () => {
    const ok = await script('echo "$1" > "$(dirname "$0")/called.txt"');
    expect((await make({ trashHelper: ok }).deleteRepo(summary(repoDir))).ok).toBe(true);
    expect((await readFile(join(root, "called.txt"), "utf8")).trim()).toBe(repoDir);
    const bad = await script('echo "The file is locked" >&2; exit 1');
    expect(await make({ trashHelper: bad }).deleteRepo(summary(repoDir))).toEqual({ ok: false, error: "The file is locked" });
  });
});

describe("github", () => {
  it("is disabled without a token and never calls GitHub", async () => {
    let calls = 0;
    const s = make({ githubData: async () => { calls++; return { status: {}, prs: [] }; } });
    expect(await s.github(summary(repoDir))).toEqual({ state: "disabled" });
    expect(calls).toBe(0);
  });

  it("is disabled when origin is not on GitHub", async () => {
    await writeFile(settingsFile, JSON.stringify({ githubToken: "t" }));
    const s = make({ githubData: async () => ({ status: {}, prs: [] }) });
    expect(await s.github(summary(repoDir))).toEqual({ state: "disabled" });
  });

  it("asks for the newest commits once a minute and reports synced; an error carries no message", async () => {
    await writeFile(settingsFile, JSON.stringify({ githubToken: "secret-token" }));
    git(repoDir, "remote", "add", "origin", "https://github.com/me/app.git");
    let clock = 1000;
    let calls = 0;
    let fail = false;
    const s = make({
      now: () => clock,
      githubData: async (_o, _r, hashes) => {
        calls++;
        if (fail) throw new Error("bearer secret-token rejected");
        expect(hashes).toHaveLength(1);
        return { status: {}, prs: [] };
      },
    });
    expect(await s.github(summary(repoDir))).toMatchObject({ state: "synced", at: 1000 });
    clock += 30_000;
    await s.github(summary(repoDir));
    expect(calls).toBe(1);
    clock += 31_000;
    fail = true;
    const err = await s.github(summary(repoDir));
    expect(err).toEqual({ state: "error", at: clock });
    expect(JSON.stringify(err)).not.toContain("secret");
  });
});

describe("gitlab and apps script", () => {
  it("has no merge requests for a repo that is not on gitlab.com", async () => {
    expect(await make().gitlab(summary(repoDir))).toEqual([]);
  });
  it("has no Apps Script view for a repo without .clasp.json", async () => {
    expect(await make().gas(summary(repoDir))).toBeNull();
  });
});
