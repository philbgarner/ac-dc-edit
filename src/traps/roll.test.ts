import { describe, expect, it } from "vitest";
import { createLevel } from "../model/ops";
import type { Level, PlacedObject } from "../model/types";
import { DEFAULT_DROPPED_FURNITURE, defaultProps, getTrapType } from "./registry";
import { rollCost, rollPath, rollSettings, rollSides, stopsRoll } from "./roll";

const block = (props: Record<string, unknown> = {}): PlacedObject =>
  ({ id: "blk", kind: "trap", trapType: "fallingBlock", x: 1, z: 1, props: { ...defaultProps(getTrapType("fallingBlock")!.params), rollEnergy: 5, rollDirection: "east", ...props } });
const deco = (props: Record<string, unknown>): PlacedObject => ({ id: "d", kind: "decoration", x: 0, z: 0, props });

describe("rollCost", () => {
  it.each([
    [0, 0, 0, 1], [0, 1, 0, 3], [0, 2, 0, 5], [1, 0, 0, 0], [2, 0, 0, -1], [0, 0, 1, 2], [0, 0, 6, 2], [0, 0, 7, 4], [0, 1, 7, 6],
  ])("floor %i to %i with fluid %i costs %i", (from, to, fluid, cost) => expect(rollCost(from, to, fluid)).toBe(cost));
});

describe("rollSettings", () => {
  it("is null when nothing rolls", () => {
    expect(rollSettings(block({ rollEnergy: 0 }))).toBeNull();
    expect(rollSettings(block({ rollEnergy: undefined }))).toBeNull();
    expect(rollSettings(block({ furniture: null }))).toBeNull();
  });
  it("clamps and defaults", () => {
    expect(rollSettings(block({ rollEnergy: 500 }))!.energy).toBe(99);
    expect(rollSettings(block({ rollSpeed: 0 }))!.speed).toBe(1);
    expect(rollSettings(block({ rollSpeed: undefined }))!.speed).toBe(1);
    expect(rollSettings(block({ rollDirection: undefined }))!.dir).toBe(0);
    expect(rollSettings(block())!.dir).toBe(1);
  });
  it("a blank or bad Roll damage follows Damage", () => {
    const dmg = (rollDamage: unknown, damage: unknown = "2d6") => rollSettings(block({ rollDamage, damage }))!.damage;
    expect(dmg("")).toBe("2d6");
    expect(dmg(undefined)).toBe("2d6");
    expect(dmg("3d6")).toBe("3d6");
    expect(dmg("junk")).toBe("2d6");
    expect(dmg("", null)).toBe("1d10");
  });
});

it("rollSides: right of travel, then left", () => {
  expect(rollSides(0)).toEqual([{ x: 1, z: 0 }, { x: -1, z: 0 }]);
  expect(rollSides(1)).toEqual([{ x: 0, z: 1 }, { x: 0, z: -1 }]);
});

it("stopsRoll: anything blocking or pushable, not a rug or a walk-over sign", () => {
  expect(stopsRoll(deco({}))).toBe(true);
  expect(stopsRoll(deco({ blocksMove: false }))).toBe(true);
  expect(stopsRoll(deco({ blocksMove: false, pushable: false }))).toBe(false);
  expect(stopsRoll(deco({ blocksMove: false, type: "sign" }))).toBe(false);
});

describe("rollPath", () => {
  /** A corridor along z = 1 from x = 1 with these floor heights; the block stands on its first cell. */
  const corridor = (heights: number[], objects: PlacedObject[] = []): Level => {
    const l = createLevel("T", 16, 3);
    heights.forEach((h, i) => { l.cells.solid[16 + 1 + i] = 0; l.cells.floorH[16 + 1 + i] = h; });
    l.objects = objects;
    return l;
  };
  const flat = Array<number>(10).fill(0);
  const end = (l: Level, energy: number) => rollPath(l, block({ rollEnergy: energy })).length;

  it.each([
    [flat, 5, 5], [flat, 4, 4], [[0, 0, 1, 1, 1, 1, 1], 5, 3], [[3, 2, 1, 0, 0, 0, 0], 1, 4], [[4, 2, 0, 0, 0, 0, 0, 0, 0], 1, 5],
  ])("heights %j with energy %i: %i cells", (heights, energy, cells) => expect(end(corridor(heights), energy)).toBe(cells));

  it("is empty when it doesn't roll", () => expect(end(corridor(flat), 0)).toBe(0));
  it("stops before rock, the level's edge and stairs", () => {
    expect(end(corridor([0, 0, 0]), 9)).toBe(2);
    expect(end(corridor(Array<number>(15).fill(0)), 99)).toBe(14);
    expect(end(corridor(flat, [{ id: "s", kind: "stairs", x: 4, z: 1, props: {} }]), 9)).toBe(2);
  });
  it("ends in a visible pit, not in a hidden one", () => {
    const pit = (hidden: boolean): PlacedObject => ({ id: "p", kind: "trap", trapType: "pit", x: 3, z: 1, props: { hidden } });
    expect(rollPath(corridor(flat, [pit(false)]), block())).toEqual([{ x: 2, z: 1 }, { x: 3, z: 1 }]);
    expect(end(corridor(flat, [pit(true)]), 5)).toBe(5);
  });
});
