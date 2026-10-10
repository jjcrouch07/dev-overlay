import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { gitBlobSha, hashLiveDir, findClosest, isCloseEnough, diffAgainst, countTouching } from "../../src/gas/gas-match";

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
    expect(await hashLiveDir(dir)).toEqual({
      "Code.js": { raw: blob("v2"), lf: blob("v2") },
      "lib/A.html": { raw: blob("<p>"), lf: blob("<p>") },
    });
    await rm(dir, { recursive: true, force: true });
  });
  it("also hashes the content with Windows line endings turned into Unix ones", async () => {
    const dir = await mkdtemp(join(tmpdir(), "coding-dashboard-crlf-"));
    await writeFile(join(dir, "Code.js"), "a\r\nb\r\n");
    expect(await hashLiveDir(dir)).toEqual({ "Code.js": { raw: blob("a\r\nb\r\n"), lf: blob("a\nb\n") } });
    await rm(dir, { recursive: true, force: true });
  });
});

describe("line endings", () => {
  let lf: string, crlf: string;
  beforeAll(async () => {
    lf = await commit({ "Unix.js": "a\nb\n" }, "lf file");
    crlf = await commit({ "Win.js": "a\r\nb\r\n" }, "crlf file");
  });
  it("matches a live file with CRLF to a committed file with LF", async () => {
    const live = { "Unix.js": { raw: blob("a\r\nb\r\n"), lf: blob("a\nb\n") } };
    expect((await findClosest(repo, [lf], "", live))).toMatchObject({ hash: lf, same: 1, total: 1, differing: [] });
  });
  it("still matches a live file to a committed file that really has CRLF", async () => {
    const live = { "Win.js": { raw: blob("a\r\nb\r\n"), lf: blob("a\nb\n") } };
    expect((await findClosest(repo, [crlf], "", live))).toMatchObject({ hash: crlf, same: 1, total: 1, differing: [] });
  });
  it("does not match different content just because line endings are ignored", async () => {
    const live = { "Unix.js": { raw: blob("a\r\nc\r\n"), lf: blob("a\nc\n") } };
    expect((await findClosest(repo, [lf], "", live))!.differing).toEqual(["Unix.js"]);
  });
});

/** The old exact-match behaviour: the closest commit, but only if nothing differs. */
const exact = async (...args: Parameters<typeof findClosest>) => {
  const r = await findClosest(...args);
  return r && r.differing.length === 0 ? r.hash : null;
};

describe("isCloseEnough", () => {
  const names = (n: number) => Array.from({ length: n }, (_, i) => `f${i}.js`);
  it("accepts at least 90% identical with at most 5 files differing", () => {
    expect(isCloseEnough({ hash: "x", same: 9, total: 10, differing: names(1) })).toBe(true);
    expect(isCloseEnough({ hash: "x", same: 96, total: 100, differing: names(4) })).toBe(true);
    expect(isCloseEnough({ hash: "x", same: 95, total: 100, differing: names(5) })).toBe(true);
  });
  it("rejects when more than 5 files differ, even above 90%", () => {
    expect(isCloseEnough({ hash: "x", same: 94, total: 100, differing: names(6) })).toBe(false);
  });
  it("rejects below 90% identical, even with few files differing", () => {
    expect(isCloseEnough({ hash: "x", same: 8, total: 10, differing: names(2) })).toBe(false);
    expect(isCloseEnough({ hash: "x", same: 0, total: 3, differing: names(3) })).toBe(false);
  });
  it("rejects an empty live set", () => {
    expect(isCloseEnough({ hash: "x", same: 0, total: 0, differing: [] })).toBe(false);
  });
});

describe("findClosest", () => {
  let big: string;
  let a: string, b: string;
  const files = (stamp: string) => Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`f${i}.js`, i === 9 ? stamp : `body${i}`]));
  const gitBig = async (...args: string[]) => (await execFileAsync("git", args, { cwd: big })).stdout.trim();
  beforeAll(async () => {
    big = await mkdtemp(join(tmpdir(), "coding-dashboard-gasclosest-"));
    await gitBig("init", "-q", "-b", "main");
    await gitBig("config", "user.email", "t@t");
    await gitBig("config", "user.name", "t");
    for (const [p, body] of Object.entries(files("stamp-A"))) await writeFile(join(big, p), body);
    await gitBig("add", "-A");
    await gitBig("commit", "-q", "-m", "A");
    a = await gitBig("rev-parse", "HEAD");
    await writeFile(join(big, "f9.js"), "stamp-B");
    await gitBig("add", "-A");
    await gitBig("commit", "-q", "-m", "B");
    b = await gitBig("rev-parse", "HEAD");
  });
  afterAll(async () => {
    await rm(big, { recursive: true, force: true });
  });
  const liveFiles = (stamp: string) => Object.fromEntries(Object.entries(files(stamp)).map(([n, body]) => [n, blob(body)]));

  it("picks the commit sharing the most files and names the ones that differ (a restamped build file)", async () => {
    const r = await findClosest(big, [b, a], "", liveFiles("stamp-LIVE"));
    expect(r).toEqual({ hash: b, same: 9, total: 10, differing: ["f9.js"] });
    expect(isCloseEnough(r!)).toBe(true);
  });
  it("prefers the earlier candidate when several commits tie", async () => {
    expect((await findClosest(big, [a, b], "", liveFiles("stamp-LIVE")))!.hash).toBe(a);
  });
  it("prefers the exact commit over a closer-ordered but less identical one", async () => {
    const r = await findClosest(big, [b, a], "", liveFiles("stamp-A"));
    expect(r).toEqual({ hash: a, same: 10, total: 10, differing: [] });
  });
  it("returns the best candidate even when it is not close enough, so callers can say how far off it is", async () => {
    const r = await findClosest(big, [b, a], "", { "f0.js": blob("nope"), "zzz.js": blob("nope") });
    expect(r).toMatchObject({ same: 0, total: 2 });
    expect(isCloseEnough(r!)).toBe(false);
  });
});

describe("exact match (findClosest with nothing differing)", () => {
  it("takes the first candidate whose files are identical, ignoring extra files like tests", async () => {
    // newest first; c3 only touched the README so it carries the same script files as c2
    expect(await exact(repo, [c3, c2, c1], "", { "Code.js": blob("v2") })).toBe(c3);
  });
  it("matches an older version", async () => {
    expect(await exact(repo, [c3, c2, c1], "", { "Code.js": blob("v1") })).toBe(c1);
  });
  it("treats Code.gs in git and Code.js from clasp as the same file", async () => {
    expect(await exact(repo, [c2], "", { "Code.js": blob("v2") })).toBe(c2);
  });
  it("returns null when no commit has those files", async () => {
    expect(await exact(repo, [c3, c2, c1], "", { "Code.js": blob("zzz") })).toBeNull();
  });
  it("returns null for an empty live set", async () => {
    expect(await exact(repo, [c2], "", {})).toBeNull();
  });
  it("compares under the git prefix of a sub-project", async () => {
    expect(await exact(repo, [c2, c1], "apps/x", { "Main.js": blob("x1") })).toBe(c2);
  });
});

describe("tree cache", () => {
  it("reuses a commit's tree across calls instead of asking git again", async () => {
    const treeCache = new Map();
    treeCache.set("fakehash\0", { "Code.js": blob("v9") }); // not a real commit: only the cache can answer
    expect(await exact(repo, ["fakehash"], "", { "Code.js": blob("v9") }, treeCache)).toBe("fakehash");
  });
  it("fills the cache for real commits", async () => {
    const treeCache = new Map();
    await exact(repo, [c2], "", { "Code.js": blob("v2") }, treeCache);
    expect(treeCache.has(`${c2}\0`)).toBe(true);
  });
});

describe("countTouching", () => {
  let base: string, mid: string, tip: string;
  beforeAll(async () => {
    base = await commit({ "apps/a/A.js": "a1", "apps/b/B.js": "b1" }, "base");
    mid = await commit({ "apps/b/B.js": "b2" }, "touches b only");
    await commit({ "docs/readme.md": "x" }, "touches neither");
    tip = await commit({ "apps/a/A.js": "a2", "apps/b/B.js": "b3" }, "touches both");
  });
  it("counts only the commits after the live one that changed files under the app's folder", async () => {
    expect(await countTouching(repo, base, tip, "apps/a")).toBe(1);
    expect(await countTouching(repo, base, tip, "apps/b")).toBe(2);
  });
  it("counts every commit for an app that is the whole repo (empty prefix)", async () => {
    expect(await countTouching(repo, base, tip, "")).toBe(3);
  });
  it("is zero when the live commit is already the tip, or nothing touched the folder", async () => {
    expect(await countTouching(repo, tip, tip, "apps/a")).toBe(0);
    expect(await countTouching(repo, mid, mid, "apps/b")).toBe(0);
    expect(await countTouching(repo, base, tip, "apps/none")).toBe(0);
  });
  it("returns null when git cannot answer (an unknown commit)", async () => {
    expect(await countTouching(repo, "deadbeef", tip, "apps/a")).toBeNull();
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
