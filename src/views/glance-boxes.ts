import type { GlanceSummary } from "../graph/glance-summary";
import { formatRelativeTime } from "../format";

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function box(big: string, small: string, tone?: "bad" | "warn"): HTMLElement {
  const el = document.createElement("div");
  el.className = "cd-summary-box" + (tone ? ` cd-summary-${tone}` : "");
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

  if (summary.unpublishedCommits > 0) {
    root.appendChild(box(plural(summary.unpublishedCommits, "commit", "commits"), "only on this machine", "bad"));
  } else if (summary.unpublishedBranches > 0) {
    root.appendChild(box(plural(summary.unpublishedBranches, "branch", "branches"), `not on ${remote}`, "bad"));
  } else {
    root.appendChild(box("Everything", `is on ${remote}`));
  }

  if (summary.waitingToMerge > 0) {
    root.appendChild(box(plural(summary.waitingToMerge, "branch", "branches"), "waiting to merge", "warn"));
  } else {
    root.appendChild(box("Nothing", "waiting to merge"));
  }

  if (summary.newestCommitIso) root.appendChild(box(formatRelativeTime(summary.newestCommitIso, now), "Last commit"));
  else root.appendChild(box("No commits yet", ""));
  return root;
}
