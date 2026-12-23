import { describe, expect, it } from "vitest";
import { isRotationChoice, randomQuarterTurn, resolveRotation, rotationStatus, toAtomicRotation } from "./cellRotation";
import { surfaceRotation } from "../engine/liveLevel";
import { applyBrush, cellIndex, createLevel, defaultBrush } from "./ops";

describe("toAtomicRotation", () => {
  it("turns clockwise quarter turns into atomic-core's counter-clockwise steps", () => {
    expect([0, 1, 2, 3].map(toAtomicRotation)).toEqual([0, 3, 2, 1]);
  });
  it("agrees with the floor decal conversion", () => {
    for (const cw of [0, 1, 2, 3] as const) expect(toAtomicRotation(cw)).toBe(surfaceRotation("floor", 0, (cw * 90) as 0 | 90 | 180 | 270));
  });
  it("masks out-of-range values", () => {
    expect(toAtomicRotation(5)).toBe(3);
  });
});

describe("randomQuarterTurn", () => {
  it("is deterministic for the same cell and seed", () => {
    for (let i = 0; i < 20; i++) expect(randomQuarterTurn(i, 2 * i, 1234)).toBe(randomQuarterTurn(i, 2 * i, 1234));
  });
  it("gives every value 0–3 over a grid", () => {
    const seen = new Set<number>();
    for (let x = 0; x < 8; x++) for (let z = 0; z < 8; z++) seen.add(randomQuarterTurn(x, z, 7));
    expect([...seen].sort()).toEqual([0, 1, 2, 3]);
  });
  it("changes with the seed", () => {
    const grid = (seed: number) => Array.from({ length: 64 }, (_, i) => randomQuarterTurn(i % 8, i >> 3, seed));
    expect(grid(1)).not.toEqual(grid(2));
  });
  it("resolveRotation passes fixed turns through and rolls 'random'", () => {
    expect(resolveRotation(2, 5, 5, 99)).toBe(2);
    expect(resolveRotation("random", 5, 6, 99)).toBe(randomQuarterTurn(5, 6, 99));
  });
  it("isRotationChoice accepts 0–3 and 'random' only", () => {
    expect([0, 1, 2, 3, "random"].every(isRotationChoice)).toBe(true);
    expect([4, -1, 1.5, "1", null, undefined, "Random"].some(isRotationChoice)).toBe(false);
  });
});

describe("rotationStatus", () => {
  const level = () => {
    const l = createLevel("L", 6, 6);
    applyBrush(l, [{ x: 2, z: 2 }, { x: 3, z: 2 }], defaultBrush());
    return l;
  };
  it("lists the non-zero floor and ceiling turns on an open cell", () => {
    const l = level();
    const i = cellIndex(l, 2, 2);
    l.cells.floorRot[i] = 1;
    l.cells.ceilRot[i] = 2;
    l.cells.wallRot[i] = 3; // ignored on an open cell
    expect(rotationStatus(l, i)).toBe(" · turned floor 90° ceil 180°");
    l.cells.floorRot[i] = 0;
    expect(rotationStatus(l, i)).toBe(" · turned ceil 180°");
  });
  it("shows the wall turn on a solid cell", () => {
    const l = level();
    const i = cellIndex(l, 0, 0);
    l.cells.wallRot[i] = 3;
    l.cells.floorRot[i] = 1; // ignored on a solid cell
    expect(rotationStatus(l, i)).toBe(" · wall turned 270°");
  });
  it("adds the top turn on open and solid cells", () => {
    const l = level();
    const open = cellIndex(l, 2, 2);
    l.cells.floorRot[open] = 1;
    l.cells.topRot[open] = 3;
    expect(rotationStatus(l, open)).toBe(" · turned floor 90° top 270°");
    const rock = cellIndex(l, 0, 0);
    l.cells.topRot[rock] = 2;
    expect(rotationStatus(l, rock)).toBe(" · turned top 180°");
    l.cells.wallRot[rock] = 1;
    expect(rotationStatus(l, rock)).toBe(" · wall turned 90° top 180°");
  });
  it("is empty when nothing is turned", () => {
    const l = level();
    expect(rotationStatus(l, cellIndex(l, 3, 2))).toBe("");
    expect(rotationStatus(l, cellIndex(l, 0, 0))).toBe("");
  });
});
