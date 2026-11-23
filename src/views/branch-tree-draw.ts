import type { BranchTreeModel, TreeBranch, TreeHop } from "../graph/branch-tree-model";

/** What the view remembers between redraws, so a refresh never closes the panel or folds the cards back. */
export interface BranchTreeState {
  selected: string | null;
  folded: boolean;
  fit: boolean;
  /** Which "merged" groups are open. */
  open: Record<string, boolean>;
}

export function createBranchTreeState(): BranchTreeState {
  return { selected: null, folded: false, fit: true, open: {} };
}

export interface BranchTreeOptions {
  /** What origin is called in the text. */
  remoteName?: string;
  /** For tests: the day "ago" counts from. Defaults to the newest branch tip. */
  now?: number;
}

const NS = "http://www.w3.org/2000/svg";
const W = 264;
const GAPX = 56;
const GAPY = 12;

const esc = (s: unknown): string => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const fmt = (ms: number): string => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? "" : "s"}`;

interface Info {
  sq: boolean;
  into: string | null;
  at: number | null;
  inferred: boolean;
  merges: TreeHop[];
  pulls: TreeHop[];
  trunkish: boolean;
  end: number | null;
}

interface Analysis {
  by: Record<string, TreeBranch>;
  kids: Record<string, TreeBranch[]>;
  alias: Record<string, string[]>;
  roots: TreeBranch[];
  info: Record<string, Info>;
  tgt: string | null;
}

type Item = {
  type: "b" | "rel" | "g" | "note";
  key: string;
  b?: TreeBranch;
  d?: TreeBranch;
  parent: Item | null;
  kids: Item[];
  cls?: string;
  html?: string;
  ex?: boolean;
  label?: string;
  list?: string;
  el?: HTMLElement;
  listEl?: HTMLElement;
  edge?: SVGPathElement;
  x: number;
  y: number;
  h: number;
  lh: number;
  down?: boolean;
};

function analyse(R: BranchTreeModel): Analysis {
  const by: Analysis["by"] = {};
  const kids: Analysis["kids"] = {};
  const alias: Analysis["alias"] = {};
  const roots: TreeBranch[] = [];
  const tgt = R.target;
  R.branches.forEach((b) => (by[b.name] = b));
  R.branches.forEach((b) => {
    if (b.carried && by[b.carried]) {
      (alias[b.carried] = alias[b.carried] || []).push(b.name);
      return;
    }
    if (b.parent && by[b.parent]) (kids[b.parent] = kids[b.parent] || []).push(b);
    else roots.push(b);
  });
  roots.sort((a, b) => Number(b.trunk) - Number(a.trunk));
  const info: Analysis["info"] = {};
  R.branches.forEach((b) => {
    const all = R.hops.filter((x) => x.from === b.name).sort((a, c) => c.ms - a.ms);
    const hs = all.filter((x) => x.kind !== "sync");
    let into: string | null = null;
    let at: number | null = null;
    let inferred = false;
    if (!b.trunk) {
      if (hs[0]) {
        into = hs[0].into;
        at = hs[0].ms;
      } else if (!b.target && b.inDev === true && tgt) {
        into = tgt;
        inferred = true;
      } else if (!b.target && b.inMain === true) {
        into = R.trunk;
        inferred = true;
      }
    }
    let sq = false;
    if (!into && b.squash) {
      into = b.squash;
      inferred = true;
      sq = true;
    }
    info[b.name] = {
      sq,
      into,
      at,
      inferred,
      merges: hs,
      pulls: R.hops.filter((x) => x.kind === "sync" && x.into === b.name).sort((a, c) => c.ms - a.ms),
      trunkish: b.trunk || b.target,
      end: into ? at || b.tipMs : b.tipMs,
    };
  });
  return { by, kids, alias, roots, info, tgt };
}

/** Draws the Branch tree into `host` and returns a function that takes its listeners off again. */
export function mountBranchTree(host: HTMLElement, R: BranchTreeModel, state: BranchTreeState, opts: BranchTreeOptions = {}): () => void {
  const remote = opts.remoteName ?? "GitHub";
  const A = analyse(R);
  let T: { items: Item[]; roots: Item[]; byKey: Record<string, Item>; CW: number; CH: number; svg: SVGSVGElement } | null = null;
  let hov: string | null = null;

  const snap = opts.now ?? R.branches.reduce((m, b) => Math.max(m, b.tipMs ?? 0), 0);
  const days = (ms: number): number => Math.round((snap - ms) / 864e5);
  const ago = (ms: number): string => {
    const d = days(ms);
    return d <= 0 ? "today" : d === 1 ? "1 day ago" : `${d} days ago`;
  };

  host.innerHTML = `<div class="bt">
<div class="bt-bar"><p class="bt-sum" data-r="sum"></p><div class="bt-sp"><button class="bt-btn" data-r="fold" type="button" aria-pressed="false">Fold merged</button><button class="bt-btn" data-r="fit" type="button" aria-pressed="true">Fit to width</button></div></div>
<div class="bt-health" data-r="health"></div>
<div class="bt-layout" data-r="layout">
<div class="bt-card" data-r="card"><div class="bt-zw" data-r="zw"><div class="bt-canvas" data-r="cv"></div></div></div>
<aside class="bt-side" data-r="side" aria-live="polite" hidden></aside>
</div>
<div class="bt-key">
<span><i class="bt-sw" style="background:#12233a;border:1.5px solid #3f7fcf"></i>Open</span>
<span><i class="bt-sw" style="background:#171b23;border:1px solid #2a303d"></i>Merged</span>
<span><i class="bt-sw" style="border:1px dashed #5a6480"></i>Release path, main to dev</span>
<span><i class="bt-sw" style="background:transparent;border:2px dashed #6fa8ff"></i>Dashed line: only on this Mac</span>
<span>Each card sits right of the branch it forked from. Select a card to see where it merged. Click anywhere else, or press Esc, to close it.</span>
</div></div>`;
  const r = (name: string): HTMLElement => host.querySelector(`[data-r="${name}"]`) as HTMLElement;
  const cv = r("cv");
  const card = r("card");
  const side = r("side");

  const dashed = (b: TreeBranch): boolean => R.hasOrigin && b.loc === "local" && !b.trunk && !b.target;

  function locs(b: TreeBranch): string {
    const gh = b.loc === "both" || b.loc === "github";
    const mac = b.loc === "both" || b.loc === "local";
    let o = "";
    if (gh) o += `<span class="bt-loc bt-gh">${esc(remote)}</span>`;
    if (mac) o += '<span class="bt-loc bt-mac">Mac</span>';
    if (R.hasOrigin) {
      if (b.loc === "local") o += '<span class="bt-loc bt-warn">Never pushed</span>';
      if (!mac) o += '<span class="bt-loc bt-warn">Not on this Mac</span>';
    }
    if (b.wt) o += '<span class="bt-loc" style="color:var(--bt-mute)">In a worktree</span>';
    return o;
  }

  function spark(b: TreeBranch, wo?: number): string {
    if (!b.groups.length) return "";
    const lo = Math.min(...b.groups.map((g) => g.a));
    const hi = Math.max(...b.groups.map((g) => g.b));
    const w = wo || 316;
    const mx = Math.max(...b.groups.map((g) => g.n));
    const bars = b.groups
      .map((g) => {
        const x = hi === lo ? w / 2 : 4 + ((g.a - lo) / (hi - lo)) * (w - 12);
        const h = 4 + (g.n / mx) * 24;
        const fill = g.go && !g.both && !g.mo ? "#b794f6" : g.mo && !g.both ? "#f2b84b" : "#6fa8ff";
        return `<rect x="${x.toFixed(1)}" y="${32 - h}" width="6" height="${h}" rx="2" fill="${fill}"><title>${fmt(g.a)}: ${plural(g.n, "commit")}</title></rect>`;
      })
      .join("");
    return `<svg width="${w}" height="36" viewBox="0 0 ${w} 36" role="img" aria-label="Commit activity from ${fmt(lo)} to ${fmt(hi)}">${bars}</svg><div class="bt-meta" style="justify-content:space-between"><span>${fmt(lo)}</span><span>${fmt(hi)}</span></div>`;
  }

  function relFacts(d: TreeBranch) {
    const rels = R.hops.filter((h) => h.from === d.name && h.kind === "release").sort((a, c) => c.ms - a.ms);
    const last = rels[0] || null;
    let waiting = 0;
    d.groups.forEach((g) => {
      if (!last || g.b > last.ms) waiting += g.n;
    });
    const syncs = R.hops.filter((h) => h.kind === "sync" && h.into === d.name).sort((a, c) => c.ms - a.ms);
    return { rels, last, waiting, syncs, never: !rels.length };
  }

  function branchCard(b: TreeBranch): { cls: string; html: string } {
    const I = A.info[b.name];
    const tr = I.trunkish;
    const done = !tr && !!I.into;
    const cls = tr ? "bt-trunk" : done ? "bt-done" : "bt-open";
    let st: string;
    let r1r = "";
    if (b.trunk) st = '<span class="bt-st bt-t">MAIN LINE</span>';
    else if (b.target) st = '<span class="bt-st bt-t">INTEGRATION</span>';
    else if (done) {
      st = `<span class="bt-st bt-m">${I.sq ? "≈ Likely squash-merged into " : "✓ Merged into "}${esc(I.into)}</span>`;
      r1r = I.at ? fmt(I.at) : "";
    } else {
      st = `<span class="bt-st bt-o">OPEN${b.nOwn ? " · " + plural(b.nOwn, "commit") : " · no commits yet"}</span>`;
      if (b.tipMs) {
        const d = days(b.tipMs);
        r1r = d > 30 ? `<span class="bt-stale">${d} days · stale</span>` : ago(b.tipMs);
      }
    }
    let extra = "";
    if (b.sync && b.sync.ahead) extra += `<span class="bt-warnline">↑${b.sync.ahead} to push</span>`;
    if (b.sync && b.sync.behind) extra += `<span class="bt-warnline">↓${b.sync.behind}${b.trunk ? " behind " + esc(remote) : " to pull"}</span>`;
    let sub = "";
    const add = (t: string): void => {
      sub += (sub ? " · " : "") + t;
    };
    if (A.alias[b.name]) add("same commits as " + A.alias[b.name].map(esc).join(", "));
    if (!tr && !b.parent) add("fork point not found");
    if (done && I.merges.length > 1) add(`merged ${I.merges.length} times`);
    if (b.trunk && (R.direct.direct || R.direct.merges)) add(`${plural(R.direct.direct, "direct commit")}, ${plural(R.direct.merges, "merge")}`);
    const sp = b.trunk && b.groups.length > 1 ? `<div style="margin-top:6px">${spark(b, 238)}</div>` : "";
    return {
      cls,
      html: `<div class="bt-row1">${st}<span>${r1r}</span></div><span class="bt-nm">${esc(b.name)}</span><div class="bt-meta">${locs(b)}${extra}</div>${sub ? `<div class="bt-sub">${sub}</div>` : ""}${sp}`,
    };
  }

  function relCard(d: TreeBranch): string {
    const f = relFacts(d);
    const line1 = f.never ? `Never released to ${esc(d.parent)}` : `Last release ${fmt(f.last!.ms)} · ${f.rels.length} total`;
    const w = f.waiting ? `<span class="bt-warnline">${plural(f.waiting, "commit")} waiting in ${esc(d.name)}</span>` : '<span class="bt-okline">Nothing waiting</span>';
    return `<div class="bt-row1"><span class="bt-st bt-t">RELEASE PATH</span></div><span class="bt-nm" style="font-size:14px">${esc(d.name)} → ${esc(d.parent)}</span><div class="bt-meta"><span>${line1}</span></div><div class="bt-meta" style="margin-top:4px">${w}</div>${R.tags.n && R.tags.last ? `<div class="bt-meta" style="margin-top:4px"><span>${R.tags.n} tags · latest ${esc(R.tags.last.name)}</span></div>` : ""}`;
  }

  function listItem(x: TreeBranch, skip: boolean): string {
    const I = A.info[x.name];
    return `<button type="button" class="bt-li" data-sel="${esc(x.name)}"><b>${esc(x.name)}</b>merged${I.into ? " into " + esc(I.into) : ""}${I.end ? " " + fmt(I.end) : ""}${x.nOwn ? " · " + plural(x.nOwn, "commit") : ""}${skip ? "" : `<div class="bt-meta" style="margin-top:3px">${locs(x)}</div>`}</button>`;
  }

  function build() {
    const items: Item[] = [];
    const byKey: Record<string, Item> = {};
    const mk = (o: Partial<Item> & { type: Item["type"]; key: string; parent: Item | null }): Item => {
      const it: Item = { kids: [], x: 0, y: 0, h: 0, lh: 0, ...o };
      items.push(it);
      byKey[it.key] = it;
      return it;
    };
    const lst = (arr: TreeBranch[], skip: boolean): string => arr.slice(0, 80).map((x) => listItem(x, skip)).join("") + (arr.length > 80 ? `<div class="bt-li" style="cursor:default">+ ${arr.length - 80} more</div>` : "");
    function branchItem(b: TreeBranch, parent: Item | null): Item {
      const bc = branchCard(b);
      const it = mk({ type: "b", key: b.name, b, parent, cls: bc.cls, html: bc.html });
      const ks = (A.kids[b.name] || []).slice();
      const leafMerged: TreeBranch[] = [];
      const remoteMerged: TreeBranch[] = [];
      const full: TreeBranch[] = [];
      ks.forEach((k) => {
        const I = A.info[k.name];
        const hasKids = (A.kids[k.name] || []).length > 0;
        if (I.into && !I.trunkish && !hasKids && k.loc === "github") remoteMerged.push(k);
        else if (state.folded && I.into && !I.trunkish && !hasKids) leafMerged.push(k);
        else full.push(k);
      });
      full.sort((a, c) => {
        const ao = !A.info[a.name].into;
        const co = !A.info[c.name].into;
        if (ao !== co) return ao ? -1 : 1;
        return (c.tipMs || 0) - (a.tipMs || 0);
      });
      full.forEach((k) => it.kids.push(branchItem(k, it)));
      const byEnd = (x: TreeBranch, y: TreeBranch): number => (A.info[y.name].end || 0) - (A.info[x.name].end || 0);
      if (leafMerged.length) {
        leafMerged.sort(byEnd);
        const key = `m:${b.name}`;
        it.kids.push(mk({ type: "g", key, parent: it, ex: !!state.open[key], label: `✓ ${leafMerged.length} merged`, cls: "bt-m", list: lst(leafMerged, false) }));
      }
      if (remoteMerged.length) {
        remoteMerged.sort(byEnd);
        const key = `r:${b.name}`;
        it.kids.push(mk({ type: "g", key, parent: it, ex: !!state.open[key], label: `✓ ${remoteMerged.length} merged, only on ${esc(remote)}`, cls: "bt-m", list: lst(remoteMerged, true) }));
      }
      const gs = R.ghosts.filter((x) => x.into === b.name).sort((a, c) => c.ms - a.ms);
      if (gs.length) {
        const key = `x:${b.name}`;
        it.kids.push(
          mk({
            type: "g",
            key,
            parent: it,
            ex: !!state.open[key],
            label: `${gs.length} merged and deleted`,
            cls: "",
            list:
              gs.slice(0, 80).map((x) => `<div class="bt-li" style="cursor:default"><b>${esc(x.name)}</b>${fmt(x.ms)}${x.n ? " · " + plural(x.n, "commit") : ""}</div>`).join("") +
              (gs.length > 80 ? `<div class="bt-li" style="cursor:default">+ ${gs.length - 80} older</div>` : ""),
          })
        );
      }
      return it;
    }
    const roots = A.roots.map((rt) => branchItem(rt, null));
    if (roots.length === 1 && roots[0].b!.trunk && !roots[0].kids.length) {
      roots[0].kids.push(mk({ type: "note", key: "note", parent: roots[0], html: `No other branches. Everything goes straight to ${esc(roots[0].b!.name)}.` }));
    }
    items.slice().forEach((it) => {
      if (it.type === "b" && it.b!.target && it.parent && it.parent.type === "b" && it.parent.b!.trunk) {
        const p = it.parent;
        const rl = mk({ type: "rel", key: `rel:${it.b!.name}`, d: it.b, parent: p, kids: [it], html: relCard(it.b!) });
        p.kids = p.kids.map((k) => (k === it ? rl : k));
        it.parent = rl;
      }
    });
    return { items, roots, byKey };
  }

  function lineage(it: Item): Set<Item> {
    const s = new Set<Item>();
    for (let p: Item | null = it; p; p = p.parent) s.add(p);
    (function dn(x: Item): void {
      s.add(x);
      x.kids.forEach(dn);
    })(it);
    return s;
  }

  function applySel(): void {
    if (!T) return;
    const act = hov || state.selected;
    const it = act ? T.byKey[act] : undefined;
    const set = it ? lineage(it) : null;
    T.items.forEach((x) => {
      const d = !!set && !set.has(x);
      x.el!.classList.toggle("bt-dim", d);
      if (x.edge) x.edge.style.opacity = d ? "0.2" : "1";
      if (x.listEl) x.listEl.style.opacity = d ? "0.38" : "1";
      x.el!.classList.toggle("bt-sel", x.key === state.selected);
    });
    T.svg.querySelector(".bt-ov")?.remove();
    const s = state.selected ? T.byKey[state.selected] : undefined;
    if (!s || s.type !== "b") return;
    const I = A.info[s.b!.name];
    const g = document.createElementNS(NS, "g");
    g.setAttribute("class", "bt-ov");
    if (s.parent && s.edge) {
      const pe = s.edge.cloneNode() as SVGPathElement;
      pe.setAttribute("stroke", "#e9ebf0");
      pe.setAttribute("stroke-width", "3");
      pe.removeAttribute("stroke-dasharray");
      pe.style.opacity = "1";
      g.appendChild(pe);
    }
    const tgt = I.into ? T.byKey[I.into] : undefined;
    if (tgt && tgt !== s) {
      let x1 = s.x + W / 2;
      const up = tgt.y < s.y;
      const y1 = up ? s.y : s.y + s.h;
      let x2 = tgt.x + W / 2;
      const y2 = up ? tgt.y + tgt.h : tgt.y;
      const dy = up ? -70 : 70;
      if (tgt === s.parent || tgt.x + W < s.x) {
        x1 = s.x + 40;
        x2 = tgt.x + W - 40;
      }
      const path = document.createElementNS(NS, "path");
      path.setAttribute("d", `M${x1} ${y1}C${x1} ${y1 + dy} ${x2} ${y2 - dy} ${x2} ${y2 + (up ? 4 : -4)}`);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", "#e9ebf0");
      path.setAttribute("stroke-width", "2.4");
      path.setAttribute("stroke-dasharray", "7 6");
      path.setAttribute("marker-end", "url(#bt-ar)");
      g.appendChild(path);
    }
    T.svg.appendChild(g);
  }

  function applyFit(): void {
    if (!T) return;
    const avail = card.clientWidth - 2;
    const s = state.fit && avail > 0 ? Math.max(0.85, Math.min(1, avail / T.CW)) : 1;
    cv.style.transform = `scale(${s})`;
    r("zw").style.width = `${Math.ceil(T.CW * s)}px`;
    r("zw").style.height = `${Math.ceil(T.CH * s)}px`;
  }

  function render(): void {
    T = { ...build(), CW: 0, CH: 0, svg: null as unknown as SVGSVGElement };
    cv.innerHTML = "";
    T.items.forEach((it) => {
      let e: HTMLElement;
      if (it.type === "b") {
        e = document.createElement("div");
        e.className = `bt-node ${it.cls}`;
        e.tabIndex = 0;
        e.setAttribute("role", "button");
        e.setAttribute("aria-label", it.b!.name);
      } else if (it.type === "rel") {
        e = document.createElement("div");
        e.className = "bt-rel";
        e.tabIndex = 0;
        e.setAttribute("role", "button");
        e.setAttribute("aria-label", `Release path ${it.d!.name} to ${it.d!.parent}`);
      } else if (it.type === "note") {
        e = document.createElement("div");
        e.className = "bt-note";
      } else {
        e = document.createElement("button");
        (e as HTMLButtonElement).type = "button";
        e.className = `bt-chip ${it.cls}`;
        e.setAttribute("aria-expanded", String(!!it.ex));
        e.setAttribute("data-k", it.key);
      }
      e.innerHTML = it.type === "g" ? `<span>${it.label}</span><span class="bt-c">▸</span>` : it.html!;
      e.setAttribute("data-key", it.key);
      e.style.visibility = "hidden";
      cv.appendChild(e);
      it.el = e;
      if (it.type === "g" && it.ex) {
        const L = document.createElement("div");
        L.className = "bt-list";
        L.innerHTML = it.list!;
        cv.appendChild(L);
        it.listEl = L;
      }
    });
    T.items.forEach((it) => {
      it.h = it.el!.offsetHeight;
      it.lh = it.listEl ? Math.min(it.listEl.offsetHeight, 300) : 0;
    });
    let cursor = 12;
    const shift = (it: Item, dy: number): void => {
      it.y += dy;
      it.kids.forEach((k) => shift(k, dy));
    };
    const place = (it: Item, x: number): void => {
      it.x = x;
      const start = cursor;
      const hh = it.h + (it.lh ? it.lh + 6 : 0);
      if (!it.kids.length) {
        it.y = cursor;
        cursor += hh + GAPY;
        return;
      }
      if (it.type === "b" && it.kids.length === 1 && it.kids[0].type === "b") {
        it.y = cursor;
        cursor += hh + 18;
        it.kids[0].down = true;
        place(it.kids[0], x + 34);
        return;
      }
      it.kids.forEach((k) => place(k, x + W + GAPX));
      const f = it.kids[0];
      const l = it.kids[it.kids.length - 1];
      it.y = (f.y + f.h / 2 + l.y + l.h / 2) / 2 - it.h / 2;
      if (it.y < start) {
        const dy = start - it.y;
        shift(it, dy);
        cursor += dy;
      }
      cursor = Math.max(cursor, it.y + hh + GAPY);
    };
    T.roots.forEach((rt) => {
      place(rt, 12);
      cursor += 10;
    });
    let CW = 0;
    T.items.forEach((it) => {
      CW = Math.max(CW, it.x + W + 24);
    });
    const CH = cursor + 8;
    T.CW = CW;
    T.CH = CH;
    cv.style.width = `${CW}px`;
    cv.style.height = `${CH}px`;
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("width", String(CW));
    svg.setAttribute("height", String(CH));
    svg.setAttribute("viewBox", `0 0 ${CW} ${CH}`);
    svg.setAttribute("aria-hidden", "true");
    const defs = document.createElementNS(NS, "defs");
    defs.innerHTML = '<marker id="bt-ar" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#e9ebf0"/></marker>';
    svg.appendChild(defs);
    cv.insertBefore(svg, cv.firstChild);
    T.svg = svg;
    T.items.forEach((it) => {
      const e = it.el!;
      e.style.left = `${it.x}px`;
      e.style.top = `${it.y}px`;
      e.style.visibility = "visible";
      if (it.listEl) {
        it.listEl.style.left = `${it.x}px`;
        it.listEl.style.top = `${it.y + it.h + 6}px`;
      }
    });
    T.items.forEach((it) => {
      if (!it.parent) return;
      const p = it.parent;
      let xa = p.x + W;
      let ya = p.y + p.h / 2;
      const x2 = it.x;
      const y2 = it.y + it.h / 2;
      let mx = xa + 24;
      if (it.down) {
        xa = p.x + 18;
        ya = p.y + p.h;
        mx = xa;
      }
      const openB = it.type === "b" && it.cls === "bt-open";
      const tr = (it.type === "b" && it.b!.target) || it.type === "rel";
      const col = tr ? "#6a7491" : openB ? "#4d93e6" : "#3a4254";
      const d = it.down
        ? `M${xa} ${ya}V${y2 - 14}Q${xa} ${y2} ${xa + 14} ${y2}H${x2}`
        : `M${xa} ${ya}H${mx}${Math.abs(y2 - ya) < 1 ? "H" + x2 : `V${y2 + (y2 > ya ? -14 : 14)}Q${mx} ${y2} ${mx + 14} ${y2}H${x2}`}`;
      const path = document.createElementNS(NS, "path");
      path.setAttribute("d", d);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", col);
      path.setAttribute("stroke-width", String(openB ? 2.6 : tr ? 3 : 1.8));
      path.setAttribute("stroke-linecap", "round");
      if (it.type === "g" || it.type === "note") path.setAttribute("stroke-dasharray", "3 5");
      if (it.type === "b" && dashed(it.b!)) path.setAttribute("stroke-dasharray", "7 5");
      svg.appendChild(path);
      it.edge = path;
    });
    let o = 0;
    let m = 0;
    R.branches.forEach((b) => {
      if (b.carried || A.info[b.name].trunkish) return;
      if (A.info[b.name].into) m++;
      else o++;
    });
    r("sum").innerHTML = `${o ? `<b>${o}</b> in flight` : "Nothing in flight"}, <b>${m}</b> merged${R.hasOrigin ? "" : `. This repo has no ${esc(remote)} copy`}`;
    applyFit();
    applySel();
    detail();
    health();
  }

  // ---- the panel: it opens when a card is selected and closes when nothing is ----

  const dl = (rows: Array<[string, string] | null>): string => `<dl>${rows.filter((x): x is [string, string] => !!x).map((x) => `<dt>${x[0]}</dt><dd>${x[1]}</dd>`).join("")}</dl>`;

  function whereNote(b: TreeBranch): string {
    if (R.remoteState === "none" || !R.hasOrigin) return `<br>This repo has no ${esc(remote)} copy.`;
    if (b.loc === "local") return `<br><span class="bt-warnline">Never pushed. This work exists only on this Mac.</span>`;
    if (b.loc === "github") return '<br><span class="bt-warnline">Not checked out on this Mac.</span>';
    return "";
  }

  function detail(): void {
    const it = state.selected ? T!.byKey[state.selected] : undefined;
    const b = it && it.type === "b" ? it.b! : state.selected ? A.by[state.selected] : undefined;
    if (state.selected && !it && !b) state.selected = null;
    const open = !!state.selected;
    side.hidden = !open;
    r("layout").classList.toggle("bt-has-side", open);
    if (!open) {
      side.innerHTML = "";
      return;
    }
    const head = (name: string, pill: string): string => `<div class="bt-top"><span class="bt-hint" style="margin:0">Selected</span><button class="bt-x" type="button" data-r="clr">Close<kbd>Esc</kbd></button></div><h2>${esc(name)}</h2>${pill}`;
    if (it && it.type === "rel") {
      const d = it.d!;
      const f = relFacts(d);
      const parent = A.by[d.parent!];
      side.innerHTML =
        head(`${d.name} → ${d.parent}`, '<span class="bt-pill bt-t">Release path</span>') +
        dl([
          ["Last release", f.last ? `${fmt(f.last.ms)} (${ago(f.last.ms)})` : "Never released"],
          ["Releases", String(f.rels.length)],
          ["Tags", R.tags.n && R.tags.last ? `${R.tags.n}, latest ${esc(R.tags.last.name)}` : "None"],
          ["Waiting", f.waiting ? `<span class="bt-warnline">${plural(f.waiting, "commit")}</span> on ${esc(d.name)} not yet in ${esc(d.parent)}` : '<span class="bt-okline">Nothing waiting</span>'],
          ["Pulled back", f.syncs.length ? `${esc(d.parent)} merged into ${esc(d.name)} ${f.syncs.length}×, last ${fmt(f.syncs[0].ms)}` : `${esc(d.parent)} has never been pulled into ${esc(d.name)}`],
          ["Mac vs " + esc(remote), parent?.sync?.behind ? `<span class="bt-warnline">${esc(d.parent)} on this Mac is ${parent.sync.behind} behind ${esc(remote)}</span>` : "In step"],
        ]) +
        "<h3>Release history</h3>" +
        (f.rels.length ? f.rels.map((h) => `<div class="bt-rl"><span>${fmt(h.ms)}</span><code>${esc(h.hash)}</code></div>`).join("") : `<p class="bt-hint">No merge from ${esc(d.name)} into ${esc(d.parent)} exists in history.</p>`) +
        `<p class="bt-hint">Direct merges of other branches into ${esc(d.parent)}: ${R.hops.filter((h) => h.into === d.parent && h.from !== d.name && h.kind !== "sync").length}.</p>`;
      return;
    }
    const br = b!;
    const I = A.info[br.name];
    const pill = br.trunk ? '<span class="bt-pill bt-t">Main line</span>' : br.target ? '<span class="bt-pill bt-t">Integration branch</span>' : I.into ? `<span class="bt-pill bt-m">${I.sq ? "Likely squash-merged into " : "Merged into "}${esc(I.into)}</span>` : '<span class="bt-pill bt-o">Open</span>';
    const kids = A.kids[br.name] || [];
    const rows: Array<[string, string] | null> = [];
    if (br.parent) rows.push(["Forked from", `<b>${esc(br.parent)}</b>${br.forkMs ? " on " + fmt(br.forkMs) : ""}`]);
    else if (!br.trunk) rows.push(["Forked from", "Unknown. No fork point was found in history."]);
    if (!br.trunk && !br.target) {
      if (I.into) rows.push(["Merged", `into <b>${esc(I.into)}</b>${I.at ? " on " + fmt(I.at) : ""}${I.inferred ? (I.sq ? " (no merge commit, but its changes are there)" : " (inferred, no merge commit found)") : ""}${I.into !== br.parent ? "<br>Not the branch it forked from." : ""}`]);
      else rows.push(["Will merge into", `${esc(A.tgt || br.parent || R.trunk)} (not merged yet)`]);
    }
    if (br.nOwn) rows.push(["Commits", `<b>${br.nOwn}</b> of its own, last ${fmt(br.tipMs ?? 0)}${br.tipMs && days(br.tipMs) > 30 && !I.into ? ` <span class="bt-stale">· stale, ${days(br.tipMs)} days</span>` : ""}`]);
    else if (!br.trunk) rows.push(["Commits", `None of its own yet. It points at the same commit as ${esc(br.parent || "its parent")}.`]);
    const wh: string[] = [];
    if (br.loc === "both" || br.loc === "github") wh.push(`<span class="bt-loc bt-gh">${esc(remote)}</span>`);
    if (br.loc === "both" || br.loc === "local") wh.push('<span class="bt-loc bt-mac">Mac</span>');
    rows.push(["Where", wh.join(" ") + whereNote(br)]);
    if (br.sync && (br.sync.ahead || br.sync.behind)) {
      rows.push(["Sync", (br.sync.ahead ? `<span class="bt-warnline">${plural(br.sync.ahead, "commit")} to push</span>` : "") + (br.sync.ahead && br.sync.behind ? "<br>" : "") + (br.sync.behind ? `<span class="bt-warnline">${plural(br.sync.behind, "commit")}${br.trunk ? " behind " + esc(remote) : " to pull"}</span>` : "")]);
    }
    const ls = br.groups.reduce((s, g) => ({ both: s.both + g.both, mo: s.mo + g.mo, go: s.go + g.go }), { both: 0, mo: 0, go: 0 });
    if (R.hasOrigin && br.nOwn && (ls.mo || ls.go)) rows.push(["Commit spread", `${ls.both} on both${ls.mo ? `, ${ls.mo} only on Mac` : ""}${ls.go ? `, ${ls.go} only on ${esc(remote)}` : ""}`]);
    if (br.wt) rows.push(["Worktree", "Checked out in its own worktree. Git will not let you delete this branch until that worktree is removed."]);
    if (I.sq) rows.push(["Squash merge", `Git sees no merge commit, but this branch's changes are in ${esc(I.into)} as one new commit. It looks open only because the commits have new hashes.`]);
    if (br.trunk) rows.push(["History", `${plural(R.direct.direct, "direct commit")} and ${plural(R.direct.merges, "merge")} on this line.`]);
    if (br.trunk && R.pulls) rows.push(["Pulls", `Synced with ${esc(remote)} by merge ${R.pulls}×. These are not drawn as branch merges.`]);
    if (br.trunk && R.tags.n && R.tags.last) rows.push(["Tags", `${R.tags.n}, latest ${esc(R.tags.last.name)} (${fmt(R.tags.last.ms)})`]);
    if (I.pulls.length) rows.push(["Pulled in", `${esc(A.tgt || "trunk")} ${I.pulls.length}×, last ${fmt(I.pulls[0].ms)}`]);
    if (A.alias[br.name]) rows.push(["Also named", A.alias[br.name].map(esc).join(", ") + "<br>Same commits, different branch names."]);
    let h = head(br.name, pill) + dl(rows);
    if (br.groups.length) h += "<h3>Commit activity</h3>" + spark(br);
    if (I.merges.length) h += `<h3>${br.target || br.trunk ? "Merged out" : "Merge history"}</h3>` + I.merges.slice(0, 12).map((m) => `<div class="bt-rl"><span>→ ${esc(m.into)} · ${fmt(m.ms)}</span><code>${esc(m.hash)}</code></div>`).join("");
    const gs = R.ghosts.filter((x) => x.into === br.name).length;
    if (gs) h += `<h3>History</h3><p class="bt-hint">${gs === 1 ? "1 branch" : gs + " branches"} merged into ${esc(br.name)} and were deleted afterwards. They are listed in the folded card.</p>`;
    if (kids.length) h += `<h3>Forked from this branch (${kids.length})</h3>` + kids.map((k) => { const KI = A.info[k.name]; return `<button type="button" class="bt-kid" data-sel="${esc(k.name)}">${esc(k.name)}<span>${KI.into ? "merged into " + esc(KI.into) : "open"}${k.nOwn ? " · " + plural(k.nOwn, "commit") : ""}</span></button>`; }).join("");
    if (!it) h += '<p class="bt-hint">This branch is folded into a group. Unfold merged branches to see its card.</p>';
    side.innerHTML = h;
  }

  function healthItems(): Array<[string, string, boolean]> {
    const br = R.branches.filter((b) => !b.carried);
    const out: Array<[string, string, boolean]> = [];
    const n = (f: (b: TreeBranch) => boolean): number => br.filter(f).length;
    const never = n((b) => !!b.noUp);
    const div = n((b) => !!(b.sync && b.sync.ahead && b.sync.behind));
    const ro = n((b) => b.loc === "github");
    if (R.remoteState === "none") out.push([`No ${remote} copy`, "This repo has no remote. Nothing here is backed up.", true]);
    if (never) out.push([`${never} never pushed`, "Branches whose commits exist only on this Mac.", true]);
    if (div) out.push([`${div} diverged`, `Both this Mac and ${remote} have commits the other lacks.`, true]);
    if (ro) out.push([`${ro} only on ${remote}`, "Branches not checked out on this Mac.", false]);
    if (R.worktrees > 1) out.push([`${R.worktrees} worktrees`, "A branch checked out in another folder cannot be deleted.", false]);
    if (R.tags.n && R.tags.last) out.push([`${R.tags.n} tags`, `Latest ${R.tags.last.name}.`, false]);
    if (R.pulls) out.push([`${R.pulls} pull merges`, "Merges of origin into local. Hidden from the tree.", false]);
    return out;
  }
  function health(): void {
    r("health").innerHTML = healthItems().map((x) => `<span class="bt-hp${x[2] ? " bt-w" : ""}" title="${esc(x[1])}">${esc(x[0])}</span>`).join("");
  }

  // ---- events ----

  /** Selecting the selected card again, or anything that is not a card, a panel or a control, closes the panel. */
  function choose(k: string | null): void {
    state.selected = k && state.selected === k ? null : k;
    applySel();
    detail();
  }

  const onClick = (e: MouseEvent): void => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-r="clr"]')) return choose(null);
    if (t.closest(".bt-btn")) return;
    const chip = t.closest<HTMLElement>(".bt-chip");
    if (chip) {
      const k = chip.getAttribute("data-k")!;
      state.open[k] = !state.open[k];
      const sl = card.scrollLeft;
      const st = card.scrollTop;
      render();
      card.scrollLeft = sl;
      card.scrollTop = st;
      host.querySelector<HTMLElement>(`[data-k="${CSS.escape(k)}"]`)?.focus({ preventScroll: true });
      return;
    }
    const pick = t.closest<HTMLElement>("[data-sel]");
    if (pick) {
      state.selected = pick.getAttribute("data-sel");
      applySel();
      detail();
      T!.byKey[state.selected!]?.el!.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
      return;
    }
    const node = t.closest<HTMLElement>(".bt-node,.bt-rel");
    if (node) return choose(node.getAttribute("data-key"));
    if (t.closest(".bt-side,.bt-list")) return;
    if (state.selected) choose(null); // the canvas background, the key, the gaps: anywhere else
  };
  const keyOf = (el: Element | null): string | null => {
    const n = el?.closest<HTMLElement>(".bt-node,.bt-chip,.bt-rel");
    return n ? n.getAttribute("data-key") : null;
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape" && state.selected) {
      const k = state.selected;
      choose(null);
      T!.byKey[k]?.el?.focus({ preventScroll: true });
      return;
    }
    const t = e.target as HTMLElement;
    if ((e.key === "Enter" || e.key === " ") && t.matches?.(".bt-node,.bt-rel")) {
      e.preventDefault();
      choose(keyOf(t));
    }
  };
  const onOver = (e: MouseEvent): void => {
    const k = keyOf(e.target as Element);
    if (k !== hov) {
      hov = k;
      applySel();
    }
  };
  const onLeave = (): void => {
    hov = null;
    applySel();
  };
  const onFocusIn = (e: FocusEvent): void => {
    hov = keyOf(e.target as Element);
    applySel();
  };
  const onFold = (): void => {
    state.folded = !state.folded;
    r("fold").setAttribute("aria-pressed", String(state.folded));
    render();
  };
  const onFit = (): void => {
    state.fit = !state.fit;
    r("fit").setAttribute("aria-pressed", String(state.fit));
    applyFit();
  };
  let timer: number | undefined;
  const onResize = (): void => {
    window.clearTimeout(timer);
    timer = window.setTimeout(applyFit, 120);
  };

  host.addEventListener("click", onClick);
  host.addEventListener("keydown", onKey);
  cv.addEventListener("mouseover", onOver);
  cv.addEventListener("mouseleave", onLeave);
  cv.addEventListener("focusin", onFocusIn);
  cv.addEventListener("focusout", onLeave);
  r("fold").addEventListener("click", onFold);
  r("fit").addEventListener("click", onFit);
  window.addEventListener("resize", onResize);
  r("fold").setAttribute("aria-pressed", String(state.folded));
  r("fit").setAttribute("aria-pressed", String(state.fit));
  render();

  return () => {
    host.removeEventListener("click", onClick);
    host.removeEventListener("keydown", onKey);
    window.removeEventListener("resize", onResize);
    window.clearTimeout(timer);
  };
}
