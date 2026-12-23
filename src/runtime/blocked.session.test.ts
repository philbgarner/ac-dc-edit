/**
 * The `blocked` event and its line: the party walking into something
 * standing in a cell. The fake live level doesn't block cells for objects, so `fake.blocked` does.
 * The party starts on (2,2) facing north, so (2,1) is the faced cell.
 */
import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { Level, PlacedObject } from "../model/types";
import { DEFAULT_DROPPED_FURNITURE, defaultProps, getTrapType } from "../traps/registry";
import { makeSession, type MakeSessionOptions } from "./testing/fakeLive";
import type { LogLine, SessionEvents } from "./session";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const open = (): Level => {
  const lv = createLevel("A", 8, 8);
  lv.id = "A";
  lv.cells.solid.fill(0);
  return lv;
};
const goblin = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "200", damage: "1", armourClass: 7, sightRange: 10, leash: 0, behaviour: "static", ...props } });
const npc = (id: string, x: number, z: number): PlacedObject =>
  ({ id, kind: "npc", x, z, props: { name: "Bob", movement: "stay", speed: 1, dialogue: [{ id: "l1", pages: "Hello.", choices: [] }] } });
const deco = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "decoration", x, z, props: { type: "table", name: "Table", blocksMove: true, ...props } });
const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), hidden: false, ...props } });
const slice = { type: "slice", durationMs: 1000, params: { angle: 30, gap: 6, edgeColour: "#ffffff" } };

async function setup(objects: PlacedObject[], over: MakeSessionOptions = {}, blocked: string[] = []) {
  const lv = open();
  lv.objects.push(...objects);
  const r = await makeSession({ levels: [lv], rng: () => 0.99, ...over });
  await r.s.ready;
  for (const c of blocked) r.fake.blocked.add(c);
  const lines: LogLine[] = [];
  const events: SessionEvents["blocked"][] = [];
  r.s.on("log", (l) => lines.push(l));
  r.s.on("blocked", (e) => events.push(e));
  const said = () => lines.filter((l) => l.kind === "blocked").map((l) => l.text);
  return { ...r, lv, lines, events, said };
}

describe("blocked event", () => {
  it("an NPC bumped in a fight: the info line as before, one event", async () => {
    const { s, lines, events, said } = await setup([npc("n", 2, 1), goblin("g", 2, 3, { behaviour: "guard" })], { party: { maxHp: 500, stats: { ac: 30, damageDie: 6 } } });
    for (let i = 0; i < 6 && !s.getState().combat; i++) await s.act("wait");
    expect(s.getState().combat).toBe(true);
    const turn = s.getState().turn;
    expect(await s.act("moveForward")).toBe(false);
    expect(lines.filter((l) => l.text === "Bob is in the way").map((l) => l.kind)).toEqual(["info"]);
    expect(events).toMatchObject([{ id: "n", name: "Bob", kind: "npc", x: 2, z: 1, turn, pushable: false, text: "Bob is in the way" }]);
    expect(said()).toEqual([]);
    s.destroy();
  });

  it("talking to an NPC: nothing", async () => {
    const { s, events, said } = await setup([npc("n", 2, 1)]);
    await s.act("moveForward");
    await settle();
    expect(events).toEqual([]);
    expect(said()).toEqual([]);
    s.destroy();
  });

  it("an inert dormant monster: a blocked line and event, no turn", async () => {
    const { s, events, said } = await setup([goblin("d", 2, 1, { dormant: "inert" })]);
    expect(await s.act("moveForward")).toBe(false);
    expect(said()).toEqual(["The goblin is in the way"]);
    expect(events).toMatchObject([{ id: "d", kind: "monster", turn: 0 }]);
    expect(s.getState().turn).toBe(0);
    s.destroy();
  });

  it("a dying corpse: the same while its death effect plays", async () => {
    const { s, events, said } = await setup([goblin("c", 2, 1, { deathEffect: slice, hitDice: "1" })]);
    s.patchMonster("c", { hp: 0 });
    expect(await s.act("moveForward")).toBe(false);
    expect(said()).toEqual(["The goblin is in the way"]);
    expect(events).toMatchObject([{ id: "c", kind: "monster" }]);
    expect(s.getState().turn).toBe(0);
    s.destroy();
  });

  it("a hostile monster is attacked: nothing", async () => {
    const { s, events, said } = await setup([goblin("g", 2, 1)]);
    await s.act("moveForward");
    expect(events).toEqual([]);
    expect(said()).toEqual([]);
    s.destroy();
  });

  it("a peaceful monster: one info line only, one event, no turn", async () => {
    const { s, lines, events } = await setup([goblin("g", 2, 1, { hostile: false, name: "Grak" })]);
    expect(await s.act("moveForward")).toBe(false);
    expect(lines.filter((l) => /in the way/.test(l.text))).toMatchObject([{ kind: "info", text: "Grak is in the way" }]);
    expect(events).toMatchObject([{ id: "g", name: "Grak", kind: "monster", turn: 0, text: "Grak is in the way" }]);
    expect(s.getState().turn).toBe(0);
    s.destroy();
  });

  it("a charmed swap: nothing", async () => {
    const { s, events, said } = await setup([goblin("g", 2, 1, { behaviour: "guard" })]);
    s.patchMonster("g", { charmed: true });
    expect(await s.act("moveForward")).toBe(true);
    expect(events).toEqual([]);
    expect(said()).toEqual([]);
    s.destroy();
  });

  it("a touch illusory wall is dispelled: nothing", async () => {
    const { s, events, said } = await setup([trap("w", "illusoryWall", 2, 1, { startsRevealed: true })]);
    expect(await s.act("moveForward")).toBe(true);
    expect(events).toEqual([]);
    expect(said()).toEqual([]);
    s.destroy();
  });

  it("a stuck pushable: the won't budge line, one pushable event, no turn", async () => {
    const { s, lv, lines, events, said } = await setup([deco("c", 2, 1, { name: "Crate", blocksMove: false, pushable: true })]);
    lv.cells.solid[2] = 1; // the wall behind it, (2,0)
    expect(await s.act("moveForward")).toBe(false);
    expect(lines.map((l) => [l.kind, l.text])).toContainEqual(["info", "The Crate won't budge"]);
    expect(events).toMatchObject([{ id: "c", kind: "furniture", pushable: true, turn: 0, text: "The Crate won't budge" }]);
    expect(said()).toEqual([]);
    expect(s.getState().turn).toBe(0);
    s.destroy();
  });

  it("furniture: the turn passes, a line and event on every attempt", async () => {
    const { s, events, said } = await setup([deco("t", 2, 1)], {}, ["2,1"]);
    expect(await s.act("moveForward")).toBe(true);
    expect(s.getState()).toMatchObject({ x: 2, z: 2, turn: 1 });
    expect(said()).toEqual(["The Table is in the way"]);
    expect(events).toEqual([{ levelId: "A", turn: 0, id: "t", name: "Table", kind: "furniture", x: 2, z: 1, pushable: false, text: "The Table is in the way" }]);
    await s.act("moveForward");
    expect(said()).toHaveLength(2);
    expect(events).toHaveLength(2);
    s.destroy();
  });

  it("a chest", async () => {
    const chest: PlacedObject = { id: "c", kind: "loot", x: 2, z: 1, props: {} };
    const { s, events, said } = await setup([chest], {}, ["2,1"]);
    await s.act("moveForward");
    expect(events).toMatchObject([{ id: "c", kind: "chest" }]);
    expect(said()).toEqual(["The chest is in the way"]);
    s.destroy();
  });

  it("a falling block's piece", async () => {
    const furniture = { ...structuredClone(DEFAULT_DROPPED_FURNITURE), name: "Boulder" };
    const { s, fake, events, said } = await setup([trap("blk", "fallingBlock", 2, 1, { furniture, damage: "1", saveVs: "none" })]);
    s.fire("blk");
    await settle();
    fake.blocked.add("2,1");
    await s.act("moveForward");
    expect(events).toMatchObject([{ id: "blk~seal", name: "Boulder", kind: "furniture", x: 2, z: 1 }]);
    expect(said()).toEqual(["The Boulder is in the way"]);
    s.destroy();
  });

  it("destroyed furniture is reported while its death effect plays, then walked into", async () => {
    const { s, fake, events } = await setup([deco("t", 2, 1, { destructible: true, hp: 1, deathEffect: slice })], {}, ["2,1"]);
    await s.applyDamage("t", 9);
    await s.act("moveForward");
    expect(events).toMatchObject([{ id: "t", kind: "furniture" }]);
    fake.finishDeaths();
    fake.blocked.delete("2,1");
    await s.act("moveForward");
    expect(s.getState()).toMatchObject({ x: 2, z: 1 });
    expect(events).toHaveLength(1);
    s.destroy();
  });

  it("strafing and backing report too", async () => {
    const { s, events } = await setup([deco("l", 1, 2), deco("r", 3, 2), deco("b", 2, 3)], {}, ["1,2", "3,2", "2,3"]);
    await s.act("strafeLeft");
    await s.act("strafeRight");
    await s.act("moveBackward");
    expect(events.map((e) => e.id)).toEqual(["l", "r", "b"]);
    s.destroy();
  });

  it("walls, the level edge, closed and locked doors, empty moves and walk-overs report nothing", async () => {
    const { s, lv, lines, events } = await setup([
      trap("d", "door", 1, 2),
      trap("locked", "door", 3, 2, { startsLocked: true }),
      deco("rug", 2, 3, { blocksMove: false }),
    ]);
    lv.cells.solid[1 * 8 + 2] = 1; // (2,1)
    await s.restart();
    await s.act("moveForward"); // wall
    await s.act("strafeLeft"); // closed door
    await s.act("strafeRight"); // locked door
    await s.act("moveBackward"); // onto the rug
    await s.act("moveBackward"); // empty
    expect(s.getState()).toMatchObject({ x: 2, z: 4 });
    await s.teleport("A", 0, 0);
    await s.act("moveForward"); // the level edge
    expect(events).toEqual([]);
    expect(lines.filter((l) => l.kind === "blocked")).toEqual([]);
    s.destroy();
  });

  it("an illusory wall showing as solid hides the furniture on its cell; a barrier doesn't", async () => {
    for (const [startsRevealed, reported] of [[false, 0], [true, 1]] as const) {
      const { s, events, said } = await setup([trap("w", "illusoryWall", 2, 1, { startsRevealed, dispelledBy: "never" }), deco("t", 2, 1)], {}, ["2,1"]);
      await s.act("moveForward");
      expect(events, `revealed ${startsRevealed}`).toHaveLength(reported);
      expect(said()).toHaveLength(reported);
      s.destroy();
    }
  });

  it("a handler that kills the party ends it there: no turn is played", async () => {
    const { s, events } = await setup([deco("t", 2, 1)], {}, ["2,1"]);
    const turns: unknown[] = [];
    s.on("turn", (t) => turns.push(t));
    s.on("blocked", () => s.setHp(0));
    const before = s.getState().turn;
    await s.act("moveForward");
    expect(events).toHaveLength(1);
    expect(s.getState().turn).toBe(before);
    expect(turns).toEqual([]);
    s.destroy();
  });
});
