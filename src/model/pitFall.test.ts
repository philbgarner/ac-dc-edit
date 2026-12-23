import { describe, expect, it } from "vitest";
import { createLevel } from "./ops";
import type { Level, PlacedObject } from "./types";
import { fallTarget, levelBelow, sunkenPitCells } from "./pitFall";

const open = (name: string, w = 6, h = 6): Level => {
  const lv = createLevel(name, w, h);
  lv.cells.solid.fill(0);
  return lv;
};
const pit = (id: string, x: number, z: number, props: Record<string, unknown> = {}, to?: { x: number; z: number }): PlacedObject => ({
  id, kind: "trap", trapType: "pit", x, z, ...(to ? { to, area: [] } : {}), props: { depth: 1, damage: "1d6", ...props },
});

describe("levelBelow", () => {
  const [a, b, c] = [open("A"), open("B"), open("C")];
  const levels = [a, b, c];
  it("is the next level in order", () => {
    expect(levelBelow(levels, a.id)).toBe(b);
    expect(levelBelow(levels, b.id)).toBe(c);
  });
  it("is null on the last level and for an unknown level", () => {
    expect(levelBelow(levels, c.id)).toBeNull();
    expect(levelBelow(levels, "nope")).toBeNull();
  });
});

describe("fallTarget", () => {
  const a = open("A");
  const b = open("B", 4, 4);
  b.cells.solid[1 * 4 + 2] = 1;
  const levels = [a, b];
  it("is the same cell on the level below when it is open", () => {
    expect(fallTarget(levels, a.id, { x: 1, z: 1 })).toEqual({ level: b, x: 1, z: 1 });
  });
  it("is null when the cell below is solid", () => {
    expect(fallTarget(levels, a.id, { x: 2, z: 1 })).toBeNull();
  });
  it("is null when the cell is outside the level below", () => {
    expect(fallTarget(levels, a.id, { x: 5, z: 1 })).toBeNull();
  });
  it("is null with no level below", () => {
    expect(fallTarget(levels, b.id, { x: 1, z: 1 })).toBeNull();
  });
});


describe("sunkenPitCells (the camera drop rule)", () => {
  it("sinks every cell of a visible pit", () => {
    const lv = open("A");
    lv.objects.push(pit("p", 1, 1, {}, { x: 2, z: 1 }));
    expect(sunkenPitCells(lv, () => false)).toEqual([{ x: 1, z: 1 }, { x: 2, z: 1 }]);
  });
  it("keeps a hidden, unrevealed pit level, and sinks it once revealed", () => {
    const lv = open("A");
    lv.objects.push(pit("p", 3, 3, { hidden: true }));
    expect(sunkenPitCells(lv, () => false)).toEqual([]);
    expect(sunkenPitCells(lv, (id) => id === "p")).toEqual([{ x: 3, z: 3 }]);
  });
  it("leaves cells off the pit, other traps and solid cells alone", () => {
    const lv = open("A");
    lv.cells.solid[0] = 1;
    lv.objects.push(pit("p", 0, 0, {}, { x: 1, z: 0 }), { id: "s", kind: "trap", trapType: "spikes", x: 4, z: 4, props: {} });
    const cells = sunkenPitCells(lv, () => true);
    expect(cells).toEqual([{ x: 1, z: 0 }]);
    expect(cells.some((c) => c.x === 4 && c.z === 4)).toBe(false);
  });
});
