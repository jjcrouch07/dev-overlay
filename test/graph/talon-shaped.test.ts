import { describe, it, expect } from "vitest";
import { trackNames } from "../../src/graph/build-tracks";
import { modelFor, talonShaped, trackNamed } from "./track-fixtures";

describe("talon-hub shaped history", () => {
  const { commits, localTips, remoteTips } = talonShaped();
  const { graph, model } = modelFor(commits, localTips, remoteTips);
  const nameOf = (laneIndex: number) => model.tracks.find((t) => t.laneIndex === laneIndex)!.strands[0].name;

  it("has seven tracks: the alias gets no row of its own", () => {
    expect(model.tracks).toHaveLength(7);
    expect(model.tracks.filter((t) => t.stub)).toHaveLength(2);
  });

  it("main's machine strand stops at your local main while GitHub's runs to the newest commit", () => {
    const main = trackNamed(model, "main")!;
    expect(main.strands.find((s) => s.side === "machine")!.tipHash).toBe("m2");
    expect(main.strands.find((s) => s.side === "github")!.tipHash).toBe("top");
    expect(main.ticks).toEqual(["m1", "m2", "m3", "m4", "m5", "j", "top"]);
  });

  it("the two zero-commit branches are machine-only stubs on commits main already has", () => {
    const jv = trackNamed(model, "feature/jv-roster-promotion")!;
    const notify = trackNamed(model, "feature/physical-notify-digest")!;
    expect(jv).toMatchObject({ stub: true, forkHash: "m3", mergeHash: null });
    expect(notify).toMatchObject({ stub: true, forkHash: "m4", mergeHash: null });
    expect(jv.strands.map((s) => s.side)).toEqual(["machine"]);
  });

  it("the alias pair is one track: GitHub name on top, your merge name below, stale local marked", () => {
    const pair = trackNamed(model, "feature/physical-expiry-tracking")!;
    expect(pair).toBe(trackNamed(model, "merge/all-features-into-physicals"));
    expect(pair.ticks).toEqual(["x"]);
    expect(pair.staleLocal).toEqual({ name: "feature/physical-expiry-tracking", tipHash: "m3" });
    expect(pair.strands.map((s) => [s.side, s.name])).toEqual([
      ["github", "feature/physical-expiry-tracking"],
      ["machine", "merge/all-features-into-physicals"],
    ]);
    // Josh's merge exists only on GitHub, so the GitHub strand runs on to it.
    expect(pair.strands[0].runsOnTo).toBe("j");
    expect(pair.mergeHash).toBe("j");
    expect(trackNames(pair, true).map((n) => n.note)).toEqual([undefined, "name only on your machine"]);
  });

  it("branches that merged through another branch sit under it, not under the trunk", () => {
    const names = model.rowOrder.map(nameOf);
    expect(names).toEqual([
      "main",
      // jv-roster-promotion and physical-notify-digest point at main commits: names on trunk commits, no rows
      "newest-as-of-8/26",
      "feature/physical-expiry-tracking",
      "feature/standings-inclusion",
      "feature/tryout-event-builder",
    ]);
    expect(trackNamed(model, "feature/standings-inclusion")!.mergeHash).toBe("x");
  });

  it("names only GitHub has and names only your machine has read as such", () => {
    expect(trackNamed(model, "newest-as-of-8/26")!.strands.map((s) => s.side)).toEqual(["github"]);
    expect(trackNamed(model, "feature/tryout-event-builder")!.strands.map((s) => s.side)).toEqual(["machine"]);
  });

  it("the vertical line is at your own merge (newest on your machine), GitHub's newest is the tip", () => {
    expect(model.newestLocalHash).toBe("x");
    expect(model.githubNewestHash).toBe("top");
    expect(graph.commits.find((c) => c.hash === "j")!.side).toBe("github");
  });
});
