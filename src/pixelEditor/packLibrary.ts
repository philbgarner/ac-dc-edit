/** The list of saved texture packs (pure helpers; storage is in texturePack.ts). */
import type { TexturePackRef } from "../model/types";
import type { AtlasDraft } from "./types";

export interface PackInfo {
  id: string;
  name: string;
  tileCount: number;
}

export const packInfo = (p: Pick<AtlasDraft, "id" | "name"> & { tiles: readonly unknown[] }): PackInfo =>
  ({ id: p.id, name: p.name, tileCount: p.tiles.length });

/** By name, ignoring case; packs with the same name keep a fixed order (by id). */
export function sortPacks(packs: readonly PackInfo[]): PackInfo[] {
  return [...packs].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The saved packs with the open one as it is now: its edits, or the pack itself, may not be saved yet. */
export function withOpenPack(packs: readonly PackInfo[], open: PackInfo): PackInfo[] {
  return sortPacks([...packs.filter((p) => p.id !== open.id), open]);
}

/** The pack to open once `id` is deleted: the next in the list, else the one before; null when it is the only one. */
export function packAfterDelete(packs: readonly PackInfo[], id: string): string | null {
  const i = packs.findIndex((p) => p.id === id);
  return (packs[i + 1] ?? packs[i - 1])?.id ?? null;
}

/**
 * The saved pack a project was made with: the one with its id, else the only one with its name (a pack
 * imported on another machine has a new id). Null when there is none, or several share the name.
 */
export function findProjectPack(packs: readonly PackInfo[], ref: TexturePackRef): PackInfo | null {
  const byId = packs.find((p) => p.id === ref.id);
  if (byId) return byId;
  const named = packs.filter((p) => p.name.toLowerCase() === ref.name.toLowerCase());
  return named.length === 1 ? named[0] : null;
}

/** `base` made safe for file names and, if a pack already has that name, numbered ("bricks-2"). */
export function uniquePackName(packs: readonly PackInfo[], base: string): string {
  const clean = base.replace(/[^\w-]+/g, "_") || "pack";
  const taken = new Set(packs.map((p) => p.name.toLowerCase()));
  if (!taken.has(clean.toLowerCase())) return clean;
  for (let i = 2; ; i++) if (!taken.has(`${clean}-${i}`.toLowerCase())) return `${clean}-${i}`;
}
