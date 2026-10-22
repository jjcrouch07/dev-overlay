export interface ManualRefreshDeps {
  /** Fetches origin, ignoring the 5-minute timer. Resolves false when origin can't be reached. */
  fetchOrigin: () => Promise<boolean>;
  /** Re-reads the repo and redraws if anything changed. */
  refresh: () => Promise<void>;
}

/**
 * What the Refresh button runs: fetch origin, then re-read the repo. A failed fetch (offline, login
 * needed) still refreshes the local view. A second call while one is running is ignored.
 */
export function createManualRefresh(deps: ManualRefreshDeps): () => Promise<void> {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try {
      await deps.fetchOrigin();
      await deps.refresh();
    } finally {
      running = false;
    }
  };
}
