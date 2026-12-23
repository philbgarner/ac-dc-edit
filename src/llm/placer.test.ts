import { describe, expect, it } from "vitest";
import { createLevel } from "../model/ops";
import type { Level } from "../model/types";
import { occupancyOf } from "./occupancy";
import { entranceCells, placeItems, roomStaysOpen, type PlaceItem, type PlacedSpot, type PlaceResult } from "./placer";
import { FACING_STEP, roomSlots } from "./slots";
import { twoRoomLevel } from "./testLevel";

/** A 9x7 room (cells 1..9 by 1..7) with one doorway in its west wall into a one-cell passage. */
function bigRoom(): Level {
  const l = createLevel("Big", 12, 9);
  const open = (x: number, z: number, room: number) => {
    l.cells.solid[z * 12 + x] = 0;
    l.cells.roomId[z * 12 + x] = room;
  };
  for (let z = 1; z <= 7; z++) for (let x = 2; x <= 10; x++) open(x, z, 1);
  open(1, 4, 2);
  return l;
}

const item = (key: string, over: Partial<PlaceItem> = {}): PlaceItem => ({ key, count: 1, where: "wall", blocks: true, ...over });
const run = (level: Level, items: PlaceItem[], seed: number) => placeItems(level, 1, items, seed, occupancyOf(level));
const spotsOf = (r: PlaceResult, key: string) => r.spots.get(key) ?? [];
const blockedBy = (level: Level, r: PlaceResult, items: PlaceItem[]) =>
  new Set(items.filter((i) => i.blocks && i.where !== "hang" && i.where !== "under").flatMap((i) => spotsOf(r, i.key)).map((s) => s.z * level.width + s.x));
const dist = (a: PlacedSpot, b: PlacedSpot) => Math.abs(a.x - b.x) + Math.abs(a.z - b.z);
const seeds = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

const TEN: PlaceItem[] = [
  item("bed", { count: 3, row: true }), item("chest", { where: "beside", anchors: ["bed"] }), item("table", { where: "center" }),
  item("chair", { count: 3, where: "around", anchors: ["table"] }), item("lamp", { count: 2, where: "corner" }),
];

describe("entranceCells and roomStaysOpen", () => {
  it("finds one-wide and wide openings", () => {
    expect(entranceCells(bigRoom(), 1)).toEqual([{ x: 2, z: 4 }]);
    expect(entranceCells(twoRoomLevel({ wide: true }), 1)).toEqual([{ x: 3, z: 2 }, { x: 3, z: 3 }]);
  });
  it("is false for a blocked entrance, a cut room and a full room", () => {
    const l = twoRoomLevel();
    expect(roomStaysOpen(l, 1, new Set())).toBe(true);
    expect(roomStaysOpen(l, 1, new Set([3 * 9 + 3]))).toBe(false);
    expect(roomStaysOpen(l, 1, new Set([2 * 9 + 1, 2 * 9 + 2, 2 * 9 + 3]))).toBe(false);
    expect(roomStaysOpen(l, 1, new Set(roomSlots(l, 1).floor.map((c) => c.z * 9 + c.x)))).toBe(false);
  });
});

describe("placeItems", () => {
  const levels: [string, () => Level][] = [["9x7", bigRoom], ["two rooms", twoRoomLevel]];

  it.each(levels)("%s: three wall items don't pile into one corner", (_, make) => {
    for (const seed of seeds(20)) {
      const spots = spotsOf(run(make(), [item("shelf", { count: 3 })], seed), "shelf");
      expect(spots).toHaveLength(3);
      for (let i = 0; i < 3; i++)
        for (let j = i + 1; j < 3; j++) expect(dist(spots[i], spots[j]) >= 2 || spots[i].facing !== spots[j].facing).toBe(true);
    }
  });

  it.each(levels)("%s: the seed changes the layout and repeats it", (_, make) => {
    const layout = (seed: number) => JSON.stringify(spotsOf(run(make(), [item("bed")], seed), "bed"));
    expect(new Set(seeds(20).map(layout)).size).toBeGreaterThanOrEqual(5);
    expect(layout(7)).toBe(layout(7));
  });

  it.each(levels)("%s: entrances stay clear and the room stays open", (_, make) => {
    const level = make();
    const doors = new Set(entranceCells(level, 1).map((c) => c.z * level.width + c.x));
    for (const seed of seeds(50)) {
      const blocked = blockedBy(level, run(level, TEN, seed), TEN);
      for (const k of blocked) expect(doors.has(k)).toBe(false);
      expect(roomStaysOpen(level, 1, blocked)).toBe(true);
    }
  });

  it("puts four seats around a table, adjacent and facing it", () => {
    const items = [item("chair", { count: 4, where: "around", anchors: ["table"] }), item("table", { where: "center" })];
    for (const seed of seeds(20)) {
      const r = run(bigRoom(), items, seed);
      const table = spotsOf(r, "table")[0];
      expect(spotsOf(r, "chair")).toHaveLength(4);
      for (const c of spotsOf(r, "chair")) {
        expect({ x: c.x + FACING_STEP[c.facing].x, z: c.z + FACING_STEP[c.facing].z }).toEqual({ x: table.x, z: table.z });
      }
    }
  });

  it("puts a row of beds on one wall and a chest within 2 cells", () => {
    for (const seed of seeds(20)) {
      const r = run(bigRoom(), [item("bed", { count: 3, row: true }), item("chest", { where: "beside", anchors: ["bed"] })], seed);
      const beds = spotsOf(r, "bed");
      expect(beds).toHaveLength(3);
      expect(new Set(beds.map((b) => b.facing)).size).toBe(1);
      expect(new Set(beds.map((b) => (b.facing % 2 === 0 ? b.z : b.x))).size).toBe(1);
      const chest = spotsOf(r, "chest")[0];
      expect(beds.some((b) => Math.max(Math.abs(b.x - chest.x), Math.abs(b.z - chest.z)) <= 2)).toBe(true);
    }
  });

  it("hangs on a wall of an occupied cell and lays a rug under its anchor", () => {
    const r = run(bigRoom(), [
      item("table", { where: "center" }), item("rug", { where: "under", anchors: ["table"], blocks: false }), item("banner", { count: 4, where: "hang", blocks: false }),
    ], 3);
    expect(spotsOf(r, "rug")[0]).toMatchObject({ x: spotsOf(r, "table")[0].x, z: spotsOf(r, "table")[0].z });
    expect(spotsOf(r, "banner")).toHaveLength(4);
    expect(r.unplaced).toEqual([]);
  });

  it("never splits a one-wide room", () => {
    const l = createLevel("Hall", 9, 3);
    for (let x = 1; x <= 7; x++) { l.cells.solid[9 + x] = 0; l.cells.roomId[9 + x] = 1; }
    for (const seed of seeds(20)) {
      const items = [item("crate", { count: 7 })];
      const r = run(l, items, seed);
      expect(roomStaysOpen(l, 1, blockedBy(l, r, items))).toBe(true);
      expect(r.unplaced).toEqual([{ key: "crate", missing: 7 - spotsOf(r, "crate").length, reason: "would block the way through" }]);
    }
  });

  it("reports a full room and doesn't mutate the occupancy", () => {
    const l = twoRoomLevel();
    const occ = occupancyOf(l);
    for (const c of roomSlots(l, 1).floor) occ.solid.add(c.z * 9 + c.x);
    const before = structuredClone(occ);
    const r = placeItems(l, 1, [item("bed", { count: 2 }), item("chair", { where: "around", anchors: ["bed"] }), item("rat", { where: "open", blocks: false })], 1, occ);
    expect(r.unplaced.map((u) => [u.key, u.missing, u.reason])).toEqual([["bed", 2, "no free wall"], ["chair", 1, "no free wall"], ["rat", 1, "no free floor"]]);
    const empty = occupancyOf(l);
    placeItems(l, 1, TEN, 1, empty);
    expect(occ).toEqual(before);
    expect(empty).toEqual(occupancyOf(l));
  });
});

describe("flat pieces", () => {
  it("never share a cell with another floor piece, and nothing solid lands on them", () => {
    const l = bigRoom();
    for (const seed of seeds(20)) {
      const items = [item("furs", { count: 2, blocks: false, flat: true }), item("rug", { where: "under", anchors: ["furs"], blocks: false }), item("chest", { count: 3 })];
      const r = run(l, items, seed);
      expect(spotsOf(r, "rug")).toHaveLength(1);
      const cells = items.flatMap((i) => spotsOf(r, i.key)).map((s) => `${s.x},${s.z}`);
      const floorCells = [...spotsOf(r, "furs"), ...spotsOf(r, "rug")].map((s) => `${s.x},${s.z}`);
      expect(new Set(floorCells).size).toBe(3);
      for (const c of spotsOf(r, "furs")) expect(cells.filter((k) => k === `${c.x},${c.z}`)).toHaveLength(1);
    }
  });
});
