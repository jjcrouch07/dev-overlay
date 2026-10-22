// test/github/github-client.test.ts
import { describe, it, expect, vi } from "vitest";
import { fetchGithubStatus, fetchGithubData } from "../../src/github/github-client";

const HASH_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function mockFetch(body: unknown, ok = true) {
  return vi.fn().mockResolvedValue({
    ok,
    json: async () => body,
  });
}

describe("fetchGithubStatus", () => {
  it("POSTs to the GraphQL endpoint with an Authorization header from the token", async () => {
    const fetchImpl = mockFetch({ data: { repository: { pullRequests: { nodes: [] } } } });
    await fetchGithubStatus("acme", "widgets", [HASH_A], "tok_123", fetchImpl as unknown as typeof fetch);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://api.github.com/graphql");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("bearer tok_123");
  });

  it("aliases every input commit hash in the query", async () => {
    const HASH_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const fetchImpl = mockFetch({ data: { repository: { pullRequests: { nodes: [] } } } });
    await fetchGithubStatus("acme", "widgets", [HASH_A, HASH_B], "tok", fetchImpl as unknown as typeof fetch);

    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body.query).toContain(`commit_${HASH_A}: object(oid: "${HASH_A}")`);
    expect(body.query).toContain(`commit_${HASH_B}: object(oid: "${HASH_B}")`);
  });

  it("queries statusCheckRollup, not per-workflow checkSuites (a repo with multiple workflows must not show a false pass)", async () => {
    const fetchImpl = mockFetch({ data: { repository: { pullRequests: { nodes: [] } } } });
    await fetchGithubStatus("acme", "widgets", [HASH_A], "tok", fetchImpl as unknown as typeof fetch);

    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body.query).toContain("statusCheckRollup");
    expect(body.query).not.toContain("checkSuites");
  });

  it("passes an abort signal so a hung request cannot block the caller indefinitely", async () => {
    const fetchImpl = mockFetch({ data: { repository: { pullRequests: { nodes: [] } } } });
    await fetchGithubStatus("acme", "widgets", [HASH_A], "tok", fetchImpl as unknown as typeof fetch);

    const init = fetchImpl.mock.calls[0][1];
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("resolves a parsed GithubStatusMap on success", async () => {
    const fetchImpl = mockFetch({
      data: {
        repository: {
          [`commit_${HASH_A}`]: { statusCheckRollup: { state: "SUCCESS" } },
          pullRequests: { nodes: [] },
        },
      },
    });
    const result = await fetchGithubStatus("acme", "widgets", [HASH_A], "tok", fetchImpl as unknown as typeof fetch);
    expect(result[HASH_A].ciStatus).toBe("passing");
  });

  it("rejects when the HTTP response is not ok", async () => {
    const fetchImpl = mockFetch({}, false);
    await expect(
      fetchGithubStatus("acme", "widgets", [HASH_A], "bad-token", fetchImpl as unknown as typeof fetch)
    ).rejects.toThrow();
  });

  it("rejects when the GraphQL response contains an errors array", async () => {
    const fetchImpl = mockFetch({ errors: [{ message: "Bad credentials" }] });
    await expect(
      fetchGithubStatus("acme", "widgets", [HASH_A], "bad-token", fetchImpl as unknown as typeof fetch)
    ).rejects.toThrow("Bad credentials");
  });
});

describe("fetchGithubData", () => {
  it("asks for the fields an open PR marker needs", async () => {
    const fetchImpl = mockFetch({ data: { repository: { pullRequests: { nodes: [] } } } });
    await fetchGithubData("acme", "widgets", [HASH_A], "tok", fetchImpl as unknown as typeof fetch);
    const { query } = JSON.parse(fetchImpl.mock.calls[0][1].body);
    for (const field of ["title", "url", "headRefName", "baseRefName", "headRefOid", "isCrossRepository", "author { login }"]) {
      expect(query).toContain(field);
    }
  });

  it("returns the CI status map and the open PRs from one response", async () => {
    const fetchImpl = mockFetch({
      data: {
        repository: {
          [`commit_${HASH_A}`]: { statusCheckRollup: { state: "SUCCESS" } },
          pullRequests: {
            nodes: [
              { number: 7, title: "T", url: "u", headRefName: "feat", baseRefName: "main", headRefOid: HASH_A, isCrossRepository: false, author: { login: "pat" } },
            ],
          },
        },
      },
    });
    const { status, prs } = await fetchGithubData("acme", "widgets", [HASH_A], "tok", fetchImpl as unknown as typeof fetch);
    expect(status[HASH_A]).toEqual({ ciStatus: "passing", prNumber: 7 });
    expect(prs).toEqual([{ number: 7, title: "T", url: "u", author: "pat", head: "feat", base: "main", headHash: HASH_A }]);
  });

  it("rejects on an HTTP error like fetchGithubStatus does", async () => {
    await expect(fetchGithubData("a", "b", [HASH_A], "t", mockFetch({}, false) as unknown as typeof fetch)).rejects.toThrow();
  });
});
