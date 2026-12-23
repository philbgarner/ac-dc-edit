/** Warding glyphs in the simulator: movement, attacks, engagement, placement, shoves and snapshots. */
import { describe, expect, it } from "vitest";
import { makeRng } from "atomic-core";
import { createLevel } from "../model/ops";
import type { CellRef, Level, Link, PlacedObject } from "../model/types";
import { DEFAULT_DROPPED_FURNITURE, defaultProps, getTrapType, paramsFor } from "./registry";
import { createSimulator, type Combatant, type SimEvent, type Simulator } from "./simulate";
import type { SkillCheck } from "./skillcheck";
import type { Rng } from "./dice";

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}, over: Partial<PlacedObject> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props }, ...over });
const ward = (id: string, x: number, z: number, area: CellRef[] = [], props: Record<string, unknown> = {}) =>
  trap(id, "ward", x, z, props, area.length ? { area } : {});
const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "8", armourClass: 7, damage: "1", sightRange: 10, leash: 0, behaviour: "chase", dormant: "no", ...props } });
const npc = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "npc", x, z, props: { movement: "tether", leash: 3, speed: 1, ...props } });
const link = (from: string, to: string, action: Link["action"] = "activate"): Link => ({ id: `${from}-${to}-${action}`, from, to, action });

/** A 16×16 level with the cells listed dug out. */
function level(objects: PlacedObject[], cells: CellRef[], links: Link[] = []): Level {
  const l = createLevel("T", 16, 16);
  l.objects = objects;
  l.links = links;
  for (const c of cells) l.cells.solid[c.z * l.width + c.x] = 0;
  return l;
}
const row = (z: number, x0: number, x1: number): CellRef[] => Array.from({ length: x1 - x0 + 1 }, (_, i) => ({ x: x0 + i, z }));
const rect = (x0: number, z0: number, x1: number, z1: number): CellRef[] => { const out: CellRef[] = []; for (let z = z0; z <= z1; z++) out.push(...row(z, x0, x1)); return out; };
const pos = (sim: Simulator, id: string): CellRef => { const s = sim.monsterState(id)!; return { x: s.x, z: s.z }; };
const key = (c: CellRef) => `${c.x},${c.z}`;
const hero = (over: Partial<Combatant> = {}): Combatant => ({ ac: 9, attackBonus: 0, damage: "1d6", down: false, ...over });
/** The party stands at `at` for turns `from`..`to`; returns every event and the monster's cells after each turn. */
function stand(sim: Simulator, at: CellRef, from: number, to: number, id = "g", extra: { party?: Combatant } = {}) {
  const evs: SimEvent[] = [];
  const cells: CellRef[] = [];
  for (let t = from; t <= to; t++) {
    evs.push(...sim.step({ turn: t, player: at, prev: at, ...extra }));
    cells.push(pos(sim, id));
  }
  return { evs, cells };
}
const monsterAttacks = (evs: SimEvent[]) => evs.filter((e) => e.combat?.by === "monster");
/** An rng that counts its calls. */
function counting(seed = 1): { rng: Rng; calls: () => number } {
  const r = makeRng(seed);
  let n = 0;
  return { rng: () => { n++; return r(); }, calls: () => n };
}

describe("monsters and warding glyphs: movement", () => {
  it("a chasing monster in a corridor stops before the glyph and never enters it", () => {
    const sim = createSimulator(level([ward("w", 5, 5), monster("g", 10, 5)], row(5, 1, 12)), makeRng(1));
    const { cells } = stand(sim, { x: 2, z: 5 }, 1, 12);
    expect(cells.some((c) => c.x === 5)).toBe(false);
    expect(cells[cells.length - 1]).toEqual({ x: 6, z: 5 });
  });

  it("with a way round, it paths round the glyph", () => {
    const sim = createSimulator(level([ward("w", 5, 5), monster("g", 9, 5)], rect(1, 4, 10, 6)), makeRng(1));
    const { cells } = stand(sim, { x: 2, z: 5 }, 1, 12);
    expect(cells.some((c) => c.x === 5 && c.z === 5)).toBe(false);
    const end = cells[cells.length - 1];
    expect(Math.abs(end.x - 2) + Math.abs(end.z - 5)).toBe(1);
  });

  it("a wandering monster never steps onto a glyph", () => {
    const area = rect(4, 4, 6, 6).filter((c) => !(c.x === 4 && c.z === 4));
    const cells = [...rect(1, 1, 9, 9), { x: 14, z: 14 }];
    const sim = createSimulator(level([ward("w", 4, 4, area), monster("g", 1, 1, { behaviour: "wander", hostile: false })], cells), makeRng(7));
    const { cells: visited } = stand(sim, { x: 14, z: 14 }, 1, 300);
    const seen = new Set(visited.map(key));
    expect(seen.size).toBeGreaterThan(20);
    for (const c of rect(4, 4, 6, 6)) expect(seen.has(key(c)), key(c)).toBe(false);
  });

  it("a smashing monster doesn't smash furniture on a glyph", () => {
    const crate: PlacedObject = { id: "c", kind: "decoration", x: 6, z: 5, props: { ...defaultProps(paramsFor("decoration")), type: "crate", destructible: true, hp: 5 } };
    const l = level([ward("w", 6, 5), crate, monster("g", 9, 5, { smashesFurniture: true })], row(5, 1, 12));
    const sim = createSimulator(l, makeRng(1));
    const walkable = (x: number, z: number) => !l.cells.solid[z * l.width + x] && !(x === 6 && z === 5);
    const evs: SimEvent[] = [];
    for (let t = 1; t <= 8; t++) evs.push(...sim.step({ turn: t, player: { x: 2, z: 5 }, prev: { x: 2, z: 5 }, walkable }));
    expect(evs.some((e) => e.furniture)).toBe(false);
    expect(sim.furnitureState("c")).toMatchObject({ hp: 5, destroyed: false });
    expect(pos(sim, "g")).toEqual({ x: 7, z: 5 });
  });

  it("a monster at the centre of a 3x3 glyph gets out in two moves and never goes back in", () => {
    const area = rect(3, 3, 5, 5).filter((c) => !(c.x === 3 && c.z === 3));
    const inWard = (c: CellRef) => c.x >= 3 && c.x <= 5 && c.z >= 3 && c.z <= 5;
    const sim = createSimulator(level([ward("w", 3, 3, area), monster("g", 4, 4)], rect(1, 1, 7, 7)), makeRng(1));
    const first = stand(sim, { x: 4, z: 1 }, 1, 2);
    expect(first.cells).toEqual([{ x: 4, z: 3 }, { x: 4, z: 2 }]);
    // The party goes to the far side, straight through the glyph from it: the monster goes round.
    const after = stand(sim, { x: 4, z: 7 }, 3, 20);
    expect(after.cells.some(inWard)).toBe(false);
    const end = after.cells[after.cells.length - 1];
    expect(Math.abs(end.x - 4) + Math.abs(end.z - 7)).toBe(1);
  });

  it("a leashed monster whose home is warded stops walking home next to it and hunts again", () => {
    const sim = createSimulator(level([ward("w", 6, 5), monster("g", 6, 5, { leash: 2 })], row(5, 1, 12)), makeRng(1));
    // Steps off its warded home to fight the party at (3,5).
    expect(stand(sim, { x: 3, z: 5 }, 1, 3).cells).toEqual([{ x: 5, z: 5 }, { x: 4, z: 5 }, { x: 4, z: 5 }]);
    // The party backs off out of its territory: it follows, gives up and walks back beside home.
    const back = stand(sim, { x: 1, z: 5 }, 4, 8).cells;
    expect(back.some((c) => c.x === 6)).toBe(false);
    expect(back[back.length - 1]).toEqual({ x: 5, z: 5 });
    // Back in its territory: it hunts again instead of still trying to reach home.
    expect(stand(sim, { x: 3, z: 5 }, 9, 9).cells).toEqual([{ x: 4, z: 5 }]);
  });

  it("a charmed monster follows the party across a glyph", () => {
    const sim = createSimulator(level([ward("w", 5, 5), monster("g", 8, 5)], row(5, 1, 12)), makeRng(1));
    sim.patchMonster("g", { charmed: true });
    const { cells } = stand(sim, { x: 2, z: 5 }, 1, 8);
    expect(cells.some((c) => c.x === 5)).toBe(true);
    expect(cells[cells.length - 1]).toEqual({ x: 3, z: 5 });
  });

  it("an Ignores wards monster steps on, attacks and engages", () => {
    const sim = createSimulator(level([ward("w", 3, 5, [{ x: 4, z: 5 }, { x: 5, z: 5 }]), monster("g", 7, 5, { ignoresWards: true })], row(5, 1, 12)), makeRng(1));
    const { evs, cells } = stand(sim, { x: 3, z: 5 }, 1, 6);
    expect(cells[cells.length - 1]).toEqual({ x: 4, z: 5 });
    expect(monsterAttacks(evs).length).toBeGreaterThan(0);
    expect(sim.engaged()).toEqual(["g"]);
  });

  it("an NPC steps onto a glyph", () => {
    const sim = createSimulator(level([ward("w", 5, 5, rect(4, 4, 6, 6).filter((c) => !(c.x === 5 && c.z === 5))), npc("n", 5, 5, { leash: 1 })], rect(1, 1, 9, 9)), makeRng(3));
    const seen = new Set<string>();
    for (let t = 1; t <= 60; t++) {
      sim.step({ turn: t, player: { x: 1, z: 1 }, prev: { x: 1, z: 1 } });
      const s = sim.npcState("n")!;
      seen.add(key(s));
    }
    // Its tether keeps it on the glyph's 3x3: it moves around on warded cells.
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe("a party on a warding glyph", () => {
  it("an adjacent hostile monster neither attacks nor engages", () => {
    const checks: SkillCheck[] = [];
    const sim = createSimulator(level([ward("w", 3, 5), monster("g", 4, 5)], row(5, 1, 12)), makeRng(1), [], { onCheck: (c) => checks.push(c) });
    const { evs } = stand(sim, { x: 3, z: 5 }, 1, 4, "g", { party: hero() });
    expect(evs.some((e) => e.combat || e.kind === "damage")).toBe(false);
    expect(checks).toEqual([]);
    expect(sim.engaged()).toEqual([]);
    expect(pos(sim, "g")).toEqual({ x: 4, z: 5 });
  });

  it("an engaged monster breaks off when the party steps onto a glyph", () => {
    const sim = createSimulator(level([ward("w", 3, 4), monster("g", 4, 5)], [...row(5, 1, 12), { x: 3, z: 4 }]), makeRng(1));
    stand(sim, { x: 3, z: 5 }, 1, 1);
    expect(sim.engaged()).toEqual(["g"]);
    const { evs } = stand(sim, { x: 3, z: 4 }, 2, 3);
    expect(evs.find((e) => e.engage?.id === "g")?.engage?.engaged).toBe(false);
    expect(monsterAttacks(evs)).toEqual([]);
    expect(sim.engaged()).toEqual([]);
  });

  it("the party can attack out: the monster is hit, turns hostile and stays out of the fight", () => {
    const sim = createSimulator(level([ward("w", 3, 5), monster("g", 4, 5, { hostile: false, hitDice: "2d8" })], row(5, 1, 12)), makeRng(1));
    const before = sim.monsterState("g")!.hp;
    const evs = sim.step({ turn: 1, player: { x: 3, z: 5 }, prev: { x: 3, z: 5 }, attack: { x: 4, z: 5 }, party: hero({ attackBonus: 30, damage: "1" }) });
    expect(evs.some((e) => e.combat?.by === "party" && e.combat.hit)).toBe(true);
    expect(sim.monsterState("g")).toMatchObject({ hp: before - 1, hostile: true, engaged: false });
    expect(sim.engaged()).toEqual([]);
    expect(monsterAttacks(stand(sim, { x: 3, z: 5 }, 2, 4).evs)).toEqual([]);
  });

  it("a toggle link switches the glyph off (the monster comes on and attacks) and back on", () => {
    const l = level([ward("w", 3, 5), monster("g", 4, 5), trap("lv", "lever", 1, 4)], row(5, 1, 12), [link("lv", "w", "toggle")]);
    const sim = createSimulator(l, makeRng(1));
    expect(monsterAttacks(stand(sim, { x: 3, z: 5 }, 1, 2).evs)).toEqual([]);
    sim.fire("lv", 3, { x: 3, z: 5 });
    expect(sim.stateOf("w")!.enabled).toBe(false);
    expect(monsterAttacks(stand(sim, { x: 3, z: 5 }, 4, 5).evs).length).toBe(2);
    expect(sim.engaged()).toEqual(["g"]);
    sim.fire("lv", 6, { x: 3, z: 5 });
    expect(sim.stateOf("w")!.enabled).toBe(true);
    expect(monsterAttacks(stand(sim, { x: 3, z: 5 }, 7, 8).evs)).toEqual([]);
    expect(sim.engaged()).toEqual([]);
  });

  it("disable lets a waiting monster step on; enable shields again", () => {
    const l = level([ward("w", 4, 5, [{ x: 3, z: 5 }]), monster("g", 6, 5), trap("off", "pressurePlate", 1, 4), trap("on", "pressurePlate", 2, 4)], row(5, 1, 12),
      [link("off", "w", "disable"), link("on", "w", "enable")]);
    const sim = createSimulator(l, makeRng(1));
    const party = { x: 2, z: 5 };
    expect(stand(sim, party, 1, 3).cells[2]).toEqual({ x: 5, z: 5 });
    sim.fire("off", 4, party);
    expect(sim.stateOf("w")!.enabled).toBe(false);
    expect(stand(sim, party, 5, 6).cells[1]).toEqual({ x: 3, z: 5 });
    sim.fire("on", 7, party);
    expect(sim.stateOf("w")!.enabled).toBe(true);
    // Already on the glyph: it may step off but not deeper; the party at (2,5) is unwarded, so it attacks.
    expect(monsterAttacks(stand(sim, party, 8, 8).evs).length).toBe(1);
  });

  it("an activate link and fire() on a glyph do nothing", () => {
    const l = level([ward("w", 3, 5), trap("pp", "pressurePlate", 1, 4)], row(5, 1, 12), [link("pp", "w")]);
    const sim = createSimulator(l, makeRng(1));
    expect(sim.fire("pp", 1, { x: 6, z: 5 }).filter((e) => e.sourceId === "w")).toEqual([]);
    expect(sim.fire("w", 2, { x: 6, z: 5 })).toEqual([]);
    expect(sim.stateOf("w")).toMatchObject({ enabled: true, activations: 0 });
  });
});

describe("placing monsters near warding glyphs", () => {
  it("a dormant absent monster on a warded cell comes out on the nearest unwarded cell", () => {
    const l = level([ward("w", 6, 5, [{ x: 5, z: 5 }, { x: 7, z: 5 }]), monster("g", 6, 5, { dormant: "absent" }), trap("pp", "pressurePlate", 1, 4)], row(5, 1, 12), [link("pp", "g")]);
    const sim = createSimulator(l, makeRng(1));
    const evs = sim.fire("pp", 1, { x: 1, z: 5 });
    expect(evs.find((e) => e.released)?.released).toMatchObject({ id: "g", x: 8, z: 5 });
    expect(sim.monsterState("g")).toMatchObject({ dormant: false, x: 8, z: 5 });
  });

  it("with only warded cells within 3 it stirs and stays dormant", () => {
    const l = level([ward("w", 6, 5, row(5, 3, 9).filter((c) => c.x !== 6)), monster("g", 6, 5, { dormant: "absent" }), trap("pp", "pressurePlate", 1, 4)], row(5, 1, 12), [link("pp", "g")]);
    const sim = createSimulator(l, makeRng(1));
    const evs = sim.fire("pp", 1, { x: 1, z: 5 });
    expect(evs.some((e) => /stirs/.test(e.text ?? ""))).toBe(true);
    expect(sim.monsterState("g")!.dormant).toBe(true);
  });

  it("spawnMonster never lands a copy on a warded cell", () => {
    const l = level([ward("w", 8, 5, [{ x: 9, z: 5 }]), monster("g", 14, 5, { dormant: "absent" })], row(5, 1, 14));
    const sim = createSimulator(l, makeRng(3));
    const party = { x: 6, z: 5 };
    // Path distance 2-3: x 3, 4, 8 and 9; the glyph covers 8 and 9.
    for (let n = 0; n < 2; n++) expect([3, 4]).toContain(pos(sim, sim.spawnMonster("g", party, 1)!.id).x);
  });

  it("spawnMonster with every reachable cell warded returns undefined and uses no rng", () => {
    const l = level([ward("w", 1, 5, row(5, 2, 14)), monster("g", 14, 5, { dormant: "absent" })], row(5, 1, 14));
    const { rng, calls } = counting();
    const sim = createSimulator(l, rng);
    const before = calls();
    expect(sim.spawnMonster("g", { x: 6, z: 5 }, 1)).toBeUndefined();
    expect(calls()).toBe(before);
    expect(sim.spawned()).toEqual([]);
  });

  it("a charmed template's copy still spawns outside the glyph", () => {
    const l = level([ward("w", 8, 5, [{ x: 9, z: 5 }]), monster("g", 14, 5)], row(5, 1, 14));
    const sim = createSimulator(l, makeRng(3));
    sim.patchMonster("g", { charmed: true });
    for (let n = 0; n < 2; n++) expect([3, 4]).toContain(pos(sim, sim.spawnMonster("g", { x: 6, z: 5 }, 1)!.id).x);
  });

  const block = (x: number, z: number) => trap("blk", "fallingBlock", x, z, { saveVs: "none", damage: "0", hidden: false, furniture: structuredClone(DEFAULT_DROPPED_FURNITURE) });

  it("a falling block shoves a monster to an unwarded cell even when a warded one comes first", () => {
    const l = level([block(5, 5), ward("w", 5, 4), monster("g", 5, 5, { behaviour: "static" })], [...row(5, 2, 8), { x: 5, z: 4 }]);
    const sim = createSimulator(l, makeRng(1));
    sim.fire("blk", 1, { x: 2, z: 5 });
    expect(pos(sim, "g")).toEqual({ x: 6, z: 5 });
  });

  it("with only a warded neighbour, the monster is shoved onto it", () => {
    const l = level([block(5, 5), ward("w", 5, 4), monster("g", 5, 5, { behaviour: "static" })], [{ x: 5, z: 4 }, { x: 5, z: 5 }, { x: 5, z: 6 }]);
    const sim = createSimulator(l, makeRng(1));
    sim.fire("blk", 1, { x: 5, z: 6 });
    expect(pos(sim, "g")).toEqual({ x: 5, z: 4 });
  });
});

describe("warding glyph snapshots", () => {
  const objs = () => [ward("w", 3, 5), monster("g", 8, 5), trap("lv", "lever", 1, 4)];
  const links = [link("lv", "w", "disable")];

  it("a disabled glyph restores as disabled", () => {
    const sim = createSimulator(level(objs(), row(5, 1, 12), links), makeRng(1));
    sim.fire("lv", 1, { x: 1, z: 5 });
    const snap = JSON.parse(JSON.stringify(sim.snapshot()));
    const back = createSimulator(level(objs(), row(5, 1, 12), links), makeRng(1), [], { from: snap });
    expect(back.stateOf("w")).toMatchObject({ enabled: false });
  });

  it("a glyph deleted since the save is forgotten: restore doesn't throw", () => {
    const sim = createSimulator(level(objs(), row(5, 1, 12), links), makeRng(1));
    sim.fire("lv", 1, { x: 1, z: 5 });
    const snap = JSON.parse(JSON.stringify(sim.snapshot()));
    const edited = level(objs().filter((o) => o.id !== "w"), row(5, 1, 12));
    const back = createSimulator(edited, makeRng(1), [], { from: snap });
    expect(back.stateOf("w")).toBeUndefined();
    expect(back.monsterState("g")).toBeDefined();
  });
});
