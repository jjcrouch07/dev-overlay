/** A half-open time window [startMs, endMs). */
export interface WeekWindow {
  startMs: number;
  endMs: number;
}

/** The local calendar day containing `ms`, midnight to midnight. */
export function dayRangeFor(ms: number): WeekWindow {
  const d = new Date(ms);
  return {
    startMs: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(),
    endMs: new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(),
  };
}

/** The local Monday-to-Monday calendar week containing `ms`. */
export function weekRangeFor(ms: number): WeekWindow {
  const d = new Date(ms);
  const sinceMonday = (d.getDay() + 6) % 7;
  // Built from calendar fields, not +7*DAY_MS, so a daylight-saving change inside the week doesn't skew the edges.
  return {
    startMs: new Date(d.getFullYear(), d.getMonth(), d.getDate() - sinceMonday).getTime(),
    endMs: new Date(d.getFullYear(), d.getMonth(), d.getDate() - sinceMonday + 7).getTime(),
  };
}

/** The week of the newest commit, or null when there are no commits. */
export function lastCommitWeek(commitTimesMs: number[]): WeekWindow | null {
  if (commitTimesMs.length === 0) return null;
  return weekRangeFor(Math.max(...commitTimesMs));
}

/** This week if it holds a commit, else the week of the newest commit, else null (no commits: show everything). */
export function defaultWeek(commitTimesMs: number[], nowMs: number): WeekWindow | null {
  const thisWeek = weekRangeFor(nowMs);
  if (commitTimesMs.some((t) => t >= thisWeek.startMs && t < thisWeek.endMs)) return thisWeek;
  return lastCommitWeek(commitTimesMs);
}
