// The locked door a generated key opens: picks a dead-end room of a new level, its only doorway and a cell for the
// key that can be reached without passing that door, and rechecks the pair when the proposal is applied. Every other
// locked door counts as closed, so the key never depends on another lock, lever or plate. Cells are
// `z * width + x`. Pure apart from newId.
import type { CellRef, Level, PlacedObject } from "../model/types";
import { closedCells, levelOrigin, lockedIn, sealedRoom } from "./reach";
import { placeFloorItem, placeKeyDoor, type Placement, type RecipeCtx } from "./recipes";

/** Is a player start or a staircase among these cells? */
const locksWayOut = (level: Level, objects: readonly PlacedObject[], inside: ReadonlySet<number>) =>
  objects.some((o) => (o.kind === "playerStart" || o.kind === "stairs") && inside.has(o.z * level.width + o.x));

/** The recheck on Apply (`level` already holds both objects): the key is reached without the door, which locks in no start or stairs. */
export function doorIsSafe(level: Level, door: PlacedObject, key: PlacedObject): boolean {
  const r = lockedIn(level, level.objects, door);
  return !!r && r.outside.has(key.z * level.width + key.x) && !locksWayOut(level, level.objects, r.inside);
}

/**
 * Lock a dead-end room (one with a chest first, then a treasury, then the farthest) and put its key somewhere
 * reachable without it, far from the start. Null, with nothing reserved, when no room qualifies.
 */
export function placeKeyAndDoor(
  ctxFor: (roomId: number) => RecipeCtx,
  opts: { level: Level; keyItemId: string; roomIds: readonly number[]; dist: ReadonlyMap<number, number> },
): { door: Placement; doorRoom: number; key: Placement; keyRoom: number } | null {
  const { level, keyItemId, roomIds, dist } = opts;
  const { graph, width } = level;
  if (!roomIds.length || !graph) return null;
  const objects = [...level.objects, ...(ctxFor(roomIds[0]).placed ?? [])];
  const origin = levelOrigin({ ...level, objects });
  if (!origin) return null;

  const roomAt = (c: CellRef) => level.cells.roomId[c.z * width + c.x];
  const withChest = new Set(objects.filter((o) => o.kind === "loot").map(roomAt));
  const isTreasury = (id: number) => Object.prototype.hasOwnProperty.call(level.rooms, id) && level.rooms[id].type === "treasury";
  const farFirst = (a: number, b: number) => (dist.get(b) ?? -1) - (dist.get(a) ?? -1) || a - b;
  const candidates = roomIds
    .filter((id) => id !== graph.startRoomId && id !== graph.endRoomId && id !== roomAt(origin))
    .sort((a, b) => Number(withChest.has(b)) - Number(withChest.has(a)) || Number(isTreasury(b)) - Number(isTreasury(a)) || farFirst(a, b));
  const closed = closedCells(level, objects);

  for (const room of candidates) {
    const { slots, taken } = ctxFor(room);
    for (const cell of slots.doorway) {
      if (taken.has(cell.z * width + cell.x)) continue;
      const r = lockedIn(level, objects, cell);
      if (!r || sealedRoom(level, closed, r.inside) !== room) continue; // another way in, or leads on
      if (locksWayOut(level, objects, r.inside)) continue;
      const isStart = (id: number) => Number(id === graph.startRoomId);
      for (const keyRoom of roomIds.filter((id) => id !== room).sort((a, b) => isStart(a) - isStart(b) || farFirst(a, b))) {
        const key = placeFloorItem(ctxFor(keyRoom), keyItemId, (c) => r.outside.has(c.z * width + c.x));
        if ("error" in key) continue;
        return { door: placeKeyDoor(ctxFor(room), cell, keyItemId), doorRoom: room, key, keyRoom };
      }
    }
  }
  return null;
}
