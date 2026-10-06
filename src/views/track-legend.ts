const SVG_NS = "http://www.w3.org/2000/svg";

function swatch(draw: (svg: SVGSVGElement) => void): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "cd-legend-swatch");
  svg.setAttribute("width", "34");
  svg.setAttribute("height", "26");
  svg.setAttribute("viewBox", "0 0 34 26");
  svg.setAttribute("aria-hidden", "true");
  draw(svg);
  return svg;
}
function line(svg: SVGSVGElement, x1: number, y1: number, x2: number, y2: number, cls: string): void {
  const l = document.createElementNS(SVG_NS, "line");
  l.setAttribute("x1", String(x1));
  l.setAttribute("y1", String(y1));
  l.setAttribute("x2", String(x2));
  l.setAttribute("y2", String(y2));
  l.setAttribute("class", cls);
  svg.appendChild(l);
}
function path(svg: SVGSVGElement, d: string, cls: string): void {
  const p = document.createElementNS(SVG_NS, "path");
  p.setAttribute("d", d);
  p.setAttribute("class", cls);
  svg.appendChild(p);
}

interface Entry {
  swatch: (svg: SVGSVGElement) => void;
  text: string;
}

function group(className: string, entries: Entry[]): HTMLElement {
  const el = document.createElement("div");
  el.className = `cd-legend-group ${className}`;
  for (const entry of entries) {
    const item = document.createElement("span");
    item.className = "cd-legend-item";
    item.appendChild(swatch(entry.swatch));
    const words = document.createElement("span");
    words.textContent = entry.text;
    item.appendChild(words);
    el.appendChild(item);
  }
  return el;
}

/** Two short groups under the graph in plain words: what the lines mean zoomed out, what the ticks mean zoomed in. */
export function renderTrackLegend(parent: HTMLElement, opts: { hasGithub: boolean }): { setZoomedIn(zoomedIn: boolean): void } {
  const wrap = document.createElement("div");
  wrap.className = "cd-legend";

  const faintBars = (svg: SVGSVGElement): void => {
    for (const [x, h] of [[8, 5], [14, 9], [20, 4], [26, 7]]) {
      line(svg, x, 12, x, 12 - h, "cd-legend-bar-faint");
      line(svg, x, 14, x, 14 + h, "cd-legend-bar-faint");
    }
  };
  const ffPill = (svg: SVGSVGElement): void => {
    const r = document.createElementNS(SVG_NS, "rect");
    for (const [k, v] of Object.entries({ x: 6, y: 3, width: 22, height: 9, rx: 4.5, class: "cd-legend-pill" })) r.setAttribute(k, String(v));
    svg.appendChild(r);
    line(svg, 17, 12, 17, 17, "cd-legend-newest");
    line(svg, 4, 21, 30, 21, "cd-legend-estimate");
  };
  const topLine = (svg: SVGSVGElement): void => line(svg, 2, 9, 32, 9, "cd-legend-github");
  const bottomLine = (svg: SVGSVGElement): void => line(svg, 2, 17, 32, 17, "cd-legend-machine");
  const out: Entry[] = opts.hasGithub
    ? [
        { swatch: topLine, text: "Top line: on GitHub" },
        { swatch: bottomLine, text: "Bottom dashed: on your machine" },
        {
          swatch: (s) => path(s, "M2 9 L10 9 C14 9 14 13 17 13 C20 13 20 9 24 9 L32 9 M2 17 L10 17 C14 17 14 13 17 13 C20 13 20 17 24 17 L32 17", "cd-legend-machine"),
          text: "Pinch: another branch attaches",
        },
        {
          swatch: (s) => {
            line(s, 2, 9, 32, 9, "cd-legend-github");
            line(s, 2, 17, 32, 17, "cd-legend-machine-b");
          },
          text: "Two names: yours differs from GitHub's",
        },
        { swatch: (s) => line(s, 2, 13, 16, 13, "cd-legend-machine"), text: "Stub: name with no commits" },
        { swatch: (s) => line(s, 17, 2, 17, 24, "cd-legend-newest"), text: "Dashed vertical: your newest commit" },
        { swatch: (s) => line(s, 17, 13, 17, 3, "cd-legend-bar"), text: "Bar up: only on GitHub, taller = more" },
        { swatch: faintBars, text: "Faint bars: on both sides" },
        { swatch: ffPill, text: "» fast-forwarded; line = estimate" },
      ]
    : [
        { swatch: bottomLine, text: "Dashed line: on your machine" },
        { swatch: (s) => line(s, 2, 13, 16, 13, "cd-legend-machine"), text: "Stub: name with no commits" },
        { swatch: faintBars, text: "Bars: your commits, taller = more" },
      ];
  const tick =
    (up: boolean, down: boolean, thick = false) =>
    (svg: SVGSVGElement): void => {
      const cls = thick ? "cd-legend-tick cd-legend-tick-thick" : "cd-legend-tick";
      if (up) line(svg, 17, 13, 17, 2, cls);
      if (down) line(svg, 17, 13, 17, 24, `${cls} cd-legend-tick-down`);
    };
  const into: Entry[] = opts.hasGithub
    ? [
        { swatch: tick(true, false), text: "Tick up: the commit is on GitHub" },
        { swatch: tick(false, true), text: "Tick down: the commit is on your machine" },
        { swatch: tick(true, true), text: "Both: the commit is on both" },
        { swatch: tick(true, true, true), text: "Thick tick: another branch attaches here" },
      ]
    : [
        { swatch: tick(false, true), text: "Tick down: the commit is on your machine" },
        { swatch: tick(false, true, true), text: "Thick tick: another branch attaches here" },
      ];

  const outEl = group("cd-legend-out", out);
  const inEl = group("cd-legend-in", into);
  wrap.append(outEl, inEl);
  parent.appendChild(wrap);

  const set = (el: HTMLElement, hidden: boolean): void => {
    el.hidden = hidden;
    // Obsidian's theme resets `display` on some elements; an inline !important beats any stylesheet rule.
    if (hidden) el.style.setProperty("display", "none", "important");
    else el.style.removeProperty("display");
  };
  set(inEl, true);
  return {
    setZoomedIn(zoomedIn: boolean): void {
      set(outEl, zoomedIn);
      set(inEl, !zoomedIn);
    },
  };
}
