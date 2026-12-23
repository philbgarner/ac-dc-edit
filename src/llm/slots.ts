// Room slots for LLM placements: per-room candidate cells for each hint (center, corner, wall, doorway,
// floor), the taken cells, hint parsing and free-cell picking with a seeded rng. The model never sees cells:
// it names a room and a hint, and code picks the cell here. Pure.
import type { CellRef, Facing, Level } from "../model/types";

export type HintKind = "center" | "corner" | "wall" | "doorway" | "floor";
export const HINT_KINDS: readonly HintKind[] = ["center", "corner", "wall", "doorway", "floor"];
export interface WallSlot extends CellRef { facing: Facing }
export interface RoomSlots { roomId: number; floor: CellRef[]; center: CellRef[]; corner: CellRef[]; wall: WallSlot[]; doorway: CellRef[] }
export interface Hint { kind: HintKind; near?: string }

/** Index = Facing: 0 north (0,-1), 1 east (1,0), 2 south (0,1), 3 west (-1,0). */
export const FACING_STEP: readonly { x: number; z: number }[] = [{ x: 0, z: -1 }, { x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }];

/** mulberry32 over `seed >>> 0`: numbers in [0, 1). */
export function seededRng(seed: number): () => number {
  let a = (Number.isFinite(seed) ? seed : 0) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const inBounds = (level: Level, x: number, z: number) => x >= 0 && z >= 0 && x < level.width && z < level.height;

/** In bounds and not solid. */
export function isOpen(level: Level, x: number, z: number): boolean {
  return inBounds(level, x, z) && level.cells.solid[z * level.width + x] === 0;
}

/** Solid or out of bounds. */
const isSolid = (level: Level, x: number, z: number) => !isOpen(level, x, z);

/** The two open cells either side of a one-wide gap at (x, z), or null when it isn't one. */
function gapSides(level: Level, x: number, z: number): [CellRef, CellRef] | null {
  const n = isSolid(level, x, z - 1), s = isSolid(level, x, z + 1), e = isSolid(level, x + 1, z), w = isSolid(level, x - 1, z);
  if (n && s && !e && !w) return [{ x: x - 1, z }, { x: x + 1, z }];
  if (e && w && !n && !s) return [{ x, z: z - 1 }, { x, z: z + 1 }];
  return null;
}

/** The open one-wide gaps `accept` takes, given the gap's room and the rooms either side. */
function gaps(level: Level, accept: (own: number, sides: [number, number]) => boolean): CellRef[] {
  const out: CellRef[] = [];
  const { width, height } = level;
  const rid = level.cells.roomId;
  for (let z = 0; z < height; z++) {
    for (let x = 0; x < width; x++) {
      if (!isOpen(level, x, z)) continue;
      const sides = gapSides(level, x, z);
      if (sides && accept(rid[z * width + x], [rid[sides[0].z * width + sides[0].x], rid[sides[1].z * width + sides[1].x]])) out.push({ x, z });
    }
  }
  return out;
}

/** Open cells (any room) that are a one-wide gap whose open side touches room `roomId`, without being in it. */
const doorwayCells = (level: Level, roomId: number): CellRef[] => gaps(level, (own, sides) => own !== roomId && sides.includes(roomId));

/** Every doorway cell of every room on the level, as `z * width + x`. */
export const allDoorwayIndices = (level: Level): Set<number> =>
  new Set(gaps(level, (own, sides) => sides.some((r) => r !== own)).map((c) => c.z * level.width + c.x));

/** The wall-mount slots on these cells, in the order given (none on a doorway cell). */
export function wallSlotsAt(level: Level, cells: readonly CellRef[]): WallSlot[] {
  const doorways = allDoorwayIndices(level);
  const wall: WallSlot[] = [];
  for (const c of cells) {
    if (doorways.has(c.z * level.width + c.x)) continue;
    for (let d = 0; d < 4; d++) {
      if (isSolid(level, c.x + FACING_STEP[d].x, c.z + FACING_STEP[d].z)) wall.push({ x: c.x, z: c.z, facing: ((d + 2) % 4) as Facing });
    }
  }
  return wall;
}

export function roomSlots(level: Level, roomId: number): RoomSlots {
  const { width, height } = level;
  const floor: CellRef[] = [];
  for (let z = 0; z < height; z++)
    for (let x = 0; x < width; x++)
      if (isOpen(level, x, z) && level.cells.roomId[z * width + x] === roomId) floor.push({ x, z });

  let cx = 0, cz = 0;
  for (const c of floor) { cx += c.x; cz += c.z; }
  if (floor.length) { cx /= floor.length; cz /= floor.length; }
  const d2 = (c: CellRef) => (c.x - cx) ** 2 + (c.z - cz) ** 2;
  const center = [...floor].sort((a, b) => d2(a) - d2(b) || a.z - b.z || a.x - b.x);

  const solidDir = (c: CellRef, d: number) => isSolid(level, c.x + FACING_STEP[d].x, c.z + FACING_STEP[d].z);
  const corner = floor.filter((c) => [0, 1, 2, 3].some((d) => solidDir(c, d) && solidDir(c, (d + 1) % 4)));

  return { roomId, floor, center, corner, wall: wallSlotsAt(level, floor), doorway: doorwayCells(level, roomId) };
}

/** `z * width + x` of every object's cell, its area cells and its `to` cell. */
export function takenCells(level: Level): Set<number> {
  const out = new Set<number>();
  const add = (c: CellRef) => { if (inBounds(level, c.x, c.z)) out.add(c.z * level.width + c.x); };
  for (const o of level.objects) {
    add(o);
    for (const c of o.area ?? []) add(c);
    if (o.to) add(o.to);
  }
  return out;
}

export function parseHint(hint: unknown): Hint | null {
  if (typeof hint !== "string") return null;
  if ((HINT_KINDS as readonly string[]).includes(hint)) return { kind: hint as HintKind };
  const m = /^near:(.+)$/.exec(hint);
  return m ? { kind: "floor", near: m[1] } : null;
}

/** The cell a hint steers towards: the named object's cell for `near`, else the first slot of the kind. */
export function hintPoint(level: Level, slots: RoomSlots, hint: Hint): CellRef | null {
  if (hint.near !== undefined) {
    const o = level.objects.find((ob) => ob.id === hint.near);
    return o ? { x: o.x, z: o.z } : null;
  }
  const first = (list: readonly CellRef[]) => (list.length ? { x: list[0].x, z: list[0].z } : null);
  switch (hint.kind) {
    case "center": return first(slots.center);
    case "corner": return first(slots.corner);
    case "wall": return first(slots.wall);
    case "doorway": return first(slots.doorway);
    default: return null;
  }
}

/** Sort cells by squared distance to a point, ties by z then x (a new array). */
export function sortByPoint<T extends CellRef>(cands: readonly T[], point: CellRef): T[] {
  const d2 = (c: CellRef) => (c.x - point.x) ** 2 + (c.z - point.z) ** 2;
  return [...cands].sort((a, b) => d2(a) - d2(b) || a.z - b.z || a.x - b.x);
}

/** The free candidate nearest the point, or (no point) one of the first three free ones at random; null if none is free. */
export function pickFree<T extends CellRef>(cands: readonly T[], point: CellRef | null, taken: ReadonlySet<number>, width: number, rng: () => number): T | null {
  const free = cands.filter((c) => !taken.has(c.z * width + c.x));
  if (free.length === 0) return null;
  if (point) return sortByPoint(free, point)[0];
  return free[Math.floor(rng() * Math.min(3, free.length))];
}
