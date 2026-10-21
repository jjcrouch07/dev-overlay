import { describe, it, expect } from "vitest";
import { validateProjectName } from "../../src/projects/names";

describe("validateProjectName", () => {
  it.each(["my-project", "a", "Talon2", "my.app_v2", "7days"])("accepts %s", (name) => {
    expect(validateProjectName(name)).toEqual({ ok: true });
  });

  it("asks for a name when empty", () => {
    expect(validateProjectName("")).toEqual({ ok: false, reason: "Enter a name." });
  });

  it.each([" lead", "-dash", ".dot", "_under"])("rejects %j: must start with a letter or number", (name) => {
    expect(validateProjectName(name)).toEqual({ ok: false, reason: "Start with a letter or a number." });
  });

  it.each(["has space", "slash/name", "a;b", "quote'd", "aémoji", "a&&b"])("rejects %j: only simple characters", (name) => {
    expect(validateProjectName(name)).toEqual({
      ok: false,
      reason: "Use only letters, numbers, dots, dashes and underscores.",
    });
  });

  it("rejects a name GitHub would refuse", () => {
    expect(validateProjectName("thing.git")).toEqual({ ok: false, reason: "A name can't end in .git." });
    expect(validateProjectName("THING.GIT")).toEqual({ ok: false, reason: "A name can't end in .git." });
  });

  it("rejects names over 100 characters", () => {
    expect(validateProjectName("a".repeat(100))).toEqual({ ok: true });
    expect(validateProjectName("a".repeat(101))).toEqual({ ok: false, reason: "Use 100 characters or fewer." });
  });
});
