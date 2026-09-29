// test/github/github-status.test.ts
import { describe, it, expect } from "vitest";
import { parseGithubResponse } from "../../src/github/github-status";

const HASH_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const HASH_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const HASH_C = "cccccccccccccccccccccccccccccccccccccccc".slice(0, 40);

describe("parseGithubResponse", () => {
  it("maps a passing check suite", () => {
    const raw = {
      data: {
        repository: {
          [`commit_${HASH_A}`]: { checkSuites: { nodes: [{ status: "COMPLETED", conclusion: "SUCCESS" }] } },
          pullRequests: { nodes: [] },
        },
      },
    };
    const result = parseGithubResponse(raw, [HASH_A]);
    expect(result[HASH_A].ciStatus).toBe("passing");
    expect(result[HASH_A].prNumber).toBeUndefined();
  });

  it("maps a failing check suite", () => {
    const raw = {
      data: {
        repository: {
          [`commit_${HASH_A}`]: { checkSuites: { nodes: [{ status: "COMPLETED", conclusion: "FAILURE" }] } },
          pullRequests: { nodes: [] },
        },
      },
    };
    expect(parseGithubResponse(raw, [HASH_A])[HASH_A].ciStatus).toBe("failing");
  });

  it("maps a running check suite", () => {
    const raw = {
      data: {
        repository: {
          [`commit_${HASH_A}`]: { checkSuites: { nodes: [{ status: "IN_PROGRESS", conclusion: null }] } },
          pullRequests: { nodes: [] },
        },
      },
    };
    expect(parseGithubResponse(raw, [HASH_A])[HASH_A].ciStatus).toBe("running");
  });

  it("maps a commit with no check suite at all to 'none'", () => {
    const raw = {
      data: {
        repository: {
          [`commit_${HASH_A}`]: { checkSuites: { nodes: [] } },
          pullRequests: { nodes: [] },
        },
      },
    };
    expect(parseGithubResponse(raw, [HASH_A])[HASH_A].ciStatus).toBe("none");
  });

  it("maps multiple open PRs to their distinct head commits (stacked PRs)", () => {
    const raw = {
      data: {
        repository: {
          [`commit_${HASH_A}`]: { checkSuites: { nodes: [] } },
          [`commit_${HASH_B}`]: { checkSuites: { nodes: [] } },
          pullRequests: {
            nodes: [
              { number: 10, headRefOid: HASH_A },
              { number: 11, headRefOid: HASH_B },
            ],
          },
        },
      },
    };
    const result = parseGithubResponse(raw, [HASH_A, HASH_B]);
    expect(result[HASH_A].prNumber).toBe(10);
    expect(result[HASH_B].prNumber).toBe(11);
  });

  it("omits a commit hash entirely when the GraphQL alias is missing from the response", () => {
    const raw = { data: { repository: { pullRequests: { nodes: [] } } } };
    const result = parseGithubResponse(raw, [HASH_C]);
    expect(result[HASH_C]).toBeUndefined();
  });

  it("throws when the response contains a GraphQL errors array", () => {
    const raw = { errors: [{ message: "Bad credentials" }] };
    expect(() => parseGithubResponse(raw, [HASH_A])).toThrow("Bad credentials");
  });
});
