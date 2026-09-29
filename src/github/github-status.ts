export interface GithubStatusMap {
  [commitHash: string]: {
    ciStatus: "passing" | "failing" | "running" | "none";
    prNumber?: number;
  };
}

interface RawRepositoryPayload {
  pullRequests?: { nodes: { number: number; headRefOid: string }[] };
  [alias: string]:
    | { statusCheckRollup: { state: string } | null }
    | { nodes: { number: number; headRefOid: string }[] }
    | undefined;
}

function aliasFor(hash: string): string {
  return `commit_${hash}`;
}

function ciStatusFor(state: string | null): "passing" | "failing" | "running" | "none" {
  if (!state) return "none";
  if (state === "SUCCESS") return "passing";
  if (state === "FAILURE" || state === "ERROR") return "failing";
  if (state === "PENDING" || state === "EXPECTED") return "running";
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
    const commitPayload = repository[aliasFor(hash)] as { statusCheckRollup: { state: string } | null } | undefined;
    if (!commitPayload) continue;
    result[hash] = { ciStatus: ciStatusFor(commitPayload.statusCheckRollup?.state ?? null) };
  }

  const prNodes = repository.pullRequests?.nodes ?? [];
  for (const pr of prNodes) {
    if (result[pr.headRefOid]) {
      result[pr.headRefOid].prNumber = pr.number;
    }
  }

  return result;
}
