/**
 * Where flowing fluid falls this turn (for the foam under falling water): a pure comparison of the
 * fluid field just before and just after one sim step. atomic-core's stepFluid doesn't report flows,
 * so a fall is read off the masses: a wet upper cell next to a lower cell, with a surface-to-surface
 * drop of at least the type's `minDrop` levels, that lost fluid in the step or still holds more than
 * the thin film the sim leaves behind. Fluid that deep can't stay beside a drop that large: it is
 * pouring, even when a source keeps it topped up (a steady waterfall, where the upper cell's mass
 * doesn't change from turn to turn).
 *
 * The result is atomic-core's `setFoam` mask: one entry per cell, a bitmask of FALL_FROM_N/S/W/E
 * (the directions fluid falls into that cell from).
 */
import { FALL_FROM_E, FALL_FROM_N, FALL_FROM_S, FALL_FROM_W, fluidLevel } from "atomic-core";

export interface FluidFallsInput {
  width: number;
  height: number;
  /** Non-zero = solid (fluid can't be there). */
  isSolid: ArrayLike<number>;
  /** Floor elevation in mass units (1 per floor step); a sunken pit's lowered elevation counts as is. */
  floorElevation: ArrayLike<number>;
  /** Mass and core type id just before stepFluid (taps applied). */
  before: ArrayLike<number>;
  beforeType: ArrayLike<number>;
  /** Mass and core type id just after stepFluid (before any pool levelling). */
  after: ArrayLike<number>;
  afterType: ArrayLike<number>;
  /** Per core type id (index 0 unused): the drop in levels from which it foams; 0 = never. */
  minDrop: readonly number[];
  /** Drawn levels per floor step. */
  levelsPerStep: number;
}

/** Below this loss in a step an upper cell doesn't count as losing fluid. */
const LOSS_EPSILON = 1e-4;
/**
 * In drawn levels: an upper cell holding more than this after the step is pouring even if its mass
 * didn't drop. The sim stops moving films of about a quarter level (mass ~0.035) over a ledge.
 */
const STALL_LEVELS = 0.5;
const ELEVATION_EPSILON = 1e-6;

/** Neighbour offsets and the bit they set on the lower cell: from the north (z - 1), south, west (x - 1), east. */
const DIRS: readonly (readonly [number, number, number])[] = [
  [0, -1, FALL_FROM_N],
  [0, 1, FALL_FROM_S],
  [-1, 0, FALL_FROM_W],
  [1, 0, FALL_FROM_E],
];

/**
 * The fall mask for one step (see the file header). For each open cell j and open 4-neighbour u,
 * the bit for u's direction is set when u held visible fluid of a foaming type t before the step and
 * either lost mass in it or still holds more than STALL_LEVELS of t after it, u's floor is above
 * j's, j is dry after the step or holds t, and u's surface before the step is at least `minDrop[t]`
 * levels above j's surface after it (a dry cell's surface is its floor). Writes into `out` when it has the right length (zeroing it first), else a new array.
 */
export function fluidFalls(o: FluidFallsInput, out?: Uint8Array): Uint8Array {
  const { width, height, isSolid, floorElevation, before, beforeType, after, afterType, minDrop, levelsPerStep } = o;
  const n = width * height;
  const res = out && out.length === n ? out : new Uint8Array(n);
  res.fill(0);
  const level = (m: number) => fluidLevel(m, levelsPerStep);
  const floorLevel = (i: number) => Math.round(floorElevation[i] * levelsPerStep);
  for (let j = 0; j < n; j++) {
    if (isSolid[j]) continue;
    const x = j % width, z = (j - x) / width;
    const jType = after[j] > 0 ? afterType[j] : 0;
    const jSurface = floorLevel(j) + (jType ? level(after[j]) : 0);
    let bits = 0;
    for (const [dx, dz, bit] of DIRS) {
      const nx = x + dx, nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= width || nz >= height) continue;
      const u = nz * width + nx;
      if (isSolid[u]) continue;
      const t = beforeType[u];
      const drop = t ? minDrop[t] ?? 0 : 0;
      if (!(drop > 0)) continue;
      if (level(before[u]) < 1) continue;
      const lost = after[u] < before[u] - LOSS_EPSILON;
      const deep = afterType[u] === t && after[u] * levelsPerStep > STALL_LEVELS;
      if (!lost && !deep) continue;
      if (!(floorElevation[u] > floorElevation[j] + ELEVATION_EPSILON)) continue;
      if (jType && jType !== t) continue;
      if (floorLevel(u) + level(before[u]) - jSurface >= drop) bits |= bit;
    }
    res[j] = bits;
  }
  return res;
}
