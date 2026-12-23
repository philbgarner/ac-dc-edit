import { describe, expect, it } from "vitest";
import type { Level, PlacedObject } from "../model/types";
import { createLevel } from "../model/ops";
import { blocksSightObject, blocksVisionOf, visionBlockerCells } from "./furnitureSight";

const deco = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject => ({ id, kind: "decoration", x, z, props });
const levelWith = (...objects: PlacedObject[]): Level => {
  const l = createLevel("A", 8, 8);
  l.objects.push(...objects);
  return l;
};

describe("blocksVisionOf", () => {
  it("is true only for an explicit true on a piece that isn't destroyed", () => {
    expect(blocksVisionOf({ blocksVision: true })).toBe(true);
    expect(blocksVisionOf({ blocksVision: false })).toBe(false);
    expect(blocksVisionOf({})).toBe(false);
    for (const v of ["true", 1, null, {}, []]) expect(blocksVisionOf({ blocksVision: v }), String(v)).toBe(false);
    expect(blocksVisionOf({ blocksVision: true, destroyed: true })).toBe(false);
    expect(blocksVisionOf({ blocksVision: true, destroyed: false })).toBe(true);
  });
  it("blocksSightObject only counts decorations", () => {
    expect(blocksSightObject(deco("a", 1, 1, { blocksVision: true }))).toBe(true);
    expect(blocksSightObject({ kind: "loot", props: { blocksVision: true } })).toBe(false);
  });
});

describe("visionBlockerCells", () => {
  const at = (l: Level, x: number, z: number) => z * l.width + x;
  it("collects live vision-blocking decorations, blocking movement or not", () => {
    const l = levelWith(deco("a", 1, 1, { blocksVision: true }), deco("b", 2, 1, { blocksVision: true, blocksMove: false }), deco("c", 3, 1, {}));
    expect([...visionBlockerCells(l, new Map())].sort()).toEqual([at(l, 1, 1), at(l, 2, 1)].sort());
  });
  it("uses the pushed position, not the authored one", () => {
    const l = levelWith(deco("a", 1, 1, { blocksVision: true, blocksMove: false }));
    const cells = visionBlockerCells(l, new Map([["a", { x: 4, z: 5 }]]));
    expect(cells.has(at(l, 4, 5))).toBe(true);
    expect(cells.has(at(l, 1, 1))).toBe(false);
  });
  it("skips destroyed, gone and non-decoration objects, and cells off the level", () => {
    const l = levelWith(
      deco("d", 1, 1, { blocksVision: true, destroyed: true }),
      deco("g", 2, 1, { blocksVision: true }),
      { id: "l", kind: "loot", x: 3, z: 1, props: { blocksVision: true } },
      { id: "m", kind: "monster", x: 4, z: 1, props: { blocksVision: true } },
      deco("o", 9, 9, { blocksVision: true }),
    );
    expect(visionBlockerCells(l, new Map(), (id) => id === "g").size).toBe(0);
    expect(visionBlockerCells(l, new Map()).has(at(l, 2, 1))).toBe(true);
  });
});
