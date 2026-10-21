export type NameCheck = { ok: true } | { ok: false; reason: string };

const MAX_LENGTH = 100;

/** A name that works as a folder, a git repo and a GitHub repo: letters, digits, `.`, `_`, `-`, starting with a letter or digit. */
export function validateProjectName(name: string): NameCheck {
  if (name === "") return { ok: false, reason: "Enter a name." };
  if (name.length > MAX_LENGTH) return { ok: false, reason: `Use ${MAX_LENGTH} characters or fewer.` };
  if (!/^[A-Za-z0-9]/.test(name)) return { ok: false, reason: "Start with a letter or a number." };
  if (!/^[A-Za-z0-9._-]+$/.test(name)) {
    return { ok: false, reason: "Use only letters, numbers, dots, dashes and underscores." };
  }
  if (name.toLowerCase().endsWith(".git")) return { ok: false, reason: "A name can't end in .git." };
  return { ok: true };
}
