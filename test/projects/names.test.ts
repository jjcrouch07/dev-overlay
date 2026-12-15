import { describe, it, expect } from "vitest";
import { validateProjectName, validateFolderName } from "../../src/projects/names";

describe("validateProjectName", () => {
  it.each(["my-project", "a", "Acme2", "my.app_v2", "7days"])("accepts %s", (name) => {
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

describe("validateFolderName", () => {
  it.each(["Work", "Personal", "School Work", "my.group_2", "7days"])("accepts %s", (name) => {
    expect(validateFolderName(name)).toEqual({ ok: true });
  });

  it("asks for a folder when empty or blank", () => {
    expect(validateFolderName("")).toEqual({ ok: false, reason: "Choose a folder." });
    expect(validateFolderName("   ")).toEqual({ ok: false, reason: "Choose a folder." });
  });

  it.each([".hidden", "..", "../x", "-dash", "_under"])("rejects %j: must start with a letter or number", (name) => {
    expect(validateFolderName(name)).toEqual({ ok: false, reason: "Start with a letter or a number." });
  });

  it.each(["a/b", "a\\b", "a/../x", "a;b", "quote'd"])("rejects %j: no path characters", (name) => {
    expect(validateFolderName(name)).toEqual({
      ok: false,
      reason: "Use only letters, numbers, spaces, dots, dashes and underscores.",
    });
  });

  it("rejects a name that ends in a space or a dot", () => {
    expect(validateFolderName("name ").ok).toBe(false);
    expect(validateFolderName("name.").ok).toBe(false);
  });

  it("rejects names over 100 characters", () => {
    expect(validateFolderName("a".repeat(101)).ok).toBe(false);
  });
});
