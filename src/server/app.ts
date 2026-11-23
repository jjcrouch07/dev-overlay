import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { RepoSummary } from "../types";
import type { LocalRepoDetail } from "../scanner/repo-detail-data";
import { findFocusedRepo } from "./focus";
import type { RepoServices } from "./repo-services";
import type { CommitFile } from "../scanner/git-log";

export interface Asset {
  type: string;
  body: string | Buffer;
}

export interface ServerDeps {
  getRepos(): Promise<RepoSummary[]>;
  /** Starts Claude Code in a folder. Only ever called with a path from getRepos(). */
  startClaude(path: string): Promise<void>;
  /** One repo's detail page data, for a repo and worktree the server already knows. */
  getRepoDetail(repo: RepoSummary, worktreePath: string, opts?: { fresh?: boolean }): Promise<LocalRepoDetail>;
  /** A file's preview, and its whole text for Copy all. Only called with real paths inside a scanned folder. */
  readFile(path: string): Promise<{ isBinary: boolean; content: string; truncated?: boolean }>;
  readFullText(path: string): Promise<string>;
  /** The files one commit changed. Only called with a scanned repo's path and a hex hash. */
  getCommitFiles(repoPath: string, hash: string): Promise<CommitFile[]>;
  /** The folder the focused cmux workspace is in, or null when not running under cmux. */
  getFocusedCwd(): Promise<string | null>;
  /** Remembers the folder cmux says is focused (null when it is outside every scanned repo). Pushed by `POST /api/focus`. */
  setFocusedCwd(cwd: string | null): void;
  /** Hide, trunk, delete, fetch and the GitHub, GitLab and Apps Script lookups. */
  services: RepoServices;
  /** Called after anything that changes which repos exist or show, so the next scan is fresh. */
  onReposChanged(): void;
  /** The page and its files, by URL path. */
  assets: Record<string, Asset>;
  /** The Host header values this server answers to (127.0.0.1 and localhost on its port). */
  allowedHosts(): string[];
}

const MAX_BODY_BYTES = 4096;

/** The page may only load its own files and call its own API. */
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

function send(res: ServerResponse, status: number, type: string, body: string | Buffer): void {
  res.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": CSP,
    "referrer-policy": "no-referrer",
  });
  res.end(body);
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  send(res, status, "application/json; charset=utf-8", JSON.stringify(value));
}

/** Reads a small body. Past the limit it keeps draining but drops the data, so the answer can still be sent. */
function readBody(req: IncomingMessage): Promise<{ text: string; tooBig: boolean }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooBig = false;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooBig = true;
        chunks.length = 0;
      } else if (!tooBig) {
        chunks.push(chunk);
      }
    });
    req.on("end", () => resolve({ text: Buffer.concat(chunks).toString("utf8"), tooBig }));
    req.on("error", reject);
  });
}

/** True when `file` is `root` or sits somewhere under it. Compares resolved paths, so `..` can't climb out. */
function isInside(root: string, file: string): boolean {
  const rel = relative(root, file);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * The real path of a file the page may read, or null. It must be an absolute path inside a scanned repo or
 * worktree, must stay inside after symlinks are followed, and must not be in git's own folder (that holds
 * config with remote URLs and sometimes saved credentials).
 */
async function allowedFile(repos: RepoSummary[], path: string): Promise<string | null> {
  if (!isAbsolute(path)) return null;
  const abs = resolve(path);
  const root = [...knownPaths(repos)].find((r) => isInside(r, abs));
  if (!root) return null;
  if (relative(root, abs).split(sep).includes(".git")) return null;
  try {
    const real = await realpath(abs);
    const realRoot = await realpath(root);
    if (!isInside(realRoot, real)) return null;
    if (relative(realRoot, real).split(sep).includes(".git")) return null;
    return real;
  } catch {
    return null; // missing or unreadable
  }
}

/**
 * For the routes that act on something: needs the custom header (a cross-site form can't send it), an Origin
 * that is ours when one is sent, and a small body. Answers the refusal itself and returns null; otherwise
 * returns the body text.
 */
async function readGuardedBody(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<string | null> {
  if (req.headers["x-coding-dashboard"] !== "1") {
    sendJson(res, 403, { error: "Missing header." });
    return null;
  }
  const origin = req.headers.origin;
  if (origin !== undefined && !deps.allowedHosts().some((h) => origin === `http://${h}`)) {
    sendJson(res, 403, { error: "Wrong origin." });
    return null;
  }
  const { text, tooBig } = await readBody(req);
  if (tooBig) {
    sendJson(res, 413, { error: "Request too large." });
    return null;
  }
  return text;
}

/** A guarded POST body parsed as a JSON object. Answers the refusal itself and returns null when it can't. */
async function readJsonBody(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<Record<string, unknown> | null> {
  const text = await readGuardedBody(req, res, deps);
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    /* falls through */
  }
  sendJson(res, 400, { error: "Bad JSON." });
  return null;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Every folder Claude may be started in: each scanned repo and its worktrees, nothing else. */
function knownPaths(repos: RepoSummary[]): Set<string> {
  const paths = new Set<string>();
  for (const r of repos) {
    paths.add(r.path);
    for (const wt of r.worktrees) paths.add(wt.path);
  }
  return paths;
}

/**
 * The dashboard's local web server. It is for one person on this machine, so: it only answers to its own
 * Host names (a web page on another site can't reach it through DNS tricks), the one action that does
 * anything needs a header a cross-site form can't send plus a matching Origin, and it only ever acts on
 * folders it scanned itself, never on a path the browser invents.
 */
export function createHandler(deps: ServerDeps): RequestListener {
  return async (req, res) => {
    try {
      const host = req.headers.host ?? "";
      if (!deps.allowedHosts().includes(host)) return sendJson(res, 403, { error: "Unknown host." });

      const url = new URL(req.url ?? "/", "http://localhost");
      const path = url.pathname;
      /** A scanned repo (not a worktree) by exact path, else undefined. The page never names a path the server did not list. */
      const repoAt = async (candidate: unknown): Promise<RepoSummary | undefined> =>
        typeof candidate === "string" ? (await deps.getRepos()).find((r) => r.path === candidate) : undefined;
      const method = req.method ?? "GET";

      if (path === "/api/repos") {
        if (method !== "GET") return sendJson(res, 405, { error: "Use GET." });
        return sendJson(res, 200, { repos: await deps.getRepos() });
      }

      if (path === "/api/focused") {
        if (method !== "GET") return sendJson(res, 405, { error: "Use GET." });
        return sendJson(res, 200, { focused: findFocusedRepo(await deps.getRepos(), await deps.getFocusedCwd()) });
      }

      if (path === "/api/repo") {
        if (method !== "GET") return sendJson(res, 405, { error: "Use GET." });
        const repos = await deps.getRepos();
        const repo = repos.find((r) => r.path === url.searchParams.get("path"));
        if (!repo) return sendJson(res, 400, { error: "Not a repo on the dashboard." });
        const worktree = url.searchParams.get("worktree") ?? repo.path;
        if (worktree !== repo.path && !repo.worktrees.some((w) => w.path === worktree)) {
          return sendJson(res, 400, { error: "Not a worktree of that repo." });
        }
        return sendJson(res, 200, { detail: await deps.getRepoDetail(repo, worktree, { fresh: url.searchParams.get("fresh") === "1" }) });
      }

      if (path === "/api/file") {
        if (method !== "GET") return sendJson(res, 405, { error: "Use GET." });
        const real = await allowedFile(await deps.getRepos(), url.searchParams.get("path") ?? "");
        if (!real) return sendJson(res, 400, { error: "Not a file on the dashboard." });
        if (url.searchParams.get("full") === "1") return sendJson(res, 200, { text: await deps.readFullText(real) });
        return sendJson(res, 200, await deps.readFile(real));
      }

      if (path === "/api/commit-files") {
        if (method !== "GET") return sendJson(res, 405, { error: "Use GET." });
        const repo = await repoAt(url.searchParams.get("path"));
        if (!repo) return sendJson(res, 400, { error: "Not a repo on the dashboard." });
        const hash = url.searchParams.get("hash") ?? "";
        if (!/^[0-9a-f]{7,40}$/.test(hash)) return sendJson(res, 400, { error: "Not a commit hash." });
        try {
          return sendJson(res, 200, { files: await deps.getCommitFiles(repo.path, hash) });
        } catch {
          return sendJson(res, 404, { error: "That commit is not in this repo." });
        }
      }

      if (path === "/api/focus") {
        if (method !== "POST") return sendJson(res, 405, { error: "Use POST." });
        const text = await readGuardedBody(req, res, deps);
        if (text === null) return;
        let cwd: unknown;
        try {
          cwd = (JSON.parse(text) as { cwd?: unknown }).cwd;
        } catch {
          return sendJson(res, 400, { error: "Bad JSON." });
        }
        if (typeof cwd !== "string") return sendJson(res, 400, { error: "Bad folder." });
        // Only a folder inside a scanned repo is kept; anything else means the focus left the repos.
        const focused = findFocusedRepo(await deps.getRepos(), cwd);
        deps.setFocusedCwd(focused ? cwd : null);
        return sendJson(res, 200, { ok: true, focused });
      }

      if (path === "/api/start-claude") {
        if (method !== "POST") return sendJson(res, 405, { error: "Use POST." });
        const text = await readGuardedBody(req, res, deps);
        if (text === null) return;
        let target: unknown;
        try {
          target = (JSON.parse(text) as { path?: unknown }).path;
        } catch {
          return sendJson(res, 400, { error: "Bad JSON." });
        }
        if (typeof target !== "string" || !knownPaths(await deps.getRepos()).has(target)) {
          return sendJson(res, 400, { error: "Not a folder on the dashboard." });
        }
        await deps.startClaude(target);
        return sendJson(res, 200, { ok: true });
      }

      if (path === "/api/hidden") {
        if (method !== "GET") return sendJson(res, 405, { error: "Use GET." });
        const hidden = (await deps.services.hidden()).map((p) => ({ path: p, name: p.split("/").pop() ?? p }));
        return sendJson(res, 200, { hidden });
      }

      if (path === "/api/delete-check") {
        if (method !== "GET") return sendJson(res, 405, { error: "Use GET." });
        const repo = await repoAt(url.searchParams.get("path"));
        if (!repo) return sendJson(res, 400, { error: "Not a repo on the dashboard." });
        return sendJson(res, 200, await deps.services.deleteCheck(repo));
      }

      if (path === "/api/github" || path === "/api/gitlab" || path === "/api/gas") {
        if (method !== "GET") return sendJson(res, 405, { error: "Use GET." });
        const repo = await repoAt(url.searchParams.get("path"));
        if (!repo) return sendJson(res, 400, { error: "Not a repo on the dashboard." });
        if (path === "/api/github") return sendJson(res, 200, await deps.services.github(repo));
        if (path === "/api/gitlab") return sendJson(res, 200, { prs: await deps.services.gitlab(repo) });
        return sendJson(res, 200, { gas: await deps.services.gas(repo) });
      }

      if (path === "/api/hide" || path === "/api/trunk" || path === "/api/delete" || path === "/api/fetch-origin") {
        if (method !== "POST") return sendJson(res, 405, { error: "Use POST." });
        const body = await readJsonBody(req, res, deps);
        if (body === null) return;
        const repo = await repoAt(body.path);
        if (!repo) return sendJson(res, 400, { error: "Not a repo on the dashboard." });
        if (path === "/api/hide") {
          await deps.services.hide(repo.path);
          deps.onReposChanged();
          return sendJson(res, 200, { ok: true });
        }
        if (path === "/api/trunk") {
          const branch = body.branch;
          if (branch !== null && (typeof branch !== "string" || branch === "" || branch.length > 255 || branch.startsWith("-"))) {
            return sendJson(res, 400, { error: "Bad branch." });
          }
          await deps.services.setTrunk(repo.path, branch);
          return sendJson(res, 200, { ok: true });
        }
        if (path === "/api/fetch-origin") {
          // git's message can echo the remote URL (and a token inside it), and the page only needs the reason.
          const result = await deps.services.fetchOrigin(repo);
          return sendJson(res, 200, result.ok ? { ok: true } : { ok: false, reason: result.reason });
        }
        // Delete: the typed name has to match here too, not only in the page.
        if (body.name !== repo.name) return sendJson(res, 400, { error: "The typed name does not match." });
        const result = await deps.services.deleteRepo(repo);
        if (result.ok) deps.onReposChanged();
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (path === "/api/unhide") {
        if (method !== "POST") return sendJson(res, 405, { error: "Use POST." });
        const body = await readJsonBody(req, res, deps);
        if (body === null) return;
        if (typeof body.path !== "string" || !(await deps.services.hidden()).includes(body.path)) {
          return sendJson(res, 400, { error: "Not a hidden repo." });
        }
        await deps.services.unhide(body.path);
        deps.onReposChanged();
        return sendJson(res, 200, { ok: true });
      }

      const asset = method === "GET" ? deps.assets[path] : undefined;
      if (method !== "GET") return sendJson(res, 405, { error: "Use GET." });
      if (!asset) return sendJson(res, 404, { error: "Not found." });
      return send(res, 200, asset.type, asset.body);
    } catch (err) {
      sendJson(res, 500, { error: messageOf(err) });
    }
  };
}
