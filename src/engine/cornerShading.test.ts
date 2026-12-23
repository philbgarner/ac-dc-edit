import { computeFaceCorners } from "atomic-core";
import { describe, expect, it } from "vitest";

/** Solid lookup over a text map (# = solid); outside the map is solid, as in the renderer. */
const map = (...rows: string[]) => (x: number, z: number) => rows[z]?.[x] !== ".";
const LIT = [1, 1, 1, 1];

// Corner order is [top left, top right, bottom left, bottom right] of the face as it is drawn.
describe("computeFaceCorners (atomic-core's corner shading data)", () => {
  it("leaves a one-wide corridor alone", () => {
    const s = map("#####", ".....", "#####");
    for (const dir of ["floor", "ceil", "north", "south"] as const) expect(computeFaceCorners(s, 2, 1, dir)).toEqual(LIT);
  });

  it("darkens a room only at its corners", () => {
    const s = map("#######", "#.....#", "#.....#", "#.....#", "#.....#", "#.....#", "#######");
    expect(computeFaceCorners(s, 3, 1, "north")).toEqual(LIT);
    expect(computeFaceCorners(s, 3, 1, "floor")).toEqual(LIT);
    expect(computeFaceCorners(s, 3, 3, "floor")).toEqual(LIT);
    // The north-west cell. The floor's top left is north-west; the ceiling's bottom left is.
    expect(computeFaceCorners(s, 1, 1, "floor")).toEqual([0, 1, 1, 1]);
    expect(computeFaceCorners(s, 1, 1, "ceil")).toEqual([1, 1, 0, 1]);
    expect(computeFaceCorners(s, 5, 5, "floor")).toEqual([1, 1, 1, 0]);
    expect(computeFaceCorners(s, 5, 5, "ceil")).toEqual([1, 0, 1, 1]);
    expect(computeFaceCorners(s, 1, 1, "north")).toEqual([0, 1, 0, 1]);
    expect(computeFaceCorners(s, 1, 1, "west")).toEqual([1, 0, 1, 0]);
  });

  it("darkens both sides of a dead end's wall and its two far floor corners", () => {
    const s = map("###", "#.#", "#.#");
    expect(computeFaceCorners(s, 1, 1, "north")).toEqual([0, 0, 0, 0]);
    expect(computeFaceCorners(s, 1, 1, "floor")).toEqual([0, 0, 1, 1]);
  });

  it("ignores an outward corner (only the diagonal cell is solid)", () => {
    const s = map(".....", ".....", "..#..", ".....", ".....");
    for (const [x, z] of [[1, 1], [3, 1], [1, 3], [3, 3]]) {
      expect(computeFaceCorners(s, x, z, "floor")).toEqual(LIT);
      expect(computeFaceCorners(s, x, z, "ceil")).toEqual(LIT);
    }
    expect(computeFaceCorners(s, 2, 1, "south")).toEqual(LIT);
  });

  it("puts left and right on the correct side of each wall, as seen from the room", () => {
    // One solid neighbour at a time: facing the wall, is it on the left or on the right?
    const only = (sx: number, sz: number) => (x: number, z: number) => x === sx && z === sz;
    const left = [0, 1, 0, 1], right = [1, 0, 1, 0];
    expect(computeFaceCorners(only(0, 1), 1, 1, "north")).toEqual(left);
    expect(computeFaceCorners(only(2, 1), 1, 1, "north")).toEqual(right);
    expect(computeFaceCorners(only(2, 1), 1, 1, "south")).toEqual(left);
    expect(computeFaceCorners(only(0, 1), 1, 1, "south")).toEqual(right);
    expect(computeFaceCorners(only(1, 2), 1, 1, "west")).toEqual(left);
    expect(computeFaceCorners(only(1, 0), 1, 1, "west")).toEqual(right);
    expect(computeFaceCorners(only(1, 0), 1, 1, "east")).toEqual(left);
    expect(computeFaceCorners(only(1, 2), 1, 1, "east")).toEqual(right);
  });
});
