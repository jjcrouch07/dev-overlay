import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { gitBlobSha, hashLiveDir, findMatch, diffAgainst } from "../../src/gas/gas-match";

const execFileAsync = promisify(execFile);
let repo: string;
const git = async (...args: string[]) => (await execFileAsync("git", args, { cwd: repo })).stdout.trim();
const commit = async (files: Record<string, string>, msg: string) => {
  for (const [path, body] of Object.entries(files)) {
    await mkdir(join(repo, path, ".."), { recursive: true });
    await writeFile(join(repo, path), body);
  }
  await git("add", "-A");
  await git("commit", "-q", "-m", msg);
  return git("rev-parse", "HEAD");
};
const blob = (s: string) => gitBlobSha(Buffer.from(s));

let c1: string, c2: string, c3: string;
beforeAll(async () => {
  repo = await mkdtemp(join(tmpdir(), "coding-dashboard-gasmatch-"));
  await git("init", "-q", "-b", "main");
  await git("config", "user.email", "t@t");
  await git("config", "user.name", "t");
  c1 = await commit({ "Code.gs": "v1", "apps/x/Main.js": "x1" }, "one");
  c2 = await commit({ "Code.gs": "v2", "tests/spec.js": "tooling" }, "two");
  c3 = await commit({ "README.md": "docs only" }, "three");
});
afterAll(async () => {
  await rm(repo, { recursive: true, force: true });
});

describe("gitBlobSha", () => {
  it("equals git's own blob hash", () => {
    expect(gitBlobSha(Buffer.from("hello\n"))).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
  });
});

describe("hashLiveDir", () => {
  it("hashes files, normalises .gs to .js, and skips clasp bookkeeping files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "coding-dashboard-live-"));
    await mkdir(join(dir, "lib"));
    await writeFile(join(dir, "Code.gs"), "v2");
    await writeFile(join(dir, "lib", "A.html"), "<p>");
    await writeFile(join(dir, "appsscript.json"), "{}");
    await writeFile(join(dir, ".clasp.json"), "{}");
    expect(await hashLiveDir(dir)).toEqual({ "Code.js": blob("v2"), "lib/A.html": blob("<p>") });
    await rm(dir, { recursive: true, force: true });
  });
});

describe("findMatch", () => {
  it("takes the first candidate whose files are identical, ignoring extra files like tests", async () => {
    // newest first; c3 only touched the README so it carries the same script files as c2
    expect(await findMatch(repo, [c3, c2, c1], "", { "Code.js": blob("v2") })).toBe(c3);
  });
  it("matches an older version", async () => {
    expect(await findMatch(repo, [c3, c2, c1], "", { "Code.js": blob("v1") })).toBe(c1);
  });
  it("treats Code.gs in git and Code.js from clasp as the same file", async () => {
    expect(await findMatch(repo, [c2], "", { "Code.js": blob("v2") })).toBe(c2);
  });
  it("returns null when no commit has those files", async () => {
    expect(await findMatch(repo, [c3, c2, c1], "", { "Code.js": blob("zzz") })).toBeNull();
  });
  it("returns null for an empty live set", async () => {
    expect(await findMatch(repo, [c2], "", {})).toBeNull();
  });
  it("compares under the git prefix of a sub-project", async () => {
    expect(await findMatch(repo, [c2, c1], "apps/x", { "Main.js": blob("x1") })).toBe(c2);
  });
});

describe("tree cache", () => {
  it("reuses a commit's tree across calls instead of asking git again", async () => {
    const treeCache = new Map();
    treeCache.set("fakehash\0", { "Code.js": blob("v9") }); // not a real commit: only the cache can answer
    expect(await findMatch(repo, ["fakehash"], "", { "Code.js": blob("v9") }, treeCache)).toBe("fakehash");
  });
  it("fills the cache for real commits", async () => {
    const treeCache = new Map();
    await findMatch(repo, [c2], "", { "Code.js": blob("v2") }, treeCache);
    expect(treeCache.has(`${c2}\0`)).toBe(true);
  });
});

describe("diffAgainst", () => {
  it("lists live files that differ from, or are missing at, the tip", async () => {
    const live = { "Code.js": blob("old"), "Gone.js": blob("g") };
    expect(await diffAgainst(repo, c3, "", live)).toEqual(["Code.js", "Gone.js"]);
  });
  it("lists nothing when the tip already matches", async () => {
    expect(await diffAgainst(repo, c3, "", { "Code.js": blob("v2") })).toEqual([]);
  });
});
