/** Item spells in a session: aiming, effects, charges, refusals, checkpoints; and giveItem. */
import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { ItemDef, ItemSpell, Level, PlacedObject } from "../model/types";
import { defaultProps, getTrapType } from "../traps/registry";
import type { SessionEvents } from "./session";
import type { CheckpointState } from "./checkpoint";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const open = (): Level => {
  const lv = createLevel("A", 12, 12);
  lv.cells.solid.fill(0);
  return lv;
};
const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "200", damage: "1", armourClass: 7, sightRange: 1, leash: 0, behaviour: "guard", ...props } });
const spellItem = (id: string, spell: ItemSpell, more: Partial<ItemDef> = {}): ItemDef => ({ id, name: id, sprite: "", kind: "treasure", valueTier: 0, slots: 1, value: 1, spell, ...more });
const items: ItemDef[] = [
  spellItem("staff", { effect: "damage", name: "fire bolt", dice: "9", damageType: "fire", charges: 2 }, { gear: { slot: "weapon", damage: "1d1+6" } }),
  spellItem("burst", { effect: "damage", dice: "5", radius: 1, charges: 9 }),
  spellItem("venom", { effect: "poison", dice: "3" }),
  spellItem("scroll", { effect: "charm" }, { kind: "consumable", use: { empty: "ash" } }),
  spellItem("mend", { effect: "heal", dice: "4" }, { kind: "consumable" }),
  spellItem("eye", { effect: "detectMagic" }, { kind: "consumable" }),
  { id: "ash", name: "ash", sprite: "", kind: "junk", valueTier: 0, slots: 1 },
  { id: "club", name: "club", sprite: "", kind: "treasure", valueTier: 0, slots: 1, gear: { slot: "weapon" } },
];

/** The party stands on (5,5) facing north. */
async function setup(objects: PlacedObject[], level = open()) {
  level.objects.push(...objects);
  const r = await makeSession({ levels: [level], start: { x: 5, z: 5 }, items, party: { maxHp: 40, stats: { ac: 7, attackBonus: 30 } } });
  await r.s.ready;
  const on = <K extends keyof SessionEvents>(k: K) => {
    const out: SessionEvents[K][] = [];
    r.s.on(k, (e) => { out.push(e); });
    return out;
  };
  const give = (id: string, equip = false) => r.s.giveItem(id, { equip })!.uid;
  const hp = (id: string) => r.s.inspect().monsters.find((m) => m.id === id)!.state;
  return { ...r, on, give, hp };
}

describe("castItem at monsters", () => {
  it("hits the nearest hostile monster in sight, takes a charge, passes a turn and starts the fight", async () => {
    const { s, on, give } = await setup([monster("far", 5, 0), monster("near", 8, 5)]);
    const uid = give("staff");
    const cast = on("spellcast"), inv = on("inventory"), engage = on("monsterengage");
    const turn = s.getState().turn;
    expect(s.spellTargets(uid).map((t) => t.id)).toEqual(["near", "far"]);
    const r = await s.castItem(uid);
    expect(r).toEqual({ ok: true, effect: "damage", text: "You cast fire bolt from the staff.", charges: 1, target: "near", hits: [{ id: "near", amount: 9, hp: 191, dead: false }] });
    expect(s.getState().turn).toBe(turn + 1);
    expect(inv[0]).toMatchObject({ reason: "cast", changed: [{ uid, charges: 1 }] });
    expect(cast[0]).toMatchObject({ uid, name: "fire bolt", x: 8, z: 5, item: { charges: 2 } });
    expect(engage[0]).toMatchObject({ id: "near", engaged: true });
    s.destroy();
  });

  it("goes at the asked target; a wall, distance or a wrong id is no target", async () => {
    const level = open();
    level.cells.solid[5 * 12 + 7] = 1;
    const { s, give } = await setup([monster("a", 5, 2), monster("b", 5, 1), monster("walled", 9, 5), monster("away", 11, 11)], level);
    const uid = give("burst");
    expect(await s.castItem(uid, { target: "b" })).toMatchObject({ ok: true, target: "b" });
    for (const target of ["walled", "nobody"]) expect(await s.castItem(uid, { target })).toEqual({ ok: false, reason: "noTarget" });
    expect(s.inventory()[0]!.charges).toBe(8);
    s.destroy();
  });

  it("a burst also hits hostile monsters beside the target, never peaceful ones", async () => {
    const { s, give, hp } = await setup([monster("a", 5, 2), monster("b", 6, 2), monster("calm", 4, 2, { hostile: false }), monster("c", 9, 2)]);
    const r = await s.castItem(give("burst"), { target: "a" });
    expect(r.ok && r.hits!.map((h) => h.id)).toEqual(["a", "b"]);
    expect([hp("calm").hp, hp("c").hp]).toEqual([200, 200]);
    s.destroy();
  });

  it("won't pick a peaceful monster by itself unless it is faced", async () => {
    const { s, give } = await setup([monster("calm", 7, 5, { hostile: false })]);
    expect(await s.castItem(give("staff"))).toEqual({ ok: false, reason: "noTarget" });
    s.destroy();
    const b = await setup([monster("calm", 5, 4, { hostile: false })]);
    expect(await b.s.castItem(b.give("staff"))).toMatchObject({ ok: true, target: "calm" });
    b.s.destroy();
  });

  it("poisons, kills and reports it", async () => {
    const { s, give, hp } = await setup([monster("a", 5, 2), monster("weak", 5, 3, { hitDice: "2" })]);
    expect(await s.castItem(give("staff"), { target: "weak" })).toMatchObject({ ok: true, hits: [{ id: "weak", dead: true, hp: 0 }] });
    expect(await s.castItem(give("venom"), { target: "a" })).toMatchObject({ ok: true, hits: [{ id: "a", amount: 3 }] });
    expect(hp("a").poisoned).toBeGreaterThan(0);
    s.destroy();
  });
});

describe("castItem at a cell", () => {
  it("bursts on an empty cell over the hostile monsters beside it, and reports the cell", async () => {
    const { s, on, give, hp } = await setup([monster("a", 4, 2), monster("b", 6, 2), monster("calm", 5, 1, { hostile: false }), monster("c", 8, 2)]);
    const cast = on("spellcast");
    const uid = give("burst");
    const r = await s.castItem(uid, { at: { x: 5, z: 2 } });
    expect(r).toMatchObject({ ok: true, charges: 8 });
    expect(r.ok && r.target).toBeUndefined();
    expect(r.ok && r.hits!.map((h) => h.id)).toEqual(["a", "b"]);
    expect([hp("calm").hp, hp("c").hp]).toEqual([200, 200]);
    expect(cast[0]).toMatchObject({ x: 5, z: 2 });
    s.destroy();
  });

  it("may hit nobody, which still takes the charge and the turn", async () => {
    const { s, give } = await setup([monster("far", 11, 11)]);
    const uid = give("burst");
    const turn = s.getState().turn;
    expect(await s.castItem(uid, { at: { x: 5, z: 3 } })).toMatchObject({ ok: true, hits: [], charges: 8 });
    expect(s.getState().turn).toBe(turn + 1);
    s.destroy();
  });

  it("takes the monster on the cell as its target, also a peaceful one", async () => {
    const { s, give } = await setup([monster("calm", 5, 2, { hostile: false })]);
    expect(await s.castItem(give("staff"), { at: { x: 5, z: 2 } })).toMatchObject({ ok: true, target: "calm" });
    s.destroy();
  });

  it("refuses walls, cells behind them and cells too far away; throws on bad input", async () => {
    const level = open();
    level.cells.solid[5 * 12 + 7] = 1;
    const { s, give } = await setup([], level);
    const uid = give("burst");
    for (const at of [{ x: 7, z: 5 }, { x: 9, z: 5 }, { x: 5, z: 12 }]) {
      expect(await s.castItem(uid, { at })).toEqual({ ok: false, reason: "noTarget" });
      expect(s.spellCells(uid, at)).toEqual([]);
    }
    expect(s.inventory()[0]!.charges).toBe(9);
    await expect(s.castItem(uid, { at: { x: 1.5, z: 2 } })).rejects.toThrow(/cell/);
    await expect(s.castItem(uid, { at: { x: 5, z: 2 }, target: "a" })).rejects.toThrow(/not both/);
    s.destroy();
  });

  it("spellCells lists the reach, and the burst around a cell, also while paused", async () => {
    const level = open();
    level.cells.solid[5 * 12 + 7] = 1;
    const { s, give } = await setup([], level);
    const uid = give("burst");
    s.pause();
    const reach = s.spellCells(uid).map((c) => `${c.x},${c.z}`);
    expect(reach).toContain("5,5");
    expect(reach).toContain("6,5");
    expect(reach).not.toContain("7,5");
    expect(reach).not.toContain("9,5");
    expect(new Set(reach).size).toBe(reach.length);
    expect(s.spellCells(uid, { x: 3, z: 3 })).toHaveLength(9);
    // The wall is left out.
    expect(s.spellCells(uid, { x: 6, z: 5 })).toHaveLength(8);
    expect(s.spellCells(give("staff"), { x: 3, z: 3 })).toEqual([{ x: 3, z: 3 }]);
    expect(s.spellCells(give("mend"))).toEqual([]);
    expect(s.spellCells("nope")).toEqual([]);
    s.destroy();
  });
});

describe("cellAt and markCells", () => {
  it("gives the bare cell, or the one a monster stands on", async () => {
    const { s, fake } = await setup([monster("a", 5, 2)]);
    fake.pick = (x) => (x === 1 ? { cx: 3.4, cz: 7.9 } : x === 2 ? { cx: 9, cz: 9, entityId: "a" } : null);
    s.pause();
    expect(s.cellAt(1, 0)).toEqual({ x: 3, z: 7 });
    expect(s.cellAt(2, 0)).toEqual({ x: 5, z: 2, id: "a" });
    expect(s.cellAt(3, 0)).toBeNull();
    expect(() => s.cellAt(NaN, 0)).toThrow();
    s.destroy();
  });

  it("draws the cells, a layer per opacity, and clears what was there", async () => {
    const { s, fake } = await setup([]);
    const calls = fake.calls.setOverlay;
    s.markCells([{ x: 1, z: 1, colour: "#f80" }, { x: 99, z: 1, colour: "#ff8800" }, { x: 2, z: 1, colour: "#ff8800", opacity: 0.2 }, { x: 1, z: 1, colour: "#00ff00" }]);
    expect(calls.map((c) => [c[0], c[1]])).toEqual([
      ["marks:0.2", [{ x: 2, z: 1, color: "#ff8800", opacity: 0.2 }]],
      ["marks:0.45", [{ x: 1, z: 1, color: "#00ff00", opacity: 0.45 }]],
    ].reverse());
    calls.length = 0;
    s.markCells([]);
    expect(calls.map((c) => [c[0], c[1]])).toEqual([["marks:0.45", []], ["marks:0.2", []]]);
    expect(() => s.markCells([{ x: 1, z: 1, colour: "red" }])).toThrow(/rrggbb/);
    expect(() => s.markCells([{ x: 1.5, z: 1, colour: "#ffffff" }])).toThrow(/cell/);
    s.destroy();
  });
});

describe("charges and scrolls", () => {
  it("a staff stays when spent; a scroll is used up and leaves its empty item", async () => {
    const { s, give, hp } = await setup([monster("a", 5, 2)]);
    const staff = give("staff");
    await s.castItem(staff);
    await s.castItem(staff);
    const turn = s.getState().turn;
    expect(await s.castItem(staff)).toEqual({ ok: false, reason: "noCharges" });
    expect(s.getState().turn).toBe(turn);
    expect(await s.castItem(give("scroll"))).toMatchObject({ ok: true, effect: "charm", charges: 0, hits: [{ id: "a", amount: 0 }] });
    expect(hp("a")).toMatchObject({ charmed: true, hostile: false });
    expect(s.inventory().map((e) => [e.defId, e.charges])).toEqual([["staff", 0], ["ash", undefined]]);
    expect(await s.castItem(give("scroll"))).toEqual({ ok: false, reason: "alreadyCharmed" });
    s.destroy();
  });

  it("heals and detects magic; refuses a heal at full health", async () => {
    const { s, give, on } = await setup([]);
    const found = on("magicdetected");
    const mend = give("mend");
    expect(await s.castItem(mend)).toEqual({ ok: false, reason: "unhurt" });
    s.setHp(10);
    expect(await s.castItem(mend)).toMatchObject({ ok: true, healed: 4, charges: 0 });
    expect(s.getState().hp).toBe(14);
    expect(await s.castItem(give("eye"))).toMatchObject({ ok: true, found: [] });
    expect(found[0]).toMatchObject({ source: "item" });
    expect(s.inventory()).toEqual([]);
    s.destroy();
  });

  it("refuses other items, unknown uids and a paused game; throws on bad input", async () => {
    const { s, give } = await setup([monster("a", 5, 2)]);
    const staff = give("staff");
    expect(await s.castItem("nope")).toEqual({ ok: false, reason: "missing" });
    expect(await s.castItem(give("club"))).toEqual({ ok: false, reason: "notCastable" });
    s.pause();
    expect(await s.castItem(staff)).toEqual({ ok: false, reason: "busy" });
    await expect(s.castItem(staff, { target: "" })).rejects.toThrow(/target/);
    await expect(s.castItem(3 as never)).rejects.toThrow();
    s.destroy();
  });

  it("charges are saved in checkpoints", async () => {
    const cp: PlacedObject = { id: "cp", kind: "trap", trapType: "checkpoint", x: 5, z: 6, props: { ...defaultProps(getTrapType("checkpoint")!.params), hidden: false, range: 0 } };
    const { s, give } = await setup([monster("a", 5, 1), cp]);
    const staff = give("staff");
    await s.castItem(staff);
    await s.act("moveBackward");
    const saved = JSON.parse(JSON.stringify(s.getLastCheckpoint())) as CheckpointState;
    await s.castItem(staff);
    expect(s.inventory()[0]!.charges).toBe(0);
    await s.restoreCheckpoint(saved);
    expect(s.inventory()[0]!.charges).toBe(1);
    s.destroy();
  });
});

describe("giveItem", () => {
  it("fills the pack without a turn or a log line, and equips", async () => {
    const { s, on, give } = await setup([]);
    const inv = on("inventory"), log = on("log");
    const turn = s.getState().turn;
    give("club", true);
    give("staff", true);
    expect(s.inventory().map((e) => [e.defId, e.equipped, e.charges])).toEqual([["club", undefined, undefined], ["staff", true, 2]]);
    expect(inv.map((e) => e.reason)).toEqual(["give", "give"]);
    expect(log).toEqual([]);
    expect(s.getState().turn).toBe(turn);
    expect(() => s.giveItem("nope")).toThrow(/no item "nope"/);
    for (let i = 0; i < 14; i++) give("ash");
    expect(s.giveItem("ash")).toBeNull();
    expect(new Set(s.inventory().map((e) => e.uid)).size).toBe(16);
    s.destroy();
  });

  it("a wielded weapon's dice replace the party's", async () => {
    const { s, give, on } = await setup([monster("a", 5, 4)]);
    const hits = on("monster");
    give("staff", true);
    expect(s.getGear().damage).toBe("1d1+6");
    for (let i = 0; i < 20 && !hits.length; i++) await s.act("moveForward");
    expect(hits[0]!.amount).toBe(7);
    s.destroy();
  });
});
