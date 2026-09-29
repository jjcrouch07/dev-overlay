import { parseGithubResponse, type GithubStatusMap } from "./github-status";

function buildQuery(owner: string, repo: string, commitHashes: string[]): string {
  const commitFields = commitHashes
    .map(
      (hash) =>
        `commit_${hash}: object(oid: "${hash}") { ... on Commit { checkSuites(last: 1) { nodes { status conclusion } } } }`
    )
    .join("\n    ");

  return `
    query {
      repository(owner: "${owner}", name: "${repo}") {
        ${commitFields}
        pullRequests(states: OPEN, first: 50) {
          nodes { number headRefOid }
        }
      }
    }
  `;
}

export async function fetchGithubStatus(
  owner: string,
  repo: string,
  commitHashes: string[],
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<GithubStatusMap> {
  const response = await fetchImpl("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query: buildQuery(owner, repo, commitHashes) }),
  });

  if (!response.ok) {
    throw new Error(`GitHub API responded ${response.status}`);
  }

  const rawJson = await response.json();
  return parseGithubResponse(rawJson, commitHashes);
}
