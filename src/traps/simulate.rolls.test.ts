import { describe, expect, it } from "vitest";
import { createLevel } from "../model/ops";
import type { Level, PlacedObject } from "../model/types";
import { defaultProps, getTrapType } from "./registry";
import { createSimulator, type Combatant, type SimEvent } from "./simulate";
import type { SkillCheck } from "./skillcheck";
import { detectRollOf } from "./detect";
import simulateSource from "./simulate.ts?raw";

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } });
const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "50", armourClass: 7, damage: "3", sightRange: 10, leash: 0, behaviour: "static", ...props } });

function levelOf(objects: PlacedObject[]): Level {
  const l = createLevel("T", 16, 16);
  l.objects = objects;
  for (let x = 1; x <= 12; x++) l.cells.solid[5 * 16 + x] = 0;
  for (const [x, z] of [[2, 4], [2, 6], [5, 4], [5, 6]]) l.cells.solid[z * 16 + x] = 0;
  return l;
}

/** A simulator with a collector for its checks. */
function rig(objects: PlacedObject[], rng: () => number) {
  const checks: SkillCheck[] = [];
  const sim = createSimulator(levelOf(objects), rng, [], { onCheck: (c) => checks.push(c) });
  return { sim, checks };
}
const seq = (...v: number[]) => { let i = 0; return () => v[i++ % v.length]!; };
const MAX = () => 0.99; // d20 = 20, d6 = 6, d2 = 2
const MIN = () => 0; // every die 1

describe("disarm checks", () => {
  const dart = (props: Record<string, unknown> = {}) => trap("d", "darts", 5, 5, { disarmChance: 3, hidden: false, ...props });
  const at = { x: 5, z: 4 };

  it("a success and a failure each emit one check with the roll and the target", () => {
    const win = rig([dart()], MIN);
    expect(win.sim.disarm("d", 1, at).outcome).toBe("success");
    expect(win.checks).toMatchObject([{ check: "disarm", actor: "party", dice: "d6", direction: "under", target: 3, roll: 1, success: true, sourceId: "d", x: 5, z: 5 }]);
    const lose = rig([dart({ disarmSetsOff: false })], MAX);
    expect(lose.sim.disarm("d", 1, at).outcome).toBe("fail");
    expect(lose.checks).toMatchObject([{ check: "disarm", roll: 6, target: 3, success: false }]);
  });

  it("a failure that sets the trap off still emits exactly one disarm check", () => {
    const { sim, checks } = rig([dart({ disarmSetsOff: true, saveVs: "none" })], MAX);
    expect(sim.disarm("d", 1, at).outcome).toBe("setoff");
    expect(checks.filter((c) => c.check === "disarm")).toHaveLength(1);
  });

  it("a host result override or a chance of 6 emits with no roll", () => {
    for (const [props, opts, ok] of [[{}, { result: true }, true], [{}, { result: false }, false], [{ disarmChance: 6 }, undefined, true]] as const) {
      const { sim, checks } = rig([dart({ disarmSetsOff: false, ...props })], MAX);
      sim.disarm("d", 1, at, opts);
      expect(checks).toHaveLength(1);
      expect(checks[0]!.success).toBe(ok);
      expect("roll" in checks[0]!).toBe(false);
    }
  });

  it("a refused disarm emits nothing", () => {
    const { sim, checks } = rig([dart({ disarmChance: 0 })], MIN);
    expect(sim.disarm("d", 1, at).outcome).toBe("refused");
    expect(checks).toEqual([]);
  });
});

describe("passive spotting checks", () => {
  const look = (chance: number, rng: () => number) => {
    const r = rig([trap("h", "pressurePlate", 5, 5, { hidden: true, detectChance: chance })], rng);
    const evs = r.sim.look({ turn: 1, player: { x: 5, z: 4 }, facing: 2 });
    return { ...r, evs };
  };

  it("a successful roll emits one detect check", () => {
    const { checks, evs } = look(3, MIN);
    expect(evs).toHaveLength(1);
    expect(checks).toMatchObject([{ check: "detect", dice: "d6", direction: "under", target: 3, roll: 1, success: true, sourceId: "h" }]);
  });

  it("a failed roll, chance 0 and chance 6 emit nothing", () => {
    expect(look(3, MAX).checks).toEqual([]);
    expect(look(0, MIN).checks).toEqual([]);
    const six = look(6, MIN);
    expect(six.evs).toHaveLength(1); // spotted anyway
    expect(six.checks).toEqual([]);
  });

  it("detectRollOf reports the natural die and uses no rng at chance 0 or 6", () => {
    expect(detectRollOf(3, seq(0.5))).toEqual({ rolled: 4, spotted: false });
    let calls = 0;
    const rng = () => (calls++, 0);
    expect(detectRollOf(0, rng)).toEqual({ rolled: null, spotted: false });
    expect(detectRollOf(6, rng)).toEqual({ rolled: null, spotted: true });
    expect(calls).toBe(0);
  });
});

describe("saving throw checks", () => {
  const fireOn = (t: PlacedObject, rng: () => number) => {
    const r = rig([t], rng);
    r.sim.step({ turn: 1, player: { x: 4, z: 5 }, prev: { x: 3, z: 5 } });
    r.sim.fire(t.id, 1, { x: 4, z: 5 });
    return r;
  };

  it("a damage trap with a save emits one save check, saved and failed", () => {
    const props = { damage: "2", saveVs: "poison", saveTarget: 12 };
    const saved = fireOn(trap("n", "needle", 4, 5, props), MAX);
    expect(saved.checks).toMatchObject([{ check: "save", actor: "party", dice: "d20", direction: "over", target: 12, roll: 20, success: true, sourceId: "n" }]);
    expect(saved.checks[0]!.text).toContain("Save vs poison");
    const failed = fireOn(trap("n", "needle", 4, 5, props), MIN);
    expect(failed.checks).toMatchObject([{ check: "save", roll: 1, success: false }]);
  });

  it("saveVs none emits nothing", () => {
    expect(fireOn(trap("n", "needle", 4, 5, { damage: "2", saveVs: "none" }), MAX).checks).toEqual([]);
  });

  it("flash and glyph each emit one", () => {
    for (const t of [
      trap("f", "flash", 4, 5, { saveVs: "death" }),
      trap("y", "glyph", 4, 5, { glyph: "paralysis", saveVs: "death" }),
    ]) {
      const r = fireOn(t, MAX);
      expect(r.checks.filter((c) => c.check === "save"), t.id).toHaveLength(1);
    }
  });

  it("sleeping gas emits none when released and one each turn the party stands in its cloud", () => {
    const r = fireOn(trap("g", "gas", 4, 5, { gas: "sleep", saveVs: "death" }), MAX);
    expect(r.checks).toEqual([]);
    const gasAt = (x: number, z: number) => (x === 4 && z === 5 ? { sourceId: "g", density: 0.5 } : null);
    r.sim.gasExposure(2, gasAt, { x: 4, z: 5 });
    r.sim.gasExposure(3, gasAt, { x: 4, z: 5 });
    expect(r.checks.filter((c) => c.check === "save")).toHaveLength(2);
  });

  it("a trap hurting a monster rolls the save as the monster's", () => {
    const r = rig([trap("n", "needle", 4, 5, { damage: "1", saveVs: "death" }), monster("m", 4, 5)], MAX);
    r.sim.step({ turn: 1, player: { x: 1, z: 5 }, prev: { x: 1, z: 5 } });
    r.sim.fire("n", 1, { x: 1, z: 5 });
    expect(r.checks.filter((c) => c.actor === "monster")).toMatchObject([{ check: "save", targetId: "m" }]);
  });
});

describe("attack and block checks", () => {
  const hero = (over: Partial<Combatant> = {}): Combatant => ({ ac: 9, attackBonus: 0, damage: "6", down: false, ...over });
  const at = { x: 2, z: 5 };
  const g = { x: 3, z: 5 };
  const play = (attack: typeof g | null, rng: () => number, over: Partial<Combatant> = {}) => {
    const r = rig([monster("g", 3, 5, { behaviour: "guard" })], rng);
    const evs: SimEvent[] = r.sim.step({ turn: 1, player: at, prev: at, attack, party: hero(over) });
    return { ...r, evs };
  };

  it("a party swing emits an attack check carrying the roll, bonus and needed number, before its combat event", () => {
    const hit = play(g, MAX, { attackBonus: 2 });
    expect(hit.checks[0]).toMatchObject({ check: "attack", actor: "party", dice: "d20", direction: "over", roll: 20, bonus: 2, target: 12, success: true, sourceId: "party", targetId: "g" });
    expect(hit.checks[0]!.text).toMatch(/^You attack the goblin: rolled 20\+2/);
    const combat = hit.evs.find((e) => e.combat?.by === "party")!.combat!;
    expect([hit.checks[0]!.roll, hit.checks[0]!.bonus, hit.checks[0]!.target]).toEqual([combat.roll, combat.bonus, combat.needed]);
    const miss = play(g, MIN);
    expect(miss.checks[0]).toMatchObject({ roll: 1, success: false });
  });

  it("a monster hit and a miss each emit a monster attack check", () => {
    // The monster's only roll is its d20.
    const hit = play(null, seq(0.99));
    expect(hit.checks).toMatchObject([{ check: "attack", actor: "monster", roll: 20, bonus: 0, success: true, sourceId: "g", targetId: "party" }]);
    const miss = play(null, seq(0));
    expect(miss.checks).toMatchObject([{ actor: "monster", roll: 1, success: false }]);
  });

  it("a blade emits an attack check with the natural roll and the bonus apart (target 11)", () => {
    const run = (props: Record<string, unknown>, rng: () => number) => {
      const r = rig([trap("b", "spikes", 5, 5, props)], rng);
      for (let t = 1; t <= 3; t++) r.sim.step({ turn: t, player: { x: 5, z: 5 }, prev: { x: t === 1 ? 4 : 5, z: 5 } });
      return r.checks.filter((c) => c.actor === "trap");
    };
    expect(run({ damage: "1" }, MAX)).toMatchObject([{ check: "attack", dice: "d20", direction: "over", target: 11, roll: 20, bonus: 2, success: true, sourceId: "b" }]);
    expect(run({ attackBonus: 3 }, MIN)).toMatchObject([{ roll: 1, bonus: 3, success: false }]);
  });
});

describe("roll scan", () => {
  interface Entry { snippet: string; count: number; kind: "check" | "exempt"; reason: string }
  /** Every d20/d6/d2 roll (and detect roll) line in simulate.ts, matched by the text of the line. */
  const ALLOW: Entry[] = [
    { snippet: "const roll = rollDie(20, rng);", count: 3, kind: "check", reason: "saved() saving throw, party swing, monster to-hit" },
    { snippet: "const natural = rollDie(20, rng);", count: 1, kind: "check", reason: "blade strike" },
    { snippet: "rolled = rollDie(6, rng);", count: 1, kind: "check", reason: "disarm" },
    { snippet: "detectRollOf(chance, rng)", count: 1, kind: "check", reason: "passive trap spot" },
    { snippet: "gemValue(rollDie(20, rng))", count: 1, kind: "exempt", reason: "a gem's loot value, not a check" },
  ];
  const HELP = "A new pass/fail roll must emit a skillcheck (see traps/skillcheck.ts), then add it to the allowlist.";

  it("every d20/d6/d2 roll in simulate.ts is on the allowlist", () => {
    const src: string = simulateSource;
    const rolls = src.split("\n")
      .map((text, i) => ({ text, line: i + 1 }))
      .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l.text) && /rollDie\((?:20|6|2),|detectRoll(?:Of)?\(/.test(l.text));
    const stray = rolls.filter((l) => !ALLOW.some((a) => l.text.includes(a.snippet)));
    expect(stray.map((l) => `simulate.ts line ${l.line}: ${l.text.trim()}`), HELP).toEqual([]);
    for (const a of ALLOW) {
      const n = rolls.filter((l) => l.text.includes(a.snippet)).length;
      expect(n, `${a.kind} (${a.reason}): "${a.snippet}" - ${HELP}`).toBe(a.count);
    }
  });
});
