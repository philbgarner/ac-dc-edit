import { describe, expect, it } from "vitest";
import { hostSea, moveSea, placedSea, seaDepth, type SeaState, type SeaTarget } from "./sea";
import type { PlacedObject } from "../model/types";

const obj = (id: string, props: Record<string, unknown> = {}, trapType = "sea"): PlacedObject => ({ id, kind: "trap", trapType, x: 0, z: 0, props });
const flows = (t: string) => t === "water" || t === "acid";
const target = (over: Partial<SeaTarget> = {}): SeaTarget => ({ type: "water", surface: 14, levelsPerTurn: 7, drowns: "1d6", sourceId: "s", ...over });
const state = (over: Partial<SeaState> = {}): SeaState => ({ ...target(), falling: false, ...over });
const FLOORS = { lowest: -14, highest: 7 };

describe("placedSea", () => {
  it("the highest sea that is on wins; at equal heights the first in the list", () => {
    const list = [obj("low", { height: 1 }), obj("a", { height: 3 }), obj("b", { height: 3 }), obj("drain", { height: 9 }, "drain")];
    expect(placedSea(list, () => true, flows, 0)).toMatchObject({ sourceId: "a", surface: 21 });
    expect(placedSea(list, (id) => id !== "a", flows, 0)!.sourceId).toBe("b");
    expect(placedSea(list, (id) => id === "low", flows, 0)!.sourceId).toBe("low");
    expect(placedSea(list, () => false, flows, 0)).toBeNull();
  });

  it("reads its props; a type that doesn't flow or exist is water; bad values are cleaned", () => {
    expect(placedSea([obj("s", { fluid: "acid", height: -2, levelsPerTurn: 0, drowns: "2d4" })], () => true, flows, 0))
      .toEqual({ type: "acid", surface: -14, levelsPerTurn: 0, drowns: "2d4", sourceId: "s" });
    for (const fluid of ["sand", "nope", 7, undefined]) expect(placedSea([obj("s", { fluid })], () => true, flows, 0)!.type).toBe("water");
    expect(placedSea([obj("s", { height: "x", levelsPerTurn: NaN, drowns: "lots" })], () => true, flows, 0))
      .toEqual({ type: "water", surface: 0, levelsPerTurn: 7, drowns: "1d6", sourceId: "s" });
    expect(placedSea([obj("s", { height: 1e9, levelsPerTurn: 1e9 })], () => true, flows, 0)).toMatchObject({ surface: 700, levelsPerTurn: 70 });
  });
});

describe("moveSea", () => {
  it("nothing without a sea or a target, or without open cells", () => {
    expect(moveSea(null, null, FLOORS, false)).toBeNull();
    expect(moveSea(state(), target(), null, false)).toBeNull();
  });

  it("a new sea starts at the lowest floor and moves the same turn", () => {
    expect(moveSea(null, target(), FLOORS, false)).toEqual({ ...target(), surface: -7, falling: false });
  });

  it("rises and falls by its speed, never past the target; 0 = at once", () => {
    let s: SeaState | null = null;
    const seen: number[] = [];
    for (let i = 0; i < 6; i++) { s = moveSea(s, target({ levelsPerTurn: 10 }), FLOORS, false); seen.push(s!.surface); }
    expect(seen).toEqual([-4, 6, 14, 14, 14, 14]);
    expect(moveSea(s, target({ surface: 9, levelsPerTurn: 3 }), FLOORS, false)!.surface).toBe(11);
    expect(moveSea(s, target({ surface: 13, levelsPerTurn: 3 }), FLOORS, false)!.surface).toBe(13);
    expect(moveSea(s, target({ surface: -100, levelsPerTurn: 0 }), FLOORS, false)!.surface).toBe(-100);
  });

  it("takes the target's type, dice, speed and source at once, also while falling", () => {
    const next = moveSea(state({ falling: true, surface: 0 }), target({ type: "acid", drowns: "", sourceId: "b", levelsPerTurn: 2 }), FLOORS, false);
    expect(next).toEqual({ type: "acid", drowns: "", sourceId: "b", levelsPerTurn: 2, surface: 2, falling: false });
  });

  it("without a target it recedes at its own speed and is gone at the lowest floor", () => {
    let s = moveSea(state({ surface: 0 }), null, FLOORS, false);
    expect(s).toEqual(state({ surface: -7, falling: true }));
    s = moveSea(s, null, FLOORS, false);
    expect(s).toBeNull();
    expect(moveSea(state({ levelsPerTurn: 0 }), null, FLOORS, false)).toBeNull();
  });

  it("a receding sea far over the highest floor starts from 70 levels over it", () => {
    expect(moveSea(state({ surface: 700 }), null, FLOORS, false)!.surface).toBe(70);
  });

  it("a target at or below every floor is kept, covering nothing", () => {
    expect(moveSea(null, target({ surface: -14 }), FLOORS, false)!.surface).toBe(-14);
    expect(moveSea(null, target({ surface: -21 }), FLOORS, false)!.surface).toBe(-21);
  });

  it("snap goes straight to the target, or to none", () => {
    expect(moveSea(null, target(), FLOORS, true)!.surface).toBe(14);
    expect(moveSea(state(), null, FLOORS, true)).toBeNull();
  });

  it("never goes under -700, the lowest a checkpoint takes", () => {
    expect(moveSea(null, target({ levelsPerTurn: 1 }), { lowest: -900, highest: 0 }, false)!.surface).toBe(-699);
    expect(moveSea(state({ surface: -699 }), null, { lowest: -900, highest: 0 }, false)).toBeNull();
  });
});

describe("seaDepth", () => {
  it("is the depth in floor steps; a floor at the surface is dry", () => {
    expect(seaDepth(7, -1)).toBe(2);
    expect(seaDepth(3, 0)).toBeCloseTo(3 / 7);
    expect(seaDepth(7, 1)).toBe(0);
    expect(seaDepth(0, 3)).toBe(0);
  });
});

describe("hostSea", () => {
  const types = [{ id: "water", flows: true }, { id: "sand", flows: false }, { id: "acid", flows: true }];
  const run = (v: unknown) => hostSea("setSea()", v, types);
  it("fills in the defaults and rounds the height to sevenths", () => {
    expect(run({ height: 1.5 })).toEqual({ type: "water", surface: 11, levelsPerTurn: 7, drowns: "1d6", sourceId: "fluid" });
    expect(run({ height: -2, type: "acid", levelsPerTurn: 0, drowns: " " })).toMatchObject({ type: "acid", surface: -14, levelsPerTurn: 0, drowns: "" });
  });
  it("throws a readable Error for anything else", () => {
    for (const v of [undefined, 3, "x", []]) expect(() => run(v)).toThrow(/^Roguelike: setSea\(\) needs an object with a height/);
    for (const height of [undefined, "1", NaN, Infinity, 100.5, -101]) expect(() => run({ height })).toThrow(/needs height to be a number of floor steps from -100 to 100/);
    for (const type of ["sand", "nope", 4, null]) expect(() => run({ height: 0, type })).toThrow(/flowing fluid ids \(water, acid\)/);
    for (const levelsPerTurn of [-1, 71, 1.5, "7", null]) expect(() => run({ height: 0, levelsPerTurn })).toThrow(/levelsPerTurn to be a whole number from 0 to 70/);
    for (const drowns of ["lots", 4, null]) expect(() => run({ height: 0, drowns })).toThrow(/dice like "2d4" or ""/);
  });
});
