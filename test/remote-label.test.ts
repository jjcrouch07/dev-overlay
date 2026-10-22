import { describe, it, expect } from "vitest";
import { remoteLabel, remoteWords } from "../src/remote-label";

describe("remoteLabel", () => {
  it("calls a github.com remote GitHub", () => {
    expect(remoteLabel("github.com")).toBe("GitHub");
  });

  it("calls every other host, and no host, origin", () => {
    expect(remoteLabel("gitlab.com")).toBe("origin");
    expect(remoteLabel("git.example.org")).toBe("origin");
    expect(remoteLabel(null)).toBe("origin");
  });
});

describe("remoteWords", () => {
  it("swaps GitHub for the remote's label, keeping the rest", () => {
    expect(remoteWords("only on GitHub (you haven't pulled it)", "origin")).toBe("only on origin (you haven't pulled it)");
    expect(remoteWords("GitHub and your machine", "origin")).toBe("origin and your machine");
  });

  it("leaves the text alone for GitHub", () => {
    expect(remoteWords("only on GitHub", "GitHub")).toBe("only on GitHub");
  });
});
