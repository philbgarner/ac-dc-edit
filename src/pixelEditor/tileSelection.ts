/** Selecting tiles in the texture pack's list (pure). */
export interface TileSelection {
  /** The tile being edited, and where a Shift+click range starts. */
  main: string | null;
  /** The other selected tiles. Ids that are gone are ignored. */
  others: ReadonlySet<string>;
}

export const selectOne = (id: string | null): TileSelection => ({ main: id, others: new Set() });

/** The selected ids in list order. */
export const selectedIds = (ids: readonly string[], sel: TileSelection): string[] => ids.filter((id) => id === sel.main || sel.others.has(id));

/** A click on tile `id`: alone selects only it, `toggle` (Ctrl) adds or removes it, `range` (Shift) selects from the main tile to it. */
export function clickTile(ids: readonly string[], sel: TileSelection, id: string, { toggle = false, range = false } = {}): TileSelection {
  const from = sel.main === null ? -1 : ids.indexOf(sel.main);
  if (range && from >= 0) {
    const to = ids.indexOf(id);
    return { main: sel.main, others: new Set(ids.slice(Math.min(from, to), Math.max(from, to) + 1).filter((x) => x !== sel.main)) };
  }
  if (!toggle || from < 0) return selectOne(id);
  const all = new Set(selectedIds(ids, sel));
  if (!all.has(id)) return { main: id, others: all };
  if (all.size === 1) return sel;
  all.delete(id);
  const main = id === sel.main ? [...all][0] : sel.main;
  all.delete(main!);
  return { main, others: all };
}
