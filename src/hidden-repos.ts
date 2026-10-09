export function filterHidden<T extends { path: string }>(repos: T[], hidden: string[]): T[] {
  if (hidden.length === 0) return repos;
  const set = new Set(hidden);
  return repos.filter((r) => !set.has(r.path));
}

export function addHidden(hidden: string[], path: string): string[] {
  return hidden.includes(path) ? hidden : [...hidden, path];
}

export function removeHidden(hidden: string[], path: string): string[] {
  return hidden.filter((p) => p !== path);
}
