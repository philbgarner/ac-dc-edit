import { describe, expect, it } from "vitest";
import type { Link, PlacedObject } from "../model/types";
import { controlSpots, controlsReachable, sealedRoom } from "./reach";
import { twoRoomLevel } from "./testLevel";

/** The cells of columns x0..x1, rows z0..z1 on the 9-wide fixture. */
const block = (x0: number, x1: number, z0 = 1, z1 = 5) => {
  const out: number[] = [];
  for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) out.push(z * 9 + x);
  return out;
};
const DOOR: PlacedObject = { id: "door", kind: "trap", trapType: "door", x: 4, z: 3, facing: 0, props: { startsLocked: true } };

describe("sealedRoom", () => {
  it("names the one room wholly inside, else null", () => {
    const level = twoRoomLevel();
    expect(sealedRoom(level, new Set(), new Set(block(5, 7)))).toBe(2);
    expect(sealedRoom(level, new Set(), new Set([...block(1, 3), ...block(5, 7)]))).toBeNull();
    expect(sealedRoom(level, new Set(), new Set(block(5, 6)))).toBeNull();
    expect(sealedRoom(level, new Set(), new Set([3 * 9 + 4]))).toBeNull();
    level.graph = undefined;
    expect(sealedRoom(level, new Set(), new Set([3 * 9 + 4, ...block(5, 7)]))).toBe(2);
  });
});

describe("controlSpots", () => {
  it("lists the reachable cells at least 2 from the door, nearest first", () => {
    const level = twoRoomLevel();
    const taken = new Set([1 * 9 + 1]);
    const spots = controlSpots(level, level.objects, DOOR, taken);
    expect(spots[0]).toEqual({ x: 2, z: 3 });
    expect(spots.length).toBeGreaterThan(0);
    for (const c of spots) {
      expect(Math.max(Math.abs(c.x - 4), Math.abs(c.z - 3))).toBeGreaterThanOrEqual(2);
      expect(level.cells.roomId[c.z * 9 + c.x]).toBe(1);
      expect(taken.has(c.z * 9 + c.x)).toBe(false);
    }
  });
});

describe("controlsReachable", () => {
  it("needs every linked control on the party's side", () => {
    const level = twoRoomLevel();
    const plate = (x: number): PlacedObject => ({ id: "plate", kind: "trap", trapType: "pressurePlate", x, z: 3, facing: 0, props: {} });
    const links: Link[] = [{ id: "l", from: "plate", to: "door", action: "open", event: "enter" }];
    expect(controlsReachable(level, [DOOR, plate(2)], DOOR, links)).toBe(true);
    expect(controlsReachable(level, [DOOR, plate(6)], DOOR, links)).toBe(false);
    expect(controlsReachable(level, [DOOR, plate(6)], DOOR, [])).toBe(true);
  });
});
