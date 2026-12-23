import { describe, expect, it } from "vitest";
import type { PlacedObject } from "../model/types";
import { conflicts, layerOf, occupancyOf } from "./occupancy";
import { twoRoomLevel } from "./testLevel";

const deco = (id: string, props: Record<string, unknown>, over: Partial<PlacedObject> = {}): PlacedObject =>
  ({ id, kind: "decoration", x: 2, z: 2, facing: 0, props, ...over });
const rug = (id: string) => deco(id, { type: "rug", display: "floor", blocksMove: false, pushable: false });
const hanging = (id: string, facing: 0 | 1 | 2 | 3) => deco(id, { display: "wall", blocksMove: false, pushable: false }, { facing });
const table = deco("t", { type: "table" });
const levelWith = (...objects: PlacedObject[]) => Object.assign(twoRoomLevel(), { objects });

describe("occupancy", () => {
  it("only a walk-over floor or wall decoration leaves the solid layer", () => {
    expect([layerOf(rug("a")), layerOf(hanging("b", 0)), layerOf(table)]).toEqual(["floor", "wall", "solid"]);
    expect(layerOf(deco("p", { display: "floor", blocksMove: false }))).toBe("solid");
  });
  it("lets a rug lie under a table, but not on another rug", () => {
    const l = levelWith(table);
    expect(conflicts(occupancyOf(l), l, rug("r"))).toBe(false);
    const rugged = levelWith(rug("a"));
    expect(conflicts(occupancyOf(rugged), rugged, rug("b"))).toBe(true);
    expect(conflicts(occupancyOf(rugged), rugged, table)).toBe(false);
  });
  it("lets two hangings share a cell on different walls only", () => {
    const l = levelWith(hanging("a", 0));
    expect(conflicts(occupancyOf(l), l, hanging("b", 1))).toBe(false);
    expect(conflicts(occupancyOf(l), l, hanging("c", 0))).toBe(true);
  });
  it("keeps a rug off a pressure plate", () => {
    const l = levelWith({ id: "p", kind: "trap", trapType: "pressurePlate", x: 2, z: 2, facing: 0, props: {} });
    expect(conflicts(occupancyOf(l), l, rug("r"))).toBe(true);
  });
  it("blocks cells with blocking furniture and loot, and skips cells outside the level", () => {
    const l = levelWith(table, rug("r"), deco("far", {}, { x: 40 }));
    const occ = occupancyOf(l);
    expect([...occ.blocked]).toEqual([2 * 9 + 2]);
    expect([...occ.solid]).toEqual([2 * 9 + 2]);
  });
  it("keeps a hanging off the wall face of a lever, both ways round", () => {
    const lever: PlacedObject = { id: "l", kind: "trap", trapType: "lever", x: 2, z: 2, facing: 2, props: {} };
    const l = levelWith(lever);
    expect(conflicts(occupancyOf(l), l, hanging("h", 2))).toBe(true);
    expect(conflicts(occupancyOf(l), l, hanging("h", 1))).toBe(false);
    const hung = levelWith(hanging("h", 2));
    expect(conflicts(occupancyOf(hung), hung, lever)).toBe(true);
  });
});
