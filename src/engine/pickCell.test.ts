import { describe, expect, it } from "vitest";
import { pickCell, type PickMap } from "./pickCell";

/** A 10x10 map of 3-unit cells: floors at 0 except `heights`, solid where listed (with that cap height). */
const map = (heights: Record<string, number> = {}, solid: string[] = []): PickMap => ({
  width: 10, height: 10, tileSize: 3,
  isSolid: (x, z) => solid.includes(`${x},${z}`),
  surfaceY: (x, z) => heights[`${x},${z}`] ?? 0,
});
/** A ray from `from` through `to`. */
const ray = (from: [number, number, number], to: [number, number, number]) => ({
  origin: { x: from[0], y: from[1], z: from[2] },
  dir: { x: to[0] - from[0], y: to[1] - from[1], z: to[2] - from[2] },
});
const centre = (c: number) => c * 3 + 1.5;

describe("pickCell", () => {
  it("picks straight down, whatever the height", () => {
    const at = [centre(4), 60, centre(5)] as [number, number, number];
    for (const h of [-32, 0, 32]) expect(pickCell(ray(at, [centre(4), 0, centre(5)]), map({ "4,5": h }))).toEqual({ x: 4, z: 5 });
  });
  it("picks the tall floor it points at, not the cell behind it on the ground", () => {
    const m = map({ "6,5": 20 });
    expect(pickCell(ray([centre(1), 60, centre(5)], [centre(6), 20, centre(5)]), m)).toEqual({ x: 6, z: 5 });
  });
  it("picks the tall cell when it points at its side", () => {
    expect(pickCell(ray([centre(1), 60, centre(5)], [6 * 3, 10, centre(5)]), map({ "6,5": 20 }))).toEqual({ x: 6, z: 5 });
  });
  it("picks a deep floor", () => {
    expect(pickCell(ray([centre(5), 60, centre(5)], [centre(6), -30, centre(5)]), map({ "5,5": -30, "6,5": -30 }))).toEqual({ x: 6, z: 5 });
  });
  it("picks a solid cell by its cap, and leaves its side to the caller", () => {
    const m = map({ "6,5": 3 }, ["6,5"]);
    expect(pickCell(ray([centre(5), 60, centre(8)], [centre(6), 3, centre(5)]), m)).toEqual({ x: 6, z: 5 });
    expect(pickCell(ray([centre(0), 20, centre(5)], [6 * 3, 1.5, centre(5)]), m)).toBeNull();
  });
  it("reaches the map from outside it, and misses beside it or looking up", () => {
    expect(pickCell(ray([centre(5), 40, 50], [centre(5), 0, centre(9)]), map())).toEqual({ x: 5, z: 9 });
    expect(pickCell(ray([-10, 40, -10], [-10, 0, -10]), map())).toBeNull();
    expect(pickCell(ray([centre(5), 40, 50], [centre(5), 0, 60]), map())).toBeNull();
    expect(pickCell(ray([centre(5), 1, centre(5)], [centre(5), 9, centre(5)]), map())).toBeNull();
  });
});
