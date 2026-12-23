import { describe, expect, it } from "vitest";
import { mountWall } from "../traps/target";
import type { PlacedObject } from "../model/types";
import { FACING_STEP, hintPoint, isOpen, parseHint, pickFree, roomSlots, seededRng, takenCells } from "./slots";
import { twoRoomLevel } from "./testLevel";

const xz = (cs: readonly { x: number; z: number }[]) => cs.map((c) => `${c.x},${c.z}`);

describe("roomSlots", () => {
  const level = twoRoomLevel();
  const s = roomSlots(level, 1);

  it("lists the floor row-major", () => {
    expect(s.floor).toHaveLength(15);
    expect(xz(s.floor.slice(0, 4))).toEqual(["1,1", "2,1", "3,1", "1,2"]);
  });

  it("sorts the centre by distance to the centroid, ties by z then x", () => {
    expect(xz(s.center.slice(0, 5))).toEqual(["2,3", "2,2", "1,3", "3,3", "2,4"]);
    expect(s.center).toHaveLength(15);
  });

  it("finds the four corners", () => {
    expect(xz(s.corner)).toEqual(["1,1", "3,1", "1,5", "3,5"]);
  });

  it("gives wall slots facing into the room, mounted on the solid side", () => {
    const at11 = s.wall.filter((w) => w.x === 1 && w.z === 1);
    expect(at11.map((w) => w.facing)).toEqual([2, 1]); // north wall faces south, west wall faces east
    for (const w of s.wall) {
      const o: PlacedObject = { id: "w", kind: "trap", x: w.x, z: w.z, facing: w.facing, props: {} };
      const d = mountWall(o);
      expect(isOpen(level, w.x + FACING_STEP[d].x, w.z + FACING_STEP[d].z)).toBe(false);
      expect(isOpen(level, w.x + FACING_STEP[w.facing].x, w.z + FACING_STEP[w.facing].z)).toBe(true);
    }
    // (3,3) has the corridor to its east, so no east wall slot.
    expect(s.wall.some((w) => w.x === 3 && w.z === 3)).toBe(false);
  });

  it("finds the corridor mouth as a doorway of both rooms", () => {
    expect(xz(s.doorway)).toEqual(["4,3"]);
    expect(xz(roomSlots(level, 2).doorway)).toEqual(["4,3"]);
  });

  it("finds no doorway with a two-wide corridor", () => {
    const wide = twoRoomLevel({ wide: true });
    expect(roomSlots(wide, 1).doorway).toEqual([]);
  });
});

describe("takenCells", () => {
  it("covers object cells, area cells and to cells", () => {
    const level = twoRoomLevel();
    level.objects.push({ id: "a", kind: "trap", x: 1, z: 1, area: [{ x: 2, z: 1 }], to: { x: 3, z: 1 }, props: {} });
    expect([...takenCells(level)].sort((a, b) => a - b)).toEqual([10, 11, 12]);
  });
});

describe("parseHint", () => {
  it("parses each kind, near:id and junk", () => {
    for (const k of ["center", "corner", "wall", "doorway", "floor"]) expect(parseHint(k)).toEqual({ kind: k });
    expect(parseHint("near:obj_1")).toEqual({ kind: "floor", near: "obj_1" });
    expect(parseHint("near:")).toBeNull();
    expect(parseHint("ceiling")).toBeNull();
    expect(parseHint(3)).toBeNull();
    expect(parseHint(null)).toBeNull();
  });
});

describe("hintPoint", () => {
  const level = twoRoomLevel();
  level.objects.push({ id: "statue", kind: "decoration", x: 3, z: 5, props: {} });
  const s = roomSlots(level, 1);
  it("gives the first slot of a kind, an object's cell for near, null for floor or a missing object", () => {
    expect(hintPoint(level, s, { kind: "center" })).toEqual({ x: 2, z: 3 });
    expect(hintPoint(level, s, { kind: "corner" })).toEqual({ x: 1, z: 1 });
    expect(hintPoint(level, s, { kind: "doorway" })).toEqual({ x: 4, z: 3 });
    expect(hintPoint(level, s, { kind: "floor" })).toBeNull();
    expect(hintPoint(level, s, { kind: "floor", near: "statue" })).toEqual({ x: 3, z: 5 });
    expect(hintPoint(level, s, { kind: "floor", near: "gone" })).toBeNull();
  });
});

describe("pickFree", () => {
  const cands = [{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 2, z: 0 }, { x: 3, z: 0 }];
  it("takes the free cell nearest a point", () => {
    expect(pickFree(cands, { x: 3, z: 0 }, new Set([3]), 9, () => 0)).toEqual({ x: 2, z: 0 });
  });
  it("takes one of the first three free cells without a point (seeded)", () => {
    const a = pickFree(cands, null, new Set(), 9, seededRng(5));
    const b = pickFree(cands, null, new Set(), 9, seededRng(5));
    expect(a).toEqual(b);
    expect(cands.slice(0, 3)).toContainEqual(a);
    expect(pickFree(cands, null, new Set(), 9, () => 0.99)).toEqual({ x: 2, z: 0 });
  });
  it("gives null when all are taken", () => {
    expect(pickFree(cands, null, new Set([0, 1, 2, 3]), 9, () => 0)).toBeNull();
  });
});

describe("seededRng", () => {
  it("is deterministic and in [0, 1)", () => {
    const a = seededRng(42), b = seededRng(42), c = seededRng(43);
    const xs = Array.from({ length: 20 }, () => a());
    expect(Array.from({ length: 20 }, () => b())).toEqual(xs);
    expect(Array.from({ length: 20 }, () => c())).not.toEqual(xs);
    for (const x of xs) expect(x >= 0 && x < 1).toBe(true);
  });
});
