import { App, Modal } from "obsidian";

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmText: string;
  /** Shown on the confirm button while `action` runs. */
  busyText?: string;
}

class ConfirmModal extends Modal {
  private settled = false;

  constructor(
    app: App,
    private opts: ConfirmOptions,
    private action: (() => Promise<void>) | undefined,
    private resolve: (ok: boolean) => void
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(this.opts.title);
    this.contentEl.createEl("p", { text: this.opts.message });
    const row = this.contentEl.createDiv({ cls: "cd-confirm-buttons" });
    const cancel = row.createEl("button", { text: "Cancel" });
    const confirm = row.createEl("button", { text: this.opts.confirmText, cls: "mod-cta" });
    cancel.addEventListener("click", () => this.finish(false));
    confirm.addEventListener("click", async () => {
      if (this.settled) return;
      this.settled = true; // blocks double clicks, Esc and click-outside while busy
      confirm.disabled = true;
      cancel.disabled = true;
      confirm.setText(this.opts.busyText ?? this.opts.confirmText);
      confirm.addClass("cd-confirm-busy");
      try {
        await this.action?.();
      } finally {
        this.resolve(true);
        this.close();
      }
    });
    confirm.focus();
  }

  onClose(): void {
    this.finish(false); // Esc / click-outside count as cancel
    this.contentEl.empty();
  }

  private finish(ok: boolean): void {
    if (this.settled) return;
    this.settled = true;
    this.resolve(ok);
    this.close();
  }
}

/**
 * Promise-based replacement for window.confirm. If `action` is given it runs after confirming,
 * with the dialog held open and locked (button shows `busyText`) until it finishes.
 */
export function confirmDialog(
  app: App,
  opts: ConfirmOptions,
  action?: () => Promise<void>
): Promise<boolean> {
  return new Promise((resolve) => new ConfirmModal(app, opts, action, resolve).open());
}
