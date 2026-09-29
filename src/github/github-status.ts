export interface GithubStatusMap {
  [commitHash: string]: {
    ciStatus: "passing" | "failing" | "running" | "none";
    prNumber?: number;
  };
}

interface CheckSuiteNode {
  status: string;
  conclusion: string | null;
}

interface RawRepositoryPayload {
  pullRequests?: { nodes: { number: number; headRefOid: string }[] };
  [alias: string]:
    | { checkSuites: { nodes: CheckSuiteNode[] } }
    | { nodes: { number: number; headRefOid: string }[] }
    | undefined;
}

function aliasFor(hash: string): string {
  return `commit_${hash}`;
}

function ciStatusFor(nodes: CheckSuiteNode[]): "passing" | "failing" | "running" | "none" {
  if (nodes.length === 0) return "none";
  const suite = nodes[0];
  if (suite.status === "IN_PROGRESS" || suite.status === "QUEUED") return "running";
  if (suite.conclusion === "SUCCESS") return "passing";
  if (suite.conclusion === "FAILURE" || suite.conclusion === "ERROR" || suite.conclusion === "TIMED_OUT") {
    return "failing";
  }
  return "none";
}

export function parseGithubResponse(rawJson: unknown, commitHashes: string[]): GithubStatusMap {
  const parsed = rawJson as { data?: { repository?: RawRepositoryPayload }; errors?: { message: string }[] };
  if (parsed.errors && parsed.errors.length > 0) {
    throw new Error(parsed.errors[0].message);
  }

  const repository = parsed.data?.repository;
  const result: GithubStatusMap = {};
  if (!repository) return result;

  for (const hash of commitHashes) {
    const commitPayload = repository[aliasFor(hash)] as { checkSuites: { nodes: CheckSuiteNode[] } } | undefined;
    if (!commitPayload) continue;
    result[hash] = { ciStatus: ciStatusFor(commitPayload.checkSuites.nodes) };
  }

  const prNodes = repository.pullRequests?.nodes ?? [];
  for (const pr of prNodes) {
    if (result[pr.headRefOid]) {
      result[pr.headRefOid].prNumber = pr.number;
    }
  }

  return result;
}
