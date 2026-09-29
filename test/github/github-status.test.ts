// test/github/github-status.test.ts
import { describe, it, expect } from "vitest";
import { parseGithubResponse } from "../../src/github/github-status";

const HASH_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const HASH_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const HASH_C = "cccccccccccccccccccccccccccccccccccccccc".slice(0, 40);

describe("parseGithubResponse", () => {
  it("maps a SUCCESS rollup to passing", () => {
    const raw = {
      data: {
        repository: {
          [`commit_${HASH_A}`]: { statusCheckRollup: { state: "SUCCESS" } },
          pullRequests: { nodes: [] },
        },
      },
    };
    const result = parseGithubResponse(raw, [HASH_A]);
    expect(result[HASH_A].ciStatus).toBe("passing");
    expect(result[HASH_A].prNumber).toBeUndefined();
  });

  it("maps a FAILURE rollup to failing", () => {
    const raw = {
      data: {
        repository: {
          [`commit_${HASH_A}`]: { statusCheckRollup: { state: "FAILURE" } },
          pullRequests: { nodes: [] },
        },
      },
    };
    expect(parseGithubResponse(raw, [HASH_A])[HASH_A].ciStatus).toBe("failing");
  });

  it("maps an ERROR rollup to failing", () => {
    const raw = {
      data: {
        repository: {
          [`commit_${HASH_A}`]: { statusCheckRollup: { state: "ERROR" } },
          pullRequests: { nodes: [] },
        },
      },
    };
    expect(parseGithubResponse(raw, [HASH_A])[HASH_A].ciStatus).toBe("failing");
  });

  it("maps a PENDING rollup to running", () => {
    const raw = {
      data: {
        repository: {
          [`commit_${HASH_A}`]: { statusCheckRollup: { state: "PENDING" } },
          pullRequests: { nodes: [] },
        },
      },
    };
    expect(parseGithubResponse(raw, [HASH_A])[HASH_A].ciStatus).toBe("running");
  });

  it("maps an EXPECTED rollup to running", () => {
    const raw = {
      data: {
        repository: {
          [`commit_${HASH_A}`]: { statusCheckRollup: { state: "EXPECTED" } },
          pullRequests: { nodes: [] },
        },
      },
    };
    expect(parseGithubResponse(raw, [HASH_A])[HASH_A].ciStatus).toBe("running");
  });

  it("maps a null rollup (no CI configured, or an unpushed local commit) to 'none'", () => {
    const raw = {
      data: {
        repository: {
          [`commit_${HASH_A}`]: { statusCheckRollup: null },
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
          [`commit_${HASH_A}`]: { statusCheckRollup: null },
          [`commit_${HASH_B}`]: { statusCheckRollup: null },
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

  it("omits a commit hash entirely when the alias value itself is null (force-pushed away)", () => {
    const raw = {
      data: {
        repository: {
          [`commit_${HASH_C}`]: null,
          pullRequests: { nodes: [] },
        },
      },
    };
    const result = parseGithubResponse(raw, [HASH_C]);
    expect(result[HASH_C]).toBeUndefined();
  });

  it("throws when the response contains a GraphQL errors array", () => {
    const raw = { errors: [{ message: "Bad credentials" }] };
    expect(() => parseGithubResponse(raw, [HASH_A])).toThrow("Bad credentials");
  });
});
