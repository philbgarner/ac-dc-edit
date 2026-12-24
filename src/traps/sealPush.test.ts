import { describe, expect, it } from "vitest";
import { pickPushCell } from "./sealPush";

const from = { x: 5, z: 5 };

describe("pickPushCell", () => {
  it("prefers the cell the party came from", () => {
    expect(pickPushCell({ from, prev: { x: 4, z: 5 }, open: () => true })).toEqual({ x: 4, z: 5 });
  });
  it("falls back to N, E, S, W when prev is blocked", () => {
    const open = (c: { x: number; z: number }) => !(c.x === 4 && c.z === 5) && !(c.x === 5 && c.z === 4);
    expect(pickPushCell({ from, prev: { x: 4, z: 5 }, open })).toEqual({ x: 6, z: 5 });
  });
  it("ignores a prev that is not adjacent, or absent", () => {
    expect(pickPushCell({ from, prev: { x: 5, z: 3 }, open: () => true })).toEqual({ x: 5, z: 4 });
    expect(pickPushCell({ from, open: () => true })).toEqual({ x: 5, z: 4 });
    expect(pickPushCell({ from, prev: from, open: (c) => c.x === 5 && c.z === 6 })).toEqual({ x: 5, z: 6 });
  });
  it("returns null when everything is blocked", () => {
    expect(pickPushCell({ from, prev: { x: 4, z: 5 }, open: () => false })).toBeNull();
  });
  it("skips avoid while another cell is open, even when it is prev, and takes it when it is the only one", () => {
    const north = { x: 5, z: 4 }, west = { x: 4, z: 5 };
    expect(pickPushCell({ from, avoid: north, open: () => true })).toEqual({ x: 6, z: 5 });
    expect(pickPushCell({ from, prev: west, avoid: west, open: () => true })).toEqual(north);
    expect(pickPushCell({ from, avoid: north, open: (c) => c.x === 5 && c.z === 4 })).toEqual(north);
    expect(pickPushCell({ from, avoid: { x: 5, z: 3 }, open: (c) => c.x === 5 && c.z === 3 })).toBeNull();
  });
});
