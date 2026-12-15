import { describe, it, expect } from "vitest";
import { GROUP_COLORS, groupColor, sectionsFor } from "../src/repo-sections";

const r = (name: string, group?: string) => ({ name, path: `/c/${group ?? ""}/${name}`, group });

describe("sectionsFor", () => {
  it("is one plain Repos section when no repo sits in a subfolder", () => {
    const s = sectionsFor([r("a"), r("b")]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ id: null, name: "Repos", color: "" });
    expect(s[0].repos.map((x) => x.name)).toEqual(["a", "b"]);
  });

  it("makes a section per subfolder sorted by name, then Other for repos loose at the top", () => {
    const s = sectionsFor([r("x", "Personal"), r("loose"), r("y", "alpha"), r("z", "Personal")]);
    expect(s.map((x) => x.name)).toEqual(["alpha", "Personal", "Other"]);
    expect(s.map((x) => x.id)).toEqual(["alpha", "Personal", null]);
    expect(s[1].repos.map((x) => x.name)).toEqual(["x", "z"]);
    expect(s[2].repos.map((x) => x.name)).toEqual(["loose"]);
  });

  it("has no Other section when every repo is in a subfolder, and no section for an empty one", () => {
    const s = sectionsFor([r("x", "A")]);
    expect(s.map((x) => x.name)).toEqual(["A"]);
  });

  it("gives a group a stable palette colour and the catch-all none", () => {
    const s = sectionsFor([r("x", "A"), r("loose")]);
    expect(s[0].color).toBe(groupColor("A"));
    expect(GROUP_COLORS.map((c) => c.value)).toContain(s[0].color);
    expect(groupColor("A")).toBe(groupColor("A"));
    expect(s[1].color).toBe("");
  });
});
