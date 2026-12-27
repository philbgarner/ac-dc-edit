/** Level.maxStep in the simulator: monsters, NPCs and rolling furniture at ledges. */
import { describe, expect, it } from "vitest";
import { makeRng } from "atomic-core";
import { createLevel } from "../model/ops";
import type { CellRef, Level, PlacedObject } from "../model/types";
import { DEFAULT_DROPPED_FURNITURE, defaultProps, getTrapType } from "./registry";
import { rollPath } from "./roll";
import { createSimulator, type SimEvent, type Simulator } from "./simulate";

const monster = (x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id: "g", kind: "monster", x, z, props: { type: "goblin", hitDice: "50", armourClass: 7, damage: "1", sightRange: 12, leash: 0, behaviour: "chase", hostile: true, ...props } });

/** Row 5 open from x 1 to 10, its floor raised to `h` from x 6 on. */
function ledge(objects: PlacedObject[], h: number, maxStep: number | undefined): Level {
  const l = createLevel("T", 16, 16);
  l.objects = objects;
  for (let x = 1; x <= 10; x++) {
    l.cells.solid[5 * 16 + x] = 0;
    l.cells.floorH[5 * 16 + x] = x >= 6 ? h : 0;
  }
  if (maxStep !== undefined) l.maxStep = maxStep;
  return l;
}
function run(sim: Simulator, turns: number, player: CellRef): SimEvent[] {
  const out: SimEvent[] = [];
  for (let turn = 1; turn <= turns; turn++) out.push(...sim.step({ turn, player, prev: player }));
  return out;
}
const at = (sim: Simulator) => { const { x, z } = sim.monsterState("g")!; return { x, z }; };

describe("monsters at a ledge", () => {
  it.each([[3, 2, 5], [-3, 2, 5], [2, 2, 8], [3, undefined, 8]])("a floor %i steps away with limit %s: a chaser gets to x %i", (h, max, x) => {
    const sim = createSimulator(ledge([monster(2, 5)], h, max), makeRng(1));
    run(sim, 12, { x: 9, z: 5 });
    expect(at(sim)).toEqual({ x, z: 5 });
  });

  it("takes the way round, judging each step from the cell before it", () => {
    const l = ledge([monster(5, 5)], 4, 2);
    // A ramp beside the ledge: (5,6) 0, (6,6) 2, up to (6,5) 4.
    [[5, 0], [6, 2]].forEach(([x, h]) => { l.cells.solid[6 * 16 + x!] = 0; l.cells.floorH[6 * 16 + x!] = h!; });
    const sim = createSimulator(l, makeRng(1));
    const moves = run(sim, 10, { x: 9, z: 5 }).filter((e) => e.kind === "move").map((e) => e.move!.to);
    expect(moves).toEqual([{ x: 5, z: 6 }, { x: 6, z: 6 }, { x: 6, z: 5 }, { x: 7, z: 5 }, { x: 8, z: 5 }]);
  });

  it("still attacks a party beside it across the ledge, without stepping", () => {
    const sim = createSimulator(ledge([monster(5, 5)], 9, 0), makeRng(1));
    const evs = run(sim, 4, { x: 6, z: 5 });
    expect(evs.some((e) => e.kind === "combat")).toBe(true);
    expect(at(sim)).toEqual({ x: 5, z: 5 });
  });

  it("a charmed follower and a wanderer stay on their side", () => {
    const c = createSimulator(ledge([monster(2, 5)], 3, 2), makeRng(1));
    c.patchMonster("g", { charmed: true });
    run(c, 12, { x: 9, z: 5 });
    expect(at(c)).toEqual({ x: 5, z: 5 });
    const w = createSimulator(ledge([monster(5, 5, { behaviour: "wander", hostile: false })], 3, 2), makeRng(2));
    const xs = run(w, 150, { x: 14, z: 14 }).filter((e) => e.kind === "move").map((e) => e.move!.to.x);
    expect(xs.length).toBeGreaterThan(10);
    expect(Math.max(...xs)).toBe(5);
  });

  it("one that flees doesn't jump off", () => {
    const flee = (max?: number) => {
      const sim = createSimulator(ledge([monster(5, 5, { fleesBelow: 50 })], -5, max), makeRng(1));
      run(sim, 1, { x: 3, z: 5 }); // it spots the party
      sim.patchMonster("g", { hp: 1 });
      // It stepped up to the party, so it runs back to x 5 first, then off the ledge if it may.
      return [2, 3].flatMap((turn) => sim.step({ turn, player: { x: 3, z: 5 }, prev: { x: 3, z: 5 } })).flatMap((e) => (e.move ? [e.move.to.x] : []));
    };
    expect(flee()).toEqual([5, 6]);
    expect(flee(2)).toEqual([5]);
  });

  it("an NPC doesn't amble across", () => {
    const npc: PlacedObject = { id: "n", kind: "npc", x: 5, z: 5, props: { name: "Bob", movement: "tether", leash: 4, speed: 1 } };
    const reach = (max?: number) => Math.max(...run(createSimulator(ledge([npc], 3, max), makeRng(2)), 150, { x: 14, z: 14 }).filter((e) => e.kind === "move").map((e) => e.move!.to.x));
    expect(reach(2)).toBe(5);
    expect(reach()).toBeGreaterThan(5);
  });
});

describe("rolling furniture at a ledge", () => {
  const block: PlacedObject = {
    id: "b", kind: "trap", trapType: "fallingBlock", x: 3, z: 5,
    props: { ...defaultProps(getTrapType("fallingBlock")!.params), furniture: { ...DEFAULT_DROPPED_FURNITURE }, rollEnergy: 99, rollDirection: "east" },
  };
  it.each([[3, 2, 5, "wall"], [2, 2, 10, "wall"], [-9, 2, 10, "wall"], [3, undefined, 10, "wall"]])("floor %i, limit %s: rests at x %i", (h, max, x, why) => {
    const l = ledge([block], h, max);
    expect(rollPath(l, block).slice(-1)[0]).toEqual({ x, z: 5 });
    const sim = createSimulator(l, makeRng(1));
    sim.fire("b", 0, { x: 14, z: 14 });
    const last = run(sim, 15, { x: 14, z: 14 }).filter((e) => e.roll).slice(-1)[0]!;
    expect(last.roll).toMatchObject({ stopped: why, to: { x, z: 5 } });
  });
});
