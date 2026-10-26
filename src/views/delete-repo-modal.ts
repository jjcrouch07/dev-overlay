import { App, Modal } from "obsidian";
import { mountDeleteRepoForm, type DeleteFormDeps, type MountedDeleteForm } from "./delete-repo-form";

export class DeleteRepoModal extends Modal {
  private form: MountedDeleteForm | null = null;

  constructor(app: App, private deps: Omit<DeleteFormDeps, "onCancel" | "onDone">, private onClosed: () => void) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(`Delete ${this.deps.name}?`);
    this.form = mountDeleteRepoForm(this.contentEl, {
      ...this.deps,
      onCancel: () => this.close(),
      onDone: () => {
        this.form = null;
        this.close();
      },
    });
  }

  /** Esc and click-outside call this. Ignore them while the folder is being moved. */
  close(): void {
    if (this.form?.isBusy()) return;
    super.close();
  }

  onClose(): void {
    this.contentEl.empty();
    this.onClosed();
  }
}
