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

const FOLDER_MAX_LENGTH = 100;

/**
 * A name for a new folder under the coding folder (a group on the dashboard). Letters, digits, spaces, `.`, `_`
 * and `-`, starting with a letter or digit, so it can never hold a path separator or climb out with `..`.
 */
export function validateFolderName(name: string): NameCheck {
  if (name.trim() === "") return { ok: false, reason: "Choose a folder." };
  if (name.length > FOLDER_MAX_LENGTH) return { ok: false, reason: `Use ${FOLDER_MAX_LENGTH} characters or fewer.` };
  if (!/^[A-Za-z0-9]/.test(name)) return { ok: false, reason: "Start with a letter or a number." };
  if (!/^[A-Za-z0-9._ -]+$/.test(name)) {
    return { ok: false, reason: "Use only letters, numbers, spaces, dots, dashes and underscores." };
  }
  if (/[ .]$/.test(name)) return { ok: false, reason: "Don't end the name with a space or a dot." };
  return { ok: true };
}
