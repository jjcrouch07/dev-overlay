// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createHandler, type ServerDeps } from "../../src/server/app";
import type { RepoSummary } from "../../src/types";

const repo = (name: string, path: string, extraWorktree?: string): RepoSummary => ({
  name,
  path,
  group: "HCS",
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

  beforeEach(async () => {
    started = [];
    deps = {
      getRepos: async () => [repo("forms", "/v/HCS/forms", "/v/HCS/forms/.claude/worktrees/feat")],
      startClaude: async (path) => {
        started.push(path);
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
    expect(body.repos.map((r) => r.name)).toEqual(["forms"]);
  });

  it("is read-only apart from starting Claude: other methods and unknown paths are refused", async () => {
    expect((await fetch(base + "/nope")).status).toBe(404);
    expect((await fetch(base + "/api/repos", { method: "DELETE" })).status).toBe(405);
    expect((await fetch(base + "/api/repos", { method: "POST" })).status).toBe(405);
    expect((await fetch(base + "/api/start-claude")).status).toBe(405);
  });

  it("starts Claude in a repo it scanned, or in one of that repo's worktrees", async () => {
    expect((await post({ path: "/v/HCS/forms" })).status).toBe(200);
    expect((await post({ path: "/v/HCS/forms/.claude/worktrees/feat" })).status).toBe(200);
    expect(started).toEqual(["/v/HCS/forms", "/v/HCS/forms/.claude/worktrees/feat"]);
  });

  it("never starts Claude in a path it did not scan", async () => {
    for (const path of ["/etc", "/v/HCS/forms/../../..", "/v/HCS", "", 5, null]) {
      const res = await post({ path });
      expect(res.status).toBe(400);
    }
    expect(started).toEqual([]);
  });

  it("refuses a start request without the custom header (a cross-site form can't send it)", async () => {
    const res = await fetch(`${base}/api/start-claude`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ path: "/v/HCS/forms" }),
    });
    expect(res.status).toBe(403);
    expect(started).toEqual([]);
  });

  it("refuses a request from another origin", async () => {
    const res = await post({ path: "/v/HCS/forms" }, { origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(started).toEqual([]);
  });

  it("accepts the page's own origin", async () => {
    expect((await post({ path: "/v/HCS/forms" }, { origin: base })).status).toBe(200);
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
    const res = await post({ path: "/v/HCS/forms" });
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
});
