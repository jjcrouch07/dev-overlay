import type { GlanceSummary } from "../graph/glance-summary";
import { formatRelativeTime } from "../format";

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

const ICON_PATHS = {
  bad: '<path d="M6 1 11.5 11H.5z" fill="currentColor"/><path d="M6 4.5v3M6 9v.1" stroke="#1a0d0d" stroke-width="1.3" stroke-linecap="round"/>',
  warn: '<path d="M3 1v4a3 3 0 0 0 3 3h0a3 3 0 0 0 3-3V1M6 8v3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
  ok: '<path d="m2 6.5 3 3L10 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
} as const;

/** Each tone has its own shape as well as its own color: bad is a solid block, warn an outline, ok a green outline. */
function icon(tone: keyof typeof ICON_PATHS): SVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("class", "cd-summary-icon");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = ICON_PATHS[tone];
  return svg;
}

function box(big: string, small: string, tone?: "bad" | "warn" | "ok"): HTMLElement {
  const el = document.createElement("div");
  el.className = "cd-summary-box" + (tone ? ` cd-summary-${tone}` : "");
  if (tone) el.appendChild(icon(tone));
  const n = document.createElement("span");
  n.className = "cd-summary-n";
  n.textContent = big;
  const l = document.createElement("span");
  l.className = "cd-summary-l";
  l.textContent = small;
  el.append(n, document.createTextNode(" "), l);
  return el;
}

/** The three display-only boxes above the timeline in the glance layout. */
export function renderSummaryBoxes(summary: GlanceSummary, remote: string, now: number): HTMLElement {
  const root = document.createElement("div");
  root.className = "cd-summary";
  root.setAttribute("role", "status");

  if (summary.unpublishedBranches > 0) {
    const n = summary.unpublishedBranches;
    root.appendChild(box(plural(n, "branch", "branches"), `${n === 1 ? "has" : "have"} work only on this machine`, "bad"));
  } else {
    root.appendChild(box("Everything", `is on ${remote}`, "ok"));
  }

  if (summary.waitingToMerge > 0) {
    root.appendChild(box(plural(summary.waitingToMerge, "branch", "branches"), "waiting to merge", "warn"));
  } else {
    root.appendChild(box("Nothing", "waiting to merge", "ok"));
  }

  if (summary.newestCommitIso) root.appendChild(box(formatRelativeTime(summary.newestCommitIso, now), "Last commit"));
  else root.appendChild(box("No commits yet", ""));
  return root;
}
