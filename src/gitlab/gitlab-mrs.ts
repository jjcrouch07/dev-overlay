import { dirname } from "node:path";
import { defaultExec } from "../gas/clasp";
import type { Exec } from "../gas/types";
import type { OpenPr } from "../github/github-status";

const GLAB_TIMEOUT_MS = 20_000;
const LOOKUP_TIMEOUT_MS = 5_000;

interface RawMr {
  iid?: number;
  title?: string;
  web_url?: string;
  source_branch?: string;
  target_branch?: string;
  sha?: string;
  source_project_id?: number;
  target_project_id?: number;
  author?: { username?: string } | null;
  head_pipeline?: { status?: string } | null;
}

/** The project path ("group/sub/repo") of a gitlab.com origin url, or null for any other host. */
export function parseGitlabRemote(url: string): string | null {
  const text = url.trim();
  const web = /^[a-z+]+:\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(text); // https://host/path, ssh://git@host:22/path
  const scp = /^(?:[^@/]+@)?([^:/]+):(?!\/\/)(.+)$/.exec(text); // git@host:path
  const match = web ?? scp;
  if (!match || match[1].toLowerCase() !== "gitlab.com") return null;
  const path = match[2].replace(/\.git$/, "").replace(/\/+$/, "");
  return path.includes("/") ? path : null;
}

function ciOf(status: string | undefined): NonNullable<OpenPr["ci"]> {
  if (status === "success") return "passing";
  if (status === "failed") return "failing";
  if (status && ["running", "pending", "created", "preparing", "waiting_for_resource", "scheduled"].includes(status)) return "running";
  return "none";
}

/** Open merge requests inside the project, as OpenPr rows (`!` prefix). Forks and nodes missing a branch are dropped. */
export function parseGitlabMrs(raw: unknown): OpenPr[] {
  if (!Array.isArray(raw)) return [];
  const out: OpenPr[] = [];
  for (const n of raw as RawMr[]) {
    if (n.source_project_id !== undefined && n.target_project_id !== undefined && n.source_project_id !== n.target_project_id) continue;
    if (!n.source_branch || !n.target_branch || n.iid === undefined || !n.sha) continue;
    out.push({
      number: n.iid,
      title: n.title ?? "",
      url: n.web_url ?? "",
      author: n.author?.username ?? "unknown",
      head: n.source_branch,
      base: n.target_branch,
      headHash: n.sha,
      prefix: "!",
      ci: ciOf(n.head_pipeline?.status),
    });
  }
  return out;
}

let cachedPath: string | null = null;
export function resetGlabLookup(): void {
  cachedPath = null;
}

/** Obsidian does not inherit the shell PATH, so ask a login shell where glab is (once). */
async function resolveGlab(configured: string, exec: Exec): Promise<string | null> {
  if (configured.trim()) return configured.trim();
  if (cachedPath) return cachedPath;
  try {
    const { stdout } = await exec(process.env.SHELL || "/bin/zsh", ["-lc", "command -v glab"], { timeout: LOOKUP_TIMEOUT_MS });
    const path = stdout.trim().split("\n").pop()?.trim() ?? "";
    if (path) cachedPath = path;
    return path || null;
  } catch {
    return null;
  }
}

/**
 * The project's open merge requests, read with the user's own glab login (a GET, nothing is written).
 * Rejects when glab is missing or the call fails, so the caller can keep its last good list.
 */
export async function fetchGitlabMrs(projectPath: string, configuredGlab: string, exec: Exec = defaultExec): Promise<OpenPr[]> {
  const bin = await resolveGlab(configuredGlab, exec);
  if (!bin) throw new Error("glab not found. Install the GitLab CLI, or set its path in plugin settings.");
  let stdout: string;
  try {
    ({ stdout } = await exec(bin, ["api", `projects/${encodeURIComponent(projectPath)}/merge_requests?state=opened&per_page=50`], {
      timeout: GLAB_TIMEOUT_MS,
      env: { ...process.env, PATH: `${dirname(bin)}:${process.env.PATH ?? ""}`, NO_PROMPT: "1" },
    }));
  } catch (err) {
    const e = err as { stderr?: string; message: string };
    throw new Error(((e.stderr || e.message).trim().split("\n")[0]) || "glab failed");
  }
  return parseGitlabMrs(JSON.parse(stdout));
}
