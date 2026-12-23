/** Gear in a session: equipping, combat, resistance, drops and checkpoints. */
import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { ItemDef, ItemGear, Level, PlacedObject } from "../model/types";
import { defaultProps, getTrapType, paramsFor } from "../traps/registry";
import type { SessionEvents } from "./session";
import type { CheckpointState } from "./checkpoint";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const open = (): Level => {
  const lv = createLevel("A", 8, 8);
  lv.cells.solid.fill(0);
  return lv;
};
const goblin = (props: Record<string, unknown> = {}): PlacedObject =>
  ({ id: "g", kind: "monster", x: 2, z: 1, props: { type: "goblin", hitDice: "200", damage: "8", damageType: "fire", armourClass: 7, sightRange: 10, leash: 0, behaviour: "chase", ...props } });
const checkpoint: PlacedObject = { id: "cp", kind: "trap", trapType: "checkpoint", x: 2, z: 3, props: { ...defaultProps(getTrapType("checkpoint")!.params), hidden: false, range: 0 } };
const crate: PlacedObject = { id: "c", kind: "decoration", x: 5, z: 5, props: { ...defaultProps(paramsFor("decoration")), type: "crate", destructible: true, hp: 99 } };
const pit: PlacedObject = { id: "s", kind: "trap", trapType: "pit", x: 2, z: 4, props: { ...defaultProps(getTrapType("pit")!.params), hidden: false, damage: "8", damageType: "fire", saveVs: "none", rearm: "always" } };
const gearItem = (id: string, gear: ItemGear): ItemDef => ({ id, name: id, sprite: "", kind: "treasure", valueTier: 0, slots: 1, value: 1, gear });
const items: ItemDef[] = [
  gearItem("sword", { slot: "weapon", damageType: "fire", attackBonus: 2, damageBonus: 3 }),
  gearItem("axe", { slot: "weapon", damageType: "cold" }),
  gearItem("cloak", { slot: "worn", resist: "fire", acBonus: 2 }),
  gearItem("gills", { slot: "carried", resist: "drowning" }),
];

/** A session with these pack items picked up; the party stands on (2,2) facing north. */
async function setup(itemIds: string[], objects: PlacedObject[] = [], level: Level = open()) {
  level.objects.push(...itemIds.map((itemId, i): PlacedObject => ({ id: `f${i}`, kind: "item", x: 2, z: 2, props: { itemId } })), ...objects);
  const r = await makeSession({ levels: [level], start: { x: 2, z: 2 }, items, party: { maxHp: 400, stats: { ac: 7, attackBonus: 30 } } });
  await r.s.ready;
  r.s.pickUp(r.s.floorItems().map((f) => f.item.uid));
  const uid = (defId: string) => r.s.inventory().find((e) => e.defId === defId)!.uid;
  const on = <K extends keyof SessionEvents>(k: K) => {
    const out: SessionEvents[K][] = [];
    r.s.on(k, (e) => { out.push(e); });
    return out;
  };
  return { ...r, uid, on };
}
type S = Awaited<ReturnType<typeof setup>>["s"];
/** Wait until `done` (a natural 1 always misses, so a blow may take a few turns). */
async function waitFor(s: S, done: () => boolean) {
  for (let i = 0; i < 60 && !done(); i++) await s.act("wait");
  expect(done()).toBe(true);
}

describe("equipping with useItem", () => {
  it("toggles a weapon, passing a turn and reporting inventory 'equip'", async () => {
    const { s, uid, on } = await setup(["sword"]);
    const inv = on("inventory");
    const turn = s.getState().turn;
    expect(await s.useItem(uid("sword"))).toEqual({ ok: true, text: "You wield the sword.", equipped: true });
    expect(s.getState().turn).toBe(turn + 1);
    expect(s.inventory()[0]!.equipped).toBe(true);
    expect(inv[inv.length - 1]).toMatchObject({ reason: "equip", changed: [{ defId: "sword", equipped: true }] });
    expect(await s.useItem(uid("sword"))).toEqual({ ok: true, text: "You put away the sword.", equipped: false });
    expect(s.inventory()[0]).not.toHaveProperty("equipped");
    s.destroy();
  });

  it("swaps weapons; a weapon and a worn item work together", async () => {
    const { s, uid, on } = await setup(["sword", "axe", "cloak"]);
    const inv = on("inventory");
    await s.useItem(uid("sword"));
    await s.useItem(uid("cloak"));
    await s.useItem(uid("axe"));
    expect(inv[inv.length - 1]!.changed.map((e) => e.defId).sort()).toEqual(["axe", "sword"]);
    expect(s.inventory().filter((e) => e.equipped).map((e) => e.defId).sort()).toEqual(["axe", "cloak"]);
    expect(s.getGear()).toEqual({ damageType: "cold", resists: ["fire"], attackBonus: 0, damageBonus: 0, acBonus: 2 });
    s.destroy();
  });

  it("is refused while paused; a carried charm isn't usable; neither passes a turn", async () => {
    const { s, uid } = await setup(["sword", "gills"]);
    const turn = s.getState().turn;
    s.pause();
    expect(await s.useItem(uid("sword"))).toEqual({ ok: false, reason: "busy" });
    s.resume();
    expect(await s.useItem(uid("gills"))).toEqual({ ok: false, reason: "notUsable" });
    expect(s.getState().turn).toBe(turn);
    s.destroy();
  });
});

describe("gear in combat", () => {
  it("the weapon's type reaches getDamageType, blows and applyDamage; stats stay the base", async () => {
    const { s, uid, on } = await setup(["sword"], [goblin({ behaviour: "static" }), crate]);
    const stats = s.getStats();
    const own = s.getDamageType();
    await s.useItem(uid("sword"));
    expect(s.getDamageType()).toBe("fire");
    expect(s.getGear()).toMatchObject({ damageType: "fire", attackBonus: 2, damageBonus: 3 });
    expect(s.getStats()).toEqual(stats);
    const furniture = on("furniturehit");
    await s.applyDamage("c", 1);
    expect(furniture[0]!.damageType).toBe("fire");
    const hits = on("monster");
    for (let i = 0; i < 20 && !hits.length; i++) await s.act("moveForward");
    expect(hits[0]!.damageType).toBe("fire");
    await s.useItem(uid("sword"));
    expect(s.getDamageType()).toBe(own);
    s.destroy();
  });

  it("bonuses reach the attack roll and the monster's needed roll", async () => {
    const { s, uid, on } = await setup(["sword", "cloak"], [goblin()]);
    const checks = on("skillcheck");
    const round = async () => {
      checks.length = 0;
      for (let i = 0; i < 5 && !(checks.some((c) => c.actor === "party") && checks.some((c) => c.actor === "monster")); i++) await s.act("moveForward");
      return { party: checks.find((c) => c.actor === "party")!, monster: checks.find((c) => c.actor === "monster")! };
    };
    const bare = await round();
    await s.useItem(uid("sword"));
    await s.useItem(uid("cloak"));
    const geared = await round();
    expect(geared.party.bonus).toBe(bare.party.bonus! + 2);
    expect(geared.monster.target).toBe(bare.monster.target + 2);
    s.destroy();
  });

  it("a monster's resistance halves the party's blow and reaches the monster event", async () => {
    for (const damageResists of [["fire"], []]) {
      const { s, uid, on } = await setup(["sword"], [goblin({ behaviour: "static", damageResists })]);
      await s.useItem(uid("sword"));
      const hits = on("monster");
      for (let i = 0; i < 20 && !hits.length; i++) await s.act("moveForward");
      const hit = hits[0]!;
      if (damageResists.length) {
        expect(hit.resisted).toBeGreaterThan(0);
        expect(hit.amount + hit.resisted!).toBeGreaterThanOrEqual(4);
        expect(hit.text).toMatch(/\(resisted\)$/);
      } else expect(hit).not.toHaveProperty("resisted");
      s.destroy();
    }
  });

  it("halves a monster's typed blow", async () => {
    const { s, uid, on } = await setup(["cloak"], [goblin()]);
    await s.useItem(uid("cloak"));
    const dmg = on("damage");
    const hp = s.getState().hp;
    await waitFor(s, () => dmg.length > 0);
    expect(dmg[0]).toMatchObject({ amount: 4, resisted: 4, lost: 4, damageType: "fire", hp: hp - 4 });
    expect(dmg[0]!.text).toMatch(/\(resisted\)$/);
    s.destroy();
  });

  it("halves drowning", async () => {
    const l = createLevel("A", 7, 5);
    l.cells.solid.fill(1);
    for (let z = 1; z <= 3; z++) for (let x = 1; x <= 5; x++) l.cells.solid[z * 7 + x] = 0;
    l.cells.floorH.fill(0);
    const { s, on } = await setup(["gills"], [], l);
    const dmg = on("damage");
    const hp = s.getState().hp;
    s.addFluid(3, 2, "water", 1, { radius: 8, drowns: "8" });
    await s.act("wait");
    expect(dmg).toHaveLength(1);
    expect(dmg[0]).toMatchObject({ amount: 4, resisted: 4, lost: 4, damageType: "drowning", hp: hp - 4, text: "You are drowning! (resisted)" });
    s.destroy();
  });
});

describe("losing and keeping gear", () => {
  it("dropping equipped gear ends its effect, and picking it up again doesn't equip it", async () => {
    const { s, uid } = await setup(["sword", "cloak"]);
    await s.useItem(uid("sword"));
    await s.useItem(uid("cloak"));
    const sword = uid("sword");
    expect(await s.dropItem(sword)).toBe("ok");
    expect(s.getGear()).toMatchObject({ attackBonus: 0, damageBonus: 0, acBonus: 2 });
    const [cloak] = s.dropItems(s.inventory());
    expect(s.getGear()).toMatchObject({ resists: [], acBonus: 0 });
    const floor = s.floorItems();
    for (const f of [...floor, cloak!]) for (const k of ["equipped", "slot", "side", "row"]) expect(f.item).not.toHaveProperty(k);
    s.pickUp(floor.map((f) => f.item.uid));
    expect(s.inventory()).toHaveLength(2);
    expect(s.inventory().some((e) => e.equipped)).toBe(false);
    s.destroy();
  });

  it("a checkpoint restores it equipped, resistance included; restart clears it", async () => {
    const { s, uid, on } = await setup(["cloak"], [checkpoint, pit]);
    await s.useItem(uid("cloak"));
    await s.act("moveBackward"); // onto the checkpoint
    await new Promise<void>((r) => setTimeout(r, 0));
    const saved = JSON.parse(JSON.stringify(s.getLastCheckpoint())) as CheckpointState;
    await s.useItem(uid("cloak"));
    await s.restoreCheckpoint(saved);
    expect(s.inventory()[0]!.equipped).toBe(true);
    const dmg = on("damage");
    await s.act("moveBackward"); // into the pit
    expect(dmg[0]).toMatchObject({ amount: 4, resisted: 4, damageType: "fire" });

    const bare = structuredClone(saved);
    delete bare.pack.entries[0]!.equipped;
    await s.restoreCheckpoint(bare);
    expect(s.inventory()[0]).not.toHaveProperty("equipped");

    await s.restoreCheckpoint(saved);
    await s.restart();
    expect(s.inventory()).toEqual([]);
    expect(s.getGear().acBonus).toBe(0);
    s.destroy();
  });
});
