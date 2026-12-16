import type { BranchTreeModel, TreeBranch, TreeCommit, TreeGhost, TreeHop } from "../graph/branch-tree-model";

/** One file a commit changed. `add` and `del` are null for a binary file. */
export interface CommitFileLine {
  path: string;
  add: number | null;
  del: number | null;
}

/** What the view remembers between redraws, so a refresh never clears the selection, the zoom or the open groups. */
export interface BranchTreeState {
  selected: string | null;
  /** The commit opened in the details panel (its short hash), or null. */
  commit: string | null;
  /** The visible time window (ms), or null until the first draw picks one. */
  range: [number, number] | null;
  /** Which "merged, only on GitHub" groups are open. */
  open: Record<string, boolean>;
  /** The branch whose big zoomed view is open over the graph, or null. */
  zoomed?: string | null;
}

export function createBranchTreeState(): BranchTreeState {
  return { selected: null, commit: null, range: null, open: {} };
}

export interface BranchTreeOptions {
  /** What origin is called in the text. */
  remoteName?: string;
  /** The moment "days idle" counts to. Defaults to now. */
  now?: number;
  /** Fetches the files one commit changed, for the details panel. Without it the panel lists no files. */
  loadFiles?: (hash: string) => Promise<CommitFileLine[]>;
}

const NS = "http://www.w3.org/2000/svg";
const DAY = 864e5;
const TOP = 44;
const ICONS = {
  cloud: '<path d="M3.5 9.5a2.3 2.3 0 0 1-.3-4.6 3 3 0 0 1 5.7.6 2 2 0 0 1 0 4z" fill="none" stroke="currentColor" stroke-width="1.3"/>',
  mac: '<rect x="1.5" y="2" width="9" height="6" rx="1" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M4 10.5h4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
  warn: '<path d="M6 1 11.5 11H.5z" fill="currentColor"/><path d="M6 4.5v3M6 9v.1" stroke="#1a0d0d" stroke-width="1.3" stroke-linecap="round"/>',
  fork: '<path d="M3 1v4a3 3 0 0 0 3 3h0a3 3 0 0 0 3-3V1M6 8v3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
  up: '<path d="M6 10V2M2.5 5.5 6 2l3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  check: '<path d="m2 6.5 3 3L10 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  pencil: '<path d="M2 10l.6-2.4L8.5 1.7l1.8 1.8-5.9 5.9z" fill="currentColor"/>',
  tree: '<rect x="1.5" y="1.5" width="4" height="4" rx=".8" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="6.5" y="6.5" width="4" height="4" rx=".8" fill="none" stroke="currentColor" stroke-width="1.3"/>',
} as const;
const BRANCH_ICON =
  '<svg class="bt-bi" viewBox="0 0 16 16" aria-hidden="true"><circle cx="4.5" cy="3.5" r="1.8" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="4.5" cy="12.5" r="1.8" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="11.5" cy="5.5" r="1.8" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M4.5 5.3v5.4M11.5 7.3c0 2.2-3 2.2-7 3.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
/** Branch identity colors (icon, lane, merge square). Cool hues only: red, orange, yellow and green mean status, so no branch gets them. */
const PAL = ["#7dd3fc", "#818cf8", "#c084fc", "#e879f9", "#cbd5e1", "#a5b4fc"];
/** Merged-and-deleted branches. Grey, because purple belongs to the GitHub slot. */
const GHOST = "#8b8e96";
const RAIL_W = 400;
const clock = (ms: number): string => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

const esc = (s: unknown): string => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const fmt = (ms: number): string => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
/** "Nov 23, 2:41 PM": the date and the time of day. */
const fmtT = (ms: number): string => `${fmt(ms)}, ${clock(ms)}`;
const plural = (n: number, w: string): string => `${n} ${n === 1 ? w : /(s|sh|ch)$/.test(w) ? `${w}es` : `${w}s`}`;

function el(parent: Element | null, tag: string, attrs: Record<string, string | number>, text?: string): SVGElement {
  const e = document.createElementNS(NS, tag) as SVGElement;
  for (const k of Object.keys(attrs)) e.setAttribute(k, String(attrs[k]));
  if (text != null) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}

const hopFrom = (h: TreeHop, name: string): boolean => (Array.isArray(h.from) ? h.from.includes(name) : h.from === name);

interface Info {
  /** The branch it merged into, from a merge commit or from where its tip sits. */
  via: string | null;
  sq: boolean;
  oct: string[];
  hash: string | null;
  /** The commit on the branch that the merge took in. */
  side: string | null;
  into: string | null;
  at: number | null;
  /** Who ran the merge. */
  by: string | null;
  trunkish: boolean;
  end: number | null;
}

interface Analysis {
  by: Map<string, TreeBranch>;
  kids: Map<string, TreeBranch[]>;
  roots: TreeBranch[];
  info: Map<string, Info>;
}

function analyse(R: BranchTreeModel): Analysis {
  const by = new Map<string, TreeBranch>();
  const kids = new Map<string, TreeBranch[]>();
  const roots: TreeBranch[] = [];
  let tgt: string | null = null;
  for (const b of R.branches) {
    by.set(b.name, b);
    if (b.target) tgt = b.name;
  }
  for (const b of R.branches) {
    if (b.carried && by.has(b.carried)) continue;
    if (b.parent && by.has(b.parent)) kids.set(b.parent, [...(kids.get(b.parent) ?? []), b]);
    else roots.push(b);
  }
  roots.sort((a, b) => (b.trunk ? 1 : 0) - (a.trunk ? 1 : 0));
  const info = new Map<string, Info>();
  for (const b of R.branches) {
    const hs = R.hops.filter((x) => hopFrom(x, b.name) && x.kind !== "sync").sort((a, c) => c.ms - a.ms);
    let into: string | null = null;
    let at: number | null = null;
    if (!b.trunk) {
      if (hs[0]) {
        into = hs[0].into;
        at = hs[0].ms;
      } else if (!b.target && b.inDev === true && tgt) into = tgt;
      else if (!b.target && b.inMain === true) into = R.trunk || "main";
    }
    const via = into;
    let sq = false;
    if (!into && b.squash) {
      into = b.squash;
      sq = true;
    }
    const oct = hs[0] && Array.isArray(hs[0].from) ? hs[0].from.filter((n) => n !== b.name) : [];
    info.set(b.name, { via, sq, oct, hash: hs[0] ? hs[0].hash : null, side: hs[0]?.side ?? null, into, at, by: hs[0]?.by ?? null, trunkish: !!(b.trunk || b.target), end: into ? at || b.tipMs : b.tipMs });
  }
  return { by, kids, roots, info };
}

type Kind = "trunk" | "rel" | "open" | "ancestor" | "merged" | "mh" | "mg" | "gg" | "ghost" | "note";

interface Row {
  kind: Kind;
  key: string;
  h: number;
  b?: TreeBranch;
  g?: TreeGhost;
  depth?: number;
  parentKey?: string | null;
  label?: string;
  n?: number;
  open?: boolean;
  y: number;
  cy: number;
}

const selectable = (r: Row | undefined): boolean => !!r && r.kind !== "mh" && r.kind !== "mg" && r.kind !== "gg" && r.kind !== "note";

/** Mounts the Branch tree into `host`. Returns a function that removes it and its listeners. */
export function mountBranchTree(host: HTMLElement, R: BranchTreeModel, state: BranchTreeState, opts: BranchTreeOptions = {}): () => void {
  const remote = opts.remoteName || "GitHub";
  const NOW = opts.now ?? Date.now();
  const days = (ms: number): number => Math.max(0, Math.round((NOW - ms) / DAY));
  /** How long ago, to the minute for the first day: "just now", "12m ago", "3h ago", then "2d ago". */
  const rel = (ms: number): string => {
    const m = Math.max(0, Math.round((NOW - ms) / 6e4));
    if (m < 1) return "just now";
    if (m < 60) return `${m}m ago`;
    if (m < 1440) return `${Math.round(m / 60)}h ago`;
    return `${days(ms)}d ago`;
  };
  /** A commit's time for a list: just the clock time today, the date and clock before that. */
  const when = (ms: number): string => (days(ms) < 1 && new Date(ms).toDateString() === new Date(NOW).toDateString() ? clock(ms) : fmtT(ms));
  let SNAP = 0;
  for (const b of R.branches) SNAP = Math.max(SNAP, b.tipMs || 0);
  const A = analyse(R);

  host.innerHTML = "";
  host.className = (host.className.replace(/\bbt-host\b/g, "") + " bt-host").trim();
  const root = document.createElement("div");
  root.className = "bt";
  root.innerHTML =
    '<div class="bt-top"><div class="bt-ctl"><div class="bt-z" data-r="z"></div><span class="bt-rng" data-r="rng"></span></div>' +
    '<div class="bt-ov"><svg data-r="ovs" height="40" role="img" aria-label="Commit activity over time. Drag the highlighted window to change the visible range."></svg></div></div>' +
    '<div class="bt-main"><div class="bt-board"><div class="bt-rail" data-r="rail"></div><div class="bt-lanes" data-r="lanes"><svg data-r="svg" role="img" aria-label="Branch timeline"></svg></div>' +
    '</div>' +
    '<aside class="bt-side" data-r="side" aria-live="polite"></aside></div><div class="bt-tip" data-r="tip" role="tooltip"></div>';
  host.appendChild(root);
  const $ = (r: string): HTMLElement => root.querySelector(`[data-r="${r}"]`) as HTMLElement;
  const railEl = $("rail");
  const lanesEl = $("lanes");
  const svgEl = $("svg") as unknown as SVGSVGElement;
  const ovs = $("ovs") as unknown as SVGSVGElement;

  /* time window */
  let tMin = 0;
  let tMax = 0;
  let w0 = 0;
  let w1 = 0;
  const setRange = (a: number, b: number): void => {
    const min = 3 * DAY;
    if (b - a < min) {
      const m = (a + b) / 2;
      a = m - min / 2;
      b = m + min / 2;
    }
    if (a < tMin) {
      b += tMin - a;
      a = tMin;
    }
    if (b > tMax) {
      a -= b - tMax;
      b = tMax;
    }
    w0 = Math.max(a, tMin);
    w1 = Math.min(b, tMax);
    state.range = [w0, w1];
  };
  const load = (): void => {
    let lo = Infinity;
    const forks: number[] = [];
    for (const b of R.branches) {
      // The trunk counts too, so the range reaches back to the repo's first commit, not only to its oldest branch.
      if (!b.trunk && b.forkMs) {
        lo = Math.min(lo, b.forkMs);
        forks.push(b.forkMs);
      }
      for (const g of b.groups) lo = Math.min(lo, g.a);
    }
    tMin = (isFinite(lo) ? lo : SNAP - 30 * DAY) - 2 * DAY;
    tMax = SNAP + DAY / 2;
    const recent = forks.filter((f) => f > SNAP - 16 * DAY).length;
    if (state.range) setRange(state.range[0], state.range[1]);
    else if ((tMax - tMin) / DAY > 24 && forks.length && recent / forks.length >= 0.6) setRange(SNAP - 16 * DAY, tMax);
    else setRange(tMin, tMax);
  };

  /* chips, health, release facts */
  /* Where a branch lives: two fixed slots, GitHub first and Mac second, so they line up on every card.
     A missing side is a dashed empty slot. Ahead/behind counts sit in the slot they belong to. */
  const ico = (name: keyof typeof ICONS): string => `<svg viewBox="0 0 12 12" aria-hidden="true">${ICONS[name]}</svg>`;
  const slotsHtml = (b: TreeBranch): string => {
    const gh = b.loc === "both" || b.loc === "github";
    const mac = b.loc === "both" || b.loc === "local";
    const ahead = b.sync?.ahead ?? 0;
    const behind = b.sync?.behind ?? 0;
    const arrow = (c: string, n: number): string => (n ? `<span class="ar">${c}${n}</span>` : "");
    let ghSlot: string;
    if (!R.hasOrigin) ghSlot = '<span class="bt-slot none"></span>';
    else if (gh) ghSlot = `<span class="bt-slot on gh" title="On ${esc(remote)}${behind ? `, ${plural(behind, "commit")} to pull` : ""}">${ico("cloud")}<span class="t">${esc(remote)}</span>${arrow("↓", behind)}</span>`;
    else ghSlot = `<span class="bt-slot off" title="${b.gone ? (A.info.get(b.name)?.via ? `${esc(remote)} deleted its copy after it merged` : `${esc(remote)} deleted its copy before it merged. The work is only on this Mac.`) : `Not on ${esc(remote)}. The work exists only on this Mac.`}">${b.gone ? "deleted" : "no copy"}</span>`;
    const macSlot = mac
      ? `<span class="bt-slot on mac" title="On this Mac${ahead ? `, ${plural(ahead, "commit")} to push` : ""}">${ico("mac")}<span class="t">Mac</span>${arrow("↑", ahead)}</span>`
      : '<span class="bt-slot off" title="Not checked out on this Mac">not here</span>';
    return ghSlot + macSlot;
  };
  type Flag = { tone: "risk" | "act" | "dirty" | "ok" | "info"; icon: keyof typeof ICONS | null; text: string; title: string; /** Colors the card edge but draws no flag of its own. */ quiet?: boolean; /** Merged and the remote deleted its copy: bright green, not the muted merged green. */ safe?: boolean; /** The worktree pill: a button that opens the worktree's menu. */ wt?: boolean };
  /* What needs attention. risk = work could be lost, act = needs a decision, dirty = uncommitted, ok = safe, info = a plain fact. */
  const flagList = (b: TreeBranch): Flag[] => {
    const o: Flag[] = [];
    if (R.hasOrigin) {
      if (b.loc === "local") {
        if (!b.gone && A.info.get(b.name)?.into) o.push({ tone: "ok", icon: "check", text: "merged", title: `Merged into ${A.info.get(b.name)!.into}, so the work is not only on this Mac.`, quiet: true });
        else if (!b.gone) o.push({ tone: "risk", icon: "warn", text: "not backed up", title: `Not on ${remote}. The work exists only on this Mac.`, quiet: true });
        else if (A.info.get(b.name)?.via) o.push({ tone: "ok", icon: "check", text: "merged · safe to delete", title: `Merged, and ${remote} deleted its copy. Safe to delete here.`, safe: true });
        else o.push({ tone: "risk", icon: "warn", text: `removed on ${remote}, never merged`, title: `${remote} deleted its copy before it merged. The work is only on this Mac.`, quiet: true });
      }
      if (b.loc === "github") o.push({ tone: "info", icon: null, text: "not checked out", title: `On ${remote}, not checked out on this Mac.` });
    }
    const ahead = b.sync?.ahead ?? 0;
    const behind = b.sync?.behind ?? 0;
    if (ahead && behind) o.push({ tone: "act", icon: "fork", text: "diverged", title: "Both sides have commits the other lacks." });
    else if (ahead) o.push({ tone: "act", icon: "up", text: `${ahead} to push`, title: `${plural(ahead, "commit")} not on ${remote} yet.` });
    if (b.wtInfo) {
      const n = b.wtInfo.total;
      o.push({ tone: n ? "dirty" : "info", icon: "tree", wt: true, text: n ? `${b.wtInfo.name} · ${n} edited` : b.wtInfo.name, title: n ? `${plural(n, "file")} edited in this worktree and not committed yet. Click for details.` : "Checked out in its own worktree, with nothing uncommitted. Click for details." });
    } else {
      if (b.wt) o.push({ tone: "info", icon: "tree", text: "worktree", title: "Checked out in its own worktree, so git will not delete it." });
      if (b.dirty) o.push({ tone: "dirty", icon: "pencil", text: `${plural(b.dirty, "file")} uncommitted`, title: "Changes on no branch yet." });
    }
    return o;
  };
  const flagsHtml = (b: TreeBranch): string =>
    flagList(b)
      .filter((f) => !f.quiet)
      .map((f) =>
        f.wt
          ? `<button type="button" class="bt-flag ${f.tone} bt-wtp" data-r="wt" aria-haspopup="dialog" aria-expanded="false" title="${esc(f.title)}">${f.icon ? ico(f.icon) : ""}${esc(f.text)}<span class="cv" aria-hidden="true">▾</span></button>`
          : `<span class="bt-flag ${f.tone}" title="${esc(f.title)}">${f.icon ? ico(f.icon) : ""}${esc(f.text)}</span>`
      )
      .join("");
  /* The card's left edge: the most urgent thing on it. red = work could be lost, orange = needs a decision, yellow = uncommitted,
     bright green = merged and safe to delete, muted green = merged, blue = open and clean (waiting to merge). */
  const edgeOf = (b: TreeBranch, merged: boolean): string => {
    const fl = flagList(b);
    const t = fl.map((f) => f.tone);
    if (t.includes("risk")) return "risk";
    if (t.includes("act")) return "act";
    if (t.includes("dirty")) return "dirty";
    if (fl.some((f) => f.safe)) return "safe";
    if (t.includes("ok") || merged) return "done";
    return "wait";
  };
  /* Who made the branch's commits: distinct author names, most commits first, at most two named. */
  /* Git author names are free text and sometimes an email address. Show only the part before the @ so no address is drawn on screen. */
  const nm = (name: string): string => name.replace(/@.*$/, "");
  const authorsOf = (b: TreeBranch): string[] => {
    const n = new Map<string, number>();
    for (const c of b.commits) if (c.author) n.set(nm(c.author), (n.get(nm(c.author)) ?? 0) + 1);
    return [...n.entries()].sort((a, c) => c[1] - a[1]).map((e) => e[0]);
  };
  const authorsText = (b: TreeBranch): string => {
    const a = authorsOf(b);
    return a.length > 2 ? `${a[0]}, ${a[1]} +${a.length - 2}` : a.join(", ");
  };
  /* The card's "who" line: who made the commits, and for a merged branch who ran the merge. */
  const whoLine = (b: TreeBranch, mergedBy: string | null): string => {
    const a = authorsOf(b);
    const by = mergedBy ? nm(mergedBy) : null;
    if (!a.length && !by) return "";
    let html: string;
    let tip: string;
    if (by && a.length === 1 && a[0] === by) {
      html = `commits and merge by <b>${esc(by)}</b>`;
      tip = `Commits and merge by ${by}`;
    } else {
      html = `${a.length ? `commits by <b>${esc(authorsText(b))}</b>` : ""}${a.length && by ? " · " : ""}${by ? `merged by <b>${esc(by)}</b>` : ""}`;
      tip = `${a.length ? `Commits by ${a.join(", ")}` : ""}${a.length && by ? ". " : ""}${by ? `Merged by ${by}` : ""}`;
    }
    return `<div class="bt-who" title="${esc(tip)}">${html}</div>`;
  };
  /* How many lines the flags take in a box `avail` px wide (a rough text-width estimate, so row heights can be set before layout). */
  const flagLines = (b: TreeBranch, avail: number): number => {
    let lines = 0;
    let used = 0;
    for (const f of flagList(b).filter((x) => !x.quiet)) {
      const w = f.text.length * 6.1 + (f.icon ? 15 : 0) + (f.tone === "ok" ? 0 : 14);
      if (lines === 0 || used + 4 + w > avail) {
        lines += 1;
        used = w;
      } else used += 4 + w;
    }
    return lines;
  };
  const withFlags = (base: number, lines: number): number => base + (lines ? 26 + (lines - 1) * 22 : 0);
  const cardH = (b: TreeBranch, depth: number): number => withFlags(88 + (A.info.get(b.name)?.into ? 20 : 0) + (authorsOf(b).length || A.info.get(b.name)?.by ? 18 : 0), flagLines(b, 240 - Math.min(depth, 5) * 18));
  const trunkH = (b: TreeBranch): number => withFlags(72, flagLines(b, 176));
  const chips = (b: TreeBranch): string => slotsHtml(b) + flagsHtml(b);
  const relFacts = (d: TreeBranch): { rels: TreeHop[]; last: TreeHop | null; waiting: number; waitingCommits: TreeCommit[] } => {
    const rels = R.hops.filter((h) => hopFrom(h, d.name) && h.kind === "release").sort((a, c) => c.ms - a.ms);
    const last = rels[0] || null;
    // What the integration branch holds that the trunk does not: real changes, not the merge commits that carried them.
    const waiting = R.unreleased?.nChanges ?? 0;
    return { rels, last, waiting, waitingCommits: R.unreleased?.changes ?? [] };
  };

  /* one list: trunks, release path, open work as a tree of cards, then merged history as slim rows */
  const buildRows = (): Row[] => {
    const rows: Row[] = [];
    const keep = new Set<string>();
    for (const b of R.branches) {
      if (b.carried) continue;
      const I = A.info.get(b.name)!;
      if (I.trunkish || !I.into) {
        let p: TreeBranch | undefined = b;
        while (p) {
          keep.add(p.name);
          p = p.parent ? A.by.get(p.parent) : undefined;
        }
      }
    }
    const openFirst = (a: TreeBranch, c: TreeBranch): number => {
      const ao = !A.info.get(a.name)!.into;
      const co = !A.info.get(c.name)!.into;
      if (ao !== co) return ao ? -1 : 1;
      return (c.tipMs || 0) - (a.tipMs || 0);
    };
    const blank = { y: 0, cy: 0 };
    const walk = (b: TreeBranch, depth: number, parentKey: string | null): void => {
      const I = A.info.get(b.name)!;
      const kind: Kind = I.trunkish ? "trunk" : I.into ? "ancestor" : "open";
      const fromTrunk = !!(b.target && b.parent && A.by.get(b.parent)?.trunk);
      if (fromTrunk) rows.push({ ...blank, kind: "rel", key: `rel:${b.name}`, b, depth: 0, parentKey: b.parent, h: 56 });
      rows.push({ ...blank, kind, key: b.name, b, depth, parentKey: fromTrunk ? `rel:${b.name}` : parentKey, h: kind === "trunk" ? trunkH(b) : cardH(b, depth) });
      for (const k of (A.kids.get(b.name) ?? []).filter((x) => keep.has(x.name)).sort(openFirst)) walk(k, I.trunkish ? 1 : depth + 1, b.name);
    };
    for (const r of A.roots) walk(r, 0, null);
    const merged = R.branches
      .filter((b) => !b.carried && !keep.has(b.name) && A.info.get(b.name)!.into)
      .sort((a, c) => (A.info.get(c.name)!.end || 0) - (A.info.get(a.name)!.end || 0));
    const local = merged.filter((b) => b.loc !== "github");
    const remoteOnly = merged.filter((b) => b.loc === "github");
    if (merged.length) rows.push({ ...blank, kind: "mh", key: "mh", h: 30, label: "History: merged branches" });
    /** A merged card hangs off the line it merged into, so it gets the same elbow connector an open card has. */
    const hangsOff = (b: TreeBranch): string => {
      const into = A.info.get(b.name)!.into;
      return into && A.info.get(into)?.trunkish ? into : R.trunk;
    };
    for (const b of local) rows.push({ ...blank, kind: "merged", key: b.name, b, depth: 1, parentKey: hangsOff(b), h: cardH(b, 1) });
    if (remoteOnly.length) {
      const gk = `mg:${R.name}`;
      rows.push({ ...blank, kind: "mg", key: gk, h: 40, n: remoteOnly.length, open: !!state.open[gk] });
      if (state.open[gk]) {
        for (const b of remoteOnly.slice(0, 60)) rows.push({ ...blank, kind: "merged", key: b.name, b, depth: 1, parentKey: hangsOff(b), h: cardH(b, 1) });
        if (remoteOnly.length > 60) rows.push({ ...blank, kind: "note", key: "more", h: 30, label: `+ ${remoteOnly.length - 60} more, oldest first hidden` });
      }
    }
    if (R.ghosts.length) {
      const gk = `gg:${R.name}`;
      const open = !!state.open[gk];
      rows.push({ ...blank, kind: "gg", key: gk, h: 40, n: R.ghosts.length, open });
      if (open) {
        const sorted = [...R.ghosts].sort((a, c) => c.ms - a.ms);
        for (const g of sorted.slice(0, 60)) rows.push({ ...blank, kind: "ghost", key: `g:${g.hash}`, g, depth: 0, h: 34 });
        if (sorted.length > 60) rows.push({ ...blank, kind: "note", key: "more-ghosts", h: 30, label: `+ ${sorted.length - 60} older ones not shown` });
      }
    }
    if (R.branches.filter((b) => !b.carried).length === 1) rows.push({ ...blank, kind: "note", key: "note", h: 48, label: `No other branches. Everything goes straight to ${R.branches[0].name}.` });
    return rows;
  };

  /* draw */
  let rows: Row[] = [];
  let hovKey: string | null = null;
  let COLOR: Record<string, string> = {};
  let geo: { PL: number; PW: number; w0: number; w1: number } | null = null;
  const idxOf = (k: string): number => rows.findIndex((r) => r.key === k);

  const draw = (): void => {
    closePop();
    closeWtMenu();
    const all = buildRows();
    const W = Math.max(240, lanesEl.clientWidth || 800);
    const PL = 10;
    const PR = W > 640 ? 64 : 36;
    const PW = W - PL - PR;
    const X = (t: number): number => PL + ((t - w0) / (w1 - w0)) * PW;
    // Every card stays, wherever the time window is. A branch outside the window gets an arrow on its lane instead.
    rows = all;
    let y = TOP;
    for (const r of rows) {
      r.y = y;
      r.cy = y + r.h / 2;
      y += r.h;
    }
    const H = y + 6;
    const idx: Record<string, number> = {};
    rows.forEach((r, i) => {
      idx[r.key] = i;
    });
    let ci = 0;
    COLOR = {};
    for (const r of rows) {
      if (r.b) COLOR[r.key] = r.b.trunk ? "#dcddde" : r.b.target ? "#4cc9e0" : PAL[ci++ % PAL.length];
      else if (r.g) COLOR[r.key] = GHOST;
    }

    /** "main 118 · dev 6": where the merged-and-deleted branches went. */
    const ghostTargets = (() => {
      const n = new Map<string, number>();
      for (const g of R.ghosts) n.set(g.into, (n.get(g.into) ?? 0) + 1);
      const top = [...n.entries()].sort((x, y) => y[1] - x[1]);
      const shown = top.slice(0, 3).map(([k, v]) => `${esc(k)} ${v}`);
      return top.length > 3 ? `${shown.join(" · ")} · +${top.length - 3} more` : shown.join(" · ");
    })();

    /* rail */
    railEl.innerHTML =
      '<div class="bt-rh"><span>Branch</span><span>Where it lives</span></div><div style="height:10px"></div>' +
      rows
        .map((r, i) => {
          const b = r.b;
          const I = b && A.info.get(b.name);
          if (r.kind === "mg") return `<div class="bt-row bt-mg" tabindex="0" role="button" aria-expanded="${r.open}" data-i="${i}" style="height:${r.h}px">✓ ${r.n} merged, only on ${esc(remote)} <span style="margin-left:auto">${r.open ? "▾" : "▸"}</span></div>`;
          if (r.kind === "note") return `<div class="bt-row bt-note" data-i="${i}" style="height:${r.h}px">${esc(r.label)}</div>`;
          if (r.kind === "mh") return `<div class="bt-row bt-mh" style="height:${r.h}px;padding-left:40px" data-i="${i}">${esc(r.label)}</div>`;
          if (r.kind === "gg") return `<div class="bt-row bt-mg" tabindex="0" role="button" aria-expanded="${r.open}" data-i="${i}" style="height:${r.h}px">✓ ${r.n} merged and deleted<span class="gsub">${ghostTargets}</span><span style="margin-left:auto">${r.open ? "▾" : "▸"}</span></div>`;
          if (r.kind === "ghost" && r.g) {
            const g = r.g;
            return `<div class="bt-row bt-gr" tabindex="0" role="button" data-i="${i}" style="height:${r.h}px"><i class="mk"></i><span class="gn bt-scr" title="${esc(`${g.name}: merged into ${g.into}, ${fmtT(g.ms)}, ${plural(g.n, "commit")}`)}"><span>${esc(g.name)}</span></span><span class="gt" title="${esc(`Merged into ${g.into}`)}"><span class="ar">→</span><span class="bt-scr"><span>${esc(g.into)}</span></span></span><span class="gd" title="${esc(fmtT(g.ms))}">${esc(fmt(g.ms))}</span></div>`;
          }
          if (!b || !I) return "";
          if (r.kind === "rel") {
            const f = relFacts(b);
            return `<div class="bt-row" tabindex="0" role="button" data-i="${i}" style="height:${r.h}px"><div class="bt-rel"><div class="a">RELEASE PATH</div><b>${esc(b.name)} → ${esc(b.parent)}</b><div class="rs"><span class="${f.waiting ? "bt-warnt" : "bt-okt"}">${f.waiting ? `${plural(f.waiting, "change")} unreleased` : `all in ${esc(b.parent)}`}</span> · ${f.last ? `last copied ${fmtT(f.last.ms)}` : "never copied"}${R.tags.n ? ` · ${plural(R.tags.n, "tag")}` : ""}</div></div></div>`;
          }
          if (r.kind === "trunk") {
            const dir = R.direct.direct || R.direct.merges ? ` · ${plural(R.direct.direct, "direct commit")}, ${plural(R.direct.merges, "merge")}` : "";
            const tags = R.tags.n && !R.target ? ` · ${plural(R.tags.n, "tag")}` : "";
            const behind = b.trunk && b.sync && b.sync.behind ? ` · <span class="bt-warnt">${b.sync.behind} behind ${esc(remote)}</span>` : "";
            return `<div class="bt-row bt-trunk" tabindex="0" role="button" data-i="${i}" style="height:${r.h}px"><div class="bt-tr"><div class="tl"><b>${esc(b.name)}</b><small>${b.trunk ? `Main line${dir}${tags}` : "Integration"}${behind}</small></div><div class="tw"><div class="bt-slots">${slotsHtml(b)}</div>${flagsHtml(b) ? `<div class="bt-flags">${flagsHtml(b)}</div>` : ""}</div></div></div>`;
          }
          const ind = 14 + Math.min(r.depth ?? 0, 5) * 18;
          const isMerged = r.kind === "ancestor" || r.kind === "merged";
          const intoLine = isMerged && I.into ? `<div class="bt-into2" title="${esc(`Merged into ${I.into}`)}"><span class="ar">→</span> merged into <b>${esc(I.into)}</b></div>` : "";
          const st = isMerged ? `<span class="m" title="${esc(`${b.nOwn ? plural(b.nOwn, "commit") + ", " : ""}merged${I.into ? ` into ${I.into}` : ""}`)}">${I.sq ? "≈ SQUASH-MERGED" : "✓ MERGED"}</span>` : `<span class="o">OPEN${b.nOwn ? ` · ${plural(b.nOwn, "commit")}` : ""}</span>`;
          const idle = isMerged ? (I.at ? when(I.at) : "") : b.tipMs ? (days(b.tipMs) > 30 ? `<span class="id">${days(b.tipMs)}d idle</span>` : (days(b.tipMs) < 1 ? `${rel(b.tipMs)} · ${when(b.tipMs)}` : fmtT(b.tipMs))) : "";
          const idleTitle = isMerged ? (I.at ? `Merged ${fmtT(I.at)}` : "") : b.tipMs ? `Last commit ${fmtT(b.tipMs)}` : "";
          const fl = flagsHtml(b);
          return `<div class="bt-row" tabindex="0" role="button" data-i="${i}" style="height:${r.h}px;padding-left:${ind}px"><div class="bt-oc${isMerged ? " mgd" : ""}${` e-${edgeOf(b, isMerged)}`}"><div class="a">${st}${b.commits.length ? `<button type="button" class="bt-zoom" data-r="zoomb" aria-pressed="false" title="Zoom the graph to this branch">⌕ Zoom</button>` : ""}<span title="${esc(idleTitle)}">${idle}</span></div><div class="bn" style="color:${COLOR[r.key]}">${BRANCH_ICON}<span class="n bt-scr" title="${esc(b.name)}"><span>${esc(b.name)}</span></span></div>${intoLine}${whoLine(b, isMerged ? I.by : null)}<div class="bt-slots">${slotsHtml(b)}</div>${fl ? `<div class="bt-flags">${fl}</div>` : ""}</div></div>`;
        })
        .join("");
    railEl.querySelectorAll<HTMLElement>(".bt-row").forEach((e) => {
      const rw = rows[Number(e.getAttribute("data-i"))];
      if (rw) e.setAttribute("data-bk", rw.key);
    });

    /* tree connectors drawn in the rail */
    const rs = el(null, "svg", { width: RAIL_W, height: H, viewBox: `0 0 ${RAIL_W} ${H}`, "aria-hidden": "true" });
    railEl.appendChild(rs);
    rows.forEach((r) => {
      if (r.parentKey == null || r.kind === "mh") return;
      const pi = idx[r.parentKey];
      if (pi == null) return;
      const p = rows[pi];
      const openB = r.kind === "open";
      const base = openB ? "#4a7bd0" : "#7d7d86";
      const col = state.selected === r.key ? "#fff" : base;
      const topP = p.kind === "trunk" || p.kind === "rel";
      const left = r.kind === "trunk" || r.kind === "rel" ? 12 : 14 + Math.min(r.depth ?? 0, 5) * 18;
      const px = topP ? 22 : 14 + Math.min(p.depth ?? 0, 5) * 18 + 12;
      const y1 = topP ? p.y + p.h - 10 : p.y + p.h - 8;
      const y2 = r.cy;
      if (r.kind === "trunk" || r.kind === "rel") {
        if (topP) el(rs, "line", { x1: 22, x2: 22, y1: p.y + p.h - 4, y2: r.y + 4, stroke: "#6a6a72", "stroke-width": 2 });
        return;
      }
      el(rs, "path", { d: `M${px} ${y1}V${y2 - 10}Q${px} ${y2} ${px + 10} ${y2}H${left}`, fill: "none", stroke: col, "stroke-width": 2, "stroke-linecap": "round", class: "bt-cn", "data-bk": r.key, "data-col": base });
    });

    /* lanes */
    svgEl.innerHTML = "";
    svgEl.setAttribute("width", String(W));
    svgEl.setAttribute("height", String(H));
    svgEl.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const defs = el(svgEl, "defs", {});
    const clipId = "bt-cl";
    const cp = el(defs, "clipPath", { id: clipId });
    el(cp, "rect", { x: PL - 2, y: 0, width: PW + 4, height: H });
    const gG = el(svgEl, "g", {});
    const gL = el(svgEl, "g", { "clip-path": `url(#${clipId})` });
    const gM = el(svgEl, "g", { "clip-path": `url(#${clipId})` });
    const span = (w1 - w0) / DAY;
    // Past a year the labels would crowd each other, so a long history gets one per quarter, then one per year, with the year spelled out.
    const step = span <= 10 ? 1 : span <= 24 ? 2 : span <= 50 ? 5 : span <= 120 ? 7 : span <= 365 ? 30 : span <= 1100 ? 90 : 365;
    const tickLabel = (t: number): string => {
      const d = new Date(t);
      if (step === 365) return String(d.getFullYear());
      if (step === 90) return `${d.toLocaleDateString("en-US", { month: "short" })} '${String(d.getFullYear()).slice(2)}`;
      return fmt(t);
    };
    const d0 = new Date(w0);
    d0.setHours(0, 0, 0, 0);
    for (let dtc = new Date(d0), t = dtc.getTime(); t <= w1; dtc.setDate(dtc.getDate() + 1), t = dtc.getTime()) {
      const dw = new Date(t).getDay();
      if (dw === 0 || dw === 6) {
        const xa = Math.max(PL, X(t));
        const xb = Math.min(PL + PW, X(t + DAY));
        if (xb > xa) el(gG, "rect", { x: xa, y: 26, width: xb - xa, height: H - 26, fill: "#212123" });
      }
    }
    for (let dtd = new Date(d0), t2 = dtd.getTime(); t2 <= w1; dtd.setDate(dtd.getDate() + 1), t2 = dtd.getTime()) {
      const dd = new Date(t2);
      const pick = step === 365 ? dd.getDate() === 1 && dd.getMonth() === 0 : step === 90 ? dd.getDate() === 1 && dd.getMonth() % 3 === 0 : step === 30 ? dd.getDate() === 1 : step === 7 ? dd.getDay() === 1 : Math.round((t2 - d0.getTime()) / DAY) % step === 0;
      if (!pick) continue;
      const x = X(t2);
      // Every day label stays, to the end of the graph. The newest-commit line starts below the label row, so a day beside it does not collide.
      if (x < PL + 14 || x > PL + PW - 14) continue;
      el(gG, "line", { x1: x, x2: x, y1: 26, y2: H, stroke: "#2a2a2a" });
      el(gG, "text", { x, y: 23, "text-anchor": "middle", fill: "#7c7f85", "font-size": 11 }, tickLabel(t2));
    }
    if (SNAP >= w0 && SNAP <= w1) {
      const xn = X(SNAP);
      el(gG, "line", { x1: xn, x2: xn, y1: 26, y2: H, stroke: "#6a6a70", "stroke-dasharray": "3 4" });
            if (W > 640) el(gG, "text", { x: xn - 6, y: 9, "text-anchor": "end", fill: "#dcddde", "font-size": 10.5, "font-weight": 600 }, `newest commit ${fmt(SNAP)} ▸`);
    }
    for (const r of rows) el(gG, "line", { x1: 0, x2: W, y1: r.y + r.h, y2: r.y + r.h, stroke: "#2c2c2c" });

    const tipText = (key: string): string => {
      const gh = key.startsWith("g:") ? R.ghosts.find((x) => `g:${x.hash}` === key) : undefined;
      if (gh) return `${gh.name}\tmerged and deleted · ${plural(gh.n, "commit")} · into ${gh.into} ${fmtT(gh.ms)}`;
      const br = A.by.get(key);
      return br ? `${br.name}\tmerged ${A.info.get(br.name)?.at ? fmtT(A.info.get(br.name)!.at!) : ""} into ${A.info.get(br.name)?.into ?? ""}` : "";
    };
    /** One tick per commit, with a wider invisible target so it can be pointed at and clicked. */
    const ticks = (g: SVGElement, key: string, list: TreeCommit[], y1: number, y2: number, col: string): void => {
      for (const c of list) {
        const x = X(c.ms);
        if (x < PL || x > PL + PW) continue;
        const on = state.commit === c.hash && state.selected === key;
        const tip = `${c.hash}\t${c.message}\t${c.author ? `${nm(c.author)} · ` : ""}${fmtT(c.ms)}`;
        el(g, "line", { x1: x, x2: x, y1, y2, stroke: on ? "#fff" : col, "stroke-width": on ? 3 : 1.6, opacity: on ? 1 : 0.85, class: "bt-tk", "data-bk": key, "data-commit": c.hash, "data-tip": tip });
        el(g, "rect", { x: x - 4, y: y1 - 2, width: 8, height: y2 - y1 + 4, fill: "transparent", class: "bt-tkh", "data-bk": key, "data-commit": c.hash, "data-tip": tip, style: "cursor:pointer" });
      }
    };

    interface Mk {
      i: number;
      tr: number;
      x: number;
      col: string;
      h: string | null;
      k: string;
      nx?: number;
      /** A merged-and-deleted branch: its mark on the target line shows only on hover or selection. */
      gk?: boolean;
      /** Merged into the integration branch but not in the trunk yet. */
      wait?: boolean;
    }
    const merges: Mk[] = [];
    rows.forEach((r, i) => {
      const g = el(gL, "g", { class: "bt-ln", "data-i": i, "data-bk": r.key });
      const yy = r.cy;
      el(g, "rect", { x: 0, y: r.y, width: W, height: r.h, fill: "transparent" });
      if (r.kind === "mh") {
        el(g, "text", { x: PL + 6, y: yy + 4, fill: "#7c7f85", "font-size": 11 }, "squares on the trunk mark where each one merged");
        return;
      }
      if (r.kind === "gg") {
        if (!r.open)
          for (const gh of R.ghosts) {
            const x = X(gh.ms);
            if (x < PL || x > PL + PW) continue;
            el(g, "rect", { x: x - 5, y: yy - 5, width: 10, height: 10, rx: 2, fill: "#262626", stroke: GHOST, "stroke-width": 1.8, class: "bt-gk", "data-bk": `g:${gh.hash}`, "data-tip": tipText(`g:${gh.hash}`), style: "cursor:pointer" });
          }
        return;
      }
      if (r.kind === "ghost" && r.g) {
        const gh = r.g;
        const first = gh.commits.length ? Math.min(...gh.commits.map((c) => c.ms)) : gh.ms;
        const xf = X(gh.forkMs ?? first - 0.4 * DAY);
        const xe = X(gh.ms);
        const xs = Math.max(xf, PL);
        const xe2 = Math.max(xe, xs + 8);
        if (xf >= PL) el(g, "path", { d: `M${xf} ${yy - 11}V${yy}`, stroke: GHOST, "stroke-width": 2, fill: "none" });
        if (xe >= PL) {
          el(g, "line", { x1: xs, x2: xe2, y1: yy, y2: yy, stroke: GHOST, "stroke-width": 2, "stroke-linecap": "round", class: "bt-lp" });
          ticks(g, r.key, gh.commits, yy - 10, yy - 1, GHOST);
          el(g, "rect", { x: xe2 - 5, y: yy - 5, width: 10, height: 10, rx: 2, fill: GHOST });
          const tr = idx[gh.into];
          if (tr != null) merges.push({ i, tr, x: xe2, col: GHOST, h: null, k: r.key, gk: true });
          else el(g, "text", { x: xe2 + 10, y: yy + 4, fill: "#c3c6cc", "font-size": 11, class: "bt-gt", "data-bk": r.key }, `→ ${gh.into}`);
        } else el(g, "text", { x: PL + 4, y: yy - 8, fill: "#7c7f85", "font-size": 10.5 }, `◂ merged ${fmt(gh.ms)}`);
        if (xf > PL + PW) el(g, "text", { x: PL + PW - 4, y: yy - 8, "text-anchor": "end", fill: "#7c7f85", "font-size": 10.5 }, `starts ${fmt(gh.forkMs ?? first)} ▸`);
        return;
      }
      if (r.kind === "mg" || r.kind === "note" || !r.b) return;
      const b = r.b;
      const I = A.info.get(b.name)!;
      const col = COLOR[r.key];
      if (r.kind === "rel") {
        const f = relFacts(b);
        const xs0 = f.last ? X(f.last.ms) : X(b.forkMs ?? SNAP);
        el(g, "line", { x1: PL, x2: PL + PW, y1: yy, y2: yy, stroke: "#3a3a3e", "stroke-width": 1 });
        for (const h of f.rels) {
          const xr = X(h.ms);
          if (xr < PL || xr > PL + PW) continue;
          const rel = R.releases.find((x) => x.hash === h.hash);
          const rk = `rel:${b.name}@${h.hash}`;
          const tip = `${rel?.tag ?? `release ${h.hash}`}\t${fmtT(h.ms)}${rel && rel.nChanges != null ? ` · ${plural(rel.nChanges, "change")}` : ""}`;
          el(g, "circle", { cx: xr, cy: yy, r: 4.5, fill: "#262626", stroke: "#dcddde", "stroke-width": 2, class: "bt-rc", "data-bk": rk, "data-tip": tip, "pointer-events": "none" });
          el(g, "circle", { cx: xr, cy: yy, r: 10, fill: "transparent", class: "bt-rch", "data-bk": rk, "data-tip": tip, style: "cursor:pointer" });
        }
        const un = R.unreleased;
        if (un) {
          const xw0 = Math.max(xs0, PL) + 6;
          const xw1 = X(SNAP);
          const label = `Unreleased · ${plural(un.branches.length || un.merges || 1, un.branches.length ? "branch" : "merge")}`;
          const aria = `Unreleased: ${plural(un.branches.length, "branch")}, ${plural(un.nChanges ?? 0, "change")}. Press to list them.`;
          if (xw1 - 9 > xw0) el(g, "line", { x1: xw0, x2: xw1 - 9, y1: yy, y2: yy, stroke: "#f59f45", "stroke-width": 1.6, "stroke-dasharray": "4 4", opacity: 0.8, "pointer-events": "none" });
          el(g, "text", { x: xw1, y: yy - 14, "text-anchor": "end", fill: "#f59f45", "font-size": 11, "font-weight": 700, "pointer-events": "none" }, label);
          el(g, "circle", { cx: xw1, cy: yy, r: 7, fill: "#262626", stroke: "#f59f45", "stroke-width": 2.2, "stroke-dasharray": "3 2.2", class: "bt-un", "data-bk": `rel:${b.name}`, "data-tip": `Unreleased\t${plural(un.nChanges ?? 0, "change")} not in ${b.parent} yet`, tabindex: 0, role: "button", "aria-label": aria, style: "cursor:pointer" });
        }
        return;
      }
      if (r.kind === "trunk") {
        el(g, "line", { x1: PL, x2: PL + PW, y1: yy, y2: yy, stroke: col, "stroke-width": 2, "stroke-linecap": "round", class: "bt-lp" });
        if (b.commits.length) ticks(g, r.key, b.commits, yy - 9, yy + 9, col);
        else
          for (const gp of b.groups) {
            const xm = X((gp.a + gp.b) / 2);
            if (xm < PL || xm > PL + PW) continue;
            const h = 5 + Math.min(gp.n, 14) * 0.9;
            el(g, "line", { x1: xm, x2: xm, y1: yy - h, y2: yy + h, stroke: col, "stroke-width": 1.6, opacity: 0.8 });
          }
        return;
      }
      const openB = !I.into;
      const dash = R.hasOrigin && b.loc === "local";
      const xf = b.forkMs ? X(b.forkMs) : X((b.groups[0] || { a: SNAP }).a);
      const xe = X(I.end || SNAP);
      const cutL = xf < PL;
      const xs = Math.max(xf, PL);
      const xe2 = Math.max(xe, xs + 8);
      const strong = r.kind === "open";
      const sw = strong ? 4 : 2;
      if (!cutL) el(g, "path", { d: `M${xf} ${yy - (strong ? 16 : 11)}V${yy}`, stroke: col, "stroke-width": 2, fill: "none" });
      if (cutL && xe < PL && openB) el(g, "line", { x1: PL, x2: X(SNAP), y1: yy, y2: yy, stroke: col, "stroke-width": 1.2, "stroke-dasharray": "1 5", opacity: 0.55, "stroke-linecap": "round" });
      if (!(cutL && xe < PL)) {
        const bar = el(g, "line", { x1: xs, x2: xe2, y1: yy, y2: yy, stroke: col, "stroke-width": sw, "stroke-linecap": dash ? "butt" : "round", class: "bt-lp" });
        if (dash) bar.setAttribute("stroke-dasharray", "7 5");
      }
      if (b.commits.length) ticks(g, r.key, b.commits, yy - (strong ? 13 : 10), yy - (strong ? 3 : 1), col);
      else
        for (const gp of b.groups) {
          const xm = X((gp.a + gp.b) / 2);
          if (xm < PL || xm > PL + PW) continue;
          const h = 4 + Math.min(gp.n, 14) * 0.8;
          el(g, "line", { x1: xm, x2: xm, y1: yy - h - (strong ? 2 : 0), y2: yy - (strong ? 2 : 0), stroke: col, "stroke-width": 1.5, opacity: 0.85 });
        }
      if (openB && !(cutL && xe < PL)) {
        const xn2 = X(SNAP);
        if (xn2 - xe2 > 12) el(g, "line", { x1: xe2 + 9, x2: xn2, y1: yy, y2: yy, stroke: col, "stroke-width": 1.2, "stroke-dasharray": "1 5", opacity: 0.55, "stroke-linecap": "round" });
        el(g, "circle", { cx: xe2, cy: yy, r: 6.5, fill: "#262626", stroke: col, "stroke-width": 2.4 });
        if (b.wtInfo) {
          const wi = b.wtInfo;
          const tip = wi.total ? `${wi.name}\t${plural(wi.total, "file")} edited here and not in git yet` : `${wi.name}\tworktree checked out here, nothing uncommitted`;
          if (wi.total) {
            el(g, "line", { x1: xe2 + 7, x2: xe2 + 26, y1: yy, y2: yy, stroke: "#e6c84a", "stroke-width": 2, "stroke-dasharray": "3 3" });
            el(g, "rect", { x: xe2 + 26, y: yy - 11, width: 22, height: 22, rx: 5, fill: "rgba(230,200,74,.18)", stroke: "#e6c84a", "stroke-width": 1.8, "stroke-dasharray": "4 2.5", class: "bt-wtn", "data-bk": r.key, "data-tip": tip });
            el(g, "text", { x: xe2 + 37, y: yy + 4, "text-anchor": "middle", fill: "#e6c84a", "font-size": 11, "font-weight": 700, "pointer-events": "none" }, String(wi.total));
          } else el(g, "circle", { cx: xe2, cy: yy, r: 11, fill: "none", stroke: "#9a9aa2", "stroke-width": 1.5, "stroke-dasharray": "3 3", class: "bt-wtn", "data-bk": r.key, "data-tip": tip });
        }
      } else if (I.sq) {
        if (xe >= PL) el(g, "rect", { x: xe2 - 5, y: yy - 5, width: 10, height: 10, rx: 2, fill: "#262626", stroke: col, "stroke-width": 1.8, "stroke-dasharray": "2 2" });
      } else {
        if (xe >= PL) el(g, "rect", { x: xe2 - 5, y: yy - 5, width: 10, height: 10, rx: 2, fill: col });
        const tr = I.into == null ? undefined : idx[I.into];
        if (tr != null && xe >= PL) merges.push({ i, tr, x: xe2, col, h: I.hash, k: r.key, wait: b.inMain === false && rows[tr].key !== R.trunk });
      }
      if (cutL && xe < PL) el(g, "text", { x: PL + 4, y: yy - 8, fill: "#7c7f85", "font-size": 10.5 }, openB ? `◂ last commit ${fmt(I.end ?? SNAP)}, idle since` : `◂ merged ${fmt(I.end ?? SNAP)}`);
      else if (cutL) el(g, "text", { x: PL + 4, y: yy - 8, fill: "#7c7f85", "font-size": 10.5 }, `◂ started ${fmt(b.forkMs ?? SNAP)}`);
      else if (xf > PL + PW) el(g, "text", { x: PL + PW - 4, y: yy - 8, "text-anchor": "end", fill: "#7c7f85", "font-size": 10.5 }, `starts ${fmt(b.forkMs ?? SNAP)} ▸`);
    });
    merges.sort((a, b) => a.x - b.x);
    /* A merge square sits at the merge's true time. When squares crowd (zoomed out), they step up and down, never sideways. */
    const OFF = [0, -12, 12];
    const lastAt: Record<number, number[]> = {};
    /* Four or more squares within a few pixels of each other cannot be told apart: they collapse into one pill that opens a list. */
    const PILL_MIN = 4;
    const PILL_GAP = 14;
    const crowded = new Set<Mk>();
    const crowds: Mk[][] = [];
    {
      let run: Mk[] = [];
      const flush = (): void => {
        if (run.length >= PILL_MIN) {
          crowds.push(run);
          run.forEach((m) => crowded.add(m));
        }
        run = [];
      };
      for (const m of merges) {
        const prev = run[run.length - 1];
        if (m.gk || (prev && (prev.tr !== m.tr || m.x - prev.x > PILL_GAP))) flush();
        if (!m.gk) run.push(m);
      }
      flush();
    }
    for (const crowd of crowds) {
      const cx = (crowd[0].x + crowd[crowd.length - 1].x) / 2;
      const cy = rows[crowd[0].tr].cy;
      const waiting = crowd.filter((m) => m.wait).length;
      const w = 22 + String(crowd.length).length * 8;
      const g = el(gM, "g", { class: "bt-pill", tabindex: 0, role: "button", "data-pk": JSON.stringify(crowd.map((m) => m.k)), "data-tr": crowd[0].tr, "aria-label": `${crowd.length} branches merged here${waiting ? `, ${waiting} not in ${R.trunk || "main"} yet` : ""}. Press to list them.` });
      el(g, "rect", { x: cx - w / 2, y: cy - 10, width: w, height: 20, rx: 10, fill: "#262626", stroke: waiting ? "#f0a030" : "#8b929a", "stroke-width": 2, class: "bt-pb" });
      el(g, "text", { x: cx, y: cy + 4, "text-anchor": "middle", fill: "#fff", "font-size": 11.5, "font-weight": 700, "pointer-events": "none" }, String(crowd.length));
      if (waiting) el(g, "circle", { cx: cx + w / 2 - 1, cy: cy - 9, r: 4.5, fill: "#f0a030", stroke: "#262626", "stroke-width": 1.5, "pointer-events": "none" });
    }
    for (const m of merges) {
      if (crowded.has(m)) continue;
      const lv = (lastAt[m.tr] = lastAt[m.tr] ?? OFF.map(() => -1e9));
      let pick = lv.findIndex((x) => m.x - x >= 14);
      if (pick < 0) pick = lv.indexOf(Math.min(...lv));
      lv[pick] = m.x;
      m.nx = m.x;
      const my = rows[m.tr].cy + OFF[pick];
      if (m.gk) el(gM, "path", { d: `M${m.x} ${rows[m.i].cy - 6}V${my + 6}`, fill: "none", stroke: m.col, "stroke-width": 1.6, class: "bt-gc", "data-bk": m.k });
      if (m.wait) {
        // Merged into dev but not in the trunk yet: an amber dashed ring with the branch color inside.
        const wr = el(gM, "rect", { x: m.x - 7, y: my - 7, width: 14, height: 14, rx: 3, fill: "#262626", stroke: "#f0a030", "stroke-width": 2.2, "stroke-dasharray": "3.5 2", class: "bt-mk bt-wait", "data-i": m.i, "data-bk": m.k, "data-tip": `${tipText(m.k)}\tnot in ${R.trunk || "main"} yet` });
        wr.setAttribute("data-col", m.col);
        el(gM, "rect", { x: m.x - 2.5, y: my - 2.5, width: 5, height: 5, rx: 1.2, fill: m.col, "pointer-events": "none", class: "bt-wc", "data-bk": m.k });
      } else
        el(gM, "rect", { x: m.x - 6, y: my - 6, width: 12, height: 12, rx: 2.5, fill: m.col, stroke: "#262626", "stroke-width": 2, class: m.gk ? "bt-mk bt-gm" : "bt-mk", "data-i": m.i, "data-bk": m.k, "data-tip": tipText(m.k) });
    }
    const byH: Record<string, Mk[]> = {};
    for (const m of merges) if (m.h && !crowded.has(m)) (byH[m.h] = byH[m.h] || []).push(m);
    for (const k of Object.keys(byH)) {
      const ms = byH[k];
      if (ms.length < 2) continue;
      const xs = ms.map((m) => m.nx ?? m.x);
      const x0 = Math.min(...xs) - 6;
      const x1 = Math.max(...xs) + 6;
      const yb = rows[ms[0].tr].cy + 22;
      el(gM, "path", { d: `M${x0} ${yb - 3}V${yb}H${x1}V${yb - 3}`, fill: "none", stroke: "#dcddde", "stroke-width": 1.4 });
      el(gM, "text", { x: (x0 + x1) / 2, y: yb + 11, "text-anchor": "middle", fill: "#a0a3a8", "font-size": 10 }, `one merge of ${ms.length}`);
    }
    const gh = el(svgEl, "g", { "data-r": "guide", visibility: "hidden" });
    el(gh, "line", { "data-r": "gl", y1: 26, y2: H, stroke: "#8a8a92", "stroke-dasharray": "2 3" });
    el(gh, "text", { "data-r": "gt", y: H - 6, "text-anchor": "middle", fill: "#dcddde", "font-size": 10.5, "font-weight": 600 });
    geo = { PL, PW, w0, w1 };
    // Over a year the bare month and day are ambiguous, so spell the year out.
    const fmtR = (t: number): string => ((w1 - w0) / DAY > 365 ? new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : fmt(t));
    $("rng").textContent = `${fmtR(w0)} to ${fmtR(w1)}`;
    $("zl").textContent = `×${((tMax - tMin) / (w1 - w0)).toFixed(1)}`;
    fitScrolls();
    paint();
    drawBrush();
  };

  /* selection highlight, hover, and the details panel on the right */
  const sideEl = $("side");
  const tipEl = $("tip");
  const keyAttr = (k: string): string => `[data-bk="${k.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"]`;
  const filesCache = new Map<string, CommitFileLine[] | "error">();
  const filesLoading = new Set<string>();

  const crowdKeys = (g: Element): string[] => {
    try {
      const v = JSON.parse(g.getAttribute("data-pk") ?? "[]");
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  };

  const paint = (): void => {
    const si = state.selected != null ? idxOf(state.selected) : -1;
    const act: number | null = si >= 0 ? si : null;
    const isT = (r: Row): boolean => r.kind === "trunk" || r.kind === "rel" || r.kind === "mh" || r.kind === "mg" || r.kind === "gg" || r.kind === "note";
    railEl.querySelectorAll<HTMLElement>(".bt-row").forEach((e) => {
      const i = Number(e.getAttribute("data-i"));
      const r = rows[i];
      if (!r) return;
      e.classList.toggle("sel", si === i);
      e.classList.toggle("dim", act != null && i !== act && !isT(r));
      const zb = e.querySelector<HTMLElement>(".bt-zoom");
      const zOn = state.zoomed != null && state.zoomed === r.key;
      e.classList.toggle("zm", zOn);
      if (zb) {
        zb.setAttribute("aria-pressed", zOn ? "true" : "false");
        zb.textContent = zOn ? "⌕ Close" : "⌕ Zoom";
      }
    });
    railEl.querySelectorAll<SVGElement>(".bt-cn").forEach((p) => p.setAttribute("stroke", p.getAttribute("data-bk") === state.selected ? "#fff" : (p.getAttribute("data-col") ?? "#7d7d86")));
    // The release or unreleased entry that is open: a solid white ring around a release, a solid amber edge on the unreleased one.
    lanesEl.querySelectorAll<SVGElement>(".bt-rc").forEach((c) => {
      const on = c.getAttribute("data-bk") === state.selected;
      c.setAttribute("r", on ? "6.5" : "4.5");
      c.setAttribute("stroke", on ? "#fff" : "#dcddde");
      c.setAttribute("stroke-width", on ? "3" : "2");
    });
    lanesEl.querySelectorAll<SVGElement>(".bt-un").forEach((c) => {
      const on = c.getAttribute("data-bk") === state.selected;
      c.setAttribute("r", on ? "8" : "7");
      c.setAttribute("stroke-width", on ? "3" : "2.2");
      if (on) c.removeAttribute("stroke-dasharray");
      else c.setAttribute("stroke-dasharray", "3 2.2");
    });
    lanesEl.querySelectorAll<SVGElement>(".bt-ln").forEach((g) => {
      const i = Number(g.getAttribute("data-i"));
      g.style.opacity = act != null && i !== act && !isT(rows[i]) ? "0.25" : "1";
    });
    lanesEl.querySelectorAll<SVGElement>(".bt-gm, .bt-gc, .bt-gt").forEach((m) => m.classList.toggle("on", m.getAttribute("data-bk") === state.selected));
    lanesEl.querySelectorAll<SVGElement>(".bt-mk:not(.bt-gm)").forEach((m) => {
      const i = Number(m.getAttribute("data-i"));
      const on = act === i;
      m.style.opacity = act != null && !on ? "0.3" : "1";
      const wait = m.classList.contains("bt-wait");
      m.setAttribute("stroke", on ? "#fff" : wait ? "#f0a030" : "#262626");
      m.setAttribute("stroke-width", on ? "2.5" : wait ? "2.2" : "2");
    });
    lanesEl.querySelectorAll<SVGElement>(".bt-wc").forEach((m) => {
      const i = rows.findIndex((r) => r.key === m.getAttribute("data-bk"));
      m.style.opacity = act != null && act !== i ? "0.3" : "1";
    });
    lanesEl.querySelectorAll<SVGElement>(".bt-pill").forEach((g) => {
      const on = state.selected != null && crowdKeys(g).includes(state.selected);
      g.querySelector(".bt-pb")?.setAttribute("stroke", on ? "#fff" : g.querySelector(".bt-pb + text + circle") ? "#f0a030" : "#8b929a");
    });
    lanesEl.querySelectorAll<SVGElement>(".bt-gk").forEach((m) => {
      const on = m.getAttribute("data-bk") === state.selected;
      m.setAttribute("stroke", on ? "#fff" : GHOST);
      m.style.opacity = state.selected != null && state.selected.startsWith("g:") && !on ? "0.35" : "1";
    });
    lanesEl.querySelectorAll<SVGElement>(".bt-tk").forEach((t) => {
      const on = t.getAttribute("data-commit") === state.commit && t.getAttribute("data-bk") === state.selected;
      t.setAttribute("stroke-width", on ? "3" : "1.6");
      if (on) t.setAttribute("stroke", "#fff");
      else t.setAttribute("stroke", COLOR[t.getAttribute("data-bk") ?? ""] ?? GHOST);
    });
    drawSide();
  };
  /* Text that does not fit is clipped with a soft fade and slides to show the rest while its row is hovered or focused. */
  const slides = new WeakMap<HTMLElement, Animation>();
  const fitScrolls = (): void => {
    railEl.querySelectorAll<HTMLElement>(".bt-scr").forEach((box) => {
      const inner = box.firstElementChild as HTMLElement | null;
      box.classList.toggle("ov", !!inner && inner.scrollWidth > box.clientWidth + 1);
    });
  };
  const slideRow = (row: Element | null, on: boolean): void => {
    if (!row || (on && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)) return;
    row.querySelectorAll<HTMLElement>(".bt-scr.ov").forEach((box) => {
      const inner = box.firstElementChild as HTMLElement;
      slides.get(inner)?.cancel();
      slides.delete(inner);
      if (!on || typeof inner.animate !== "function") return;
      const dx = inner.scrollWidth - box.clientWidth;
      slides.set(inner, inner.animate([{ transform: "translateX(0)" }, { transform: `translateX(${-dx}px)` }], { duration: Math.max(1400, dx * 30), delay: 200, direction: "alternate", iterations: Infinity, easing: "ease-in-out" }));
    });
  };
  railEl.addEventListener("pointerover", (e) => slideRow((e.target as Element).closest?.(".bt-row") ?? null, true));
  railEl.addEventListener("pointerout", (e) => slideRow((e.target as Element).closest?.(".bt-row") ?? null, false));
  railEl.addEventListener("focusin", (e) => slideRow((e.target as Element).closest?.(".bt-row") ?? null, true));
  railEl.addEventListener("focusout", (e) => slideRow((e.target as Element).closest?.(".bt-row") ?? null, false));
  /** Hover touches only the pointed-at elements: a soft highlight and a thicker lane. Nothing dims. */
  const setHov = (k: string | null): void => {
    if (k === hovKey) return;
    root.querySelectorAll(".hv").forEach((e) => e.classList.remove("hv"));
    hovKey = k;
    if (k) root.querySelectorAll(keyAttr(k)).forEach((e) => e.classList.add("hv"));
  };
  const pickKey = (k: string, commit: string | null = null): void => {
    if (state.selected === k && commit == null) {
      state.selected = null;
      state.commit = null;
    } else {
      state.selected = k;
      state.commit = commit;
    }
    paint();
  };
  const ensureFiles = (hash: string): void => {
    if (!opts.loadFiles || filesCache.has(hash) || filesLoading.has(hash)) return;
    filesLoading.add(hash);
    opts
      .loadFiles(hash)
      .then((f) => filesCache.set(hash, f))
      .catch(() => filesCache.set(hash, "error"))
      .finally(() => {
        filesLoading.delete(hash);
        if (state.commit === hash) drawSide();
      });
  };
  const facts = (k: string): { title: string; badges: string; lines: string[]; commits: TreeCommit[]; fit: boolean } | null => {
    if (k.startsWith("rel:") && k.includes("@")) {
      const [nm, hash] = k.slice(4).split("@");
      const d = A.by.get(nm);
      const rr = R.releases.find((x) => x.hash === hash);
      if (!d || !rr) return null;
      const carried = rr.nChanges == null ? "The history before this is not loaded, so what it carried is not known." : `<b>${plural(rr.nChanges, "change")}</b>${rr.merges ? ` · ${plural(rr.merges, "merge")}` : ""}`;
      return { title: rr.tag ?? `Release ${rr.hash}`, badges: "", lines: [`copied to ${esc(d.parent)} ${fmtT(rr.ms)}`, carried, ...(rr.branches.length ? [`from <b>${esc(rr.branches.join(", "))}</b>`] : [])], commits: rr.changes, fit: false };
    }
    if (k.startsWith("rel:")) {
      const d = A.by.get(k.slice(4));
      if (!d) return null;
      const f = relFacts(d);
      const un = R.unreleased;
      if (un) return { title: "Unreleased", badges: "", lines: [`in ${esc(d.name)}, not in ${esc(d.parent)} yet${f.last ? ` · since ${esc(R.releases[0]?.tag ?? fmtT(f.last.ms))}` : ""}`, `<b>${plural(un.nChanges ?? 0, "change")}</b>${un.merges ? ` · ${plural(un.merges, "merge")}` : ""}`, ...(un.branches.length ? [`from <b>${esc(un.branches.join(", "))}</b>`] : [])], commits: un.changes, fit: false };
      return { title: `${d.name} → ${d.parent}`, badges: "", lines: [f.last ? `last copied to ${esc(d.parent)} ${fmtT(f.last.ms)}, ${plural(f.rels.length, "time")} in all` : `never copied to ${esc(d.parent)}`, f.waiting ? `<b>${plural(f.waiting, "commit")}</b> in ${esc(d.name)} that ${esc(d.parent)} does not have yet` : `everything in ${esc(d.name)} is in ${esc(d.parent)}`], commits: f.waitingCommits, fit: false };
    }
    if (k.startsWith("g:")) {
      const g = R.ghosts.find((x) => `g:${x.hash}` === k);
      if (!g) return null;
      return { title: g.name, badges: '<span class="bt-chip gh">merged and deleted</span>', lines: [`merged into <b>${esc(g.into)}</b> on ${fmtT(g.ms)}`, `merge commit <b class="mono">${esc(g.hash)}</b>`, `${plural(g.n, "commit")} came in with it. The branch itself is gone.`], commits: g.commits, fit: true };
    }
    const b = A.by.get(k);
    const I = A.info.get(k);
    if (!b || !I) return null;
    const fs: string[] = [];
    if (b.trunk) fs.push("main line");
    else if (b.target) fs.push("integration branch");
    else if (I.into) fs.push(`merged into <b>${esc(I.into)}</b>${I.at ? ` on ${fmtT(I.at)}` : ""}${I.by ? ` by <b>${esc(nm(I.by))}</b>` : ""} (the square on that line)`);
    else fs.push("<b>open</b>, not merged yet");
    if (b.parent) fs.push(`forked from <b>${esc(b.parent)}</b>${b.forkMs ? ` on ${fmtT(b.forkMs)}` : ""}`);
    if (b.nOwn) fs.push(`${plural(b.nOwn, "commit")}${authorsOf(b).length ? ` by <b>${esc(authorsOf(b).join(", "))}</b>` : ""}, last ${fmtT(b.tipMs ?? SNAP)}`);
    if (b.wt) fs.push("checked out in its own worktree, so git will not let you delete it yet");
    if (b.dirty) fs.push(b.wtInfo ? `<b>${plural(b.dirty, "file")}</b> edited in the worktree <b>${esc(b.wtInfo.name)}</b> and not committed yet` : `<b>${plural(b.dirty, "file")}</b> changed but not committed, on no branch yet`);
    if (I.sq) fs.push(`git sees no merge commit but its changes seem to be in ${esc(I.into)}`);
    if (I.oct.length) fs.push(`merged in one commit together with ${I.oct.map(esc).join(", ")}`);
    if (b.gone && !I.via) fs.push(`<b>${esc(remote)} deleted its copy but it never merged. Work now lives only on this Mac.</b>`);
    if (b.sync && b.sync.ahead) fs.push(`${plural(b.sync.ahead, "commit")} not pushed`);
    if (b.sync && b.sync.behind) fs.push(`${plural(b.sync.behind, "commit")} to pull`);
    return { title: b.name, badges: chips(b), lines: fs, commits: b.commits, fit: !b.trunk };
  };
  const commitRow = (c: TreeCommit): string => {
    const on = state.commit === c.hash;
    let body = "";
    if (on) {
      const f = filesCache.get(c.hash);
      let list = "";
      if (!opts.loadFiles) list = "";
      else if (f === "error") list = '<span class="err">Could not load the files for this commit.</span>';
      else if (!f) list = '<span class="ld"><i class="bt-spin"></i>Loading files…</span>';
      else if (!f.length) list = '<span class="ld">No file changes (a merge commit).</span>';
      else list = f.map((x) => `<span>${x.add == null ? "binary" : `<b>+${x.add}</b> <s>−${x.del}</s>`} ${esc(x.path)}</span>`).join("");
      body = `<div class="fl">${list}<span class="by">${c.author ? `${esc(nm(c.author))} · ` : ""}${fmtT(c.ms)}</span></div>`;
    }
    return `<div class="bt-cm${on ? " on" : ""}" data-commit="${esc(c.hash)}" tabindex="0" role="button" aria-expanded="${on}"><code>${esc(c.hash)}</code><span class="m">${esc(c.message)}</span><span class="w2" title="${esc(fmtT(c.ms))} · ${rel(c.ms)}">${when(c.ms)}</span>${body}</div>`;
  };
  const drawSide = (): void => {
    const k = state.selected;
    const f = k != null ? facts(k) : null;
    sideEl.classList.toggle("has", !!f);
    if (!f) {
      let o = 0;
      let m = 0;
      for (const b of R.branches) {
        if (b.carried || A.info.get(b.name)!.trunkish) continue;
        if (A.info.get(b.name)!.into) m++;
        else o++;
      }
      sideEl.innerHTML = `<div class="bt-empty"><b>${o} open, ${m} merged${R.ghosts.length ? `, ${R.ghosts.length} merged and deleted` : ""}.</b><span>Each card is one branch. Its lane is the bar on the same row. Click a card, a commit tick or a merge square to see its commits here.</span></div>`;
      return;
    }
    const sorted = [...f.commits].sort((a, c) => c.ms - a.ms);
    sideEl.innerHTML =
      `<div class="bt-sh"><div class="t"><h3>${esc(f.title)}</h3><button class="bt-btn" type="button" data-r="clr">Clear</button></div>` +
      (f.badges ? `<div class="bt-w">${f.badges}</div>` : "") +
      `<div class="f">${f.lines.map((l) => `<span>${l}</span>`).join("")}</div>` +
      (f.fit ? '<div class="acts"><button class="bt-btn" type="button" data-r="fit">Fit to branch</button></div>' : "") +
      "</div>" +
      (sorted.length ? `<div class="bt-sb"><h4>Commits · newest first</h4>${sorted.map(commitRow).join("")}${f.commits.length < (A.by.get(k!)?.nOwn ?? 0) ? `<div class="bt-more">Showing the newest ${f.commits.length} of ${A.by.get(k!)!.nOwn}.</div>` : ""}</div>` : "");
    if (state.commit) ensureFiles(state.commit);
  };

  /* overview strip with the draggable window */
  let OW = 0;
  const OH = 40;
  const drawBrush = (): void => {
    const bb = ovs.querySelector('[data-r="bb"]');
    if (!bb) return;
    const xa = ((w0 - tMin) / (tMax - tMin)) * OW;
    const xb = ((w1 - tMin) / (tMax - tMin)) * OW;
    bb.setAttribute("x", String(xa));
    bb.setAttribute("width", String(Math.max(8, xb - xa)));
    ovs.querySelector('[data-r="bl"]')!.setAttribute("x", String(xa - 1));
    ovs.querySelector('[data-r="br"]')!.setAttribute("x", String(xb - 4));
    const full = w0 <= tMin + DAY && w1 >= tMax - DAY;
    root.querySelectorAll<HTMLElement>('[data-r="z"] .bt-btn').forEach((b) => {
      const k = b.getAttribute("data-bk");
      b.setAttribute("aria-pressed", String(k === "full" ? full : k === "last" ? !full && w1 >= tMax - DAY : false));
    });
  };
  const drawOverview = (): void => {
    OW = Math.max(300, (ovs.parentNode as HTMLElement).clientWidth - 16);
    ovs.setAttribute("width", String(OW));
    ovs.innerHTML = "";
    const n = Math.max(1, Math.round((tMax - tMin) / DAY));
    const bars = new Array<number>(n).fill(0);
    for (const b of R.branches)
      for (const g of b.groups) {
        const a = Math.floor((g.a - tMin) / DAY);
        const z = Math.floor((g.b - tMin) / DAY);
        for (let i = a; i <= z; i++) if (bars[i] != null) bars[i] += g.n / (z - a + 1);
      }
    const mx = Math.max(...bars) || 1;
    const bw = OW / n;
    bars.forEach((v, i) => {
      const h = v ? 3 + Math.sqrt(v / mx) * (OH - 14) : 0;
      if (h) el(ovs, "rect", { x: i * bw + 0.5, y: OH - 3 - h, width: Math.max(bw - 1, 1.5), height: h, rx: 1, fill: "#55555c" });
    });
    el(ovs, "line", { x1: 0, x2: OW, y1: OH - 2, y2: OH - 2, stroke: "#3a3a3a" });
    let last = -99;
    for (let t = tMin; t < tMax; t += DAY) {
      const dd = new Date(t);
      if (dd.getDate() === 1 || t - tMin < DAY) {
        const x = ((t - tMin) / (tMax - tMin)) * OW;
        if (x - last > 50) {
          el(ovs, "text", { x: x + 3, y: 10, fill: "#7c7f85", "font-size": 10 }, (tMax - tMin) / DAY > 365 ? `${dd.toLocaleDateString("en-US", { month: "short" })} '${String(dd.getFullYear()).slice(2)}` : dd.toLocaleDateString("en-US", { month: "short" }));
          last = x;
        }
      }
    }
    const br = el(ovs, "g", {});
    el(br, "rect", { "data-r": "bb", y: 0, height: OH, rx: 5, fill: "#a78bfa", opacity: 0.18, stroke: "#a78bfa", "stroke-width": 1.2, style: "cursor:grab" });
    el(br, "rect", { "data-r": "bl", y: 8, width: 5, height: OH - 16, rx: 2.5, fill: "#a78bfa", style: "cursor:ew-resize" });
    el(br, "rect", { "data-r": "br", y: 8, width: 5, height: OH - 16, rx: 2.5, fill: "#a78bfa", style: "cursor:ew-resize" });
    drawBrush();
  };

  /* zoom buttons */
  const header = (): void => {
    $("z").innerHTML =
      '<button class="bt-btn" type="button" data-k="out" aria-label="Zoom out">−</button><button class="bt-btn" type="button" data-k="full" aria-pressed="false">Full</button><button class="bt-btn" type="button" data-k="last" aria-pressed="false">Last commit</button><button class="bt-btn" type="button" data-k="in" aria-label="Zoom in">+</button><span class="bt-zl" data-r="zl" title="Zoom level">×1.0</span>';
  };

  /* events */
  const rowIndex = (target: EventTarget | null): number | null => {
    const t = target as Element | null;
    const r = t?.closest?.(".bt-row");
    const ln = t?.closest?.(".bt-ln");
    const i = r ? Number(r.getAttribute("data-i")) : ln ? Number(ln.getAttribute("data-i")) : null;
    return i != null && Number.isFinite(i) ? i : null;
  };
  const toggleGroup = (key: string): void => {
    state.open[key] = !state.open[key];
    draw();
  };
  /* The worktree pill's menu: where the folder is and what is uncommitted in it. Fixed to the pill so the scrolling rail cannot clip it. */
  let wtMenu: HTMLElement | null = null;
  let wtMenuBtn: HTMLElement | null = null;
  const closeWtMenu = (): void => {
    if (!wtMenu) return;
    wtMenu.remove();
    wtMenuBtn?.setAttribute("aria-expanded", "false");
    lanesEl.querySelectorAll(".bt-wtn.on").forEach((n) => n.classList.remove("on"));
    wtMenu = null;
    wtMenuBtn = null;
  };
  /** A path as one shell word, quoted only when it has characters the shell would split on. */
  const shq = (p: string): string => (/^[\w@%+=:,./~-]+$/.test(p) ? p : `'${p.replace(/'/g, "'\\''")}'`);
  const copyText = (text: string, btn: HTMLElement): void => {
    const done = (msg: string): void => {
      const was = btn.textContent;
      btn.textContent = msg;
      setTimeout(() => {
        if (btn.isConnected) btn.textContent = was;
      }, 1200);
    };
    try {
      void navigator.clipboard.writeText(text).then(
        () => done("Copied"),
        () => done("Copy blocked")
      );
    } catch {
      done("Copy blocked");
    }
  };
  const openWtMenu = (btn: HTMLElement, key: string): void => {
    const b = A.by.get(key);
    const w = b?.wtInfo;
    if (!w) return;
    closeWtMenu();
    const nNew = w.files.filter((f) => f.status === "new").length;
    const nChanged = w.files.length - nNew;
    const list = w.files
      .map((f) => `<div><span class="k ${f.status === "new" ? "n" : "m"}">${f.status === "new" ? "?" : "M"}</span><span>${esc(f.path)}</span></div>`)
      .join("");
    const more = w.total > w.files.length ? `<div class="more">+ ${w.total - w.files.length} more</div>` : "";
    const edits = w.total
      ? `<div class="lbl"><span>Edits not committed</span><span>${nChanged ? `${nChanged} changed` : ""}${nChanged && nNew ? " · " : ""}${nNew ? `${nNew} new` : ""}</span></div><div class="files">${list}${more}</div>`
      : `<div class="lbl"><span>Edits not committed</span></div><div class="none">Nothing. Everything here is committed.</div>`;
    const m = document.createElement("div");
    m.className = "bt-wtm";
    m.setAttribute("role", "dialog");
    m.setAttribute("aria-label", `Worktree ${w.name}`);
    m.innerHTML =
      `<div class="sec"><div class="lbl"><span>Worktree folder</span></div><div class="path"><code title="${esc(w.path)}"><bdi>${esc(w.path)}</bdi></code><button type="button" class="bt-btn" data-wa="path">Copy</button></div></div>` +
      `<div class="sec">${edits}</div>` +
      `<div class="sec"><div class="acts"><button type="button" class="bt-btn" data-wa="cd">Copy cd command</button></div></div>`;
    root.appendChild(m);
    const r = btn.getBoundingClientRect();
    const mw = Math.min(380, window.innerWidth - 16);
    m.style.width = `${mw}px`;
    m.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - mw - 8))}px`;
    const below = r.bottom + 6;
    m.style.top = `${below}px`;
    const mh = m.getBoundingClientRect().height;
    if (below + mh > window.innerHeight - 8) m.style.top = `${Math.max(8, r.top - mh - 6)}px`;
    m.style.transformOrigin = `${Math.max(0, r.left - parseFloat(m.style.left) + 18)}px ${parseFloat(m.style.top) > r.top ? "0" : "100%"}`;
    requestAnimationFrame(() => m.classList.add("open"));
    btn.setAttribute("aria-expanded", "true");
    wtMenu = m;
    wtMenuBtn = btn;
    lanesEl.querySelectorAll(`.bt-wtn${keyAttr(key)}`).forEach((n) => n.classList.add("on"));
    m.querySelectorAll<HTMLElement>("[data-wa]").forEach((x) =>
      x.addEventListener("click", (ev) => {
        ev.stopPropagation();
        copyText(x.getAttribute("data-wa") === "cd" ? `cd ${shq(w.path)}` : w.path, x);
      })
    );
  };
  /* The Zoom button: one branch drawn big over the graph, with every commit labelled. The normal graph underneath is not touched. */
  const boardEl = root.querySelector<HTMLElement>(".bt-board")!;
  const zoomEl = document.createElement("div");
  zoomEl.className = "bt-zv";
  zoomEl.hidden = true;
  boardEl.appendChild(zoomEl);
  /* A crowd pill opens a list of the branches it stands for. Pointing at a row lights that branch up; clicking it selects the branch. */
  const popEl = document.createElement("div");
  popEl.className = "bt-pp";
  popEl.hidden = true;
  popEl.setAttribute("role", "dialog");
  boardEl.appendChild(popEl);
  let popPill: Element | null = null;
  let popTimer: ReturnType<typeof setTimeout> | undefined;
  const closePop = (): void => {
    clearTimeout(popTimer);
    popEl.classList.remove("open");
    popEl.hidden = true;
    popEl.innerHTML = "";
    popPill?.setAttribute("aria-expanded", "false");
    popPill = null;
    setHov(null);
  };
  const openPop = (g: Element): void => {
    clearTimeout(popTimer);
    if (popPill === g && !popEl.hidden) return;
    const keys = crowdKeys(g);
    const into = rows[Number(g.getAttribute("data-tr"))]?.key ?? "";
    const list = keys.map((k) => ({ k, b: A.by.get(k), col: COLOR[k] ?? "#8b929a", at: A.info.get(k)?.at ?? 0 })).filter((x) => x.b);
    const waiting = list.filter((x) => x.b!.inMain === false && into !== R.trunk).length;
    popEl.innerHTML =
      `<div class="pph">${list.length} merged into <b>${esc(into)}</b> close together${waiting ? ` · <span class="w">${waiting} not in ${esc(R.trunk || "main")} yet</span>` : ""}</div>` +
      list
        .sort((a, b) => b.at - a.at)
        .map((x) => {
          const wait = x.b!.inMain === false && into !== R.trunk;
          return `<button type="button" class="ppr${state.selected === x.k ? " sel" : ""}" data-pk="${esc(x.k)}"><i class="${wait ? "w" : ""}" style="--c:${x.col}"></i><span class="n">${esc(x.b!.name)}</span><span class="t">${x.at ? esc(fmtT(x.at)) : ""}</span><span class="s ${wait ? "w" : "ok"}">${wait ? `not in ${esc(R.trunk || "main")} yet` : `in ${esc(R.trunk || "main")} ✓`}</span></button>`;
        })
        .join("") +
      `<div class="ppf">Point at a branch to light it up. Click to select it.</div>`;
    popEl.hidden = false;
    const br = boardEl.getBoundingClientRect();
    const gr = g.getBoundingClientRect();
    popEl.style.left = `${Math.max(8, Math.min(gr.left - br.left - 8, br.width - popEl.offsetWidth - 8))}px`;
    popEl.style.top = `${gr.bottom - br.top + 2}px`;
    popPill = g;
    g.setAttribute("aria-expanded", "true");
    requestAnimationFrame(() => popEl.classList.add("open"));
  };
  const holdPop = (): void => clearTimeout(popTimer);
  const leavePop = (): void => {
    clearTimeout(popTimer);
    popTimer = setTimeout(closePop, 160);
  };
  lanesEl.addEventListener("pointerover", (e) => {
    const g = (e.target as Element | null)?.closest?.(".bt-pill");
    if (g) openPop(g);
  });
  lanesEl.addEventListener("pointerout", (e) => {
    if ((e.target as Element | null)?.closest?.(".bt-pill")) leavePop();
  });
  popEl.addEventListener("pointerenter", holdPop);
  popEl.addEventListener("pointerleave", leavePop);
  popEl.addEventListener("pointerover", (e) => {
    const r = (e.target as Element | null)?.closest?.<HTMLElement>(".ppr");
    setHov(r?.getAttribute("data-pk") ?? null);
  });
  popEl.addEventListener("click", (e) => {
    const r = (e.target as Element | null)?.closest?.<HTMLElement>(".ppr");
    const k = r?.getAttribute("data-pk");
    if (!k) return;
    e.stopPropagation();
    handled.add(e);
    closePop();
    pickKey(k);
  });
  lanesEl.addEventListener("keydown", (e) => {
    const un = (e.target as Element | null)?.closest?.(".bt-un");
    if (un && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      pickKey(un.getAttribute("data-bk")!);
      return;
    }
    const g = (e.target as Element | null)?.closest?.(".bt-pill");
    if (g && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      popPill === g && !popEl.hidden ? closePop() : openPop(g);
    }
  });
  const clip = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
  const zoomSvg = (k: string, b: TreeBranch, I: Info): string => {
    const col = COLOR[k] ?? "#6ea8fe";
    // b.commits is newest first in git order; reversing keeps that order even when commits share a timestamp.
    const list = [...b.commits].reverse();
    const n = list.length;
    const W = 760;
    const H = 280;
    const y = 150;
    const x0 = 100;
    const reserve = I.into ? 120 : b.wtInfo ? 160 : 50;
    const x1 = W - reserve;
    const px = (i: number): number => (n > 1 ? x0 + (i * (x1 - x0)) / (n - 1) : (x0 + x1) / 2);
    const every = Math.max(1, Math.ceil(n / 9));
    const labelled = (i: number): boolean => i === n - 1 || (i % every === 0 && n - 1 - i >= every);
    const o: string[] = [];
    if (b.parent) {
      o.push(`<text x="14" y="30">forked from <tspan font-weight="700" style="fill:var(--bt-tx)">${esc(b.parent)}</tspan>${b.forkMs ? ` · ${esc(fmtT(b.forkMs))}` : ""}</text>`);
      o.push(`<line x1="14" y1="46" x2="46" y2="46" stroke="#8b929a" stroke-width="3"/>`);
      o.push(`<path d="M46 46C64 46 64 ${y} ${x0 - 14} ${y}" fill="none" stroke="${col}" stroke-width="4"/>`);
    }
    o.push(`<line x1="${x0 - 14}" y1="${y}" x2="${x1}" y2="${y}" stroke="${col}" stroke-width="4" stroke-linecap="round"/>`);
    let side = 0;
    list.forEach((c, i) => {
      const x = px(i);
      if (!labelled(i)) {
        o.push(c.unpushed
          ? `<circle cx="${x}" cy="${y}" r="5.5" fill="#262626" stroke="#f0a030" stroke-width="2.5" stroke-dasharray="3 2"><title>${esc(`${c.hash} ${c.message} (not pushed)`)}</title></circle>`
          : `<circle cx="${x}" cy="${y}" r="4.5" fill="${col}"><title>${esc(`${c.hash} ${c.message}`)}</title></circle>`);
        return;
      }
      const up = side++ % 2 === 0;
      o.push(c.unpushed
        ? `<circle cx="${x}" cy="${y}" r="8" fill="#262626" stroke="#f0a030" stroke-width="3.5" stroke-dasharray="5 3"/>`
        : `<circle cx="${x}" cy="${y}" r="8" fill="#262626" stroke="${col}" stroke-width="3.5"/>`);
      o.push(`<text class="zh" x="${x}" y="${up ? y - 40 : y + 46}" text-anchor="middle">${esc(c.hash)}${c.unpushed ? " ↑ not pushed" : ""}</text>`);
      o.push(`<text class="zm" x="${x}" y="${up ? y - 24 : y + 62}" text-anchor="middle"><title>${esc(c.message)}</title>${esc(clip(c.message, 24))}</text>`);
      o.push(`<text x="${x}" y="${up ? y + 28 : y - 16}" text-anchor="middle">${esc(when(c.ms))}</text>`);
    });
    if (I.into) {
      const xm = x1 + 70;
      // The line to the integration branch leaves from the commit the merge took in; later commits stay on the branch.
      const mi = I.side ? list.findIndex((c) => c.hash === I.side) : -1;
      const xs = mi >= 0 && mi < n - 1 ? px(mi) : x1;
      o.push(`<path d="M${xs} ${y}C${xs + 36} ${y} ${xm - 30} 46 ${xm} 46" fill="none" stroke="${col}" stroke-width="3"/>`);
      o.push(`<line x1="${xm}" y1="46" x2="${W - 8}" y2="46" stroke="#dcddde" stroke-width="3" opacity=".7"/>`);
      o.push(`<rect x="${xm - 8}" y="38" width="16" height="16" rx="3" fill="${col}"/>`);
      o.push(`<text x="${W - 8}" y="24" text-anchor="end">merged into <tspan font-weight="700" style="fill:var(--bt-tx)">${esc(I.into)}</tspan>${I.at ? ` · ${esc(fmtT(I.at))}` : ""}</text>`);
    } else if (b.wtInfo) {
      const w = b.wtInfo;
      if (w.total) {
        o.push(`<line x1="${x1 + 10}" y1="${y}" x2="${x1 + 54}" y2="${y}" stroke="#e6c84a" stroke-width="3" stroke-dasharray="5 5"/>`);
        o.push(`<rect x="${x1 + 54}" y="${y - 22}" width="44" height="44" rx="9" fill="rgba(230,200,74,.18)" stroke="#e6c84a" stroke-width="2.5" stroke-dasharray="7 4"/>`);
        o.push(`<text x="${x1 + 76}" y="${y + 7}" text-anchor="middle" style="fill:#e6c84a;font:700 20px sans-serif">${w.total}</text>`);
        o.push(`<text x="${x1 + 76}" y="${y + 44}" text-anchor="middle" style="fill:#e6c84a">edits in worktree</text>`);
        o.push(`<text x="${x1 + 76}" y="${y + 59}" text-anchor="middle" style="fill:#e6c84a">not in git yet</text>`);
      } else {
        o.push(`<circle cx="${x1}" cy="${y}" r="16" fill="none" stroke="#9a9aa2" stroke-width="2" stroke-dasharray="4 4"/>`);
        o.push(`<text x="${x1}" y="${y + 42}" text-anchor="middle">worktree, nothing uncommitted</text>`);
      }
    }
    if (!n) o.push(`<text x="${W / 2}" y="${y - 20}" text-anchor="middle">No commit details kept for this branch.</text>`);
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(b.name)}, zoomed">${o.join("")}</svg>`;
  };
  /** Pins the overlay to the part of the graph column that is on screen. The board can be far taller than the window, so centering in it would put the panel out of sight. */
  const placeZoom = (): void => {
    if (zoomEl.hidden) return;
    const r = lanesEl.getBoundingClientRect();
    let top = Math.max(r.top, 0);
    let bottom = Math.min(r.bottom, window.innerHeight);
    // A scrolling or clipping ancestor hides part of the board; stay inside what it shows.
    for (let a = lanesEl.parentElement; a && a !== document.body; a = a.parentElement) {
      if (getComputedStyle(a).overflowY === "visible") continue;
      const ar = a.getBoundingClientRect();
      if (!ar.height) continue;
      top = Math.max(top, ar.top);
      bottom = Math.min(bottom, ar.bottom);
    }
    zoomEl.style.top = `${top}px`;
    zoomEl.style.left = `${r.left}px`;
    zoomEl.style.width = `${r.width}px`;
    zoomEl.style.height = `${Math.max(0, bottom - top)}px`;
  };
  const drawZoom = (): void => {
    const k = state.zoomed ?? null;
    const b = k ? A.by.get(k) : undefined;
    const I = k ? A.info.get(k) : undefined;
    const f = k ? facts(k) : null;
    if (!k || !b || !I || !f) {
      zoomEl.hidden = true;
      zoomEl.classList.remove("open");
      zoomEl.innerHTML = "";
      return;
    }
    const was = !zoomEl.hidden;
    zoomEl.innerHTML =
      `<div class="bt-zp" role="dialog" aria-label="${esc(b.name)}, zoomed" data-zk="${esc(k)}">` +
      `<div class="zt"><h3 style="color:${COLOR[k] ?? "#dcddde"}">${esc(b.name)}</h3><div class="bt-w">${f.badges}</div><button type="button" class="bt-btn" data-r="zclose">Close · Esc</button></div>` +
      `<div class="zb">${zoomSvg(k, b, I)}</div>` +
      `<div class="zs">${f.lines.map((l) => `<span>${l}</span>`).join("")}</div></div>`;
    zoomEl.hidden = false;
    placeZoom();
    if (was) zoomEl.classList.add("open");
    else requestAnimationFrame(() => zoomEl.classList.add("open"));
  };
  const setZoom = (k: string | null): void => {
    closeWtMenu();
    state.zoomed = k;
    drawZoom();
    paint();
  };
  const zoomBranch = (k: string): void => setZoom(state.zoomed === k ? null : k);
  let moved = false;
  const fitSelected = (): void => {
    const k = state.selected;
    if (!k) return;
    let lo: number | null = null;
    let hi: number | null = null;
    if (k.startsWith("g:")) {
      const g = R.ghosts.find((x) => `g:${x.hash}` === k);
      if (g) {
        hi = g.ms;
        lo = g.forkMs ?? (g.commits.length ? Math.min(...g.commits.map((c) => c.ms)) : g.ms) - 0.4 * DAY;
      }
    } else {
      const b = A.by.get(k);
      if (b) {
        lo = b.forkMs ?? (b.commits.length ? Math.min(...b.commits.map((c) => c.ms)) : b.tipMs);
        hi = A.info.get(k)!.end ?? b.tipMs;
      }
    }
    if (lo == null || hi == null) return;
    setRange(lo - 1.5 * DAY, hi + 1.5 * DAY);
    draw();
  };
  /** Clicks the tree itself handled. Redrawing the panel detaches the clicked element, so "outside" cannot be judged from the target afterwards. */
  const handled = new WeakSet<Event>();
  const onClick = (e: MouseEvent): void => {
    handled.add(e);
    const t = e.target as Element;
    if (moved) {
      moved = false;
      return;
    }
    const zb = t.closest?.('[data-r="z"] .bt-btn');
    if (zb) {
      const k = zb.getAttribute("data-k");
      const m = (w0 + w1) / 2;
      const half = (w1 - w0) / 2;
      if (k === "full") setRange(tMin, tMax);
      else if (k === "last") setRange(SNAP - 16 * DAY, tMax);
      else if (k === "in") setRange(m - half / 1.6, m + half / 1.6);
      else setRange(m - half * 1.6, m + half * 1.6);
      draw();
      return;
    }
    if (t.closest?.('[data-r="clr"]')) {
      if (state.selected != null) pickKey(state.selected);
      return;
    }
    if (t.closest?.('[data-r="fit"]')) {
      fitSelected();
      return;
    }
    if (t.closest?.('[data-r="zclose"]') || (t.classList?.contains("bt-zv") && state.zoomed != null)) {
      setZoom(null);
      return;
    }
    const zoomBtn = t.closest?.('[data-r="zoomb"]');
    if (zoomBtn) {
      const k = zoomBtn.closest(".bt-row")?.getAttribute("data-bk");
      if (k) zoomBranch(k);
      return;
    }
    const wtBtn = t.closest?.<HTMLElement>('[data-r="wt"]');
    if (wtBtn) {
      const k = wtBtn.closest(".bt-row")?.getAttribute("data-bk") ?? wtBtn.closest("[data-zk]")?.getAttribute("data-zk");
      if (k && wtMenuBtn !== wtBtn) openWtMenu(wtBtn, k);
      else closeWtMenu();
      return;
    }
    if (wtMenu && !t.closest?.(".bt-wtm")) closeWtMenu();
    const cm = t.closest?.(".bt-cm");
    if (cm) {
      const h = cm.getAttribute("data-commit");
      state.commit = state.commit === h ? null : h;
      paint();
      return;
    }
    const tk = t.closest?.(".bt-tkh, .bt-tk");
    if (tk) {
      const k = tk.getAttribute("data-bk")!;
      const h = tk.getAttribute("data-commit");
      if (state.selected === k && state.commit === h) state.commit = null;
      else {
        state.selected = k;
        state.commit = h;
      }
      paint();
      return;
    }
    const rcel = t.closest?.(".bt-rch, .bt-rc, .bt-un");
    if (rcel) {
      pickKey(rcel.getAttribute("data-bk")!);
      return;
    }
    const gk = t.closest?.(".bt-gk");
    if (gk) {
      pickKey(gk.getAttribute("data-bk")!);
      return;
    }
    const i = rowIndex(t);
    if (i != null && rows[i]) {
      if (rows[i].kind === "mg" || rows[i].kind === "gg") return toggleGroup(rows[i].key);
      if (selectable(rows[i])) pickKey(rows[i].key);
      return;
    }
    // Clicking empty space (not a control, the strip or the details panel) closes the focused view.
    if (!t.closest?.(".bt-btn, .bt-ov, .bt-side, .bt-zv, .bt-pp, .bt-pill") && state.selected != null) pickKey(state.selected);
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape" && wtMenu) {
      const b = wtMenuBtn;
      closeWtMenu();
      b?.focus();
      return;
    }
    if (e.key === "Escape" && !popEl.hidden) {
      closePop();
      return;
    }
    if (e.key === "Escape" && state.zoomed != null) {
      setZoom(null);
      return;
    }
    if (e.key === "Escape" && state.selected != null) {
      pickKey(state.selected);
      return;
    }
    const t = e.target as HTMLElement | null;
    if ((e.key === "Enter" || e.key === " ") && t?.classList?.contains("bt-cm") && root.contains(t)) {
      e.preventDefault();
      t.click();
      return;
    }
    if ((e.key === "Enter" || e.key === " ") && t?.classList?.contains("bt-row") && root.contains(t)) {
      e.preventDefault();
      const rw = rows[Number(t.getAttribute("data-i"))];
      if (!rw) return;
      if (rw.kind === "mg" || rw.kind === "gg") toggleGroup(rw.key);
      else if (selectable(rw)) pickKey(rw.key);
    }
  };
  const onOver = (e: MouseEvent): void => {
    const k = (e.target as Element | null)?.closest?.("[data-bk]")?.getAttribute("data-bk") ?? null;
    setHov(k);
  };
  const showTip = (e: MouseEvent): void => {
    const t = (e.target as Element | null)?.closest?.("[data-tip]");
    if (!t) {
      tipEl.classList.remove("on");
      return;
    }
    const [a, b, c] = (t.getAttribute("data-tip") ?? "").split("\t");
    tipEl.innerHTML = `<b>${esc(a)}</b>${b ? `<span>${esc(b)}</span>` : ""}${c ? `<span>${esc(c)}</span>` : ""}`;
    tipEl.style.left = `${Math.min(e.clientX + 14, window.innerWidth - 320)}px`;
    tipEl.style.top = `${e.clientY + 14}px`;
    tipEl.classList.add("on");
  };
  const onMove = (e: MouseEvent): void => {
    if (!geo) return;
    showTip(e);
    const rect = svgEl.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const guide = svgEl.querySelector('[data-r="guide"]');
    if (!guide) return;
    if (pan || x < geo.PL || x > geo.PL + geo.PW) {
      guide.setAttribute("visibility", "hidden");
      return;
    }
    const t = geo.w0 + ((x - geo.PL) / geo.PW) * (geo.w1 - geo.w0);
    guide.setAttribute("visibility", "visible");
    const gl = guide.querySelector('[data-r="gl"]')!;
    gl.setAttribute("x1", String(x));
    gl.setAttribute("x2", String(x));
    const gt = guide.querySelector('[data-r="gt"]')!;
    gt.setAttribute("x", String(Math.min(Math.max(x, 24), geo.PL + geo.PW)));
    gt.textContent = fmt(t);
  };
  const onLeave = (): void => {
    svgEl.querySelector('[data-r="guide"]')?.setAttribute("visibility", "hidden");
    tipEl.classList.remove("on");
    setHov(null);
  };
  /* Ctrl + scroll zooms at the pointer. Plain scroll never zooms; sideways scroll pans. */
  const onWheel = (e: WheelEvent): void => {
    if (!geo) return;
    const sp = w1 - w0;
    if (e.ctrlKey) {
      e.preventDefault();
      const x = e.clientX - svgEl.getBoundingClientRect().left;
      const t = w0 + Math.max(0, Math.min(1, (x - geo.PL) / geo.PW)) * sp;
      const ns = Math.max(3 * DAY, Math.min(tMax - tMin, sp * Math.exp(Math.max(-30, Math.min(30, e.deltaY)) * 0.045)));
      const k = (t - w0) / sp;
      setRange(t - k * ns, t - k * ns + ns);
      draw();
    } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      e.preventDefault();
      const dd = (e.deltaX / geo.PW) * sp;
      setRange(w0 + dd, w1 + dd);
      draw();
    }
  };
  /* Dragging the lanes pans. The pointer is only captured once it really moves, so a plain click still reaches what was clicked. */
  let pan: { x: number; a: number; b: number; id: number } | null = null;
  const onPanDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    pan = { x: e.clientX, a: w0, b: w1, id: e.pointerId };
    moved = false;
  };
  const onPanMove = (e: PointerEvent): void => {
    if (!pan || !geo) return;
    const dx = e.clientX - pan.x;
    if (!moved && Math.abs(dx) > 3) {
      moved = true;
      lanesEl.classList.add("drag");
      tipEl.classList.remove("on");
      lanesEl.setPointerCapture?.(pan.id);
    }
    if (!moved) return;
    const dd = (-dx / geo.PW) * (pan.b - pan.a);
    setRange(pan.a + dd, pan.b + dd);
    draw();
  };
  const onPanUp = (): void => {
    pan = null;
    lanesEl.classList.remove("drag");
  };
  let drag: { m: string; x: number; a: number; b: number } | null = null;
  const onDown = (e: PointerEvent): void => {
    const t = (e.target as Element).getAttribute("data-r");
    const rect = ovs.getBoundingClientRect();
    if (t !== "bb" && t !== "bl" && t !== "br") {
      const tt = tMin + ((e.clientX - rect.left) / OW) * (tMax - tMin);
      const half = (w1 - w0) / 2;
      setRange(tt - half, tt + half);
      draw();
      return;
    }
    drag = { m: t, x: e.clientX, a: w0, b: w1 };
    ovs.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  };
  const onDrag = (e: PointerEvent): void => {
    if (!drag) return;
    const dt = ((e.clientX - drag.x) / OW) * (tMax - tMin);
    if (drag.m === "bb") setRange(drag.a + dt, drag.b + dt);
    else if (drag.m === "bl") setRange(Math.min(drag.a + dt, drag.b - 3 * DAY), drag.b);
    else setRange(drag.a, Math.max(drag.b + dt, drag.a + 3 * DAY));
    draw();
  };
  const onUp = (): void => {
    drag = null;
  };
  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  const onResize = (): void => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      drawOverview();
      draw();
    }, 120);
  };

  // A click anywhere on the page outside the tree closes the focused view too.
  const onOutside = (e: MouseEvent): void => {
    if (state.selected != null && !handled.has(e) && !root.contains(e.target as Node)) pickKey(state.selected);
  };
  root.addEventListener("click", onClick);
  document.addEventListener("click", onOutside);
  root.addEventListener("mouseover", onOver);
  lanesEl.addEventListener("mousemove", onMove);
  lanesEl.addEventListener("mouseleave", onLeave);
  lanesEl.addEventListener("wheel", onWheel, { passive: false });
  lanesEl.addEventListener("pointerdown", onPanDown);
  lanesEl.addEventListener("pointermove", onPanMove);
  lanesEl.addEventListener("pointerup", onPanUp);
  lanesEl.addEventListener("pointercancel", onPanUp);
  ovs.addEventListener("pointerdown", onDown);
  ovs.addEventListener("pointermove", onDrag);
  ovs.addEventListener("pointerup", onUp);
  ovs.addEventListener("pointercancel", onUp);
  document.addEventListener("keydown", onKey);
  window.addEventListener("resize", onResize);
  window.addEventListener("scroll", placeZoom, true);
  window.addEventListener("resize", placeZoom);

  header();
  load();
  drawOverview();
  draw();
  drawZoom();

  return () => {
    clearTimeout(resizeTimer);
    document.removeEventListener("keydown", onKey);
    document.removeEventListener("click", onOutside);
    window.removeEventListener("resize", onResize);
    window.removeEventListener("scroll", placeZoom, true);
    window.removeEventListener("resize", placeZoom);
    host.innerHTML = "";
  };
}
