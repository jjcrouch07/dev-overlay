export interface Route {
  /** The repo whose page is open, or null for the list. */
  repo: string | null;
  /** A worktree of that repo to show, or null for the repo itself. */
  worktree: string | null;
}

/** "#follow" is the docked page: it shows whichever repo the focused cmux workspace is in. */
export function isFollowHash(hash: string): boolean {
  return hash === "#follow";
}

/** The address of a repo's page: "#repo=<path>" plus "&worktree=<path>" when it isn't the repo's own folder. */
export function repoHash(repo: string, worktree?: string | null): string {
  const base = `#repo=${encodeURIComponent(repo)}`;
  return worktree && worktree !== repo ? `${base}&worktree=${encodeURIComponent(worktree)}` : base;
}

export function parseRoute(hash: string): Route {
  const list: Route = { repo: null, worktree: null };
  const m = /^#repo=([^&]+)(?:&worktree=([^&]+))?$/.exec(hash);
  if (!m) return list;
  try {
    return { repo: decodeURIComponent(m[1]), worktree: m[2] ? decodeURIComponent(m[2]) : null };
  } catch {
    return list; // a mangled address shows the list rather than an error
  }
}

const FAST_MS = 15_000;
const MEDIUM_MS = 30_000;
const SLOW_MS = 60_000;

/**
 * How long to wait before the next refresh. Every refresh runs git over every repo, which costs battery, so
 * after several refreshes in a row that found nothing new it slows down. Any change, or coming back to the
 * pane, resets the count and the page is fast again.
 */
export function nextPollDelay(unchangedInARow: number): number {
  if (unchangedInARow < 3) return FAST_MS;
  if (unchangedInARow < 6) return MEDIUM_MS;
  return SLOW_MS;
}
