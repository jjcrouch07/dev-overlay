export interface TimelineTick {
  ms: number;
  label: string;
  major: boolean;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// "Nice" step sizes, smallest first — the chosen step is the smallest one that keeps the tick
// count at or under targetCount, so the ruler shows roughly the same number of ticks regardless
// of how wide or narrow the visible range is.
const STEPS_MS = [
  SECOND, 5 * SECOND, 15 * SECOND, 30 * SECOND,
  MINUTE, 5 * MINUTE, 15 * MINUTE, 30 * MINUTE,
  HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR,
  DAY, 7 * DAY, 30 * DAY, 90 * DAY, 365 * DAY,
];

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function chooseStep(rangeMs: number, targetCount: number): number {
  for (const step of STEPS_MS) {
    if (rangeMs / step <= targetCount) return step;
  }
  return STEPS_MS[STEPS_MS.length - 1];
}

function dateKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function formatTickLabel(ms: number, step: number, showDate: boolean): string {
  const d = new Date(ms);
  if (step >= 30 * DAY) {
    return MONTH_NAMES[d.getMonth()];
  }
  if (step >= DAY) {
    return `${MONTH_NAMES[d.getMonth()]} ${d.getDate()}`;
  }
  let hours = d.getHours();
  const minutes = d.getMinutes();
  const ampm = hours >= 12 ? "pm" : "am";
  hours = hours % 12;
  if (hours === 0) hours = 12;
  const timeLabel = minutes === 0 ? `${hours}${ampm}` : `${hours}:${String(minutes).padStart(2, "0")}${ampm}`;
  // Below day granularity, a lone time like "3pm" loses all date context — zoomed in far enough,
  // every tick on the ruler reads as just times with no way to tell which day they belong to.
  // The first tick always carries the date, and any later tick that crosses into a new calendar
  // day carries it again, the same way a day boundary gets called out on a calendar app's axis.
  return showDate ? `${MONTH_NAMES[d.getMonth()]} ${d.getDate()}, ${timeLabel}` : timeLabel;
}

export function computeTimelineTicks(
  visibleStartMs: number,
  visibleEndMs: number,
  targetCount = 6
): TimelineTick[] {
  const rangeMs = visibleEndMs - visibleStartMs;
  if (rangeMs <= 0) return [];

  const step = chooseStep(rangeMs, targetCount);
  const firstTickMs = Math.ceil(visibleStartMs / step) * step;

  const ticks: TimelineTick[] = [];
  let index = 0;
  let lastDateKey: string | null = null;
  for (let ms = firstTickMs; ms <= visibleEndMs; ms += step) {
    const key = dateKey(new Date(ms));
    const showDate = step < DAY && key !== lastDateKey;
    if (showDate) lastDateKey = key;
    ticks.push({ ms, label: formatTickLabel(ms, step, showDate), major: index % 2 === 0 });
    index++;
  }
  return ticks;
}
