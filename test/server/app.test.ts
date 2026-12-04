// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtemp, mkdir, writeFile, symlink, rm, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createHandler, type ServerDeps } from "../../src/server/app";
import type { RepoSummary } from "../../src/types";
import type { RepoServices } from "../../src/server/repo-services";

const repo = (name: string, path: string, extraWorktree?: string): RepoSummary => ({
  name,
  path,
  group: "Work",
  activity: "idle",
  worktrees: [
    { path, branch: "main", isMain: true, lastCommitHash: "abc1234", lastCommitMessage: "hi", lastCommitDate: "2026-11-01T00:00:00Z" },
    ...(extraWorktree
      ? [{ path: extraWorktree, branch: "feat", isMain: false, lastCommitHash: "def5678", lastCommitMessage: "wip", lastCommitDate: "2026-11-02T00:00:00Z" }]
      : []),
  ],
});

describe("server", () => {
  let server: Server;
  let base: string;
  let port: number;
  let started: string[];
  let deps: ServerDeps;
  let dir: string; // a real folder, for the file endpoint
  let detailCalls: [string, string][];
  let focusPushed: (string | null)[];
  let calls: string[];
  let hiddenNow: string[];
  let changed: number;

  beforeEach(async () => {
    started = [];
    detailCalls = [];
    focusPushed = [];
    calls = [];
    hiddenNow = ["/v/old"];
    changed = 0;
    dir = await realpath(await mkdtemp(join(tmpdir(), "coding-dashboard-server-")));
    await mkdir(join(dir, "src"), { recursive: true });
    await mkdir(join(dir, ".git"), { recursive: true });
    await writeFile(join(dir, "src", "a.txt"), "hello");
    await writeFile(join(dir, ".git", "config"), "[remote] url = https://token@example.com/x.git");
    await writeFile(join(tmpdir(), "coding-dashboard-outside.txt"), "secret");
    await symlink(join(tmpdir(), "coding-dashboard-outside.txt"), join(dir, "link.txt"));
    deps = {
      getRepos: async () => [
        repo("forms", "/v/Work/forms", "/v/Work/forms/.claude/worktrees/feat"),
        repo("real", dir),
      ],
      getRepoDetail: async (r, worktreePath) => {
        detailCalls.push([r.path, worktreePath]);
        return { repoName: r.name, repoPath: r.path, graph: { lanes: [], commits: [] }, originHash: null, ahead: 0, fileTree: [], selectedWorktreePath: worktreePath };
      },
      readFile: async (path) => ({ isBinary: false, content: `read ${path}` }),
      readFullText: async (path) => `full ${path}`,
      getCommitFiles: async (path, hash) => {
        if (hash === "deadbee") throw new Error("unknown");
        return [{ path: `${path}:${hash}`, add: 3, del: null }];
      },
      startClaude: async (path) => {
        started.push(path);
      },
      getFocusedCwd: async () => focusPushed.at(-1) ?? null,
      setFocusedCwd: (cwd) => {
        focusPushed.push(cwd);
      },
      services: {
        hidden: async () => hiddenNow,
        hide: async (p) => void calls.push(`hide ${p}`),
        unhide: async (p) => void calls.push(`unhide ${p}`),
        setTrunk: async (p, b) => void calls.push(`trunk ${p} ${b}`),
        deleteCheck: async () => ({ risks: { uncommitted: [], unpushedCommits: 0, extraWorktrees: [] } }),
        deleteRepo: async (r) => {
          calls.push(`delete ${r.path}`);
          return { ok: true };
        },
        fetchOrigin: async (r) => {
          calls.push(`fetch ${r.path}`);
          return r.path === "/v/Work/forms" ? { ok: true } : { ok: false, reason: "auth", message: "fatal: https://token@host/x.git denied" };
        },
        github: async () => ({ state: "disabled" }),
        gitlab: async () => [],
        gas: async () => null,
      } satisfies RepoServices,
      onReposChanged: () => {
        changed++;
      },
      assets: {
        "/": { type: "text/html; charset=utf-8", body: "<!doctype html><title>x</title>" },
        "/app.js": { type: "text/javascript; charset=utf-8", body: "console.log(1)" },
      },
      allowedHosts: () => [`127.0.0.1:${port}`, `localhost:${port}`],
    };
    server = createServer(createHandler(deps));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
    base = `http://127.0.0.1:${port}`;
  });
  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
    await rm(join(tmpdir(), "coding-dashboard-outside.txt"), { force: true });
  });

  const post = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}/api/start-claude`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-coding-dashboard": "1", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  it("serves the page and the script, never cached, with a strict content policy", async () => {
    const page = await fetch(base + "/");
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    expect(page.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(await (await fetch(base + "/app.js")).text()).toBe("console.log(1)");
  });

  it("lists the repos as JSON", async () => {
    const res = await fetch(base + "/api/repos");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { repos: RepoSummary[] };
    expect(body.repos.map((r) => r.name)).toEqual(["forms", "real"]);
  });

  it("is read-only apart from starting Claude: other methods and unknown paths are refused", async () => {
    expect((await fetch(base + "/nope")).status).toBe(404);
    expect((await fetch(base + "/api/repos", { method: "DELETE" })).status).toBe(405);
    expect((await fetch(base + "/api/repos", { method: "POST" })).status).toBe(405);
    expect((await fetch(base + "/api/start-claude")).status).toBe(405);
  });

  it("starts Claude in a repo it scanned, or in one of that repo's worktrees", async () => {
    expect((await post({ path: "/v/Work/forms" })).status).toBe(200);
    expect((await post({ path: "/v/Work/forms/.claude/worktrees/feat" })).status).toBe(200);
    expect(started).toEqual(["/v/Work/forms", "/v/Work/forms/.claude/worktrees/feat"]);
  });

  it("never starts Claude in a path it did not scan", async () => {
    for (const path of ["/etc", "/v/Work/forms/../../..", "/v/Work", "", 5, null]) {
      const res = await post({ path });
      expect(res.status).toBe(400);
    }
    expect(started).toEqual([]);
  });

  it("refuses a start request without the custom header (a cross-site form can't send it)", async () => {
    const res = await fetch(`${base}/api/start-claude`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ path: "/v/Work/forms" }),
    });
    expect(res.status).toBe(403);
    expect(started).toEqual([]);
  });

  it("refuses a request from another origin", async () => {
    const res = await post({ path: "/v/Work/forms" }, { origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(started).toEqual([]);
  });

  it("accepts the page's own origin", async () => {
    expect((await post({ path: "/v/Work/forms" }, { origin: base })).status).toBe(200);
  });

  it("refuses a Host header it doesn't own (DNS rebinding), even for reads", async () => {
    // fetch can't set Host, so talk to the server directly.
    const { request } = await import("node:http");
    const status = await new Promise<number>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path: "/api/repos", headers: { host: "evil.example" } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on("error", reject);
      req.end();
    });
    expect(status).toBe(403);
  });

  it("rejects bad JSON and oversized bodies", async () => {
    expect((await post("{nope")).status).toBe(400);
    expect((await post({ path: "x".repeat(10_000) })).status).toBe(413);
  });

  it("tells the page when starting Claude fails", async () => {
    deps.startClaude = async () => {
      throw new Error("cmux is not running");
    };
    const res = await post({ path: "/v/Work/forms" });
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe("cmux is not running");
  });

  it("reports a scan failure as a 500 with a message", async () => {
    deps.getRepos = async () => {
      throw new Error("no access to the vault");
    };
    const res = await fetch(base + "/api/repos");
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe("no access to the vault");
  });

  describe("repo detail", () => {
    const get = (query: string) => fetch(`${base}/api/repo?${query}`);

    it("returns the detail of a scanned repo, on its main folder by default", async () => {
      const res = await get("path=" + encodeURIComponent("/v/Work/forms"));
      expect(res.status).toBe(200);
      const body = (await res.json()) as { detail: { repoName: string } };
      expect(body.detail.repoName).toBe("forms");
      expect(detailCalls).toEqual([["/v/Work/forms", "/v/Work/forms"]]);
    });

    it("can show one of the repo's worktrees", async () => {
      const wt = "/v/Work/forms/.claude/worktrees/feat";
      expect((await get(`path=${encodeURIComponent("/v/Work/forms")}&worktree=${encodeURIComponent(wt)}`)).status).toBe(200);
      expect(detailCalls).toEqual([["/v/Work/forms", wt]]);
    });

    it("refuses a repo or worktree it did not scan", async () => {
      expect((await get("path=" + encodeURIComponent("/etc"))).status).toBe(400);
      expect((await get("")).status).toBe(400);
      expect((await get(`path=${encodeURIComponent("/v/Work/forms")}&worktree=${encodeURIComponent("/etc")}`)).status).toBe(400);
      expect(detailCalls).toEqual([]);
    });

    it("reports a failure to read the repo as a 500 with the message", async () => {
      deps.getRepoDetail = async () => {
        throw new Error("git is not installed");
      };
      const res = await get("path=" + encodeURIComponent("/v/Work/forms"));
      expect(res.status).toBe(500);
      expect(((await res.json()) as { error: string }).error).toBe("git is not installed");
    });
  });

  describe("commit files", () => {
    const get = (path: string, hash: string) => fetch(`${base}/api/commit-files?path=${encodeURIComponent(path)}&hash=${encodeURIComponent(hash)}`);

    it("lists a commit's files for a scanned repo", async () => {
      const res = await get("/v/Work/forms", "abc1234");
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ files: [{ path: "/v/Work/forms:abc1234", add: 3, del: null }] });
    });

    it("refuses a repo the dashboard does not list, and a hash that is not hex", async () => {
      expect((await get("/etc", "abc1234")).status).toBe(400);
      expect((await get("/v/Work/forms", "--output=/tmp/x")).status).toBe(400);
      expect((await get("/v/Work/forms", "ABC1234")).status).toBe(400);
      expect((await get("/v/Work/forms", "abc")).status).toBe(400);
    });

    it("answers 404 when git does not know the commit", async () => {
      expect((await get("/v/Work/forms", "deadbee")).status).toBe(404);
    });

    it("only answers GET", async () => {
      expect((await fetch(`${base}/api/commit-files?path=x&hash=abc1234`, { method: "POST" })).status).toBe(405);
    });
  });

  describe("files", () => {
    const file = (path: string, extra = "") => fetch(`${base}/api/file?path=${encodeURIComponent(path)}${extra}`);

    it("reads a file inside a scanned repo, the preview or the whole text", async () => {
      const path = join(dir, "src", "a.txt");
      expect(await (await file(path)).json()).toEqual({ isBinary: false, content: `read ${path}` });
      expect(await (await file(path, "&full=1")).json()).toEqual({ text: `full ${path}` });
    });

    it("refuses anything outside the scanned folders", async () => {
      for (const path of ["/etc/passwd", join(dir, "..", "x"), join(dir, "..", "coding-dashboard-outside.txt"), "relative/path", ""]) {
        expect((await file(path)).status).toBe(400);
      }
    });

    it("refuses git's own folder, which can hold saved credentials", async () => {
      expect((await file(join(dir, ".git", "config"))).status).toBe(400);
    });

    it("refuses a symlink that points outside the repo", async () => {
      expect((await file(join(dir, "link.txt"))).status).toBe(400);
    });

    it("says not found for a missing file inside the repo", async () => {
      expect((await file(join(dir, "src", "gone.txt"))).status).toBe(400);
    });
  });
  describe("the focused folder pushed from cmux", () => {
    const push = (body: unknown, headers: Record<string, string> = {}) =>
      fetch(`${base}/api/focus`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-coding-dashboard": "1", ...headers },
        body: typeof body === "string" ? body : JSON.stringify(body),
      });

    it("stores a folder inside a scanned repo and says which repo it is", async () => {
      const res = await push({ cwd: "/v/Work/forms/src" });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, focused: { repo: "/v/Work/forms", worktree: null } });
      expect(focusPushed).toEqual(["/v/Work/forms/src"]);
      expect(await (await fetch(base + "/api/focused")).json()).toEqual({ focused: { repo: "/v/Work/forms", worktree: null } });
    });

    it("recognises a linked worktree", async () => {
      const res = await push({ cwd: "/v/Work/forms/.claude/worktrees/feat/src" });
      expect(((await res.json()) as { focused: unknown }).focused).toEqual({ repo: "/v/Work/forms", worktree: "/v/Work/forms/.claude/worktrees/feat" });
    });

    it("a folder outside every repo clears the focus instead of storing the path", async () => {
      const res = await push({ cwd: "/elsewhere" });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { focused: unknown }).focused).toBeNull();
      expect(focusPushed).toEqual([null]);
    });

    it("refuses without the custom header (a cross-site form can't send it)", async () => {
      const res = await fetch(`${base}/api/focus`, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ cwd: "/v/Work/forms" }) });
      expect(res.status).toBe(403);
      expect(focusPushed).toEqual([]);
    });

    it("refuses a request from another origin", async () => {
      expect((await push({ cwd: "/v/Work/forms" }, { origin: "https://evil.example" })).status).toBe(403);
      expect(focusPushed).toEqual([]);
    });

    it("refuses a missing or non-string folder, bad JSON, and other methods", async () => {
      for (const body of [{}, { cwd: 5 }, { cwd: null }, "not json"]) expect((await push(body)).status).toBe(400);
      expect((await fetch(`${base}/api/focus`)).status).toBe(405);
      expect(focusPushed).toEqual([]);
    });

    it("refuses a body that is too large", async () => {
      expect((await push({ cwd: "/v/Work/forms/" + "a".repeat(5000) })).status).toBe(413);
      expect(focusPushed).toEqual([]);
    });
  });

  describe("repo actions", () => {
    const act = (path: string, body: unknown, headers: Record<string, string> = {}) =>
      fetch(`${base}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-coding-dashboard": "1", ...headers },
        body: JSON.stringify(body),
      });

    it("hides a listed repo and asks for a fresh scan, but not an unknown path or a worktree", async () => {
      expect((await act("/api/hide", { path: "/v/Work/forms" })).status).toBe(200);
      expect(calls).toEqual(["hide /v/Work/forms"]);
      expect(changed).toBe(1);
      expect((await act("/api/hide", { path: "/etc" })).status).toBe(400);
      expect((await act("/api/hide", { path: "/v/Work/forms/.claude/worktrees/feat" })).status).toBe(400);
      expect(calls).toHaveLength(1);
    });

    it("needs the header and our origin for every action", async () => {
      expect((await act("/api/hide", { path: "/v/Work/forms" }, { "x-coding-dashboard": "0" })).status).toBe(403);
      expect((await act("/api/trunk", { path: "/v/Work/forms", branch: "dev" }, { origin: "http://evil.example" })).status).toBe(403);
      expect((await act("/api/delete", { path: "/v/Work/forms", name: "forms" }, { "x-coding-dashboard": "" })).status).toBe(403);
      expect(calls).toEqual([]);
    });

    it("saves or clears a trunk and rejects odd branch names", async () => {
      expect((await act("/api/trunk", { path: "/v/Work/forms", branch: "dev" })).status).toBe(200);
      expect((await act("/api/trunk", { path: "/v/Work/forms", branch: null })).status).toBe(200);
      for (const branch of ["", "-x", 5, "a".repeat(300)]) {
        expect((await act("/api/trunk", { path: "/v/Work/forms", branch })).status).toBe(400);
      }
      expect(calls).toEqual(["trunk /v/Work/forms dev", "trunk /v/Work/forms null"]);
    });

    it("deletes only when the typed name matches", async () => {
      expect((await act("/api/delete", { path: "/v/Work/forms", name: "form" })).status).toBe(400);
      expect(calls).toEqual([]);
      expect((await act("/api/delete", { path: "/v/Work/forms", name: "forms" })).status).toBe(200);
      expect(calls).toEqual(["delete /v/Work/forms"]);
      expect(changed).toBe(1);
    });

    it("lists hidden repos and unhides only one that is hidden", async () => {
      expect(await (await fetch(base + "/api/hidden")).json()).toEqual({ hidden: [{ path: "/v/old", name: "old" }] });
      expect((await act("/api/unhide", { path: "/v/Work/forms" })).status).toBe(400);
      expect((await act("/api/unhide", { path: "/v/old" })).status).toBe(200);
      expect(calls).toEqual(["unhide /v/old"]);
      expect(changed).toBe(1);
    });

    it("fetches origin for a listed repo", async () => {
      expect(await (await act("/api/fetch-origin", { path: "/v/Work/forms" })).json()).toEqual({ ok: true });
      expect((await act("/api/fetch-origin", { path: "/nope" })).status).toBe(400);
      const failed = await (await act("/api/fetch-origin", { path: dir })).json();
      expect(failed).toEqual({ ok: false, reason: "auth" }); // no git message, which can hold a token
    });

    it("serves the lookups for a listed repo only, by GET", async () => {
      const q = (p: string) => `${base}${p}?path=${encodeURIComponent("/v/Work/forms")}`;
      expect(await (await fetch(q("/api/github"))).json()).toEqual({ state: "disabled" });
      expect(await (await fetch(q("/api/gitlab"))).json()).toEqual({ prs: [] });
      expect(await (await fetch(q("/api/gas"))).json()).toEqual({ gas: null });
      expect(await (await fetch(q("/api/delete-check"))).json()).toHaveProperty("risks");
      expect((await fetch(`${base}/api/github?path=%2Fetc`)).status).toBe(400);
      expect((await fetch(base + "/api/github", { method: "POST" })).status).toBe(405);
      expect((await fetch(base + "/api/hide")).status).toBe(405);
    });
  });
});
