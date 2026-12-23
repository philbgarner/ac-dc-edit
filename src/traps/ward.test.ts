/** Pure warding glyph rules. */
import { describe, expect, it } from "vitest";
import type { CellRef, PlacedObject } from "../model/types";
import { ignoresWards, isWard, isWardedCell, wardExitDistance, wardHolds, wardShields } from "./ward";

const ward = (id: string, x: number, z: number, area?: CellRef[]): PlacedObject =>
  ({ id, kind: "trap", trapType: "ward", x, z, props: {}, ...(area ? { area } : {}) });
const all = () => true;

describe("isWard", () => {
  it("is true only for ward traps", () => {
    expect(isWard({ kind: "trap", trapType: "ward" })).toBe(true);
    expect(isWard({ kind: "trap", trapType: "glyph" })).toBe(false);
    expect(isWard({ kind: "monster", trapType: "ward" })).toBe(false);
  });
});

describe("ignoresWards", () => {
  it("is true only for a real true", () => {
    expect(ignoresWards({ props: {} })).toBe(false);
    expect(ignoresWards({ props: { ignoresWards: false } })).toBe(false);
    expect(ignoresWards({ props: { ignoresWards: true } })).toBe(true);
    expect(ignoresWards({ props: { ignoresWards: "true" } })).toBe(false);
  });
});

describe("isWardedCell", () => {
  const w = ward("w", 2, 2, [{ x: 3, z: 2 }, { x: 3, z: 3 }]);
  it("covers the ward's own cell and its area", () => {
    expect(isWardedCell([w], all, { x: 2, z: 2 })).toBe(true);
    expect(isWardedCell([w], all, { x: 3, z: 3 })).toBe(true);
  });
  it("does not cover a cell outside", () => {
    expect(isWardedCell([w], all, { x: 2, z: 3 })).toBe(false);
  });
  it("ignores a disabled ward", () => {
    expect(isWardedCell([w], () => false, { x: 2, z: 2 })).toBe(false);
  });
  it("is warded while one of two overlapping wards is enabled", () => {
    const v = ward("v", 3, 3);
    expect(isWardedCell([w, v], (id) => id === "v", { x: 3, z: 3 })).toBe(true);
    expect(isWardedCell([w, v], (id) => id === "v", { x: 2, z: 2 })).toBe(false);
    expect(isWardedCell([w, v], (id) => id === "w", { x: 3, z: 3 })).toBe(true);
  });
});

describe("wardHolds and wardShields", () => {
  it("holds only a monster that is neither charmed nor ignoring wards", () => {
    expect(wardHolds({ charmed: false, ignoresWards: false })).toBe(true);
    expect(wardHolds({ charmed: true, ignoresWards: false })).toBe(false);
    expect(wardHolds({ charmed: false, ignoresWards: true })).toBe(false);
    expect(wardHolds({ charmed: true, ignoresWards: true })).toBe(false);
  });
  it("shields only a warded party from a monster that does not ignore wards", () => {
    expect(wardShields(true, false)).toBe(true);
    expect(wardShields(true, true)).toBe(false);
    expect(wardShields(false, false)).toBe(false);
    expect(wardShields(false, true)).toBe(false);
  });
});

describe("wardExitDistance", () => {
  // A 3x3 ward at (1..3, 1..3) inside an open 5x5 grid.
  const in3x3 = (c: CellRef) => c.x >= 1 && c.x <= 3 && c.z >= 1 && c.z <= 3;
  const open5 = (c: CellRef) => c.x >= 0 && c.z >= 0 && c.x < 5 && c.z < 5;
  it("is 0 on an unwarded cell", () => {
    expect(wardExitDistance({ x: 0, z: 0 }, in3x3, open5)).toBe(0);
  });
  it("is 1 at the edge of a 3x3 and 2 at its centre", () => {
    expect(wardExitDistance({ x: 1, z: 2 }, in3x3, open5)).toBe(1);
    expect(wardExitDistance({ x: 3, z: 3 }, in3x3, open5)).toBe(1);
    expect(wardExitDistance({ x: 2, z: 2 }, in3x3, open5)).toBe(2);
  });
  it("is Infinity when the ward is fully enclosed", () => {
    expect(wardExitDistance({ x: 2, z: 2 }, in3x3, in3x3)).toBe(Infinity);
  });
});
