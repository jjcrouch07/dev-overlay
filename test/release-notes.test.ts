// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const FOOTER = "Provided as is, no support, not for sale.";
const CHANGELOG = `# Changelog

## [Unreleased]

- unreleased-bullet

## [2026.12.03-2] - 2026-12-03

- second-release-bullet

## [2026.12.03] - 2026-12-03

- first-release-bullet

## [2026.11.01] - 2026-11-01

- old-release-bullet

## [2026.10.01] - 2026-10-01

`;

let changelogPath = "";

function notes(tag: string): string {
  return execFileSync("bash", ["scripts/release-notes.sh", tag, changelogPath], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function failure(tag: string): string {
  try {
    notes(tag);
  } catch (e) {
    return String((e as { stderr?: string }).stderr ?? "");
  }
  throw new Error(`expected release-notes.sh to fail for ${tag}`);
}

beforeAll(() => {
  changelogPath = join(mkdtempSync(join(tmpdir(), "relnotes-")), "CHANGELOG.md");
  writeFileSync(changelogPath, CHANGELOG);
});

describe("scripts/release-notes.sh", () => {
  it("prints the section body and footer for a tag", () => {
    const out = notes("v2026.12.03");
    expect(out).toContain("first-release-bullet");
    expect(out.trimEnd().endsWith(FOOTER)).toBe(true);
  });

  it("does not include other sections", () => {
    const out = notes("v2026.12.03");
    expect(out).not.toContain("unreleased-bullet");
    expect(out).not.toContain("old-release-bullet");
    expect(out).not.toContain("second-release-bullet");
  });

  it("maps a second same-day tag to its own section", () => {
    const out = notes("v2026.12.03-2");
    expect(out).toContain("second-release-bullet");
    expect(out).not.toContain("first-release-bullet");
  });

  it("fails clearly when the section is missing", () => {
    expect(failure("v2030.01.01")).toContain("No CHANGELOG section for 2030.01.01");
  });

  it("fails when the section is empty", () => {
    expect(failure("v2026.10.01")).toContain("No CHANGELOG section for 2026.10.01");
  });
});
