import { describe, expect, it } from "vitest";
import { makeRng } from "atomic-core";
import { createLevel } from "../model/ops";
import type { Level, PlacedObject } from "../model/types";
import { DEFAULT_DROPPED_FURNITURE, defaultProps, getTrapType } from "./registry";
import { createSimulator } from "./simulate";

const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "8", behaviour: "chase", ...props } });
const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } });
const loot = (id: string, x: number, z: number): PlacedObject => ({ id, kind: "loot", x, z, props: { type: "chest", gold: "0" } });

function level(objects: PlacedObject[]): Level {
  const l = createLevel("T", 16, 16);
  l.objects = objects;
  for (let z = 2; z < 10; z++) for (let x = 2; x < 10; x++) l.cells.solid[z * l.width + x] = 0;
  return l;
}

describe("Simulator.patchMonster", () => {
  it("clamps hp to 0..maxHp and lowers hp with maxHp", () => {
    const sim = createSimulator(level([monster("g", 4, 4)]), makeRng(1));
    expect(sim.monsterState("g")!.hp).toBe(8);
    expect(sim.patchMonster("g", { hp: 50 }).hp).toBe(8);
    expect(sim.patchMonster("g", { hp: -3 }).hp).toBe(0);
    sim.patchMonster("g", { dead: false });
    expect(sim.patchMonster("g", { maxHp: 5 })).toMatchObject({ hp: 5, maxHp: 5 });
    expect(sim.patchMonster("g", { maxHp: 12, hp: 12 })).toMatchObject({ hp: 12, maxHp: 12 });
  });

  it("hp 0 sets dead, dead clears engaged, and reviving at 0 HP gives full HP", () => {
    const sim = createSimulator(level([monster("g", 4, 4)]), makeRng(1));
    sim.patchMonster("g", { engaged: true });
    expect(sim.engaged()).toEqual(["g"]);
    const s = sim.patchMonster("g", { hp: 0 });
    expect(s).toMatchObject({ dead: true, engaged: false });
    expect(sim.engaged()).toEqual([]);
    expect(sim.monsterAt({ x: 4, z: 4 })).toBeUndefined();
    expect(sim.patchMonster("g", { dead: false })).toMatchObject({ dead: false, hp: 8 });
    expect(sim.patchMonster("g", { dead: true })).toMatchObject({ dead: true, hp: 0 });
  });

  it("moves to a free cell, and rejects off-map, solid or occupied cells without changing anything", () => {
    const sim = createSimulator(level([monster("g", 4, 4), monster("o", 6, 6)]), makeRng(1));
    expect(sim.patchMonster("g", { x: 5, z: 4 })).toMatchObject({ x: 5, z: 4 });
    expect(sim.monsterAt({ x: 5, z: 4 })).toBe("g");
    expect(() => sim.patchMonster("g", { x: 99 })).toThrow(/off the map/);
    expect(() => sim.patchMonster("g", { x: 0, z: 0 })).toThrow(/solid/);
    expect(() => sim.patchMonster("g", { x: 6, z: 6, hp: 1 })).toThrow(/already standing/);
    expect(sim.monsterState("g")).toMatchObject({ x: 5, z: 4, hp: 8 });
  });

  it("rejects the removed bleeding and staggered keys like any unknown key, changing nothing", () => {
    const sim = createSimulator(level([monster("g", 4, 4)]), makeRng(1));
    const before = { ...sim.monsterState("g")! };
    expect(() => sim.patchMonster("g", { bleeding: 2 } as never)).toThrow(/Can't set "bleeding"/);
    expect(() => sim.patchMonster("g", { staggered: 1, hp: 1 } as never)).toThrow(/Can't set "staggered"/);
    expect(sim.monsterState("g")).toEqual(before);
    expect(sim.monsterState("g")).not.toHaveProperty("bleeding");
  });

  it("rejects the removed aggro key like any unknown key", () => {
    const sim = createSimulator(level([monster("g", 4, 4)]), makeRng(1));
    expect(() => sim.patchMonster("g", { aggro: "warrior" } as never)).toThrow(/Can't set "aggro"/);
    expect(sim.monsterState("g")).not.toHaveProperty("aggro");
  });

  it("rejects unknown monsters, unknown keys and impossible engagement", () => {
    const sim = createSimulator(level([monster("g", 4, 4), monster("s", 5, 5, { behaviour: "static" })]), makeRng(1));
    expect(() => sim.patchMonster("nope", { hp: 1 })).toThrow(/No monster/);
    expect(() => sim.patchMonster("g", { behaviour: "guard" } as never)).toThrow(/Can't set/);
    expect(() => sim.patchMonster("s", { engaged: true })).toThrow(/static/);
    sim.patchMonster("g", { hostile: false });
    expect(() => sim.patchMonster("g", { engaged: true })).toThrow(/hostile/);
  });

  it("a monster the patch made stronger fights on with the new numbers", () => {
    const sim = createSimulator(level([monster("g", 5, 4)]), makeRng(3));
    sim.patchMonster("g", { maxHp: 100, hp: 100 });
    sim.step({ turn: 1, player: { x: 4, z: 4 }, prev: { x: 4, z: 4 }, attack: { x: 5, z: 4 } });
    const s = sim.monsterState("g")!;
    expect(s.dead).toBe(false);
    expect(s.hp).toBeGreaterThan(90);
  });
});

describe("Simulator.patchState", () => {
  it("round-trips trap state", () => {
    const sim = createSimulator(level([trap("d", "darts", 4, 4), trap("p", "rotatingPuzzle", 5, 5, { positions: 3 })]), makeRng(1));
    expect(sim.patchState("d", { enabled: false, spent: true, activations: 2, armedAt: 7 })).toMatchObject({ enabled: false, spent: true, activations: 2, armedAt: 7 });
    expect(sim.stateOf("d")).toMatchObject({ enabled: false, spent: true, activations: 2, armedAt: 7 });
    sim.patchState("d", { enabled: true, spent: false });
    expect(sim.stateOf("d")).toMatchObject({ enabled: true, spent: false });
    expect(sim.patchState("p", { position: 2 })).toMatchObject({ position: 2 });
    expect(() => sim.patchState("p", { position: 3 })).toThrow(/0–2/);
  });

  it("validates keys and values, and rejects unknown ids", () => {
    const sim = createSimulator(level([trap("d", "darts", 4, 4), loot("c", 6, 6)]), makeRng(1));
    expect(() => sim.patchState("d", { activations: -1 })).toThrow(/whole number/);
    expect(() => sim.patchState("d", { enabled: "yes" } as never)).toThrow(/true or false/);
    expect(() => sim.patchState("d", { burnUntil: 3 } as never)).toThrow(/Can't set/);
    expect(() => sim.patchState("c", { enabled: true } as never)).toThrow(/on loot/);
    expect(() => sim.patchState("x", { enabled: true })).toThrow(/No trap, loot or furniture/);
  });

  it("locks and unlocks loot", () => {
    const sim = createSimulator(level([loot("c", 6, 6)]), makeRng(1));
    expect(sim.patchState("c", { locked: true })).toEqual({ locked: true, opened: false });
    expect(sim.lootState("c")).toEqual({ locked: true, opened: false });
    const ev = sim.step({ turn: 1, player: { x: 5, z: 6 }, prev: { x: 5, z: 6 }, interact: { x: 6, z: 6 } });
    expect(ev[0]?.text).toMatch(/locked/);
  });
});

describe("Simulator.patchState: falling block pieces", () => {
  const F = (over: Record<string, unknown> = {}) => ({ ...structuredClone(DEFAULT_DROPPED_FURNITURE), ...over });
  const blk = (furniture: unknown) => trap("blk", "fallingBlock", 5, 5, { saveVs: "none", damage: "1", hidden: false, rearm: "always", furniture });

  it("sealed: true drops a new piece only when the newest isn't standing; false removes the newest silently", () => {
    const sim = createSimulator(level([blk(F({ destructible: true, hp: 2 }))]), makeRng(1));
    expect(sim.patchState("blk", { sealed: true })).toMatchObject({ sealed: true, pieces: 1 });
    expect(sim.furnitureState("blk~seal")).toEqual({ hp: 2, maxHp: 2, destroyed: false });
    // Already standing: no new piece.
    expect(sim.patchState("blk", { sealed: true })).toMatchObject({ sealed: true, pieces: 1 });
    sim.fire("blk", 1, { x: 2, z: 2 }); // crushes ~seal, drops ~seal2
    expect(sim.stateOf("blk")).toMatchObject({ sealed: true, pieces: 2 });
    expect(sim.patchState("blk", { sealed: false })).toMatchObject({ sealed: false, pieces: 2 });
    expect(sim.furnitureState("blk~seal2")).toBeUndefined(); // removed: gone, no debris
    expect(sim.furnitureState("blk~seal")).toMatchObject({ destroyed: true }); // the crushed one stays debris
    expect(sim.patchState("blk", { sealed: true })).toMatchObject({ sealed: true, pieces: 3 });
    expect(sim.furnitureState("blk~seal3")).toEqual({ hp: 2, maxHp: 2, destroyed: false });
    // A removed piece survives a snapshot as removed.
    sim.patchState("blk", { sealed: false });
    const again = createSimulator(level([blk(F({ destructible: true, hp: 2 }))]), makeRng(1), [], { from: sim.snapshot() });
    expect(again.stateOf("blk")).toMatchObject({ sealed: false, pieces: 3 });
    expect(again.furnitureState("blk~seal3")).toBeUndefined();
  });

  it("sealed: true on a block with no dropped furniture throws; pieces isn't patchable", () => {
    const sim = createSimulator(level([blk(null)]), makeRng(1));
    expect(() => sim.patchState("blk", { sealed: true })).toThrow("Only a falling block with dropped furniture can have a piece in place");
    expect(() => sim.patchState("blk", { pieces: 2 } as never)).toThrow(/Can't set "pieces"/);
    expect(() => sim.patchState("blk", { sealed: 1 as unknown as boolean })).toThrow(/true or false/);
  });

  it("an hp patch works on any standing destructible piece, e.g. ~seal2; destroying an older one leaves sealed", () => {
    const sim = createSimulator(level([blk(F({ destructible: true, hp: 3, blocksMove: false }))]), makeRng(1), [], { furnitureAt: (id) => (id === "blk~seal" ? { x: 7, z: 5 } : undefined) });
    sim.fire("blk", 1, { x: 2, z: 2 });
    sim.fire("blk", 2, { x: 2, z: 2 }); // ~seal stands at (7,5): not crushed
    expect(sim.patchState("blk~seal2", { hp: 1 })).toEqual({ hp: 1, maxHp: 3, destroyed: false });
    expect(sim.patchState("blk~seal", { destroyed: true })).toEqual({ hp: 0, maxHp: 3, destroyed: true });
    expect(sim.stateOf("blk")?.sealed).toBe(true);
    expect(sim.patchState("blk~seal2", { hp: 0 })).toMatchObject({ destroyed: true });
    expect(sim.stateOf("blk")?.sealed).toBe(false);
    // Repairing the newest puts it back in place.
    expect(sim.patchState("blk~seal2", { destroyed: false })).toMatchObject({ destroyed: false, hp: 1 });
    expect(sim.stateOf("blk")?.sealed).toBe(true);
  });

  it("an indestructible piece takes no furniture patch", () => {
    const sim = createSimulator(level([blk(F())]), makeRng(1));
    sim.fire("blk", 1, { x: 2, z: 2 });
    expect(() => sim.patchState("blk~seal", { hp: 0 })).toThrow(/isn't destructible furniture/);
  });
});
