/**
 * Death effects in a session: a slain monster with a death effect plays it
 * on the live level (fake: recorded, finished by the test) and holds its cell until it ends; the host
 * hears "monsterremoved"; setDeathEffect overrides are kept across revisits and in checkpoints.
 */
import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { ItemDef, Level, PlacedObject } from "../model/types";
import { defaultProps, getTrapType } from "../traps/registry";
import { makeSession } from "./testing/fakeLive";
import type { PartyDef } from "./party";
import type { SessionEvents } from "./session";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const open = (name: string): Level => {
  const lv = createLevel(name, 8, 8);
  lv.id = name;
  lv.cells.solid.fill(0);
  return lv;
};
const goblin = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "monster", x, z, props: { type: "goblin", name: "Gob", hitDice: "1", damage: "1", armourClass: 7, sightRange: 10, leash: 0, behaviour: "static", hostile: false, ...props } });
const slice = { type: "slice", durationMs: 1000, params: { angle: 30, gap: 6, edgeColour: "#ffffff" } };
const items: ItemDef[] = [
  { id: "poison", name: "bottle of poison", sprite: "p", kind: "consumable", valueTier: 2, slots: 1, value: 20, thrown: { effect: "poison" } },
];
const duo = (): PartyDef => ({ maxHp: 99, stats: { ac: 30, attackBonus: 30, damageDie: 1 } });

/**
 * Level A: the party on (2,2) facing north; "m" (authored slice) at (2,1), "n" (no death effect) at
 * (4,4), "d" drawn as a floor decal with a death effect at (5,5); a checkpoint at (3,2). Level B: open.
 */
function levels(): Level[] {
  const a = open("A");
  a.objects.push(
    goblin("m", 2, 1, { deathEffect: slice }),
    goblin("n", 4, 4),
    goblin("d", 5, 5, { display: "floor", deathEffect: slice }),
    { id: "cp", kind: "trap", trapType: "checkpoint", x: 3, z: 2, props: { ...defaultProps(getTrapType("checkpoint")!.params), hidden: false, range: 0 } } as PlacedObject,
  );
  return [a, open("B")];
}

async function setup(over: { levels?: Level[] } = {}) {
  const r = await makeSession({ levels: over.levels ?? levels(), items, party: duo() });
  await r.s.ready;
  const removed: SessionEvents["monsterremoved"][] = [];
  const order: string[] = [];
  r.s.on("monsterremoved", (e) => { removed.push(e); order.push(`removed:${e.id}`); });
  r.s.on("monster", (e) => { if (e.dead) order.push(`monster:${e.id}`); });
  return { ...r, removed, order };
}

describe("death effects (session)", () => {
  it("a kill with no effect removes the monster at once and reports monsterremoved with none", async () => {
    const { s, fake, removed, order } = await setup();
    s.patchMonster("n", { hp: 0 });
    expect(fake.calls.removeObject).toContainEqual(["n"]);
    expect(fake.calls.playDeath).toEqual([]);
    expect(removed).toEqual([{ levelId: "A", turn: 0, id: "n", name: "Gob", x: 4, z: 4, effect: "none", interrupted: false }]);
    expect(order).toEqual(["monster:n", "removed:n"]);
    s.destroy();
  });

  it("a monster drawn as a decal counts as none", async () => {
    const { s, fake, removed } = await setup();
    expect(s.getDeathEffect("d")).toBeNull();
    s.patchMonster("d", { hp: 0 });
    expect(fake.calls.playDeath).toEqual([]);
    expect(removed[0]).toMatchObject({ id: "d", effect: "none" });
    s.destroy();
  });

  it("a kill with an effect (thrown poison) plays it, holds the cell, and finishing it reports monsterremoved and frees the cell", async () => {
    const lv = levels();
    lv[0]!.objects.push({ id: "f0", kind: "item", x: 2, z: 2, props: { itemId: "poison" } } as PlacedObject);
    const { s, fake, removed, order } = await setup({ levels: lv });
    s.pickUp(s.floorItems().map((f) => f.item.uid));
    const uid = s.inventory().find((e) => e.defId === "poison")!.uid;
    expect(await s.throwItem(uid)).toMatchObject({ ok: true, target: "m" });
    expect(fake.calls.playDeath).toEqual([["m", { type: "slice", durationMs: 1000, params: slice.params }]]);
    expect(fake.calls.removeObject).not.toContainEqual(["m"]);
    expect(removed).toEqual([]);
    expect(fake.dying()).toEqual(["m"]);
    // The corpse still holds its cell for the simulator: nothing can be put on it.
    expect(() => s.patchMonster("n", { x: 2, z: 1 })).toThrow(/already standing/);
    fake.finishDeaths();
    expect(s.patchMonster("n", { x: 2, z: 1 })).toMatchObject({ x: 2, z: 1 });
    expect(fake.calls.removeObject).toContainEqual(["m"]);
    expect(removed).toEqual([{ levelId: "A", turn: s.getState().turn, id: "m", name: "Gob", x: 2, z: 1, effect: "slice", interrupted: false }]);
    expect(order).toEqual(["monster:m", "removed:m"]);
    s.destroy();
  });

  it("setDeathEffect inside a monster handler picks that kill's death; none overrides an authored effect; null restores it", async () => {
    const { s, fake, removed } = await setup();
    s.on("monster", (e) => { if (e.dead && e.id === "n") s.setDeathEffect("n", { type: "flash", params: { colour: "#FF5555" } }); });
    s.patchMonster("n", { hp: 0 });
    expect(fake.calls.playDeath).toEqual([["n", { type: "flash", durationMs: 800, params: { colour: "#ff5555", flashPortion: 0.3 } }]]);
    expect(removed).toEqual([]);
    fake.finishDeaths();
    expect(removed[0]).toMatchObject({ id: "n", effect: "flash", interrupted: false });

    expect(s.setDeathEffect("m", { type: "none" })).toBe(true);
    expect(s.getDeathEffect("m")).toBeNull();
    expect(s.setDeathEffect("m", null)).toBe(true);
    expect(s.getDeathEffect("m")).toEqual(slice);
    s.setDeathEffect("m", { type: "none" });
    s.patchMonster("m", { hp: 0 });
    expect(fake.calls.playDeath).toHaveLength(1);
    expect(removed[1]).toMatchObject({ id: "m", effect: "none" });
    s.destroy();
  });

  it("getDeathEffect returns a copy", async () => {
    const { s } = await setup();
    const e = s.getDeathEffect("m")!;
    e.params.gap = 99;
    expect(s.getDeathEffect("m")!.params.gap).toBe(6);
    s.destroy();
  });

  it("leaving the level mid-death reports it interrupted", async () => {
    const { s, removed } = await setup();
    s.patchMonster("m", { hp: 0 });
    await s.teleport("B", 2, 2, 0);
    expect(removed).toEqual([{ levelId: "A", turn: 0, id: "m", name: "Gob", x: 2, z: 1, effect: "slice", interrupted: true }]);
    s.destroy();
  });

  it("a debugger revive mid-death interrupts it", async () => {
    const { s, fake, removed } = await setup();
    s.patchMonster("m", { hp: 0 });
    s.patchMonster("m", { dead: false });
    expect(fake.calls.cancelDeath).toEqual([["m"]]);
    expect(removed).toEqual([expect.objectContaining({ id: "m", effect: "slice", interrupted: true })]);
    fake.finishDeaths();
    expect(removed).toHaveLength(1);
    s.destroy();
  });

  it("restoreCheckpoint() and restart() mid-death report nothing", async () => {
    const { s, fake, removed } = await setup();
    expect(await s.act("turnRight")).toBe(true);
    expect(await s.act("moveForward")).toBe(true); // onto the checkpoint at (3,2)
    await settle();
    expect(s.getLastCheckpoint()).not.toBeNull();
    s.patchMonster("m", { hp: 0 });
    await s.restoreCheckpoint();
    expect(fake.dying()).toEqual([]);
    s.patchMonster("m", { hp: 0 });
    await s.restart();
    fake.finishDeaths();
    expect(removed).toEqual([]);
    s.destroy();
  });

  it("overrides survive a revisit and a checkpoint round trip; restart() clears them; an old checkpoint restores with none", async () => {
    const { s } = await setup();
    s.setDeathEffect("n", { type: "burn", durationMs: 1500, params: { direction: "down" } });
    s.setDeathEffect("m", { type: "none" });
    await s.teleport("B", 2, 2, 0);
    await s.teleport("A", 2, 2, 1);
    expect(s.getDeathEffect("n")).toMatchObject({ type: "burn", durationMs: 1500, params: { direction: "down" } });
    expect(s.getDeathEffect("m")).toBeNull();
    expect(await s.act("moveForward")).toBe(true); // onto the checkpoint at (3,2), facing east
    await settle();
    const cp = s.getLastCheckpoint()!;
    expect(cp.levels.A!.deathEffects).toEqual([
      ["n", { type: "burn", durationMs: 1500, params: { colour: "#ff5555", edgeWidth: 0.1, direction: "down" } }],
      ["m", { type: "none" }],
    ]);
    s.setDeathEffect("n", null);
    s.setDeathEffect("m", null);
    await s.restoreCheckpoint(JSON.parse(JSON.stringify(cp)));
    expect(s.getDeathEffect("n")).toMatchObject({ type: "burn" });
    expect(s.getDeathEffect("m")).toBeNull();
    const old = JSON.parse(JSON.stringify(cp));
    delete old.levels.A.deathEffects;
    await s.restoreCheckpoint(old);
    expect(s.getDeathEffect("n")).toBeNull();
    expect(s.getDeathEffect("m")).toEqual(slice);
    s.setDeathEffect("n", { type: "sink" });
    await s.restart();
    expect(s.getDeathEffect("n")).toBeNull();
    s.destroy();
  });

  it("bad input returns false or null with a warning, never throws", async () => {
    const { s } = await setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(s.setDeathEffect("ghost", { type: "sink" })).toBe(false);
    expect(s.setDeathEffect("cp", { type: "sink" })).toBe(false); // not a monster
    expect(s.setDeathEffect("m", { type: "laser" } as never)).toBe(false);
    expect(s.setDeathEffect("m", { type: "constructor" } as never)).toBe(false);
    expect(s.setDeathEffect("m", "slice" as never)).toBe(false);
    expect(s.setDeathEffect("m", [] as never)).toBe(false);
    expect(s.setDeathEffect(42 as never, { type: "sink" })).toBe(false);
    expect(s.setDeathEffect("__proto__", { type: "sink" })).toBe(false);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    expect(s.getDeathEffect("ghost")).toBeNull();
    expect(s.getDeathEffect(7 as never)).toBeNull();
    expect(s.getDeathEffect("m")).toEqual(slice); // unchanged
    s.destroy();
  });
});
