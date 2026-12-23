import { describe, expect, it } from "vitest";
import { FALL_FROM_E, FALL_FROM_N, FALL_FROM_S, FALL_FROM_W } from "atomic-core";
import { fluidFalls, type FluidFallsInput } from "./fluidFalls";

const L = 1 / 7; // mass of one drawn level

/**
 * A 3×3 open grid (index z * 3 + x), all floors 0 and dry unless set. Water is core type 1
 * (minDrop 7), type 2 a static type (minDrop 0), type 3 another foaming type.
 */
function grid(over: Partial<FluidFallsInput> = {}): FluidFallsInput {
  const n = 9;
  return {
    width: 3, height: 3,
    isSolid: new Uint8Array(n), floorElevation: new Float32Array(n),
    before: new Float32Array(n), beforeType: new Uint8Array(n),
    after: new Float32Array(n), afterType: new Uint8Array(n),
    minDrop: [0, 7, 0, 7], levelsPerStep: 7,
    ...over,
  };
}
const set = (a: { [i: number]: number }, i: number, v: number) => { a[i] = v; };
const C = 4; // the centre cell (1, 1)
const W = 3, E = 5, N = 1, S = 7;

/** The ledge west of the centre (one step up) holds `levels` of `type` before, and loses `lost` mass. */
function ledge(o: FluidFallsInput, levels: number, lost = L, type = 1) {
  set(o.floorElevation, W, 1);
  set(o.before, W, levels * L);
  set(o.beforeType, W, type);
  set(o.after, W, levels * L - lost);
  set(o.afterType, W, type);
}

describe("fluidFalls", () => {
  it("a one-step ledge pouring into a dry lower cell marks the lower cell from that direction", () => {
    const o = grid();
    ledge(o, 1); // surface 7 + 1 = 8 levels over a dry floor at 0
    const out = fluidFalls(o);
    expect(out[C]).toBe(FALL_FROM_W);
    // The ledge's other lower neighbours, (0, 0) and (0, 2), are marked from it too; nothing else.
    expect(out[0]).toBe(FALL_FROM_S);
    expect(out[6]).toBe(FALL_FROM_N);
    expect([...out].filter((b) => b).length).toBe(3);
  });

  it("the threshold: a drop of 6 levels doesn't foam at minDrop 7, does at 6", () => {
    const o = grid();
    set(o.floorElevation, C, 2 / 7); // the centre's floor is 2 levels up: drop 8 - 2 = 6
    ledge(o, 1);
    expect(fluidFalls(o)[C]).toBe(0);
    expect(fluidFalls({ ...o, minDrop: [0, 6, 0, 7] })[C]).toBe(FALL_FROM_W);
  });

  it("the landing pool's surface counts", () => {
    const o = grid();
    ledge(o, 1); // surface 8
    set(o.after, C, 2 * L); // the pool below at 2 levels: drop 6
    set(o.afterType, C, 1);
    expect(fluidFalls(o)[C]).toBe(0);
    set(o.after, C, L); // 1 level: drop 7
    expect(fluidFalls(o)[C]).toBe(FALL_FROM_W);
  });

  it("a sunken pit counts its lowered elevation (14 levels below the floor)", () => {
    const o = grid();
    set(o.floorElevation, C, -2);
    set(o.before, E, L); set(o.beforeType, E, 1); set(o.after, E, 0); set(o.afterType, E, 0);
    const out = fluidFalls({ ...o, minDrop: [0, 15, 0, 7] });
    expect(out[C]).toBe(FALL_FROM_E); // 0 + 1 - (-14) = 15
    expect(fluidFalls({ ...o, minDrop: [0, 16, 0, 7] })[C]).toBe(0);
  });

  it("a steady waterfall (the ledge refilled each turn) is detected from the masses around the step", () => {
    const o = grid();
    ledge(o, 7, 3 * L); // a source keeps the ledge full: it loses 3 levels in every step
    expect(fluidFalls(o)[C]).toBe(FALL_FROM_W);
  });

  it("a thin film stuck on the ledge (no loss) gives no bit; a deeper unchanged ledge is a steady pour", () => {
    const o = grid();
    ledge(o, 0.25, 0); // ~0.036 mass: drawn as level 1, but the sim has stopped moving it
    expect(fluidFalls(o)[C]).toBe(0);
    const p = grid();
    ledge(p, 3, 0); // 3 levels beside a one-step drop can only be there because it is refilled
    expect(fluidFalls(p)[C]).toBe(FALL_FROM_W);
    const q = grid();
    ledge(q, 0.001 * 7, 0.0005); // nothing visible before the step
    expect(fluidFalls(q)[C]).toBe(0);
  });

  it("flowing between cells on the same floor gives no bit", () => {
    const o = grid();
    set(o.before, W, 7 * L); set(o.beforeType, W, 1); set(o.after, W, 4 * L); set(o.afterType, W, 1);
    expect(fluidFalls({ ...o, minDrop: [0, 1, 0, 7] })[C]).toBe(0);
  });

  it("a static type or minDrop 0 gives no bit", () => {
    const o = grid();
    ledge(o, 3, L, 2);
    expect(fluidFalls(o)[C]).toBe(0);
    const p = grid({ minDrop: [0, 0, 0, 7] });
    ledge(p, 3);
    expect(fluidFalls(p)[C]).toBe(0);
  });

  it("a landing cell holding another type gives no bit", () => {
    const o = grid();
    ledge(o, 3);
    set(o.after, C, L * 0.5); set(o.afterType, C, 3);
    expect(fluidFalls(o)[C]).toBe(0);
  });

  it("a solid neighbour or landing cell is ignored", () => {
    const o = grid();
    ledge(o, 3);
    set(o.isSolid, W, 1);
    expect(fluidFalls(o)[C]).toBe(0);
    const p = grid();
    ledge(p, 3);
    set(p.isSolid, C, 1);
    expect(fluidFalls(p)[C]).toBe(0);
  });

  it("several directions into one cell set several bits", () => {
    const o = grid();
    for (const u of [N, S, W, E]) {
      set(o.floorElevation, u, 1);
      set(o.before, u, 2 * L); set(o.beforeType, u, 1); set(o.after, u, L); set(o.afterType, u, 1);
    }
    const out = new Uint8Array(9).fill(9);
    expect(fluidFalls(o, out)).toBe(out);
    expect(out[C]).toBe(FALL_FROM_N | FALL_FROM_S | FALL_FROM_W | FALL_FROM_E);
    expect(out[8]).toBe(FALL_FROM_N | FALL_FROM_W); // from the south and east ledges
    expect(fluidFalls(grid(), out)[C]).toBe(0); // a reused array is cleared
  });
});
