import { describe, expect, it } from "vitest";
import { normaliseMaxStep, tooSteep } from "./maxStep";
import { createLevel } from "./ops";

describe("max step", () => {
  it("normalises: whole numbers 0..128, anything else no limit", () => {
    expect([0, 2, 2.4, -3, 999].map(normaliseMaxStep)).toEqual([0, 2, 2, 0, 128]);
    for (const bad of [undefined, null, "2", NaN, Infinity]) expect(normaliseMaxStep(bad)).toBeUndefined();
  });

  it("stops differences over the limit, up and down", () => {
    const lv = createLevel("A", 8, 8);
    const at = (x: number) => ({ x, z: 1 });
    [0, 2, 5, -64, 64].forEach((h, x) => { lv.cells.floorH[8 + x] = h; });
    expect(tooSteep(lv, at(3), at(4))).toBeNull(); // no limit
    lv.maxStep = 2;
    expect(tooSteep(lv, at(0), at(1))).toBeNull(); // exactly the limit
    expect(tooSteep(lv, at(1), at(2))).toBe("up");
    expect(tooSteep(lv, at(2), at(1))).toBe("down");
    expect(tooSteep(lv, at(3), at(4))).toBe("up"); // 128 apart, no Int8 overflow
    expect(tooSteep(lv, at(0), { x: -1, z: 1 })).toBeNull(); // off the map: the edge blocks it
    lv.maxStep = 0;
    expect(tooSteep(lv, at(0), at(1))).toBe("up");
  });
});
