import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ClaspApi, Exec, GasDeployment, GasProject } from "./types";

const execFileAsync = promisify(execFile);
const CLASP_TIMEOUT_MS = 60_000;

export class GasError extends Error {
  constructor(readonly code: "clasp-missing" | "clasp-failed", message: string) {
    super(message);
  }
}

export const defaultExec: Exec = (cmd, args, opts) => execFileAsync(cmd, args, { maxBuffer: 16 * 1024 * 1024, ...opts });

/** `- <id> @<N|HEAD>[ - <description>]` lines of `clasp deployments`. */
export function parseDeployments(stdout: string): GasDeployment[] {
  const out: GasDeployment[] = [];
  for (const line of stdout.split("\n")) {
    const m = line.match(/^-\s+(\S+)\s+@(HEAD|\d+)(?:\s+-\s+(.*))?\s*$/);
    if (m) out.push({ id: m[1], ver: m[2], description: (m[3] ?? "").trim() });
  }
  return out;
}

let cachedPath: string | null = null;
export function resetClaspLookup(): void {
  cachedPath = null;
}

/** Obsidian does not inherit the shell PATH, so ask a login shell where clasp is (once). */
export async function resolveClasp(configured: string, exec: Exec = defaultExec): Promise<string | null> {
  if (configured.trim()) return configured.trim();
  if (cachedPath) return cachedPath;
  try {
    const { stdout } = await exec(process.env.SHELL || "/bin/zsh", ["-lc", "command -v clasp"], { timeout: 5000 });
    const path = stdout.trim().split("\n").pop()?.trim() ?? "";
    if (path) cachedPath = path;
    return path || null;
  } catch {
    return null;
  }
}

export function createClasp(getConfiguredPath: () => string, exec: Exec = defaultExec): ClaspApi {
  async function run(args: string[], cwd: string): Promise<string> {
    const bin = await resolveClasp(getConfiguredPath(), exec);
    if (!bin) throw new GasError("clasp-missing", "clasp not found. Set its path in plugin settings.");
    try {
      // clasp is a node script; put its folder (where node lives under nvm) first on PATH.
      const { stdout } = await exec(bin, args, {
        cwd,
        timeout: CLASP_TIMEOUT_MS,
        env: { ...process.env, PATH: `${dirname(bin)}:${process.env.PATH ?? ""}` },
      });
      return stdout;
    } catch (err) {
      const e = err as { stderr?: string; message: string };
      throw new GasError("clasp-failed", (e.stderr || e.message).trim().split("\n")[0] || "clasp failed");
    }
  }

  return {
    async listDeployments(p: GasProject) {
      return parseDeployments(await run(["deployments"], p.dir));
    },
    async pullVersion(p: GasProject, ver: string) {
      const dir = await mkdtemp(join(tmpdir(), "coding-dashboard-gas-"));
      const cleanup = (): Promise<void> => rm(dir, { recursive: true, force: true });
      try {
        const cfg = JSON.parse(await readFile(join(p.dir, ".clasp.json"), "utf8")) as Record<string, unknown>;
        await writeFile(join(dir, ".clasp.json"), JSON.stringify({ ...cfg, rootDir: "" }));
        await run(ver === "HEAD" ? ["pull"] : ["pull", "--versionNumber", ver], dir);
        return { dir, cleanup };
      } catch (err) {
        await cleanup();
        throw err;
      }
    },
    async createProject(dir: string, title: string) {
      await mkdir(dir, { recursive: true });
      await run(["create", "--type", "standalone", "--title", title], dir);
    },
  };
}
