import type { GasLive, GasView } from "../gas/types";
import type { GasMarkers } from "../graph/gas-markers";
import { deployLabel } from "../graph/gas-markers";
import { createLoadingBar } from "./loading-bar";

export type GasSeg = { text: string; kind?: "b" | "code" };
export interface GasBarContent {
  tone: "idle" | "ok" | "warn" | "bad";
  checking: boolean;
  lines: GasSeg[][];
}

const MAX_FILES = 4;
const RANK = { idle: 0, ok: 1, warn: 2, bad: 3 } as const;
const b = (text: string): GasSeg => ({ text, kind: "b" });
const code = (text: string): GasSeg => ({ text, kind: "code" });
const t = (text: string): GasSeg => ({ text });

export function gasBarContent(view: GasView, markers: GasMarkers, mainName: string): GasBarContent {
  if (!view.live) {
    if (view.error) return { tone: "bad", checking: false, lines: [[b("Couldn't check Apps Script: "), t(view.error)]] };
    return { tone: "idle", checking: true, lines: [[t("Checking Apps Script…")]] };
  }
  let tone: GasBarContent["tone"] = "ok";
  const raise = (next: GasBarContent["tone"]): void => {
    if (RANK[next] > RANK[tone]) tone = next;
  };
  const lines: GasSeg[][] = [];
  const live: GasLive = view.live;
  // Only the newest numbered version on main decides the warning; an older deployment may lag on purpose.
  const mainNumbered = markers.marks.filter((m) => m.onMain && m.ver !== "HEAD");
  const newestX = mainNumbered.length > 0 ? Math.max(...mainNumbered.map((m) => m.x)) : -Infinity;
  for (const project of live.projects) {
    if (project.error) {
      lines.push([b(`${project.name || "Apps Script"}: `), t(`couldn't check. ${project.error}`)]);
      raise("bad");
      continue;
    }
    for (const d of project.deployments) {
      const label = deployLabel(project.name, d);
      if (d.error) {
        lines.push([b(label), t(` couldn't be checked: ${d.error}`)]);
        raise("bad");
        continue;
      }
      const head = d.ver === "HEAD" ? "Pushed code" : `Live: ${label}`;
      if (d.matchHash === null) {
        const shown = d.differing.slice(0, MAX_FILES).join(", ");
        const more = d.differing.length > MAX_FILES ? ` and ${d.differing.length - MAX_FILES} more` : "";
        const tail = d.differing.length > 0 ? ` Differs from the newest commit on ${mainName}: ${shown}${more}.` : "";
        lines.push([b(head), t(` matches no commit.${tail}`)]);
        raise("bad");
        continue;
      }
      const mark = markers.marks.find((m) => m.hash === d.matchHash && m.ver === d.ver && m.label === label);
      const short = d.matchHash.slice(0, 7);
      if (!mark || mark.onMain) {
        if (d.ver === "HEAD") {
          lines.push([b(head), t(" matches "), code(short), t(` on ${mainName}.`)]);
        } else if (mark && mark.notLive > 0) {
          const n = mark.notLive;
          lines.push([b(head), t(" matches "), code(short), t(` on ${mainName}. `), b(`${n} ${n === 1 ? "commit" : "commits"} on ${mainName} not live yet.`)]);
          if (mark.x === newestX) raise("warn");
        } else {
          lines.push([b(head), t(" matches "), code(short), t(` on ${mainName}. Up to date.`)]);
        }
      } else {
        lines.push([b(head), t(" matches "), code(short), t(" on "), code(mark.branchName ?? "a branch"), t(`. Not on ${mainName} yet.`)]);
        raise("warn");
      }
      if (d.staleError) {
        lines.push([t(`Couldn't refresh ${label}: ${d.staleError}`)]);
        raise("warn");
      }
    }
    if (project.staleError) {
      lines.push([t(`Couldn't refresh ${project.name || "Apps Script"}: ${project.staleError}`)]);
      raise("warn");
    }
    const checked = project.deployments.filter((d) => d.ver !== "HEAD").length;
    if (project.totalVersions > checked) lines.push([t(`Checked the newest ${checked} of ${project.totalVersions} versions.`)]);
  }
  if (view.error) {
    lines.push([t(`Last check failed: ${view.error}`)]);
    raise("warn");
  }
  if (lines.length === 0) return { tone: "idle", checking: false, lines: [[t("No live deployments found.")]] };
  return { tone, checking: false, lines };
}

export function renderGasBar(host: HTMLElement, content: GasBarContent): void {
  host.replaceChildren();
  host.className = `cd-gas-bar cd-gas-${content.tone}`;
  const dot = document.createElement("i");
  dot.className = "cd-gas-dot";
  const body = document.createElement("div");
  body.className = "cd-gas-body";
  for (const segs of content.lines) {
    const line = document.createElement("div");
    line.className = "cd-gas-line-text cd-gas-line";
    for (const seg of segs) {
      const e = document.createElement(seg.kind === "b" ? "b" : seg.kind === "code" ? "code" : "span");
      e.textContent = seg.text;
      line.appendChild(e);
    }
    body.appendChild(line);
  }
  host.append(dot, body);
  if (content.checking) createLoadingBar(host).setLoading(true);
}
