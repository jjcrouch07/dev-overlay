import { App, Modal } from "obsidian";

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmText: string;
}

class ConfirmModal extends Modal {
  private settled = false;

  constructor(
    app: App,
    private opts: ConfirmOptions,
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
    confirm.addEventListener("click", () => {
      confirm.disabled = true;
      this.finish(true);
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

/** Promise-based replacement for window.confirm. */
export function confirmDialog(app: App, opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => new ConfirmModal(app, opts, resolve).open());
}
