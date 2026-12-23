import { describe, expect, it } from "vitest";
import { createParty, validatePartySnapshot, type HpChange, type StatChange } from "./party";

function track() {
  const stats: StatChange[] = [];
  const hps: HpChange[] = [];
  return { stats, hps, onStat: (c: StatChange) => stats.push(c), onHp: (c: HpChange) => hps.push(c) };
}

describe("createParty (one pool)", () => {
  it("starts from the definition, hp defaulting to maxHp, rounded and clamped", () => {
    expect(createParty({ maxHp: 12, stats: { ac: 4 } }).state()).toEqual({ hp: 12, maxHp: 12, down: false, stats: { ac: 4 } });
    expect(createParty({ maxHp: 7.6, hp: 99 }).state()).toMatchObject({ hp: 8, maxHp: 8 });
    expect(createParty({ maxHp: 5, hp: -3 }).state()).toMatchObject({ hp: 0, down: true });
  });

  it("damage takes at most the HP left, reports the loss, and fires hp/stat without a character", () => {
    const t = track();
    const p = createParty({ maxHp: 10, hp: 4 }, t.onStat, t.onHp);
    expect(p.damage(3)).toEqual({ amount: 3, hp: 1, maxHp: 10 });
    expect(p.damage(5)).toEqual({ amount: 1, hp: 0, maxHp: 10 });
    expect(p.damage(5)).toEqual({ amount: 0, hp: 0, maxHp: 10 });
    expect(t.hps).toEqual([{ hp: 1, maxHp: 10, prev: 4 }, { hp: 0, maxHp: 10, prev: 1 }]);
    expect(t.stats).toEqual([{ stat: "hp", value: 1, prev: 4 }, { stat: "hp", value: 0, prev: 1 }]);
    expect(p.state().down).toBe(true);
  });

  it("lethal damage drops the pool to 0; non-finite or negative damage does nothing", () => {
    const p = createParty({ maxHp: 10 });
    expect(p.damage(NaN)).toEqual({ amount: 0, hp: 10, maxHp: 10 });
    expect(p.damage(-4)).toEqual({ amount: 0, hp: 10, maxHp: 10 });
    expect(p.damage(1, { lethal: true })).toEqual({ amount: 10, hp: 0, maxHp: 10 });
  });

  it("heal is capped at maxHp and returns the HP gained", () => {
    const t = track();
    const p = createParty({ maxHp: 10, hp: 6 }, t.onStat, t.onHp);
    expect(p.heal(3)).toBe(3);
    expect(p.heal(9)).toBe(1);
    expect(p.heal(2)).toBe(0);
    expect(p.heal(-5)).toBe(0);
    expect(p.state().hp).toBe(10);
    expect(t.hps.map((h) => h.hp)).toEqual([9, 10]);
  });

  it("setStat clamps hp, lowers hp with maxHp, and stores other stats", () => {
    const t = track();
    const p = createParty({ maxHp: 10 }, t.onStat, t.onHp);
    p.setStat("hp", 50);
    expect(p.state().hp).toBe(10);
    p.setStat("maxHp", 6);
    expect(p.state()).toMatchObject({ hp: 6, maxHp: 6 });
    p.setStat("maxHp", 0);
    expect(p.state().maxHp).toBe(1);
    p.setStat("ac", 4);
    p.setStat("ac", 4); // unchanged: no event
    expect(p.state().stats).toEqual({ ac: 4 });
    expect(t.stats.filter((s) => s.stat === "ac")).toEqual([{ stat: "ac", value: 4, prev: undefined }]);
    // Raising maxHp keeps hp and still reports the new maximum.
    expect(t.hps[t.hps.length - 1]).toEqual({ hp: 1, maxHp: 1, prev: 6 });
    p.setStat("maxHp", 5);
    expect(t.hps[t.hps.length - 1]).toEqual({ hp: 1, maxHp: 5, prev: 1 });
  });

  it("rejects bad stat names and values (changing nothing)", () => {
    const p = createParty({ maxHp: 10 });
    expect(() => p.setStat("", 1)).toThrow(/non-empty string/);
    expect(() => p.setStat("__proto__", 1)).toThrow(/can't be named "__proto__"/);
    expect(() => p.setStat("ac", NaN)).toThrow(/stat "ac" must be a finite number/);
    expect(() => p.setStat("ac", "4" as never)).toThrow(/finite number/);
    expect(p.state()).toEqual({ hp: 10, maxHp: 10, down: false, stats: {} });
  });

  it("rejects a bad definition", () => {
    expect(() => createParty({ maxHp: 0 })).toThrow(/maxHp must be at least 1/);
    expect(() => createParty({ maxHp: NaN })).toThrow(/maxHp must be a finite number/);
    expect(() => createParty({ maxHp: 5, hp: Infinity })).toThrow(/hp must be a finite number/);
    expect(() => createParty({ maxHp: 5, stats: { hp: 2 } })).toThrow(/stat named "hp" \(use hp\/maxHp\)/);
    expect(() => createParty({ maxHp: 5, stats: { ac: "x" as never } })).toThrow(/"ac" must be a finite number/);
    expect(() => createParty([{ id: "warrior", maxHp: 4 }] as never)).toThrow(/must be an object/);
  });

  it("reset restores the definition and reports what changed", () => {
    const t = track();
    const p = createParty({ maxHp: 10, hp: 8, stats: { ac: 4 } }, t.onStat, t.onHp);
    p.setStat("maxHp", 20);
    p.setStat("hp", 15);
    p.setStat("ac", 1);
    p.setStat("torch", 3);
    t.stats.length = 0;
    p.reset();
    expect(p.state()).toEqual({ hp: 8, maxHp: 10, down: false, stats: { ac: 4 } });
    // Lowering maxHp clamps hp first, then hp goes to its start value.
    expect(t.stats.map((s) => [s.stat, s.value])).toEqual([["maxHp", 10], ["hp", 10], ["hp", 8], ["ac", 4]]);
  });

  it("snapshots are copies and round-trip through restore, firing only for changed values", () => {
    const t = track();
    const p = createParty({ maxHp: 10, stats: { ac: 4, torch: 1 } }, t.onStat, t.onHp);
    p.setStat("hp", 3);
    const snap = p.snapshot();
    expect(snap).toEqual({ hp: 3, maxHp: 10, stats: { ac: 4, torch: 1 } });
    snap.stats.ac = 99;
    expect(p.state().stats.ac).toBe(4);
    const saved = p.snapshot();
    p.setStat("maxHp", 30);
    p.setStat("hp", 30);
    p.setStat("ac", 0);
    p.setStat("lamp", 2);
    t.stats.length = 0;
    p.restore(saved);
    expect(p.state()).toEqual({ hp: 3, maxHp: 10, down: false, stats: { ac: 4, torch: 1 } });
    expect(t.stats.map((s) => [s.stat, s.value])).toEqual([["maxHp", 10], ["hp", 10], ["hp", 3], ["ac", 4]]);
    t.stats.length = 0;
    p.restore(saved);
    expect(t.stats).toEqual([]);
  });

  it("restore validates first and changes nothing on a throw", () => {
    const p = createParty({ maxHp: 10, hp: 5 });
    const before = p.state();
    expect(() => p.restore([{ id: "player", name: "p", hp: 1, maxHp: 4, stats: {} }] as never)).toThrow(/saved party must be an object/);
    expect(() => p.restore({ hp: 1, maxHp: 0, stats: {} })).toThrow(/maxHp must be at least 1/);
    expect(() => p.restore({ hp: NaN, maxHp: 4, stats: {} })).toThrow(/saved party hp must be a finite number/);
    expect(() => p.restore({ hp: 1, maxHp: 4, stats: { maxHp: 2 } })).toThrow(/can't hold a stat named "maxHp"/);
    expect(() => p.restore({ hp: 1, maxHp: 4 } as never)).toThrow(/saved party stats must be an object/);
    expect(p.state()).toEqual(before);
  });

  it("validatePartySnapshot accepts the { hp, maxHp, stats } shape", () => {
    expect(() => validatePartySnapshot({ hp: 0, maxHp: 1, stats: { ac: -2 } })).not.toThrow();
    expect(() => validatePartySnapshot(null)).toThrow(/saved party must be an object/);
  });
});
