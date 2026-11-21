import { readFile, rename, writeFile } from "node:fs/promises";
import type { GasCache } from "../gas/types";

/** What the server keeps in data.json. Anything else in the file is left as it was. */
export interface StoredSettings {
  githubToken: string;
  hiddenRepos: string[];
  claspPath: string;
  ghPath: string;
  glabPath: string;
  gasCache: GasCache;
  /** Repo path -> the branch merging is measured against, when the user picked one. */
  trunkOf: Record<string, string>;
}

export interface SettingsStore {
  read(): Promise<StoredSettings>;
  /** Reads, applies `change`, writes. Calls queue, so overlapping updates all land. Refuses to overwrite a file it cannot parse. */
  update(change: (current: StoredSettings) => StoredSettings): Promise<StoredSettings>;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

function clean(raw: Record<string, unknown>): StoredSettings {
  const trunkOf: Record<string, string> = {};
  if (raw.trunkOf && typeof raw.trunkOf === "object") {
    for (const [path, branch] of Object.entries(raw.trunkOf as Record<string, unknown>)) if (typeof branch === "string") trunkOf[path] = branch;
  }
  return {
    githubToken: str(raw.githubToken),
    hiddenRepos: Array.isArray(raw.hiddenRepos) ? raw.hiddenRepos.filter((p): p is string => typeof p === "string") : [],
    claspPath: str(raw.claspPath),
    ghPath: str(raw.ghPath),
    glabPath: str(raw.glabPath),
    gasCache: raw.gasCache && typeof raw.gasCache === "object" ? (raw.gasCache as GasCache) : {},
    trunkOf,
  };
}

async function load(file: string): Promise<Record<string, unknown>> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return {}; // no file yet
  }
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${file} is not a JSON object`);
  return parsed as Record<string, unknown>;
}

export function createSettingsStore(file: string): SettingsStore {
  let queue: Promise<unknown> = Promise.resolve();
  return {
    async read() {
      try {
        return clean(await load(file));
      } catch {
        return clean({});
      }
    },
    update(change) {
      const run = async (): Promise<StoredSettings> => {
        const raw = await load(file); // throws on a broken file, so it is never overwritten
        const next = change(clean(raw));
        const tmp = `${file}.tmp`;
        await writeFile(tmp, JSON.stringify({ ...raw, ...next }, null, 2) + "\n");
        await rename(tmp, file);
        return next;
      };
      const result = queue.then(run, run);
      queue = result.catch(() => undefined);
      return result;
    },
  };
}
