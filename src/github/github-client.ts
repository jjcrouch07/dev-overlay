import { parseGithubResponse, parseOpenPrs, type GithubStatusMap, type OpenPr } from "./github-status";

const REQUEST_TIMEOUT_MS = 8_000;

// AbortSignal.timeout() isn't available on happy-dom's AbortSignal global
// (the test environment), though it exists in Node/Electron — building the
// signal from primitives works everywhere.
function timeoutSignal(ms: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

function buildQuery(owner: string, repo: string, commitHashes: string[]): string {
  const commitFields = commitHashes
    .map(
      (hash) => `commit_${hash}: object(oid: "${hash}") { ... on Commit { statusCheckRollup { state } } }`
    )
    .join("\n    ");

  return `
    query {
      repository(owner: "${owner}", name: "${repo}") {
        ${commitFields}
        pullRequests(states: OPEN, first: 50) {
          nodes { number title url headRefName baseRefName headRefOid isCrossRepository author { login } }
        }
      }
    }
  `;
}

export interface GithubData {
  status: GithubStatusMap;
  prs: OpenPr[];
}

export async function fetchGithubData(
  owner: string,
  repo: string,
  commitHashes: string[],
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<GithubData> {
  const response = await fetchImpl("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query: buildQuery(owner, repo, commitHashes) }),
    signal: timeoutSignal(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`GitHub API responded ${response.status}`);
  }

  const rawJson = await response.json();
  return { status: parseGithubResponse(rawJson, commitHashes), prs: parseOpenPrs(rawJson) };
}

export async function fetchGithubStatus(
  owner: string,
  repo: string,
  commitHashes: string[],
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<GithubStatusMap> {
  return (await fetchGithubData(owner, repo, commitHashes, token, fetchImpl)).status;
}
