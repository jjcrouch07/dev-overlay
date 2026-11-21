export interface MenuItem {
  label: string;
  onSelect: () => void;
  danger?: boolean;
}

let closeOpen: (() => void) | null = null;

/** A small popup menu at the pointer. Esc, a click elsewhere, scrolling or choosing an item closes it. */
export function openMenu(items: MenuItem[], at: { x: number; y: number }): void {
  closeOpen?.();
  const previous = document.activeElement as HTMLElement | null;
  const menu = document.createElement("div");
  menu.className = "cd-menu";
  menu.setAttribute("role", "menu");
  const buttons = items.map((item) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cd-menu-item" + (item.danger ? " cd-menu-danger" : "");
    b.setAttribute("role", "menuitem");
    b.textContent = item.label;
    b.addEventListener("click", () => {
      close();
      item.onSelect();
    });
    menu.appendChild(b);
    return b;
  });
  document.body.appendChild(menu);
  const width = menu.offsetWidth || 160;
  const height = menu.offsetHeight || items.length * 30;
  menu.style.left = `${Math.max(4, Math.min(at.x, window.innerWidth - width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(at.y, window.innerHeight - height - 4))}px`;

  function close(): void {
    if (closeOpen !== close) return;
    closeOpen = null;
    document.removeEventListener("mousedown", onOutside, true);
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("scroll", close, true);
    window.removeEventListener("blur", close);
    menu.remove();
    previous?.focus?.();
  }
  function onOutside(e: MouseEvent): void {
    if (!menu.contains(e.target as Node)) close();
  }
  function onKey(e: KeyboardEvent): void {
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      buttons[(i + 1) % buttons.length].focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      buttons[(i - 1 + buttons.length) % buttons.length].focus();
    }
  }
  closeOpen = close;
  document.addEventListener("mousedown", onOutside, true);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("scroll", close, true);
  window.addEventListener("blur", close);
  buttons[0]?.focus();
}
