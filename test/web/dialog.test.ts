import { describe, it, expect, afterEach } from "vitest";
import { confirmDialog, openDialog } from "../../src/web/dialog";

afterEach(() => {
  document.body.innerHTML = "";
});
const click = (sel: string) => (document.querySelector(sel) as HTMLElement).click();
const tick = () => new Promise((r) => setTimeout(r, 0));
const esc = () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

describe("openDialog", () => {
  it("shows an accessible dialog and closes on Escape or a click outside", () => {
    let closed = 0;
    openDialog("Hello", { onClosed: () => closed++ });
    const box = document.querySelector(".cd-dialog")!;
    expect(box.getAttribute("role")).toBe("dialog");
    expect(box.getAttribute("aria-modal")).toBe("true");
    esc();
    expect(document.querySelector(".cd-dialog")).toBeNull();
    expect(closed).toBe(1);
    openDialog("Again");
    (document.querySelector(".cd-dialog-backdrop") as HTMLElement).dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(document.querySelector(".cd-dialog")).toBeNull();
  });

  it("will not close while it says it is busy", () => {
    openDialog("Busy", { canClose: () => false });
    esc();
    expect(document.querySelector(".cd-dialog")).not.toBeNull();
  });
});

describe("confirmDialog", () => {
  it("resolves false on Cancel and never runs the action", async () => {
    let ran = 0;
    const p = confirmDialog({ title: "Hide x?", message: "m", confirmText: "Hide", busyText: "Hiding…", action: async () => void ran++ });
    click(".cd-dialog-cancel");
    expect(await p).toBe(false);
    expect(ran).toBe(0);
  });

  it("locks while the action runs, runs it once for a double click, then closes with true", async () => {
    let ran = 0;
    let finish!: () => void;
    const p = confirmDialog({
      title: "Hide x?",
      message: "m",
      confirmText: "Hide",
      busyText: "Hiding…",
      action: () =>
        new Promise<void>((r) => {
          ran++;
          finish = r;
        }),
    });
    click(".cd-dialog-confirm");
    click(".cd-dialog-confirm");
    const confirm = document.querySelector(".cd-dialog-confirm") as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(confirm.textContent).toBe("Hiding…");
    expect((document.querySelector(".cd-dialog-cancel") as HTMLButtonElement).disabled).toBe(true);
    esc();
    expect(document.querySelector(".cd-dialog")).not.toBeNull();
    finish();
    expect(await p).toBe(true);
    expect(ran).toBe(1);
    expect(document.querySelector(".cd-dialog")).toBeNull();
  });

  it("shows the error and unlocks when the action fails, so it can be retried", async () => {
    const p = confirmDialog({
      title: "t",
      message: "m",
      confirmText: "Go",
      busyText: "Going…",
      action: async () => {
        throw new Error("nope");
      },
    });
    click(".cd-dialog-confirm");
    await tick();
    expect(document.querySelector(".cd-dialog-error")!.textContent).toBe("nope");
    expect((document.querySelector(".cd-dialog-confirm") as HTMLButtonElement).disabled).toBe(false);
    click(".cd-dialog-cancel");
    expect(await p).toBe(false);
  });
});
