/** Water source streams: heights from Display as, wall edges, filtering, and samePours. */
import { describe, expect, it } from "vitest";
import { FALL_FROM_E, FALL_FROM_N, FALL_FROM_S, FALL_FROM_W } from "atomic-core";
import { createLevel } from "../model/ops";
import type { Facing, Level, PlacedObject } from "../model/types";
import { samePours, sourcePours } from "./fluidPours";

/** A flat open 5×5 level (ceilH 0) with solid walls round the edge. */
function flat(): Level {
  const l = createLevel("L", 5, 5);
  l.cells.solid.fill(0);
  for (let z = 0; z < 5; z++) for (let x = 0; x < 5; x++) if (x === 0 || z === 0 || x === 4 || z === 4) l.cells.solid[z * 5 + x] = 1;
  l.cells.floorH.fill(0);
  l.cells.ceilH.fill(0);
  return l;
}
const src = (id: string, x: number, z: number, props: Record<string, unknown> = {}, facing?: Facing): PlacedObject =>
  ({ id, kind: "trap", trapType: "fluidSource", x, z, props, ...(facing === undefined ? {} : { facing }) });
const typeId = (f: string) => (f === "acid" ? 4 : f === "water" ? 1 : 0);
const flatElev = new Float32Array(25);
const pours = (l: Level, objs: PlacedObject[], poured = objs.map((o) => o.id), elev: ArrayLike<number> = flatElev) => sourcePours(l, objs, poured, elev, typeId);

describe("sourcePours", () => {
  it("height from Display as: floor (or none) gives nothing, billboard 21, ceiling 42; ceiling over a pit 2 steps down 56", () => {
    const l = flat();
    expect(pours(l, [src("a", 2, 2)])).toEqual([]);
    expect(pours(l, [src("a", 2, 2, { display: "floor" })])).toEqual([]);
    expect(pours(l, [src("a", 2, 2, { display: "billboard" })])).toEqual([{ cell: 12, type: 1, height: 21, edge: 0 }]);
    expect(pours(l, [src("a", 2, 2, { display: "ceiling" })])).toEqual([{ cell: 12, type: 1, height: 42, edge: 0 }]);
    const pit = new Float32Array(25);
    pit[12] = -2;
    expect(pours(l, [src("a", 2, 2, { display: "ceiling" })], ["a"], pit)).toEqual([{ cell: 12, type: 1, height: 56, edge: 0 }]);
  });

  it("a wall source pours down the wall behind it (opposite its facing); with no wall there, in the middle", () => {
    const l = flat();
    // Cells next to the edge walls: facing 0 at z 3 has the south wall behind it, and so on.
    const cases: [Facing, number, number, number][] = [[0, 2, 3, FALL_FROM_S], [1, 1, 2, FALL_FROM_W], [2, 2, 1, FALL_FROM_N], [3, 3, 2, FALL_FROM_E]];
    for (const [facing, x, z, edge] of cases) {
      expect(pours(l, [src("a", x, z, { display: "wall" }, facing)]), `facing ${facing}`).toEqual([{ cell: z * 5 + x, type: 1, height: 21, edge }]);
    }
    expect(pours(l, [src("a", 2, 2, { display: "wall" }, 0)])).toEqual([{ cell: 12, type: 1, height: 21, edge: 0 }]);
  });

  it("a source not in poured, a drain in poured, a cell with no headroom and a source off the level give nothing", () => {
    const l = flat();
    expect(pours(l, [src("a", 2, 2, { display: "ceiling" })], [])).toEqual([]);
    const drain: PlacedObject = { id: "d", kind: "trap", trapType: "drain", x: 2, z: 2, props: { display: "ceiling" } };
    expect(pours(l, [drain])).toEqual([]);
    const low = flat();
    low.cells.ceilH[12] = 6; // the ceiling down at the floor
    expect(pours(low, [src("a", 2, 2, { display: "ceiling" })])).toEqual([]);
    expect(pours(l, [src("a", 9, 2, { display: "ceiling" })])).toEqual([]);
  });

  it("the stream's type is the source's fluid (water when absent)", () => {
    const l = flat();
    expect(pours(l, [src("a", 2, 2, { display: "ceiling", fluid: "acid" })])[0]!.type).toBe(4);
    expect(pours(l, [src("a", 2, 2, { display: "ceiling" })])[0]!.type).toBe(1);
  });
});

describe("samePours", () => {
  const a = { cell: 3, type: 1, height: 21, edge: 0 };
  it("equal lists are the same; a changed height, edge, cell or length isn't", () => {
    expect(samePours([a], [{ ...a }])).toBe(true);
    expect(samePours([], [])).toBe(true);
    expect(samePours([a], [{ ...a, height: 42 }])).toBe(false);
    expect(samePours([a], [{ ...a, edge: FALL_FROM_N }])).toBe(false);
    expect(samePours([a], [{ ...a, cell: 4 }])).toBe(false);
    expect(samePours([a], [a, a])).toBe(false);
  });
});
