import type { GasDeploymentResult, GasProjectResult, GasView } from "../gas/types";
import type { GasMarkers } from "../graph/gas-markers";
import { gasAppColors } from "../gas/gas-colors";
import { dimOtherApps } from "./gas-draw";
import { createLoadingBar } from "./loading-bar";

export type GasTone = "idle" | "ok" | "warn" | "bad";
/** One app's status under the graph. `title` is the full sentence, shown on hover; `badge` is the short status on the chip. */
export interface GasChip {
  label: string;
  text: string;
  tone: GasTone;
  title: string;
  pushedAhead: boolean;
  /** The Apps Script project's name (empty for the root script). */
  app: string;
  /** What the chip says: the project name, or "root script". */
  name: string;
  badge: string;
  color: string;
  legacy: boolean;
}
export interface GasBarContent {
  tone: GasTone;
  checking: boolean;
  chips: GasChip[];
  notes: string[];
  /** There is a legacy script, shown or not. */
  hasLegacy: boolean;
  legacyShown: boolean;
}
export interface GasBarOptions {
  showLegacy?: boolean;
}
export interface GasBarHooks {
  /** The graph, so pointing at a chip can fade the other apps' marks. */
  svg?: SVGSVGElement;
  onToggleLegacy?: () => void;
}

const MAX_FILES = 4;
const RANK: Record<GasTone, number> = { idle: 0, ok: 1, warn: 2, bad: 3 };
// Below this share of identical files the live code is not "a commit with a few changes" but something else.
const BUILT_AT_DEPLOY_RATIO = 0.1;
const BACKUP_BRANCH = /backup/i;

function fileList(names: string[], max: number): string {
  const more = names.length > max ? ` and ${names.length - max} more` : "";
  return `${names.slice(0, max).join(", ")}${more}`;
}

function chipFor(project: GasProjectResult, markers: GasMarkers, mainName: string, colors: Map<string, string>): GasChip {
  const live: GasDeploymentResult | undefined = project.deployments.find((d) => d.ver !== "HEAD") ?? project.deployments[0];
  const pushed = project.deployments.find((d) => d.ver === "HEAD");
  const who = project.name;
  const identity = { app: who, name: who || "root script", color: colors.get(who) ?? "", legacy: project.legacy === true };
  if (project.error) return { label: who || "Apps Script", text: "can't check", tone: "bad", title: project.error, pushedAhead: false, badge: "!", ...identity };
  if (!live) return { label: who || "Apps Script", text: "nothing live", tone: "idle", title: "No live deployment found.", pushedAhead: false, badge: "–", ...identity };
  const label = [who, live.label].filter(Boolean).join(" ");
  if (live.error) return { label, text: "can't check", tone: "bad", title: live.error, pushedAhead: false, badge: "!", ...identity };

  let text: string;
  let tone: GasTone;
  let title: string;
  let badge: string;
  if (live.matchHash === null) {
    const builtAtDeploy = live.total !== undefined && live.same !== undefined && live.total > 0 && live.same / live.total < BUILT_AT_DEPLOY_RATIO;
    if (builtAtDeploy) {
      text = "built at deploy";
      tone = "idle";
      badge = "–";
      title = `${live.label} matches no commit. Only ${live.same} of its ${live.total} files are in any commit, so it was probably built at deploy time and not committed.`;
    } else {
      text = "no match";
      tone = "bad";
      badge = "!";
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
        badge = String(n);
        title =
          mark?.relevant !== undefined && total > n
            ? `${live.label} matches ${short} on ${mainName}${except}. ${n} ${unit(n)} on ${mainName} changed this app since it was deployed (${total} on ${mainName} in total).`
            : `${live.label} matches ${short} on ${mainName}${except}. ${n} ${unit(n)} on ${mainName} not live yet.`;
      } else {
        text = "up to date";
        tone = "ok";
        badge = "✓";
        title =
          mark?.relevant !== undefined && total > 0
            ? `${live.label} matches ${short} on ${mainName}${except}. Up to date: none of the ${total} newer ${unit(total)} on ${mainName} changed this app.`
            : `${live.label} matches ${short} on ${mainName}${except}. Up to date.`;
      }
    } else {
      tone = "warn";
      badge = "branch";
      if (mark.branchName && BACKUP_BRANCH.test(mark.branchName)) {
        text = "on a backup branch";
        title = `${live.label} matches ${short} on ${mark.branchName}${except}, a backup branch. It is not on ${mainName}, which may have been rebased since.`;
      } else {
        text = "on a branch";
        title = `${live.label} matches ${short} on ${mark.branchName ?? "a branch"}${except}. Not on ${mainName} yet.`;
      }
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
    if (badge === "✓") badge = "!";
  }
  return { label, text, tone, title, pushedAhead, badge, ...identity };
}

export function gasBarContent(view: GasView, markers: GasMarkers, mainName: string, options: GasBarOptions = {}): GasBarContent {
  if (!view.live) {
    const base = { checking: false, chips: [], hasLegacy: false, legacyShown: false };
    if (view.error) return { ...base, tone: "bad", notes: [`Couldn't check Apps Script: ${view.error}`] };
    return { ...base, tone: "idle", checking: true, notes: ["Checking Apps Script…"] };
  }
  const colors = gasAppColors(view.live);
  const all = view.live.projects.map((p) => chipFor(p, markers, mainName, colors));
  const hasLegacy = all.some((c) => c.legacy);
  const showLegacy = options.showLegacy === true;
  const chips = all.filter((c) => !c.legacy || showLegacy);
  const notes: string[] = [];
  let tone: GasTone = "idle";
  for (const c of chips) if (RANK[c.tone] > RANK[tone]) tone = c.tone;
  if (view.error) {
    notes.push(`Last check failed: ${view.error}`);
    if (RANK[tone] < RANK.warn) tone = "warn";
  }
  if (all.length === 0) notes.push("No live deployments found.");
  return { tone, checking: false, chips, notes, hasLegacy, legacyShown: hasLegacy && showLegacy };
}

const KEY: { tone: GasTone; glyph: string; text: string }[] = [
  { tone: "ok", glyph: "✓", text: "up to date" },
  { tone: "warn", glyph: "3", text: "commits behind" },
  { tone: "bad", glyph: "!", text: "no match or can't check" },
  { tone: "idle", glyph: "–", text: "built at deploy" },
];

function renderLegend(host: HTMLElement): void {
  const legend = document.createElement("div");
  legend.className = "cd-gas-legend";
  for (const k of KEY) {
    const item = document.createElement("span");
    const glyph = document.createElement("b");
    glyph.className = `cd-gas-badge cd-gas-badge-${k.tone}`;
    glyph.textContent = k.glyph;
    item.append(glyph, ` ${k.text}`);
    legend.appendChild(item);
  }
  const pushed = document.createElement("span");
  const arrow = document.createElement("b");
  arrow.className = "cd-gas-pushed-mark";
  arrow.textContent = "↑ pushed";
  pushed.append(arrow, ", not deployed");
  legend.appendChild(pushed);
  host.appendChild(legend);
}

export function renderGasBar(host: HTMLElement, content: GasBarContent, hooks: GasBarHooks = {}): void {
  host.replaceChildren();
  host.className = `cd-gas-bar cd-gas-${content.tone}`;
  if (content.chips.length > 0 || content.hasLegacy) {
    const row = document.createElement("div");
    row.className = "cd-gas-chips";
    for (const chip of content.chips) {
      const span = document.createElement("span");
      span.className = `cd-gas-chip cd-gas-chip-${chip.tone}`;
      span.tabIndex = 0;
      span.title = chip.title;
      const dot = document.createElement("i");
      dot.className = chip.legacy ? "cd-gas-dot cd-gas-legacy-dot" : "cd-gas-dot";
      dot.style.background = chip.color;
      const name = document.createElement("b");
      name.textContent = chip.name;
      const badge = document.createElement("span");
      badge.className = `cd-gas-badge cd-gas-badge-${chip.tone}`;
      badge.textContent = chip.badge;
      span.append(dot, name, badge);
      if (chip.pushedAhead) {
        const pushedNote = document.createElement("span");
        pushedNote.className = "cd-gas-pushed-mark";
        pushedNote.textContent = "↑ pushed";
        span.appendChild(pushedNote);
      }
      const { svg } = hooks;
      if (svg) {
        for (const on of ["mouseenter", "focus"]) span.addEventListener(on, () => dimOtherApps(svg, chip.app));
        for (const off of ["mouseleave", "blur"]) span.addEventListener(off, () => dimOtherApps(svg, null));
      }
      row.appendChild(span);
    }
    if (content.hasLegacy && hooks.onToggleLegacy) {
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "cd-gas-legacy-toggle";
      toggle.textContent = content.legacyShown ? "− legacy" : "+ legacy";
      toggle.title = content.legacyShown ? "Hide the old root-level script" : "Show the old root-level script";
      toggle.addEventListener("click", hooks.onToggleLegacy);
      row.appendChild(toggle);
    }
    host.appendChild(row);
    if (content.chips.length > 0) renderLegend(host);
  }
  for (const note of content.notes) {
    const line = document.createElement("div");
    line.className = "cd-gas-note";
    line.textContent = note;
    host.appendChild(line);
  }
  if (content.checking) createLoadingBar(host).setLoading(true);
}
