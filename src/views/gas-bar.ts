import type { GasDeploymentResult, GasProjectResult, GasView } from "../gas/types";
import type { GasMarkers } from "../graph/gas-markers";
import { createLoadingBar } from "./loading-bar";

export type GasTone = "idle" | "ok" | "warn" | "bad";
/** One app's status under the graph. `title` is the full sentence, shown on hover. */
export interface GasChip {
  label: string;
  text: string;
  tone: GasTone;
  title: string;
  pushedAhead: boolean;
}
export interface GasBarContent {
  tone: GasTone;
  checking: boolean;
  chips: GasChip[];
  notes: string[];
}

const MAX_FILES = 4;
const RANK: Record<GasTone, number> = { idle: 0, ok: 1, warn: 2, bad: 3 };
// Below this share of identical files the live code is not "a commit with a few changes" but something else.
const BUILT_AT_DEPLOY_RATIO = 0.1;

function fileList(names: string[], max: number): string {
  const more = names.length > max ? ` and ${names.length - max} more` : "";
  return `${names.slice(0, max).join(", ")}${more}`;
}

function chipFor(project: GasProjectResult, markers: GasMarkers, mainName: string): GasChip {
  const live: GasDeploymentResult | undefined = project.deployments.find((d) => d.ver !== "HEAD") ?? project.deployments[0];
  const pushed = project.deployments.find((d) => d.ver === "HEAD");
  const who = project.name;
  if (project.error) return { label: who || "Apps Script", text: "can't check", tone: "bad", title: project.error, pushedAhead: false };
  if (!live) return { label: who || "Apps Script", text: "nothing live", tone: "idle", title: "No live deployment found.", pushedAhead: false };
  const label = [who, live.label].filter(Boolean).join(" ");
  if (live.error) return { label, text: "can't check", tone: "bad", title: live.error, pushedAhead: false };

  let text: string;
  let tone: GasTone;
  let title: string;
  if (live.matchHash === null) {
    const builtAtDeploy = live.total !== undefined && live.same !== undefined && live.total > 0 && live.same / live.total < BUILT_AT_DEPLOY_RATIO;
    if (builtAtDeploy) {
      text = "built at deploy";
      tone = "idle";
      title = `${live.label} matches no commit. Only ${live.same} of its ${live.total} files are in any commit, so it was probably built at deploy time and not committed.`;
    } else {
      text = "no match";
      tone = "bad";
      const tail = live.differing.length > 0 ? ` Differs from the newest commit on ${mainName}: ${fileList(live.differing, MAX_FILES)}.` : "";
      title = `${live.label} matches no commit.${tail}`;
    }
  } else {
    const mark = markers.marks.find((m) => m.hash === live.matchHash && m.ver === live.ver && m.project === project.name);
    const short = live.matchHash.slice(0, 7);
    const except = live.differing.length > 0 ? `, except ${live.differing.length} ${live.differing.length === 1 ? "file" : "files"}: ${fileList(live.differing, 3)}` : "";
    if (!mark || mark.onMain) {
      // Only commits that changed this app's own folder count as behind. Without that count, every newer commit does.
      const total = mark?.notLive ?? 0;
      const n = mark?.relevant ?? total;
      const unit = (k: number): string => (k === 1 ? "commit" : "commits");
      if (n > 0) {
        text = `${n} behind`;
        tone = "warn";
        title =
          mark?.relevant !== undefined && total > n
            ? `${live.label} matches ${short} on ${mainName}${except}. ${n} ${unit(n)} on ${mainName} changed this app since it was deployed (${total} on ${mainName} in total).`
            : `${live.label} matches ${short} on ${mainName}${except}. ${n} ${unit(n)} on ${mainName} not live yet.`;
      } else {
        text = "up to date";
        tone = "ok";
        title =
          mark?.relevant !== undefined && total > 0
            ? `${live.label} matches ${short} on ${mainName}${except}. Up to date: none of the ${total} newer ${unit(total)} on ${mainName} changed this app.`
            : `${live.label} matches ${short} on ${mainName}${except}. Up to date.`;
      }
    } else {
      text = "on a branch";
      tone = "warn";
      title = `${live.label} matches ${short} on ${mark.branchName ?? "a branch"}${except}. Not on ${mainName} yet.`;
    }
  }

  // Pushed code that is a different commit from the live version means something was pushed and not deployed.
  const pushedAhead = !!(pushed && !pushed.error && pushed.matchHash && live.matchHash && pushed.matchHash !== live.matchHash);
  if (pushedAhead && pushed?.matchHash) {
    text += " · ↑ pushed";
    title += ` Pushed ahead of live: ${pushed.matchHash.slice(0, 7)}.`;
    if (tone === "ok") tone = "warn";
  }
  for (const stale of [live.staleError, project.staleError]) {
    if (!stale) continue;
    title += ` Couldn't refresh: ${stale}`;
    if (RANK[tone] < RANK.warn) tone = "warn";
  }
  return { label, text, tone, title, pushedAhead };
}

export function gasBarContent(view: GasView, markers: GasMarkers, mainName: string): GasBarContent {
  if (!view.live) {
    if (view.error) return { tone: "bad", checking: false, chips: [], notes: [`Couldn't check Apps Script: ${view.error}`] };
    return { tone: "idle", checking: true, chips: [], notes: ["Checking Apps Script…"] };
  }
  const chips = view.live.projects.map((p) => chipFor(p, markers, mainName));
  const notes: string[] = [];
  let tone: GasTone = "idle";
  for (const c of chips) if (RANK[c.tone] > RANK[tone]) tone = c.tone;
  if (view.error) {
    notes.push(`Last check failed: ${view.error}`);
    if (RANK[tone] < RANK.warn) tone = "warn";
  }
  if (chips.length === 0) notes.push("No live deployments found.");
  return { tone, checking: false, chips, notes };
}

export function renderGasBar(host: HTMLElement, content: GasBarContent): void {
  host.replaceChildren();
  host.className = `cd-gas-bar cd-gas-${content.tone}`;
  if (content.chips.length > 0) {
    const row = document.createElement("div");
    row.className = "cd-gas-chips";
    for (const chip of content.chips) {
      const span = document.createElement("span");
      span.className = `cd-gas-chip cd-gas-chip-${chip.tone}`;
      span.tabIndex = 0;
      span.title = chip.title;
      const dot = document.createElement("i");
      dot.className = "cd-gas-dot";
      const name = document.createElement("b");
      name.textContent = chip.label;
      const status = document.createElement("small");
      status.textContent = chip.text;
      span.append(dot, name, status);
      row.appendChild(span);
    }
    host.appendChild(row);
  }
  for (const note of content.notes) {
    const line = document.createElement("div");
    line.className = "cd-gas-note";
    line.textContent = note;
    host.appendChild(line);
  }
  if (content.checking) createLoadingBar(host).setLoading(true);
}
