import { App, Modal } from "obsidian";
import { mountNewProjectForm, type FormDeps, type MountedForm } from "./new-project-form";

export class NewProjectModal extends Modal {
  private form: MountedForm | null = null;

  constructor(app: App, private deps: Omit<FormDeps, "onDone">) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText("New project");
    this.form = mountNewProjectForm(this.contentEl, {
      ...this.deps,
      onDone: () => {
        this.form = null;
        this.close();
      },
    });
  }

  /** Esc and click-outside call this. Ignore them while a step runs, so progress is never lost. */
  close(): void {
    if (this.form?.isBusy()) return;
    super.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
