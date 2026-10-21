import { describe, it, expect } from "vitest";
import { claudeMdFile, gitignoreFile, readmeFile } from "../../src/projects/baseline-files";

const text = { name: "proj", description: "A thing." };

describe("baseline files", () => {
  it("ignores local state, secrets, build output and worktrees", () => {
    const lines = gitignoreFile().split("\n");
    for (const line of [".DS_Store", "node_modules/", ".env", "dist/", "build/", ".claude/worktrees/"]) {
      expect(lines).toContain(line);
    }
  });

  it("README is the name and the description", () => {
    expect(readmeFile(text)).toBe("# proj\n\nA thing.\n");
  });

  it("CLAUDE.md names the project, has build/test slots, and leaves 'go live' to be defined", () => {
    const md = claudeMdFile(text);
    expect(md).toContain("# proj");
    expect(md).toContain("A thing.");
    expect(md).toContain("- Build:");
    expect(md).toContain("- Test:");
    expect(md).toContain("## Go live");
    expect(md).toContain("Ask the owner");
  });
});
