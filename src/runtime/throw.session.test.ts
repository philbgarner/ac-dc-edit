import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { ItemDef, Level, PlacedObject } from "../model/types";
import { defaultProps, getTrapType } from "../traps/registry";
import { makeSession } from "./testing/fakeLive";
import type { PartyDef } from "./party";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const open = (name: string, w = 8, h = 8): Level => {
  const lv = createLevel(name, w, h);
  lv.cells.solid.fill(0);
  return lv;
};
const goblin = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "200", damage: "1", armourClass: 7, sightRange: 10, leash: 0, behaviour: "chase", ...props } });
const placed = (id: string, itemId: string, x = 2, z = 2): PlacedObject => ({ id, kind: "item", x, z, props: { itemId } });

const items: ItemDef[] = [
  { id: "empty_med", name: "empty medium bottle", sprite: "items/0002 empty medium bottle", kind: "junk", valueTier: 0, slots: 1, value: 2 },
  { id: "empty_philter", name: "empty philter bottle", sprite: "items/0003 empty philter bottle", kind: "junk", valueTier: 0, slots: 1, value: 3 },
  { id: "poison", name: "bottle of poison", sprite: "items/0020 bottle of poison", kind: "consumable", valueTier: 2, slots: 1, value: 20, thrown: { effect: "poison" }, use: { empty: "empty_med" } },
  { id: "love", name: "philter of love", sprite: "items/2500 philter of love", kind: "consumable", valueTier: 5, slots: 1, value: 2500, thrown: { effect: "charm" }, use: { empty: "empty_philter" } },
  { id: "bare", name: "bare poison", sprite: "p", kind: "consumable", valueTier: 1, slots: 1, value: 5, thrown: { effect: "poison" } },
  { id: "rock", name: "rock", sprite: "r", kind: "junk", valueTier: 0, slots: 1, value: 0 },
];
/** A party that shrugs off goblin blows. */
const duo = (): PartyDef => ({ maxHp: 99, stats: { ac: 30, attackBonus: 30, damageDie: 1 } });

/** A session on level A with these pack items picked up; the party stands on (2,2) facing north. */
async function setup(itemIds: string[], objects: PlacedObject[]) {
  const l = open("A");
  l.objects.push(...itemIds.map((id, i) => placed(`f${i}`, id)), ...objects);
  const r = await makeSession({ levels: [l], items, party: duo() });
  await r.s.ready;
  r.s.pickUp(r.s.floorItems().map((f) => f.item.uid));
  const uid = (defId: string) => r.s.inventory().find((e) => e.defId === defId)!.uid;
  return { ...r, uid };
}

describe("throwItem", () => {
  it("refuses (no turn, nothing logged): missing, notThrowable, noTarget, alreadyCharmed, busy while paused; throws on a bad uid", async () => {
    const { s, uid } = await setup(["poison", "love", "love", "rock"], [goblin("g", 2, 1, { behaviour: "static", hostile: false })]);
    const turn = s.getState().turn;
    const logs: string[] = [];
    s.on("log", (e) => logs.push(e.text));
    expect(await s.throwItem("nope")).toEqual({ ok: false, reason: "missing" });
    expect(await s.throwItem(uid("rock"))).toEqual({ ok: false, reason: "notThrowable" });
    await expect(s.throwItem("" as string)).rejects.toThrow(/throwItem\(uid\)/);
    await expect(s.throwItem(3 as never)).rejects.toThrow(/throwItem\(uid\)/);
    expect(await s.act("turnRight")).toBe(true);
    expect(await s.throwItem(uid("poison"))).toEqual({ ok: false, reason: "noTarget" });
    expect(await s.act("turnLeft")).toBe(true);
    s.pause();
    expect(await s.throwItem(uid("poison"))).toEqual({ ok: false, reason: "busy" });
    s.resume();
    expect(s.getState().turn).toBe(turn);
    expect(logs).toEqual([]);
    const loves = s.inventory().filter((e) => e.defId === "love").map((e) => e.uid);
    expect(await s.throwItem(loves[0]!)).toMatchObject({ ok: true, effect: "charm", target: "g" });
    const after = s.getState().turn;
    expect(await s.throwItem(loves[1]!)).toEqual({ ok: false, reason: "alreadyCharmed" });
    expect(s.getState().turn).toBe(after);
    expect(s.inventory().some((e) => e.uid === loves[1])).toBe(true);
    s.destroy();
  });

  it("poison: the item leaves the pack, then inventory (throw), monster, floor (the bottle in the monster's cell) and potionthrown; one turn passes", async () => {
    const { s, uid, fake } = await setup(["poison"], [goblin("g", 2, 1, { behaviour: "static", hostile: false })]);
    const potion = uid("poison");
    const order: string[] = [];
    let thrown: Record<string, unknown> | undefined;
    let floorAdded: { item: { uid: string; defId: string | null }; x: number; z: number }[] = [];
    s.on("inventory", (e) => order.push(`inventory:${e.reason}`));
    s.on("monster", () => order.push("monster"));
    s.on("floor", (e) => { order.push("floor"); floorAdded = e.added as never; });
    s.on("potionthrown", (e) => { order.push("potionthrown"); thrown = e as never; });
    const turn = s.getState().turn;
    const r = await s.throwItem(potion);
    expect(r).toMatchObject({ ok: true, effect: "poison", target: "g", text: "You throw the bottle of poison." });
    expect(order.slice(0, 4)).toEqual(["inventory:throw", "monster", "floor", "potionthrown"]);
    expect(s.inventory()).toEqual([]);
    expect(s.getState().turn).toBe(turn + 1);
    const bottle = floorAdded[0]!;
    expect(bottle.item).toMatchObject({ uid: `${potion}_empty`, defId: "empty_med" });
    expect(Math.floor(bottle.x)).toBe(2);
    expect(Math.floor(bottle.z)).toBe(1);
    expect(bottle.z).toBeGreaterThanOrEqual(1.5); // the half nearest the party
    expect(thrown).toMatchObject({ uid: potion, target: "g", effect: "poison", x: 2, z: 1, empty: { item: { uid: `${potion}_empty` } }, item: { uid: potion, defId: "poison" } });
    expect(thrown!.amount).toBeGreaterThanOrEqual(1);
    expect(r.ok && r.empty?.item.uid).toBe(`${potion}_empty`);
    expect(fake.calls.addItems.some((c) => (c[0] as { item: { uid: string } }[])[0]?.item.uid === `${potion}_empty` && !!(c[1] as { tossFrom?: unknown })?.tossFrom)).toBe(true);
    // Poisoned, hostile and fighting.
    expect(s.inspect().monsters[0]!.state).toMatchObject({ poisoned: expect.any(Number), hostile: true });
    // The bottle is ordinary junk that can be picked up.
    s.pickUp([`${potion}_empty`]);
    expect(s.inventory()).toMatchObject([{ defId: "empty_med", kind: "junk" }]);
    s.destroy();
  });

  it("a throw passes one turn, even in a fight", async () => {
    const { s, uid } = await setup(["poison"], [goblin("g", 2, 1)]);
    for (let i = 0; i < 6 && !s.inspect().monsters[0]!.state.engaged; i++) await s.act("wait");
    expect(s.getState().combat).toBe(true);
    const turn = s.getState().turn;
    expect(await s.throwItem(uid("poison"))).toMatchObject({ ok: true });
    expect(s.getState().turn).toBe(turn + 1);
    s.destroy();
  });

  it("a charm on the only engaged monster ends the fight (combat_over); walking into it swaps places", async () => {
    const { s, uid, fake } = await setup(["love"], [goblin("g", 2, 1)]);
    for (let i = 0; i < 6 && !s.inspect().monsters[0]!.state.engaged; i++) await s.act("wait");
    expect(s.getState().combat).toBe(true);
    const lines: string[] = [];
    s.on("log", (e) => lines.push(e.kind));
    const encounters: string[] = [];
    s.on("encounter", (e) => encounters.push(e.state));
    expect(await s.throwItem(uid("love"))).toMatchObject({ ok: true, effect: "charm", empty: { item: { defId: "empty_philter" } } });
    expect(encounters).toContain("end");
    expect(lines).toContain("combat_over");
    expect(s.getState().combat).toBe(false);
    expect(s.inspect().monsters[0]!.state).toMatchObject({ charmed: true, hostile: false, engaged: false });
    const moves: { id: string; x: number; z: number }[] = [];
    s.on("monstermove", (e) => moves.push(e));
    expect(await s.act("moveForward")).toBe(true);
    expect(moves).toEqual([expect.objectContaining({ id: "g", x: 2, z: 2, fromX: 2, fromZ: 1 })]);
    expect(fake.player()).toMatchObject({ x: 2, z: 1 });
    expect(s.inspect().monsters[0]!.state).toMatchObject({ x: 2, z: 2, charmed: true });
    s.destroy();
  });

  it("an item with no use.empty drops no bottle", async () => {
    const { s, uid } = await setup(["bare"], [goblin("g", 2, 1, { behaviour: "static" })]);
    const floor: unknown[] = [];
    s.on("floor", (e) => floor.push(e));
    const r = await s.throwItem(uid("bare"));
    expect(r).toMatchObject({ ok: true, empty: null });
    expect(floor).toEqual([]);
    expect(s.floorItems()).toEqual([]);
    s.destroy();
  });

  it("a checkpoint restore keeps charmed and poisoned", async () => {
    const cp: PlacedObject = { id: "cp", kind: "trap", trapType: "checkpoint", x: 3, z: 2, props: { ...defaultProps(getTrapType("checkpoint")!.params), range: 0 } };
    const { s, uid } = await setup(["love", "poison"], [goblin("g", 2, 1, { behaviour: "static", hostile: false }), cp]);
    await s.throwItem(uid("love"));
    await s.throwItem(uid("poison"));
    expect(await s.act("turnRight")).toBe(true);
    expect(await s.act("moveForward")).toBe(true);
    await new Promise<void>((r) => setTimeout(r, 0));
    expect(s.getLastCheckpoint()).toBeTruthy();
    const saved = s.inspect().monsters[0]!.state;
    expect(saved).toMatchObject({ charmed: true });
    expect(saved.poisoned).toBeGreaterThan(0);
    for (let i = 0; i < 4; i++) await s.act("wait");
    expect(s.inspect().monsters[0]!.state.poisoned).toBe(0);
    await s.restoreCheckpoint();
    expect(s.inspect().monsters[0]!.state).toMatchObject({ charmed: true, poisoned: saved.poisoned });
    s.destroy();
  });
});
