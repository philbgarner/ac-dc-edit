/** NPC wandering: which cells an NPC may step onto (stay, tether, room) and the random step. Pure; type-only imports. */
import type { CellRef } from "../model/types";

export interface NpcBounds {
  movement: "stay" | "tether" | "room";
  home: CellRef;
  leash: number;
  /** Room id for "room" (0 = none). */
  room: number;
}

/**
 * May an NPC with these bounds step onto `c`? stay: never. room (room > 0 and roomExists):
 * roomAt(c.x, c.z) === room. Otherwise (tether, or a room with no cells): leash > 0 and
 * Chebyshev distance from home <= leash.
 */
export function npcAllowed(bounds: NpcBounds, c: CellRef, roomAt: (x: number, z: number) => number, roomExists: boolean): boolean {
  if (bounds.movement === "stay") return false;
  if (bounds.movement === "room" && bounds.room > 0 && roomExists) return roomAt(c.x, c.z) === bounds.room;
  // tether, or a room that is unset or has no cells: fall back to the leash around home
  return bounds.leash > 0 && Math.max(Math.abs(c.x - bounds.home.x), Math.abs(c.z - bounds.home.z)) <= bounds.leash;
}

/** N, E, S, W neighbours of `here` (that order) that are both free and allowed. */
export function npcStepOptions(here: CellRef, free: (c: CellRef) => boolean, allowed: (c: CellRef) => boolean): CellRef[] {
  const offsets = [{x: 0, z: -1}, {x: 1, z: 0}, {x: 0, z: 1}, {x: -1, z: 0}];
  return offsets.map(offset => ({x: here.x + offset.x, z: here.z + offset.z}))
                .filter(cell => free(cell) && allowed(cell));
}

/** roll(n) returns 1..n. i = roll(options.length + 1) - 1; returns options[i] ?? null (the extra outcome = stand still). */
export function pickNpcStep(options: readonly CellRef[], roll: (n: number) => number): CellRef | null {
  const i = roll(options.length + 1) - 1;
  return options[i] ?? null;
}

