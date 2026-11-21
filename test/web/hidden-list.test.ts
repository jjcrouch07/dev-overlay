import { describe, it, expect, afterEach } from "vitest";
import { renderHiddenRepos } from "../../src/web/hidden-list";
import { openMenu } from "../../src/web/menu";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("renderHiddenRepos", () => {
  it("draws nothing when nothing is hidden", () => {
    const c = document.createElement("div");
    c.innerHTML = "<p>old</p>";
    renderHiddenRepos(c, [], async () => {});
    expect(c.children).toHaveLength(0);
  });

  it("counts them and unhides one per click, locking the button meanwhile", async () => {
    const c = document.createElement("div");
    const calls: string[] = [];
    let finish!: () => void;
    renderHiddenRepos(c, [{ path: "/v/a", name: "a" }, { path: "/v/b", name: "b" }], (r) => {
      calls.push(r.path);
      return new Promise<void>((res) => (finish = res));
    });
    expect(c.querySelector("summary")!.textContent).toBe("Hidden repos (2)");
    const first = c.querySelector(".cd-unhide") as HTMLButtonElement;
    first.click();
    first.click();
    expect(calls).toEqual(["/v/a"]);
    expect(first.disabled).toBe(true);
    finish();
  });

  it("re-enables the button when unhiding fails", async () => {
    const c = document.createElement("div");
    renderHiddenRepos(c, [{ path: "/v/a", name: "a" }], async () => {
      throw new Error("x");
    });
    const b = c.querySelector(".cd-unhide") as HTMLButtonElement;
    b.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(b.disabled).toBe(false);
    expect(b.textContent).toBe("Unhide");
  });
});

describe("openMenu", () => {
  it("runs the chosen item and closes; Esc and an outside click close without running", () => {
    const ran: string[] = [];
    const items = [
      { label: "Hide repo", onSelect: () => ran.push("hide") },
      { label: "Delete repo…", danger: true, onSelect: () => ran.push("delete") },
    ];
    openMenu(items, { x: 10, y: 10 });
    expect(document.querySelectorAll(".cd-menu-item")).toHaveLength(2);
    (document.querySelectorAll(".cd-menu-item")[1] as HTMLElement).click();
    expect(ran).toEqual(["delete"]);
    expect(document.querySelector(".cd-menu")).toBeNull();
    openMenu(items, { x: 1, y: 1 });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.querySelector(".cd-menu")).toBeNull();
    openMenu(items, { x: 1, y: 1 });
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(document.querySelector(".cd-menu")).toBeNull();
    expect(ran).toEqual(["delete"]);
  });

  it("only one menu is open at a time", () => {
    openMenu([{ label: "a", onSelect: () => {} }], { x: 1, y: 1 });
    openMenu([{ label: "b", onSelect: () => {} }], { x: 1, y: 1 });
    expect(document.querySelectorAll(".cd-menu")).toHaveLength(1);
  });
});
