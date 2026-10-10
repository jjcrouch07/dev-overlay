import { App, Modal } from "obsidian";

export interface TextPromptOptions {
  title: string;
  placeholder?: string;
  confirmText: string;
}

class TextPromptModal extends Modal {
  private settled = false;

  constructor(
    app: App,
    private opts: TextPromptOptions,
    private resolve: (value: string | null) => void
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(this.opts.title);
    const input = this.contentEl.createEl("input", { type: "text", cls: "cd-prompt-input" });
    if (this.opts.placeholder) input.placeholder = this.opts.placeholder;
    const row = this.contentEl.createDiv({ cls: "cd-confirm-buttons" });
    const cancel = row.createEl("button", { text: "Cancel" });
    const confirm = row.createEl("button", { text: this.opts.confirmText, cls: "mod-cta" });
    confirm.disabled = true;
    const submit = (): void => {
      const value = input.value.trim();
      if (value === "") return;
      this.finish(value);
    };
    input.addEventListener("input", () => {
      confirm.disabled = input.value.trim() === "";
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") submit();
    });
    cancel.addEventListener("click", () => this.finish(null));
    confirm.addEventListener("click", submit);
    input.focus();
  }

  onClose(): void {
    this.finish(null); // Esc / click-outside count as cancel
    this.contentEl.empty();
  }

  private finish(value: string | null): void {
    if (this.settled) return;
    this.settled = true;
    this.resolve(value);
    this.close();
  }
}

/** Promise-based replacement for window.prompt: resolves to the trimmed text, or null when cancelled. */
export function promptText(app: App, opts: TextPromptOptions): Promise<string | null> {
  return new Promise((resolve) => new TextPromptModal(app, opts, resolve).open());
}
