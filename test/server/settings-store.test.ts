import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSettingsStore } from "../../src/server/settings-store";

let dir: string;
let file: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dev-overlay-settings-"));
  file = join(dir, "data.json");
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("settings store", () => {
  it("reads defaults when the file is missing", async () => {
    const s = createSettingsStore(file);
    expect(await s.read()).toMatchObject({ hiddenRepos: [], trunkOf: {}, githubToken: "", gasCache: {} });
  });

  it("keeps keys it does not know about when it writes", async () => {
    await writeFile(file, JSON.stringify({ pollIntervalMs: 9, hiddenRepos: ["/a"], other: { keep: true } }));
    const s = createSettingsStore(file);
    await s.update((c) => ({ ...c, hiddenRepos: [...c.hiddenRepos, "/b"] }));
    const raw = JSON.parse(await readFile(file, "utf8"));
    expect(raw.hiddenRepos).toEqual(["/a", "/b"]);
    expect(raw.other).toEqual({ keep: true });
    expect(raw.pollIntervalMs).toBe(9);
  });

  it("serialises overlapping updates so none is lost", async () => {
    const s = createSettingsStore(file);
    await Promise.all(["/a", "/b", "/c", "/d"].map((p) => s.update((c) => ({ ...c, hiddenRepos: [...c.hiddenRepos, p] }))));
    expect((await s.read()).hiddenRepos.sort()).toEqual(["/a", "/b", "/c", "/d"]);
  });

  it("ignores wrongly typed values", async () => {
    await writeFile(file, JSON.stringify({ hiddenRepos: "nope", trunkOf: { "/x": 5, "/y": "dev" }, githubToken: 3 }));
    const c = await createSettingsStore(file).read();
    expect(c.hiddenRepos).toEqual([]);
    expect(c.trunkOf).toEqual({ "/y": "dev" });
    expect(c.githubToken).toBe("");
  });

  it("does not replace a file it cannot parse", async () => {
    await writeFile(file, "{ not json");
    const s = createSettingsStore(file);
    await expect(s.update((c) => c)).rejects.toThrow();
    expect(await readFile(file, "utf8")).toBe("{ not json");
  });
});
