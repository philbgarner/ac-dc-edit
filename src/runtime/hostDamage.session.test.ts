/** dealDamage, heal and setCharges in a session: what a game does to HP and charges by itself. */
import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { ItemDef, Level, PlacedObject } from "../model/types";
import { defaultProps } from "../traps/registry";
import type { SessionEvents } from "./session";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const open = (): Level => {
  const lv = createLevel("A", 12, 12);
  lv.cells.solid.fill(0);
  return lv;
};
const monster = (props: Record<string, unknown> = {}, id = "m"): PlacedObject =>
  ({ id, kind: "monster", x: 5, z: 1, props: { type: "goblin", hitDice: "20", damage: "1", armourClass: 7, sightRange: 1, leash: 0, behaviour: "guard", ...props } });
const crate = (props: Record<string, unknown> = {}): PlacedObject =>
  ({ id: "crate", kind: "decoration", x: 8, z: 8, props: { type: "crate", name: "crate", destructible: true, hp: 6, damagedSprite: "cracked", sprite: "whole", ...props } });
const receiver = (channel: string): PlacedObject =>
  ({ id: "heard", kind: "trap", trapType: "receiver", x: 0, z: 0, props: { ...defaultProps("receiver" as never), channel } });
const item = (id: string, more: Partial<ItemDef> = {}): ItemDef => ({ id, name: id, sprite: "", kind: "treasure", valueTier: 0, slots: 1, value: 1, ...more });
const items: ItemDef[] = [
  item("staff", { spell: { effect: "damage", dice: "1", charges: 3 } }),
  item("scroll", { kind: "consumable", spell: { effect: "heal", dice: "4" } }),
  item("cloak", { gear: { slot: "worn", resist: "fire" } }),
  item("rock"),
];

const last = (calls: unknown[][]) => calls[calls.length - 1];

/** The party stands on (5,5) with 40 HP. */
async function setup(...objects: PlacedObject[]) {
  const level = open();
  level.objects.push(...objects);
  const r = await makeSession({ levels: [level], start: { x: 5, z: 5 }, items, party: { maxHp: 40, stats: { ac: 7 } } });
  await r.s.ready;
  const seen: string[] = [];
  const on = <K extends keyof SessionEvents>(k: K) => {
    const out: SessionEvents[K][] = [];
    r.s.on(k, (e) => { out.push(e); seen.push(k); });
    return out;
  };
  const state = (id = "m") => r.s.inspect().monsters.find((m) => m.id === id)!.state;
  return { ...r, on, seen, state };
}

describe("dealDamage to the party", () => {
  it("takes HP, shows it and passes no turn", async () => {
    const { s, on, fake } = await setup();
    const damage = on("damage"), turns = on("turn"), log = on("log");
    expect(s.dealDamage("party", 6.4, { type: "cold", text: "The cold bites." })).toEqual(
      { ok: true, target: "party", amount: 6, lost: 6, hp: 34, maxHp: 40, dead: false, text: "The cold bites." });
    expect(damage).toEqual([expect.objectContaining({ amount: 6, lost: 6, hp: 34, damageType: "cold", lethal: false, text: "The cold bites." })]);
    expect(log.map((l) => l.text)).toEqual(["The cold bites."]);
    expect(fake.calls.flashParty).toHaveLength(1);
    expect(last(fake.calls.showFloatingText).slice(0, 2)).toEqual(["party:sprite", "6"]);
    expect(turns).toEqual([]);
    s.destroy();
  });
  it("counts worn resistance", async () => {
    const { s, on } = await setup();
    s.giveItem("cloak", { equip: true });
    const damage = on("damage");
    expect(s.dealDamage("party", 9, { type: "fire", text: "Hot!" })).toMatchObject({ amount: 4, lost: 4, resisted: 5, hp: 36, text: "Hot! (resisted)" });
    expect(damage[0]).toMatchObject({ amount: 4, resisted: 5 });
    s.destroy();
  });
  it("kills, and then refuses every target", async () => {
    const { s, on } = await setup(monster());
    const death = on("death");
    expect(s.dealDamage("party", 99)).toMatchObject({ ok: true, amount: 99, lost: 40, hp: 0, dead: true });
    expect(death).toHaveLength(1);
    expect(s.dealDamage("party", 1)).toEqual({ ok: false, reason: "dead", target: "party" });
    expect(s.heal("party", 1)).toEqual({ ok: false, reason: "dead", target: "party" });
    expect(s.dealDamage("m", 1)).toEqual({ ok: false, reason: "dead", target: "m" });
    s.destroy();
  });
  it("works in a turn handler, the turn after it still coming, and while paused", async () => {
    const { s } = await setup();
    const off = s.on("turn", () => { s.dealDamage("party", 2); });
    expect(await s.act("wait")).toBe(true);
    expect(await s.act("wait")).toBe(true);
    off();
    expect(s.getState()).toMatchObject({ hp: 36, turn: 2 });
    s.pause();
    expect(s.dealDamage("party", 1)).toMatchObject({ ok: true, hp: 35 });
    s.destroy();
  });
});

describe("dealDamage to a monster", () => {
  it("hurts it and brings it into the fight, without a turn", async () => {
    const { s, on, state } = await setup(monster({ hostile: false }));
    const hit = on("monster"), engage = on("monsterengage"), fight = on("encounter");
    expect(s.dealDamage("m", 5)).toEqual({ ok: true, target: "m", amount: 5, lost: 5, hp: 15, maxHp: 20, dead: false, text: "The goblin takes 5 magic damage (15/20 HP)" });
    expect(hit).toEqual([expect.objectContaining({ id: "m", amount: 5, lost: 5, hp: 15, dead: false, damageType: "magic" })]);
    expect(engage).toHaveLength(1);
    expect(fight[0]).toMatchObject({ state: "start" });
    expect(state()).toMatchObject({ hostile: true, engaged: true });
    expect(s.getState().turn).toBe(0);
    s.destroy();
  });
  it("leaves its mood alone with provoke off, a charm too", async () => {
    const { s, state } = await setup(monster({ hostile: false }), { ...monster({}, "pet"), x: 6 });
    s.patchMonster("pet", { charmed: true });
    for (const id of ["m", "pet"]) s.dealDamage(id, 5, { provoke: false });
    expect(state()).toMatchObject({ hp: 15, hostile: false, engaged: false, alerted: false });
    expect(state("pet")).toMatchObject({ hp: 15, charmed: true });
    s.dealDamage("pet", 1);
    expect(state("pet")).toMatchObject({ charmed: false, engaged: true });
    s.destroy();
  });
  it.each([true, false])("a kill drops its items and sends its death channel, once (provoke %s)", async (provoke) => {
    const { s, on, state } = await setup(monster({ deathChannel: "king dead", dropItemIds: ["rock"] }), receiver("king dead"));
    s.dealDamage("m", 1, { provoke });
    const hit = on("monster"), said = on("broadcast"), fight = on("encounter");
    expect(s.dealDamage("m", 50, { provoke, text: "Struck down." })).toEqual({ ok: true, target: "m", amount: 50, lost: 19, hp: 0, maxHp: 20, dead: true, text: "Struck down." });
    expect(hit).toEqual([expect.objectContaining({ dead: true, lost: 19, text: "Struck down.", dropped: [expect.anything()] })]);
    expect(said.map((b) => b.channel)).toEqual(["king dead"]);
    expect(s.floorItems().map((f) => f.item.defId)).toEqual(["rock"]);
    expect(fight.map((f) => f.state)).toEqual(provoke ? ["end"] : []);
    expect(state().dead).toBe(true);
    expect(s.dealDamage("m", 1)).toEqual({ ok: false, reason: "dead", target: "m" });
    expect(said).toHaveLength(1);
    s.destroy();
  });
  it("counts its resistance", async () => {
    const { s } = await setup(monster({ damageResists: ["fire"] }));
    expect(s.dealDamage("m", 9, { type: "fire" })).toMatchObject({ amount: 4, lost: 4, resisted: 5, hp: 16 });
    expect(s.dealDamage("m", 9, { type: "cold" })).toMatchObject({ amount: 9, hp: 7 });
    s.destroy();
  });
  it("can't reach a dormant one", async () => {
    const { s, state } = await setup(monster({ dormant: "inert" }));
    expect(s.dealDamage("m", 9)).toEqual({ ok: false, reason: "dormant", target: "m" });
    expect(s.heal("m", 9)).toEqual({ ok: false, reason: "dormant", target: "m" });
    expect(state().hp).toBe(20);
    s.destroy();
  });
  it("a hit on another from a monster handler lands too", async () => {
    const { s, state } = await setup(monster(), { ...monster({}, "b"), x: 6 });
    s.once("monster", () => { s.dealDamage("b", 3); });
    expect(s.dealDamage("m", 4)).toMatchObject({ hp: 16 });
    expect([state().hp, state("b").hp]).toEqual([16, 17]);
    s.destroy();
  });
});

describe("dealDamage to furniture", () => {
  it("damages and destroys it as applyDamage does, without a turn", async () => {
    const { s, on, seen } = await setup(crate({ dropItemIds: ["rock"] }));
    const hit = on("furniturehit");
    on("furnituredestroyed");
    expect(s.dealDamage("crate", 2, { type: "fire", text: "It smoulders." })).toEqual({ ok: true, target: "crate", amount: 2, lost: 2, hp: 4, maxHp: 6, dead: false, text: "It smoulders." });
    expect(hit[0]).toMatchObject({ id: "crate", amount: 2, damageType: "fire", hp: 4, stage: "damaged", text: "It smoulders." });
    expect(s.dealDamage("crate", 9)).toMatchObject({ amount: 9, lost: 4, hp: 0, dead: true });
    expect(seen).toEqual(["furniturehit", "furnituredestroyed", "furniturehit"]);
    expect(s.floorItems()).toHaveLength(1);
    expect(s.getState().turn).toBe(0);
    for (const r of [s.dealDamage("crate", 1), s.heal("crate", 1)]) expect(r).toEqual({ ok: false, reason: "destroyed", target: "crate" });
    s.destroy();
  });
});

describe("heal", () => {
  it("heals the party up to its maximum and says so", async () => {
    const { s, on, seen, fake } = await setup();
    s.setHp(30);
    on("hp");
    const heal = on("heal"), log = on("log");
    expect(s.heal("party", 4)).toEqual({ ok: true, target: "party", healed: 4, hp: 34, maxHp: 40 });
    expect(log).toEqual([]);
    expect(s.heal("party", 50, { text: "The spring heals you." })).toEqual({ ok: true, target: "party", healed: 6, hp: 40, maxHp: 40 });
    expect(heal[1]).toMatchObject({ id: "party", healed: 6, hp: 40, maxHp: 40, text: "The spring heals you." });
    expect(seen).toEqual(["hp", "heal", "hp", "log", "heal"]);
    expect(last(fake.calls.showFloatingText).slice(0, 2)).toEqual(["party:sprite", "6"]);
    expect(s.heal("party", 1, { text: "no" })).toEqual({ ok: false, reason: "unhurt", target: "party" });
    expect([heal.length, log.length, s.getState().turn]).toEqual([2, 1, 0]);
    s.destroy();
  });
  it("heals a monster and mends furniture, its look too", async () => {
    const { s, state, fake } = await setup(monster(), crate());
    s.dealDamage("m", 8);
    s.dealDamage("crate", 3);
    expect(s.heal("m", 5)).toMatchObject({ healed: 5, hp: 17 });
    expect(state().hp).toBe(17);
    expect(last(fake.calls.setObjectSprite)).toEqual(["crate", "cracked"]);
    expect(s.heal("crate", 5)).toEqual({ ok: true, target: "crate", healed: 3, hp: 6, maxHp: 6 });
    expect(last(fake.calls.setObjectSprite)).toEqual(["crate", "whole"]);
    s.destroy();
  });
});

describe("bad input", () => {
  it("throws and changes nothing", async () => {
    const { s } = await setup(monster(), crate({ destructible: false }), receiver("x"));
    for (const f of [s.dealDamage, s.heal]) {
      for (const n of [0, 0.4, -3, NaN, Infinity, "5"]) expect(() => f("m", n as number)).toThrow(/amount of 1 or more/);
      for (const id of ["", 5, undefined]) expect(() => f(id as string, 1)).toThrow(/needs "party" or an object's id/);
      for (const id of ["nobody", "heard"]) expect(() => f(id, 1)).toThrow(/found no monster or furniture/);
      expect(() => f("crate", 1)).toThrow(/isn't destructible/);
      expect(() => f("m", 1, "fire" as never)).toThrow(/opts to be an object/);
      expect(() => f("m", 1, { text: 5 } as never)).toThrow(/text must be a string/);
    }
    expect(() => s.dealDamage("m", 1, { type: "love" as never })).toThrow(/damage type/);
    expect(() => s.dealDamage("m", 1, { provoke: 1 as never })).toThrow(/provoke/);
    expect(s.inspect().monsters[0].state.hp).toBe(20);
    s.destroy();
    expect(s.dealDamage("party", 1)).toEqual({ ok: false, reason: "loading", target: "party" });
  });
});

describe("setCharges", () => {
  it("fills, sets and empties a staff in place, without a turn", async () => {
    const { s, on } = await setup(monster());
    s.giveItem("rock");
    const { uid, slot } = s.giveItem("staff")!;
    await s.castItem(uid, { target: "m" });
    const { turn } = s.getState();
    const inv = on("inventory"), log = on("log");
    s.pause();
    expect(s.setCharges(uid)).toMatchObject({ uid, slot, charges: 3 });
    expect(s.setCharges(uid)).toMatchObject({ charges: 3 });
    expect(inv).toEqual([expect.objectContaining({ reason: "charges", added: [], removed: [], changed: [expect.objectContaining({ uid, charges: 3 })] })]);
    expect(s.setCharges(uid, 9)).toMatchObject({ charges: 9 });
    expect(s.setCharges(uid, 0)).toMatchObject({ charges: 0 });
    s.resume();
    expect(await s.castItem(uid, { target: "m" })).toEqual({ ok: false, reason: "noCharges" });
    expect(log).toEqual([]);
    expect(s.getState().turn).toBe(turn);
    s.destroy();
  });
  it("fills a scroll to its one casting; other items and unknown uids give null", async () => {
    const { s } = await setup();
    const scroll = s.giveItem("scroll")!.uid;
    expect(s.setCharges(scroll, 0)).toMatchObject({ charges: 0 });
    expect(s.setCharges(scroll)).toMatchObject({ charges: 1 });
    expect(s.setCharges(s.giveItem("rock")!.uid)).toBeNull();
    expect(s.setCharges("nothing")).toBeNull();
    for (const n of [-1, 1.5, 100, NaN, "3"]) expect(() => s.setCharges(scroll, n as number)).toThrow(/whole number 0-99/);
    expect(() => s.setCharges(3 as unknown as string)).toThrow(/uid/);
    s.destroy();
  });
});
