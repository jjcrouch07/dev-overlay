import { describe, it, expect, vi } from "vitest";
import { mountDeleteRepoForm, type DeleteFormDeps } from "../../src/views/delete-repo-form";
import type { RepoRisks } from "../../src/delete-repo";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const q = <T extends Element>(root: Element, selector: string): T => root.querySelector(selector) as T;
const type = (input: HTMLInputElement, value: string): void => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

const clean: RepoRisks = { uncommitted: [], unpushedCommits: 0, extraWorktrees: [] };

function setup(over: Partial<DeleteFormDeps> = {}) {
  const deps: DeleteFormDeps = {
    name: "proj",
    path: "/r/proj",
    risks: Promise.resolve(clean),
    onDelete: vi.fn(async () => ({ ok: true as const })),
    onCancel: vi.fn(),
    onDone: vi.fn(),
    ...over,
  };
  const root = document.createElement("div");
  document.body.appendChild(root);
  const form = mountDeleteRepoForm(root, deps);
  return { root, deps, form };
}

describe("delete repo form", () => {
  it("says it is checking, then lists what would be lost", async () => {
    const risks: RepoRisks = { uncommitted: [" M a.ts"], unpushedCommits: 3, extraWorktrees: ["/r/proj-wt"] };
    const { root } = setup({ risks: Promise.resolve(risks) });
    expect(q(root, ".cd-del-risks").textContent).toMatch(/Checking/);
    await flush();
    const text = q(root, ".cd-del-risks").textContent ?? "";
    expect(text).toMatch(/1 uncommitted change/);
    expect(text).toMatch(/3 commits on no remote/);
    expect(text).toMatch(/1 extra worktree/);
  });

  it("says Nothing unsaved found for a clean repo", async () => {
    const { root } = setup();
    await flush();
    expect(q(root, ".cd-del-risks").textContent).toMatch(/Nothing unsaved found/);
  });

  it("mentions the Trash and the path", () => {
    const { root } = setup();
    expect(root.textContent).toMatch(/Trash/);
    expect(root.textContent).toContain("/r/proj");
  });

  it("keeps Delete disabled until the exact repo name is typed", async () => {
    const { root } = setup();
    await flush();
    const input = q<HTMLInputElement>(root, ".cd-del-name");
    const button = q<HTMLButtonElement>(root, ".cd-del-confirm");
    expect(button.disabled).toBe(true);
    type(input, "pro");
    expect(button.disabled).toBe(true);
    type(input, "Proj");
    expect(button.disabled).toBe(true);
    type(input, "proj ");
    expect(button.disabled).toBe(true);
    type(input, "proj");
    expect(button.disabled).toBe(false);
  });

  it("keeps Delete disabled while risks are still being checked", async () => {
    let release: (r: RepoRisks) => void = () => {};
    const { root } = setup({ risks: new Promise((r) => (release = r)) });
    type(q(root, ".cd-del-name"), "proj");
    expect(q<HTMLButtonElement>(root, ".cd-del-confirm").disabled).toBe(true);
    release(clean);
    await flush();
    expect(q<HTMLButtonElement>(root, ".cd-del-confirm").disabled).toBe(false);
  });

  it("still allows deleting when the check fails, and says so", async () => {
    const { root } = setup({ risks: Promise.reject(new Error("git missing")) });
    await flush();
    expect(q(root, ".cd-del-risks").textContent).toMatch(/Couldn't check.*git missing/);
    type(q(root, ".cd-del-name"), "proj");
    expect(q<HTMLButtonElement>(root, ".cd-del-confirm").disabled).toBe(false);
  });

  it("shows a busy state, blocks double clicks and Cancel while running, then calls onDone", async () => {
    let finish: (v: { ok: true }) => void = () => {};
    const onDelete = vi.fn(() => new Promise<{ ok: true }>((r) => (finish = r)));
    const { root, deps, form } = setup({ onDelete });
    await flush();
    type(q(root, ".cd-del-name"), "proj");
    const button = q<HTMLButtonElement>(root, ".cd-del-confirm");
    button.click();
    button.click();
    button.dispatchEvent(new Event("click"));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);
    expect(button.textContent).toMatch(/Moving to Trash/);
    expect(button.classList.contains("cd-del-busy")).toBe(true);
    expect(q<HTMLButtonElement>(root, ".cd-del-cancel").disabled).toBe(true);
    expect(q<HTMLInputElement>(root, ".cd-del-name").disabled).toBe(true);
    expect(form.isBusy()).toBe(true);
    q<HTMLButtonElement>(root, ".cd-del-cancel").click();
    expect(deps.onCancel).not.toHaveBeenCalled();
    finish({ ok: true });
    await flush();
    expect(deps.onDone).toHaveBeenCalledTimes(1);
    expect(form.isBusy()).toBe(false);
  });

  it("on failure shows the error, stays open and lets the user try again", async () => {
    const onDelete = vi.fn(async () => ({ ok: false as const, error: "disk says no" }));
    const { root, deps, form } = setup({ onDelete });
    await flush();
    type(q(root, ".cd-del-name"), "proj");
    q<HTMLButtonElement>(root, ".cd-del-confirm").click();
    await flush();
    expect(q(root, ".cd-del-error").textContent).toMatch(/disk says no/);
    expect(deps.onDone).not.toHaveBeenCalled();
    expect(form.isBusy()).toBe(false);
    expect(q<HTMLButtonElement>(root, ".cd-del-confirm").disabled).toBe(false);
    expect(q<HTMLButtonElement>(root, ".cd-del-confirm").textContent).toBe("Move to Trash");
  });

  it("Cancel calls onCancel when idle", () => {
    const { root, deps } = setup();
    q<HTMLButtonElement>(root, ".cd-del-cancel").click();
    expect(deps.onCancel).toHaveBeenCalledTimes(1);
  });
});
