/** A named, coloured bucket the user sorts repos into on the dashboard. */
export interface RepoGroup {
  id: string;
  name: string;
  color: string;
}
export interface Grouping {
  groups: RepoGroup[];
  /** Repo path -> group id. A repo with no entry (or a stale one) is in no group. */
  assignment: Record<string, string>;
}
export interface GroupSection<T> {
  /** Null for the catch-all section. */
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

const slug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "group";

function uniqueId(groups: RepoGroup[], base: string): string {
  const taken = new Set(groups.map((g) => g.id));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

function nextColor(groups: RepoGroup[]): string {
  const used = new Set(groups.map((g) => g.color));
  const free = GROUP_COLORS.find((c) => !used.has(c.value));
  return (free ?? GROUP_COLORS[groups.length % GROUP_COLORS.length]).value;
}

/** Adds a group, or returns the one that already has this name. `id` is null for an empty name. */
export function addGroup(g: Grouping, rawName: string): { grouping: Grouping; id: string | null } {
  const name = rawName.trim();
  if (name === "") return { grouping: g, id: null };
  const same = g.groups.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (same) return { grouping: g, id: same.id };
  const id = uniqueId(g.groups, slug(name));
  return { grouping: { ...g, groups: [...g.groups, { id, name, color: nextColor(g.groups) }] }, id };
}

export function renameGroup(g: Grouping, id: string, rawName: string): Grouping {
  const name = rawName.trim();
  if (name === "" || !g.groups.some((x) => x.id === id)) return g;
  return { ...g, groups: g.groups.map((x) => (x.id === id ? { ...x, name } : x)) };
}

export function recolorGroup(g: Grouping, id: string, color: string): Grouping {
  if (!g.groups.some((x) => x.id === id)) return g;
  return { ...g, groups: g.groups.map((x) => (x.id === id ? { ...x, color } : x)) };
}

/** Moves a repo into a group, or out of all groups with null. */
export function assignRepo(g: Grouping, path: string, id: string | null): Grouping {
  if (id === null) {
    if (!(path in g.assignment)) return g;
    const { [path]: _gone, ...rest } = g.assignment;
    return { ...g, assignment: rest };
  }
  if (!g.groups.some((x) => x.id === id)) return g;
  return { ...g, assignment: { ...g.assignment, [path]: id } };
}

/** Removes a group. Its repos fall back to no group. */
export function deleteGroup(g: Grouping, id: string): Grouping {
  const assignment = Object.fromEntries(Object.entries(g.assignment).filter(([, gid]) => gid !== id));
  return { groups: g.groups.filter((x) => x.id !== id), assignment };
}

/**
 * The dashboard's sections: each group in the user's order, then the repos in no group. With no groups
 * at all there is one plain "Repos" section. Repos keep their scan order inside a section.
 */
export function sectionsFor<T extends { path: string }>(repos: T[], g: Grouping): GroupSection<T>[] {
  const known = new Set(g.groups.map((x) => x.id));
  const sections: GroupSection<T>[] = g.groups.map((group) => ({
    id: group.id,
    name: group.name,
    color: group.color,
    repos: repos.filter((r) => g.assignment[r.path] === group.id),
  }));
  const loose = repos.filter((r) => !known.has(g.assignment[r.path]));
  if (g.groups.length === 0) return [{ id: null, name: "Repos", color: "", repos: loose }];
  if (loose.length > 0) sections.push({ id: null, name: "Other", color: "", repos: loose });
  return sections;
}

/** Saved settings, checked entry by entry: a hand-edited or older data.json must not break the dashboard. */
export function readGrouping(saved: unknown): Grouping {
  const raw = (saved ?? {}) as { repoGroups?: unknown; repoGroupOf?: unknown };
  const groups = Array.isArray(raw.repoGroups)
    ? raw.repoGroups.filter(
        (x): x is RepoGroup => !!x && typeof x.id === "string" && typeof x.name === "string" && typeof x.color === "string"
      )
    : [];
  const assignment: Record<string, string> = {};
  if (raw.repoGroupOf && typeof raw.repoGroupOf === "object" && !Array.isArray(raw.repoGroupOf)) {
    for (const [path, id] of Object.entries(raw.repoGroupOf)) if (typeof id === "string") assignment[path] = id;
  }
  return { groups, assignment };
}
