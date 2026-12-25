/** The sprite picker's rules: folders, search, recent choices and moving the highlight. Pure (no DOM). */

/** The folder entry that holds every sprite. */
export const ALL_GROUP = "All";
/** The folder the picker opens on when it can (the brightest texture variants). */
const DEFAULT_DIR = "tiles/light0";
export const MAX_RECENT = 12;

/** Filter group for a sprite name: texture pack, placeholders, or its folder. */
export function groupOf(name: string, pack: ReadonlySet<string>): string {
  const dir = name.lastIndexOf("/") > 0 ? name.slice(0, name.lastIndexOf("/")) : "";
  if (pack.has(name)) return dir ? `Texture pack: ${dir}` : "Texture pack";
  if (name.startsWith("SB_")) return "Placeholders";
  return dir || "Other";
}

/**
 * Group the picker opens on: the current choice's group if it lives outside the default folder (so
 * it stays in view), else the tiles/light0 group (plain or texture-pack), else "All".
 */
export function defaultGroup(groups: string[], valueGroup: string | null): string {
  const isDefault = (g: string) => g === DEFAULT_DIR || g === `Texture pack: ${DEFAULT_DIR}`;
  if (valueGroup && !isDefault(valueGroup) && groups.includes(valueGroup)) return valueGroup;
  if (valueGroup && isDefault(valueGroup)) return valueGroup;
  return groups.find(isDefault) ?? ALL_GROUP;
}

/** The names matching every word of `query` (in the name or its label); all of them for a blank query. */
export function matchSprites(names: readonly string[], query: string, labelOf: (name: string) => string): string[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [...names];
  return names.filter((n) => {
    const name = n.toLowerCase(), label = labelOf(n).toLowerCase();
    return terms.every((t) => name.includes(t) || label.includes(t));
  });
}

/** How many of `names` are in each group, with "All" first. */
export function countGroups(names: readonly string[], group: (name: string) => string): Map<string, number> {
  const out = new Map([[ALL_GROUP, names.length]]);
  for (const n of names) out.set(group(n), (out.get(group(n)) ?? 0) + 1);
  return out;
}

/** The recent list with `name` moved to the front. */
export function addRecent(recent: readonly string[], name: string): string[] {
  return [name, ...recent.filter((n) => n !== name)].slice(0, MAX_RECENT);
}

/** A saved recent list; anything unreadable is empty. */
export function parseRecent(json: string | null): string[] {
  try {
    const v: unknown = JSON.parse(json ?? "[]");
    return Array.isArray(v) ? v.filter((n): n is string => typeof n === "string" && n !== "").slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

/** The highlighted index after an arrow key in a grid of `count` cells, `columns` wide; -1 when it is empty. */
export function moveHighlight(index: number, key: string, columns: number, count: number): number {
  if (!count) return -1;
  if (index < 0) return 0;
  const step = key === "ArrowLeft" ? -1 : key === "ArrowRight" ? 1 : key === "ArrowUp" ? -columns : key === "ArrowDown" ? columns : 0;
  const to = index + step;
  if (to >= 0 && to < count) return to;
  // Down from above a short last row lands on its last cell.
  if (key === "ArrowDown" && Math.floor(index / columns) < Math.floor((count - 1) / columns)) return count - 1;
  return Math.min(index, count - 1);
}
