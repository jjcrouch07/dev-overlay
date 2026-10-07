import { describe, it, expect, vi } from "vitest";
import { buildScene } from "../../src/graph/track-scene";
import { drawTicks, drawTrackScene, wireHairline, type TrackDrawEnv } from "../../src/views/track-graph-draw";
import { commit, modelFor } from "../graph/track-fixtures";

const DAY = 86_400_000;
const SVG_NS = "http://www.w3.org/2000/svg";

function fixture(opts: { pxPerDay?: number; remote?: boolean } = {}) {
  const commits = [
    commit("c1", [], "2026-01-01T00:00:00Z"),
    commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
    commit("f1", ["c2"], "2026-01-02T12:00:00Z"),
    commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
    commit("m4", ["c3", "f1"], "2026-01-04T00:00:00Z"),
  ];
  const tips = [{ name: "main", tipHash: "m4" }, { name: "f", tipHash: "f1" }];
  const { graph, model } = modelFor(commits, tips, opts.remote === false ? [] : tips);
  const start = Date.parse("2026-01-01T00:00:00Z");
  const pxPerDay = opts.pxPerDay ?? 60;
  const scene = buildScene({ graph, model, xOfMs: (ms) => 100 + ((ms - start) / DAY) * pxPerDay, pxPerDay, top: 40, left: 0, right: 2000 });
  return { scene };
}

const env = (over: Partial<TrackDrawEnv> = {}): TrackDrawEnv => ({
  showTooltip: () => {},
  hideTooltip: () => {},
  tickText: (h) => `tick ${h}`,
  rowText: () => "row",
  connectorText: () => undefined,
  isDimmed: () => false,
  isWorktreeTip: () => false,
  status: () => undefined,
  ...over,
});

function draw(scene: ReturnType<typeof fixture>["scene"], e: TrackDrawEnv = env()) {
  const svg = document.createElementNS(SVG_NS, "svg") as SVGSVGElement;
  drawTrackScene(svg, scene, e);
  return svg;
}

describe("drawTrackScene strands", () => {
  it("draws one path per strand with its side and colour class", () => {
    const svg = draw(fixture().scene);
    const strands = svg.querySelectorAll("path.cd-strand");
    expect(strands).toHaveLength(4);
    expect(svg.querySelectorAll("path.cd-strand-github")).toHaveLength(2);
    expect(svg.querySelectorAll("path.cd-strand-machine")).toHaveLength(2);
    expect(svg.querySelector("path.cd-strand-github")!.classList.contains("cd-lane-0")).toBe(true);
  });

  it("clips the solid GitHub strand only where a pinch exists", () => {
    const svg = draw(fixture().scene);
    const clipped = [...svg.querySelectorAll("path.cd-strand-github")].filter((p) => p.hasAttribute("clip-path"));
    expect(clipped).toHaveLength(1); // the trunk, which has the fork attach
    const id = clipped[0].getAttribute("clip-path")!.match(/url\(#(.+)\)/)![1];
    expect(svg.querySelector(`clipPath[id="${id}"]`)!.querySelectorAll("rect")).toHaveLength(2);
  });

  it("draws no GitHub strand and no up tick when GitHub has no copy of the trunk", () => {
    const svg = draw(fixture({ remote: false }).scene);
    expect(svg.querySelectorAll("path.cd-strand-github")).toHaveLength(0);
    expect(svg.querySelectorAll(".cd-tick-up")).toHaveLength(0);
    expect(svg.querySelector(".cd-newest-line")).toBeNull();
  });
});

describe("drawTrackScene connectors", () => {
  it("draws the fork and merge connectors tagged with their lane, solid (no dash attribute)", () => {
    const svg = draw(fixture().scene);
    const fork = svg.querySelector("path.cd-connector-fork")!;
    // c2 is day 1 at 60 px/day: x = 100 + 60 = 160; the trunk row's centre is y 65; the branch's top strand is y 113.
    expect(fork.getAttribute("d")).toBe("M 160 65 V 101 Q 160 113 172 113");
    expect(fork.hasAttribute("data-lane")).toBe(true);
    expect(svg.querySelector("path.cd-connector-merge")).not.toBeNull();
    expect(fork.hasAttribute("stroke-dasharray")).toBe(false);
  });

  it("shows the merge route sentence when hovering a merge connector", () => {
    const show = vi.fn();
    const svg = draw(fixture().scene, env({ showTooltip: show, connectorText: (_l, kind) => (kind === "merge" ? "f is in main" : undefined) }));
    const hit = svg.querySelector("path.cd-connector-hit")!;
    hit.dispatchEvent(new MouseEvent("mouseenter", { clientX: 5, clientY: 5 }));
    expect(show).toHaveBeenCalledWith(expect.anything(), "f is in main");
  });
});

describe("connector styling", () => {
  it("a branch on both sides draws a solid half and a shifted dashed half", () => {
    const svg = draw(fixture().scene);
    const forks = [...svg.querySelectorAll("path.cd-connector-fork")];
    expect(forks).toHaveLength(2);
    expect(forks[0].classList.contains("cd-connector-github")).toBe(true);
    expect(forks[1].classList.contains("cd-connector-machine")).toBe(true);
    expect(forks[1].getAttribute("transform")).toMatch(/^translate\(/);
    expect(forks[1].getAttribute("d")).toBe(forks[0].getAttribute("d"));
  });

  it("a machine-only branch draws one dashed connector", () => {
    const svg = draw(fixture({ remote: false }).scene);
    const forks = [...svg.querySelectorAll("path.cd-connector-fork")];
    expect(forks).toHaveLength(1);
    expect(forks[0].classList.contains("cd-connector-machine")).toBe(true);
    expect(forks[0].hasAttribute("transform")).toBe(false);
  });

  it("only the first half of a merge carries the hover path", () => {
    const svg = draw(fixture().scene, env({ connectorText: (_lane, kind) => (kind === "merge" ? "merged" : undefined) }));
    expect(svg.querySelectorAll("path.cd-connector-hit")).toHaveLength(1);
  });
});

describe("drawTrackScene ticks", () => {
  it("draws one tick per commit at close zoom, and no bar stands for several", () => {
    const svg = draw(fixture().scene);
    expect(svg.querySelectorAll(".cd-tick-strong")).toHaveLength(0); // everything in this fixture is on both sides
  });

  it("draws a tick per commit when zoomed in, up and down halves, attach ticks marked", () => {
    const svg = draw(fixture().scene);
    expect(svg.querySelectorAll("g.cd-tick")).toHaveLength(5);
    expect(svg.querySelectorAll(".cd-tick-up")).toHaveLength(5);
    expect(svg.querySelectorAll(".cd-tick-down")).toHaveLength(5);
    expect(svg.querySelectorAll("g.cd-tick-attach")).toHaveLength(2);
  });

  it("starts each half of a tick on its own strand and reaches 14px beyond it (18px for an attach tick)", () => {
    const svg = draw(fixture().scene);
    // the trunk row's centre is y 65: the GitHub strand is at 63, the machine strand at 67
    const half = (hash: string, which: "up" | "down") => {
      const line = svg.querySelector(`g.cd-tick[data-hash="${hash}"] .cd-tick-${which}`)!;
      return [Number(line.getAttribute("y1")), Number(line.getAttribute("y2"))];
    };
    expect(half("c1", "up")).toEqual([63, 49]);
    expect(half("c1", "down")).toEqual([67, 81]);
    expect(half("c2", "up")).toEqual([63, 45]);
    expect(half("c2", "down")).toEqual([67, 85]);
  });

  it("shows the commit text on hover and fades commits by someone else", () => {
    const show = vi.fn();
    const svg = draw(fixture().scene, env({ showTooltip: show, isDimmed: (h) => h === "c1" }));
    svg.querySelector('g.cd-tick[data-hash="c2"] .cd-tick-hit')!.dispatchEvent(new MouseEvent("mouseenter"));
    expect(show).toHaveBeenCalledWith(expect.anything(), "tick c2");
    expect(svg.querySelector('g.cd-tick[data-hash="c1"]')!.classList.contains("cd-dimmed")).toBe(true);
  });

  it("marks a worktree's tip commit and shows CI and PR status", () => {
    const svg = draw(
      fixture().scene,
      env({ isWorktreeTip: (h) => h === "c3", status: (h) => (h === "c2" ? { ci: "✓", pr: 7 } : undefined) })
    );
    expect(svg.querySelectorAll(".cd-tick-worktree")).toHaveLength(1);
    expect(svg.querySelector(".cd-node-ci")!.textContent).toBe("✓");
    expect(svg.querySelector(".cd-node-pr")!.textContent).toBe("#7");
  });
});

describe("drawTrackScene newest line and hover", () => {
  it("draws one dashed vertical line with its label at the newest commit", () => {
    const svg = draw(fixture().scene);
    const line = svg.querySelector("g.cd-newest-line")!;
    expect(line.querySelector("text")!.textContent).toMatch(/^your newest commit · /);
    expect(Number(line.querySelector("line")!.getAttribute("x1"))).toBe(Number(line.querySelector("line")!.getAttribute("x2")));
  });

  it("gives each row a hover area that reports through the env", () => {
    const show = vi.fn();
    const svg = draw(fixture().scene, env({ showTooltip: show, rowText: (l) => `row ${l}` }));
    expect(svg.querySelectorAll("rect.cd-track-hit")).toHaveLength(2);
    svg.querySelector("rect.cd-track-hit")!.dispatchEvent(new MouseEvent("mousemove"));
    expect(show).toHaveBeenCalledWith(expect.anything(), expect.stringMatching(/^row /));
  });
});

describe("clip paths when two repo views share one document", () => {
  it("gives every drawing its own clip path ids so one repo's pinch never clips another's strand", () => {
    const a = draw(fixture().scene);
    const b = draw(fixture().scene);
    document.body.append(a, b);
    try {
      const ids = [...document.querySelectorAll("clipPath")].map((c) => c.id);
      expect(ids.length).toBeGreaterThanOrEqual(2);
      expect(new Set(ids).size).toBe(ids.length);
      // each strand points at a clip path inside its own svg
      for (const svg of [a, b]) {
        const ref = svg.querySelector("path[clip-path]")!.getAttribute("clip-path")!.match(/url\(#(.+)\)/)![1];
        expect(svg.querySelector(`clipPath[id="${ref}"]`)).not.toBeNull();
      }
    } finally {
      a.remove();
      b.remove();
    }
  });
});

describe("wireHairline", () => {
  it("moves the hairline to the pointer and hides it when the pointer leaves", () => {
    const svg = draw(fixture().scene);
    wireHairline(svg);
    const line = svg.querySelector("line.cd-hairline") as SVGLineElement;
    svg.getBoundingClientRect = () => ({ left: 10, top: 0, width: 1000, height: 300, right: 1010, bottom: 300, x: 10, y: 0, toJSON() {} }) as DOMRect;
    svg.dispatchEvent(new MouseEvent("mousemove", { clientX: 110 }));
    expect(line.getAttribute("x1")).toBe("100");
    expect(line.style.display).not.toBe("none");
    svg.dispatchEvent(new MouseEvent("mouseleave"));
    expect(line.style.display).toBe("none");
  });

  it("is wired only once per svg", () => {
    const svg = draw(fixture().scene);
    const add = vi.spyOn(svg, "addEventListener");
    wireHairline(svg);
    wireHairline(svg);
    expect(add.mock.calls.filter(([type]) => type === "mousemove")).toHaveLength(1);
  });
});

describe("bars when zoomed out", () => {
  // 20 daily commits on main; you have the first 10, GitHub has all 20.
  function far(pxPerDay = 2) {
    const commits = Array.from({ length: 20 }, (_, i) =>
      commit(`d${i + 1}`, i === 0 ? [] : [`d${i}`], new Date(Date.UTC(2026, 0, 1) + i * DAY).toISOString(), `commit ${i + 1}`)
    );
    const { graph, model } = modelFor(commits, [{ name: "main", tipHash: "d10" }], [{ name: "main", tipHash: "d20" }]);
    const start = Date.UTC(2026, 0, 1);
    return buildScene({ graph, model, xOfMs: (ms) => 100 + ((ms - start) / DAY) * pxPerDay, pxPerDay, top: 40, left: 0, right: 2000 });
  }

  it("draws marks for stretches, visible (not faded out), fewer than the commits", () => {
    const svg = draw(far());
    const marks = [...svg.querySelectorAll("g.cd-tick")];
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.length).toBeLessThan(20);
    expect(marks.every((m) => m.getAttribute("opacity") !== "0")).toBe(true);
  });

  it("draws commits only on GitHub as strong up bars with a thick stroke, and commits on both sides faint", () => {
    const svg = draw(far());
    const strong = [...svg.querySelectorAll("line.cd-tick-up.cd-tick-strong")];
    expect(strong.length).toBeGreaterThan(0);
    expect((strong[0] as SVGLineElement).style.getPropertyValue("stroke-width")).toBe("3.4");
    const faint = [...svg.querySelectorAll("line.cd-tick-up:not(.cd-tick-strong)")];
    expect(faint.length).toBeGreaterThan(0);
    expect(Number((faint[0] as SVGLineElement).style.getPropertyValue("stroke-opacity"))).toBeCloseTo(0.4, 2);
    expect(svg.querySelectorAll("line.cd-tick-down.cd-tick-strong")).toHaveLength(0); // nothing only on your machine
  });

  it("draws faint bars starting clear of the strand, solid (not dashed) far away", () => {
    const svg = draw(far());
    const up = svg.querySelector("line.cd-tick-up:not(.cd-tick-strong)")!;
    const down = svg.querySelector("line.cd-tick-down:not(.cd-tick-strong)") as SVGLineElement;
    // the trunk row's centre is y 65; strands at 63 (GitHub) and 67 (machine); faint bars start 3px past them
    expect(Number(up.getAttribute("y1"))).toBe(60);
    expect(Number(down.getAttribute("y1"))).toBe(70);
    expect(down.style.getPropertyValue("stroke-dasharray")).toBe("none");
  });

  it("brings the faint bars onto the strands and dashes the machine half once they are ticks", () => {
    const svg = draw(fixture().scene); // 60 px/day
    const down = svg.querySelector('g.cd-tick[data-hash="c1"] .cd-tick-down') as SVGLineElement;
    expect(Number(down.getAttribute("y1"))).toBe(67);
    expect(down.style.getPropertyValue("stroke-dasharray")).toBe("");
  });

  it("makes a taller bar for more commits", () => {
    const svg = draw(far());
    const heights = [...svg.querySelectorAll("line.cd-tick-up.cd-tick-strong")].map((l) => Math.abs(Number(l.getAttribute("y1")) - Number(l.getAttribute("y2"))));
    expect(Math.max(...heights)).toBeGreaterThan(Math.min(...heights));
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(14);
  });

  it("hovering a bar for several commits asks for the group's words, and a single commit for its own", () => {
    const show = vi.fn();
    const svg = draw(far(), env({ showTooltip: show, groupText: (hashes) => `group of ${hashes.length}`, tickText: (h) => `tick ${h}` }));
    svg.querySelector("g.cd-tick .cd-tick-hit")!.dispatchEvent(new MouseEvent("mouseenter", { clientX: 1, clientY: 1 }));
    expect(show.mock.calls[0][1]).toMatch(/^group of \d+$/);
  });

  it("fades a bar only when every commit in it is by someone else", () => {
    const svg = draw(far(), env({ isDimmed: (h) => h === "d1" }));
    const first = svg.querySelector('g.cd-tick[data-hash="d3"]') ?? svg.querySelector("g.cd-tick")!;
    expect(first.classList.contains("cd-dimmed")).toBe(false); // d1 is dimmed but d2, d3 are not
  });
});

describe("focus drawing", () => {
  function focused() {
    const commits = [
      commit("c1", [], "2026-01-01T00:00:00Z"),
      commit("g1", ["c1"], "2026-01-01T12:00:00Z"),
      commit("c2", ["c1"], "2026-01-02T00:00:00Z"),
      commit("f1", ["c2"], "2026-01-02T12:00:00Z", "add the form"),
      commit("c3", ["c2"], "2026-01-03T00:00:00Z"),
      commit("m4", ["c3", "f1"], "2026-01-04T00:00:00Z"),
    ];
    const tips = [{ name: "main", tipHash: "m4" }, { name: "f", tipHash: "f1" }, { name: "g", tipHash: "g1" }];
    const { graph, model } = modelFor(commits, tips, tips);
    const lane = model.tracks.find((t) => t.strands.some((s) => s.name === "f"))!.laneIndex;
    const start = Date.parse("2026-01-01T00:00:00Z");
    return buildScene({ graph, model, xOfMs: (ms) => 100 + ((ms - start) / DAY) * 40, pxPerDay: 40, top: 40, left: 0, right: 2000, focusLane: lane });
  }

  it("dims the strands of the context row only", () => {
    const svg = draw(focused());
    expect(svg.querySelectorAll("path.cd-strand-dim").length).toBeGreaterThan(0);
    expect(svg.querySelectorAll("path.cd-strand:not(.cd-strand-dim)").length).toBeGreaterThan(0);
  });

  it("writes a label next to a focused tick", () => {
    const svg = draw(focused());
    const labels = [...svg.querySelectorAll("text.cd-tick-label")].map((t) => t.textContent);
    expect(labels.some((t) => t!.startsWith("f1") && t!.includes("add the form"))).toBe(true);
  });

  it("says how many branches are hidden", () => {
    const svg = draw(focused());
    expect(svg.querySelector("text.cd-focus-note")!.textContent).toBe("+ 1 more branch");
  });

  it("writes no note when nothing is hidden", () => {
    expect(draw(fixture().scene).querySelector("text.cd-focus-note")).toBeNull();
  });
});

describe("drawTicks", () => {
  it("every tick lists all the commits it stands for, so a highlight can find it", () => {
    const svg = draw(fixture({ pxPerDay: 0.5 }).scene);
    const ticks = [...svg.querySelectorAll("g.cd-tick")];
    expect(ticks.length).toBeGreaterThan(0);
    for (const t of ticks) expect(t.getAttribute("data-hashes")!.split(" ")).toContain(t.getAttribute("data-hash"));
    expect(ticks.some((t) => t.getAttribute("data-hashes")!.includes(" "))).toBe(true); // a bar for several commits
  });

  it("draws only the ticks into any group, with the same markup drawTrackScene gives them", () => {
    const { scene } = fixture();
    const g = document.createElementNS(SVG_NS, "g") as SVGGElement;
    drawTicks(g, scene, env());
    expect(g.querySelector("path.cd-strand")).toBeNull();
    expect(g.querySelectorAll("g.cd-tick")).toHaveLength(scene.ticks.length);
    const full = draw(scene);
    expect(g.querySelector("g.cd-tick")!.outerHTML).toBe(full.querySelector("g.cd-tick")!.outerHTML);
  });
});
