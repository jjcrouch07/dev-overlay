import { readFile } from "node:fs/promises";

export function isBinaryContent(buffer: Buffer): boolean {
  const sampleLength = Math.min(buffer.length, 8000);
  for (let i = 0; i < sampleLength; i++) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

// Cap preview size so a large log or minified bundle doesn't run a
// synchronous syntax highlight over hundreds of KB and freeze the UI.
const MAX_PREVIEW_BYTES = 200_000;

export async function readFileForViewer(
  filePath: string
): Promise<{ isBinary: boolean; content: string; truncated?: boolean }> {
  const buffer = await readFile(filePath);
  if (isBinaryContent(buffer)) {
    return { isBinary: true, content: "" };
  }
  if (buffer.length > MAX_PREVIEW_BYTES) {
    const truncated = buffer.toString("utf-8", 0, MAX_PREVIEW_BYTES);
    return {
      isBinary: false,
      content: `${truncated}\n\n… truncated (file is larger than ${MAX_PREVIEW_BYTES / 1000}KB)`,
      truncated: true,
    };
  }
  return { isBinary: false, content: buffer.toString("utf-8") };
}

/** The whole text of a file, for Copy all. The preview above is cut off at MAX_PREVIEW_BYTES, so a
 *  big file must be read again in full rather than copying the preview. */
export async function readFullTextForCopy(filePath: string): Promise<string> {
  const buffer = await readFile(filePath);
  if (isBinaryContent(buffer)) throw new Error("binary file");
  return buffer.toString("utf-8");
}
