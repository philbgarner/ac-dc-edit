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

/** The saved packs that can be the one in a project's file: with its id, or its name (also numbered, as a second copy is). */
export function packsLike(packs: readonly PackInfo[], ref: TexturePackRef): PackInfo[] {
  const base = ref.name.toLowerCase();
  const like = (name: string) => name === base || (name.startsWith(`${base}-`) && /^\d+$/.test(name.slice(base.length + 1)));
  return [...packs.filter((p) => p.id === ref.id), ...packs.filter((p) => p.id !== ref.id && like(p.name.toLowerCase()))];
}

/** A pack as plain data, to compare. */
export interface PackContent {
  roles: Partial<Record<string, string>> | undefined;
  tiles: { name: string; width: number; height: number; attributes: unknown; bump?: number; pixels: ArrayLike<number>; heights: ArrayLike<number> | null }[];
}

const sameNumbers = (a: ArrayLike<number> | null, b: ArrayLike<number> | null): boolean => {
  if (!a || !b) return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

/** Do two packs have the same tiles and roles? The order of the tiles, and the packs' names and ids, don't count. */
export function samePackContent(a: PackContent, b: PackContent): boolean {
  const roles = (r: PackContent["roles"]) => JSON.stringify(Object.entries(r ?? {}).filter(([, v]) => v).sort(([x], [y]) => (x < y ? -1 : 1)));
  if (a.tiles.length !== b.tiles.length || roles(a.roles) !== roles(b.roles)) return false;
  const others = new Map(b.tiles.map((t) => [t.name, t]));
  return a.tiles.every((t) => {
    const o = others.get(t.name);
    return !!o && t.width === o.width && t.height === o.height && t.bump === o.bump && JSON.stringify(t.attributes) === JSON.stringify(o.attributes)
      && sameNumbers(t.pixels, o.pixels) && sameNumbers(t.heights, o.heights);
  });
}
