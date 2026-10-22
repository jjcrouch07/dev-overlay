export interface GithubStatusMap {
  [commitHash: string]: {
    ciStatus: "passing" | "failing" | "running" | "none";
    prNumber?: number;
  };
}

export interface OpenPr {
  number: number;
  title: string;
  url: string;
  author: string;
  /** headRefName: the branch the PR comes from. */
  head: string;
  /** baseRefName: the branch it would merge into. */
  base: string;
  /** headRefOid: the commit at the PR's tip. */
  headHash: string;
  /** What goes before the number: `#` for a GitHub PR (the default), `!` for a GitLab merge request. */
  prefix?: "#" | "!";
  /** CI state when the source already knows it (GitLab); GitHub's comes from the status map by `headHash`. */
  ci?: "passing" | "failing" | "running" | "none";
}

interface RawPrNode {
  number?: number;
  title?: string;
  url?: string;
  headRefName?: string;
  baseRefName?: string;
  headRefOid?: string;
  isCrossRepository?: boolean;
  author?: { login?: string } | null;
}

interface RawRepositoryPayload {
  pullRequests?: { nodes: RawPrNode[] };
  [alias: string]:
    | { statusCheckRollup: { state: string } | null }
    | { nodes: RawPrNode[] }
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
    if (pr.headRefOid === undefined || pr.number === undefined) continue;
    if (result[pr.headRefOid]) {
      result[pr.headRefOid].prNumber = pr.number;
    }
  }

  return result;
}

/** The open, same-repository PRs in a GraphQL response. Nodes missing a branch name are dropped. */
export function parseOpenPrs(rawJson: unknown): OpenPr[] {
  const parsed = rawJson as { data?: { repository?: { pullRequests?: { nodes?: RawPrNode[] } } } };
  const nodes = parsed.data?.repository?.pullRequests?.nodes ?? [];
  const out: OpenPr[] = [];
  for (const n of nodes) {
    if (n.isCrossRepository) continue;
    if (!n.headRefName || !n.baseRefName || n.number === undefined || !n.headRefOid) continue;
    out.push({
      number: n.number,
      title: n.title ?? "",
      url: n.url ?? "",
      author: n.author?.login ?? "unknown",
      head: n.headRefName,
      base: n.baseRefName,
      headHash: n.headRefOid,
    });
  }
  return out;
}
