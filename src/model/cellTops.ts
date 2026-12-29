/**
 * Cell top textures (the topTile / topRot cell layers): the cap seen from above, on top of a solid
 * cell's walls or on the outside of an open cell's ceiling. Pure (no DOM, no atomic-core).
 *
 * A cell's top resolves cell → level default → pack role:
 * - cell `topTile`: 0 = inherit, 255 = None (TOP_NONE), 1..254 = a Project.tiles stack;
 * - level `defaultTextures.topTile`: absent = inherit, `null` = None, a string = an atlas name;
 * - pack role `topTile`: absent or "" = None.
 * A cell that resolves to None draws no cap (and in the edit view a solid one keeps the rock cap).
 */
import type { Level } from "./types";
import { tileIndex, tileLayers } from "./ops";
import { MAX_HEIGHT_STEPS, SKY_CEIL } from "./sky";

/** The cell `topTile` value for None (no cap, whatever the defaults say). */
export const TOP_NONE = 255;

/** The renderer reads at most 4 layers per surface. */
const MAX_TOP_LAYERS = 4;

/**
 * World-space constants mirrored from src/engine/liveLevel.ts (CEILING_HEIGHT and
 * TILE_SIZE * OFFSET_FACTOR); liveLevel.test.ts checks they stay equal.
 */
export const CAP_CEILING_HEIGHT = 3;
export const CAP_STEP = 0.5;

/**
 * The resolved top stack of cell `i`, bottom first (at most 4 layers), or null for None.
 * The inherited default (the level default, or the pack role when the level sets none) goes under
 * the cell's own stack; when there are more than 4 layers the default is the one to lose.
 * `exists` drops names the atlas doesn't have (omit it to keep every name).
 */
export function topStackAt(
  level: Pick<Level, "cells" | "defaultTextures">,
  tiles: string[][],
  i: number,
  packRole?: string,
  exists?: (name: string) => boolean,
): string[] | null {
  const v = level.cells.topTile?.[i] ?? 0;
  if (v === TOP_NONE) return null;
  const ok = (n: unknown): n is string => typeof n === "string" && n !== "" && (!exists || exists(n));
  const d = level.defaultTextures?.topTile;
  // An absent level default inherits the pack role; null is None.
  const base = d === undefined ? (ok(packRole) ? packRole : null) : ok(d) ? d : null;
  const stack = (v > 0 ? (tileLayers(tiles, v) ?? []) : []).filter(ok);
  const names = (base ? [base, ...stack] : stack).slice(-MAX_TOP_LAYERS);
  return names.length ? names : null;
}

/**
 * A stack index as a `topTile` value: index 255 (an older project's 255th stack) would read as
 * None, so it falls back to 0 (inherit).
 */
export const topStackValue = (index: number): number => (index === TOP_NONE ? 0 : index);

/** The cell `topTile` value for a brush stack: null → TOP_NONE, [] → 0 (inherit), else its stack index (appended if new). */
export function topIndexFor(tiles: string[][], layers: string[] | null): number {
  return layers === null ? TOP_NONE : topStackValue(tileIndex(tiles, layers));
}

/** A rock top height cleaned: whole ceiling steps within ±MAX_HEIGHT_STEPS, or null (automatic) for anything that isn't a finite number. */
export function cleanTopHeight(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(-MAX_HEIGHT_STEPS, Math.min(MAX_HEIGHT_STEPS, Math.round(v))) + 0 : null;
}

/** The cell `topH` value for a rock top height: null = automatic. */
export function topHeightByte(v: unknown): number {
  const h = cleanTopHeight(v);
  return h === null ? 0 : 128 + h;
}

/** The rock top height a solid cell `i` was given, in ceiling steps, or null when it is automatic (or the cell is open). */
export function topHeightAt(level: Pick<Level, "cells">, i: number): number | null {
  const v = level.cells.solid[i] ? (level.cells.topH?.[i] ?? 0) : 0;
  return v === 0 ? null : cleanTopHeight(v - 128);
}

/** World Y of an open cell's ceiling (atomic-core's ceilingTopY for the byte writeLevelToOutputs writes); a sky cell counts as the base height. */
function openCeilY(ceilH: number): number {
  if (ceilH === SKY_CEIL) return CAP_CEILING_HEIGHT;
  const v = Math.max(1, Math.min(255, 128 + ceilH));
  return CAP_CEILING_HEIGHT - (v - 128) * CAP_STEP;
}

/**
 * World Y of cell (x, z)'s top cap, mirroring atomic-core's capCells: an open cell's cap sits at
 * its own ceiling; a solid cell's at the height it was given (`topH`), else at the highest ceiling
 * among its N/S/W/E open neighbours, or at the base ceiling when it has none.
 */
export function capY(level: Pick<Level, "width" | "height" | "cells">, x: number, z: number): number {
  const { solid, ceilH } = level.cells;
  const i = z * level.width + x;
  if (!solid[i]) return openCeilY(ceilH[i]);
  const own = topHeightAt(level, i);
  if (own !== null) return openCeilY(own);
  let y = -Infinity;
  for (const [dx, dz] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
    const nx = x + dx, nz = z + dz;
    if (nx < 0 || nz < 0 || nx >= level.width || nz >= level.height) continue;
    const j = nz * level.width + nx;
    if (!solid[j]) y = Math.max(y, openCeilY(ceilH[j]));
  }
  return y === -Infinity ? CAP_CEILING_HEIGHT : y;
}

/**
 * The solid cells that keep the edit view's dark rock cap: those whose top resolves to None. Each
 * with its cap height, so the rock cap lines up with neighbouring textured caps.
 */
export function rockCapCells(
  level: Pick<Level, "width" | "height" | "cells" | "defaultTextures">,
  tiles: string[][],
  packRole?: string,
  exists?: (name: string) => boolean,
): { x: number; z: number; y: number }[] {
  const out: { x: number; z: number; y: number }[] = [];
  const { solid } = level.cells;
  for (let i = 0; i < level.width * level.height; i++) {
    if (!solid[i] || topStackAt(level, tiles, i, packRole, exists)) continue;
    const x = i % level.width, z = (i - x) / level.width;
    out.push({ x, z, y: capY(level, x, z) });
  }
  return out;
}

/** Hover status suffix for cell `i`'s own top: " · top none", " · top a+b", or "" when it inherits; then " · top height -2" when rock was given one. */
export function topStatus(level: Pick<Level, "cells">, tiles: string[][], i: number): string {
  const v = level.cells.topTile?.[i] ?? 0;
  const own = topHeightAt(level, i);
  const height = own === null ? "" : ` · top height ${own}`;
  if (v === TOP_NONE) return ` · top none${height}`;
  const stack = v > 0 ? tileLayers(tiles, v) : null;
  return (stack?.length ? ` · top ${stack.join("+")}` : "") + height;
}
