// The furnishing placer: puts a set of furniture in one room by role (along walls, in corners, around or
// beside another piece, hung on a wall, under a table), spread out, keeping entrances and paths clear.
// The same seed and items give the same layout. Works on cells, so rooms can be any shape. Pure.
import type { CellRef, Facing, Level } from "../model/types";
import type { Occupancy } from "./occupancy";
import { FACING_STEP, isOpen, roomSlots, seededRng, type RoomSlots } from "./slots";

export type Where = "wall" | "corner" | "center" | "open" | "around" | "beside" | "hang" | "under";
export interface PlaceItem { key: string; count: number; where: Where; anchors?: string[]; awayFromDoor?: boolean; row?: boolean; blocks: boolean; /** Lies on the floor layer wherever it goes (a rug or bedroll): its cell must be free of other floor pieces too. */ flat?: boolean; /** Where its first copies already are: they stay there while those spots are still good. */ at?: readonly PlacedSpot[] }
export interface PlacedSpot extends CellRef { facing: Facing }
export interface PlaceResult { spots: Map<string, PlacedSpot[]>; unplaced: { key: string; missing: number; reason: string }[] }

const inRoom = (level: Level, roomId: number, x: number, z: number) =>
  isOpen(level, x, z) && level.cells.roomId[z * level.width + x] === roomId;

/** The room's open cells in reading order. The functions below take them so that a run of checks scans the level once. */
function cellsOf(level: Level, roomId: number): CellRef[] {
  const out: CellRef[] = [];
  for (let z = 0; z < level.height; z++) for (let x = 0; x < level.width; x++) if (inRoom(level, roomId, x, z)) out.push({ x, z });
  return out;
}

/** Open cells of the room next to an open cell of another room: where one walks in. */
export function entranceCells(level: Level, roomId: number, cells: readonly CellRef[] = cellsOf(level, roomId)): CellRef[] {
  return cells.filter(({ x, z }) => FACING_STEP.some((s) => isOpen(level, x + s.x, z + s.z) && !inRoom(level, roomId, x + s.x, z + s.z)));
}

/** Mark everything reachable (4-way) from `start` through the room's unblocked cells. */
function flood(level: Level, roomId: number, blocked: ReadonlySet<number>, start: CellRef, seen: Set<number>): void {
  const w = level.width;
  const stack = [start];
  seen.add(start.z * w + start.x);
  while (stack.length) {
    const c = stack.pop()!;
    for (const s of FACING_STEP) {
      const x = c.x + s.x, z = c.z + s.z, k = z * w + x;
      if (!inRoom(level, roomId, x, z) || blocked.has(k) || seen.has(k)) continue;
      seen.add(k);
      stack.push({ x, z });
    }
  }
}

/** Can every unblocked room cell be reached from the first entrance, with no entrance blocked? */
export function roomStaysOpen(level: Level, roomId: number, blocked: ReadonlySet<number>, cells: readonly CellRef[] = cellsOf(level, roomId)): boolean {
  const free = cells.filter((c) => !blocked.has(c.z * level.width + c.x));
  if (!free.length) return false;
  const entrances = entranceCells(level, roomId, cells);
  if (entrances.some((c) => blocked.has(c.z * level.width + c.x))) return false;
  const seen = new Set<number>();
  flood(level, roomId, blocked, entrances[0] ?? free[0], seen);
  return seen.size === free.length;
}

/** The number of separate unblocked areas in the room. */
function regions(level: Level, roomId: number, blocked: ReadonlySet<number>, cells: readonly CellRef[] = cellsOf(level, roomId)): number {
  const seen = new Set<number>();
  let n = 0;
  for (const c of cells) {
    if (blocked.has(c.z * level.width + c.x) || seen.has(c.z * level.width + c.x)) continue;
    n++;
    flood(level, roomId, blocked, c, seen);
  }
  return n;
}

/** May a blocking piece go on this cell: not an entrance, and it doesn't cut off any more of the room than now? */
export function keepsWayClear(level: Level, roomId: number, blocked: ReadonlySet<number>, c: CellRef): boolean {
  if (entranceCells(level, roomId).some((e) => e.x === c.x && e.z === c.z)) return false;
  const after = new Set(blocked).add(c.z * level.width + c.x);
  if (roomStaysOpen(level, roomId, blocked)) return roomStaysOpen(level, roomId, after);
  return regions(level, roomId, after) <= regions(level, roomId, blocked);
}

/** A small integer hash (FNV-1a), so each copy's jitter for a cell doesn't depend on the other items. */
function hash(seed: number, key: string, copy: number, cell: number): number {
  let h = 0x811c9dc5;
  const mix = (v: number) => { h = Math.imul(h ^ v, 0x01000193) >>> 0; };
  mix(seed >>> 0);
  for (let i = 0; i < key.length; i++) mix(key.charCodeAt(i));
  mix(copy);
  mix(cell);
  return h;
}

/** The given order, except that an item comes after every item it names in `anchors` (cycles: given order). */
function inAnchorOrder(items: readonly PlaceItem[]): PlaceItem[] {
  const rest = [...items];
  const out: PlaceItem[] = [];
  while (rest.length) {
    const i = rest.findIndex((it) => !rest.some((other) => other !== it && it.anchors?.includes(other.key)));
    out.push(...rest.splice(Math.max(0, i), 1));
  }
  return out;
}

const manhattan = (a: CellRef, b: CellRef) => Math.abs(a.x - b.x) + Math.abs(a.z - b.z);
const nearest = (c: CellRef, list: readonly CellRef[], none: number) => list.reduce((m, o) => Math.min(m, manhattan(c, o)), list.length ? Infinity : none);

/** The facing that looks from `from` towards `to` (diagonals look north or south). */
function facingTowards(from: CellRef, to: CellRef): Facing {
  if (to.z !== from.z) return to.z < from.z ? 0 : 2;
  return to.x > from.x ? 1 : 3;
}

/** Cells in the same straight line along the wall both slots face away from. */
const sameWall = (a: PlacedSpot, b: PlacedSpot) => a.facing === b.facing && (a.facing % 2 === 0 ? a.z === b.z : a.x === b.x);

/** +4 two cells along the same wall from a placed copy, +3 right next to one. */
function rowScore(c: PlacedSpot, copies: readonly PlacedSpot[]): number {
  const gaps = copies.filter((o) => sameWall(c, o)).map((o) => manhattan(c, o));
  return gaps.includes(2) ? 4 : gaps.includes(1) ? 3 : 0;
}

interface Candidates { tiers: PlacedSpot[][]; where: Where; anchor?: { key: string; spots: PlacedSpot[] } }

/** Candidate spots for an item, best tier first. `where` is what it behaves as (no placed anchor changes it). */
function candidates(slots: RoomSlots, item: PlaceItem, spots: ReadonlyMap<string, PlacedSpot[]>, solid: ReadonlySet<number>, width: number): Candidates {
  const key = (c: CellRef) => c.z * width + c.x;
  const floor = new Map(slots.floor.map((c) => [key(c), c]));
  const wallFacing = new Map<number, Facing>();
  for (const s of slots.wall) if (!wallFacing.has(key(s))) wallFacing.set(key(s), s.facing);
  const facing2 = (c: CellRef): PlacedSpot => ({ x: c.x, z: c.z, facing: 2 });
  const anchorKey = item.anchors?.find((k) => spots.get(k)?.length);
  const anchor = anchorKey === undefined ? undefined : { key: anchorKey, spots: spots.get(anchorKey)! };
  const neighbours = (a: CellRef, offsets: readonly CellRef[]) =>
    offsets.map((o) => floor.get(key({ x: a.x + o.x, z: a.z + o.z }))).filter((c): c is CellRef => !!c && manhattan(c, a) <= 2);
  const DIAGONALS = [{ x: 1, z: -1 }, { x: 1, z: 1 }, { x: -1, z: 1 }, { x: -1, z: -1 }];

  let where = item.where;
  if (!anchor && (where === "around" || where === "beside")) where = "wall";

  if (anchor && where === "around") {
    const tier = (offsets: readonly CellRef[]) =>
      anchor.spots.flatMap((a) => neighbours(a, offsets).map((c) => ({ x: c.x, z: c.z, facing: facingTowards(c, a) })));
    return { tiers: [tier(FACING_STEP), tier(DIAGONALS)], where, anchor };
  }
  if (anchor && where === "beside") {
    const near = slots.floor.filter((c) => anchor.spots.some((a) => Math.max(Math.abs(c.x - a.x), Math.abs(c.z - a.z)) <= 2));
    return {
      tiers: [
        near.filter((c) => wallFacing.has(key(c))).map((c) => ({ x: c.x, z: c.z, facing: wallFacing.get(key(c))! })),
        near.filter((c) => !wallFacing.has(key(c))).map(facing2),
      ],
      where, anchor,
    };
  }
  if (where === "under") {
    if (!anchor) return { tiers: [slots.floor.map(facing2)], where };
    const own = anchor.spots.map(facing2).filter((c) => floor.has(key(c)));
    const next = anchor.spots.flatMap((a) => neighbours(a, FACING_STEP).map(facing2));
    return { tiers: [own, next], where, anchor };
  }
  if (where === "wall") return { tiers: [slots.wall], where };
  if (where === "hang") return { tiers: [slots.wall.filter((s) => !solid.has(key(s))), slots.wall.filter((s) => solid.has(key(s)))], where };
  if (where === "corner") return { tiers: [slots.corner.map((c) => ({ x: c.x, z: c.z, facing: wallFacing.get(key(c)) ?? 2 }))], where };
  const inner = slots.floor.filter((c) => !wallFacing.has(key(c)));
  return { tiers: [(where === "open" && inner.length ? inner : slots.floor).map(facing2)], where };
}

export function placeItems(level: Level, roomId: number, items: readonly PlaceItem[], seed: number, occ: Occupancy): PlaceResult {
  const width = level.width;
  const key = (c: CellRef) => c.z * width + c.x;
  const solid = new Set(occ.solid);
  const floor = new Set(occ.floor);
  const wall = new Set(occ.wall);
  const blocked = new Set(occ.blocked);
  const slots = roomSlots(level, roomId);
  const entrances = entranceCells(level, roomId, slots.floor);
  const entranceKeys = new Set(entrances.map(key));
  const middle = { x: 0, z: 0 };
  for (const c of slots.floor) { middle.x += c.x / slots.floor.length; middle.z += c.z / slots.floor.length; }

  const spots = new Map<string, PlacedSpot[]>();
  const all: PlacedSpot[] = [];
  const unplaced: PlaceResult["unplaced"] = [];

  /** Has the cell an orthogonal neighbour to reach it from? */
  const reachable = (c: CellRef, filled: ReadonlySet<number>) =>
    FACING_STEP.some((s) => inRoom(level, roomId, c.x + s.x, c.z + s.z) && !filled.has(key({ x: c.x + s.x, z: c.z + s.z })));

  /** A test for blocking cells against the room as it is now. Seats may wall in the piece they sit around. */
  const blockingRules = (enclosable: ReadonlySet<number>) => {
    const wasOpen = roomStaysOpen(level, roomId, blocked, slots.floor);
    const before = wasOpen ? 1 : regions(level, roomId, blocked, slots.floor);
    return (c: CellRef) => {
      if (entranceKeys.has(key(c))) return false;
      const after = new Set(blocked).add(key(c));
      if (!reachable(c, after)) return false;
      // Neighbouring pieces that could be reached must stay so.
      for (const s of FACING_STEP) {
        const n = { x: c.x + s.x, z: c.z + s.z };
        if (inRoom(level, roomId, n.x, n.z) && blocked.has(key(n)) && !enclosable.has(key(n)) && reachable(n, blocked) && !reachable(n, after)) return false;
      }
      return wasOpen ? roomStaysOpen(level, roomId, after, slots.floor) : regions(level, roomId, after, slots.floor) <= before;
    };
  };

  const take = (item: PlaceItem, where: Where, spot: PlacedSpot, blocking: boolean) => {
    spots.set(item.key, [...(spots.get(item.key) ?? []), spot]);
    all.push(spot);
    if (where === "hang") wall.add(`${key(spot)}:${spot.facing}`);
    else if (where === "under") floor.add(key(spot));
    else {
      solid.add(key(spot));
      if (item.flat) floor.add(key(spot));
    }
    if (blocking) blocked.add(key(spot));
  };
  const isFree = (item: PlaceItem, where: Where, c: PlacedSpot) =>
    where === "hang" ? !wall.has(`${key(c)}:${c.facing}`) : where === "under" ? !floor.has(key(c)) : !solid.has(key(c)) && !(item.flat && floor.has(key(c)));

  // Pieces that already have a place keep it. Together they are fine if the room stays open; if it doesn't
  // (the map changed), each one has to pass by itself.
  const ordered = inAnchorOrder(items);
  const blocksAt = (item: PlaceItem) => item.blocks && item.where !== "hang" && item.where !== "under";
  const inPlace = (item: PlaceItem, c: PlacedSpot) =>
    inRoom(level, roomId, c.x, c.z) && (item.where !== "hang" || slots.wall.some((s) => s.x === c.x && s.z === c.z && s.facing === c.facing));
  const together = new Set(blocked);
  for (const item of ordered) if (blocksAt(item)) for (const c of item.at?.slice(0, item.count) ?? []) if (inPlace(item, c)) together.add(key(c));
  const allFine = !entrances.some((c) => together.has(key(c)) && !blocked.has(key(c)))
    && (roomStaysOpen(level, roomId, together, slots.floor) || regions(level, roomId, together, slots.floor) <= regions(level, roomId, blocked, slots.floor));
  for (const item of ordered) {
    for (const c of item.at?.slice(0, item.count) ?? []) {
      if (!inPlace(item, c) || !isFree(item, item.where, c)) continue;
      if (blocksAt(item) && !allFine && !blockingRules(new Set())(c)) continue;
      take(item, item.where, { x: c.x, z: c.z, facing: c.facing }, blocksAt(item));
    }
  }

  for (const item of ordered) {
    if (!spots.has(item.key)) spots.set(item.key, []);
    for (let n = spots.get(item.key)!.length; n < item.count; n++) {
      const placed = spots.get(item.key)!;
      const { tiers, where, anchor } = candidates(slots, item, spots, solid, width);
      const copy = placed.length;
      const free = (c: PlacedSpot) => isFree(item, where, c);
      const score = (c: PlacedSpot) => {
        let v = seededRng(hash(seed, item.key, copy, key(c)))() * 1.5;
        if ((where === "around" || where === "beside") && anchor!.spots.some((a) => manhattan(a, c) === 1)) v += 3;
        if (where === "around" && anchor!.spots.some((a) => placed.some((p) => p.x === 2 * a.x - c.x && p.z === 2 * a.z - c.z))) v += 2;
        if (item.awayFromDoor) v += Math.min(nearest(c, entrances, 6), 6) * 0.5;
        if (item.row && copy > 0) v += rowScore(c, placed);
        else if (where !== "around" && where !== "beside" && where !== "under") v += Math.min(nearest(c, all, 5), 5) * 0.6;
        if (where === "center") v -= Math.hypot(c.x - middle.x, c.z - middle.z);
        return v;
      };
      const ranked = tiers.flatMap((tier) =>
        tier.filter(free)
          .map((c) => ({ c, v: score(c) }))
          .sort((a, b) => b.v - a.v || a.c.z - b.c.z || a.c.x - b.c.x || a.c.facing - b.c.facing)
          .map((e) => e.c));
      const blocking = item.blocks && where !== "hang" && where !== "under";
      const pick = blocking && ranked.length
        ? ranked.find(blockingRules(new Set(where === "around" ? anchor!.spots.map(key) : [])))
        : ranked[0];
      if (!pick) {
        const reason = ranked.length ? "would block the way through"
          : anchor ? `no room beside the ${anchor.key}`
          : where === "wall" || where === "corner" || where === "hang" ? "no free wall" : "no free floor";
        unplaced.push({ key: item.key, missing: item.count - n, reason });
        break;
      }
      take(item, where, { x: pick.x, z: pick.z, facing: pick.facing }, blocking);
    }
  }
  return { spots, unplaced };
}
