import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const css = readFileSync(resolve(__dirname, "../../styles.css"), "utf8");

describe("styles.css", () => {
  it("no longer styles the removed graph pieces", () => {
    for (const dead of [
      ".cd-sync-", ".cd-side-", ".cd-capsule", ".cd-newest-local", ".cd-cluster-popup", ".cd-view-switch",
      ".cd-edge", ".cd-branch-edge", ".cd-merge-edge", ".cd-merge-marker", ".cd-flag-leader", ".cd-flag-offscreen",
      ".cd-origin-tick", ".cd-ahead-edge", ".cd-node-message", ".cd-node-meta",
      ".cd-rail", ".cd-legend", ".cd-focus-bar", ".cd-focus-title", ".cd-focus-detail", ".cd-focus-close", ".cd-focus-note",
    ]) {
      expect(css, dead).not.toContain(dead);
    }
  });

  it("styles every class the track drawers emit", () => {
    for (const live of [
      "cd-strand", "cd-strand-machine", "cd-connector", "cd-connector-hit", "cd-tick", "cd-tick-attach", "cd-tick-hit",
      "cd-tick-flash", "cd-tick-focus", "cd-newest-line", "cd-newest-label", "cd-hairline", "cd-track-hit",
      "cd-ledger-strand", "cd-lit", "cd-part", "cd-ledger-bracket", "cd-ledger-route", "cd-ledger-pill", "cd-route-bar", "cd-ledger-litcol", "cd-ledger-ring", "cd-ledger-name-text", "cd-lane-7",
    ]) {
      expect(css, live).toContain(live);
    }
  });

  it("styles the Delete repo button and modal with danger theme colors", () => {
    for (const live of ["cd-delete-repo-detail", "cd-del-confirm", "cd-del-busy", "cd-del-risks", "cd-del-error"]) {
      expect(css, live).toContain(live);
    }
    expect(css).toMatch(/\.cd-delete-repo-detail[^{]*\{[^}]*var\(--text-error\)/);
  });

  it("styles the sign-in warning chip", () => {
    expect(css).toContain("cd-signin-warning");
  });

  it("styles the ledger's local only / remote only tags", () => {
    for (const live of ["cd-ledger-side-tag", "cd-ledger-side-tag-local", "cd-ledger-side-tag-remote"]) {
      expect(css, live).toContain(`.${live}`);
    }
  });

  it("styles every class the PR marks emit", () => {
    for (const live of ["cd-pr-badge", "cd-pr-pill", "cd-pr-num", "cd-pr-target", "cd-pr-ci", "cd-pr-ci-passing", "cd-pr-ci-failing", "cd-pr-ci-running", "cd-pr-link", "cd-pr-ring"]) {
      expect(css, live).toContain(live);
    }
  });

  it("only animates the tick flash when motion is allowed", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\)[\s\S]*cd-tick-flash/);
  });

  it("styles the refresh button and spins it only when motion is allowed", () => {
    expect(css).toContain(".cd-refresh");
    expect(css).toContain(".cd-refreshing");
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\)[\s\S]*cd-refresh-spin/);
  });

  it("styles the trunk picker", () => {
    expect(css).toContain(".cd-trunk-picker");
    expect(css).toContain(".cd-trunk-select");
  });

  it("keeps the attention banner and the CI/PR glyph styles", () => {
    expect(css).toContain(".cd-attention-");
    expect(css).toContain(".cd-node-ci");
    expect(css).toContain(".cd-node-pr");
  });

  it("styles every class the grouped dashboard emits", () => {
    for (const live of [
      "cd-groups", "cd-group", "cd-group-head", "cd-group-swatch", "cd-group-name", "cd-group-count", "cd-group-empty",
      "cd-group-row", "cd-row-dot", "cd-row-dot-active", "cd-row-dot-recent", "cd-row-dot-error", "cd-row-name", "cd-row-time",
      "cd-row-branch", "cd-row-message", "cd-row-worktrees", "cd-row-actions", "cd-row-start", "cd-row-more", "cd-prompt-input", "cd-file-path", "cd-copy-all",
    ]) {
      expect(css, live).toContain(`.${live}`);
    }
  });

  it("styles every class the ghost branch markers emit", () => {
    for (const live of ["cd-ghost-marks", "cd-ghost-marker", "cd-ghost-square", "cd-ghost-stem", "cd-ghost-line", "cd-ghost-leg", "cd-ghost-tick", "cd-ghost-tick-hit", "cd-ghost-label", "cd-ghost-hit"]) {
      expect(css, live).toContain(`.${live}`);
    }
  });

  it("no longer styles the old repo cards", () => {
    for (const dead of [".cd-card", ".cd-hide-repo {", ".cd-grid {", ".cd-status"]) {
      expect(css, dead).not.toContain(dead);
    }
  });

  it("stacks the group bars in a single full-width column", () => {
    expect(css).toMatch(/\.cd-groups \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  });

  it("styles every class the new project dialog emits", () => {
    for (const live of [
      "cd-np-tabs", "cd-np-tab", "cd-np-field", "cd-np-label", "cd-np-check", "cd-np-name-error", "cd-np-error", "cd-np-status",
      "cd-np-repos", "cd-np-repo", "cd-np-empty", "cd-np-repo-desc", "cd-np-repo-badge", "cd-np-summary", "cd-np-steps", "cd-np-step",
      "cd-np-step-mark", "cd-np-step-error", "cd-np-gh-note", "cd-np-gh-retry", "cd-np-github-fields",
    ]) {
      expect(css, live).toContain(`.${live}`);
    }
  });

  it("styles the dashboard toolbar", () => {
    for (const live of ["cd-dash-bar", "cd-new-project"]) {
      expect(css, live).toContain(`.${live}`);
    }
  });
});
