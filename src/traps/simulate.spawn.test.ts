/** Rest points in the simulator: no state, and ambush copies (spawnMonster, spawned, snapshots). */
import { describe, expect, it } from "vitest";
import { makeRng } from "atomic-core";
import { createLevel } from "../model/ops";
import type { CellRef, Level, Link, PlacedObject } from "../model/types";
import { defaultProps, getTrapType } from "./registry";
import { createSimulator } from "./simulate";
import type { Rng } from "./dice";

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } });
const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "8", dormant: "absent", ...props } });
const link = (from: string, to: string): Link => ({ id: `${from}-${to}`, from, to, action: "activate" });

/** A 16×16 level with the cells listed dug out. */
function level(objects: PlacedObject[], links: Link[], cells: CellRef[]): Level {
  const l = createLevel("T", 16, 16);
  l.objects = objects;
  l.links = links;
  for (const c of cells) l.cells.solid[c.z * l.width + c.x] = 0;
  return l;
}
const row = (z: number, x0: number, x1: number): CellRef[] => Array.from({ length: x1 - x0 + 1 }, (_, i) => ({ x: x0 + i, z }));
/** Path distance along a corridor row. */
const dist = (a: CellRef, b: CellRef) => Math.abs(a.x - b.x) + Math.abs(a.z - b.z);
/** An rng that counts its calls. */
function counting(seed = 1): { rng: Rng; calls: () => number } {
  const r = makeRng(seed);
  let n = 0;
  return { rng: () => { n++; return r(); }, calls: () => n };
}

describe("rest points in the simulator", () => {
  it("have no state, and their links release nothing", () => {
    const l = level([trap("rp", "restPoint", 2, 5), monster("g", 8, 5)], [link("rp", "g")], row(5, 1, 10));
    const sim = createSimulator(l, makeRng(1));
    expect(sim.stateOf("rp")).toBeUndefined();
    sim.step({ turn: 1, player: { x: 2, z: 5 }, prev: { x: 1, z: 5 }, interact: { x: 2, z: 5 } });
    expect(sim.monsterState("g")!.dormant).toBe(true);
  });
});

describe("spawnMonster", () => {
  it("puts a hostile, chasing copy at path distance 2-3 from the party, skipping walls, monsters and the party", () => {
    const l = level([monster("g", 14, 5), monster("block", 4, 5, { dormant: "no" })], [], row(5, 1, 14));
    const sim = createSimulator(l, makeRng(3));
    const party = { x: 6, z: 5 };
    // Distance 2-3 along the row: x 3 (the search crosses the blocker at x 4, which holds its cell), 8 and 9.
    for (let n = 1; n <= 3; n++) {
      const o = sim.spawnMonster("g", party, 7)!;
      expect(o.id).toBe(`g~spawn${n}`);
      const ms = sim.monsterState(o.id)!;
      expect([2, 3]).toContain(dist(ms, party));
      expect(ms).toMatchObject({ dead: false, dormant: false, hostile: true, behaviour: "chase" });
      expect(ms.x === 4 && ms.z === 5).toBe(false);
      expect(o.props).toMatchObject({ dormant: "no", hostile: true, behaviour: "chase" });
    }
    expect(sim.spawned().map((o) => sim.monsterState(o.id)!.x).sort()).toEqual([3, 8, 9]);
    // Those taken: then distance 4-6.
    const far = sim.spawnMonster("g", party, 7)!;
    expect([4, 5, 6]).toContain(dist(sim.monsterState(far.id)!, party));
    expect(sim.spawned().map((o) => o.id)).toEqual(["g~spawn1", "g~spawn2", "g~spawn3", "g~spawn4"]);
    expect(sim.monsterState("g")!.dormant).toBe(true); // the template stays dormant
  });

  it("falls back to distance 1, and uses no rng when there is no room", () => {
    const l = level([monster("g", 3, 5)], [], row(5, 1, 3));
    const { rng, calls } = counting();
    const sim = createSimulator(l, rng);
    const before = calls();
    // Party at x 2 in a 3-cell corridor: x 1 and x 3 are distance 1 (the template at x 3 is absent, so free).
    const o = sim.spawnMonster("g", { x: 2, z: 5 }, 1)!;
    expect(dist(sim.monsterState(o.id)!, { x: 2, z: 5 })).toBe(1);
    expect(calls()).toBeGreaterThan(before);
    const o2 = sim.spawnMonster("g", { x: 2, z: 5 }, 1)!;
    expect(dist(sim.monsterState(o2.id)!, { x: 2, z: 5 })).toBe(1);
    const n = calls();
    expect(sim.spawnMonster("g", { x: 2, z: 5 }, 1)).toBeUndefined();
    expect(calls()).toBe(n);
  });

  it("throws for an id that isn't a placed monster", () => {
    const sim = createSimulator(level([monster("g", 3, 5)], [], row(5, 1, 8)), makeRng(1));
    expect(() => sim.spawnMonster("nope", { x: 5, z: 5 }, 1)).toThrow(/isn't a placed monster/);
  });

  it("a copy acts (heads for the party) and can be killed", () => {
    const pit = { ...trap("p", "pit", 1, 3, { damage: "99", saveVs: "none", rearm: "always", hidden: false }), area: row(5, 1, 14) };
    const l = level([monster("g", 14, 5, { hitDice: "4" }), pit], [], [...row(5, 1, 14), { x: 1, z: 3 }]);
    const sim = createSimulator(l, makeRng(2));
    const party = { x: 6, z: 5 };
    const o = sim.spawnMonster("g", party, 1)!;
    const start = dist(sim.monsterState(o.id)!, party);
    expect(sim.monsterState(o.id)!.maxHp).toBe(4);
    let moved = false;
    for (let t = 2; t < 8; t++) {
      const evs = sim.step({ turn: t, player: party, prev: party });
      if (evs.some((e) => e.move?.id === o.id)) moved = true;
    }
    expect(moved).toBe(true);
    expect(dist(sim.monsterState(o.id)!, party)).toBeLessThan(start);
    sim.fire("p", 9, { x: 1, z: 3 });
    expect(sim.monsterState(o.id)!.dead).toBe(true);
    expect(sim.spawned().map((s) => s.id)).toEqual([o.id]); // dead copies stay listed
  });
});

describe("snapshots with ambush copies", () => {
  const mk = () => level([monster("g", 14, 5), monster("h", 13, 5)], [], row(5, 1, 14));

  it("restore keeps copies (dead ones too), their state and the spawn counter", () => {
    const sim = createSimulator(mk(), makeRng(4));
    const a = sim.spawnMonster("g", { x: 6, z: 5 }, 1)!;
    const b = sim.spawnMonster("h", { x: 6, z: 5 }, 1)!;
    sim.patchMonster(b.id, { hp: 0 });
    const snap = JSON.parse(JSON.stringify(sim.snapshot()));
    const back = createSimulator(mk(), makeRng(99), [], { from: snap });
    expect(back.spawned().map((o) => o.id)).toEqual([a.id, b.id]);
    expect(back.monsterState(a.id)).toEqual(sim.monsterState(a.id));
    expect(back.monsterState(b.id)!.dead).toBe(true);
    expect(back.spawned()[0].props).toMatchObject({ dormant: "no", hostile: true, behaviour: "chase", type: "goblin" });
    expect(back.spawnMonster("g", { x: 6, z: 5 }, 2)!.id).toBe("g~spawn3");
  });

  it("an older snapshot without spawnSeq restores with 0", () => {
    const sim = createSimulator(mk(), makeRng(4));
    const snap = JSON.parse(JSON.stringify(sim.snapshot())) as Record<string, unknown>;
    delete snap.spawnSeq;
    const back = createSimulator(mk(), makeRng(4), [], { from: snap });
    expect(back.spawnMonster("g", { x: 6, z: 5 }, 1)!.id).toBe("g~spawn1");
  });

  it("a copy whose template was deleted is dropped without throwing", () => {
    const sim = createSimulator(mk(), makeRng(4));
    sim.spawnMonster("g", { x: 6, z: 5 }, 1);
    const kept = sim.spawnMonster("h", { x: 6, z: 5 }, 1)!;
    const snap = JSON.parse(JSON.stringify(sim.snapshot())) as { monsters: { $map: [string, unknown][] }; brains: { $map: [string, unknown][] } };
    // The template itself gone from the level and the snapshot (e.g. removed by a load migration).
    snap.monsters.$map = snap.monsters.$map.filter(([id]) => id !== "g");
    snap.brains.$map = snap.brains.$map.filter(([id]) => id !== "g");
    const noG = level([monster("h", 13, 5)], [], row(5, 1, 14));
    const back = createSimulator(noG, makeRng(4), [], { from: snap });
    expect(back.spawned().map((o) => o.id)).toEqual([kept.id]);
    expect(back.monsterState("g~spawn1")).toBeUndefined();
  });

  it("an unknown non-spawn monster id is forgotten too", () => {
    const sim = createSimulator(mk(), makeRng(4));
    const snap = JSON.parse(JSON.stringify(sim.snapshot()));
    const noG = level([monster("h", 13, 5)], [], row(5, 1, 14));
    const back = createSimulator(noG, makeRng(4), [], { from: snap });
    expect(back.monsterState("g")).toBeUndefined();
    expect(back.monsterState("h")).toBeDefined();
  });
});
