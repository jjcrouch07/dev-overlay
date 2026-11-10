/** One dashboard section: a subfolder of the coding folder and the repos inside it. */
export interface GroupSection<T> {
  /** The subfolder name; null for the catch-all section. */
  id: string | null;
  name: string;
  color: string;
  repos: T[];
}

export const GROUP_COLORS = [
  { name: "Blue", value: "#4f9df0" },
  { name: "Pink", value: "#e377b5" },
  { name: "Teal", value: "#2fc4b8" },
  { name: "Violet", value: "#a487f0" },
  { name: "Gold", value: "#d4bf3f" },
  { name: "Brown", value: "#b58a64" },
  { name: "Slate", value: "#8d99ae" },
];

/** A subfolder's colour: a hash of its name, so it stays the same between scans and sessions. */
export function groupColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return GROUP_COLORS[h % GROUP_COLORS.length].value;
}

/**
 * The dashboard's sections: one per subfolder that holds repos, sorted by name, then the repos loose at the
 * top level. With no subfolder repos there is one plain "Repos" section. Repos keep their scan order.
 */
export function sectionsFor<T extends { group?: string }>(repos: T[]): GroupSection<T>[] {
  const byGroup = new Map<string, T[]>();
  const loose: T[] = [];
  for (const repo of repos) {
    if (repo.group === undefined) {
      loose.push(repo);
      continue;
    }
    const list = byGroup.get(repo.group) ?? [];
    list.push(repo);
    byGroup.set(repo.group, list);
  }
  if (byGroup.size === 0) return [{ id: null, name: "Repos", color: "", repos: loose }];
  const names = [...byGroup.keys()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  const sections: GroupSection<T>[] = names.map((name) => ({
    id: name,
    name,
    color: groupColor(name),
    repos: byGroup.get(name)!,
  }));
  if (loose.length > 0) sections.push({ id: null, name: "Other", color: "", repos: loose });
  return sections;
}
