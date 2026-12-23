/**
 * Furniture death effects in a session: destroyed destructible
 * billboard furniture with a death effect plays it on its intact sprite (fake: recorded, finished by
 * the test), keeps its cell until it ends, then shows its debris (or goes), tosses its drops and
 * reports "furnitureremoved". With no effect: the old behaviour plus "furnitureremoved" "none".
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { ItemDef, Level, PlacedObject } from "../model/types";
import { DEFAULT_DROPPED_FURNITURE, defaultProps, getTrapType } from "../traps/registry";
import { makeSession } from "./testing/fakeLive";
import type { SessionEvents } from "./session";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const open = (name: string): Level => {
  const lv = createLevel(name, 8, 8);
  lv.id = name;
  lv.cells.solid.fill(0);
  return lv;
};
const potion: ItemDef = { id: "item_potion", name: "Potion", sprite: "", kind: "consumable", valueTier: 1, slots: 1, value: 5 };
const shatter = { type: "shatter", durationMs: 600, params: { block: 4, scatter: 6 } };
const barrel = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "decoration", x, z, props: { type: "barrel", name: "Barrel", blocksMove: true, destructible: true, hp: 1, ...props } });
const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), hidden: false, ...props } });
const goblin = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "monster", x, z, props: { type: "goblin", name: "Gob", hitDice: "1", damage: "1", armourClass: 7, sightRange: 10, leash: 0, behaviour: "static", hostile: false, ...props } });

/**
 * Level A: the party on (2,2) facing north. "b" (shatter, debris "rubble", drops a potion) at (2,1);
 * "v" (no effect, no debris) at (4,4); "w" drawn on a wall with an effect at (5,5); "fix" not
 * destructible at (6,6); absent dormant goblins "g" and "h" placed on (2,1), released by receivers
 * "r1" and "r2"; a checkpoint at (3,2). Level B: open.
 */
function levels(): Level[] {
  const a = open("A");
  a.objects.push(
    barrel("b", 2, 1, { destroyedSprite: "rubble", dropItemIds: ["item_potion"], deathEffect: shatter }),
    barrel("v", 4, 4),
    barrel("w", 5, 5, { display: "wall", deathEffect: shatter }),
    { id: "fix", kind: "decoration", x: 6, z: 6, props: { type: "barrel", deathEffect: shatter } },
    goblin("g", 2, 1, { dormant: "absent" }),
    goblin("h", 2, 1, { dormant: "absent" }),
    trap("r1", "receiver", 7, 0, { channel: "one" }),
    trap("r2", "receiver", 7, 1, { channel: "two" }),
    trap("cp", "checkpoint", 3, 2, { range: 0 }),
  );
  a.links = [{ id: "l1", from: "r1", to: "g", action: "activate" }, { id: "l2", from: "r2", to: "h", action: "activate" }];
  return [a, open("B")];
}

async function setup(lv: Level[] = levels()) {
  const r = await makeSession({ levels: lv, items: [potion] });
  await r.s.ready;
  const order: string[] = [];
  const destroyedEvs: SessionEvents["furnituredestroyed"][] = [];
  const removed: SessionEvents["furnitureremoved"][] = [];
  r.s.on("furnituredestroyed", (e) => { destroyedEvs.push(e); order.push(`destroyed:${e.id}`); });
  r.s.on("furnitureremoved", (e) => { removed.push(e); order.push(`removed:${e.id}:${e.effect}`); });
  r.s.on("floor", (e) => { if (e.added.length) order.push(`floor:${e.added.length}`); });
  const at = (id: string) => { const m = r.s.inspect().monsters.find((k) => k.id === id)!; return { x: m.state.x, z: m.state.z }; };
  return { ...r, order, destroyedEvs, removed, at };
}

afterEach(() => vi.restoreAllMocks());

describe("furniture death effects (session)", () => {
  it("plays the effect on the intact piece, holds its cell, then shows debris, tosses drops and reports furnitureremoved", async () => {
    const { s, fake, order, destroyedEvs, removed, at } = await setup();
    expect(await s.applyDamage("b", 9)).toMatchObject({ ok: true, destroyed: true });
    expect(destroyedEvs).toEqual([expect.objectContaining({ id: "b", name: "Barrel", x: 2, z: 1, destroyedSprite: "rubble" })]);
    expect(destroyedEvs[0]!.dropped).toHaveLength(1);
    expect(fake.calls.playDeath).toEqual([["b", shatter, { keep: true }]]);
    expect(fake.dying()).toEqual(["b"]);
    // Intact and blocking while it plays; the drops aren't out yet.
    expect(fake.calls.setObjectSprite).not.toContainEqual(["b", "rubble"]);
    expect(fake.calls.setObjectBlocking).not.toContainEqual(["b", false]);
    expect(fake.calls.removeObject).not.toContainEqual(["b"]);
    expect(fake.calls.addItems.filter((c) => (c[0] as unknown[]).length)).toEqual([]);
    expect(removed).toEqual([]);
    // Held drops can't be seen, reached or picked up until they land.
    expect(s.floorItems()).toEqual([]);
    expect(s.inspect().floor).toEqual([]);
    s.fire("r1");
    expect(at("g")).not.toEqual({ x: 2, z: 1 }); // the held cell is taken
    fake.finishDeaths();
    expect(fake.calls.removeObject).not.toContainEqual(["b"]); // debris stays
    expect(fake.calls.setObjectSprite).toContainEqual(["b", "rubble"]);
    expect(fake.calls.setObjectBlocking).toContainEqual(["b", false]);
    expect(fake.calls.addItems.filter((c) => (c[0] as unknown[]).length)).toHaveLength(1);
    expect(removed).toEqual([{ levelId: "A", turn: s.getState().turn, id: "b", name: "Barrel", x: 2, z: 1, effect: "shatter", interrupted: false }]);
    expect(order).toEqual(["destroyed:b", "floor:1", "removed:b:shatter"]);
    expect(s.floorItems()).toHaveLength(1);
    s.fire("r2");
    expect(at("h")).toEqual({ x: 2, z: 1 }); // free again
    s.destroy();
  });

  it("no effect: debris or removal at once, as before, then furnitureremoved none", async () => {
    const lv = levels();
    (lv[0]!.objects.find((o) => o.id === "v")!.props as Record<string, unknown>).dropItemIds = ["item_potion"];
    const { s, fake, order, removed } = await setup(lv);
    await s.applyDamage("v", 9);
    expect(fake.calls.playDeath).toEqual([]);
    expect(fake.calls.removeObject).toContainEqual(["v"]);
    expect(order).toEqual(["floor:1", "destroyed:v", "removed:v:none"]);
    expect(removed[0]).toEqual({ levelId: "A", turn: expect.any(Number), id: "v", name: "Barrel", x: 4, z: 4, effect: "none", interrupted: false });
    s.destroy();
  });

  it("wall-drawn furniture never animates; getDeathEffect and setDeathEffect accept only destructible billboard furniture", async () => {
    const { s, fake, removed } = await setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(s.getDeathEffect("b")).toEqual(shatter);
    expect(s.getDeathEffect("v")).toBeNull();
    expect(s.getDeathEffect("w")).toBeNull();
    expect(s.setDeathEffect("w", { type: "sink" })).toBe(false);
    expect(s.setDeathEffect("fix", { type: "sink" })).toBe(false);
    expect(s.setDeathEffect("ghost", { type: "sink" })).toBe(false);
    expect(s.setDeathEffect("cp", { type: "sink" })).toBe(false);
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual(expect.arrayContaining([expect.stringMatching(/no monster or destructible furniture "w"/)]));
    await s.applyDamage("w", 9);
    expect(fake.calls.playDeath).toEqual([]);
    expect(removed[0]).toMatchObject({ id: "w", effect: "none" });
    const e = s.getDeathEffect("b")!;
    e.params.block = 9;
    expect(s.getDeathEffect("b")!.params.block).toBe(4); // a copy
    s.destroy();
  });

  it("with no effect it is drawn destroyed before furnituredestroyed (a handler can't add one then); none in a handler skips an authored one", async () => {
    const { s, fake, order, removed } = await setup();
    let drawnAtEvent: boolean | null = null;
    s.on("furnituredestroyed", (e) => {
      if (e.id === "v") { drawnAtEvent = fake.calls.removeObject.some((c) => c[0] === "v"); s.setDeathEffect("v", { type: "flash" }); }
      if (e.id === "b") s.setDeathEffect("b", { type: "none" });
    });
    await s.applyDamage("v", 9);
    expect(drawnAtEvent).toBe(true); // no debris: already gone when the event fires
    expect(fake.calls.playDeath).toEqual([]);
    expect(fake.calls.removeObject.filter((c) => c[0] === "v")).toHaveLength(1);
    expect(removed[0]).toMatchObject({ id: "v", effect: "none", interrupted: false });
    order.length = 0;
    await s.applyDamage("b", 9);
    expect(fake.calls.playDeath).toHaveLength(0);
    expect(fake.calls.setObjectSprite).toContainEqual(["b", "rubble"]);
    expect(order).toEqual(["destroyed:b", "floor:1", "removed:b:none"]);
    s.destroy();
  });

  it("leaving the level mid-effect applies the debris and drops and reports it interrupted", async () => {
    const { s, fake, order, removed } = await setup();
    await s.applyDamage("b", 9);
    await s.teleport("B", 2, 2, 0);
    expect(removed).toEqual([expect.objectContaining({ id: "b", effect: "shatter", interrupted: true })]);
    expect(order).toEqual(["destroyed:b", "floor:1", "removed:b:shatter"]);
    expect(fake.calls.cancelDeath).toContainEqual(["b"]);
    await s.teleport("A", 2, 2, 0);
    const shown = fake.built[fake.built.length - 1]!.level.objects.find((o) => o.id === "b");
    expect(shown?.props).toMatchObject({ sprite: "rubble" });
    expect(s.floorItems()).toHaveLength(1);
    s.destroy();
  });

  it("a furnituredestroyed handler that restarts gets no furnitureremoved; one that leaves the level gets it interrupted", async () => {
    const { s, removed } = await setup();
    let once = true;
    s.on("furnituredestroyed", () => { if (once) { once = false; void s.restart(); } });
    await s.applyDamage("b", 9);
    await Promise.resolve();
    expect(removed).toEqual([]);
    s.destroy();
    const t = await setup();
    let go = true;
    t.s.on("furnituredestroyed", () => { if (go) { go = false; void t.s.teleport("B", 2, 2, 0); } });
    await t.s.applyDamage("b", 9);
    await new Promise((r) => setTimeout(r, 0));
    expect(t.removed).toEqual([expect.objectContaining({ id: "b", interrupted: true })]);
    t.s.destroy();
  });

  it("restart() and restoreCheckpoint() mid-effect report nothing; the restored piece is debris and its cell free", async () => {
    const { s, fake, removed, at } = await setup();
    await s.applyDamage("b", 9);
    expect(await s.act("turnRight")).toBe(true);
    expect(await s.act("moveForward")).toBe(true); // onto the checkpoint at (3,2), the effect still playing
    await settle();
    expect(s.getLastCheckpoint()).not.toBeNull();
    expect(fake.dying()).toEqual(["b"]);
    await s.restoreCheckpoint();
    expect(fake.dying()).toEqual([]);
    expect(removed).toEqual([]);
    const shown = fake.built[fake.built.length - 1]!.level.objects.find((o) => o.id === "b");
    expect(shown?.props).toMatchObject({ sprite: "rubble" });
    s.fire("r1");
    expect(at("g")).toEqual({ x: 2, z: 1 });
    await s.restart();
    await s.applyDamage("b", 9);
    await s.restart();
    fake.finishDeaths();
    expect(removed).toEqual([]);
    s.destroy();
  });

  it("a debugger repair mid-effect interrupts it", async () => {
    const { s, fake, removed } = await setup();
    await s.applyDamage("b", 9);
    s.patchObject("b", { destroyed: false, hp: 1 });
    expect(fake.calls.cancelDeath).toEqual([["b"]]);
    expect(removed).toEqual([expect.objectContaining({ id: "b", effect: "shatter", interrupted: true })]);
    fake.finishDeaths();
    expect(removed).toHaveLength(1);
    s.destroy();
  });

  it("overrides on furniture ids survive a checkpoint round trip", async () => {
    const { s } = await setup();
    s.setDeathEffect("v", { type: "burn", durationMs: 1500 });
    s.setDeathEffect("b", { type: "none" });
    expect(await s.act("turnRight")).toBe(true);
    expect(await s.act("moveForward")).toBe(true);
    await settle();
    const cp = s.getLastCheckpoint()!;
    expect(cp.levels.A!.deathEffects!.map(([id]) => id)).toEqual(["v", "b"]);
    s.setDeathEffect("v", null);
    s.setDeathEffect("b", null);
    await s.restoreCheckpoint(JSON.parse(JSON.stringify(cp)));
    expect(s.getDeathEffect("v")).toMatchObject({ type: "burn", durationMs: 1500 });
    expect(s.getDeathEffect("b")).toBeNull();
    s.destroy();
  });
});

describe("falling block pieces' death effects (session)", () => {
  const PIECE = "blk~seal";
  async function blockSession(furniture: Record<string, unknown>) {
    const a = open("A");
    a.objects.push(
      trap("blk", "fallingBlock", 4, 3, { furniture: { ...structuredClone(DEFAULT_DROPPED_FURNITURE), destructible: true, hp: 1, ...furniture }, damage: "1", saveVs: "none", rearm: "always" }),
      trap("nd", "needle", 4, 3, { damage: "5", saveVs: "none", rearm: "always" }),
    );
    const r = await setup([a, open("B")]);
    r.s.fire("blk");
    await settle();
    return r;
  }

  it("a piece inherits its block's dropped furniture effect", async () => {
    const { s, fake, removed } = await blockSession({ deathEffect: { type: "sink" } });
    expect(s.getDeathEffect(PIECE)).toMatchObject({ type: "sink" });
    s.fire("nd");
    expect(fake.calls.playDeath).toEqual([[PIECE, { type: "sink", durationMs: 800, params: { shake: 1 } }, { keep: true }]]);
    fake.finishDeaths();
    expect(removed).toEqual([expect.objectContaining({ id: PIECE, effect: "sink", interrupted: false })]);
    s.destroy();
  });

  it("a block-wide override applies to its pieces; the piece's own override wins", async () => {
    const { s, fake } = await blockSession({});
    expect(s.getDeathEffect(PIECE)).toBeNull();
    expect(s.setDeathEffect("blk", { type: "burn" })).toBe(true);
    expect(s.getDeathEffect(PIECE)).toMatchObject({ type: "burn" });
    expect(s.setDeathEffect(PIECE, { type: "flash" })).toBe(true);
    expect(s.getDeathEffect(PIECE)).toMatchObject({ type: "flash" });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(s.setDeathEffect("blk~seal5", { type: "flash" })).toBe(false); // not dropped
    s.fire("nd");
    expect(fake.calls.playDeath.map((c) => [c[0], (c[1] as { type: string }).type])).toEqual([[PIECE, "flash"]]);
    s.destroy();
  });
});
