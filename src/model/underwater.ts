/**
 * The underwater view's settings and the choices behind it: which fluid colour it takes and which
 * cell's fluid the camera stands in. Pure (no DOM, no three.js); liveLevel.ts drives atomic-core's pass.
 */
import type { CellRef } from "./types";
import { levelFluidLook, type FluidLook, type FluidTypeDef } from "./fluids";

/** Cells from the eye at which everything has faded into the fluid's colour. */
export const UNDERWATER_MURK_CELLS = 3;
/** Largest sideways sway, in pixels of the 320x200 view. */
export const UNDERWATER_SWAY_PIXELS = 2;
/** The colour for a fluid with no shade colour and no coloured band. */
export const UNDERWATER_FALLBACK_COLOUR = "#3a6fd8";

/** The view's strength 0..1; anything that isn't a finite number is 1 (on). */
export function clampUnderwater(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1;
}

/** The colour a fluid gives the view: its shade colour (the level's look first), else its first coloured band, else blue. */
export function underwaterColour(def: Pick<FluidTypeDef, "shadeColour" | "bands">, over?: Partial<FluidLook>): string {
  const look = { ...def, ...over };
  return look.shadeColour ?? look.bands.find((b) => b.colour)?.colour ?? UNDERWATER_FALLBACK_COLOUR;
}

/** By core fluid id (index + 1 in `types`; index 0 unused): the type's id and colour on this level, or null for one that doesn't flow. */
export function underwaterLooks(types: readonly FluidTypeDef[], looks?: Record<string, Partial<FluidLook>>): ({ id: string; colour: string } | null)[] {
  return [null, ...types.slice(0, 15).map((t) => (t.flows ? { id: t.id, colour: underwaterColour(t, levelFluidLook({ fluidLooks: looks }, t.id)) } : null))];
}

/** Cells ahead of the eye to sample: the default eye stands exactly on the border to the cell behind. */
const AHEAD = 0.05;

/**
 * The cell whose fluid the camera is in, or null. `eye` is in cells (cell x covers x..x+1), `look` the
 * horizontal look direction (any length). A camera pulled back into a wall uses the party's cell.
 */
export function cameraFluidCell(eye: { x: number; z: number }, look: { x: number; z: number }, party: CellRef, open: (x: number, z: number) => boolean): CellRef | null {
  const len = Math.hypot(look.x, look.z);
  const k = len > 1e-6 ? AHEAD / len : 0;
  const x = Math.floor(eye.x + look.x * k), z = Math.floor(eye.z + look.z * k);
  if (open(x, z)) return { x, z };
  return open(party.x, party.z) ? { x: party.x, z: party.z } : null;
}
