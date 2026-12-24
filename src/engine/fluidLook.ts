/**
 * Turning the project's fluid looks into atomic-core's voxel looks for the surface, and the per-turn
 * easing of the drawn masses. Pure (no WebGL).
 */
import type { VoxelFluidLook } from "atomic-core";
import { FLUID_LEVELS_PER_STEP, levelFluidLook, mergeFluidLook, type FluidLook, type FluidTypeDef } from "../model/fluids";

/** `#rrggbb` to 0..1 RGB; anything else is black. */
export function hexToRgb01(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/**
 * Core voxel looks by core id (index + 1 in `types`): the type's look with the level's override on
 * top (an overriding band list replaces the type's): level bands with their frames and foreground
 * colours, the shade colour (0..1 RGB, or null for none) and opacity, the flow speed, and the foam
 * (null for foam off or a type that doesn't flow).
 */
export function toCoreVoxelLooks(types: readonly FluidTypeDef[], looks?: Record<string, Partial<FluidLook>>): Record<number, VoxelFluidLook> {
  const out: Record<number, VoxelFluidLook> = {};
  types.slice(0, 15).forEach((t, i) => {
    const look = mergeFluidLook(t, levelFluidLook({ fluidLooks: looks }, t.id));
    out[i + 1] = {
      bands: look.bands.map((b) => ({ fromLevel: b.fromLevel, frames: [...b.frames], ...(b.colour ? { color: hexToRgb01(b.colour) } : {}) })),
      shadeColor: look.shadeColour ? hexToRgb01(look.shadeColour) : null,
      shadeOpacity: look.shadeOpacity,
      frameMs: look.frameMs,
      foam: t.flows && look.foam ? { frames: [...look.foam.frames], color: hexToRgb01(look.foam.colour), opacity: look.foam.opacity, frameMs: look.foam.frameMs } : null,
    };
  });
  return out;
}

/**
 * Per core id (index + 1 in `types`; index 0 unused) the drop in levels from which the type foams
 * on this level (its look with the level's override on top), or 0 when it has no foam or doesn't flow.
 */
export function foamMinDrops(types: readonly FluidTypeDef[], looks?: Record<string, Partial<FluidLook>>): number[] {
  const out = [0];
  types.slice(0, 15).forEach((t) => {
    const look = mergeFluidLook(t, levelFluidLook({ fluidLooks: looks }, t.id));
    out.push(t.flows && look.foam ? look.foam.minDrop : 0);
  });
  return out;
}

/** Core ids (index + 1) of the types that don't flow. */
export function staticFluidIds(types: readonly Pick<FluidTypeDef, "flows">[]): number[] {
  return types.slice(0, 15).flatMap((t, i) => (t.flows ? [] : [i + 1]));
}

/** `out[i] = from[i] + (to[i] - from[i]) * t`, t clamped to 0..1. Returns `out`. */
export function lerpMasses(from: ArrayLike<number>, to: ArrayLike<number>, t: number, out: Float32Array): Float32Array {
  const k = Math.max(0, Math.min(1, t));
  for (let i = 0; i < out.length; i++) out[i] = from[i] + (to[i] - from[i]) * k;
  return out;
}

/** The sea as drawn: its surface in drawn levels (7 per floor step) from floor height 0, and the cells it covers (1). */
export interface SeaSheet { surface: number; mask: Uint8Array }

/** The lowest floor (in levels) a sheet covers, or null when it covers nothing. */
function lowestCovered(mask: Uint8Array, floors: ArrayLike<number>): number | null {
  let low = Infinity;
  for (let i = 0; i < mask.length; i++) if (mask[i] && floors[i] < low) low = floors[i];
  return low === Infinity ? null : low * FLUID_LEVELS_PER_STEP;
}

/**
 * Ease the sea's surface as one flat sheet from `from` to `to` (null = no sea: it starts from, or ends
 * at, the lowest floor it covers), over the per-cell easing already in `shown` (depths in floor steps).
 * Every cell `to` covers shows exactly up to the surface; a cell only `from` covers shows that or what
 * `shown` has there, whichever is deeper (fluid that ran onto the bared floor). The surface is the
 * straight blend of the two, drawn at its nearest whole level: each cell's depth is rounded to whole
 * levels when drawn, so a surface between two would show an uneven sheet. Returns the unrounded surface
 * in levels, or null when neither covers a cell.
 */
export function easeSea(shown: Float32Array, from: SeaSheet | null, to: SeaSheet | null, t: number, floors: ArrayLike<number>): number | null {
  const start = from ? from.surface : to && lowestCovered(to.mask, floors);
  const end = to ? to.surface : from && lowestCovered(from.mask, floors);
  if (start === null || end === null) return null;
  const surface = start + (end - start) * Math.max(0, Math.min(1, t));
  const top = Math.round(surface) / FLUID_LEVELS_PER_STEP;
  for (let i = 0; i < shown.length; i++) {
    const depth = Math.max(0, top - floors[i]);
    if (to?.mask[i]) shown[i] = depth;
    else if (from?.mask[i]) shown[i] = Math.max(depth, shown[i]);
  }
  return surface;
}

/**
 * The sheet drawn now, to ease the next change from: at rest the one eased to; mid-ease the surface as
 * last drawn (`seaSurface`), over every cell of either side. Null when no sea is drawn.
 */
export function shownSea(f: { easing: boolean; fromSea: SeaSheet | null; toSea: SeaSheet | null; seaSurface: number | null }): SeaSheet | null {
  if (!f.easing) return f.toSea;
  if (f.seaSurface === null) return null;
  const mask = (f.toSea ?? f.fromSea)!.mask.slice();
  if (f.fromSea) for (let i = 0; i < mask.length; i++) if (f.fromSea.mask[i]) mask[i] = 1;
  return { surface: f.seaSurface, mask };
}
