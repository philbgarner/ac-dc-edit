import { describe, expect, it } from "vitest";
import { makeRng } from "atomic-core";
import { scatter, SCATTER_FAR, SCATTER_NEAR, SCATTER_SIDE, unitStep } from "./scatter";

const cell = { x: 4, z: 7 };
const DIRS = [{ x: 0, z: -1 }, { x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }];

describe("scatter", () => {
  it("keeps every point in the front half of the cell, for each direction", () => {
    for (const dir of DIRS) {
      for (const p of scatter(12, { cell, dir }, makeRng(5))) {
        const dx = p.x - (cell.x + 0.5), dz = p.z - (cell.z + 0.5);
        const along = dx * dir.x + dz * dir.z;
        const side = Math.abs(-dx * dir.z + dz * dir.x);
        expect(along).toBeGreaterThanOrEqual(SCATTER_NEAR - 1e-9);
        expect(along).toBeLessThanOrEqual(SCATTER_FAR + 1e-9);
        expect(side).toBeLessThanOrEqual(SCATTER_SIDE + 1e-9);
        expect(Math.floor(p.x)).toBe(cell.x);
        expect(Math.floor(p.z)).toBe(cell.z);
      }
    }
  });

  it("spaces a few items apart, and keeps clear of items already there", () => {
    const avoid = [{ x: 4.8, z: 7.5 }];
    const pts = scatter(4, { cell, dir: { x: 1, z: 0 } }, makeRng(2), avoid);
    const all = [...avoid, ...pts];
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++)
        expect(Math.hypot(all[i].x - all[j].x, all[i].z - all[j].z)).toBeGreaterThanOrEqual(0.12);
  });

  it("is deterministic for a seed, and always returns n points", () => {
    const r = { cell, dir: { x: 0, z: 1 } };
    expect(scatter(5, r, makeRng(9))).toEqual(scatter(5, r, makeRng(9)));
    expect(scatter(0, r, makeRng(9))).toEqual([]);
    expect(scatter(200, r, makeRng(9))).toHaveLength(200); // more than fit: still placed, just closer
  });
});

describe("unitStep", () => {
  it("steps along the dominant axis", () => {
    expect(unitStep({ x: 5, z: 5 }, { x: 4, z: 5 })).toEqual({ x: -1, z: 0 });
    expect(unitStep({ x: 5, z: 5 }, { x: 5, z: 9 })).toEqual({ x: 0, z: 1 });
    expect(unitStep({ x: 5, z: 5 }, { x: 5, z: 5 })).toEqual({ x: 0, z: 0 });
  });
});
