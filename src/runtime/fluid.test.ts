import { describe, expect, it } from "vitest";
import { createLevel } from "../model/ops";
import type { CellRef, Level } from "../model/types";
import { FALL_FROM_W, fluidLevel } from "atomic-core";
import { createFluidWorld, drainCapLevels, FLOOD_DEPTH, FLUID_LEVEL, fluidElevation, fluidSolidMask, type FluidWorld, type FluidWorldType } from "./fluid";
import { parseFluidSave } from "./fluidSave";
import type { SeaTarget } from "./sea";

const TYPES: FluidWorldType[] = [
  { id: "water", flows: true },
  { id: "sand", flows: false },
  { id: "mud", flows: false },
  { id: "acid", flows: true, name: "Acid", damage: "1d4", damageType: "acid" },
];

/** A w×h level, all open (or walled round the edge with `walls`). */
function open(w: number, h: number, walls = false): Level {
  const l = createLevel("L", w, h);
  l.cells.solid.fill(0);
  l.cells.floorH.fill(0);
  if (walls) for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) if (x === 0 || z === 0 || x === w - 1 || z === h - 1) l.cells.solid[z * w + x] = 1;
  return l;
}

const world = (l: Level, blockers: CellRef[] = []) =>
  createFluidWorld({ level: l, types: TYPES, solid: fluidSolidMask(l, blockers), elevation: fluidElevation(l, []) });

const total = (m: Float32Array) => m.reduce((a, b) => a + b, 0);
const rect = (x0: number, z0: number, x1: number, z1: number): CellRef[] => {
  const out: CellRef[] = [];
  for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) out.push({ x, z });
  return out;
};
/** One floor step of `type` on each cell (the host's add), with its drowning dice when given. */
const pour = (w: ReturnType<typeof world>, type: string, cells: CellRef[], drowns?: string) =>
  cells.forEach((c) => w.add(c.x, c.z, type, 1, 0, drowns));

describe("fluid world", () => {
  it("water runs into a lower neighbour", () => {
    const l = open(5, 3, true);
    l.cells.floorH[1 * 5 + 3] = -2; // a low cell beside the area
    const w = createFluidWorld({ level: l, types: TYPES, solid: fluidSolidMask(l, []), elevation: fluidElevation(l, []) });
    pour(w, "water", [{ x: 1, z: 1 }]);
    for (let t = 0; t < 10; t++) w.step();
    expect(w.field.mass[1 * 5 + 3]).toBeGreaterThan(0.5);
    expect(w.field.mass[1 * 5 + 1]).toBeLessThan(0.1);
  });

  it("a sunken pit is lower: elevation follows the pit cells", () => {
    const l = open(3, 3);
    const e = fluidElevation(l, [{ x: 1, z: 1 }]);
    expect(e[4]).toBe(-2);
    expect(e[0]).toBe(0);
  });

  it("a static type stays where it is put", () => {
    const l = open(7, 7, true);
    const w = world(l);
    pour(w, "sand", rect(2, 2, 3, 3));
    for (let t = 0; t < 5; t++) w.step();
    expect(w.cellAt(2, 2)).toEqual({ type: "sand", depth: FLOOD_DEPTH });
    expect(w.cellAt(3, 3)?.depth).toBe(FLOOD_DEPTH);
    expect(w.cellAt(4, 4)).toBeNull();
    expect(w.cellAt(1, 2)).toBeNull();
  });

  it("an unknown type pours as water", () => {
    const l = open(4, 4, true);
    const w = world(l);
    pour(w, "lava", [{ x: 1, z: 1 }]);
    w.step();
    expect(w.cellAt(1, 1)?.type ?? w.cellAt(2, 1)?.type ?? w.cellAt(1, 2)?.type).toBe("water");
  });

  it("a closed door cell stops the flow; opening it lets the water through", () => {
    // A 3-cell room (x 1..3), a door at x 4, a corridor x 5..7.
    const l = open(9, 3, true);
    const door = { x: 4, z: 1 };
    const w = world(l, [door]);
    pour(w, "water", rect(1, 1, 3, 1));
    for (let t = 0; t < 10; t++) w.step();
    expect(w.cellAt(5, 1)).toBeNull();
    expect(w.setSolid(fluidSolidMask(l, []))).toBe(true);
    expect(w.setSolid(fluidSolidMask(l, []))).toBe(false); // unchanged: no rebuild
    for (let t = 0; t < 20; t++) w.step();
    expect(w.cellAt(6, 1)).not.toBeNull();
    expect(total(w.field.mass)).toBeCloseTo(3, 3);
  });

  it("mass on a cell that turns solid moves to its open neighbours", () => {
    const l = open(5, 5, true);
    const w = world(l);
    pour(w, "sand", [{ x: 2, z: 2 }]);
    w.step();
    expect(w.cellAt(2, 2)?.depth).toBe(1);
    w.setSolid(fluidSolidMask(l, [{ x: 2, z: 2 }]));
    expect(w.field.mass[2 * 5 + 2]).toBe(0);
    for (const [x, z] of [[2, 1], [3, 2], [2, 3], [1, 2]]) expect(w.field.mass[z * 5 + x]).toBeCloseTo(0.25, 5);
    // With no open neighbour, it is lost.
    const l2 = open(3, 3, true);
    const w2 = world(l2);
    pour(w2, "sand", [{ x: 1, z: 1 }]);
    w2.step();
    w2.setSolid(fluidSolidMask(l2, [{ x: 1, z: 1 }]));
    expect(total(w2.field.mass)).toBe(0);
  });

  it("types never mix: pouring skips cells holding another fluid", () => {
    const l = open(5, 3, true);
    const w = world(l);
    pour(w, "sand", [{ x: 1, z: 1 }]);
    w.step();
    pour(w, "water", [{ x: 1, z: 1 }]);
    w.step();
    expect(w.cellAt(1, 1)).toEqual({ type: "sand", depth: 1 });
  });

  it("is deterministic: same inputs, same masses", () => {
    const run = () => {
      const l = open(8, 8, true);
      l.cells.floorH[3 * 8 + 3] = -1;
      const w = createFluidWorld({ level: l, types: TYPES, solid: fluidSolidMask(l, []), elevation: fluidElevation(l, []) });
      for (let t = 0; t < 8; t++) {
        if (t < 3) w.applyTaps([{ kind: "source", x: 1, z: 1, levels: 7, type: "water" }, { kind: "source", x: 4, z: 4, levels: 4, type: "water" }]);
        w.step();
      }
      return Array.from(w.field.mass);
    };
    expect(run()).toEqual(run());
  });

  it("goes inactive once the fluid has settled", () => {
    const l = open(5, 5, true);
    const w = world(l);
    expect(w.active).toBe(false);
    expect(w.step()).toBe(false);
    pour(w, "water", [{ x: 1, z: 1 }]);
    expect(w.active).toBe(true);
    let n = 0;
    while (w.active && n < 200) { w.step(); n++; }
    expect(w.active).toBe(false);
    expect(n).toBeGreaterThanOrEqual(2);
    expect(w.step()).toBe(false);
  });

  it("a water source adds its levels per turn to its cell, capped at one step, and wakes the world", () => {
    const w = world(open(3, 3, true));
    const i = 1 * 3 + 1;
    expect(w.applyTaps([{ kind: "source", x: 1, z: 1, levels: 3, type: "water" }])).toBe(true);
    expect(w.field.mass[i]).toBeCloseTo(3 * FLUID_LEVEL, 6);
    expect(w.active).toBe(true);
    for (let k = 0; k < 5; k++) w.applyTaps([{ kind: "source", x: 1, z: 1, levels: 3, type: "water" }]);
    expect(w.field.mass[i]).toBeCloseTo(FLOOD_DEPTH, 6); // a lone enclosed cell fills to one step and stops
    expect(w.applyTaps([{ kind: "source", x: 1, z: 1, levels: 3, type: "water" }])).toBe(false);
  });

  it("a source in a room floods it over the turns; levels clamp to 1..7", () => {
    const l = open(6, 4, true);
    const w = world(l);
    for (let k = 0; k < 40; k++) { w.applyTaps([{ kind: "source", x: 1, z: 1, levels: 99, type: "water" }]); w.step(); }
    // 8 open cells, filling toward one step each (FLOOD_DEPTH; the source tops its own cell up to it).
    expect(total(w.field.mass)).toBeGreaterThan(7);
    expect(total(w.field.mass)).toBeLessThanOrEqual(8 * FLOOD_DEPTH + 1e-4);
    expect(w.cellAt(4, 2)!.depth).toBeGreaterThan(0.9);
  });

  it("a source skips a cell holding another fluid; an unknown type is water", () => {
    const w = world(open(3, 3, true));
    w.applyTaps([{ kind: "source", x: 1, z: 1, levels: 2, type: "acid" }]);
    expect(w.applyTaps([{ kind: "source", x: 1, z: 1, levels: 2, type: "water" }])).toBe(false);
    const v = world(open(3, 3, true));
    v.applyTaps([{ kind: "source", x: 1, z: 1, levels: 2, type: "lava" }]);
    expect(v.cellAt(1, 1)!.type).toBe("water");
  });

  it("a floor drain (cap 0) removes its levels of flowing fluid per turn, and leaves static fluid", () => {
    const w = world(open(3, 3, true));
    pour(w, "water", [{ x: 1, z: 1 }]);
    w.step();
    const i = 1 * 3 + 1;
    expect(w.field.mass[i]).toBeCloseTo(FLOOD_DEPTH, 6);
    expect(w.applyTaps([{ kind: "drain", x: 1, z: 1, levels: 2, capLevels: 0 }])).toBe(true);
    expect(w.field.mass[i]).toBeCloseTo(FLOOD_DEPTH - 2 * FLUID_LEVEL, 6);
    expect(w.tapped.drained).toBe(true);
    w.applyTaps([{ kind: "drain", x: 1, z: 1, levels: 7, capLevels: 0 }]);
    expect(w.cellAt(1, 1)).toBeNull();
    expect(w.field.cellType[i]).toBe(0);
    expect(w.applyTaps([{ kind: "drain", x: 1, z: 1, levels: 7, capLevels: 0 }])).toBe(false);
    const sand = world(open(3, 3, true));
    pour(sand, "sand", [{ x: 1, z: 1 }]);
    sand.step();
    expect(sand.applyTaps([{ kind: "drain", x: 1, z: 1, levels: 7 }])).toBe(false);
  });

  it("a drain works on its own cell only: neighbours keep their mass, and a pool drains as it flows in", () => {
    const w = world(open(5, 3, true));
    pour(w, "water", rect(1, 1, 3, 1));
    w.step();
    const before = [...w.field.mass];
    w.applyTaps([{ kind: "drain", x: 3, z: 1, levels: 7 }]);
    expect(w.field.mass[5 + 1]).toBe(before[5 + 1]);
    expect(w.field.mass[5 + 2]).toBe(before[5 + 2]);
    expect(w.field.mass[5 + 3]).toBeLessThan(before[5 + 3]);
    const start = total(w.field.mass);
    for (let k = 0; k < 40; k++) { w.applyTaps([{ kind: "drain", x: 3, z: 1, levels: 1 }]); w.step(); }
    expect(total(w.field.mass)).toBeLessThan(start * 0.1);
  });

  it("a floor drain dries a flooded room: the stalled film around it is cleared once it's under one level", () => {
    const w = world(open(7, 7, true));
    pour(w, "water", rect(1, 1, 5, 5));
    for (let k = 0; k < 400; k++) { w.applyTaps([{ kind: "drain", x: 3, z: 3, levels: 1, capLevels: 0 }]); w.step(); }
    expect(total(w.field.mass)).toBe(0);
    for (let z = 1; z <= 5; z++) for (let x = 1; x <= 5; x++) expect(w.levelAt(x, z)).toBeNull();
  });

  it("the film pass leaves a pool with a cell a level deep, other types, and capped drains alone", () => {
    const w = world(open(6, 3, true));
    const i = (x: number) => 6 + x;
    w.field.cellType[i(1)] = 1; w.field.mass[i(1)] = FLUID_LEVEL * 0.5;
    w.field.cellType[i(2)] = 1; w.field.mass[i(2)] = FLUID_LEVEL * 1.5; // a level deep: still flows
    w.field.cellType[i(4)] = 4; w.field.mass[i(4)] = FLUID_LEVEL * 0.3; // acid beside a dry drain
    w.applyTaps([{ kind: "drain", x: 1, z: 1, levels: 1, capLevels: 0 }]);
    expect(w.field.mass[i(2)]).toBeGreaterThan(0);
    // A capped drain never clears films; a cap-0 drain takes the other type's film once it's alone.
    w.applyTaps([{ kind: "drain", x: 3, z: 1, levels: 1, capLevels: 3 }]);
    expect(w.field.mass[i(4)]).toBeCloseTo(FLUID_LEVEL * 0.3);
    w.applyTaps([{ kind: "drain", x: 3, z: 1, levels: 1, capLevels: 0 }]);
    expect(w.field.mass[i(4)]).toBe(0);
    expect(w.field.mass[i(2)]).toBeGreaterThan(0);
  });

  it("a drain never takes another type's fluid from a neighbour", () => {
    const w = world(open(6, 3, true));
    pour(w, "water", rect(1, 1, 2, 1));
    pour(w, "acid", rect(3, 1, 4, 1));
    w.step();
    const before = [...w.field.mass];
    w.applyTaps([{ kind: "drain", x: 2, z: 1, levels: 7 }]);
    const at = (x: number) => w.field.mass[1 * 6 + x];
    expect(at(3) + at(4)).toBeCloseTo(before[9] + before[10], 6); // acid untouched
    expect(at(1)).toBe(before[7]); // the neighbour isn't drained
  });

  it("a capped drain removes only the excess above its cap, at its levels per turn", () => {
    const w = world(open(3, 3, true));
    const i = 1 * 3 + 1;
    w.field.cellType[i] = 1;
    w.field.mass[i] = 28 * FLUID_LEVEL;
    expect(w.applyTaps([{ kind: "drain", x: 1, z: 1, levels: 7, capLevels: 21 }])).toBe(true);
    expect(w.field.mass[i]).toBeCloseTo(21 * FLUID_LEVEL, 6);
    // At the cap: untouched.
    expect(w.applyTaps([{ kind: "drain", x: 1, z: 1, levels: 7, capLevels: 21 }])).toBe(false);
    expect(w.field.mass[i]).toBeCloseTo(21 * FLUID_LEVEL, 6);
    // Two levels per turn.
    w.field.mass[i] = 28 * FLUID_LEVEL;
    w.applyTaps([{ kind: "drain", x: 1, z: 1, levels: 2, capLevels: 21 }]);
    expect(w.field.mass[i]).toBeCloseTo(26 * FLUID_LEVEL, 6);
    // Below the cap: untouched.
    w.field.mass[i] = 10 * FLUID_LEVEL;
    expect(w.applyTaps([{ kind: "drain", x: 1, z: 1, levels: 7, capLevels: 21 }])).toBe(false);
    expect(w.field.mass[i]).toBeCloseTo(10 * FLUID_LEVEL, 6);
  });

  it("two drains on one cell use the lower cap; a drain on a solid cell sets none", () => {
    const w = world(open(4, 3, true));
    const i = 1 * 4 + 1;
    w.field.cellType[i] = 1;
    w.field.mass[i] = 7 * FLUID_LEVEL;
    w.applyTaps([{ kind: "drain", x: 1, z: 1, levels: 7, capLevels: 5 }, { kind: "drain", x: 1, z: 1, levels: 1, capLevels: 3 }]);
    expect(w.field.mass[i]).toBeCloseTo(3 * FLUID_LEVEL, 6);
    w.applyTaps([{ kind: "drain", x: 0, z: 0, levels: 7, capLevels: 0 }]); // a wall cell
    expect(w.add(0, 0, "water", FLOOD_DEPTH)).toBe(0);
  });

  it("a source fills a capped cell to exactly its cap and stops; a cell above its cap isn't added to or reduced by pouring", () => {
    const w = world(open(3, 3, true));
    const i = 1 * 3 + 1;
    const taps = [{ kind: "source" as const, x: 1, z: 1, levels: 7 }, { kind: "drain" as const, x: 1, z: 1, levels: 1, capLevels: 3 }];
    w.applyTaps(taps);
    expect(w.field.mass[i]).toBeCloseTo(3 * FLUID_LEVEL, 6);
    w.applyTaps(taps);
    expect(w.field.mass[i]).toBeCloseTo(3 * FLUID_LEVEL, 6);
    expect(w.tapped.poured).toBe(false);
    // A cell above its cap: the drain trims one level, the source adds nothing.
    w.field.mass[i] = 6 * FLUID_LEVEL;
    w.applyTaps(taps);
    expect(w.field.mass[i]).toBeCloseTo(5 * FLUID_LEVEL, 6);
    expect(w.tapped.poured).toBe(false);
  });

  it("tapped.sources lists a source that adds fluid; not one whose cell is full, holds another type or has a floor drain", () => {
    const w = world(open(5, 3, true));
    const src = (x: number, id: string, type = "water") => ({ kind: "source" as const, x, z: 1, levels: 2, type, sourceId: id });
    w.applyTaps([src(1, "a")]);
    expect(w.tapped.sources).toEqual(["a"]);
    // Full: a floor step on its cell (nothing more fits).
    const full = world(open(3, 3, true));
    pour(full, "water", [{ x: 1, z: 1 }]);
    full.applyTaps([src(1, "a")]);
    expect(full.tapped.poured).toBe(false);
    expect(full.tapped.sources).toEqual([]);
    // Another type on the cell.
    const sand = world(open(3, 3, true));
    pour(sand, "sand", [{ x: 1, z: 1 }]);
    sand.step();
    sand.applyTaps([src(1, "a")]);
    expect(sand.tapped.sources).toEqual([]);
    // An open floor drain on its cell.
    const drained = world(open(3, 3, true));
    drained.applyTaps([src(1, "a"), { kind: "drain", x: 1, z: 1, levels: 1, capLevels: 0 }]);
    expect(drained.tapped.sources).toEqual([]);
    // Fresh each call.
    w.applyTaps([]);
    expect(w.tapped.sources).toEqual([]);
  });

  it("filling a closed one-cell room one level a turn lists the source exactly 7 times in 10 calls", () => {
    const w = world(open(3, 3, true));
    let n = 0;
    for (let i = 0; i < 10; i++) {
      w.applyTaps([{ kind: "source", x: 1, z: 1, levels: 1, sourceId: "s" }]);
      if (w.tapped.sources.includes("s")) n++;
      w.step();
    }
    expect(n).toBe(7);
  });

  it("pouring can't push a flowing type past a capped cell's cap", () => {
    const w = world(open(3, 3, true));
    const i = 1 * 3 + 1;
    w.applyTaps([{ kind: "drain", x: 1, z: 1, levels: 1, capLevels: 3 }]);
    pour(w, "water", [{ x: 1, z: 1 }]);
    w.step();
    expect(w.field.mass[i]).toBeCloseTo(3 * FLUID_LEVEL, 6);
    // Already above the cap: adding leaves it alone.
    w.field.mass[i] = 5 * FLUID_LEVEL;
    pour(w, "water", [{ x: 1, z: 1 }]);
    w.step();
    expect(w.field.mass[i]).toBeCloseTo(5 * FLUID_LEVEL, 6);
  });

  it("host add fills a capped cell only to its cap and counts only the cells that took fluid", () => {
    const w = world(open(5, 3, true));
    w.applyTaps([{ kind: "drain", x: 1, z: 1, levels: 1, capLevels: 3 }, { kind: "drain", x: 3, z: 1, levels: 1, capLevels: 0 }]);
    expect(w.add(1, 1, "water", FLOOD_DEPTH)).toBe(1);
    expect(w.field.mass[5 + 1]).toBeCloseTo(3 * FLUID_LEVEL, 6);
    expect(w.add(1, 1, "water", FLOOD_DEPTH)).toBe(0); // at its cap
    expect(w.add(3, 1, "water", FLOOD_DEPTH)).toBe(0); // a floor drain's cell takes none
    expect(w.field.cellType[5 + 3]).toBe(0);
    expect(w.add(2, 1, "water", FLOOD_DEPTH, 1)).toBe(1); // x 2 fills; x 1 is at its cap; x 3 stays dry
    expect(w.field.mass[5 + 2]).toBeCloseTo(FLOOD_DEPTH, 6);
  });

  it("closing the drain (no drain tap next turn) clears its cap", () => {
    const w = world(open(3, 3, true));
    w.applyTaps([{ kind: "drain", x: 1, z: 1, levels: 1, capLevels: 0 }]);
    expect(w.add(1, 1, "water", FLOOD_DEPTH)).toBe(0);
    w.applyTaps([]);
    expect(w.add(1, 1, "water", FLOOD_DEPTH)).toBe(1);
    expect(w.field.mass[1 * 3 + 1]).toBeCloseTo(FLOOD_DEPTH, 6);
  });

  it("a cap neither limits nor drains a static type", () => {
    const w = world(open(3, 3, true));
    const taps = [{ kind: "source" as const, x: 1, z: 1, levels: 7, type: "sand" }, { kind: "drain" as const, x: 1, z: 1, levels: 7, capLevels: 0 }];
    w.applyTaps(taps);
    expect(w.field.mass[1 * 3 + 1]).toBeCloseTo(FLOOD_DEPTH, 6);
    expect(w.applyTaps(taps)).toBe(false);
    expect(w.field.mass[1 * 3 + 1]).toBeCloseTo(FLOOD_DEPTH, 6);
    expect(w.add(1, 1, "sand", 0.5)).toBe(1);
  });

  it("once the flow settles, a pool is levelled to one flat surface (no staircase of drawn levels)", () => {
    const l = open(7, 3, true);
    l.cells.floorH[1 * 7 + 5] = -1; // a low cell at the east end
    const w = world(l);
    pour(w, "water", rect(1, 1, 5, 1));
    for (let k = 0; k < 80; k++) w.step();
    const surf = (x: number) => w.field.floorElevation[7 + x] + w.field.mass[7 + x];
    for (const x of [1, 2, 3, 4]) expect(surf(x)).toBeCloseTo(surf(5), 5);
    expect(surf(5)).toBeCloseTo(4 / 5, 4); // 5 steps of water over 4 cells at 0 and one at -1
    expect(w.active).toBe(false);
  });
});

describe("drainCapLevels", () => {
  it("floor is 0; ceiling the full floor-to-ceiling height, billboard and wall half (7 levels per step, rounded down)", () => {
    expect(drainCapLevels("floor", 0, 0)).toBe(0);
    expect(drainCapLevels("ceiling", 0, 0)).toBe(42);
    expect(drainCapLevels("billboard", 0, 0)).toBe(21);
    expect(drainCapLevels("ceiling", 0, -128)).toBe(42); // open sky counts as the normal height
    expect(drainCapLevels("wall", 0, 0)).toBe(21);
    // A raised ceiling.
    expect(drainCapLevels("ceiling", 0, -2)).toBe(56);
    expect(drainCapLevels("billboard", 0, -2)).toBe(28);
    // A lowered floor, or a sunken pit's elevation, adds to the height.
    expect(drainCapLevels("ceiling", -2, 0)).toBe(56);
    expect(drainCapLevels("wall", -1, 0)).toBe(24);
    // Odd heights round down: 5 steps = 35 levels, half 17.
    expect(drainCapLevels("billboard", 0, 1)).toBe(17);
  });

  it("an unknown mount is 0, and the cap is never negative", () => {
    expect(drainCapLevels("sideways", 0, 0)).toBe(0);
    expect(drainCapLevels("ceiling", 10, 0)).toBe(0);
    expect(drainCapLevels("billboard", 0, 20)).toBe(0);
    expect(drainCapLevels("ceiling", Number.NaN, Number.NaN)).toBe(42);
  });
});

describe("levelAt", () => {
  it("is null when dry, out of bounds, in a solid cell or under the visible threshold", () => {
    const l = open(5, 5, true);
    const w = world(l);
    expect(w.levelAt(2, 2)).toBeNull();
    pour(w, "water", [{ x: 2, z: 2 }]);
    w.step();
    expect(w.levelAt(-1, 2)).toBeNull();
    expect(w.levelAt(99, 2)).toBeNull();
    expect(w.levelAt(0, 0)).toBeNull();
    expect(w.levelAt(2.5, 2)).toBeNull();
    w.field.mass[1 * 5 + 1] = 1e-9;
    w.field.cellType[1 * 5 + 1] = 1;
    expect(w.levelAt(1, 1)).toBeNull();
  });

  it("gives the drawn level (7 per floor step) and the type, matching fluidLevel", () => {
    const l = open(5, 5, true);
    const w = world(l);
    pour(w, "sand", [{ x: 3, z: 3 }]);
    w.step();
    const sand = w.levelAt(3, 3)!;
    expect(sand.type).toBe("sand");
    expect(sand.level).toBe(fluidLevel(w.field.mass[3 * 5 + 3]!, 7));
    expect(sand.level).toBe(7);
    const wet = world(l);
    pour(wet, "water", [{ x: 2, z: 2 }]);
    wet.step();
    wet.field.mass[2 * 5 + 2] = FLUID_LEVEL * 3.4;
    expect(wet.levelAt(2, 2)).toEqual({ type: "water", level: fluidLevel(FLUID_LEVEL * 3.4, 7) });
    wet.field.mass[2 * 5 + 2] = FLUID_LEVEL * 2;
    expect(wet.levelAt(2, 2)!.level).toBe(2);
  });
});

describe("host add and remove", () => {
  it("add honours the radius, skips other types and solid cells, and adds to the same type", () => {
    const w = world(open(9, 9, true));
    pour(w, "sand", [{ x: 5, z: 4 }]);
    w.step();
    const sand = w.field.mass[4 * 9 + 5];
    const n = w.add(4, 4, "water", 0.5, 1);
    expect(n).toBe(4); // the plus shape of radius 1, less the sand cell
    expect(w.field.mass[4 * 9 + 5]).toBe(sand);
    expect(w.cellAt(4, 4)).toEqual({ type: "water", depth: 0.5 });
    expect(w.cellAt(4, 3)!.type).toBe("water");
    expect(w.cellAt(3, 3)).toBeNull(); // the diagonal is outside radius 1
    expect(w.add(4, 4, "water", 0.25)).toBe(1);
    expect(w.cellAt(4, 4)!.depth).toBeCloseTo(0.75, 6);
    expect(w.add(0, 0, "water", 1)).toBe(0); // a wall
    expect(w.active).toBe(true);
  });

  it("remove empties a circle, or everything with no cell", () => {
    const w = world(open(9, 9, true));
    w.add(4, 4, "water", 1, 2);
    expect(w.remove(4, 4)).toBe(1);
    expect(w.cellAt(4, 4)).toBeNull();
    expect(w.cellAt(5, 4)).not.toBeNull();
    expect(w.remove()).toBeGreaterThan(0);
    expect(total(w.field.mass)).toBe(0);
    w.step();
    expect(total(w.field.mass)).toBe(0);
  });
});

describe("hazards", () => {
  it("is full at drawn level 7 and not at 6; null when dry", () => {
    const l = open(5, 5, true);
    const w = world(l);
    expect(w.hazardAt(2, 2)).toBeNull();
    w.add(2, 2, "water", FLUID_LEVEL * 6.6); // rounds to 7
    expect(w.hazardAt(2, 2)).toMatchObject({ type: "water", level: 7, full: true, drowns: "1d6", sourceId: "fluid", contact: "" });
    w.field.mass[2 * 5 + 2] = FLUID_LEVEL * 6.4; // rounds to 6
    expect(w.hazardAt(2, 2)).toMatchObject({ level: 6, full: false });
  });

  it("contact damage only for types with damage; drowning dice per type from the last source, else the host default", () => {
    const w = world(open(7, 3, true));
    w.applyTaps([
      { kind: "source", x: 1, z: 1, levels: 7, type: "acid", drowns: "2d4", sourceId: "s1" },
      { kind: "source", x: 5, z: 1, levels: 7, type: "water", drowns: "", sourceId: "s2" },
    ]);
    expect(w.hazardAt(1, 1)).toMatchObject({ type: "acid", contact: "1d4", damageType: "acid", drowns: "2d4", sourceId: "s1", name: "Acid" });
    expect(w.hazardAt(5, 1)).toMatchObject({ type: "water", contact: "", drowns: "", sourceId: "s2" });
    w.applyTaps([{ kind: "source", x: 2, z: 1, levels: 1, type: "acid", drowns: "3d6", sourceId: "s3" }]);
    expect(w.drownsFor("acid")).toEqual({ dice: "3d6", sourceId: "s3" });
    expect(w.drownsFor("sand")).toEqual({ dice: "1d6", sourceId: "fluid" });
    w.add(3, 1, "sand", 1, 0, "1d2");
    expect(w.drownsFor("sand")).toEqual({ dice: "1d2", sourceId: "fluid" });
  });
});

describe("encode and load", () => {
  const roundTrip = (w: ReturnType<typeof world>, l: Level) => {
    const save = JSON.parse(JSON.stringify(w.encode()));
    const back = world(l);
    back.load(parseFluidSave(save, l.width, l.height, "level \"L\""));
    return back;
  };

  it("a dry world encodes to null", () => {
    expect(world(open(4, 4)).encode()).toBeNull();
  });

  it("gives exactly equal masses and types, and continues identically", () => {
    const l = open(9, 5, true);
    l.cells.floorH[2 * 9 + 6] = -1;
    const w = world(l);
    w.applyTaps([{ kind: "source", x: 1, z: 1, levels: 7, type: "water", drowns: "2d4", sourceId: "src1" }]);
    pour(w, "water", rect(1, 2, 3, 3));
    pour(w, "sand", [{ x: 7, z: 1 }]);
    w.step();
    w.step();
    const back = roundTrip(w, l);
    expect([...back.field.mass]).toEqual([...w.field.mass]);
    expect([...back.field.cellType]).toEqual([...w.field.cellType]);
    expect(back.drownsFor("water")).toEqual({ dice: "2d4", sourceId: "src1" });
    expect(back.encode()!.sources).toEqual([]);
    for (let k = 0; k < 12; k++) { w.step(); back.step(); }
    expect([...back.field.mass]).toEqual([...w.field.mass]);
    expect(back.active).toBe(w.active);
  });

  it("an old save's pouring sources are ignored: it loads with its water, which stops growing", () => {
    const l = open(6, 3, true);
    const w = world(l);
    w.add(1, 1, "water", 1);
    const old = { ...w.encode()!, sources: [{ id: "f", type: "water", cells: [[2, 1], [3, 1]], turnsLeft: 2, turns: 3 }] };
    const back = world(l);
    back.load(parseFluidSave(JSON.parse(JSON.stringify(old)), 6, 3, "level \"L\""));
    expect(total(back.field.mass)).toBeCloseTo(1, 6);
    for (let k = 0; k < 5; k++) back.step();
    expect(total(back.field.mass)).toBeCloseTo(1, 4);
    expect(back.encode()!.sources).toEqual([]);
  });

  it("a settled world stays settled after a load", () => {
    const l = open(5, 3, true);
    const w = world(l);
    pour(w, "water", rect(1, 1, 3, 1));
    for (let k = 0; k < 80 && (k === 0 || w.active); k++) w.step();
    expect(w.active).toBe(false);
    expect(roundTrip(w, l).active).toBe(false);
  });

  it("a settled save restored onto terrain where some of its cells are solid now wakes up and re-levels", () => {
    const l = open(5, 3, true);
    const w = world(l);
    pour(w, "water", rect(1, 1, 3, 1));
    for (let k = 0; k < 80 && (k === 0 || w.active); k++) w.step();
    expect(w.active).toBe(false);
    const save = w.encode()!;
    const back = world(l, [{ x: 3, z: 1 }]); // a door closed on x 3 since
    back.load(parseFluidSave(save, 5, 3, "level \"L\""));
    expect(back.active).toBe(true);
    expect(back.cellAt(3, 1)).toBeNull();
  });

  it("bad drowning dice from authored data are cleaned, so the checkpoint restores", () => {
    const l = open(4, 3, true);
    const w = world(l);
    w.applyTaps([{ kind: "source", x: 1, z: 1, levels: 1, type: "water", drowns: " 2d4 ", sourceId: "f" }]);
    expect(w.drownsFor("water").dice).toBe("2d4");
    w.applyTaps([{ kind: "source", x: 2, z: 1, levels: 1, type: "water", drowns: "lots", sourceId: "s" }]);
    expect(w.drownsFor("water")).toEqual({ dice: "1d6", sourceId: "s" });
    const back = world(l);
    expect(() => back.load(parseFluidSave(JSON.parse(JSON.stringify(w.encode())), 4, 3, "level \"L\""))).not.toThrow();
  });

  it("maps unknown types to water", () => {
    const l = open(4, 3, true);
    const w = world(l);
    w.add(1, 1, "acid", 1);
    const save = w.encode()!;
    save.types = save.types.map((t) => (t === "acid" ? "lava" : t));
    const back = world(l);
    back.load(parseFluidSave(save, 4, 3, "level \"L\""));
    expect(back.cellAt(1, 1)!.type).toBe("water");
  });

  it("rejects wrong lengths, NaN or negative masses and bad drowning dice, naming the level", () => {
    const l = open(4, 3, true);
    const w = world(l);
    w.add(1, 1, "water", 1);
    const good = w.encode()!;
    expect(() => parseFluidSave(good, 5, 3, "level \"Cellar\"")).toThrow(/level "Cellar" fluid cells has 12 entries/);
    const bad = (m: Float32Array) => ({ ...good, mass: btoa(String.fromCharCode(...new Uint8Array(m.buffer))) });
    const nan = new Float32Array(12); nan[3] = NaN;
    expect(() => parseFluidSave(bad(nan), 4, 3, "level \"L\"")).toThrow(/finite number/);
    const neg = new Float32Array(12); neg[3] = -1;
    expect(() => parseFluidSave(bad(neg), 4, 3, "level \"L\"")).toThrow(/at least 0/);
    expect(() => parseFluidSave({ ...good, drowns: [["water", "lots", "f"]] }, 4, 3, "level \"L\"")).toThrow(/drowns/);
    expect(() => parseFluidSave("nope", 4, 3, "level \"L\"")).toThrow(/must be an object/);
  });

  it("a pouring water source sets its fluid's drowning dice and source id", () => {
    const w = world(open(3, 3, true));
    w.applyTaps([{ kind: "source", x: 1, z: 1, levels: 7, type: "water", drowns: "2d4", sourceId: "src" }]);
    expect(w.drownsFor("water")).toEqual({ dice: "2d4", sourceId: "src" });
    // A full cell pours nothing, so it doesn't take the dice over.
    w.applyTaps([{ kind: "source", x: 1, z: 1, levels: 7, type: "water", drowns: "1d2", sourceId: "other" }]);
    expect(w.drownsFor("water")).toEqual({ dice: "2d4", sourceId: "src" });
  });
});


describe("falls (foam under falling water)", () => {
  /** A walled 7×3 corridor (row z = 1): x 1..2 a raised platform (one step up), x 3..5 the lower floor. */
  function ledge(): Level {
    const l = open(7, 3, true);
    l.cells.floorH[1 * 7 + 1] = 1;
    l.cells.floorH[1 * 7 + 2] = 1;
    return l;
  }
  const MIN_DROP = [0, 7, 0, 0, 7];
  const ledgeWorld = (l: Level, minDrop: readonly number[] | null = MIN_DROP) =>
    createFluidWorld({ level: l, types: TYPES, solid: fluidSolidMask(l, []), elevation: fluidElevation(l, []), ...(minDrop ? { minDrop } : {}) });
  const LANDING = 1 * 7 + 3;
  const anyFall = (a: Uint8Array) => a.some((b) => b !== 0);

  it("water on a raised platform sets the fall on the step it pours, and clears it once settled", () => {
    const w = ledgeWorld(ledge());
    pour(w, "water", [{ x: 1, z: 1 }, { x: 2, z: 1 }]);
    expect(w.step()).toBe(true);
    expect(w.falls[LANDING]).toBe(FALL_FROM_W);
    expect(w.fallsChanged).toBe(true);
    let cleared = false;
    for (let t = 0; t < 40 && !cleared; t++) {
      w.step();
      if (!anyFall(w.falls)) {
        cleared = true;
        expect(w.fallsChanged).toBe(true); // the step that clears them reports it
      }
    }
    expect(cleared).toBe(true);
    w.step();
    expect(w.fallsChanged).toBe(false);
  });

  it("a source pouring over a ledge into a drain keeps the fall set every turn", () => {
    const w = ledgeWorld(ledge());
    // The source sits a cell back from the edge, so the edge cell only passes water through.
    // Once it reaches the edge (turn 7), the ledge's surface stays still: only the edge passes water.
    let set = 0;
    for (let t = 0; t < 25; t++) {
      // A drain works on its own cell only, so two drains on the lower floor keep it low enough to fall into.
      w.applyTaps([{ kind: "source", x: 1, z: 1, levels: 4 }, { kind: "drain", x: 4, z: 1, levels: 3 }, { kind: "drain", x: 5, z: 1, levels: 3 }]);
      w.step();
      if (t >= 8) expect(w.falls[LANDING]).toBe(FALL_FROM_W);
      if (w.falls[LANDING]) set++;
    }
    expect(set).toBeGreaterThan(15);
  });

  it("load, remove, add and a rebuilding setSolid zero the falls", () => {
    const l = ledge();
    const pouring = () => {
      const w = ledgeWorld(l);
      pour(w, "water", [{ x: 1, z: 1 }, { x: 2, z: 1 }]);
      w.step();
      expect(anyFall(w.falls)).toBe(true);
      return w;
    };
    let w = pouring();
    const save = w.encode()!;
    w.load(parseFluidSave(JSON.parse(JSON.stringify(save)), 7, 3, "level \"L\""));
    expect(anyFall(w.falls)).toBe(false);
    expect(w.fallsChanged).toBe(true);
    w = pouring();
    w.remove(5, 1);
    expect(anyFall(w.falls)).toBe(false);
    w = pouring();
    w.add(5, 1, "water", 0.5);
    expect(anyFall(w.falls)).toBe(false);
    w = pouring();
    const solid = fluidSolidMask(l, [{ x: 5, z: 1 }]);
    expect(w.setSolid(solid)).toBe(true);
    expect(anyFall(w.falls)).toBe(false);
  });

  it("encode() has no falls", () => {
    const w = ledgeWorld(ledge());
    pour(w, "water", [{ x: 1, z: 1 }]);
    w.step();
    expect(JSON.stringify(w.encode())).not.toMatch(/fall/i);
  });

  it("no minDrop means no foam; setMinDrop takes effect on the next step", () => {
    const w = ledgeWorld(ledge(), null);
    const step = () => { w.applyTaps([{ kind: "source", x: 2, z: 1, levels: 7, type: "water" }]); w.step(); };
    step();
    expect(anyFall(w.falls)).toBe(false);
    w.setMinDrop(MIN_DROP);
    step();
    expect(w.falls[LANDING]).toBe(FALL_FROM_W);
    w.setMinDrop([0, 0, 0, 0, 0]);
    step();
    expect(anyFall(w.falls)).toBe(false);
  });
});

describe("the sea", () => {
  const seaAt = (height: number, over: Partial<SeaTarget> = {}): SeaTarget => ({ type: "water", surface: height * 7, levelsPerTurn: 7, drowns: "2d4", sourceId: "sea", ...over });
  /** A walled level with these floors, one row per line of numbers (null = solid). */
  const terrain = (rows: (number | null)[][]): Level => {
    const l = open(rows[0].length, rows.length);
    rows.forEach((r, z) => r.forEach((f, x) => { l.cells.solid[z * r.length + x] = f === null ? 1 : 0; l.cells.floorH[z * r.length + x] = f ?? 0; }));
    return l;
  };
  const W = null;
  const top = (w: ReturnType<typeof world>, x: number, z: number) => {
    const at = w.levelAt(x, z);
    return at ? at.level + w.field.floorElevation[z * w.field.width + x] * 7 : null;
  };

  /**
   * A river (row 1, floors 3, 3, 2, 2) falls into a sea at 0, with shore level with it (floor 0) all
   * round the deep water, and dry land at 1 beyond.
   */
  const river = () => terrain([
    [W, W, W, W, 0, 0, 0, 1],
    [3, 3, 2, 2, -2, -1, 0, 1],
    [W, W, W, W, -2, -4, 0, 1],
    [W, W, W, W, 0, 0, 0, 1],
  ]);

  it("covers every open cell under its surface to one height, closed-off rooms too; a floor at the height is dry", () => {
    const l = terrain([[0, -1, -4, 1, W, -3]]);
    const w = world(l);
    expect(w.setSea(seaAt(0), true)).toBe(true);
    expect([1, 2, 5].map((x) => top(w, x, 0))).toEqual([0, 0, 0]);
    expect([0, 3, 4].map((x) => w.levelAt(x, 0))).toEqual([null, null, null]);
    expect([0, 1, 2, 3, 4, 5].map((x) => w.inSea(x, 0))).toEqual([false, true, true, false, false, true]);
    expect(w.inSea(-1, 0)).toBe(false);
    expect(w.wetCells()).toBe(3);
    expect(w.setSea(seaAt(0), false)).toBe(false); // nothing moved
  });

  it("rises and falls flat by its speed, and leaves nothing behind", () => {
    const w = world(terrain([[0, -1, -2, 1]]));
    const surfaces: (number | null)[] = [];
    for (let t = 0; t < 4; t++) {
      w.setSea(seaAt(1, { levelsPerTurn: 5 }), false);
      surfaces.push(w.sea!.surface);
      const tops = [0, 1, 2, 3].map((x) => top(w, x, 0)).filter((v) => v !== null);
      expect(new Set(tops)).toEqual(new Set([w.sea!.surface]));
    }
    expect(surfaces).toEqual([-9, -4, 1, 6]);
    while (w.sea) w.setSea(null, false);
    expect([...w.field.mass]).toEqual([0, 0, 0, 0]);
    expect(w.encode()).toBeNull();
  });

  for (const levels of [1, 7])
    it(`a river (${levels} levels per turn) into the sea: the surface never changes, no film on the shore, reported as drained`, () => {
      const l = river();
      const w = world(l);
      w.setSea(seaAt(0), true);
      const seaCells = [12, 13, 20, 21];
      const before = seaCells.map((i) => w.field.mass[i]);
      const shore = [...Array(32).keys()].filter((i) => i % 8 >= 4 && !seaCells.includes(i));
      let drained = 0;
      for (let t = 0; t < 50; t++) {
        w.setSea(seaAt(0), false);
        w.applyTaps([{ kind: "source", x: 0, z: 1, levels, type: "water" }]);
        w.step();
        if (w.tapped.drained) drained++;
        expect(seaCells.map((i) => w.field.mass[i])).toEqual(before);
        expect(shore.every((i) => w.field.mass[i] === 0 && w.field.cellType[i] === 0)).toBe(true);
      }
      expect(drained).toBeGreaterThan(40);
      expect(w.levelAt(3, 1)).not.toBeNull(); // the river itself still runs
      expect([...w.field.floorElevation]).toEqual([...fluidElevation(l, [])]);
      // The source stops: the river runs dry, film and all, and the world rests.
      for (let t = 0; t < 60; t++) { w.applyTaps([]); w.step(); }
      expect([8, 9, 10, 11].map((i) => w.levelAt(i % 8, 1))).toEqual([null, null, null, null]);
      expect(w.active).toBe(false);
      expect(seaCells.map((i) => w.field.mass[i])).toEqual(before);
    });

  it("fluid on the shore level with the sea runs in and leaves no film", () => {
    const w = world(terrain([[W, 0, 0, 0, 0, 0, -2, W]]));
    w.setSea(seaAt(0), true);
    pour(w, "water", [{ x: 2, z: 0 }, { x: 3, z: 0 }]);
    for (let t = 0; t < 50; t++) { w.applyTaps([]); w.step(); }
    expect([...w.field.mass]).toEqual([0, 0, 0, 0, 0, 0, 2, 0]);
  });

  it("covers another fluid too, which is there again when it has gone", () => {
    const w = world(terrain([[2, -1, -1, 1]]));
    pour(w, "sand", [{ x: 1, z: 0 }]);
    pour(w, "acid", [{ x: 0, z: 0 }]);
    w.setSea(seaAt(0), true);
    expect(w.levelAt(1, 0)).toEqual({ type: "water", level: 7 });
    for (let t = 0; t < 10; t++) { w.applyTaps([]); w.step(); }
    expect([...w.field.mass]).toEqual([0, 1, 1, 0]);
    w.setSea(null, true);
    expect([...w.field.mass]).toEqual([0, 1, 0, 0]); // the acid ran into the sea; the sand lay under it
    expect(w.levelAt(1, 0)).toEqual({ type: "sand", level: 7 });
  });

  /** A basin two steps deep at x 1..3 holding a pool one step deep, with a shore at 0. */
  const tidePool = () => {
    const w = world(terrain([[0, -2, -2, -2, 0]]));
    w.fill(new Uint8Array([0, 7, 7, 7, 0]));
    return w;
  };
  const pool = [0, 1, 1, 1, 0];
  const turnOf = (w: FluidWorld, sea: Parameters<FluidWorld["setSea"]>[0]) => { w.setSea(sea, false); w.applyTaps([]); w.step(); };

  it("a pool stays behind when the sea goes out, turn by turn or at once, tide after tide", () => {
    const w = tidePool();
    for (let tide = 0; tide < 3; tide++) {
      for (let t = 0; t < 8; t++) turnOf(w, seaAt(1, { levelsPerTurn: 5 }));
      expect([...w.field.mass]).toEqual([1, 3, 3, 3, 1]);
      for (let t = 0; t < 12; t++) turnOf(w, null);
      expect(w.sea).toBeNull();
      expect([...w.field.mass]).toEqual(pool);
    }
    w.setSea(seaAt(1), true);
    w.setSea(null, true);
    expect([...w.field.mass]).toEqual(pool);
  });

  it("painted water levels before a sea is put over it, so none runs off as the sea goes out", () => {
    const l = terrain([[0, -2, -2, -2, 0]]);
    const w = world(l);
    w.fill(new Uint8Array([0, 21, 0, 0, 0])); // the pool, all on one cell
    w.restFill();
    w.setSea(seaAt(1), true);
    for (let t = 0; t < 12; t++) turnOf(w, null);
    expect([...w.field.mass].map((m) => Math.round(m * 7))).toEqual([0, 7, 7, 7, 0]);
  });

  it("a sea lower than the pool doesn't draw it down", () => {
    const w = tidePool();
    w.setSea({ ...seaAt(0), surface: -10 }, true);
    expect([...w.field.mass]).toEqual(pool);
    expect(w.inSea(2, 0)).toBe(false);
  });

  it("the pool under a sea is saved and comes back after a load, and remove() takes it", () => {
    const w = tidePool();
    w.setSea(seaAt(1), true);
    const save = w.encode()!;
    const back = world(terrain([[0, -2, -2, -2, 0]]));
    back.load(parseFluidSave(JSON.parse(JSON.stringify(save)), 5, 1, "test"));
    expect([...back.field.mass]).toEqual([1, 3, 3, 3, 1]);
    back.setSea(null, true);
    expect([...back.field.mass]).toEqual(pool);
    w.remove();
    w.setSea(null, true);
    expect(w.wetCells()).toBe(0);
  });

  it("foams where a river really falls into it, not at a shore level with it", () => {
    const fall = (sea: number) => {
      const l = river();
      const w = createFluidWorld({ level: l, types: TYPES, solid: fluidSolidMask(l, []), elevation: fluidElevation(l, []), minDrop: [0, 7, 0, 0, 0] });
      w.setSea(seaAt(sea), true);
      for (let t = 0; t < 5; t++) { w.applyTaps([{ kind: "source", x: 0, z: 1, levels: 7, type: "water" }]); w.step(); }
      return w.falls[12];
    };
    expect(fall(0)).toBe(FALL_FROM_W);
    expect(fall(2)).toBe(0); // the river's last floor is level with the surface
  });

  it("sources, drains, add and remove do nothing in it", () => {
    const w = world(terrain([[-1, -1, 1]]));
    w.setSea(seaAt(0), true);
    expect(w.applyTaps([
      { kind: "source", x: 0, z: 0, levels: 7, type: "water", sourceId: "src", drowns: "9d9" },
      { kind: "drain", x: 1, z: 0, levels: 7, capLevels: 0 },
    ])).toBe(false);
    expect(w.tapped).toEqual({ poured: false, drained: false, sources: [] });
    expect(w.add(0, 0, "water", 1, 2)).toBe(1); // only the dry cell at x 2
    expect(w.remove()).toBe(1);
    expect([...w.field.mass]).toEqual([1, 1, 0]);
  });

  it("a door that shuts in it keeps its water out and nothing is shared out; opened again it fills at once", () => {
    const l = terrain([[-1, -1, -1, 0]]);
    const w = world(l);
    w.setSea(seaAt(0), true);
    w.setSolid(fluidSolidMask(l, [{ x: 1, z: 0 }]));
    expect([...w.field.mass]).toEqual([1, 0, 1, 0]);
    expect(w.inSea(1, 0)).toBe(false);
    w.setSolid(fluidSolidMask(l, []));
    expect([...w.field.mass]).toEqual([1, 1, 1, 0]);
  });

  it("a sea alone runs no step", () => {
    const w = world(terrain([[-1, -1, 0]]));
    w.setSea(seaAt(0), true);
    const v = w.field.version;
    expect(w.active).toBe(false);
    expect(w.step()).toBe(false);
    expect(w.field.version).toBe(v);
  });

  it("hazardAt: full only over the camera, with the sea's dice and source; other fluid keeps its rule", () => {
    const w = world(terrain([[-4, -3, 2]]));
    w.setSea(seaAt(0), true);
    expect(w.hazardAt(0, 0)).toMatchObject({ level: 28, full: true, drowns: "2d4", sourceId: "sea" });
    expect(w.hazardAt(1, 0)).toMatchObject({ level: 21, full: false });
    w.add(2, 0, "water", 1);
    expect(w.hazardAt(2, 0)).toMatchObject({ level: 7, full: true, drowns: "1d6", sourceId: "fluid" });
  });

  it("encode and load round trip while it moves; its cells are saved dry", () => {
    const l = terrain([[-3, -1, W, 2]]);
    const w = world(l);
    w.setSea(seaAt(0), false);
    w.add(3, 0, "acid", 1);
    const save = JSON.parse(JSON.stringify(w.encode()!));
    expect(save.sea).toEqual({ ...seaAt(0), surface: -14, falling: false });
    const parsed = parseFluidSave(save, 4, 1, "test");
    expect([...parsed.mass]).toEqual([0, 0, 0, 1]);
    const b = world(l);
    b.load(parsed);
    expect([...b.field.mass]).toEqual([...w.field.mass]);
    expect(b.sea).toEqual(w.sea);
    for (const x of [w, b]) x.setSea(null, false);
    expect(b.sea).toEqual(w.sea);
    // Loading over a world that had a sea doesn't dry the loaded fluid.
    const c = world(terrain([[0, 0, 0, 0]]));
    c.setSea(seaAt(1), true);
    c.load(parseFluidSave({ ...save, sea: undefined }, 4, 1, "test"));
    expect([...c.field.mass]).toEqual([0, 0, 0, 1]);
  });

  it("a bad saved sea is refused with a readable Error", () => {
    const w = world(terrain([[-1, 0]]));
    w.setSea(seaAt(0), true);
    const save = w.encode()!;
    const bad = (over: object, message: RegExp) => expect(() => parseFluidSave({ ...save, sea: { ...save.sea, ...over } }, 2, 1, "test")).toThrow(message);
    bad({ surface: 1.5 }, /sea\.surface must be a whole number from -700 to 700/);
    bad({ surface: 701 }, /sea\.surface/);
    bad({ levelsPerTurn: 71 }, /sea\.levelsPerTurn/);
    bad({ drowns: "lots" }, /sea\.drowns/);
    bad({ type: 4 }, /sea\.type/);
    bad({ falling: 1 }, /sea\.falling/);
    expect(() => parseFluidSave({ ...save, sea: 4 }, 2, 1, "test")).toThrow(/sea must be an object/);
    expect(() => parseFluidSave({ ...save, seaHost: {} }, 2, 1, "test")).toThrow(/seaHost\.type/);
    expect(parseFluidSave({ ...save, seaHost: null }, 2, 1, "test").seaHost).toBeNull();
    expect("seaHost" in parseFluidSave(save, 2, 1, "test")).toBe(false);
  });
});
