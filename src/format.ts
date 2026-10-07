const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTH = 30 * DAY;
const YEAR = 365 * DAY;

export function formatRelativeTime(isoDate: string, now: number = Date.now()): string {
  if (!isoDate) return "";
  const then = new Date(isoDate).getTime();
  if (Number.isNaN(then)) return "";
  const diffMs = now - then;

  if (diffMs < MINUTE) return "just now";
  if (diffMs < HOUR) return `${Math.round(diffMs / MINUTE)}m ago`;
  if (diffMs < DAY) return `${Math.round(diffMs / HOUR)}h ago`;
  if (diffMs < MONTH) return `${Math.round(diffMs / DAY)}d ago`;
  if (diffMs < YEAR) return `${Math.round(diffMs / MONTH)}mo ago`;
  return `${Math.round(diffMs / YEAR)}y ago`;
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatCommitDate(isoDate: string): string {
  if (!isoDate) return "";
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return "";
  return `${MONTH_NAMES[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

/** "Aug 29": the month and day, for places where the year is clear from the rest of the page. */
export function formatShortDate(isoDate: string): string {
  if (!isoDate) return "";
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return "";
  return `${MONTH_NAMES[d.getMonth()]} ${d.getDate()}`;
}

export function shortHash(hash: string): string {
  return hash.slice(0, 7);
}

export function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1)}…`;
}
