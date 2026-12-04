import { describe, it, expect, vi } from "vitest";
import { parseGitlabRemote, parseGitlabMrs, fetchGitlabMrs, resetGlabLookup } from "../../src/gitlab/gitlab-mrs";

const mr = (over: Record<string, unknown> = {}) => ({
  iid: 6,
  title: "refactor: split user_input.c and main.c into modules",
  web_url: "https://gitlab.com/pcci/cs351/team04/task-tracking-application/-/merge_requests/6",
  source_branch: "refactor/caleb-breakdown-v3",
  target_branch: "User_Input",
  sha: "8042b80" + "0".repeat(33),
  source_project_id: 1,
  target_project_id: 1,
  author: { username: "jordan.example" },
  head_pipeline: null,
  ...over,
});

describe("parseGitlabRemote", () => {
  it("reads the project path from an https url, with or without .git", () => {
    expect(parseGitlabRemote("https://gitlab.com/pcci/cs351/team04/task-tracking-application.git")).toBe("pcci/cs351/team04/task-tracking-application");
    expect(parseGitlabRemote("https://gitlab.com/me/repo")).toBe("me/repo");
    expect(parseGitlabRemote("https://me@gitlab.com/me/repo.git")).toBe("me/repo");
  });
  it("reads it from an scp-style and ssh:// url", () => {
    expect(parseGitlabRemote("git@gitlab.com:pcci/cs351/app.git")).toBe("pcci/cs351/app");
    expect(parseGitlabRemote("ssh://git@gitlab.com/me/repo.git")).toBe("me/repo");
  });
  it("is null for other hosts and for garbage", () => {
    expect(parseGitlabRemote("https://github.com/me/repo.git")).toBeNull();
    expect(parseGitlabRemote("")).toBeNull();
    expect(parseGitlabRemote("https://gitlab.com/")).toBeNull();
  });
});

describe("parseGitlabMrs", () => {
  it("maps a merge request to an OpenPr with the ! prefix", () => {
    expect(parseGitlabMrs([mr()])).toEqual([
      {
        number: 6,
        title: "refactor: split user_input.c and main.c into modules",
        url: "https://gitlab.com/pcci/cs351/team04/task-tracking-application/-/merge_requests/6",
        author: "jordan.example",
        head: "refactor/caleb-breakdown-v3",
        base: "User_Input",
        headHash: "8042b80" + "0".repeat(33),
        prefix: "!",
        ci: "none",
      },
    ]);
  });
  it("maps the head pipeline status to a CI state", () => {
    const ci = (status: string | null) => parseGitlabMrs([mr({ head_pipeline: status ? { status } : null })])[0].ci;
    expect(ci("success")).toBe("passing");
    expect(ci("failed")).toBe("failing");
    expect(ci("running")).toBe("running");
    expect(ci("pending")).toBe("running");
    expect(ci("canceled")).toBe("none");
    expect(ci(null)).toBe("none");
  });
  it("skips merge requests from forks and nodes missing a branch", () => {
    expect(parseGitlabMrs([mr({ source_project_id: 2 })])).toEqual([]);
    expect(parseGitlabMrs([mr({ source_branch: "" }), mr({ target_branch: undefined })])).toEqual([]);
  });
  it("says unknown when there is no author, and returns [] for a non-array", () => {
    expect(parseGitlabMrs([mr({ author: null })])[0].author).toBe("unknown");
    expect(parseGitlabMrs({ message: "401" })).toEqual([]);
  });
});

describe("fetchGitlabMrs", () => {
  it("asks glab for the opened merge requests of the url-encoded project, read-only", async () => {
    resetGlabLookup();
    const exec = vi.fn().mockResolvedValue({ stdout: JSON.stringify([mr()]), stderr: "" });
    const out = await fetchGitlabMrs("pcci/cs351/app", "/opt/homebrew/bin/glab", exec);
    expect(exec).toHaveBeenCalledTimes(1);
    const [bin, args] = exec.mock.calls[0];
    expect(bin).toBe("/opt/homebrew/bin/glab");
    expect(args).toEqual(["api", "projects/pcci%2Fcs351%2Fapp/merge_requests?state=opened&per_page=50"]);
    expect(out).toHaveLength(1);
  });
  it("finds glab in a login shell when no path is set", async () => {
    resetGlabLookup();
    const exec = vi
      .fn()
      .mockResolvedValueOnce({ stdout: "/opt/homebrew/bin/glab\n", stderr: "" })
      .mockResolvedValueOnce({ stdout: "[]", stderr: "" });
    await fetchGitlabMrs("a/b", "", exec);
    expect(exec.mock.calls[0][1]).toEqual(["-lc", "command -v glab"]);
    expect(exec.mock.calls[1][0]).toBe("/opt/homebrew/bin/glab");
  });
  it("rejects when glab is missing", async () => {
    resetGlabLookup();
    const exec = vi.fn().mockRejectedValue(new Error("nope"));
    await expect(fetchGitlabMrs("a/b", "", exec)).rejects.toThrow(/glab/);
  });
  it("rejects when glab fails, so the caller keeps its last good list", async () => {
    resetGlabLookup();
    const exec = vi.fn().mockRejectedValue(Object.assign(new Error("x"), { stderr: "HTTP 401" }));
    await expect(fetchGitlabMrs("a/b", "/x/glab", exec)).rejects.toThrow(/401/);
  });
});
