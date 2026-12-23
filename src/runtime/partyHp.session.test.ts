/**
 * The party's one HP pool in a session: damage from traps,
 * monsters and saves comes off it whole, "death" fires once at 0 (checkDeath), raising HP, restart
 * and a checkpoint revive, the old per-character API throws, and the load() options that set it.
 */
import { describe, expect, it, vi } from "vitest";
import type { Level, PlacedObject } from "../model/types";
import { createLevel } from "../model/ops";
import { defaultProps, getTrapType, partyStatsOf } from "../traps/registry";
import { makeSession, type MakeSessionOptions } from "./testing/fakeLive";
import { load } from "./index";
import { partyDefOf } from "./party";
import { partyStatsOfBundle } from "./bundle";
import type { SessionEvents } from "./session";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), hidden: false, ...props } });
const settle = () => new Promise<void>((r) => setTimeout(r, 0));

/** 8 HP; armour so bad (descending AC 30) every monster blow hits. */
const pool = (maxHp = 8) => ({ maxHp, stats: { ac: 30 } });

/** Open 8x8, the party at 2,2 facing north: a 3-damage needle and a save-or-die needle on the party's cell, a checkpoint one step ahead. */
function trapLevel(): Level {
  const l = createLevel("A", 8, 8);
  l.id = "A";
  l.cells.solid.fill(0);
  l.objects.push(
    trap("t", "needle", 2, 2, { damage: "3", saveVs: "none", lethal: false, rearm: "always" }),
    trap("die", "needle", 2, 2, { damage: "1", saveVs: "death", lethal: true, rearm: "always" }),
    trap("cp", "checkpoint", 2, 1, { range: 0 }),
  );
  return l;
}
/** Open 8x8 with a chasing 1-damage goblin right ahead of the party. */
function monsterLevel(): Level {
  const l = createLevel("M", 8, 8);
  l.id = "M";
  l.cells.solid.fill(0);
  l.objects.push({ id: "m", kind: "monster", x: 2, z: 1, props: { type: "goblin", hitDice: "200", behaviour: "chase", sightRange: 10, leash: 0, damage: "1" } });
  return l;
}

async function setup(levels: Level[], over: MakeSessionOptions = {}) {
  const r = await makeSession({ levels, party: pool(), ...over });
  await r.s.ready;
  const on = <K extends keyof SessionEvents>(k: K) => {
    const out: SessionEvents[K][] = [];
    r.s.on(k, (e) => out.push(e));
    return out;
  };
  return { ...r, on };
}

describe("one HP pool", () => {
  it("a trap's full damage comes off the pool: one damage event with lost, hp and maxHp, no character", async () => {
    const { s, on } = await setup([trapLevel()]);
    const dmg = on("damage");
    const hps = on("hp");
    s.fire("t");
    expect(dmg).toHaveLength(1);
    expect(dmg[0]).toMatchObject({ amount: 3, lost: 3, hp: 5, maxHp: 8, lethal: false, sourceId: "t" });
    expect(dmg[0]).not.toHaveProperty("hits");
    expect(dmg[0]).not.toHaveProperty("character");
    expect(hps).toEqual([{ hp: 5, maxHp: 8, prev: 8 }]);
    expect(s.getState()).toMatchObject({ hp: 5, maxHp: 8, dead: false });
    // Less HP left than the damage: lost is what it had.
    s.setHp(2);
    s.fire("t");
    expect(dmg[1]).toMatchObject({ amount: 3, lost: 2, hp: 0 });
    s.destroy();
  });

  it("a monster's blow hits the pool; death fires once at 0 with { levelId, turn, sourceId } and no character", async () => {
    const { s, on } = await setup([monsterLevel()], { party: { maxHp: 2, stats: { ac: 30 } } });
    const blows = on("damage");
    const deaths = on("death");
    for (let i = 0; i < 12 && !s.getState().dead; i++) await s.act("wait");
    expect(blows.length).toBeGreaterThan(0);
    for (const b of blows) expect(b).not.toHaveProperty("character");
    expect(s.getState()).toMatchObject({ hp: 0, dead: true });
    expect(deaths).toHaveLength(1);
    expect(deaths[0]).toEqual({ levelId: "M", turn: s.getState().turn, sourceId: "m" });
    // Dead: nothing more happens (no second death).
    expect(await s.act("wait")).toBe(false);
    expect(deaths).toHaveLength(1);
    s.destroy();
  });

  it("death fires once from a lethal save, setHp(0) and setStat(\"hp\", 0); raising HP revives", async () => {
    const { s, on } = await setup([trapLevel()], { rng: () => 0 });
    const deaths = on("death");
    s.fire("die"); // a failed save: lethal
    expect(s.getState()).toMatchObject({ hp: 0, dead: true });
    expect(deaths).toEqual([expect.objectContaining({ sourceId: "die" })]);
    s.setHp(0);
    expect(deaths).toHaveLength(1);
    s.setHp(3);
    expect(s.getState()).toMatchObject({ hp: 3, dead: false });
    expect(await s.act("turnLeft")).toBe(true);
    s.setHp(0);
    expect(deaths).toHaveLength(2);
    expect(deaths[1]).not.toHaveProperty("sourceId");
    s.setStat("hp", 1);
    expect(s.getState().dead).toBe(false);
    s.setStat("hp", 0);
    expect(deaths).toHaveLength(3);
    for (const d of deaths) expect(d).not.toHaveProperty("character");
    s.destroy();
  });

  it("restart() and restoreCheckpoint() revive with the saved pool", async () => {
    const { s } = await setup([trapLevel()]);
    s.setHp(3);
    expect(await s.act("moveForward")).toBe(true); // onto the checkpoint
    await settle();
    const saved = s.getLastCheckpoint()!;
    expect(saved.party).toEqual({ hp: 3, maxHp: 8, stats: { ac: 30 } });
    s.setStat("ac", 2);
    s.setHp(0);
    expect(s.getState().dead).toBe(true);
    expect(await s.respawn()).toBe("checkpoint");
    expect(s.getStats()).toEqual({ hp: 3, maxHp: 8, ac: 30 });
    expect(s.getState().dead).toBe(false);
    s.setHp(0);
    await s.restart();
    expect(s.getState()).toMatchObject({ hp: 8, maxHp: 8, dead: false });
    s.destroy();
  });

  it("a version 1 checkpoint is rejected with a readable error, changing nothing", async () => {
    const { s } = await setup([trapLevel()]);
    expect(await s.act("moveForward")).toBe(true);
    await settle();
    const v1 = { ...s.getLastCheckpoint()!, version: 1, party: [{ id: "warrior", name: "Logun", hp: 1, maxHp: 4, stats: {} }] };
    s.setHp(5);
    await expect(s.restoreCheckpoint(v1 as never)).rejects.toThrow(
      "Roguelike: checkpoint version 1 is from before the single-party combat and can't be restored (start again or use a newer save)",
    );
    expect(s.getState()).toMatchObject({ hp: 5, x: 2, z: 1 });
    s.destroy();
  });

  it("the old per-character setHp and setStat forms throw; getStats and getState().stats report the pool", async () => {
    const { s } = await setup([trapLevel()], { party: { maxHp: 8, stats: { ac: 4, torch: 2 } } });
    expect(() => (s.setHp as (...a: unknown[]) => void)("warrior", 1)).toThrow(/setHp\(character, n\) was removed: the party has one HP pool/);
    expect(() => (s.setStat as (...a: unknown[]) => void)("warrior", "hp", 1)).toThrow(/setStat\(character, stat, value\) was removed/);
    expect(() => s.setStat("ac", NaN)).toThrow(/finite number/);
    expect(s.getState().hp).toBe(8);
    expect(s.getStats()).toEqual({ hp: 8, maxHp: 8, ac: 4, torch: 2 });
    expect(s.getState().stats).toEqual(s.getStats());
    expect(s.inspect().stats).toEqual(s.getStats());
    expect(s.getState()).not.toHaveProperty("party");
    expect("getParty" in s || "getCharacter" in s).toBe(false);
    // A copy.
    s.getStats().ac = 99;
    expect(s.getStats().ac).toBe(4);
    s.destroy();
  });

  it("the stats drive melee: the party's ac is what monsters roll against", async () => {
    const { s, on } = await setup([monsterLevel()], { party: { maxHp: 50, stats: { ac: 30 } } });
    const swings = on("combat");
    for (let i = 0; i < 6 && !swings.some((e) => e.by === "monster"); i++) await s.act("wait");
    const blow = swings.find((e) => e.by === "monster")!;
    expect(blow).toMatchObject({ target: "party", needed: 19 - 30 });
    s.destroy();
  });
});

describe("load() options for the party", () => {
  const container = {} as HTMLElement;
  it("the removed party, combatSides and trapDamageShare options each throw a readable error", async () => {
    await expect(load({} as never, { container, ...({ party: [{ id: "warrior", maxHp: 4 }] } as object) }))
      .rejects.toThrow('Roguelike.load: the "party" option was removed: the party is one HP pool now; pass maxHp, hp and stats instead (DOCUMENTATION.md 11.4)');
    await expect(load({} as never, { container, ...({ combatSides: {} } as object) }))
      .rejects.toThrow(/^Roguelike\.load: the "combatSides" option was removed \(the combat menu is gone; see DOCUMENTATION\.md 11\.4\)$/);
    await expect(load({} as never, { container, ...({ trapDamageShare: 0.5 } as object) }))
      .rejects.toThrow(/^Roguelike\.load: the "trapDamageShare" option was removed/);
    await expect(load({} as never, { container, keys: { combat1: ["Digit1"] } as never }))
      .rejects.toThrow(/^Roguelike\.load: unknown action "combat1" in keys/);
  });

  it("bad maxHp, hp or stats reject load()", async () => {
    await expect(load({} as never, { container, maxHp: 0 })).rejects.toThrow(/Roguelike\.load: .*maxHp must be at least 1/);
    await expect(load({} as never, { container, hp: NaN })).rejects.toThrow(/Roguelike\.load: .*hp must be a finite number/);
    await expect(load({} as never, { container, stats: { hp: 3 } })).rejects.toThrow(/Roguelike\.load: .*stat named "hp"/);
    await expect(load({} as never, { container, stats: { ac: "4" as never } })).rejects.toThrow(/Roguelike\.load: .*"ac" must be a finite number/);
  });

  it("maxHp, hp and stats are merged over the export's player start stats", () => {
    const bundle = { playerStart: { levelId: "A", x: 1, z: 1, facing: 0, hp: 12, ac: 5, attackBonus: 2, damage: "2d4+1" } };
    const start = partyStatsOfBundle(bundle);
    expect(partyDefOf(start)).toEqual({ maxHp: 12, stats: { ac: 5, attackBonus: 2, damageDice: 2, damageDie: 4, damageBonus: 1 }, damageType: "slashing" });
    // A host's { ac: 4 } keeps the export's damage; maxHp and hp override.
    expect(partyDefOf(start, { maxHp: 30, hp: 10, stats: { ac: 4, torch: 1 } })).toEqual({
      maxHp: 30, hp: 10, stats: { ac: 4, attackBonus: 2, damageDice: 2, damageDie: 4, damageBonus: 1, torch: 1 }, damageType: "slashing",
    });
    // An older export without the fields: the defaults.
    expect(partyDefOf(partyStatsOfBundle({ playerStart: null }))).toEqual({ maxHp: 20, stats: { ac: 9, attackBonus: 0, damageDice: 1, damageDie: 6, damageBonus: 0 }, damageType: "slashing" });
    expect(partyStatsOf({ damage: "3" }).dice).toEqual({ count: 1, sides: 1, modifier: 2 });
  });

  it("the melee damage type: the export's, a host override, a bad one rejected", async () => {
    const start = partyStatsOfBundle({ playerStart: { levelId: "A", x: 1, z: 1, facing: 0, damageType: "fire" } });
    expect(partyDefOf(start).damageType).toBe("fire");
    expect(partyDefOf(start, { damageType: "cold" }).damageType).toBe("cold");
    const container = {} as HTMLElement;
    for (const damageType of ["water", "Fire", ""])
      await expect(load({} as never, { container, damageType: damageType as never })).rejects.toThrow(/Roguelike\.load: .*damageType must be one of piercing, slashing/);
  });

  it("getDamageType() is the party's, and restart() and a checkpoint restore keep it", async () => {
    const plain = await setup([trapLevel()]);
    expect(plain.s.getDamageType()).toBe("slashing");
    plain.s.destroy();
    const { s } = await setup([trapLevel()], { party: { ...pool(), damageType: "fire" } });
    expect(await s.act("moveForward")).toBe(true); // onto the checkpoint
    await settle();
    const saved = s.getLastCheckpoint()!;
    expect(saved.party).not.toHaveProperty("damageType");
    await s.restart();
    expect(s.getDamageType()).toBe("fire");
    await s.restoreCheckpoint(saved);
    expect(s.getDamageType()).toBe("fire");
    s.destroy();
  });

  it("the start's damage dice reach the attack: 1d1+2 always deals 3", async () => {
    const l = monsterLevel();
    const def = partyDefOf(partyStatsOf({ hp: 50, attackBonus: 20, damage: "3" }));
    const { s, on } = await setup([l], { party: def, rng: () => 0.5 });
    const hurts = on("monster");
    expect(await s.act("moveForward")).toBe(true);
    expect(hurts[0]).toMatchObject({ id: "m", amount: 3 });
    s.destroy();
  });
});
