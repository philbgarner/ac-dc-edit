// What the party can reach on a level with its locked doors closed: the floods behind the generated key and door and
// the plate or lever of a portcullis. Cells are `z * width + x`. Pure.
import type { CellRef, Level, Link, PlacedObject } from "../model/types";
import { occupancyOf } from "./occupancy";
import { allDoorwayIndices, isOpen, roomSlots } from "./slots";

const STEPS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

/** A room rather than a corridor: by the graph, or on a level without one by the room's type. */
const isRoom = (level: Level, id: number): boolean =>
  level.graph
    ? level.graph.rooms.some((n) => n.id === id && n.kind === "room")
    : Object.prototype.hasOwnProperty.call(level.rooms, id) && level.rooms[id].type !== "corridor";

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

/**
 * Where the party comes in: the player start, else a free cell in the middle of the graph's start room, else the first
 * stairs (a level entered from another one) or a free cell beside them.
 */
export function levelOrigin(level: Level): CellRef | null {
  const start = level.objects.find((o) => o.kind === "playerStart");
  if (start) return { x: start.x, z: start.z };
  const closed = closedCells(level, level.objects);
  const free = (c: CellRef) => isOpen(level, c.x, c.z) && !closed.has(c.z * level.width + c.x);
  const c = level.graph && roomSlots(level, level.graph.startRoomId).center.find(free);
  if (c) return { x: c.x, z: c.z };
  for (const s of level.objects) {
    if (s.kind !== "stairs") continue;
    const at = [{ x: s.x, z: s.z }, ...STEPS.map(([dx, dz]) => ({ x: s.x + dx, z: s.z + dz }))].find(free);
    if (at) return at;
  }
  return null;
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

/**
 * The one room among the `inside` cells when all of its walkable cells are in them, else null (no room, more than one,
 * or only part of one).
 */
export function sealedRoom(level: Level, closed: ReadonlySet<number>, inside: ReadonlySet<number>): number | null {
  const { roomId, solid } = level.cells;
  const ids = new Set<number>();
  for (const k of inside) if (isRoom(level, roomId[k])) ids.add(roomId[k]);
  if (ids.size !== 1) return null;
  const [id] = ids;
  let walkable = 0;
  for (let k = 0; k < level.width * level.height; k++) {
    if (roomId[k] !== id || solid[k] !== 0 || closed.has(k)) continue;
    if (!inside.has(k)) return null;
    walkable++;
  }
  return walkable ? id : null;
}

/** Step counts from `from` to every cell reached in four directions over open cells not in `blocked`, nearest first. */
export function walkSteps(level: Level, from: CellRef, blocked: ReadonlySet<number>): Map<number, number> {
  const { width } = level;
  const steps = new Map<number, number>([[from.z * width + from.x, 0]]);
  const queue: CellRef[] = [from];
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i];
    const next = steps.get(c.z * width + c.x)! + 1;
    for (const [dx, dz] of STEPS) {
      const x = c.x + dx, z = c.z + dz, k = z * width + x;
      if (!isOpen(level, x, z) || blocked.has(k) || steps.has(k)) continue;
      steps.set(k, next);
      queue.push({ x, z });
    }
  }
  return steps;
}

/**
 * Where a plate or lever for a locked door on `door` can go: cells reached without that door, not taken, not a doorway
 * and at least 2 from it in x or z. Nearest by walking first, ties by z then x.
 */
export function controlSpots(level: Level, objects: readonly PlacedObject[], door: CellRef, taken: ReadonlySet<number>): CellRef[] {
  const r = lockedIn(level, objects, door);
  if (!r) return [];
  const { width } = level;
  const doorways = allDoorwayIndices(level);
  const spots: { x: number; z: number; k: number; n: number }[] = [];
  for (const [k, n] of walkSteps(level, door, occupancyOf({ ...level, objects: [...objects] }).blocked)) {
    const x = k % width, z = Math.floor(k / width);
    if (!r.outside.has(k) || taken.has(k) || doorways.has(k)) continue;
    if (Math.max(Math.abs(x - door.x), Math.abs(z - door.z)) >= 2) spots.push({ x, z, k, n });
  }
  return spots.sort((a, b) => a.n - b.n || a.k - b.k).map(({ x, z }) => ({ x, z }));
}

/** Is every control linked to `door` reached without passing it? True when nothing links to it. */
export function controlsReachable(level: Level, objects: readonly PlacedObject[], door: PlacedObject, links: readonly Link[]): boolean {
  const from = new Set(links.filter((l) => l.to === door.id).map((l) => l.from));
  if (!from.size) return true;
  const r = lockedIn(level, objects, door);
  return !!r && objects.every((o) => !from.has(o.id) || r.outside.has(o.z * level.width + o.x));
}
