/**
 * Water source streams: which sources pour from where this
 * turn, for the voxel fluid surface's setPours. Pure: the session passes the level, the sources that
 * added fluid (FluidWorld.tapped.sources) and the fluid elevation. Visual only, never saved.
 */
import { FALL_FROM_E, FALL_FROM_N, FALL_FROM_S, FALL_FROM_W, type VoxelPour } from "atomic-core";
import type { Level, PlacedObject } from "../model/types";
import { displayOf } from "../traps/registry";
import { mountEdgeSolid, mountWall } from "../traps/target";
import { drainCapLevels } from "./fluid";

/** The edge bit a wall source pours down, by mountWall (0 north, 1 east, 2 south, 3 west). */
const EDGE_OF_WALL = [FALL_FROM_N, FALL_FROM_E, FALL_FROM_S, FALL_FROM_W] as const;

/**
 * One stream per Water source in `poured` (ids of sources that added fluid this turn), in object
 * order. Its height is read from Display as the way a drain's cap is (drainCapLevels): floor = none,
 * billboard or wall = half the cell's height, ceiling = full height, in fluid levels above the cell's
 * floor. A wall source with a solid wall behind it pours down that wall; any other in the middle.
 */
export function sourcePours(
  level: Level,
  objects: readonly PlacedObject[],
  poured: readonly string[],
  elevation: ArrayLike<number>,
  typeId: (fluid: string) => number,
): VoxelPour[] {
  const out: VoxelPour[] = [];
  if (!poured.length) return out;
  for (const o of objects) {
    if (o.kind !== "trap" || o.trapType !== "fluidSource" || !poured.includes(o.id)) continue;
    if (!Number.isInteger(o.x) || !Number.isInteger(o.z) || o.x < 0 || o.z < 0 || o.x >= level.width || o.z >= level.height) continue;
    const i = o.z * level.width + o.x;
    const display = displayOf(o);
    const height = drainCapLevels(display, elevation[i] ?? 0, level.cells.ceilH[i] ?? 0);
    if (height <= 0) continue;
    const edge = display === "wall" && mountEdgeSolid(level, o) ? EDGE_OF_WALL[mountWall(o)] : 0;
    out.push({ cell: i, type: typeId(typeof o.props.fluid === "string" ? o.props.fluid : "water"), height, edge });
  }
  return out;
}

/** Do two pour lists draw the same (cell, type, height and edge, index by index)? */
export function samePours(a: readonly VoxelPour[], b: readonly VoxelPour[]): boolean {
  if (a.length !== b.length) return false;
  for (let k = 0; k < a.length; k++) {
    const p = a[k]!, q = b[k]!;
    if (p.cell !== q.cell || p.type !== q.type || p.height !== q.height || (p.edge ?? 0) !== (q.edge ?? 0)) return false;
  }
  return true;
}
