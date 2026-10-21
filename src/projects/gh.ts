import { dirname } from "node:path";
import { defaultExec } from "../gas/clasp";
import type { Exec } from "../gas/types";

const GH_TIMEOUT_MS = 60_000;
/** A clone of a real repo can take minutes. */
const CLONE_TIMEOUT_MS = 10 * 60_000;

export type GhErrorCode = "gh-missing" | "gh-not-logged-in" | "gh-failed";

export class GhError extends Error {
  constructor(readonly code: GhErrorCode, message: string) {
    super(message);
  }
}

export interface GhRepo {
  name: string;
  description: string;
  isPrivate: boolean;
}

export interface NewRepo {
  owner: string;
  name: string;
  description: string;
  visibility: "private" | "public";
  /** The local folder, already a git repo with a commit; becomes the repo's source and is pushed. */
  dir: string;
}

export interface GhApi {
  /** The logged-in user's login. Fails when gh is missing or not logged in. */
  whoami(): Promise<string>;
  /** A git `credential.helper` value that signs in with gh's login, so plain `git push` works whenever gh does. */
  credentialHelper(): Promise<string>;
  /** Who can own a repo: the user's own login first, then their organizations. */
  listOwners(): Promise<string[]>;
  listRepos(owner: string): Promise<GhRepo[]>;
  repoExists(owner: string, name: string): Promise<boolean>;
  createRepo(repo: NewRepo): Promise<void>;
  cloneRepo(owner: string, name: string, dir: string): Promise<void>;
}

let cachedPath: string | null = null;
export function resetGhLookup(): void {
  cachedPath = null;
}

/** Obsidian does not inherit the shell PATH, so ask a login shell where gh is (once). */
export async function resolveGh(configured: string, exec: Exec = defaultExec): Promise<string | null> {
  if (configured.trim()) return configured.trim();
  if (cachedPath) return cachedPath;
  try {
    const { stdout } = await exec(process.env.SHELL || "/bin/zsh", ["-lc", "command -v gh"], { timeout: 5000 });
    const path = stdout.trim().split("\n").pop()?.trim() ?? "";
    if (path) cachedPath = path;
    return path || null;
  } catch {
    return null;
  }
}

export function createGh(getConfiguredPath: () => string, exec: Exec = defaultExec): GhApi {
  async function run(args: string[], cwd?: string, timeout: number = GH_TIMEOUT_MS): Promise<string> {
    const bin = await resolveGh(getConfiguredPath(), exec);
    if (!bin) throw new GhError("gh-missing", "gh not found. Install the GitHub CLI, or set its path in plugin settings.");
    try {
      const { stdout } = await exec(bin, args, {
        cwd,
        timeout,
        // gh shells out to git, so its folder goes on PATH; prompts off so it can never hang waiting for input.
        env: { ...process.env, PATH: `${dirname(bin)}:${process.env.PATH ?? ""}`, GH_PROMPT_DISABLED: "1" },
      });
      return stdout;
    } catch (err) {
      const e = err as { stderr?: string; message: string };
      const text = (e.stderr || e.message).trim();
      if (/gh auth login|not logged in|authentication required|HTTP 401/i.test(text)) {
        throw new GhError("gh-not-logged-in", "gh is not logged in. Run `gh auth login` in a terminal.");
      }
      throw new GhError("gh-failed", text.split("\n")[0] || "gh failed");
    }
  }

  async function whoami(): Promise<string> {
    return (await run(["api", "user", "--jq", ".login"])).trim();
  }

  return {
    whoami,
    async credentialHelper() {
      const bin = await resolveGh(getConfiguredPath(), exec);
      if (!bin) throw new GhError("gh-missing", "gh not found. Install the GitHub CLI, or set its path in plugin settings.");
      return `!'${bin.replace(/'/g, "'\\''")}' auth git-credential`;
    },
    async listOwners() {
      const login = await whoami();
      const orgs = (await run(["api", "user/orgs", "--paginate", "--jq", ".[].login"]))
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      return [login, ...orgs];
    },
    async listRepos(owner) {
      const raw = JSON.parse(await run(["repo", "list", owner, "--limit", "200", "--json", "name,description,isPrivate"])) as {
        name: string;
        description: string | null;
        isPrivate: boolean;
      }[];
      return raw.map((r) => ({ name: r.name, description: r.description ?? "", isPrivate: r.isPrivate }));
    },
    async repoExists(owner, name) {
      try {
        await run(["repo", "view", `${owner}/${name}`, "--json", "name"]);
        return true;
      } catch (err) {
        if (err instanceof GhError && err.code === "gh-failed" && /could not resolve|not found/i.test(err.message)) return false;
        throw err;
      }
    },
    async createRepo({ owner, name, description, visibility, dir }) {
      await run(
        [
          "repo", "create", `${owner}/${name}`,
          visibility === "private" ? "--private" : "--public",
          "--description", description,
          "--source", ".", "--remote", "origin", "--push",
        ],
        dir
      );
    },
    async cloneRepo(owner, name, dir) {
      await run(["repo", "clone", `${owner}/${name}`, dir], undefined, CLONE_TIMEOUT_MS);
    },
  };
}
