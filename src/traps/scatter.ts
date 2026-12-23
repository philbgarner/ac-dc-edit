/**
 * Where spilled or dropped items land on the floor, in continuous cell units:
 * cell i spans [i, i+1) and its centre is i + 0.5, so an item at x = 3.7 lies
 * in cell 3, a fifth of a cell east of its centre. Pure and deterministic for
 * a given rng, so the simulator stays testable.
 */
import type { CellRef } from "../model/types";
import type { Rng } from "./dice";

export interface FloorPoint {
  x: number;
  z: number;
}

/** The half of `cell` on the side facing `dir` (a unit step, e.g. { x: 0, z: 1 }). */
export interface ScatterRegion {
  cell: CellRef;
  dir: CellRef;
}

/** Closest a point may sit to the cell centre line, and to the cell's far edge, along `dir`. */
export const SCATTER_NEAR = 0.05;
export const SCATTER_FAR = 0.45;
/** Half-width of the region across `dir`. */
export const SCATTER_SIDE = 0.4;
/** Preferred minimum distance between items, in cells. */
export const SCATTER_GAP = 0.12;
const TRIES = 24;

/** A random point in the front half of `region.cell` (towards `region.dir`). */
function sample(region: ScatterRegion, rng: Rng): FloorPoint {
  const { cell, dir } = region;
  const along = SCATTER_NEAR + rng() * (SCATTER_FAR - SCATTER_NEAR);
  const side = (rng() * 2 - 1) * SCATTER_SIDE;
  // Perpendicular to dir: (-dir.z, dir.x).
  return {
    x: cell.x + 0.5 + dir.x * along - dir.z * side,
    z: cell.z + 0.5 + dir.z * along + dir.x * side,
  };
}

const gap = (p: FloorPoint, others: readonly FloorPoint[]) =>
  others.reduce((m, o) => Math.min(m, Math.hypot(p.x - o.x, p.z - o.z)), Infinity);

/**
 * `n` points in the region, at least `minGap` from each other and from `avoid` (items
 * already lying there) where that's possible; otherwise the roomiest of a few tries.
 * Always returns exactly `n` points.
 */
export function scatter(n: number, region: ScatterRegion, rng: Rng, avoid: readonly FloorPoint[] = [], minGap = SCATTER_GAP): FloorPoint[] {
  const placed: FloorPoint[] = [];
  for (let i = 0; i < n; i++) {
    const others = [...avoid, ...placed];
    let best: FloorPoint | null = null;
    let bestGap = -1;
    for (let t = 0; t < TRIES; t++) {
      const p = sample(region, rng);
      const g = gap(p, others);
      if (g > bestGap) { best = p; bestGap = g; }
      if (g >= minGap) break;
    }
    placed.push(best!);
  }
  return placed;
}

/** The unit step from `from` towards `to` along the dominant axis ({0,0} if they're the same cell). */
export function unitStep(from: CellRef, to: CellRef): CellRef {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  if (dx === 0 && dz === 0) return { x: 0, z: 0 };
  return Math.abs(dx) >= Math.abs(dz) ? { x: Math.sign(dx), z: 0 } : { x: 0, z: Math.sign(dz) };
}
