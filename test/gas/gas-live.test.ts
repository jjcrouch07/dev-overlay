import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { checkGasLive, orderCandidates, keepLastGood } from "../../src/gas/gas-live";
import type { ClaspApi, GasLive, GasProject } from "../../src/gas/types";

const execFileAsync = promisify(execFile);
let repo: string;
const git = async (...args: string[]) => (await execFileAsync("git", args, { cwd: repo })).stdout.trim();
let c1: string, c2: string;
beforeAll(async () => {
  repo = await mkdtemp(join(tmpdir(), "coding-dashboard-gaslive-"));
  await git("init", "-q", "-b", "main");
  await git("config", "user.email", "t@t");
  await git("config", "user.name", "t");
  await writeFile(join(repo, "Code.js"), "v1");
  await git("add", "-A");
  await git("commit", "-q", "-m", "one");
  c1 = await git("rev-parse", "HEAD");
  await writeFile(join(repo, "Code.js"), "v2");
  await git("add", "-A");
  await git("commit", "-q", "-m", "two");
  c2 = await git("rev-parse", "HEAD");
});
afterAll(async () => {
  await rm(repo, { recursive: true, force: true });
});

const project: GasProject = { name: "", dir: "/x", scriptId: "S1", rootDir: "", gitPrefix: "" };

/** A fake clasp whose "live" versions are folders of files written on demand (a string is one Code.js). */
function fakeApi(versions: Record<string, string | Record<string, string> | Error>, listed?: string[]): ClaspApi & { pulls: string[] } {
  const pulls: string[] = [];
  return {
    pulls,
    listDeployments: async () => (listed ?? Object.keys(versions)).map((ver) => ({ id: `id${ver}`, ver, description: "" })),
    pullVersion: async (_p, ver) => {
      pulls.push(ver);
      const body = versions[ver];
      if (body instanceof Error) throw body;
      const dir = await mkdtemp(join(tmpdir(), "coding-dashboard-fake-"));
      await mkdir(dir, { recursive: true });
      const files = typeof body === "string" ? { "Code.js": body } : body;
      for (const [name, content] of Object.entries(files)) await writeFile(join(dir, name), content);
      return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
    },
  };
}

describe("orderCandidates", () => {
  it("puts main commits first, each group newest first", () => {
    const commits = [
      { hash: "b-new", lane: 1, authorDate: "2026-09-05T00:00:00Z" },
      { hash: "m-old", lane: 0, authorDate: "2026-09-01T00:00:00Z" },
      { hash: "m-new", lane: 0, authorDate: "2026-09-03T00:00:00Z" },
      { hash: "b-old", lane: 2, authorDate: "2026-09-02T00:00:00Z" },
    ];
    expect(orderCandidates(commits)).toEqual(["m-new", "m-old", "b-new", "b-old"]);
  });
});

describe("orderCandidates caps", () => {
  it("never lets a long main history crowd out branch commits (400 main + 100 branch)", () => {
    const commits = [
      ...Array.from({ length: 450 }, (_, i) => ({ hash: `m${i}`, lane: 0, authorDate: new Date(2026, 0, 1, 0, 450 - i).toISOString() })),
      ...Array.from({ length: 150 }, (_, i) => ({ hash: `b${i}`, lane: 1, authorDate: new Date(2026, 0, 1, 0, 150 - i).toISOString() })),
    ];
    const out = orderCandidates(commits);
    expect(out).toHaveLength(500);
    expect(out.slice(0, 400).every((h) => h.startsWith("m"))).toBe(true);
    expect(out.slice(400).every((h) => h.startsWith("b"))).toBe(true);
  });
});

describe("keepLastGood", () => {
  const good = (): GasLive => ({
    projects: [{ name: "", totalVersions: 1, deployments: [{ ver: "97", label: "v97", matchHash: "abc", differing: [] }] }],
  });
  it("keeps the previous project result when the new check could not list deployments", () => {
    const next: GasLive = { projects: [{ name: "", error: "offline", deployments: [], totalVersions: 0 }] };
    const merged = keepLastGood(good(), next);
    expect(merged.projects[0].deployments[0].matchHash).toBe("abc");
    expect(merged.projects[0].error).toBeUndefined();
    expect(merged.projects[0].staleError).toBe("offline");
  });
  it("keeps the previous result for a single version that failed this time", () => {
    const next: GasLive = { projects: [{ name: "", totalVersions: 1, deployments: [{ ver: "97", label: "v97", matchHash: null, differing: [], error: "quota" }] }] };
    const merged = keepLastGood(good(), next);
    expect(merged.projects[0].deployments[0]).toMatchObject({ matchHash: "abc", staleError: "quota" });
    expect(merged.projects[0].deployments[0].error).toBeUndefined();
  });
  it("uses the new result as is when there is nothing earlier or nothing failed", () => {
    const next = good();
    expect(keepLastGood(undefined, { projects: [{ name: "", error: "offline", deployments: [], totalVersions: 0 }] }).projects[0].error).toBe("offline");
    expect(keepLastGood(good(), next)).toEqual(next);
  });
});

describe("checkGasLive legacy flag", () => {
  it("carries a project's legacy flag onto its result, and omits it otherwise", async () => {
    const api = fakeApi({ "5": "v2" });
    const legacy: GasProject = { ...project, legacy: true };
    const result = await checkGasLive({ repoPath: repo, projects: [legacy, { ...project, name: "fan", scriptId: "S2" }], candidates: [c2, c1], trunkTip: c2, cache: {}, api });
    expect(result.projects[0].legacy).toBe(true);
    expect(result.projects[1].legacy).toBeUndefined();
  });
  it("carries it onto a project that failed to list", async () => {
    const api: ClaspApi = { listDeployments: async () => { throw new Error("nope"); }, pullVersion: async () => { throw new Error("unused"); } };
    const result = await checkGasLive({ repoPath: repo, projects: [{ ...project, legacy: true }], candidates: [c2], trunkTip: c2, cache: {}, api });
    expect(result.projects[0]).toMatchObject({ error: "nope", legacy: true });
  });
});

describe("checkGasLive", () => {
  // A getter, so every spread gets a fresh cache and tests cannot leak cached versions into each other.
  const base = {
    repoPath: "",
    projects: [project],
    candidates: [] as string[],
    trunkTip: null as string | null,
    get cache() {
      return {};
    },
  };

  it("by default checks only the newest numbered version (plus @HEAD), never pulling older ones", async () => {
    const api = fakeApi({ "5": "v1", "6": "v2", "7": "v2", HEAD: "v2" });
    const live = await checkGasLive({ ...base, repoPath: repo, candidates: [c2, c1], trunkTip: c2, api });
    expect(live.projects[0].deployments.map((d) => d.ver)).toEqual(["HEAD", "7"]);
    expect(api.pulls.sort()).toEqual(["7", "HEAD"]);
    expect(live.projects[0].totalVersions).toBe(3);
  });

  it("matches each live version to its commit and labels it", async () => {
    const api = fakeApi({ "5": "v1", "6": "v2" });
    const live = await checkGasLive({ ...base, repoPath: repo, candidates: [c2, c1], trunkTip: c2, api, maxVersions: 2 });
    expect(live.projects[0].deployments).toEqual([
      { ver: "6", label: "v6", matchHash: c2, differing: [], same: 1, total: 1, relevantBehind: 0 },
      { ver: "5", label: "v5", matchHash: c1, differing: [], same: 1, total: 1, relevantBehind: 1 },
    ]);
  });

  it("matches the closest commit and names the files that differ when only a few differ (a restamped build file)", async () => {
    const big = await mkdtemp(join(tmpdir(), "coding-dashboard-gasbig-"));
    const gitBig = async (...args: string[]) => (await execFileAsync("git", args, { cwd: big })).stdout.trim();
    await gitBig("init", "-q", "-b", "main");
    await gitBig("config", "user.email", "t@t");
    await gitBig("config", "user.name", "t");
    const files = (stamp: string): Record<string, string> => Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`f${i}.js`, i === 9 ? stamp : `body${i}`]));
    for (const [n, body] of Object.entries(files("committed-stamp"))) await writeFile(join(big, n), body);
    await gitBig("add", "-A");
    await gitBig("commit", "-q", "-m", "only");
    const only = await gitBig("rev-parse", "HEAD");
    const live = await checkGasLive({ ...base, repoPath: big, candidates: [only], trunkTip: only, api: fakeApi({ "42": files("live-stamp") }) });
    expect(live.projects[0].deployments[0]).toEqual({ ver: "42", label: "v42", matchHash: only, differing: ["f9.js"], same: 9, total: 10, relevantBehind: 0 });
    await rm(big, { recursive: true, force: true });
  });

  it("counts how many commits since the live one touched this project's own folder (relevantBehind)", async () => {
    const mono = await mkdtemp(join(tmpdir(), "coding-dashboard-gasmono-"));
    const g = async (...args: string[]) => (await execFileAsync("git", args, { cwd: mono })).stdout.trim();
    await g("init", "-q", "-b", "main");
    await g("config", "user.email", "t@t");
    await g("config", "user.name", "t");
    const put = async (path: string, body: string, msg: string) => {
      await mkdir(join(mono, path, ".."), { recursive: true });
      await writeFile(join(mono, path), body);
      await g("add", "-A");
      await g("commit", "-q", "-m", msg);
      return g("rev-parse", "HEAD");
    };
    const first = await put("door/Code.js", "d1", "door v1 (deployed)");
    const unrelated = await put("lockdown/Code.js", "l1", "lockdown only");
    const undeployed = await put("door/Code.js", "d2", "door change, not deployed yet");
    const tip = await put("monitoring/Code.js", "m1", "monitoring only");
    const door: GasProject = { name: "door", dir: "/x", scriptId: "D", rootDir: "", gitPrefix: "door" };
    const live = await checkGasLive({ ...base, repoPath: mono, projects: [door], candidates: [tip, undeployed, unrelated, first], trunkTip: tip, api: fakeApi({ "5": "d1" }) });
    // door's files equal the live ones from `first` through `unrelated`; the newest such commit is matched.
    // After it come 2 commits on main, but only one of them changed door/.
    expect(live.projects[0].deployments[0]).toMatchObject({ matchHash: unrelated, relevantBehind: 1 });
    await rm(mono, { recursive: true, force: true });
  });

  it("reports differing files when nothing matches", async () => {
    const live = await checkGasLive({ ...base, repoPath: repo, candidates: [c2, c1], trunkTip: c2, api: fakeApi({ "7": "uncommitted" }) });
    expect(live.projects[0].deployments[0]).toEqual({ ver: "7", label: "v7", matchHash: null, differing: ["Code.js"], same: 0, total: 1 });
  });

  it("labels @HEAD as pushed and lists it first", async () => {
    const live = await checkGasLive({ ...base, repoPath: repo, candidates: [c2], trunkTip: c2, api: fakeApi({ "5": "v1", HEAD: "v2" }) });
    expect(live.projects[0].deployments.map((d) => d.label)).toEqual(["pushed", "v5"]);
  });

  it("keeps the other versions when one fails to pull", async () => {
    const api = fakeApi({ "5": "v1", "6": new Error("quota") });
    const live = await checkGasLive({ ...base, repoPath: repo, candidates: [c2, c1], trunkTip: c2, api, maxVersions: 2 });
    const [six, five] = live.projects[0].deployments;
    expect(six.error).toBe("quota");
    expect(five.matchHash).toBe(c1);
  });

  it("reports a project-level error when deployments cannot be listed", async () => {
    const api: ClaspApi = {
      listDeployments: async () => {
        throw new Error("Not logged in.");
      },
      pullVersion: async () => {
        throw new Error("unused");
      },
    };
    const live = await checkGasLive({ ...base, repoPath: repo, api });
    expect(live.projects[0]).toMatchObject({ error: "Not logged in.", deployments: [] });
  });

  it("caches numbered versions (not HEAD) and does not pull them twice", async () => {
    const cache = {};
    const onCache = vi.fn();
    const api = fakeApi({ "5": "v1", HEAD: "v2" });
    await checkGasLive({ ...base, repoPath: repo, candidates: [c2, c1], trunkTip: c2, cache, api, onCache });
    expect(Object.keys((cache as Record<string, Record<string, unknown>>).S1)).toEqual(["5"]);
    const api2 = fakeApi({ "5": "v1", HEAD: "v2" });
    await checkGasLive({ ...base, repoPath: repo, candidates: [c2, c1], trunkTip: c2, cache, api: api2 });
    expect(api2.pulls).toEqual(["HEAD"]);
  });

  it("pulls a cached version again when its entry predates line-ending hashes (plain strings)", async () => {
    const cache = { S1: { "5": { "Code.js": "oldstringhash" } } } as never;
    const api = fakeApi({ "5": "v1" });
    const live = await checkGasLive({ ...base, repoPath: repo, candidates: [c2, c1], trunkTip: c2, cache, api });
    expect(api.pulls).toContain("5");
    expect(live.projects[0].deployments.find((d) => d.ver === "5")!.matchHash).toBe(c1);
  });

  it("matches a live version served with CRLF to a commit that stores LF", async () => {
    const crlfRepo = await mkdtemp(join(tmpdir(), "coding-dashboard-gascrlf-"));
    const g = async (...args: string[]) => (await execFileAsync("git", args, { cwd: crlfRepo })).stdout.trim();
    await g("init", "-q", "-b", "main");
    await g("config", "user.email", "t@t");
    await g("config", "user.name", "t");
    await writeFile(join(crlfRepo, "Code.js"), "a\nb\n");
    await g("add", "-A");
    await g("commit", "-q", "-m", "lf");
    const only = await g("rev-parse", "HEAD");
    const live = await checkGasLive({ ...base, repoPath: crlfRepo, candidates: [only], trunkTip: only, api: fakeApi({ "9": "a\r\nb\r\n" }) });
    expect(live.projects[0].deployments[0]).toMatchObject({ ver: "9", matchHash: only, differing: [], same: 1, total: 1 });
    await rm(crlfRepo, { recursive: true, force: true });
  });

  it("checks only the newest versions and reports how many exist", async () => {
    const versions: Record<string, string> = {};
    for (let i = 1; i <= 15; i++) versions[String(i)] = "v1";
    const live = await checkGasLive({ ...base, repoPath: repo, candidates: [c1], trunkTip: c1, api: fakeApi(versions), maxVersions: 3 });
    expect(live.projects[0].deployments.map((d) => d.ver)).toEqual(["15", "14", "13"]);
    expect(live.projects[0].totalVersions).toBe(15);
  });
});
