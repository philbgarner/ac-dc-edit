// The locked door a generated key opens: picks a dead-end room of a new level, its only doorway and a cell for the
// key that can be reached without passing that door, and rechecks the pair when the proposal is applied. Every other
// locked door counts as closed, so the key never depends on another lock, lever or plate. Cells are
// `z * width + x`. Pure apart from newId.
import type { CellRef, Level, PlacedObject } from "../model/types";
import { occupancyOf } from "./occupancy";
import { placeFloorItem, placeKeyDoor, type Placement, type RecipeCtx } from "./recipes";
import { isOpen, roomSlots } from "./slots";

const STEPS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
const isRoom = (level: Level, id: number) => !!level.graph?.rooms.some((n) => n.id === id && n.kind === "room");

/** What nobody walks through: blocking objects and every door that starts locked. */
export function closedCells(level: Level, objects: readonly PlacedObject[]): Set<number> {
  const closed = new Set(occupancyOf({ ...level, objects: [...objects] }).blocked);
  for (const o of objects) if (o.kind === "trap" && o.trapType === "door" && o.props.startsLocked === true) closed.add(o.z * level.width + o.x);
  return closed;
}

/** The cells reached from `from` in four directions over open cells not in `closed` (none when it is solid or closed itself). */
export function floodFrom(level: Level, from: CellRef, closed: ReadonlySet<number>): Set<number> {
  const { width } = level;
  const seen = new Set<number>();
  const passable = (x: number, z: number) => isOpen(level, x, z) && !closed.has(z * width + x);
  if (!passable(from.x, from.z)) return seen;
  const stack: CellRef[] = [from];
  seen.add(from.z * width + from.x);
  while (stack.length) {
    const c = stack.pop()!;
    for (const [dx, dz] of STEPS) {
      const x = c.x + dx, z = c.z + dz, k = z * width + x;
      if (!passable(x, z) || seen.has(k)) continue;
      seen.add(k);
      stack.push({ x, z });
    }
  }
  return seen;
}

/** Where the party comes in: the player start, else a free cell in the middle of the graph's start room. */
export function levelOrigin(level: Level): CellRef | null {
  const start = level.objects.find((o) => o.kind === "playerStart");
  if (start) return { x: start.x, z: start.z };
  if (!level.graph) return null;
  const closed = closedCells(level, level.objects);
  const c = roomSlots(level, level.graph.startRoomId).center.find((s) => !closed.has(s.z * level.width + s.x));
  return c ? { x: c.x, z: c.z } : null;
}

/** The cells only reached through `door` (`inside`, without the door's own) and those reached without it. Null without an origin. */
export function lockedIn(level: Level, objects: readonly PlacedObject[], door: CellRef): { inside: Set<number>; outside: Set<number> } | null {
  const origin = levelOrigin({ ...level, objects: [...objects] });
  if (!origin) return null;
  const at = door.z * level.width + door.x;
  const closed = closedCells(level, objects);
  closed.delete(at);
  const open = floodFrom(level, origin, closed);
  closed.add(at);
  const outside = floodFrom(level, origin, closed);
  return { inside: new Set([...open].filter((k) => k !== at && !outside.has(k))), outside };
}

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
    const walkable = slots.floor.map((c) => c.z * width + c.x).filter((k) => !closed.has(k));
    for (const cell of slots.doorway) {
      if (taken.has(cell.z * width + cell.x)) continue;
      const r = lockedIn(level, objects, cell);
      if (!r || !walkable.length || !walkable.every((k) => r.inside.has(k))) continue; // another way in
      if ([...r.inside].some((k) => level.cells.roomId[k] !== room && isRoom(level, level.cells.roomId[k]))) continue; // leads on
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
