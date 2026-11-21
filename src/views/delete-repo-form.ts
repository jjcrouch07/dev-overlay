import { describeRisks, type DeleteResult, type RepoRisks } from "../delete-risks";

export interface DeleteFormDeps {
  name: string;
  path: string;
  /** Gathered when the modal opens; Delete stays locked until it settles. */
  risks: Promise<RepoRisks>;
  onDelete: () => Promise<DeleteResult>;
  onCancel: () => void;
  onDone: () => void;
}

export interface MountedDeleteForm {
  isBusy: () => boolean;
}

const CONFIRM_TEXT = "Move to Trash";
const BUSY_TEXT = "Moving to Trash…";

/** The body of the Delete repo modal: what would be lost, a type-the-name gate, and a locked busy state. */
export function mountDeleteRepoForm(root: HTMLElement, deps: DeleteFormDeps): MountedDeleteForm {
  let busy = false;
  let risksSettled = false;

  const intro = document.createElement("p");
  intro.textContent = `This moves the folder to the Trash. You can restore it from the Trash until it is emptied.`;
  const pathEl = document.createElement("p");
  pathEl.className = "cd-del-path";
  pathEl.textContent = deps.path;

  const risksEl = document.createElement("div");
  risksEl.className = "cd-del-risks";
  risksEl.textContent = "Checking for unsaved work…";

  const label = document.createElement("label");
  label.className = "cd-del-label";
  label.textContent = `Type ${deps.name} to confirm`;
  const input = document.createElement("input");
  input.type = "text";
  input.className = "cd-del-name";
  input.setAttribute("autocomplete", "off");
  input.spellcheck = false;
  label.appendChild(input);

  const errorEl = document.createElement("p");
  errorEl.className = "cd-del-error";

  const row = document.createElement("div");
  row.className = "cd-confirm-buttons";
  const cancel = document.createElement("button");
  cancel.className = "cd-del-cancel";
  cancel.textContent = "Cancel";
  const confirm = document.createElement("button");
  confirm.className = "cd-del-confirm mod-warning";
  confirm.textContent = CONFIRM_TEXT;
  confirm.disabled = true;
  row.append(cancel, confirm);

  root.append(intro, pathEl, risksEl, label, errorEl, row);

  const update = (): void => {
    confirm.disabled = busy || !risksSettled || input.value !== deps.name;
  };

  deps.risks.then(
    (risks) => {
      const lost = describeRisks(risks);
      risksEl.textContent = "";
      const list = document.createElement("ul");
      for (const line of lost) {
        const li = document.createElement("li");
        li.textContent = line;
        list.appendChild(li);
      }
      if (lost[0] !== "Nothing unsaved found") risksEl.classList.add("cd-del-risks-found");
      risksEl.appendChild(list);
      risksSettled = true;
      update();
    },
    (err: Error) => {
      risksEl.textContent = `Couldn't check for unsaved work: ${err?.message ?? String(err)}`;
      risksEl.classList.add("cd-del-risks-found");
      risksSettled = true;
      update();
    }
  );

  input.addEventListener("input", update);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !confirm.disabled) confirm.click();
  });
  cancel.addEventListener("click", () => {
    if (busy) return;
    deps.onCancel();
  });
  confirm.addEventListener("click", async () => {
    if (busy || confirm.disabled) return;
    busy = true; // set before any await: a second click in the same tick is ignored
    errorEl.textContent = "";
    confirm.disabled = true;
    cancel.disabled = true;
    input.disabled = true;
    confirm.textContent = BUSY_TEXT;
    confirm.classList.add("cd-del-busy");
    let result: DeleteResult;
    try {
      result = await deps.onDelete();
    } catch (err) {
      result = { ok: false, error: (err as Error)?.message ?? String(err) };
    }
    busy = false;
    confirm.classList.remove("cd-del-busy");
    confirm.textContent = CONFIRM_TEXT;
    if (result.ok) {
      deps.onDone();
      return;
    }
    errorEl.textContent = `Couldn't move it to the Trash: ${result.error}`;
    cancel.disabled = false;
    input.disabled = false;
    update();
  });

  setTimeout(() => input.focus(), 0);
  return { isBusy: () => busy };
}
