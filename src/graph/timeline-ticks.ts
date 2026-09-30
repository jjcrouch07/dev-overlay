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

function formatTickLabel(ms: number, step: number): string {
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
  return minutes === 0 ? `${hours}${ampm}` : `${hours}:${String(minutes).padStart(2, "0")}${ampm}`;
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
  for (let ms = firstTickMs; ms <= visibleEndMs; ms += step) {
    ticks.push({ ms, label: formatTickLabel(ms, step), major: index % 2 === 0 });
    index++;
  }
  return ticks;
}
