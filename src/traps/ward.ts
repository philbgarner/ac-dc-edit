import type { CellRef, PlacedObject } from "../model/types";
import { footprintCells } from "./target";

/**
 * Determines if the object is a ward trap.
 * @param o - The object to check.
 * @returns true if the object is a ward trap.
 */
export const isWard = (o: Pick<PlacedObject, "kind" | "trapType">): boolean => 
  o.kind === "trap" && o.trapType === "ward";

/**
 * Determines if the monster ignores wards.
 * @param m - The monster to check.
 * @returns true if the monster ignores wards.
 */
export const ignoresWards = (m: Pick<PlacedObject, "props">): boolean => 
  m.props.ignoresWards === true;

/**
 * Determines if a cell is warded.
 * @param wards - The list of placed objects that can be wards.
 * @param enabled - A function to check if a ward is enabled.
 * @param c - The cell to check.
 * @returns true if the cell is warded.
 */
export function isWardedCell(wards: readonly PlacedObject[], enabled: (id: string) => boolean, c: CellRef): boolean {
  return wards.some(w => enabled(w.id) && footprintCells(w).some(cell => cell.x === c.x && cell.z === c.z));
}

/**
 * Determines if a character is held by a ward.
 * @param who - The character to check.
 * @returns true if the character is held by a ward.
 */
export function wardHolds(who: { charmed: boolean; ignoresWards: boolean }): boolean {
  return !who.charmed && !who.ignoresWards;
}

/**
 * Determines if a monster is shielded by a ward.
 * @param partyWarded - Whether the party is warded.
 * @param monsterIgnoresWards - Whether the monster ignores wards.
 * @returns true if the monster is shielded by a ward.
 */
export function wardShields(partyWarded: boolean, monsterIgnoresWards: boolean): boolean {
  return partyWarded && !monsterIgnoresWards;
}

/**
 * Calculates the distance to the nearest non-warded cell.
 * @param from - The starting cell.
 * @param warded - A function to check if a cell is warded.
 * @param open - A function to check if a cell is open.
 * @returns The distance to the nearest non-warded cell, or Infinity if none found.
 */
export function wardExitDistance(from: CellRef, warded: (c: CellRef) => boolean, open: (c: CellRef) => boolean): number {
  if (!warded(from)) return 0;
  const queue: [CellRef, number][] = [[from, 0]];
  const seen = new Set<string>();
  const directions = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  while (queue.length > 0) {
    const [cell, dist] = queue.shift()!;
    if (seen.has(`${cell.x},${cell.z}`)) continue;
    seen.add(`${cell.x},${cell.z}`);
    if (!warded(cell)) return dist;
    for (const [dx, dz] of directions) {
      const next = { x: cell.x + dx, z: cell.z + dz };
      if (open(next)) queue.push([next, dist + 1]);
    }
  }
  return Infinity;
}

