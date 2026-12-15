import { describe, it, expect, vi } from "vitest";
import { mountNewProjectForm, type FormDeps } from "../../src/projects/new-project-form";
import type { Step } from "../../src/projects/create-pipeline";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const q = <T extends Element>(root: Element, selector: string): T => root.querySelector(selector) as T;
const qa = (root: Element, selector: string): Element[] => [...root.querySelectorAll(selector)];
const type = (input: HTMLInputElement, value: string): void => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
const click = (root: Element, selector: string): void => q<HTMLElement>(root, selector).click();

function setup(over: Partial<FormDeps> = {}, steps?: Step[]) {
  const ran: string[] = [];
  const defaultSteps: Step[] = [
    { id: "a", label: "First", run: async () => void ran.push("a") },
    { id: "b", label: "Second", run: async () => void ran.push("b") },
  ];
  const deps: FormDeps = {
    loadOwners: vi.fn(async () => ["me", "acme"]),
    listRepos: vi.fn(async (owner: string) =>
      owner === "acme"
        ? [
            { name: "site", description: "The site", isPrivate: true },
            { name: "api", description: "", isPrivate: false },
          ]
        : []
    ),
    checkAvailable: vi.fn(async () => null),
    buildSteps: vi.fn(() => steps ?? defaultSteps),
    loadFolders: vi.fn(async () => ["Work", "Personal"]),
    describePath: (folder, name) => `~/dev/Coding/${folder}/${name}`,
    onDone: vi.fn(),
    ...over,
  };
  const root = document.createElement("div");
  document.body.appendChild(root);
  const form = mountNewProjectForm(root, deps);
  return { root, deps, ran, form };
}

const chooseFolder = (root: Element, value: string): void => {
  const select = q<HTMLSelectElement>(root, ".cd-np-folder");
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
};

async function fillCreate(root: HTMLElement, name = "proj", description = "A thing", folder = "Personal") {
  chooseFolder(root, folder);
  type(q(root, ".cd-np-name"), name);
  type(q(root, ".cd-np-desc"), description);
}

describe("opening", () => {
  it("shows a status while it checks GitHub, then offers the user first and then their orgs, private by default", async () => {
    const { root } = setup();
    expect(q(root, ".cd-np-status").textContent).toContain("Checking GitHub");
    await flush();
    expect(qa(root, ".cd-np-owner option").map((o) => o.textContent)).toEqual(["me", "acme"]);
    expect(q<HTMLSelectElement>(root, ".cd-np-visibility").value).toBe("private");
  });

  it("when gh is missing or logged out, still opens, says so with the command to run, and can only make a local project", async () => {
    const loadOwners = vi
      .fn()
      .mockRejectedValueOnce(new Error("gh is not logged in. Run `gh auth login` in a terminal."))
      .mockResolvedValue(["me"]);
    const { root, deps } = setup({ loadOwners });
    await flush();
    expect(q(root, ".cd-np-gh-note").textContent).toContain("gh auth login");
    const box = q<HTMLInputElement>(root, ".cd-np-github");
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(true);
    expect(q<HTMLElement>(root, ".cd-np-github-fields").hidden).toBe(true);
    await fillCreate(root);
    expect(q<HTMLButtonElement>(root, ".cd-np-next").disabled).toBe(false);
    click(root, ".cd-np-next");
    await flush();
    click(root, ".cd-np-confirm");
    await flush();
    expect(deps.buildSteps).toHaveBeenCalledWith({
      kind: "create", folder: "Personal", name: "proj", description: "A thing", owner: "", visibility: "private", gas: false, github: false,
    });
  });

  it("Check again after fixing gh turns GitHub back on", async () => {
    const loadOwners = vi.fn().mockRejectedValueOnce(new Error("gh not found.")).mockResolvedValue(["me", "acme"]);
    const { root } = setup({ loadOwners });
    await flush();
    click(root, ".cd-np-gh-retry");
    await flush();
    expect(root.querySelector(".cd-np-gh-note")).toBeNull();
    const box = q<HTMLInputElement>(root, ".cd-np-github");
    expect(box.disabled).toBe(false);
    expect(box.checked).toBe(true);
    expect(loadOwners).toHaveBeenCalledTimes(2);
  });

  it("the Clone tab needs gh: with gh down it explains instead of listing repos", async () => {
    const { root } = setup({ loadOwners: vi.fn().mockRejectedValue(new Error("gh not found.")) });
    await flush();
    click(root, '[data-tab="clone"]');
    await flush();
    expect(q(root, ".cd-np-gh-note").textContent).toContain("gh not found.");
    expect(root.querySelector(".cd-np-search")).toBeNull();
    expect(q<HTMLButtonElement>(root, ".cd-np-next").disabled).toBe(true);
  });
});

describe("create tab", () => {
  it("keeps Review disabled until the name is valid and a description is given, and says why a name is not", async () => {
    const { root } = setup();
    await flush();
    const next = q<HTMLButtonElement>(root, ".cd-np-next");
    expect(next.disabled).toBe(true);
    type(q(root, ".cd-np-name"), "my project");
    expect(q(root, ".cd-np-name-error").textContent).toBe("Use only letters, numbers, dots, dashes and underscores.");
    expect(next.disabled).toBe(true);
    type(q(root, ".cd-np-name"), "proj");
    expect(q(root, ".cd-np-name-error").textContent).toBe("");
    expect(next.disabled).toBe(true); // no description yet
    type(q(root, ".cd-np-desc"), "A thing");
    expect(next.disabled).toBe(true); // no folder yet
    chooseFolder(root, "Personal");
    expect(next.disabled).toBe(false);
  });

  it("a taken name shows the reason on the form and goes no further", async () => {
    const { root, deps } = setup({ checkAvailable: vi.fn(async () => "A folder named proj already exists.") });
    await flush();
    await fillCreate(root);
    click(root, ".cd-np-next");
    await flush();
    expect(q(root, ".cd-np-error").textContent).toBe("A folder named proj already exists.");
    expect(q<HTMLInputElement>(root, ".cd-np-name").value).toBe("proj");
    expect(root.querySelector(".cd-np-confirm")).toBeNull();
    expect(deps.buildSteps).not.toHaveBeenCalled();
  });

  it("shows a plain summary to confirm, and nothing runs before Confirm", async () => {
    const { root, deps, ran } = setup();
    await flush();
    await fillCreate(root);
    q<HTMLInputElement>(root, ".cd-np-gas").click();
    click(root, ".cd-np-next");
    await flush();
    const lines = qa(root, ".cd-np-summary li").map((li) => li.textContent);
    expect(lines).toContain("Create a private GitHub repo me/proj");
    expect(lines).toContain("Description: A thing");
    expect(lines).toContain("Folder: ~/dev/Coding/Personal/proj, with .gitignore, README.md and CLAUDE.md");
    expect(lines).toContain("Apps Script project in apps/proj/");
    expect(deps.buildSteps).not.toHaveBeenCalled();
    expect(ran).toEqual([]);
    click(root, ".cd-np-back");
    expect(q<HTMLInputElement>(root, ".cd-np-name").value).toBe("proj"); // Back keeps what was typed
  });

  it("sends the trimmed description to the pipeline as typed, quotes and all", async () => {
    const { root, deps } = setup();
    await flush();
    chooseFolder(root, "Personal");
    type(q(root, ".cd-np-name"), "proj");
    type(q(root, ".cd-np-desc"), '  He said "hi" && ls  ');
    q<HTMLSelectElement>(root, ".cd-np-owner").value = "acme";
    q<HTMLSelectElement>(root, ".cd-np-owner").dispatchEvent(new Event("change"));
    q<HTMLSelectElement>(root, ".cd-np-visibility").value = "public";
    q<HTMLSelectElement>(root, ".cd-np-visibility").dispatchEvent(new Event("change"));
    click(root, ".cd-np-next");
    await flush();
    click(root, ".cd-np-confirm");
    await flush();
    expect(deps.buildSteps).toHaveBeenCalledWith({
      kind: "create", folder: "Personal", name: "proj", description: 'He said "hi" && ls', owner: "acme", visibility: "public", gas: false, github: true,
    });
  });
});

describe("keeping it off GitHub", () => {
  it("unticking Put it on GitHub hides owner and visibility, and the summary says it stays on this machine", async () => {
    const { root, deps } = setup();
    await flush();
    const box = q<HTMLInputElement>(root, ".cd-np-github");
    expect(box.checked).toBe(true);
    expect(q<HTMLElement>(root, ".cd-np-github-fields").hidden).toBe(false);
    await fillCreate(root);
    box.click();
    expect(q<HTMLElement>(root, ".cd-np-github-fields").hidden).toBe(true);
    click(root, ".cd-np-next");
    await flush();
    const lines = qa(root, ".cd-np-summary li").map((li) => li.textContent);
    expect(lines).toContain("Not on GitHub: this project will exist only on this machine.");
    expect(lines).toContain("Folder: ~/dev/Coding/Personal/proj, with .gitignore, README.md and CLAUDE.md");
    expect(lines.some((l) => l?.includes("GitHub repo"))).toBe(false);
    click(root, ".cd-np-confirm");
    await flush();
    expect(deps.buildSteps).toHaveBeenCalledWith({
      kind: "create", folder: "Personal", name: "proj", description: "A thing", owner: "", visibility: "private", gas: false, github: false,
    });
  });

  it("a GitHub project's summary does not say it is local only", async () => {
    const { root } = setup();
    await flush();
    await fillCreate(root);
    click(root, ".cd-np-next");
    await flush();
    expect(qa(root, ".cd-np-summary li").some((li) => li.textContent?.includes("Not on GitHub"))).toBe(false);
  });
});

describe("running", () => {
  it("runs the steps once even when Confirm is clicked twice, then offers Done", async () => {
    const { root, deps, ran } = setup();
    await flush();
    await fillCreate(root);
    click(root, ".cd-np-next");
    await flush();
    const confirm = q<HTMLElement>(root, ".cd-np-confirm");
    confirm.click();
    confirm.click();
    await flush();
    expect(deps.buildSteps).toHaveBeenCalledTimes(1);
    expect(ran).toEqual(["a", "b"]);
    expect(qa(root, ".cd-np-step").map((li) => li.getAttribute("data-state"))).toEqual(["done", "done"]);
    expect(q(root, ".cd-np-close").textContent).toBe("Done");
    click(root, ".cd-np-close");
    expect(deps.onDone).toHaveBeenCalledTimes(1);
  });

  it("is busy while a step runs, so the dialog can refuse to close", async () => {
    let release!: () => void;
    const slow: Step[] = [{ id: "a", label: "Slow", run: () => new Promise<void>((resolve) => (release = resolve)) }];
    const { root, form } = setup({}, slow);
    await flush();
    await fillCreate(root);
    expect(form.isBusy()).toBe(false);
    click(root, ".cd-np-next");
    await flush();
    click(root, ".cd-np-confirm");
    expect(form.isBusy()).toBe(true);
    expect(root.querySelector(".cd-np-close")).toBeNull(); // no way out while running
    release();
    await flush();
    expect(form.isBusy()).toBe(false);
  });

  it("shows a failed step with its error and retries from it without redoing the earlier step", async () => {
    let fail = true;
    const ran: string[] = [];
    const steps: Step[] = [
      { id: "a", label: "First", run: async () => void ran.push("a") },
      {
        id: "b",
        label: "Second",
        run: async () => {
          if (fail) throw new Error("push rejected");
          ran.push("b");
        },
      },
    ];
    const { root } = setup({}, steps);
    await flush();
    await fillCreate(root);
    click(root, ".cd-np-next");
    await flush();
    click(root, ".cd-np-confirm");
    await flush();
    expect(qa(root, ".cd-np-step").map((li) => li.getAttribute("data-state"))).toEqual(["done", "failed"]);
    expect(q(root, ".cd-np-step-error").textContent).toBe("push rejected");
    fail = false;
    click(root, ".cd-np-retry");
    await flush();
    expect(ran).toEqual(["a", "b"]);
    expect(q(root, ".cd-np-close").textContent).toBe("Done");
  });
});

describe("clone tab", () => {
  it("lists the owner's repos, filters them, and clones the one picked", async () => {
    const { root, deps } = setup();
    await flush();
    click(root, '[data-tab="clone"]');
    await flush();
    expect(q(root, ".cd-np-empty").textContent).toBe("No repos found."); // "me" has none
    const owner = q<HTMLSelectElement>(root, ".cd-np-owner");
    owner.value = "acme";
    owner.dispatchEvent(new Event("change"));
    await flush();
    expect(deps.listRepos).toHaveBeenCalledWith("acme");
    expect(qa(root, ".cd-np-repo").map((li) => li.getAttribute("data-name"))).toEqual(["site", "api"]);
    type(q(root, ".cd-np-search"), "si");
    expect(qa(root, ".cd-np-repo").map((li) => li.getAttribute("data-name"))).toEqual(["site"]);
    expect(q<HTMLButtonElement>(root, ".cd-np-next").disabled).toBe(true);
    q<HTMLElement>(root, ".cd-np-repo").click();
    expect(q<HTMLButtonElement>(root, ".cd-np-next").disabled).toBe(true); // no folder yet
    chooseFolder(root, "Personal");
    expect(q<HTMLButtonElement>(root, ".cd-np-next").disabled).toBe(false);
    click(root, ".cd-np-next");
    await flush();
    click(root, ".cd-np-confirm");
    await flush();
    expect(deps.buildSteps).toHaveBeenCalledWith({ kind: "clone", folder: "Personal", name: "site", owner: "acme" });
  });
});


describe("the folder", () => {
  it("offers a choice with nothing picked, then the existing folders, then a way to make a new one", async () => {
    const { root } = setup();
    await flush();
    const select = q<HTMLSelectElement>(root, ".cd-np-folder");
    expect(select.value).toBe("");
    expect([...select.options].map((o) => o.textContent)).toEqual(["Choose a folder…", "Work", "Personal", "New folder…"]);
  });

  it("Review stays off until a folder is chosen, on both tabs", async () => {
    const { root } = setup();
    await flush();
    type(q(root, ".cd-np-name"), "proj");
    type(q(root, ".cd-np-desc"), "A thing");
    expect(q<HTMLButtonElement>(root, ".cd-np-next").disabled).toBe(true);
    chooseFolder(root, "Work");
    expect(q<HTMLButtonElement>(root, ".cd-np-next").disabled).toBe(false);
  });

  it("clone needs a folder too, and keeps the choice made on the Create tab", async () => {
    const { root } = setup();
    await flush();
    chooseFolder(root, "Work");
    click(root, '.cd-np-tab[data-tab="clone"]');
    await flush();
    expect(q<HTMLSelectElement>(root, ".cd-np-folder").value).toBe("Work");
    const owner = q<HTMLSelectElement>(root, ".cd-np-owner");
    owner.value = "acme";
    owner.dispatchEvent(new Event("change"));
    await flush();
    click(root, ".cd-np-repo");
    expect(q<HTMLButtonElement>(root, ".cd-np-next").disabled).toBe(false);
    chooseFolder(root, "");
    expect(q<HTMLButtonElement>(root, ".cd-np-next").disabled).toBe(true);
  });

  it("sends the chosen folder with the request and shows it in the summary", async () => {
    const { root, deps } = setup();
    await flush();
    await fillCreate(root, "proj", "A thing", "Work");
    click(root, ".cd-np-next");
    await flush();
    expect(deps.checkAvailable).toHaveBeenCalledWith(expect.objectContaining({ kind: "create", folder: "Work", name: "proj" }));
    expect(q(root, ".cd-np-summary").textContent).toContain("~/dev/Coding/Work/proj");
  });

  it("New folder reveals a text box; a valid name is trimmed into the request", async () => {
    const { root, deps } = setup();
    await flush();
    expect(q<HTMLElement>(root, ".cd-np-new-folder").hidden).toBe(true);
    await fillCreate(root, "proj", "A thing", "__new__");
    expect(q<HTMLElement>(root, ".cd-np-new-folder").hidden).toBe(false);
    expect(q<HTMLButtonElement>(root, ".cd-np-next").disabled).toBe(true);
    type(q(root, ".cd-np-new-folder-name"), "  School  ");
    expect(q<HTMLButtonElement>(root, ".cd-np-next").disabled).toBe(false);
    click(root, ".cd-np-next");
    await flush();
    expect(deps.checkAvailable).toHaveBeenCalledWith(expect.objectContaining({ folder: "School" }));
  });

  it("rejects a new folder name that could leave the coding folder, and says why", async () => {
    const { root } = setup();
    await flush();
    await fillCreate(root, "proj", "A thing", "__new__");
    for (const bad of ["../x", "a/b", ".hidden"]) {
      type(q(root, ".cd-np-new-folder-name"), bad);
      expect(q<HTMLButtonElement>(root, ".cd-np-next").disabled).toBe(true);
      expect(q(root, ".cd-np-folder-error").textContent).not.toBe("");
    }
  });

  it("still lets you make a new folder when the folder list can't be read", async () => {
    const { root } = setup({ loadFolders: vi.fn(async () => { throw new Error("no access"); }) });
    await flush();
    expect([...q<HTMLSelectElement>(root, ".cd-np-folder").options].map((o) => o.textContent)).toEqual(["Choose a folder…", "New folder…"]);
  });
});
