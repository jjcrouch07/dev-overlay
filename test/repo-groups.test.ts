import { describe, it, expect } from "vitest";
import {
  GROUP_COLORS,
  addGroup,
  assignRepo,
  deleteGroup,
  readGrouping,
  recolorGroup,
  renameGroup,
  sectionsFor,
  type Grouping,
} from "../src/repo-groups";

const repo = (name: string) => ({ name, path: `/v/${name}` });
const empty: Grouping = { groups: [], assignment: {} };

describe("addGroup", () => {
  it("adds a group with a trimmed name, the next unused colour and a stable id", () => {
    const { grouping, id } = addGroup(empty, "  HCS ");
    expect(grouping.groups).toEqual([{ id: "hcs", name: "HCS", color: GROUP_COLORS[0].value }]);
    expect(id).toBe("hcs");
    const second = addGroup(grouping, "Personal");
    expect(second.grouping.groups[1].color).toBe(GROUP_COLORS[1].value);
  });
  it("gives a unique id when the name's id is taken by another group", () => {
    const a = addGroup(empty, "HCS");
    const renamed = renameGroup(a.grouping, "hcs", "School");
    const b = addGroup(renamed, "HCS");
    expect(b.id).not.toBe("hcs");
    expect(new Set(b.grouping.groups.map((g) => g.id)).size).toBe(2);
  });
  it("returns the existing group when the name is already used (ignoring case)", () => {
    const a = addGroup(empty, "HCS");
    const b = addGroup(a.grouping, "hcs");
    expect(b.grouping.groups).toHaveLength(1);
    expect(b.id).toBe("hcs");
  });
  it("ignores an empty name", () => {
    const r = addGroup(empty, "   ");
    expect(r.grouping).toBe(empty);
    expect(r.id).toBeNull();
  });
  it("cycles the palette when every colour is taken", () => {
    let g = empty;
    for (let i = 0; i <= GROUP_COLORS.length; i++) g = addGroup(g, `g${i}`).grouping;
    expect(g.groups[GROUP_COLORS.length].color).toBe(GROUP_COLORS[0].value);
  });
  it("does not change the grouping it was given", () => {
    const before = JSON.stringify(empty);
    addGroup(empty, "HCS");
    expect(JSON.stringify(empty)).toBe(before);
  });
});

describe("renameGroup and recolorGroup", () => {
  const g = addGroup(empty, "HCS").grouping;
  it("renames a group, keeping its id and repos", () => {
    const moved = assignRepo(g, "/v/a", "hcs");
    const r = renameGroup(moved, "hcs", " School ");
    expect(r.groups[0]).toMatchObject({ id: "hcs", name: "School" });
    expect(r.assignment["/v/a"]).toBe("hcs");
  });
  it("ignores an empty new name or an unknown id", () => {
    expect(renameGroup(g, "hcs", " ")).toBe(g);
    expect(renameGroup(g, "nope", "X")).toBe(g);
  });
  it("recolours a group", () => {
    expect(recolorGroup(g, "hcs", "#123456").groups[0].color).toBe("#123456");
  });
});

describe("assignRepo", () => {
  const g = addGroup(empty, "HCS").grouping;
  it("puts a repo in a group and takes it out again with null", () => {
    const a = assignRepo(g, "/v/a", "hcs");
    expect(a.assignment).toEqual({ "/v/a": "hcs" });
    expect(assignRepo(a, "/v/a", null).assignment).toEqual({});
  });
  it("moves a repo from one group to another", () => {
    const two = addGroup(g, "Personal").grouping;
    const a = assignRepo(assignRepo(two, "/v/a", "hcs"), "/v/a", "personal");
    expect(a.assignment["/v/a"]).toBe("personal");
  });
  it("ignores a group that does not exist", () => {
    expect(assignRepo(g, "/v/a", "ghost")).toBe(g);
  });
});

describe("deleteGroup", () => {
  it("removes the group and sends its repos back to no group, keeping other assignments", () => {
    let g = addGroup(addGroup(empty, "HCS").grouping, "Personal").grouping;
    g = assignRepo(assignRepo(g, "/v/a", "hcs"), "/v/b", "personal");
    const r = deleteGroup(g, "hcs");
    expect(r.groups.map((x) => x.id)).toEqual(["personal"]);
    expect(r.assignment).toEqual({ "/v/b": "personal" });
  });
});

describe("sectionsFor", () => {
  const repos = ["a", "b", "c", "d"].map(repo);
  it("with no groups at all, shows every repo in one plain section called Repos", () => {
    const s = sectionsFor(repos, empty);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ id: null, name: "Repos" });
    expect(s[0].repos.map((r) => r.name)).toEqual(["a", "b", "c", "d"]);
  });
  it("lists groups in order, then Other for repos without a group, keeping scan order inside each", () => {
    let g = addGroup(addGroup(empty, "HCS").grouping, "Personal").grouping;
    g = assignRepo(assignRepo(assignRepo(g, "/v/d", "hcs"), "/v/b", "hcs"), "/v/a", "personal");
    const s = sectionsFor(repos, g);
    expect(s.map((x) => [x.name, x.repos.map((r) => r.name)])).toEqual([
      ["HCS", ["b", "d"]],
      ["Personal", ["a"]],
      ["Other", ["c"]],
    ]);
    expect(s[0].color).toBe(g.groups[0].color);
    expect(s[2].id).toBeNull();
  });
  it("leaves Other out when every repo has a group, but keeps an empty group", () => {
    let g = addGroup(addGroup(empty, "HCS").grouping, "Empty").grouping;
    for (const r of repos) g = assignRepo(g, r.path, "hcs");
    const s = sectionsFor(repos, g);
    expect(s.map((x) => x.name)).toEqual(["HCS", "Empty"]);
    expect(s[1].repos).toEqual([]);
  });
  it("puts a repo whose group no longer exists in Other", () => {
    const g: Grouping = { groups: [], assignment: { "/v/a": "gone" } };
    const withOne = addGroup(g, "HCS").grouping;
    const s = sectionsFor(repos, withOne);
    expect(s.find((x) => x.id === null)!.repos).toHaveLength(4);
  });
  it("ignores assignments for repos that are not on the dashboard (hidden or gone)", () => {
    const g = assignRepo(addGroup(empty, "HCS").grouping, "/v/hidden", "hcs");
    expect(sectionsFor(repos, g)[0].repos).toEqual([]);
  });
});

describe("readGrouping", () => {
  it("accepts well-formed saved data", () => {
    const saved = { repoGroups: [{ id: "hcs", name: "HCS", color: "#111111" }], repoGroupOf: { "/v/a": "hcs" } };
    expect(readGrouping(saved)).toEqual({ groups: saved.repoGroups, assignment: saved.repoGroupOf });
  });
  it("falls back to empty for missing or malformed data and drops bad entries", () => {
    expect(readGrouping({})).toEqual(empty);
    expect(readGrouping({ repoGroups: "x", repoGroupOf: 5 })).toEqual(empty);
    const r = readGrouping({ repoGroups: [{ id: "a" }, { id: "ok", name: "OK", color: "#000000" }], repoGroupOf: { "/v/a": 3, "/v/b": "ok" } });
    expect(r.groups.map((g) => g.id)).toEqual(["ok"]);
    expect(r.assignment).toEqual({ "/v/b": "ok" });
  });
});
