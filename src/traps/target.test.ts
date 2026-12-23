import { describe, expect, it } from "vitest";
import { createLevel } from "../model/ops";
import type { Level, PlacedObject } from "../model/types";
import { defaultProps, getTrapType } from "./registry";
import { decalWall, effectiveDisplay, isWallMounted, mountWall, targetCells } from "./target";
import { flipWallFacing } from "../model/serialize";

function trap(trapType: string, x: number, z: number, props: Record<string, unknown> = {}, facing: 0 | 1 | 2 | 3 = 0): PlacedObject {
  return { id: trapType, kind: "trap", trapType, x, z, facing, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } };
}

/** A 16×16 level with an open 10×10 room at (2..11, 2..11). */
function room(): Level {
  const l = createLevel("T", 16, 16);
  for (let z = 2; z < 12; z++) for (let x = 2; x < 12; x++) l.cells.solid[z * 16 + x] = 0;
  return l;
}
const key = (cells: { x: number; z: number }[]) => cells.map((c) => `${c.x},${c.z}`).sort();

describe("wall mounting (Facing = the way the object faces)", () => {
  it("teleports keep their own Facing: never wall-mounted, never flipped, drawn on the wall Facing names", () => {
    for (const f of [0, 1, 2, 3] as const) {
      const o = trap("teleport", 2, 2, { display: "wall" }, f);
      expect(isWallMounted(o)).toBe(false);
      expect(flipWallFacing([o])[0].facing).toBe(f);
      expect(decalWall(o)).toBe(f);
    }
  });

  it("a wall-displayed checkpoint is mounted opposite its Facing, but the pre-v6 flip still skips it", () => {
    const want = [2, 3, 0, 1];
    for (const f of [0, 1, 2, 3] as const) {
      const o = trap("checkpoint", 2, 2, { display: "wall" }, f);
      expect(isWallMounted(o)).toBe(true);
      expect(mountWall(o)).toBe(want[f]);
      expect(decalWall(o)).toBe(want[f]);
      expect(flipWallFacing([o])[0].facing).toBe(f);
    }
    expect(isWallMounted(trap("checkpoint", 2, 2, {}, 1))).toBe(false);
  });

  it("effectiveDisplay: a wall checkpoint falls back to a billboard without a solid mount cell", () => {
    const l = room();
    // Facing north at (5,2): mount cell is (5,3) south, open. Facing south: mount (5,1), solid.
    expect(effectiveDisplay(l, trap("checkpoint", 5, 2, { display: "wall" }, 0))).toBe("billboard");
    expect(effectiveDisplay(l, trap("checkpoint", 5, 2, { display: "wall" }, 2))).toBe("wall");
    // Out of bounds mount cell
    const edge = createLevel("E", 4, 4);
    for (let i = 0; i < 16; i++) edge.cells.solid[i] = 0;
    expect(effectiveDisplay(edge, trap("checkpoint", 0, 0, { display: "wall" }, 1))).toBe("billboard");
    expect(effectiveDisplay(l, trap("checkpoint", 5, 2, { display: "floor" }, 0))).toBe("floor");
    expect(effectiveDisplay(l, trap("checkpoint", 5, 2, {}, 2))).toBe("billboard");
    // No fallback for other types
    expect(effectiveDisplay(l, trap("lever", 5, 5, {}, 0))).toBe("wall");
  });

  it("a migrated serrated disc keeps its slot on the same side (decalWall = its old facing)", () => {
    for (const f of [0, 1, 2, 3] as const) {
      const migrated = flipWallFacing([trap("serratedDisc", 2, 2, {}, f)])[0];
      expect(decalWall(migrated)).toBe(f);
    }
  });

  it("mountWall is the wall opposite the facing", () => {
    expect(([0, 1, 2, 3] as const).map((f) => mountWall(trap("lever", 3, 3, {}, f)))).toEqual([2, 3, 0, 1]);
    expect(mountWall({ ...trap("lever", 3, 3), facing: undefined })).toBe(2);
  });

  it("isWallMounted: footprint wall or Display as wall; not billboard furniture or a cell trap", () => {
    expect(isWallMounted(trap("lever", 3, 3))).toBe(true);
    expect(isWallMounted(trap("darts", 3, 3, { display: "billboard" }))).toBe(true); // footprint wall wins
    const furniture = (display: string): PlacedObject => ({ id: "f", kind: "decoration", x: 1, z: 1, props: { type: "sign", display } });
    expect(isWallMounted(furniture("wall"))).toBe(true);
    expect(isWallMounted(furniture("billboard"))).toBe(false);
    expect(isWallMounted(trap("pressurePlate", 3, 3))).toBe(false);
  });

  it("a dart trap facing north fires north, out of the south wall", () => {
    expect(targetCells(room(), trap("darts", 6, 8, { range: 3 }, 0))).toEqual([{ x: 6, z: 8 }, { x: 6, z: 7 }, { x: 6, z: 6 }]);
  });
});

describe("trap target areas", () => {
  it("darts shoot a line out of their wall, up to their range", () => {
    // On the west wall of (2,5), facing east (1): fires east.
    expect(targetCells(room(), trap("darts", 2, 5, { range: 4 }, 1))).toEqual([{ x: 2, z: 5 }, { x: 3, z: 5 }, { x: 4, z: 5 }, { x: 5, z: 5 }]);
  });

  it("lines stop at walls", () => {
    // North wall of (6,8), facing south (2): fires south, the room ends at z = 11.
    expect(targetCells(room(), trap("statueProjectile", 6, 8, { range: 10 }, 2)).map((c) => c.z)).toEqual([8, 9, 10, 11]);
  });

  it("bursts spread through open cells within their radius, not through walls", () => {
    expect(key(targetCells(room(), trap("flash", 6, 6, { radius: 1 })))).toEqual(key([{ x: 6, z: 6 }, { x: 5, z: 6 }, { x: 7, z: 6 }, { x: 6, z: 5 }, { x: 6, z: 7 }]));
    expect(targetCells(room(), trap("flash", 6, 6, { radius: 0 }))).toEqual([{ x: 6, z: 6 }]);
    const corner = targetCells(room(), trap("glyph", 2, 2, { radius: 2 }));
    expect(corner.every((c) => c.x >= 2 && c.z >= 2)).toBe(true); // rock around the room stops it
  });

  it("area traps hit their painted area; single-cell traps their cell; harmless ones nothing", () => {
    const pit = { ...trap("pit", 4, 4), area: [{ x: 5, z: 4 }] };
    expect(targetCells(room(), pit)).toEqual([{ x: 4, z: 4 }, { x: 5, z: 4 }]);
    expect(targetCells(room(), trap("needle", 3, 3))).toEqual([{ x: 3, z: 3 }]);
    expect(targetCells(room(), trap("alarm", 3, 3))).toEqual([]);
  });
});
