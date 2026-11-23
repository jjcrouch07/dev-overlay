import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { createHandler, type Asset } from "./app";
import { listRepos } from "../scanner/repo-scanner";
import { scanRepos } from "../scanner/scan-repos";
import { filterHidden } from "../hidden-repos";
import { startClaudeCode } from "../actions/claude-launcher";
import { loadRepoDetail } from "../scanner/repo-detail-data";
import { readFileForViewer, readFullTextForCopy } from "../scanner/file-content";
import { getCommitFiles } from "../scanner/git-log";
import { readFocusedCwd } from "./focus";
import { createSettingsStore } from "./settings-store";
import { createRepoServices } from "./repo-services";
import type { RepoSummary } from "../types";

const execFileAsync = promisify(execFile);

const DEFAULT_PORT = 47321;
const CMUX_BIN = process.env.CMUX_BIN ?? "/Applications/cmux.app/Contents/Resources/bin/cmux";
const SCAN_CACHE_MS = 5_000;
/** A repo page loaded this recently is served again as is (switching back and forth, two tabs, the 15s poll). */
const DETAIL_CACHE_MS = 3_000;

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function loadAssets(dir: string): Promise<Record<string, Asset>> {
  const text = (name: string): Promise<string> => readFile(join(dir, name), "utf8");
  return {
    "/": { type: "text/html; charset=utf-8", body: await text("index.html") },
    "/index.html": { type: "text/html; charset=utf-8", body: await text("index.html") },
    "/app.js": { type: "text/javascript; charset=utf-8", body: await text("app.js") },
    "/styles.css": { type: "text/css; charset=utf-8", body: await text("styles.css") },
  };
}

async function main(): Promise<void> {
  const root = argValue("--root") ?? process.env.CODING_VAULT ?? join(homedir(), "dev", "Coding");
  const port = Number(argValue("--port") ?? process.env.PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Bad port: ${port}`);

  // Built next to this file: dist/server.cjs and dist/web/.
  const assets = await loadAssets(join(__dirname, "web"));

  // Next to dist/, never committed: hidden repos, each repo's chosen trunk, tokens and the Apps Script cache.
  const store = createSettingsStore(join(__dirname, "..", "data.json"));
  const services = createRepoServices({ store, root });

  let cache: { at: number; repos: Promise<RepoSummary[]> } | null = null;
  const getRepos = (): Promise<RepoSummary[]> => {
    // One scan serves every tab that asks within a few seconds.
    if (!cache || Date.now() - cache.at > SCAN_CACHE_MS) {
      const repos = (async () => {
        const { hiddenRepos } = await store.read();
        return scanRepos(filterHidden(await listRepos(root), hiddenRepos));
      })();
      cache = { at: Date.now(), repos };
      repos.catch(() => {
        cache = null; // don't keep a failure
      });
    }
    return cache.repos;
  };

  const detailCache = new Map<string, { at: number; detail: ReturnType<typeof loadRepoDetail> }>();
  let pushedFocus: { cwd: string | null } | null = null;

  const server = createServer(
    createHandler({
      getRepos,
      startClaude: (path) => startClaudeCode(path, execFileAsync),
      getRepoDetail: async (repo, worktreePath, opts) => {
        const chosenTrunk = (await store.read()).trunkOf[repo.path];
        const key = `${repo.path}\n${worktreePath}\n${chosenTrunk ?? ""}`;
        const hit = detailCache.get(key);
        if (hit && !opts?.fresh && Date.now() - hit.at < DETAIL_CACHE_MS) return hit.detail; // also joins a load already in flight
        const detail = loadRepoDetail({ repoName: repo.name, repoPath: repo.path, worktreePath, chosenTrunk, withTrunkPicker: true });
        detailCache.set(key, { at: Date.now(), detail });
        detail.catch(() => {
          if (detailCache.get(key)?.detail === detail) detailCache.delete(key); // don't keep a failure
        });
        if (detailCache.size > 64) detailCache.delete(detailCache.keys().next().value as string);
        return detail;
      },
      services,
      onReposChanged: () => {
        cache = null;
        detailCache.clear();
      },
      // A folder pushed by a cmux automation rule wins. Until one arrives, ask cmux directly, which only works
      // when this server was started from inside cmux (cmux refuses everything else).
      getFocusedCwd: async () => (pushedFocus ? pushedFocus.cwd : readFocusedCwd(execFileAsync, CMUX_BIN)),
      setFocusedCwd: (cwd) => {
        pushedFocus = { cwd };
      },
      readFile: readFileForViewer,
      readFullText: readFullTextForCopy,
      getCommitFiles,
      assets,
      allowedHosts: () => [`127.0.0.1:${port}`, `localhost:${port}`],
    })
  );
  // Loopback only: nothing else on the network can reach it.
  server.listen(port, "127.0.0.1", () => {
    console.log(`Coding Dashboard: http://127.0.0.1:${port}  (scanning ${root})`);
  });
  server.on("error", (err) => {
    console.error(`Couldn't start the server: ${err.message}`);
    process.exit(1);
  });
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
