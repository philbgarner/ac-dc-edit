/**
 * Furniture that blocks sight (a decoration's "Blocks vision" param): the pure rules the session's
 * line-of-sight checks and the live level's collider flags share. Framework-free.
 */
import type { CellRef, Level, PlacedObject } from "../model/types";

/** Does a decoration with these props block sight? Only an explicit `true`, and not once its props say destroyed. */
export const blocksVisionOf = (props: Record<string, unknown>): boolean => props.blocksVision === true && props.destroyed !== true;

/**
 * The cell indices (z * width + x) that hold a live vision-blocking decoration. `level` should carry
 * every decoration in play (a falling block's dropped pieces included); positions come from
 * `positions` (a pushed piece counts at its new cell, not its authored one). `gone` skips destroyed
 * or removed pieces. Loot and other kinds never count.
 */
export function visionBlockerCells(level: Level, positions: ReadonlyMap<string, CellRef>, gone?: (id: string) => boolean): Set<number> {
  const cells = new Set<number>();
  for (const o of level.objects) {
    if (o.kind !== "decoration" || !blocksVisionOf(o.props) || gone?.(o.id)) continue;
    const p = positions.get(o.id) ?? { x: o.x, z: o.z };
    if (p.x < 0 || p.z < 0 || p.x >= level.width || p.z >= level.height) continue;
    cells.add(p.z * level.width + p.x);
  }
  return cells;
}

/** Is this object a live vision-blocking decoration (ignoring where it stands)? */
export const blocksSightObject = (o: Pick<PlacedObject, "kind" | "props">): boolean => o.kind === "decoration" && blocksVisionOf(o.props);
