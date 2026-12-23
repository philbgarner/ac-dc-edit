/**
 * Turning the project's fluid looks into atomic-core's voxel looks for the surface, and the per-turn
 * easing of the drawn masses. Pure (no WebGL).
 */
import type { VoxelFluidLook } from "atomic-core";
import { levelFluidLook, mergeFluidLook, type FluidLook, type FluidTypeDef } from "../model/fluids";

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
