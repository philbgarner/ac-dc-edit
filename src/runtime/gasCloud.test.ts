/** The per-level gas world: puff shape, spread, fade, walls and doors, two clouds, save and load. */
import { describe, expect, it } from "vitest";
import { createGasWorld, MAX_GAS_CLOUDS, type GasWorld } from "./gasCloud";
import { parseGasSave } from "./gasSave";
import { GAS_THRESHOLD } from "../traps/gas";

/** A W×H grid with a solid border and every listed cell (or the whole inside) open. */
function mask(w: number, h: number, open?: (x: number, z: number) => boolean): Uint8Array {
  const m = new Uint8Array(w * h).fill(1);
  for (let z = 1; z < h - 1; z++) for (let x = 1; x < w - 1; x++) if (!open || open(x, z)) m[z * w + x] = 0;
  return m;
}
/** A 15×15 open room inside a solid border (17×17 grid). */
const W = 17, H = 17;
const room = () => createGasWorld({ width: W, height: H, solid: mask(W, H) });
const C = 8; // the room's middle
function all(w: GasWorld, width = W, height = H) {
  const out: { x: number; z: number; sourceId: string; density: number }[] = [];
  for (let z = 0; z < height; z++) for (let x = 0; x < width; x++) { const g = w.densityAt(x, z); if (g) out.push({ x, z, ...g }); }
  return out;
}
const total = (w: GasWorld, id?: string) => all(w).filter((g) => !id || g.sourceId === id).reduce((s, g) => s + g.density, 0);
const visible = (w: GasWorld) => all(w).filter((g) => g.density >= GAS_THRESHOLD);

describe("puff", () => {
  it("a puff of 9 in the middle takes 9 cells in breadth-first order, total mass 9", () => {
    const w = room();
    expect(w.puff("g", C, C, 9, 6)).toBe(9);
    const cells = all(w);
    expect(cells).toHaveLength(9);
    const keys = cells.map((g) => `${g.x - C},${g.z - C}`).sort();
    // The start, its 4 neighbours, then the first 4 found at distance 2 (N's N, E, W; then E's E).
    expect(keys).toEqual(["-1,-1", "-1,0", "0,-1", "0,-2", "0,0", "0,1", "1,-1", "1,0", "2,0"].sort());
    expect(total(w)).toBeCloseTo(9, 5);
    expect(w.active).toBe(true);
  });

  it("a puff of 9 in a 1×3 dead end takes 3 cells, 3 each", () => {
    const w = createGasWorld({ width: 5, height: 3, solid: mask(5, 3) });
    expect(w.puff("g", 1, 1, 9, 6)).toBe(3);
    expect(all(w, 5, 3).map((g) => g.density)).toEqual([3, 3, 3]);
  });

  it("a puff on a solid cell (or off the map) changes nothing", () => {
    const w = room();
    expect(w.puff("g", 0, 0, 9, 6)).toBe(0);
    expect(w.puff("g", -1, 3, 9, 6)).toBe(0);
    expect(w.active).toBe(false);
    expect(w.encode()).toBeNull();
  });
});

describe("spread", () => {
  it("after one step at least 13 cells are at or above the threshold", () => {
    const w = room();
    w.puff("g", C, C, 9, 6);
    w.step();
    expect(visible(w).length).toBeGreaterThanOrEqual(13);
  });

  it("with Fades over 6, no gas that counts (at or above the threshold) is ever more than 4 cells (Chebyshev) from the trap", () => {
    // Levelling carries harmless, undrawn traces (below GAS_THRESHOLD) further; only gas that counts is bounded.
    const w = room();
    w.puff("g", C, C, 9, 6);
    for (let t = 0; t < 7; t++) { // the puff turn's step, then 6 fading steps
      w.step();
      for (const g of visible(w)) expect(Math.max(Math.abs(g.x - C), Math.abs(g.z - C)), `step ${t + 1}`).toBeLessThanOrEqual(4);
    }
    expect(w.active).toBe(false);
  });

  it("levelling conserves mass (no fade to speak of with Fades over 99)", () => {
    const w = room();
    w.puff("g", C, C, 9, 99);
    w.step(); // the puff turn: spread only
    expect(total(w)).toBeCloseTo(9, 3);
    let fade = 1;
    for (let t = 99; t > 96; t--) {
      w.step();
      fade *= (t - 1) / t;
      expect(total(w)).toBeCloseTo(9 * fade, 3);
    }
  });
});

describe("fade", () => {
  it("with Fades over 3: the puff turn's step only spreads, then the total falls to about 2/3, 1/3, then nothing", () => {
    const w = room();
    w.puff("g", C, C, 9, 3);
    w.step(); // the turn it goes off: spread, no fade (exposed on 3 turns in all)
    expect(total(w)).toBeCloseTo(9, 2);
    w.step();
    expect(total(w)).toBeCloseTo(6, 2);
    w.step();
    expect(total(w)).toBeCloseTo(3, 2);
    w.step();
    expect(total(w)).toBe(0);
    expect(w.active).toBe(false);
    expect(w.clouds()).toEqual([]);
    expect(w.step()).toBe(false);
  });

  it("with Fades over 1 the cloud is still there after the puff turn's step (exposed once), then gone", () => {
    const w = room();
    w.puff("g", C, C, 9, 1);
    w.step();
    expect(total(w)).toBeCloseTo(9, 2);
    w.step();
    expect(total(w)).toBe(0);
    expect(w.active).toBe(false);
  });
});

describe("walls and doors", () => {
  // Two 5×5 rooms split by a wall at x = 6 with a one-cell gap at (6,4).
  const split = (gap: boolean) => mask(13, 9, (x, z) => x !== 6 || (gap && z === 4));
  it("gas passes a one-cell gap", () => {
    const w = createGasWorld({ width: 13, height: 9, solid: split(true) });
    w.puff("g", 4, 4, 20, 99);
    for (let t = 0; t < 6; t++) w.step();
    expect(all(w, 13, 9).some((g) => g.x > 6)).toBe(true);
  });

  it("closing the gap: nothing new crosses, and the gas on it moves to its open neighbours", () => {
    const w = createGasWorld({ width: 13, height: 9, solid: split(true) });
    w.puff("g", 6, 4, 1, 99);
    expect(w.densityAt(6, 4)!.density).toBe(1);
    expect(w.setSolid(split(false))).toBe(true);
    expect(w.setSolid(split(false))).toBe(false);
    expect(w.densityAt(6, 4)).toBeNull();
    expect(w.densityAt(5, 4)!.density).toBeCloseTo(0.5);
    expect(w.densityAt(7, 4)!.density).toBeCloseTo(0.5);
    const left = () => all(w, 13, 9).filter((g) => g.x < 6).reduce((s, g) => s + g.density, 0);
    const right = () => all(w, 13, 9).filter((g) => g.x > 6).reduce((s, g) => s + g.density, 0);
    const before = [left(), right()];
    for (let t = 0; t < 5; t++) w.step();
    // Each side only fades (99 turns: a tiny share a turn): nothing crosses the closed gap.
    expect(left()).toBeLessThanOrEqual(before[0]! + 1e-4);
    expect(right()).toBeLessThanOrEqual(before[1]! + 1e-4);
    expect(left()).toBeGreaterThan(0.4);
  });
});

describe("two clouds", () => {
  it("never share a cell", () => {
    const w = room();
    w.puff("a", 5, C, 9, 6);
    w.puff("b", 8, C, 9, 6);
    for (let t = 0; t < 4; t++) {
      w.step();
      const owners = new Map<string, string>();
      for (const g of all(w)) {
        const k = `${g.x},${g.z}`;
        expect(owners.has(k)).toBe(false);
        owners.set(k, g.sourceId);
      }
    }
    expect(new Set(all(w).map((g) => g.sourceId))).toEqual(new Set(["a", "b"]));
  });

  it("a re-puff from the same trap resets its fade and adds mass", () => {
    const w = room();
    w.puff("a", C, C, 9, 3);
    w.step();
    w.step();
    const before = total(w);
    w.puff("a", C, C, 9, 3);
    expect(total(w)).toBeCloseTo(before + 9, 3);
    expect(w.encode()!.clouds).toEqual([{ id: "a", turnsLeft: 3 }]);
  });

  it("a 16th source takes over the slot with the fewest turns left, keeping its gas", () => {
    const w = createGasWorld({ width: 40, height: 3, solid: mask(40, 3) });
    for (let k = 0; k < MAX_GAS_CLOUDS; k++) w.puff(`t${k}`, 1 + 2 * k, 1, 1, k === 7 ? 2 : 10);
    const gasOf7 = w.densityAt(15, 1)!;
    expect(gasOf7.sourceId).toBe("t7");
    w.puff("new", 35, 1, 1, 5);
    expect(w.densityAt(15, 1)).toEqual({ sourceId: "new", density: gasOf7.density });
    expect(w.densityAt(35, 1)!.sourceId).toBe("new");
    expect(w.encode()!.clouds[7]).toEqual({ id: "new", turnsLeft: 5 });
    expect(w.encode()!.clouds.every((c) => c !== null)).toBe(true);
  });
});

describe("save and load", () => {
  it("encode then load reproduces the gas exactly, and the next step matches a world that never saved", () => {
    const a = room();
    a.puff("g", C, C, 9, 6);
    a.puff("h", 3, 3, 4, 4);
    a.step();
    a.step();
    const save = JSON.parse(JSON.stringify(a.encode()));
    const b = room();
    b.load(parseGasSave(save, W, H)!, () => true);
    expect(all(b)).toEqual(all(a));
    a.step();
    b.step();
    expect(all(b)).toEqual(all(a));
    expect(b.encode()).toEqual(a.encode());
  });

  it("load drops a cloud its keep rejects, and only that one", () => {
    const a = room();
    a.puff("g", C, C, 9, 6);
    a.puff("h", 3, 3, 4, 4);
    const b = room();
    b.load(parseGasSave(a.encode(), W, H)!, (id) => id !== "h");
    expect(new Set(all(b).map((g) => g.sourceId))).toEqual(new Set(["g"]));
    expect(total(b, "g")).toBeCloseTo(9, 5);
  });

  it("load onto a mask where a gassy cell is now solid drops that cell's gas and keeps the rest", () => {
    const a = room();
    a.puff("g", C, C, 9, 6);
    const solid = mask(W, H, (x, z) => !(x === C && z === C));
    const b = createGasWorld({ width: W, height: H, solid });
    b.load(parseGasSave(a.encode(), W, H)!, () => true);
    expect(b.densityAt(C, C)).toBeNull();
    expect(total(b)).toBeCloseTo(8, 5);
  });

  it("clouds() lists visible cells per cloud with their masses", () => {
    const w = room();
    w.puff("g", C, C, 2, 6);
    expect(w.clouds()).toEqual([{ sourceId: "g", cells: [{ x: C, z: C - 1 }, { x: C, z: C }], density: [1, 1] }]);
  });
});
