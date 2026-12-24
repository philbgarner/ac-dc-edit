import { describe, expect, it } from "vitest";
import { createLevel } from "../model/ops";
import { migrateLinkEvents } from "../model/serialize";
import type { CellRef, Level, Link, PlacedObject } from "../model/types";
import { DEFAULT_DROPPED_FURNITURE, defaultProps, getTrapType } from "./registry";
import { createSimulator, type SimEvent, type SimulatorOptions, type TurnInput } from "./simulate";
import type { SkillCheck } from "./skillcheck";

// A row of open floor along z = 5 from x = 1, the block on x = 1, rolling east.
const Z = 5;
const P1 = "blk~seal", P2 = "blk~seal2";
const F = (over: Record<string, unknown> = {}) => ({ ...structuredClone(DEFAULT_DROPPED_FURNITURE), name: "Boulder", ...over });
const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), hidden: false, ...props } });
const blk = (props: Record<string, unknown> = {}, id = "blk", x = 1) =>
  trap(id, "fallingBlock", x, Z, { saveVs: "none", damage: "3", rearm: "always", furniture: F(), rollEnergy: 5, rollDirection: "east", rollSpeed: 2, ...props });
const mon = (id: string, x: number, z = Z, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "1", armourClass: 7, damage: "1", sightRange: 10, leash: 0, behaviour: "static", ...props } });
const deco = (id: string, x: number, props: Record<string, unknown> = {}): PlacedObject => ({ id, kind: "decoration", x, z: Z, props: { type: "crate", ...props } });
const link = (from: string, to: string, over: Partial<Link> = {}): Link => ({ id: `${from}-${to}`, from, to, action: "activate", ...over });

interface Rig { heights?: number[]; sides?: CellRef[]; links?: Link[]; opts?: SimulatorOptions; rng?: () => number; input?: Partial<TurnInput>; fire?: boolean }

function levelOf(objects: PlacedObject[], { heights = Array<number>(12).fill(0), sides = [], links = [] }: Rig = {}): Level {
  const l = createLevel("T", 16, 12);
  heights.forEach((h, i) => { l.cells.solid[Z * 16 + 1 + i] = 0; l.cells.floorH[Z * 16 + 1 + i] = h; });
  for (const c of [{ x: 1, z: 9 }, ...sides]) l.cells.solid[c.z * 16 + c.x] = 0;
  const m = migrateLinkEvents({ objects, links });
  l.objects = m.objects;
  l.links = m.links;
  return l;
}

/** The far cell the party waits on when a test isn't about it. */
const AWAY = { x: 1, z: 9 };

function rig(objects: PlacedObject[], r: Rig = {}) {
  const level = levelOf(objects, r);
  const checks: SkillCheck[] = [];
  const at = new Map<string, CellRef>();
  const sim = createSimulator(level, r.rng ?? (() => 0), [], {
    furnitureAt: (id) => at.get(id), placeFurniture: (id, c) => { at.set(id, c); }, onCheck: (c) => checks.push(c), ...r.opts,
  });
  let turn = 1;
  let party: CellRef = AWAY;
  const all: SimEvent[] = [];
  /** One turn with the party on `player` (it stays there), or as `over` says. */
  const step = (player: CellRef = party, over: Partial<TurnInput> = {}) => {
    const evs = sim.step({ turn: ++turn, player, prev: party, ...r.input, ...over });
    party = evs.filter((e) => e.roll?.push).pop()?.roll!.push ?? player;
    all.push(...evs);
    return evs;
  };
  const fire = (id = "blk") => { const evs = sim.fire(id, turn, party); all.push(...evs); return evs; };
  const x = (id = P1) => at.get(id)?.x ?? level.objects.find((o) => o.id === id.split("~")[0])!.x;
  const stop = (id = P1) => all.find((e) => e.roll?.id === id && e.roll.stopped)?.roll;
  sim.step({ turn, player: party, prev: party }); // boot
  if (r.fire !== false) fire();
  return { sim, level, at, checks, all, step, fire, x, stop, turn: () => turn };
}
const E = { x: 4, z: Z }, N = { x: 4, z: Z - 1 }, S = { x: 4, z: Z + 1 };
const kinds = (evs: SimEvent[], kind: SimEvent["kind"]) => evs.filter((e) => e.kind === kind);

describe("how far it rolls", () => {
  const flat = Array<number>(12).fill(0);
  it.each<[string, number[], Record<number, number>, number, number[], number]>([
    ["flat, 5", flat, {}, 5, [2, 4, 5], 0],
    ["flat, 4", flat, {}, 4, [2, 4], 0],
    ["a step up", [0, 0, 1, 1, 1, 1, 1], {}, 5, [2, 3], 0],
    ["steps down", [3, 2, 1, 0, 0, 0, 0], {}, 1, [2, 4], 0],
    ["big steps down", [4, 2, 0, 0, 0, 0, 0, 0, 0], {}, 1, [2, 4, 5], 0],
    ["shallow, then full fluid", flat, { 1: 3, 2: 7 }, 6, [2], 0],
    ["fluid it can't afford", flat, { 2: 7 }, 3, [1], 2],
  ])("%s", (_name, heights, fluid, energy, cells, left) => {
    const r = rig([blk({ rollEnergy: energy })], { heights, input: { fluidLevelAt: (x) => fluid[x - 1] ?? 0 } });
    expect(r.sim.rolling(P1)).toBe(true);
    cells.forEach((c, i) => {
      expect(r.sim.rolling(P1)).toBe(true);
      r.step();
      expect(r.x() - 1, `turn ${i + 1}`).toBe(c);
    });
    expect(r.stop()).toMatchObject({ stopped: "energy", energy: left, from: { x: r.x(), z: Z }, to: { x: r.x(), z: Z } });
    expect(r.sim.rolling(P1)).toBe(false);
    const n = r.all.length;
    r.step();
    expect(kinds(r.all.slice(n), "roll")).toEqual([]);
  });

  it("one cell a turn by default", () => {
    const r = rig([blk({ rollEnergy: 3, rollSpeed: undefined })]);
    const seen = [1, 2, 3, 4].map(() => { r.step(); return r.x(); });
    expect(seen).toEqual([2, 3, 4, 4]);
  });

  it("no Roll energy: it stays where it lands", () => {
    const r = rig([blk({ rollEnergy: 0 })]);
    r.step();
    expect(r.x()).toBe(1);
    expect(r.sim.rolling(P1)).toBe(false);
    expect(kinds(r.all, "roll")).toEqual([]);
  });

  it("runs down steps to the far wall", () => {
    const r = rig([blk({ rollEnergy: 1, rollSpeed: 9 })], { heights: [6, 5, 4, 3, 2, 1] });
    r.step();
    expect(r.x()).toBe(6);
    expect(r.stop()).toMatchObject({ stopped: "wall", energy: 1 });
  });

  it("moves only in the roll phase of a step: not as it lands, nor on fire() or broadcast(), nor with `only`", () => {
    const r = rig([blk(), trap("pp", "pressurePlate", 1, 9, { who: "player" })], { fire: false, sides: [{ x: 2, z: 9 }], links: [link("pp", "blk")] });
    r.step({ x: 2, z: 9 });
    r.step(AWAY); // the plate fires the block in the middle of this turn
    expect(r.sim.rolling(P1)).toBe(true);
    expect(r.x()).toBe(1);
    r.sim.broadcast("x", r.turn(), AWAY);
    r.sim.fire("pp", r.turn(), AWAY); // (crushes piece 1; piece 2 waits too)
    r.step(AWAY, { only: [] });
    expect(kinds(r.all, "roll")).toEqual([]);
    r.step();
    expect(r.x(P2)).toBe(3);
  });

  it("without placeFurniture the simulator remembers the cells itself", () => {
    const sim = createSimulator(levelOf([blk()]), () => 0);
    sim.fire("blk", 1, AWAY);
    const cells = [2, 3, 4].flatMap((turn) => sim.step({ turn, player: AWAY, prev: AWAY }).flatMap((e) => (e.roll && !e.roll.stopped ? [e.roll.to.x] : [])));
    expect(cells).toEqual([2, 3, 4, 5, 6]);
  });
});

describe("creatures in the way", () => {
  it("a monster it kills is rolled over", () => {
    const r = rig([blk(), mon("m", 4)]);
    r.step(); r.step();
    expect(r.sim.monsterState("m")!.dead).toBe(true);
    expect(r.x()).toBe(5);
  });

  it.each<[string, CellRef[], CellRef]>([["right of travel first", [N, S], S], ["else left", [N], N]])("a survivor is shoved aside once: %s", (_n, sides, to) => {
    const r = rig([blk(), mon("m", 4, Z, { hitDice: "50" })], { sides });
    r.step();
    const evs = r.step();
    expect(kinds(evs, "monster")).toHaveLength(1);
    expect(r.sim.monsterState("m")).toMatchObject({ ...to, hp: 47 });
    // The shove comes before the roll, so the host frees the cell first.
    expect(evs.findIndex((e) => e.move?.id === "m")).toBeLessThan(evs.findIndex((e) => e.kind === "roll"));
    r.step();
    expect(kinds(r.all, "monster")).toHaveLength(1);
    expect(r.x()).toBe(6);
  });

  it("with no side cell it stops in front, and never hits again", () => {
    const r = rig([blk(), mon("m", 4, Z, { hitDice: "50" })]);
    for (let i = 0; i < 4; i++) r.step();
    expect(kinds(r.all, "monster")).toHaveLength(1);
    expect(r.x()).toBe(3);
    expect(r.stop()).toMatchObject({ stopped: "creature", energy: 3 });
    expect(r.sim.monsterState("m")).toMatchObject(E);
  });

  it("the party is hit once and shoved; a monster beside that cell attacks it there the same step", () => {
    const r = rig([blk(), mon("m", 5, Z + 1, { hitDice: "50", hostile: true, behaviour: "chase" })], { sides: [N, S, { x: 5, z: Z + 1 }], rng: () => 0.99 });
    r.step();
    const evs = r.step(E);
    const hits = kinds(evs, "damage").filter((e) => e.sourceId === "blk");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ amount: 3 });
    expect(evs.find((e) => e.roll?.push)?.roll).toMatchObject({ push: S, to: E });
    expect(evs.some((e) => e.combat?.by === "monster")).toBe(true);
    expect(evs.some((e) => e.move?.id === "m")).toBe(false);
  });

  it("the party goes back to the side cell it came from", () => {
    const r = rig([blk()], { sides: [N, S] });
    r.step(N);
    expect(r.step(E).find((e) => e.roll?.push)?.roll!.push).toEqual(N);
  });

  it("the party with nowhere to go stops it; a failed save or die doesn't", () => {
    const r = rig([blk()]);
    r.step(E); r.step(E);
    expect(r.stop()).toMatchObject({ stopped: "creature" });
    expect(r.x()).toBe(3);
    const d = rig([blk({ saveVs: "death", lethal: true })]);
    d.step(E); d.step(E);
    expect(d.x()).toBe(5);
    expect(d.all.some((e) => e.roll?.push)).toBe(false);
  });

  it("saves report a success and a failure, for the party and for a monster, and a saver is still shoved", () => {
    for (const [roll, success] of [[0.99, true], [0, false]] as const) {
      const p = rig([blk({ saveVs: "petrify", onSave: "negate" })], { sides: [S], rng: () => roll });
      p.step(E); p.step(E);
      expect(p.checks).toMatchObject([{ check: "save", actor: "party", success, sourceId: "blk" }]);
      expect(p.all.some((e) => e.roll?.push)).toBe(true);
      const m = rig([blk({ saveVs: "petrify" }), mon("m", 4, Z, { hitDice: "50" })], { sides: [S], rng: () => roll });
      m.step(); m.step();
      expect(m.checks).toMatchObject([{ check: "save", actor: "monster", targetId: "m", success }]);
      expect(m.sim.monsterState("m")).toMatchObject(S);
    }
  });

  it("an NPC or an inert dormant monster stops it, unhurt", () => {
    for (const o of [{ id: "n", kind: "npc", x: 4, z: Z, props: { movement: "stay" } } as PlacedObject, mon("n", 4, Z, { dormant: "inert" })]) {
      const r = rig([blk(), o], { sides: [N, S] });
      r.step(); r.step();
      expect(r.x()).toBe(3);
      expect(r.stop()?.stopped).toBe("creature");
      expect(kinds(r.all, "monster")).toEqual([]);
    }
  });

  it("landing, it shoves whoever is under it out of its path when another cell is open", () => {
    const m = () => mon("m", 1, Z, { hitDice: "50" });
    expect(rig([blk(), m()], { sides: [{ x: 1, z: Z + 1 }] }).sim.monsterState("m")).toMatchObject({ x: 1, z: Z + 1 });
    expect(rig([blk({ rollEnergy: 0 }), m()], { sides: [{ x: 1, z: Z + 1 }] }).sim.monsterState("m")).toMatchObject({ x: 2, z: Z });
    expect(rig([blk(), m()]).sim.monsterState("m")).toMatchObject({ x: 2, z: Z });
  });
});

describe("things in the way", () => {
  it.each<[string, Record<string, unknown>, number, string | undefined, number]>([
    ["destroyed: rolled over", { destructible: true, hp: 1 }, 5, undefined, 1],
    ["hurt but standing", { destructible: true, hp: 50 }, 3, "furniture", 1],
    ["indestructible", {}, 3, "furniture", 0],
    ["pushable, indestructible", { blocksMove: false }, 3, "furniture", 0],
    ["a rug", { blocksMove: false, pushable: false }, 5, undefined, 0],
  ])("furniture %s", (_n, props, x, stopped, hits) => {
    const r = rig([blk(), deco("c", 4, props)]);
    r.step(); r.step();
    expect(r.x()).toBe(x);
    expect(r.stop()?.stopped).toBe(stopped);
    expect(kinds(r.all, "furniture")).toHaveLength(hits);
  });

  it("standing furniture beside a creature: nobody is shoved", () => {
    const r = rig([blk(), deco("c", 4, { destructible: true, hp: 50 }), mon("m", 4, Z, { hitDice: "50" })], { sides: [N, S] });
    r.step(); r.step();
    expect(r.stop()?.stopped).toBe("furniture");
    expect(r.sim.monsterState("m")).toMatchObject({ ...E, hp: 47 });
  });

  it("stops before loot, stairs and a standing blocking illusory wall", () => {
    const things: [PlacedObject, string][] = [
      [{ id: "l", kind: "loot", x: 4, z: Z, props: {} }, "furniture"],
      [{ id: "s", kind: "stairs", x: 4, z: Z, props: {} }, "stairs"],
      [trap("w", "illusoryWall", 4, Z, { blocksMove: true }), "wall"],
    ];
    for (const [o, why] of things) {
      const r = rig([blk(), o]);
      r.step(); r.step();
      expect([r.x(), r.stop()?.stopped]).toEqual([3, why]);
    }
  });

  it("a closed door stops it", () => {
    const r = rig([blk()], { input: { doorShut: (x) => x === 4 } });
    r.step(); r.step();
    expect(r.stop()).toMatchObject({ stopped: "door", energy: 3 });
  });

  it("waits a turn at a door the plate before it just opened, then goes on", () => {
    let shut = true;
    const r = rig([blk(), trap("pp", "pressurePlate", 3, Z, { who: "furniture" }), trap("d", "door", 4, Z)],
      { links: [link("pp", "d", { action: "open" })], input: { doorShut: (x) => shut && x === 4 } });
    r.step(); // arrives on the plate
    expect(r.all.some((e) => e.door?.id === "d")).toBe(true);
    expect([r.x(), r.sim.rolling(P1)]).toEqual([3, true]);
    shut = false;
    r.step();
    expect(r.x()).toBe(5);
  });

  it("waits at an open door the plate before it just closed, then stops at it", () => {
    let shut = false;
    const r = rig([blk({ rollSpeed: 3 }), trap("pp", "pressurePlate", 3, Z, { who: "furniture" }), trap("d", "door", 4, Z)],
      { links: [link("pp", "d", { action: "close" })], input: { doorShut: (x) => shut && x === 4 } });
    r.step();
    expect(r.all.some((e) => e.door?.op === "close")).toBe(true);
    expect([r.x(), r.sim.rolling(P1), r.stop()]).toEqual([3, true, undefined]);
    shut = true;
    r.step();
    expect([r.x(), r.stop()?.stopped]).toEqual([3, "door"]);
  });

  it("hits the party on the cell a falling block shoved it to earlier in the same step", () => {
    // The party steps under block 2 at (3, 4), which shoves it south onto (3, 5), as the boulder arrives there.
    const under = { x: 3, z: Z - 1 };
    const b2 = { ...trap("b2", "fallingBlock", under.x, under.z, { saveVs: "none", damage: "1", furniture: F() }) };
    const r = rig([blk({ rollSpeed: 1 }), b2, trap("pp", "pressurePlate", under.x, under.z, { who: "player" })],
      { links: [link("pp", "b2")], sides: [under, { x: 3, z: Z + 1 }] });
    r.step();
    const evs = r.step(under, { prev: { x: 3, z: Z } });
    expect(evs.find((e) => e.seal)?.seal?.push).toEqual({ x: 3, z: Z });
    expect(kinds(evs, "damage")).toHaveLength(2);
    expect(evs.find((e) => e.roll)?.roll?.push).toEqual({ x: 3, z: Z + 1 });
    expect(r.x()).toBe(3);
  });

  it("waits at that door in the middle of its move too", () => {
    let shut = true;
    const r = rig([blk({ rollSpeed: 3 }), trap("pp", "pressurePlate", 3, Z, { who: "furniture" }), trap("d", "door", 4, Z)],
      { links: [link("pp", "d", { action: "open" })], input: { doorShut: (x) => shut && x === 4 } });
    r.step();
    expect([r.x(), r.sim.rolling(P1), r.stop()]).toEqual([3, true, undefined]);
    shut = false;
    r.step();
    expect(r.x()).toBe(6);
  });

  it("sets off enter and leave on furniture and any plates it passes mid-turn, not player or monster ones", () => {
    const whos = ["furniture", "any", "player", "monster"];
    const r = rig([blk(), ...whos.map((who) => trap(who, "pressurePlate", 2, Z, { who })), ...whos.map((who) => trap(`m-${who}`, "broadcast", 8, 9, { channel: "x" }))],
      { links: whos.flatMap((who) => [link(who, `m-${who}`, { event: "enter" }), link(who, `m-${who}`, { id: `${who}-off`, event: "leave" })]) });
    r.step();
    expect(kinds(r.all, "trigger").map((e) => [e.sourceId, e.event])).toEqual([
      ["furniture", "enter"], ["any", "enter"], ["furniture", "leave"], ["any", "leave"],
    ]);
  });

  it("comes to rest in a visible pit; crosses a hidden one without revealing it", () => {
    const seen = rig([blk(), trap("p", "pit", 3, Z)]);
    seen.step();
    expect([seen.x(), seen.stop()?.stopped]).toEqual([3, "pit"]);
    const hidden = rig([blk(), trap("p", "pit", 3, Z, { hidden: true })]);
    hidden.step(); hidden.step();
    expect(hidden.x()).toBe(5);
    expect(hidden.sim.stateOf("p")!.revealed).toBe(false);
  });
});

describe("more than one", () => {
  const other = (furniture: Record<string, unknown> = {}) => blk({ rollDirection: "west", furniture: F(furniture) }, "two", 6);

  it("two indestructible boulders head on end side by side", () => {
    const r = rig([blk(), other()]);
    r.fire("two");
    r.step(); r.step();
    expect([r.x(), r.x("two~seal")]).toEqual([3, 4]);
    expect([r.stop()?.stopped, r.stop("two~seal")?.stopped]).toEqual(["furniture", "furniture"]);
  });

  it("a boulder that breaks the other rolls on, and the broken one's roll is gone", () => {
    const r = rig([blk(), other({ destructible: true, hp: 1 })]);
    r.fire("two");
    r.step(); r.step();
    expect(r.sim.furnitureState("two~seal")!.destroyed).toBe(true);
    expect(r.sim.rolling("two~seal")).toBe(false);
    expect(r.x()).toBe(5);
    expect(r.stop("two~seal")).toBeUndefined();
  });

  it("refiring while piece 1 rolls sends piece 2 after it; refiring as it lands crushes piece 1", () => {
    const r = rig([blk({ rollEnergy: 8 })]);
    r.step();
    r.fire();
    expect([r.sim.rolling(P1), r.sim.rolling(P2)]).toEqual([true, true]);
    r.step();
    expect([r.x(P1), r.x(P2)]).toEqual([5, 3]);
    const c = rig([blk()]);
    c.fire();
    c.step();
    expect([c.sim.rolling(P1), c.sim.rolling(P2), c.x(P2)]).toEqual([false, true, 3]);
    expect(c.all.filter((e) => e.roll?.id === P1)).toEqual([]);
  });
});

describe("snapshots", () => {
  const cells = (r: ReturnType<typeof rig>) => kinds(r.all, "roll").map((e) => [e.roll!.to.x, e.roll!.energy, e.roll!.stopped]);

  it("resumes mid-roll after a JSON round trip, just as an uninterrupted run", () => {
    const whole = rig([blk({ rollEnergy: 6 })]);
    for (let i = 0; i < 4; i++) whole.step();
    const a = rig([blk({ rollEnergy: 6 })]);
    a.step();
    const saved: unknown = JSON.parse(JSON.stringify(a.sim.snapshot()));
    const b = rig([blk({ rollEnergy: 6 })], { fire: false, opts: { from: saved, furnitureAt: (id) => a.at.get(id), placeFurniture: (id, c) => { a.at.set(id, c); } } });
    expect(b.sim.rolling(P1)).toBe(true);
    const n = cells(b).length; // (rig's boot step already rolled one turn)
    for (let i = 0; i < 3; i++) b.step();
    expect(n).toBe(0);
    expect(a.at.get(P1)!.x).toBe(whole.x());
    expect(b.stop()).toEqual(whole.stop());
  });

  const snap = () => {
    const r = rig([blk()]);
    r.step();
    return JSON.parse(JSON.stringify(r.sim.snapshot())) as Record<string, unknown>;
  };

  it("an older snapshot restores with nothing rolling; a bad entry throws", () => {
    const old = snap();
    expect(JSON.stringify(old)).toContain('"rolls"');
    delete old.rolls;
    const sim = createSimulator(levelOf([blk()]), () => 0, [], { from: old });
    expect(sim.rolling(P1)).toBe(false);
    const good = { id: P1, blockId: "blk", dir: 1, energy: 2, at: 1 };
    for (const bad of [null, { ...good, id: 1 }, { ...good, blockId: null }, { ...good, dir: 4 }, { ...good, dir: 0.5 }, { ...good, energy: "2" }, { ...good, at: null }])
      expect(() => createSimulator(levelOf([blk()]), () => 0, [], { from: { ...snap(), rolls: [bad] } })).toThrow('has a bad roll at level "T" rolls[0]');
  });

  it("drops a roll whose block is gone, no longer drops furniture, or doesn't own the piece", () => {
    const rollsAfter = (objects: PlacedObject[], from: unknown) =>
      (createSimulator(levelOf(objects), () => 0, [], { from }).snapshot() as { rolls: unknown[] }).rolls;
    expect(rollsAfter([blk()], snap())).toHaveLength(1);
    expect(rollsAfter([], snap())).toEqual([]);
    expect(rollsAfter([blk({ furniture: null })], snap())).toEqual([]);
    expect(rollsAfter([blk(), deco("c", 8, { destructible: true })], { ...snap(), rolls: [{ id: "c", blockId: "blk", dir: 1, energy: 2, at: 1 }] })).toEqual([]);
  });
});
