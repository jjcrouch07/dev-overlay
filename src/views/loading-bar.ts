/** Thin indeterminate bar for in-flight scans. Lives outside the grid so redraws don't wipe it. */
export function createLoadingBar(parent: HTMLElement): { setLoading: (on: boolean) => void } {
  const bar = document.createElement("div");
  bar.className = "cd-loading-bar";
  bar.setAttribute("role", "progressbar");
  bar.setAttribute("aria-label", "Scanning repos");
  bar.setAttribute("aria-busy", "false");
  const fill = document.createElement("div");
  fill.className = "cd-loading-fill";
  bar.appendChild(fill);
  parent.appendChild(bar);
  return {
    setLoading(on: boolean) {
      bar.classList.toggle("cd-loading-on", on);
      bar.setAttribute("aria-busy", String(on));
    },
  };
}
