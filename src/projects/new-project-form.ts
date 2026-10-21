import type { GhRepo } from "./gh";
import { validateProjectName } from "./names";
import { runSteps, type ProjectRequest, type Step, type StepView } from "./create-pipeline";

export interface FormDeps {
  /** Checks gh works and returns who can own a repo: the user first, then their orgs. Rejects with a message to show. */
  loadOwners(): Promise<string[]>;
  listRepos(owner: string): Promise<GhRepo[]>;
  /** A reason the name can't be used (folder or repo already there), or null. */
  checkAvailable(req: ProjectRequest): Promise<string | null>;
  buildSteps(req: ProjectRequest): Step[];
  /** The folder as shown to the user, e.g. "~/dev/Coding/name". */
  describePath(name: string): string;
  /** The user is finished (Done or Close): close the dialog. */
  onDone(): void;
}

export interface MountedForm {
  /** True while a name check or a pipeline run is in flight; the dialog must not close then. */
  isBusy(): boolean;
}

type Screen = "loading" | "unavailable" | "form" | "checking" | "confirm" | "progress";
type Tab = "create" | "clone";

const STEP_MARK = { pending: "○", running: "◔", done: "✓", failed: "✗" } as const;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(cls: string, text: string): HTMLButtonElement {
  const b = el("button", cls, text);
  b.type = "button";
  return b;
}

function field(labelText: string, control: HTMLElement): HTMLElement {
  const row = el("label", "cd-np-field");
  row.append(el("span", "cd-np-label", labelText), control);
  return row;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Draws the New project form into `root` (the modal's content element) and drives it. */
export function mountNewProjectForm(root: HTMLElement, deps: FormDeps): MountedForm {
  root.classList.add("cd-np");

  let screen: Screen = "loading";
  let tab: Tab = "create";
  let owners: string[] = [];
  let owner = "";
  let name = "";
  let description = "";
  let visibility: "private" | "public" = "private";
  let gas = false;
  let search = "";
  let repos: GhRepo[] | null = null;
  let pickedRepo = "";
  let problem: string | null = null;
  let unavailable = "";
  let request: ProjectRequest | null = null;
  let steps: Step[] = [];
  let views: StepView[] = [];
  let failedAt: number | null = null;
  let busy = false; // guards every handler against double clicks, and tells the dialog not to close
  let repoLoad = 0; // counts repo-list requests so a slow answer for a previous owner is ignored

  function canReview(): boolean {
    if (owner === "") return false;
    if (tab === "create") return validateProjectName(name).ok && description.trim() !== "";
    return pickedRepo !== "";
  }

  function buildRequest(): ProjectRequest {
    return tab === "create"
      ? { kind: "create", name, description: description.trim(), owner, visibility, gas }
      : { kind: "clone", name: pickedRepo, owner };
  }

  async function load(): Promise<void> {
    screen = "loading";
    render();
    try {
      owners = await deps.loadOwners();
      owner = owner && owners.includes(owner) ? owner : (owners[0] ?? "");
      screen = "form";
    } catch (err) {
      unavailable = messageOf(err);
      screen = "unavailable";
    }
    render();
  }

  async function loadRepos(): Promise<void> {
    const mine = ++repoLoad;
    repos = null;
    pickedRepo = "";
    render();
    try {
      const list = await deps.listRepos(owner);
      if (mine !== repoLoad) return;
      repos = list;
    } catch (err) {
      if (mine !== repoLoad) return;
      repos = [];
      problem = messageOf(err);
    }
    render();
  }

  async function review(): Promise<void> {
    if (busy || !canReview()) return;
    busy = true;
    screen = "checking";
    problem = null;
    render();
    const req = buildRequest();
    try {
      problem = await deps.checkAvailable(req);
    } catch (err) {
      problem = messageOf(err);
    }
    busy = false;
    if (problem === null) {
      request = req;
      screen = "confirm";
    } else {
      screen = "form";
    }
    render();
  }

  async function run(from: number): Promise<void> {
    failedAt = await runSteps(steps, from, (v) => {
      views = v;
      render();
    });
    busy = false;
    render();
  }

  async function start(): Promise<void> {
    if (busy || !request) return;
    busy = true;
    steps = deps.buildSteps(request);
    failedAt = null;
    screen = "progress";
    await run(0);
  }

  async function retry(): Promise<void> {
    if (busy || failedAt === null) return;
    busy = true;
    const from = failedAt;
    failedAt = null;
    await run(from);
  }

  function fillRepos(list: HTMLElement, refresh: () => void): void {
    list.replaceChildren();
    if (repos === null) {
      list.appendChild(el("li", "cd-np-empty", "Loading repos…"));
      return;
    }
    const needle = search.trim().toLowerCase();
    const shown = repos.filter((r) => needle === "" || r.name.toLowerCase().includes(needle) || r.description.toLowerCase().includes(needle));
    if (shown.length === 0) {
      list.appendChild(el("li", "cd-np-empty", "No repos found."));
      return;
    }
    for (const r of shown) {
      const li = el("li", "cd-np-repo");
      li.dataset.name = r.name;
      li.tabIndex = 0;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(r.name === pickedRepo));
      li.append(el("b", "cd-np-repo-name", r.name), el("span", "cd-np-repo-desc", r.description));
      if (r.isPrivate) li.append(el("i", "cd-np-repo-badge", "private"));
      const pick = (): void => {
        pickedRepo = r.name;
        fillRepos(list, refresh);
        refresh();
      };
      li.addEventListener("click", pick);
      li.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          pick();
        }
      });
      list.appendChild(li);
    }
  }

  function renderForm(): void {
    const tabs = el("div", "cd-np-tabs");
    for (const [id, label] of [["create", "Create"], ["clone", "Clone"]] as const) {
      const b = button("cd-np-tab", label);
      b.dataset.tab = id;
      b.setAttribute("aria-pressed", String(tab === id));
      b.addEventListener("click", () => {
        if (tab === id || busy) return;
        tab = id;
        problem = null;
        if (id === "clone") void loadRepos();
        else render();
      });
      tabs.appendChild(b);
    }
    root.appendChild(tabs);

    const next = button("cd-np-next mod-cta", "Review");
    const nameError = el("div", "cd-np-name-error");
    const refresh = (): void => {
      if (tab === "create") {
        const check = validateProjectName(name);
        nameError.textContent = name === "" || check.ok ? "" : check.reason;
      }
      next.disabled = busy || !canReview();
    };

    const ownerSelect = el("select", "cd-np-owner");
    for (const o of owners) {
      const opt = el("option", "", o);
      opt.value = o;
      ownerSelect.appendChild(opt);
    }
    ownerSelect.value = owner;
    ownerSelect.addEventListener("change", () => {
      owner = ownerSelect.value;
      problem = null;
      if (tab === "clone") void loadRepos();
      else refresh();
    });
    root.appendChild(field("Owner", ownerSelect));

    if (tab === "create") {
      const nameInput = el("input", "cd-np-name");
      nameInput.type = "text";
      nameInput.placeholder = "my-project";
      nameInput.value = name;
      nameInput.autocomplete = "off";
      nameInput.spellcheck = false;
      nameInput.addEventListener("input", () => {
        name = nameInput.value;
        refresh();
      });
      root.append(field("Name", nameInput), nameError);

      const descInput = el("input", "cd-np-desc");
      descInput.type = "text";
      descInput.placeholder = "One line about what it is";
      descInput.value = description;
      descInput.addEventListener("input", () => {
        description = descInput.value;
        refresh();
      });
      root.appendChild(field("Description", descInput));

      const visSelect = el("select", "cd-np-visibility");
      for (const [value, label] of [["private", "Private"], ["public", "Public"]] as const) {
        const opt = el("option", "", label);
        opt.value = value;
        visSelect.appendChild(opt);
      }
      visSelect.value = visibility;
      visSelect.addEventListener("change", () => {
        visibility = visSelect.value === "public" ? "public" : "private";
      });
      root.appendChild(field("Visibility", visSelect));

      const gasBox = el("input", "cd-np-gas");
      gasBox.type = "checkbox";
      gasBox.checked = gas;
      gasBox.addEventListener("change", () => {
        gas = gasBox.checked;
      });
      const gasRow = el("label", "cd-np-check");
      gasRow.append(gasBox, el("span", "", "Also create an Apps Script project"));
      root.appendChild(gasRow);
    } else {
      const searchInput = el("input", "cd-np-search");
      searchInput.type = "search";
      searchInput.placeholder = "Search this owner's repos";
      searchInput.value = search;
      const list = el("ul", "cd-np-repos");
      list.setAttribute("role", "listbox");
      searchInput.addEventListener("input", () => {
        search = searchInput.value;
        fillRepos(list, refresh);
      });
      fillRepos(list, refresh);
      root.append(searchInput, list);
    }

    const error = el("div", "cd-np-error", problem ?? "");
    error.setAttribute("role", "alert");
    error.hidden = problem === null;
    root.appendChild(error);

    const row = el("div", "cd-confirm-buttons");
    next.addEventListener("click", () => void review());
    row.appendChild(next);
    root.appendChild(row);
    refresh();
  }

  function summaryLines(req: ProjectRequest): string[] {
    const where = deps.describePath(req.name);
    if (req.kind === "clone") return [`Clone ${req.owner}/${req.name} into ${where}`, "Open Claude Code in the folder"];
    return [
      `Create a ${req.visibility} GitHub repo ${req.owner}/${req.name}`,
      `Description: ${req.description}`,
      `Folder: ${where}, with .gitignore, README.md and CLAUDE.md`,
      ...(req.gas ? [`Apps Script project in apps/${req.name}/`] : []),
      "Open Claude Code in the folder",
    ];
  }

  function renderConfirm(): void {
    if (!request) return;
    root.appendChild(el("p", "cd-np-lead", "This will:"));
    const list = el("ul", "cd-np-summary");
    for (const line of summaryLines(request)) list.appendChild(el("li", "", line));
    root.appendChild(list);
    const row = el("div", "cd-confirm-buttons");
    const back = button("cd-np-back", "Back");
    const confirm = button("cd-np-confirm mod-cta", request.kind === "clone" ? "Clone" : "Create project");
    back.addEventListener("click", () => {
      if (busy) return;
      screen = "form";
      render();
    });
    confirm.addEventListener("click", () => void start());
    row.append(back, confirm);
    root.appendChild(row);
    confirm.focus();
  }

  function renderProgress(): void {
    const list = el("ol", "cd-np-steps");
    list.setAttribute("aria-live", "polite");
    for (const v of views) {
      const li = el("li", "cd-np-step");
      li.dataset.state = v.state;
      li.append(el("span", "cd-np-step-mark", STEP_MARK[v.state]), el("span", "cd-np-step-label", v.label));
      if (v.error) li.append(el("span", "cd-np-step-error", v.error));
      list.appendChild(li);
    }
    root.appendChild(list);
    if (busy) return; // nothing to click while a step runs
    const allDone = views.length > 0 && views.every((v) => v.state === "done");
    const row = el("div", "cd-confirm-buttons");
    if (failedAt !== null) {
      const again = button("cd-np-retry mod-cta", "Retry from this step");
      again.addEventListener("click", () => void retry());
      row.appendChild(again);
    }
    const close = button("cd-np-close", allDone ? "Done" : "Close");
    close.addEventListener("click", () => deps.onDone());
    row.appendChild(close);
    root.appendChild(row);
  }

  function render(): void {
    root.replaceChildren();
    switch (screen) {
      case "loading": {
        const status = el("div", "cd-np-status", "Checking GitHub…");
        status.setAttribute("role", "status");
        root.appendChild(status);
        break;
      }
      case "unavailable": {
        root.appendChild(el("div", "cd-np-status cd-np-error", unavailable));
        const row = el("div", "cd-confirm-buttons");
        const again = button("cd-np-retry", "Check again");
        again.addEventListener("click", () => void load());
        row.appendChild(again);
        root.appendChild(row);
        break;
      }
      case "checking": {
        const status = el("div", "cd-np-status", "Checking the name…");
        status.setAttribute("role", "status");
        root.appendChild(status);
        break;
      }
      case "form":
        renderForm();
        break;
      case "confirm":
        renderConfirm();
        break;
      case "progress":
        renderProgress();
        break;
    }
  }

  void load();
  return { isBusy: () => busy };
}
