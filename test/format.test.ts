// test/format.test.ts
import { describe, it, expect } from "vitest";
import { formatCommitDate, formatRelativeTime, formatShortDate, shortHash, truncate } from "../src/format";

describe("formatShortDate", () => {
  it("is the month and day", () => {
    expect(formatShortDate("2026-08-29T12:00:00Z")).toBe("Aug 29");
  });
  it("is empty for nothing or nonsense", () => {
    expect(formatShortDate("")).toBe("");
    expect(formatShortDate("not a date")).toBe("");
  });
});

describe("formatRelativeTime", () => {
  const now = new Date("2026-01-10T12:00:00Z").getTime();

  it("returns 'just now' for under a minute", () => {
    expect(formatRelativeTime("2026-01-10T11:59:45Z", now)).toBe("just now");
  });

  it("formats minutes", () => {
    expect(formatRelativeTime("2026-01-10T11:45:00Z", now)).toBe("15m ago");
  });

  it("formats hours", () => {
    expect(formatRelativeTime("2026-01-10T08:00:00Z", now)).toBe("4h ago");
  });

  it("formats days", () => {
    expect(formatRelativeTime("2026-01-07T12:00:00Z", now)).toBe("3d ago");
  });

  it("formats months", () => {
    expect(formatRelativeTime("2025-10-10T12:00:00Z", now)).toBe("3mo ago");
  });

  it("formats years", () => {
    expect(formatRelativeTime("2023-01-10T12:00:00Z", now)).toBe("3y ago");
  });

  it("returns empty string for an empty date", () => {
    expect(formatRelativeTime("", now)).toBe("");
  });
});

describe("formatCommitDate", () => {
  it("formats an ISO date as an absolute 'Mon D, YYYY' date, not relative time", () => {
    expect(formatCommitDate("2026-01-10T12:00:00Z")).toBe("Jan 10, 2026");
  });

  it("formats a different month/day/year correctly", () => {
    expect(formatCommitDate("2025-12-25T12:00:00Z")).toBe("Dec 25, 2025");
  });

  it("returns empty string for an empty date", () => {
    expect(formatCommitDate("")).toBe("");
  });
});

describe("shortHash", () => {
  it("truncates to 7 characters", () => {
    expect(shortHash("f21e0aa9d41cbe7b3f118c02aa4f3aa9012")).toBe("f21e0aa");
  });

  it("passes through a hash already 7 chars or shorter", () => {
    expect(shortHash("abc123")).toBe("abc123");
  });
});

describe("truncate", () => {
  it("passes through text within the limit", () => {
    expect(truncate("short", 10)).toBe("short");
  });

  it("truncates and adds an ellipsis when over the limit", () => {
    expect(truncate("a much longer commit message", 10)).toBe("a much lo…");
  });
});
