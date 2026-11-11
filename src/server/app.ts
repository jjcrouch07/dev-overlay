import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import type { RepoSummary } from "../types";

export interface Asset {
  type: string;
  body: string | Buffer;
}

export interface ServerDeps {
  getRepos(): Promise<RepoSummary[]>;
  /** Starts Claude Code in a folder. Only ever called with a path from getRepos(). */
  startClaude(path: string): Promise<void>;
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

      const path = (req.url ?? "/").split("?")[0];
      const method = req.method ?? "GET";

      if (path === "/api/repos") {
        if (method !== "GET") return sendJson(res, 405, { error: "Use GET." });
        return sendJson(res, 200, { repos: await deps.getRepos() });
      }

      if (path === "/api/start-claude") {
        if (method !== "POST") return sendJson(res, 405, { error: "Use POST." });
        if (req.headers["x-coding-dashboard"] !== "1") return sendJson(res, 403, { error: "Missing header." });
        const origin = req.headers.origin;
        if (origin !== undefined && !deps.allowedHosts().some((h) => origin === `http://${h}`)) {
          return sendJson(res, 403, { error: "Wrong origin." });
        }
        const { text, tooBig } = await readBody(req);
        if (tooBig) return sendJson(res, 413, { error: "Request too large." });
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

      const asset = method === "GET" ? deps.assets[path] : undefined;
      if (method !== "GET") return sendJson(res, 405, { error: "Use GET." });
      if (!asset) return sendJson(res, 404, { error: "Not found." });
      return send(res, 200, asset.type, asset.body);
    } catch (err) {
      sendJson(res, 500, { error: messageOf(err) });
    }
  };
}
