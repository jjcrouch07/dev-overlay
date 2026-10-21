import { describe, it, expect, vi, beforeEach } from "vitest";
import { createGh, resolveGh, resetGhLookup, GhError } from "../../src/projects/gh";
import type { Exec } from "../../src/gas/types";

type Call = { cmd: string; args: string[]; opts: { cwd?: string; timeout?: number; env?: Record<string, string> } };
function fakeExec(handler: (cmd: string, args: string[]) => string | Error) {
  const calls: Call[] = [];
  const exec = vi.fn(async (cmd: string, args: string[], opts: Call["opts"]) => {
    calls.push({ cmd, args, opts });
    const out = handler(cmd, args);
    if (out instanceof Error) throw out;
    return { stdout: out, stderr: "" };
  });
  return { exec: exec as unknown as Exec, calls };
}
const failure = (stderr: string) => Object.assign(new Error("exit 1"), { stderr });
const GH = "/opt/homebrew/bin/gh";

beforeEach(() => resetGhLookup());

describe("resolveGh", () => {
  it("uses the configured path without asking the shell", async () => {
    const { exec, calls } = fakeExec(() => "");
    expect(await resolveGh(`  ${GH} `, exec)).toBe(GH);
    expect(calls).toHaveLength(0);
  });
  it("asks a login shell once and caches the answer", async () => {
    const { exec, calls } = fakeExec(() => "/usr/local/bin/gh\n");
    expect(await resolveGh("", exec)).toBe("/usr/local/bin/gh");
    expect(await resolveGh("", exec)).toBe("/usr/local/bin/gh");
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual(["-lc", "command -v gh"]);
  });
  it("returns null when gh cannot be found", async () => {
    const { exec } = fakeExec(() => new Error("exit 1"));
    expect(await resolveGh("", exec)).toBeNull();
  });
});

describe("createGh", () => {
  it("whoami asks the API for the login, with gh's folder on PATH and prompts off", async () => {
    const { exec, calls } = fakeExec(() => "jjcrouch07\n");
    expect(await createGh(() => GH, exec).whoami()).toBe("jjcrouch07");
    expect(calls[0].cmd).toBe(GH);
    expect(calls[0].args).toEqual(["api", "user", "--jq", ".login"]);
    expect(calls[0].opts.env?.PATH.startsWith("/opt/homebrew/bin:")).toBe(true);
    expect(calls[0].opts.env?.GH_PROMPT_DISABLED).toBe("1");
  });

  it("listOwners is the user first, then their organizations", async () => {
    const { exec, calls } = fakeExec((_c, args) => (args[1] === "user" ? "me\n" : "acme\nschool\n"));
    expect(await createGh(() => GH, exec).listOwners()).toEqual(["me", "acme", "school"]);
    expect(calls[1].args).toEqual(["api", "user/orgs", "--paginate", "--jq", ".[].login"]);
  });

  it("listOwners with no organizations is just the user", async () => {
    const { exec } = fakeExec((_c, args) => (args[1] === "user" ? "me\n" : ""));
    expect(await createGh(() => GH, exec).listOwners()).toEqual(["me"]);
  });

  it("listRepos reads gh's JSON and fills a missing description", async () => {
    const json = JSON.stringify([
      { name: "site", description: "The site", isPrivate: true },
      { name: "api", description: null, isPrivate: false },
    ]);
    const { exec, calls } = fakeExec(() => json);
    expect(await createGh(() => GH, exec).listRepos("acme")).toEqual([
      { name: "site", description: "The site", isPrivate: true },
      { name: "api", description: "", isPrivate: false },
    ]);
    expect(calls[0].args).toEqual(["repo", "list", "acme", "--limit", "200", "--json", "name,description,isPrivate"]);
  });

  it("repoExists is true when the repo is there", async () => {
    const { exec, calls } = fakeExec(() => '{"name":"x"}');
    expect(await createGh(() => GH, exec).repoExists("acme", "x")).toBe(true);
    expect(calls[0].args).toEqual(["repo", "view", "acme/x", "--json", "name"]);
  });

  it("repoExists is false when GitHub cannot find it, and rethrows other failures", async () => {
    const missing = fakeExec(() => failure("GraphQL: Could not resolve to a Repository with the name 'acme/x'. (repository)"));
    expect(await createGh(() => GH, missing.exec).repoExists("acme", "x")).toBe(false);
    const broken = fakeExec(() => failure("HTTP 502: Bad Gateway"));
    await expect(createGh(() => GH, broken.exec).repoExists("acme", "x")).rejects.toMatchObject({ code: "gh-failed" });
  });

  it("createRepo passes the description as one argument and runs in the project folder", async () => {
    const { exec, calls } = fakeExec(() => "");
    const description = 'He said "hi" && ls';
    await createGh(() => GH, exec).createRepo({ owner: "acme", name: "proj", description, visibility: "private", dir: "/v/proj" });
    expect(calls[0].args).toEqual([
      "repo", "create", "acme/proj", "--private", "--description", description, "--source", ".", "--remote", "origin", "--push",
    ]);
    expect(calls[0].opts.cwd).toBe("/v/proj");
  });

  it("createRepo can make a public repo", async () => {
    const { exec, calls } = fakeExec(() => "");
    await createGh(() => GH, exec).createRepo({ owner: "me", name: "p", description: "d", visibility: "public", dir: "/v/p" });
    expect(calls[0].args).toContain("--public");
    expect(calls[0].args).not.toContain("--private");
  });

  it("cloneRepo clones owner/name into the folder", async () => {
    const { exec, calls } = fakeExec(() => "");
    await createGh(() => GH, exec).cloneRepo("acme", "site", "/v/site");
    expect(calls[0].args).toEqual(["repo", "clone", "acme/site", "/v/site"]);
  });

  it("throws gh-missing when gh cannot be found", async () => {
    const { exec } = fakeExec(() => new Error("exit 1"));
    await expect(createGh(() => "", exec).whoami()).rejects.toMatchObject({ code: "gh-missing" });
  });

  it("throws gh-not-logged-in with the command to run", async () => {
    const { exec } = fakeExec(() => failure("To get started with GitHub CLI, please run:  gh auth login"));
    const err = await createGh(() => GH, exec).whoami().catch((e) => e);
    expect(err).toBeInstanceOf(GhError);
    expect(err.code).toBe("gh-not-logged-in");
    expect(err.message).toContain("gh auth login");
  });

  it("reports the first line of gh's other errors", async () => {
    const { exec } = fakeExec(() => failure("boom\nmore detail"));
    await expect(createGh(() => GH, exec).whoami()).rejects.toMatchObject({ code: "gh-failed", message: "boom" });
  });

  it("credentialHelper is gh's git credential command, so plain git pushes use gh's login", async () => {
    const { exec } = fakeExec(() => "");
    expect(await createGh(() => GH, exec).credentialHelper()).toBe("!'/opt/homebrew/bin/gh' auth git-credential");
  });

  it("credentialHelper quotes a path with a space or a quote, and throws gh-missing when there is no gh", async () => {
    const { exec } = fakeExec(() => "");
    expect(await createGh(() => "/My Tools/it's/gh", exec).credentialHelper()).toBe("!'/My Tools/it'\\''s/gh' auth git-credential");
    const none = fakeExec(() => new Error("exit 1"));
    await expect(createGh(() => "", none.exec).credentialHelper()).rejects.toMatchObject({ code: "gh-missing" });
  });

  it("gives a clone far longer than the usual 60 seconds", async () => {
    const { exec, calls } = fakeExec(() => "");
    const gh = createGh(() => GH, exec);
    await gh.cloneRepo("acme", "site", "/v/site");
    await gh.whoami();
    expect(calls[0].opts.timeout).toBeGreaterThanOrEqual(600_000);
    expect(calls[1].opts.timeout).toBe(60_000);
  });
});
