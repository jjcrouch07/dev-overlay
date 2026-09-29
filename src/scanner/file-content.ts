import { readFile } from "node:fs/promises";

export function isBinaryContent(buffer: Buffer): boolean {
  const sampleLength = Math.min(buffer.length, 8000);
  for (let i = 0; i < sampleLength; i++) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

export async function readFileForViewer(
  filePath: string
): Promise<{ isBinary: boolean; content: string }> {
  const buffer = await readFile(filePath);
  if (isBinaryContent(buffer)) {
    return { isBinary: true, content: "" };
  }
  return { isBinary: false, content: buffer.toString("utf-8") };
}
