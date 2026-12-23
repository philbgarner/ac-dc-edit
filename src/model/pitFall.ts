/**
 * Pits that drop the party to the level below, and the sunken pit floor the first-person camera
 * eases into. Pure (no DOM, no atomic-core, no session).
 *
 * "The level below" is the next level in project order. The party lands in the same (x, z) on
 * that level, if it is inside the level and open; otherwise it stays in the pit.
 */
import type { CellRef, Level, PlacedObject } from "./types";
import { footprintCells } from "../traps/target";
import { isVisibleToParty } from "../traps/detect";

/** How far a triggered or revealed pit's floor sinks, in height steps (0.5 world units each). */
export const PIT_SINK_STEPS = 2;

/** What fallTarget needs of a level. */
export type FallLevel = Pick<Level, "id" | "width" | "height" | "cells">;

/**
 * The level a pit on `levelId` drops to: the level after it in `levels` (project order). Null
 * when there is none (the last level, or `levelId` isn't in the list).
 */
export function levelBelow<L extends { id: string }>(levels: readonly L[], levelId: string): L | null {
  const i = levels.findIndex((l) => l.id === levelId);
  return i >= 0 && i + 1 < levels.length ? levels[i + 1]! : null;
}

/** Is (x, z) a whole-number cell inside `level` that isn't solid? */
export function openCell(level: Pick<Level, "width" | "height" | "cells">, x: number, z: number): boolean {
  if (!Number.isInteger(x) || !Number.isInteger(z) || x < 0 || z < 0 || x >= level.width || z >= level.height) return false;
  return !level.cells.solid[z * level.width + x];
}

/**
 * Where the party lands when it falls through a pit on `levelId` from `cell` (the pit cell it
 * stepped into, not the pit's anchor): the same cell on the level below. Null when there is no
 * level below, or that cell is outside it or solid (the party stays in the pit).
 */
export function fallTarget<L extends FallLevel>(levels: readonly L[], levelId: string, cell: CellRef): { level: L; x: number; z: number } | null {
  const level = levelBelow(levels, levelId);
  if (!level || !openCell(level, cell.x, cell.z)) return null;
  return { level, x: cell.x, z: cell.z };
}

/**
 * The cells whose floor is drawn sunk by PIT_SINK_STEPS: the footprint of every pit the party can
 * see (not hidden, or hidden but revealed), inside the level and open. Hidden, unrevealed pits stay
 * level so the camera doesn't give them away. Purely visual: the saved floor heights don't change.
 */
export function sunkenPitCells(level: Pick<Level, "width" | "height" | "cells" | "objects">, revealed: (id: string) => boolean): CellRef[] {
  const seen = new Set<number>();
  const out: CellRef[] = [];
  for (const o of level.objects) {
    if (o.kind !== "trap" || o.trapType !== "pit") continue;
    if (!isVisibleToParty(o, { revealed: revealed(o.id) })) continue;
    for (const c of footprintCells(o)) {
      if (!openCell(level, c.x, c.z)) continue;
      const i = c.z * level.width + c.x;
      if (seen.has(i)) continue;
      seen.add(i);
      out.push({ x: c.x, z: c.z });
    }
  }
  return out;
}
