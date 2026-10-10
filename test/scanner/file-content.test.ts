// test/scanner/file-content.test.ts
import { describe, it, expect } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isBinaryContent, readFileForViewer, readFullTextForCopy } from "../../src/scanner/file-content";

describe("file-content", () => {
  it("detects a buffer containing a null byte as binary", () => {
    expect(isBinaryContent(Buffer.from([0x00, 0x01, 0x02]))).toBe(true);
  });

  it("treats plain text as non-binary", () => {
    expect(isBinaryContent(Buffer.from("hello world", "utf-8"))).toBe(false);
  });

  it("reads a text file and reports isBinary false", async () => {
    const dir = await mkdtemp(join(tmpdir(), "coding-dashboard-content-"));
    const filePath = join(dir, "sample.txt");
    await writeFile(filePath, "const x = 1;");
    expect(await readFileForViewer(filePath)).toEqual({ isBinary: false, content: "const x = 1;" });
    await rm(dir, { recursive: true, force: true });
  });

  it("reads a binary file and reports isBinary true without throwing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "coding-dashboard-content-"));
    const filePath = join(dir, "sample.bin");
    await writeFile(filePath, Buffer.from([0x00, 0xff, 0x10, 0x00]));
    const result = await readFileForViewer(filePath);
    expect(result.isBinary).toBe(true);
    await rm(dir, { recursive: true, force: true });
  });

  it("truncates a file larger than the preview cap instead of returning it whole", async () => {
    const dir = await mkdtemp(join(tmpdir(), "coding-dashboard-content-"));
    const filePath = join(dir, "huge.log");
    await writeFile(filePath, "a".repeat(300_000));
    const result = await readFileForViewer(filePath);
    expect(result.isBinary).toBe(false);
    expect(result.content.length).toBeLessThan(300_000);
    expect(result.content).toContain("truncated");
    await rm(dir, { recursive: true, force: true });
  });

  it("does not truncate a file at or under the preview cap", async () => {
    const dir = await mkdtemp(join(tmpdir(), "coding-dashboard-content-"));
    const filePath = join(dir, "normal.log");
    const body = "a".repeat(1000);
    await writeFile(filePath, body);
    const result = await readFileForViewer(filePath);
    expect(result.content).toBe(body);
    await rm(dir, { recursive: true, force: true });
  });

  it("marks a truncated preview so the viewer knows the text is not the whole file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "coding-dashboard-content-"));
    const filePath = join(dir, "huge.log");
    await writeFile(filePath, "a".repeat(300_000));
    expect((await readFileForViewer(filePath)).truncated).toBe(true);
    await writeFile(filePath, "a".repeat(1000));
    expect((await readFileForViewer(filePath)).truncated).toBeUndefined();
    await rm(dir, { recursive: true, force: true });
  });

  it("reads the whole of a large file for Copy all, with no cap and no truncation note", async () => {
    const dir = await mkdtemp(join(tmpdir(), "coding-dashboard-content-"));
    const filePath = join(dir, "huge.log");
    const body = "line é\n".repeat(60_000);
    await writeFile(filePath, body);
    expect(await readFullTextForCopy(filePath)).toBe(body);
    await rm(dir, { recursive: true, force: true });
  });
});
