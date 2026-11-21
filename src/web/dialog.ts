/** A plain in-page dialog (the browser's own alert/confirm are never used). Esc and a click outside close it unless it is busy. */
export interface OpenDialog {
  body: HTMLElement;
  close: () => void;
}

export function openDialog(title: string, opts: { canClose?: () => boolean; onClosed?: () => void } = {}): OpenDialog {
  const previous = document.activeElement as HTMLElement | null;
  const backdrop = document.createElement("div");
  backdrop.className = "cd-dialog-backdrop";
  const box = document.createElement("div");
  box.className = "cd-dialog";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  const heading = document.createElement("h2");
  heading.className = "cd-dialog-title";
  heading.textContent = title;
  box.setAttribute("aria-label", title);
  const body = document.createElement("div");
  body.className = "cd-dialog-body";
  box.append(heading, body);
  backdrop.appendChild(box);
  document.body.appendChild(backdrop);

  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey, true);
    backdrop.remove();
    previous?.focus?.();
    opts.onClosed?.();
  };
  const tryClose = (): void => {
    if (opts.canClose && !opts.canClose()) return;
    close();
  };
  function onKey(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.stopPropagation();
      tryClose();
    } else if (e.key === "Tab") {
      // Keep focus inside the dialog.
      const items = Array.from(box.querySelectorAll<HTMLElement>("button, input, select, a[href]")).filter((el) => !(el as HTMLButtonElement).disabled);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !box.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !box.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    }
  }
  document.addEventListener("keydown", onKey, true);
  backdrop.addEventListener("mousedown", (e) => {
    if (e.target === backdrop) tryClose();
  });
  return { body, close };
}

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmText: string;
  busyText: string;
  /** Runs when confirmed. The dialog stays up, locked, until it settles; a throw shows its message and unlocks. */
  action: () => Promise<void>;
}

/** Resolves true once the action succeeded, false when cancelled. */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    let busy = false;
    let result = false;
    const dialog = openDialog(options.title, { canClose: () => !busy, onClosed: () => resolve(result) });
    const message = document.createElement("p");
    message.textContent = options.message;
    const error = document.createElement("p");
    error.className = "cd-dialog-error";
    error.setAttribute("role", "alert");
    const row = document.createElement("div");
    row.className = "cd-confirm-buttons";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "cd-dialog-cancel";
    cancel.textContent = "Cancel";
    const confirm = document.createElement("button");
    confirm.type = "button";
    confirm.className = "cd-dialog-confirm";
    confirm.textContent = options.confirmText;
    row.append(cancel, confirm);
    dialog.body.append(message, error, row);

    cancel.addEventListener("click", () => {
      if (!busy) dialog.close();
    });
    confirm.addEventListener("click", async () => {
      if (busy) return;
      busy = true; // before any await, so a second click in the same tick does nothing
      error.textContent = "";
      confirm.disabled = true;
      cancel.disabled = true;
      confirm.textContent = options.busyText;
      confirm.classList.add("cd-dialog-busy");
      try {
        await options.action();
        result = true;
        busy = false;
        dialog.close();
      } catch (err) {
        busy = false;
        error.textContent = (err as Error)?.message ?? String(err);
        confirm.disabled = false;
        cancel.disabled = false;
        confirm.textContent = options.confirmText;
        confirm.classList.remove("cd-dialog-busy");
      }
    });
    setTimeout(() => confirm.focus(), 0);
  });
}
