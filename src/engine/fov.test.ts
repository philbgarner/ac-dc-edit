import { describe, expect, it } from "vitest";
import { computeFov, resetFog, visibleWithin, withinSight } from "./fov";

/** A map from rows of "." (open) and "#" (solid). */
function grid(rows: string[]) {
  const height = rows.length, width = rows[0]!.length;
  const solid = (x: number, z: number) => rows[z]![x] === "#";
  return { width, height, solid };
}

function fogOf(rows: string[], ox: number, oz: number) {
  const g = grid(rows);
  const fog = { explored: new Uint8Array(g.width * g.height).fill(1), visible: new Uint8Array(g.width * g.height) };
  resetFog(fog, g.width, g.height, ox, oz, g.solid);
  const seen = (x: number, z: number) => fog.visible[z * g.width + x] === 1;
  return { fog, seen, ...g };
}

describe("computeFov", () => {
  it("visits the origin", () => {
    const got: string[] = [];
    computeFov(3, 3, () => false, (x, z) => got.push(`${x},${z}`), 0);
    expect(got).toContain("3,3");
  });
  it("stays within the radius", () => {
    let far = false;
    computeFov(20, 20, () => false, (x, z) => { if ((x - 20) ** 2 + (z - 20) ** 2 > 4 * 4) far = true; }, 4);
    expect(far).toBe(false);
  });
});

describe("resetFog", () => {
  const room = [
    "#########",
    "#...#...#",
    "#...#...#",
    "#...#...#",
    "#########",
  ];
  it("sees the room and its walls, not the room behind a solid wall", () => {
    const { seen } = fogOf(room, 2, 2);
    expect(seen(1, 1)).toBe(true);
    expect(seen(3, 3)).toBe(true);
    expect(seen(4, 2)).toBe(true); // the dividing wall itself
    expect(seen(0, 0)).toBe(true); // corner wall
    expect(seen(6, 2)).toBe(false); // other side of the wall
    expect(seen(7, 1)).toBe(false);
  });
  it("clears anything explored before (a throwaway layout's fog)", () => {
    const { fog, width } = fogOf(room, 2, 2);
    expect(fog.explored[2 * width + 6]).toBe(0);
    expect(fog.explored[2 * width + 2]).toBe(1);
  });
  it("explored matches visible after a reset", () => {
    const { fog } = fogOf(room, 6, 2);
    expect([...fog.explored]).toEqual([...fog.visible]);
  });
  it("sees through a gap in the wall", () => {
    const gap = [...room];
    gap[2] = "#.......#";
    const { seen } = fogOf(gap, 2, 2);
    expect(seen(6, 2)).toBe(true);
  });
  it("treats off-map cells as opaque and never writes them", () => {
    const open = ["...", "...", "..."];
    const { fog } = fogOf(open, 0, 0);
    expect(fog.visible.length).toBe(9);
    expect([...fog.visible].every((v) => v === 1)).toBe(true);
  });
});

describe("withinSight / visibleWithin", () => {
  const bounded = (rows: string[]) => {
    const g = grid(rows);
    return { solid: (x: number, z: number) => x < 0 || z < 0 || x >= g.width || z >= g.height || g.solid(x, z) };
  };
  const open = (_x: number, _z: number) => false;
  it("is true at range in a straight line and on the diagonal corner (Chebyshev)", () => {
    expect(withinSight({ x: 10, z: 10 }, { x: 13, z: 10 }, 3, open)).toBe(true);
    expect(withinSight({ x: 10, z: 10 }, { x: 13, z: 13 }, 3, open)).toBe(true);
    expect(withinSight({ x: 10, z: 10 }, { x: 7, z: 13 }, 3, open)).toBe(true);
  });
  it("is false at range + 1", () => {
    expect(withinSight({ x: 10, z: 10 }, { x: 14, z: 10 }, 3, open)).toBe(false);
    expect(withinSight({ x: 10, z: 10 }, { x: 14, z: 12 }, 3, open)).toBe(false);
  });
  it("is false behind a wall", () => {
    const { solid } = bounded([
      ".......",
      ".......",
      "...#...",
      ".......",
    ]);
    expect(withinSight({ x: 1, z: 2 }, { x: 5, z: 2 }, 4, solid)).toBe(false);
    expect(withinSight({ x: 1, z: 2 }, { x: 5, z: 0 }, 4, solid)).toBe(true);
  });
  it("counts an opaque target cell as seen", () => {
    const { solid } = bounded(["....#", "....."]);
    expect(withinSight({ x: 1, z: 0 }, { x: 4, z: 0 }, 3, solid)).toBe(true);
  });
  it("range 0 is only its own cell", () => {
    expect(withinSight({ x: 3, z: 3 }, { x: 3, z: 3 }, 0, open)).toBe(true);
    expect(withinSight({ x: 3, z: 3 }, { x: 4, z: 3 }, 0, open)).toBe(false);
    const got: string[] = [];
    visibleWithin({ x: 3, z: 3 }, 0, open, (x, z) => got.push(`${x},${z}`));
    expect(got).toEqual(["3,3"]);
  });
  it("visibleWithin never visits a cell beyond Chebyshev range", () => {
    for (const r of [1, 2, 3, 5, 8]) {
      const got = new Set<string>();
      visibleWithin({ x: 20, z: 20 }, r, open, (x, z) => {
        expect(Math.max(Math.abs(x - 20), Math.abs(z - 20))).toBeLessThanOrEqual(r);
        got.add(`${x},${z}`);
      });
      // open ground: the whole square is seen
      expect(got.size).toBe((2 * r + 1) ** 2);
    }
  });
});
