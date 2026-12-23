import { describe, expect, it } from "vitest";
import { npcAllowed, npcStepOptions, pickNpcStep, type NpcBounds } from "./npcMove";

const home = { x: 5, z: 5 };
const bounds = (b: Partial<NpcBounds>): NpcBounds => ({ movement: "tether", home, leash: 2, room: 0, ...b });
const roomAt = (x: number) => (x < 5 ? 1 : 2);

describe("npcAllowed", () => {
  it("stay never moves", () => {
    expect(npcAllowed(bounds({ movement: "stay" }), { x: 5, z: 4 }, roomAt, true)).toBe(false);
  });
  it("tether at leash 0 is false", () => {
    expect(npcAllowed(bounds({ leash: 0 }), { x: 5, z: 4 }, roomAt, true)).toBe(false);
  });
  it("tether: the leash edge is allowed, one beyond is not (Chebyshev)", () => {
    expect(npcAllowed(bounds({}), { x: 7, z: 7 }, roomAt, true)).toBe(true);
    expect(npcAllowed(bounds({}), { x: 8, z: 5 }, roomAt, true)).toBe(false);
    expect(npcAllowed(bounds({}), { x: 5, z: 2 }, roomAt, true)).toBe(false);
  });
  it("room: in and out", () => {
    const b = bounds({ movement: "room", room: 1, leash: 0 });
    expect(npcAllowed(b, { x: 0, z: 9 }, roomAt, true)).toBe(true);
    expect(npcAllowed(b, { x: 6, z: 5 }, roomAt, true)).toBe(false);
  });
  it("a room with no cells falls back to the tether", () => {
    const b = bounds({ movement: "room", room: 3, leash: 1 });
    expect(npcAllowed(b, { x: 6, z: 5 }, roomAt, false)).toBe(true);
    expect(npcAllowed(b, { x: 0, z: 5 }, roomAt, false)).toBe(false);
  });
  it("a room NPC with room 0 uses the tether", () => {
    const b = bounds({ movement: "room", room: 0, leash: 1 });
    expect(npcAllowed(b, { x: 4, z: 5 }, roomAt, true)).toBe(true);
  });
});

describe("npcStepOptions", () => {
  it("lists N, E, S, W in that order", () => {
    expect(npcStepOptions(home, () => true, () => true)).toEqual([{ x: 5, z: 4 }, { x: 6, z: 5 }, { x: 5, z: 6 }, { x: 4, z: 5 }]);
  });
  it("filters by free and by allowed", () => {
    const free = (c: { x: number; z: number }) => !(c.x === 5 && c.z === 4);
    const allowed = (c: { x: number; z: number }) => c.x !== 4;
    expect(npcStepOptions(home, free, allowed)).toEqual([{ x: 6, z: 5 }, { x: 5, z: 6 }]);
  });
});

describe("pickNpcStep", () => {
  const opts = [{ x: 1, z: 0 }, { x: 2, z: 0 }, { x: 3, z: 0 }];
  it("rolls 1..n map to the options in order; n+1 stands still", () => {
    expect(pickNpcStep(opts, () => 1)).toEqual({ x: 1, z: 0 });
    expect(pickNpcStep(opts, () => 2)).toEqual({ x: 2, z: 0 });
    expect(pickNpcStep(opts, () => 3)).toEqual({ x: 3, z: 0 });
    expect(pickNpcStep(opts, () => 4)).toBeNull();
  });
  it("asks for options.length + 1 sides", () => {
    let asked = 0;
    pickNpcStep(opts, (n) => { asked = n; return 1; });
    expect(asked).toBe(4);
    expect(pickNpcStep([], () => 1)).toBeNull();
  });
});
