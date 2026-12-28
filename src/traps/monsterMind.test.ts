/** Monsters that shoot, keep their distance, cast and flee, in the simulator. */
import { describe, expect, it } from "vitest";
import { createLevel } from "../model/ops";
import type { ItemDef, ItemSpell, PlacedObject } from "../model/types";
import { makeRng } from "atomic-core";
import { mindOf, reachOfMind } from "./monsterMind";
import { defaultProps, paramsFor, type LevelCellValue } from "./registry";
import { createSimulator, type SimEvent, type SimulatorOptions } from "./simulate";

type Cell = Pick<LevelCellValue, "x" | "z">;
const spellItem = (id: string, spell: ItemSpell): ItemDef => ({ id, name: id, sprite: "", kind: "treasure", valueTier: 0, slots: 1, spell });
const items = [
  spellItem("frost", { effect: "damage", name: "frost", dice: "5", damageType: "cold", range: 6 }),
  spellItem("mend", { effect: "heal", dice: "4" }),
  spellItem("song", { effect: "charm" }),
];
const byId = new Map(items.map((i) => [i.id, i]));
const mon = (x: number, z: number, props: Record<string, unknown> = {}, id = "m"): PlacedObject =>
  ({ id, kind: "monster", x, z, props: { type: "goblin", name: "imp", hitDice: "20", damage: "1", behaviour: "chase", sightRange: 9, leash: 0, engageRange: 1, ...props } });
const archer = { rangedDamage: "3", rangedRange: 5 };

/** Rows of a map ("#" is rock), or the size of an open square. The party's default AC of 30 is hit on anything but a 1. */
function arena(rows: string[] | number, objects: PlacedObject[], opts: SimulatorOptions = {}, seed = 3) {
  const map = typeof rows === "number" ? Array.from({ length: rows }, () => ".".repeat(rows)) : rows;
  const lv = createLevel("A", map[0].length, map.length);
  map.forEach((r, z) => [...r].forEach((c, x) => { lv.cells.solid[z * r.length + x] = c === "#" ? 1 : 0; }));
  lv.objects.push(...objects);
  const sim = createSimulator(lv, makeRng(seed), items, opts);
  let turn = 0;
  let last: Cell | null = null;
  const step = (x: number, z: number, ac = 30): SimEvent[] => {
    const prev = last ?? { x, z };
    last = { x, z };
    return sim.step({ turn: ++turn, player: { x, z }, prev, party: { ac, attackBonus: 0, damage: "1" } });
  };
  const at = (id = "m") => { const s = sim.monsterState(id)!; return [s.x, s.z]; };
  return { sim, step, at, level: lv, turn: () => turn };
}
const kinds = (evs: SimEvent[]) => evs.map((e) => e.kind);
const shots = (evs: SimEvent[]) => evs.filter((e) => e.combat?.ranged);
const casts = (evs: SimEvent[]) => evs.flatMap((e) => (e.cast ? [e.cast.phase] : []));

describe("mindOf", () => {
  it("is null for a monster with none of the settings, or with all of them at their defaults", () => {
    expect(mindOf(mon(0, 0), byId)).toBeNull();
    expect(mindOf(mon(0, 0, defaultProps(paramsFor("monster"))), byId)).toBeNull();
    for (const p of [{ rangedDamage: "lots" }, { rangedDamage: "0" }, { castItemId: "gone" }, { castItemId: "song" }, { fleesBelow: "a" }]) expect(mindOf(mon(0, 0, p), byId)).toBeNull();
  });
  it("reads and clamps them", () => {
    const mind = mindOf(mon(0, 0, { rangedDamage: "1d4", rangedRange: 99, castItemId: "frost", castEvery: 0, fleesBelow: 250 }), byId)!;
    expect(mind).toMatchObject({ shot: { damage: "1d4", type: "piercing", range: 12 }, cast: { name: "frost", range: 6, every: 1 }, fleesBelow: 100 });
    expect(reachOfMind(mind)).toBe(12);
    expect(reachOfMind(mindOf(mon(0, 0, { castItemId: "mend" }), byId)!)).toBe(0);
  });
});

describe("monsters without the settings", () => {
  it("play a seeded fight as if they didn't exist, and save the same", () => {
    const run = (extra: Record<string, unknown>) => {
      const a = arena(12, [mon(2, 2, { ...extra, damage: "1d4" }), mon(9, 9, { ...extra, behaviour: "wander", sightRange: 3 }, "w")], {}, 11);
      const evs = Array.from({ length: 40 }, (_, i) => a.step(6 + (i % 3), 6, 5));
      return JSON.stringify([evs, a.sim.snapshot()]);
    };
    expect(run({ rangedDamage: "", rangedDamageType: "piercing", rangedRange: 5, keepsDistance: false, castItemId: "", castEvery: 4, fleesBelow: 0 })).toBe(run({}));
  });
});

describe("shooting", () => {
  it("joins the fight first, then shoots from where it stands", () => {
    const { step, at, sim } = arena(12, [mon(2, 5, archer)]);
    const first = step(7, 5);
    expect(kinds(first)).toEqual(["alert", "engage"]);
    expect(sim.engaged()).toEqual(["m"]);
    const second = step(7, 5);
    expect(second[0]).toMatchObject({ kind: "damage", amount: 3, damageType: "piercing", sourceId: "m", combat: { by: "monster", ranged: true, hit: true, amount: 3 }, fx: { preset: "shot:piercing", from: { x: 2, z: 5 }, to: { x: 7, z: 5 } } });
    expect(second[0].text).toMatch(/^Imp shoots you for 3/);
    expect(at()).toEqual([2, 5]);
  });
  it("rolls to hit against the party's AC, and misses", () => {
    const { step } = arena(12, [mon(2, 5, archer)]);
    const evs = Array.from({ length: 12 }, () => step(7, 5, -30)).flatMap(shots);
    expect(evs).toHaveLength(11);
    expect(evs.filter((e) => !e.combat!.hit).length).toBeGreaterThan(7); // only a natural 20 hits
    expect(evs.find((e) => !e.combat!.hit)).toMatchObject({ kind: "combat", text: expect.stringMatching(/shoots at you — misses/), fx: { preset: "shot:piercing" } });
  });
  it("walks up when out of range, and hits a party beside it instead", () => {
    const { step, at } = arena(12, [mon(1, 5, archer)]);
    step(9, 5);
    expect(at()).toEqual([2, 5]);
    const beside = step(3, 5);
    expect(beside.filter((e) => e.combat).map((e) => [e.combat!.ranged, e.combat!.amount])).toEqual([[undefined, 1]]);
  });
  it("needs a clear line: walls and blocked sight stop it", () => {
    const { step } = arena(["#########", "#...#...#", "#...#...#", "#...#...#", "#...#...#", "#########"], [mon(1, 2, archer)]);
    expect(Array.from({ length: 5 }, () => step(6, 2)).flat()).toEqual([]);
  });
  it("a guard shoots and never moves; a static monster does neither", () => {
    const { step, at } = arena(12, [mon(2, 5, { ...archer, behaviour: "guard", keepsDistance: true }), mon(2, 7, { ...archer, behaviour: "static" }, "s")]);
    const evs = Array.from({ length: 4 }, () => step(4, 5)).flat();
    expect(shots(evs).map((e) => e.sourceId)).toEqual(["m", "m", "m"]);
    expect([at(), at("s")]).toEqual([[2, 5], [2, 7]]);
  });
  it("leaves alone a party on a warding glyph, a peaceful one's party and one already down", () => {
    const ward: PlacedObject = { id: "w", kind: "trap", trapType: "ward", x: 7, z: 5, props: { ...defaultProps(paramsFor("trap", "ward")) } };
    const a = arena(12, [mon(2, 5, { ...archer, castItemId: "frost" }), ward]);
    expect(Array.from({ length: 6 }, () => a.step(7, 5)).flat().filter((e) => e.combat || e.cast || e.kind === "damage")).toEqual([]);
    const b = arena(12, [mon(2, 5, { ...archer, castItemId: "frost", hostile: false })]);
    expect(Array.from({ length: 4 }, () => b.step(7, 5)).flat()).toEqual([]);
    const c = arena(12, [mon(2, 5, archer)]);
    c.step(7, 5);
    expect(c.sim.step({ turn: 2, player: { x: 7, z: 5 }, prev: { x: 7, z: 5 }, party: { ac: 9, attackBonus: 0, damage: "1", down: true } }).filter((e) => e.combat)).toEqual([]);
  });
  it("counts the party's resistance", () => {
    const { step } = arena(12, [mon(2, 5, { rangedDamage: "8", rangedDamageType: "fire" })], { partyResists: () => ["fire"] });
    step(6, 5);
    expect(step(6, 5)[0]).toMatchObject({ amount: 4, resisted: 4, damageType: "fire" });
  });
  it("with Engage range 0 it shoots but never starts the fight", () => {
    const { step, sim } = arena(12, [mon(2, 5, { ...archer, engageRange: 0 })]);
    expect(shots(step(6, 5))).toHaveLength(1);
    expect(sim.engaged()).toEqual([]);
  });
});

describe("Attacks every", () => {
  it("spaces its shots, and it stands its ground between them", () => {
    const { step, at } = arena(12, [mon(2, 5, { ...archer, speed: 1, attackEvery: 3 })]);
    expect(Array.from({ length: 8 }, () => shots(step(6, 5)).length)).toEqual([0, 1, 0, 0, 1, 0, 0, 1]);
    expect(at()).toEqual([2, 5]);
  });
  it("a spell lands that many turns after its warning, and it stands still meanwhile", () => {
    const { step, at } = arena(12, [mon(2, 5, { castItemId: "frost", speed: 1, attackEvery: 3 })]);
    expect(Array.from({ length: 5 }, () => casts(step(7, 5)).join())).toEqual(["", "begin", "", "", "cast"]);
    expect(at()).toEqual([2, 5]);
  });
  it("one that smashes furniture does so at its attack pace, not its walking pace", () => {
    const crate: PlacedObject = { id: "c", kind: "decoration", x: 4, z: 1, props: { ...defaultProps(paramsFor("decoration")), blocksMove: true, destructible: true, hp: 99 } };
    const smashes = (props: Record<string, unknown>) => {
      const { step } = arena(["#########", "#.......#", "#########"], [mon(3, 1, { smashesFurniture: true, ...props }), crate]);
      return Array.from({ length: 7 }, () => step(7, 1).filter((e) => e.kind === "furniture").length);
    };
    expect(smashes({ speed: 1, attackEvery: 3 })).toEqual([1, 0, 0, 1, 0, 0, 1]);
    expect(smashes({ speed: 3, attackEvery: 1 })).toEqual([1, 1, 1, 1, 1, 1, 1]);
  });
});

describe("keeping its distance", () => {
  it("steps back from a party 2 steps off, but not twice running, so a walker catches it", () => {
    const { step, at } = arena(["############", "#..........#", "############"], [mon(5, 1, { ...archer, keepsDistance: true })]);
    step(2, 1); // joins the fight
    expect(kinds(step(3, 1))).toContain("move");
    expect(at()).toEqual([6, 1]);
    expect(shots(step(4, 1))).toHaveLength(1);
    expect(at()).toEqual([6, 1]);
    const caught = step(5, 1);
    expect(caught.filter((e) => e.combat).map((e) => e.combat!.ranged)).toEqual([undefined]);
  });
  it("with its back to the wall it shoots", () => {
    const { step, at } = arena(["#######", "#.....#", "#######"], [mon(5, 1, { ...archer, keepsDistance: true })]);
    step(3, 1);
    expect(shots(step(3, 1))).toHaveLength(1);
    expect(at()).toEqual([5, 1]);
  });
});

describe("casting", () => {
  const mage = { castItemId: "frost", castEvery: 4, behaviour: "guard" };
  it("warns, lands on its next action without a roll, and waits before the next", () => {
    const { step, sim } = arena(12, [mon(2, 5, mage)]);
    step(7, 5);
    const begin = step(7, 5);
    expect(begin).toMatchObject([{ kind: "cast", sourceId: "m", cast: { id: "m", phase: "begin", spell: "frost", itemId: "frost", effect: "damage" }, text: "Imp begins to cast frost!" }]);
    expect(sim.monsterState("m")!.casting).toBe(true);
    const lands = step(7, 5, -30);
    expect(lands).toMatchObject([{ kind: "cast", cast: { phase: "cast" }, fx: { preset: "spell:cold" } }, { kind: "damage", amount: 5, damageType: "cold", sourceId: "m", text: "Frost hits you for 5" }]);
    expect(sim.monsterState("m")!.casting).toBeUndefined();
    expect(Array.from({ length: 8 }, () => casts(step(7, 5)))).toEqual([[], [], [], ["begin"], ["cast"], [], [], []]);
  });
  it("is lost on a party out of sight or range, and the wait starts again", () => {
    const { step } = arena(["##########", "#........#", "#####.####", "#####.####", "##########"], [mon(1, 1, mage)]);
    step(5, 1);
    expect(casts(step(5, 1))).toEqual(["begin"]);
    const lost = step(5, 3);
    expect(lost).toMatchObject([{ cast: { phase: "lost" }, text: "Imp loses you: frost comes to nothing" }, { kind: "engage" }]);
    expect(casts(step(5, 1))).toEqual([]);
    const far = arena(14, [mon(1, 1, { ...mage, sightRange: 12 })]);
    far.step(7, 1); far.step(7, 1);
    expect(casts(far.step(8, 1))).toEqual(["lost"]);
  });
  it("a hit doesn't break it; death and a charm do", () => {
    const party = { x: 7, z: 5 };
    const a = arena(12, [mon(2, 5, mage)]);
    a.step(7, 5); a.step(7, 5);
    a.sim.damageMonster("m", 4, 2, party, "fire", true);
    expect(casts(a.step(7, 5))).toEqual(["cast"]);
    for (const stop of ["death", "charm"]) {
      const b = arena(12, [mon(2, 5, mage)]);
      b.step(7, 5); b.step(7, 5);
      if (stop === "death") b.sim.damageMonster("m", 99, 2, party, "fire", true);
      else b.sim.throwAt("m", "charm", 2, party);
      expect(b.sim.monsterState("m")!.casting).toBeUndefined();
      expect(casts(b.step(7, 5))).toEqual([]);
    }
  });
  it("heals itself below half its HP, not above", () => {
    const { step, sim } = arena(12, [mon(2, 5, { castItemId: "mend", behaviour: "guard" })]);
    sim.patchMonster("m", { hp: 10 });
    expect(Array.from({ length: 3 }, () => casts(step(4, 5))).flat()).toEqual([]);
    sim.patchMonster("m", { hp: 9 });
    expect(casts(step(4, 5))).toEqual(["begin"]);
    expect(step(4, 5)).toMatchObject([{ cast: { phase: "cast", effect: "heal", healed: 4 }, text: "Imp casts mend and heals 4 (13/20 HP)" }]);
    expect(sim.monsterState("m")!.hp).toBe(13);
  });
  it("keeps a spell under way, and the wait, in a snapshot", () => {
    const a = arena(12, [mon(2, 5, mage)]);
    a.step(7, 5); a.step(7, 5);
    const party = { ac: 9, attackBonus: 0, damage: "1" }, cell = { x: 7, z: 5 };
    const load = (s: unknown) => createSimulator(a.level, makeRng(1), items, { from: JSON.parse(JSON.stringify(s)) });
    const b = load(a.sim.snapshot());
    expect(b.monsterState("m")!.casting).toBe(true);
    expect(casts(b.step({ turn: 3, player: cell, prev: cell, party }))).toEqual(["cast"]);
    const c = load(b.snapshot());
    expect([4, 5, 6, 7].map((turn) => casts(c.step({ turn, player: cell, prev: cell, party })))).toEqual([[], [], [], ["begin"]]);
  });
});

describe("fleeing", () => {
  const coward = { fleesBelow: 50, damage: "1" };
  it("runs when hurt, and loses every third step so the party catches it", () => {
    const { step, at, sim } = arena(["################", "#..............#", "################"], [mon(3, 1, coward)]);
    step(2, 1);
    sim.patchMonster("m", { hp: 9 });
    const run = step(2, 1);
    expect(run.map((e) => e.text)).toEqual(["Imp turns to run!", "Imp flees"]);
    expect(sim.monsterState("m")!.fleeing).toBe(true);
    let x = 2;
    const seen: number[][] = [at()];
    while (x < 5) { step(++x, 1); seen.push(at()); }
    // From one cell ahead it gains two, stumbles, and the party is beside it again.
    expect(seen).toEqual([[4, 1], [5, 1], [5, 1], [6, 1]]);
  });
  it("fights when cornered, and turns back once healed", () => {
    const { step, sim } = arena(["#####", "#...#", "#####"], [mon(3, 1, coward)]);
    step(2, 1);
    sim.patchMonster("m", { hp: 5 });
    expect(step(2, 1).some((e) => e.combat?.by === "monster")).toBe(true);
    sim.patchMonster("m", { hp: 20 });
    step(2, 1);
    expect(sim.monsterState("m")!.fleeing).toBeUndefined();
  });
  it("breaks off once out of sight, and doesn't come back for more", () => {
    const { step, sim, at } = arena(["##########", "#........#", "########.#", "########.#", "########.#", "##########"], [mon(7, 1, coward)]);
    step(6, 1);
    sim.patchMonster("m", { hp: 5 });
    for (let i = 0; i < 8; i++) step(6, 1);
    expect(sim.engaged()).toEqual([]);
    const hid = at();
    expect(hid[0]).toBe(8);
    for (let i = 0; i < 5; i++) step(1, 1);
    expect(at()).toEqual(hid);
  });
  it("stays inside its leash", () => {
    const { step, sim, at } = arena(["################", "#..............#", "################"], [mon(4, 1, { ...coward, leash: 2 })]);
    step(3, 1);
    sim.patchMonster("m", { hp: 5 });
    for (let i = 0; i < 9; i++) step(4, 1);
    expect(at()[0]).toBeLessThanOrEqual(6);
  });
  it("runs before it begins a spell", () => {
    const { step, sim } = arena(12, [mon(5, 5, { ...coward, castItemId: "frost" })]);
    step(3, 5);
    sim.patchMonster("m", { hp: 5 });
    expect(kinds(step(3, 5))).toContain("move");
  });
});
