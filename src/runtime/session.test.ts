import { describe, expect, it, vi } from "vitest";
import type { ItemDef, Level, PlacedObject } from "../model/types";
import { QUEST_CHANNEL, SIGN_CHANNEL, defaultProps, getTrapType } from "../traps/registry";
import { createLevel } from "../model/ops";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const open = (name: string, w = 8, h = 8): Level => {
  const lv = createLevel(name, w, h);
  lv.cells.solid.fill(0);
  return lv;
};
const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}, facing?: 0 | 1 | 2 | 3): PlacedObject => ({
  id, kind: "trap", trapType, x, z, ...(facing === undefined ? {} : { facing }), props: { ...defaultProps(getTrapType(trapType)!.params), ...props },
});
const settle = () => new Promise<void>((r) => setTimeout(r, 0));

describe("tokens", () => {
  it("persist across teleport and stairs, and restart() returns to the starting tokens", async () => {
    const a = open("A");
    const b = open("B");
    a.objects.push({ id: "st", kind: "stairs", x: 2, z: 1, props: { direction: "down", destination: { levelId: b.id, x: 5, z: 5 } } });
    const { s } = await makeSession({ levels: [a, b], tokens: { gems: 1 } });
    await s.ready;
    s.setToken("red_key", true);
    s.setToken("gems", 4);
    await s.teleport(b.id, 1, 1);
    expect(s.getTokens()).toEqual({ gems: 4, red_key: true });
    await s.teleport(a.id, 2, 2);
    expect(await s.act("moveForward")).toBe(true); // onto the stairs
    expect(s.getState().levelId).toBe(b.id);
    expect(s.getTokens()).toEqual({ gems: 4, red_key: true });
    await s.restart();
    expect(s.getState().levelId).toBe(a.id);
    expect(s.getTokens()).toEqual({ gems: 1 });
    s.destroy();
  });

  it("tokenchange fires before the quest broadcast, which carries the token", async () => {
    const { s } = await makeSession();
    await s.ready;
    const order: string[] = [];
    let carried: unknown;
    s.on("tokenchange", (e) => order.push(`token:${e.key}`));
    s.on("broadcast", (e) => { if (e.channel === QUEST_CHANNEL) { order.push("quest"); carried = e.token; } });
    s.setToken("stage", 2);
    expect(order).toEqual(["token:stage", "quest"]);
    expect(carried).toMatchObject({ key: "stage", value: 2 });
    s.destroy();
  });
});

describe("locked doors", () => {
  const level = (props: Record<string, unknown>) => {
    const a = open("A");
    a.objects.push(trap("d", "door", 2, 1, { startsLocked: true, ...props }));
    return a;
  };
  const doorOf = (s: { getDungeon(): unknown }) =>
    (s.getDungeon() as { doors: { get(id: string): { open: boolean; locked: boolean } } }).doors.get("d");

  it("opens with a key item, and stays locked without it", async () => {
    let held = false;
    const { s } = await makeSession({ levels: [level({ keyItemIds: ["key1"] })], hasItem: (id) => held && id === "key1" });
    await s.ready;
    await s.act("interact");
    expect(doorOf(s)).toMatchObject({ locked: true, open: false });
    held = true;
    await s.act("interact");
    expect(doorOf(s)).toMatchObject({ locked: false, open: true });
    s.destroy();
  });

  it("opens with a token requirement, and stays locked without it", async () => {
    const { s } = await makeSession({ levels: [level({ keyTokens: "red_key" })] });
    await s.ready;
    await s.act("interact");
    expect(doorOf(s)).toMatchObject({ locked: true, open: false });
    s.setToken("red_key", true);
    await s.act("interact");
    expect(doorOf(s)).toMatchObject({ locked: false, open: true });
    s.destroy();
  });
});

describe("clicking doors", () => {
  const doorState = (s: { getDungeon(): unknown }, id = "d") =>
    (s.getDungeon() as { doors: { get(id: string): { open: boolean; locked: boolean } } }).doors.get(id);
  const setup = async (z: number, props: Record<string, unknown> = {}, start: { x: number; z: number; facing?: 0 | 1 | 2 | 3 } = { x: 2, z: 2 }) => {
    const a = open("A");
    a.objects.push(trap("d", "door", 2, z, props));
    const r = await makeSession({ levels: [a], start });
    await r.s.ready;
    const lines: string[] = [];
    r.s.on("log", (l) => lines.push(l.text));
    return { ...r, lines };
  };
  const onDoor = (z: number) => () => ({ cx: 2.5, cz: z + 0.5, entityId: "d" });

  it("opens a faced closed door, whichever side the pick reports it from", async () => {
    // The fake pick reports the same door hit; the real renderer now reports it from the back too.
    for (let n = 0; n < 2; n++) {
      const { s, fake, lines } = await setup(1);
      fake.pick = onDoor(1);
      expect(s.clickAt(1, 1)).toBe(true);
      await vi.waitFor(() => expect(doorState(s).open).toBe(true));
      expect(lines).not.toContain("Out of reach");
      s.destroy();
    }
  });

  it("opens an adjacent unfaced door from where you stand, without turning", async () => {
    const { s, fake } = await setup(1, {}, { x: 2, z: 2, facing: 1 });
    fake.pick = onDoor(1);
    const facing = s.getState().facing;
    expect(s.clickAt(1, 1)).toBe(true);
    await vi.waitFor(() => expect(doorState(s).open).toBe(true));
    expect(s.getState().facing).toBe(facing);
    s.destroy();
  });

  it("opens a far door within click range in a corridor, and says out of reach beyond it", async () => {
    const near = await setup(4, {}, { x: 2, z: 7 });
    near.fake.pick = onDoor(4);
    expect(near.s.clickAt(1, 1)).toBe(true);
    await vi.waitFor(() => expect(doorState(near.s).open).toBe(true));
    near.s.destroy();
    const far = await setup(1, {}, { x: 2, z: 7 });
    far.fake.pick = onDoor(1);
    far.s.clickAt(1, 1);
    await settle();
    expect(far.lines).toContain("Out of reach");
    expect(doorState(far.s).open).toBe(false);
    far.s.destroy();
  });

  it("an open door is click-through: a pick on the cell behind it is not the door", async () => {
    const { s, fake, lines } = await setup(5, { startsOpen: true }, { x: 2, z: 6 });
    expect(doorState(s).open).toBe(true);
    fake.pick = () => ({ cx: 2.5, cz: 3.5 }); // the floor behind the doorway
    expect(s.clickAt(1, 1)).toBe(false);
    await settle();
    expect(doorState(s).open).toBe(true);
    expect(lines).not.toContain("Out of reach");
    s.destroy();
  });

  it("a faced locked door reports it is locked, like interact", async () => {
    const { s, fake, lines } = await setup(1, { startsLocked: true });
    fake.pick = onDoor(1);
    s.clickAt(1, 1);
    await vi.waitFor(() => expect(lines.length).toBeGreaterThan(0));
    expect(doorState(s)).toMatchObject({ locked: true, open: false });
    s.destroy();
  });

  it("a door in the party's own cell is ignored", async () => {
    const { s, fake, lines } = await setup(2, { startsOpen: true }, { x: 2, z: 2 });
    fake.pick = onDoor(2);
    s.clickAt(1, 1); // still reports a hit on an entity, but nothing is used or logged
    await settle();
    expect(lines).toEqual([]);
    expect(doorState(s).open).toBe(true);
    s.destroy();
  });
});

describe("signs", () => {
  it("reading one emits the sign channel broadcast", async () => {
    const a = open("A");
    a.objects.push({ id: "sg", kind: "decoration", x: 2, z: 1, props: { type: "sign", notes: "Beware", readOn: "interact" } });
    const { s } = await makeSession({ levels: [a] });
    await s.ready;
    const got: string[] = [];
    s.on("broadcast", (e) => { if (e.channel === SIGN_CHANNEL) got.push(e.message ?? ""); });
    await s.act("interact");
    expect(got).toEqual(["Beware"]);
    s.destroy();
  });
});

describe("clickAt", () => {
  /** Level A: a lever mounted on the solid wall cell (4,3), open side south (facing 2 = on the north wall). */
  const leverLevel = () => {
    const a = open("A");
    a.cells.solid[3 * a.width + 4] = 1;
    a.objects.push(trap("lv", "lever", 4, 4, {}, 2), trap("q", "questToken", 0, 0, { key: "pulled", value: "yes" }));
    a.links.push({ id: "l1", from: "lv", to: "q", action: "activate" });
    return a;
  };
  const floorItem: PlacedObject = { id: "gem", kind: "item", x: 5, z: 5, props: { ...defaultProps(getTrapType("pressurePlate")!.params), itemId: "gem" } };
  const items = [{ id: "gem", name: "gem", sprite: "", kind: "treasure" as const, valueTier: 1 as const, slots: 1 }];

  it("throws on non-finite coordinates", async () => {
    const { s } = await makeSession();
    await s.ready;
    for (const [x, y] of [[NaN, 0], [0, Infinity], [-Infinity, 1]]) expect(() => s.clickAt(x, y)).toThrow(/finite/);
    s.destroy();
  });

  it("returns false while loading, dead and destroyed", async () => {
    const { s, fake, levels } = await makeSession();
    fake.pick = () => ({ cx: 5.5, cz: 5.5, entityId: "x" });
    await s.ready;
    const [, b] = [...levels.values()];
    const going = s.teleport(b.id, 1, 1);
    expect(s.clickAt(1, 1)).toBe(false); // mid-load: no level yet
    await going;
    expect(s.clickAt(1, 1)).toBe(true);
    s.destroy();
    expect(s.clickAt(1, 1)).toBe(false);

    const dead = await makeSession({ party: { maxHp: 1 } });
    await dead.s.ready;
    dead.fake.pick = () => ({ cx: 5.5, cz: 5.5, entityId: "x" });
    dead.s.setHp(0);
    expect(dead.s.getState().dead).toBe(true);
    expect(dead.s.clickAt(1, 1)).toBe(false);
    dead.s.destroy();
  });

  it("an item hit returns true and emits itemclick; a floor click returns false", async () => {
    const a = open("A");
    a.objects.push(floorItem);
    const { s, fake } = await makeSession({ levels: [a], items });
    await s.ready;
    const [{ item }] = s.floorItems();
    const seen: { uid: string; reachable: boolean }[] = [];
    s.on("itemclick", (e) => seen.push({ uid: e.uid, reachable: e.reachable }));
    fake.pick = () => ({ cx: 5.5, cz: 5.5, entityId: `item:${item.uid}` });
    expect(s.clickAt(10, 10)).toBe(true);
    expect(seen).toEqual([{ uid: item.uid, reachable: false }]);
    fake.pick = () => ({ cx: 6.5, cz: 6.5 });
    expect(s.clickAt(10, 10)).toBe(false);
    fake.pick = () => null;
    expect(s.clickAt(10, 10)).toBe(false);
    s.destroy();
  });

  it("a wall button click returns true and fires the lever from range on its open side", async () => {
    const { s, fake } = await makeSession({ levels: [leverLevel()], start: { x: 4, z: 7 } });
    await s.ready;
    const tokens: string[] = [];
    s.on("tokenchange", (e) => tokens.push(e.key));
    fake.pick = () => ({ cx: 4.5, cz: 3.5 }); // the solid wall cell, no entity
    expect(s.clickAt(1, 1)).toBe(true);
    await vi.waitFor(() => expect(tokens).toEqual(["pulled"]));
    s.destroy();
  });

  it("a wall button click says 'Out of reach' when too far, and falls back to the plain wall (ignored, false) from behind", async () => {
    for (const start of [{ x: 2, z: 2 }, { x: 4, z: 7 }]) { // behind (north of) the button; 3 cells away on its open side
      const { s, fake } = await makeSession({ levels: [leverLevel()], start });
      await s.ready;
      if (start.z === 7) s.setClickRange(2);
      const lines: string[] = [];
      s.on("log", (l) => lines.push(l.text));
      const tokens: string[] = [];
      s.on("tokenchange", (e) => tokens.push(e.key));
      fake.pick = () => ({ cx: 4.5, cz: 3.5 });
      expect(s.clickAt(1, 1)).toBe(start.z === 7);
      await settle();
      expect(lines.includes("Out of reach")).toBe(start.z === 7);
      expect(tokens).toEqual([]);
      s.destroy();
    }
  });

  it("one click fires only the levers on that wall that are in range and on the open side", async () => {
    const lvl = leverLevel();
    // A second lever on the same wall cell (4,3), mounted from the east cell (facing 1): too far from (5,7) with range 3.
    lvl.objects.push(trap("lv2", "lever", 5, 3, {}, 1), trap("q2", "questToken", 0, 1, { key: "other", value: "yes" }));
    lvl.links.push({ id: "l2", from: "lv2", to: "q2", action: "activate" });
    const { s, fake } = await makeSession({ levels: [lvl], start: { x: 5, z: 7 } });
    await s.ready;
    const tokens: string[] = [];
    s.on("tokenchange", (e) => tokens.push(e.key));
    fake.pick = () => ({ cx: 4.5, cz: 3.5 });
    expect(s.clickAt(1, 1)).toBe(true);
    await vi.waitFor(() => expect(tokens).toEqual(["pulled"]));
    await settle();
    expect(tokens).toEqual(["pulled"]);
    s.destroy();
  });

  it("a nested clickAt from an itemclick listener can't leak a stale result either way", async () => {
    const a = open("A");
    a.objects.push(floorItem);
    const { s, fake } = await makeSession({ levels: [a], items });
    await s.ready;
    const uid = s.floorItems()[0].item.uid;
    const itemHit = { cx: 5.5, cz: 5.5, entityId: `item:${uid}` };
    const floor = { cx: 6.5, cz: 6.5 };
    let nested: boolean | undefined;
    s.on("itemclick", () => { fake.pick = () => floor; nested = s.clickAt(1, 1); });
    // Outer hit, nested miss: the outer still reports its hit (the nested call must not clear it).
    fake.pick = () => itemHit;
    expect(s.clickAt(1, 1)).toBe(true);
    expect(nested).toBe(false);
    // Outer is a hit; a nested miss followed by nothing else must not leak into the next, plain miss.
    fake.pick = () => floor;
    expect(s.clickAt(1, 1)).toBe(false);
    s.destroy();
  });

  it("sessions keep their own click flag", async () => {
    const one = await makeSession();
    const hitting = one.fake;
    await one.s.ready;
    const two = await makeSession();
    await two.s.ready;
    hitting.pick = () => ({ cx: 5.5, cz: 5.5, entityId: "x" });
    two.fake.pick = () => null;
    expect(one.s.clickAt(1, 1)).toBe(true);
    expect(two.s.clickAt(1, 1)).toBe(false);
    one.s.destroy();
    two.s.destroy();
  });
});

describe("hoverAt", () => {
  const lever = () => {
    const a = open("A");
    a.cells.solid[3 * a.width + 4] = 1;
    a.objects.push(trap("lv", "lever", 4, 4, {}, 2));
    return a;
  };
  const gem = (id: string, x: number, z: number): PlacedObject => ({ id, kind: "item", x, z, props: { ...defaultProps(getTrapType("pressurePlate")!.params), itemId: "gem" } });
  const items = [{ id: "gem", name: "gem", sprite: "", kind: "treasure" as const, valueTier: 1 as const, slots: 1 }];
  const chair = (x: number, z: number): PlacedObject => ({ id: "chair", kind: "decoration", x, z, props: {} });

  it("reports floor items with reachable like the itemclick event", async () => {
    const a = open("A");
    a.objects.push(gem("near", 2, 1), gem("far", 5, 5));
    const { s, fake } = await makeSession({ levels: [a], items });
    await s.ready;
    for (const f of s.floorItems()) {
      fake.pick = () => ({ cx: f.x, cz: f.z, entityId: `item:${f.item.uid}` });
      expect(s.hoverAt(1, 1)).toEqual({ kind: "item", uid: f.item.uid, item: f.item, x: f.x, z: f.z, reachable: Math.floor(f.x) === 2 });
    }
    s.destroy();
  });

  it("an object is reachable in range and not when too far", async () => {
    const a = open("A");
    a.objects.push(chair(5, 5));
    const { s, fake } = await makeSession({ levels: [a] });
    await s.ready;
    fake.pick = () => ({ cx: 5.5, cz: 5.5, entityId: "chair" });
    s.setClickRange(5);
    expect(s.hoverAt(1, 1)).toEqual({ kind: "object", id: "chair", objectKind: "decoration", x: 5, z: 5, reachable: true, what: "decoration", name: "decoration", type: "", destroyed: false, destructible: false });
    s.setClickRange(1);
    expect(s.hoverAt(1, 1)).toMatchObject({ kind: "object", id: "chair", reachable: false });
    s.destroy();
  });

  it("a wall lever hovers from its open side, and is null from behind", async () => {
    const front = await makeSession({ levels: [lever()], start: { x: 4, z: 7 } });
    await front.s.ready;
    front.fake.pick = () => ({ cx: 4.5, cz: 3.5 });
    expect(front.s.hoverAt(1, 1)).toMatchObject({ kind: "object", id: "lv", objectKind: "trap", reachable: true });
    front.s.destroy();
    const behind = await makeSession({ levels: [lever()], start: { x: 2, z: 2 } });
    await behind.s.ready;
    behind.fake.pick = () => ({ cx: 4.5, cz: 3.5 });
    expect(behind.s.hoverAt(1, 1)).toBeNull();
    behind.s.destroy();
  });

  it("bare floor and a miss are null", async () => {
    const { s, fake } = await makeSession();
    await s.ready;
    fake.pick = () => ({ cx: 6.5, cz: 6.5 });
    expect(s.hoverAt(1, 1)).toBeNull();
    fake.pick = () => null;
    expect(s.hoverAt(1, 1)).toBeNull();
    s.destroy();
  });

  it("has no side effects", async () => {
    const a = open("A");
    a.objects.push(gem("near", 2, 1), chair(2, 1));
    const { s, fake } = await makeSession({ levels: [a], items });
    await s.ready;
    const [{ item }] = s.floorItems();
    const seen: string[] = [];
    for (const t of ["itemclick", "inspect", "log", "inventory", "turn"] as const) s.on(t, () => seen.push(t));
    const turn = s.getState().turn;
    fake.pick = () => ({ cx: 2.5, cz: 1.5, entityId: `item:${item.uid}` });
    expect(s.hoverAt(1, 1)).toMatchObject({ kind: "item", reachable: true });
    fake.pick = () => ({ cx: 2.5, cz: 1.5, entityId: "chair" });
    expect(s.hoverAt(1, 1)).toMatchObject({ kind: "object" });
    await settle();
    expect(seen).toEqual([]);
    expect(s.getState().turn).toBe(turn);
    expect(s.floorItems()).toHaveLength(1);
    s.destroy();
  });

  it("throws on non-finite coordinates", async () => {
    const { s } = await makeSession();
    await s.ready;
    for (const [x, y] of [[NaN, 0], [0, Infinity]]) expect(() => s.hoverAt(x, y)).toThrow(/finite/);
    s.destroy();
  });

  it("is null while dead and destroyed", async () => {
    const dead = await makeSession({ party: { maxHp: 1 } });
    await dead.s.ready;
    dead.fake.pick = () => ({ cx: 5.5, cz: 5.5, entityId: "x" });
    dead.s.setHp(0);
    expect(dead.s.hoverAt(1, 1)).toBeNull();
    dead.s.destroy();
    expect(dead.s.hoverAt(1, 1)).toBeNull();
  });

  it("is not reachable while paused (a click would inspect)", async () => {
    const a = open("A");
    a.objects.push(chair(2, 1), gem("near", 2, 1));
    const { s, fake } = await makeSession({ levels: [a], items });
    await s.ready;
    const [{ item }] = s.floorItems();
    s.pause();
    fake.pick = () => ({ cx: 2.5, cz: 1.5, entityId: "chair" });
    expect(s.hoverAt(1, 1)).toMatchObject({ kind: "object", id: "chair", reachable: false });
    fake.pick = () => ({ cx: 2.5, cz: 1.5, entityId: `item:${item.uid}` });
    expect(s.hoverAt(1, 1)).toMatchObject({ kind: "item", reachable: false });
    s.destroy();
  });
});

describe("monsterattack", () => {
  const monsterLevel = (attackSprite?: string) => {
    const l = open("M");
    l.objects.push({ id: "m", kind: "monster", x: 2, z: 1, props: { hitDice: "8", behaviour: "chase", sightRange: 10, leash: 0, ...(attackSprite ? { attackSprite } : {}) } });
    return l;
  };
  const attacks = async (attackSprite?: string) => {
    const { s, fake } = await makeSession({ levels: [monsterLevel(attackSprite)] });
    await s.ready;
    const got: { id: string; attackSprite: string | null; x: number; z: number }[] = [];
    let blows = 0;
    s.on("monsterattack", (e) => got.push(e));
    s.on("combat", (e) => { if (e.by === "monster") blows++; });
    for (let i = 0; i < 12 && !got.length; i++) await s.act("wait");
    const lunges = fake.calls.lungeAttack.length;
    s.destroy();
    return { got, lunges, blows };
  };

  it("fires once per monster blow, with the monster's attack sprite or null, after lungeAttack", async () => {
    const plain = await attacks();
    expect(plain.got.length).toBeGreaterThan(0);
    expect(plain.got.length).toBe(plain.blows);
    expect(plain.got.length).toBe(plain.lunges);
    expect(plain.got[0]).toMatchObject({ id: "m", attackSprite: null });
    const armed = await attacks("tiles/x/attack");
    expect(armed.got.length).toBe(armed.blows);
  });

  it("reports the attack sprite LiveLevel actually played, not the raw prop", async () => {
    const { s, fake } = await makeSession({ levels: [monsterLevel("missing/name")] });
    await s.ready;
    const got: (string | null)[] = [];
    s.on("monsterattack", (e) => got.push(e.attackSprite));
    for (let i = 0; i < 12 && !got.length; i++) await s.act("wait");
    expect(got[0]).toBeNull(); // the fake plays the lunge, as when the atlas lacks the name
    fake.attackPlayed = () => "tiles/x/attack";
    const before = got.length;
    for (let i = 0; i < 12 && got.length === before; i++) await s.act("wait");
    expect(got[got.length - 1]).toBe("tiles/x/attack");
    s.destroy();
  });
});

describe("destructible furniture", () => {
  const potion: ItemDef = { id: "item_potion", name: "Potion", sprite: "", kind: "consumable", valueTier: 1, slots: 1, value: 5 };
  const crate = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "decoration", x, z, props: { type: "crate", blocksMove: true, destructible: true, hp: 1, ...props } });
  const levelA = () => {
    const a = open("A");
    a.objects.push(
      crate("c", 5, 5, { destroyedSprite: "rubble", dropItemIds: ["item_potion"] }),
      trap("t", "needle", 5, 5, { damage: "3", saveVs: "none" }),
      crate("v", 6, 6),
      trap("t2", "needle", 6, 6, { damage: "3", saveVs: "none" }),
      trap("cp", "checkpoint", 2, 1, { range: 0 }),
    );
    return a;
  };

  it("destroying it emits floor then furnituredestroyed, swaps to debris that no longer blocks, and shows in inspect()", async () => {
    const { s, fake } = await makeSession({ levels: [levelA(), open("B")], items: [potion] });
    await s.ready;
    const order: string[] = [];
    let destroyedEv: unknown;
    s.on("floor", (e) => order.push(`floor:${e.added.length}`));
    s.on("furnituredestroyed", (e) => { order.push(`destroyed:${e.id}`); destroyedEv = e; });
    s.fire("t");
    expect(order).toEqual(["floor:1", "destroyed:c"]);
    expect(destroyedEv).toMatchObject({ id: "c", name: "crate", x: 5, z: 5, sourceId: "t", destroyedSprite: "rubble" });
    expect((destroyedEv as { dropped: unknown[] }).dropped).toHaveLength(1);
    expect(fake.calls.setObjectSprite).toContainEqual(["c", "rubble"]);
    expect(fake.calls.setObjectBlocking).toContainEqual(["c", false]);
    expect(fake.calls.removeObject).not.toContainEqual(["c"]);
    s.fire("t2");
    expect(order[order.length - 1]).toBe("destroyed:v");
    expect(fake.calls.removeObject).toContainEqual(["v"]);
    expect(s.inspect().furniture.map((f) => [f.id, f.state.destroyed])).toEqual([["c", true], ["v", true]]);
    s.destroy();
  });

  it("patchObject edits furniture hp/destroyed (silently) and rejects bad input and non-destructible pieces", async () => {
    const a = levelA();
    a.objects.push({ id: "plain", kind: "decoration", x: 4, z: 4, props: { type: "table" } });
    const { s } = await makeSession({ levels: [a], items: [potion] });
    await s.ready;
    let fired = 0;
    s.on("furnituredestroyed", () => fired++);
    s.patchObject("c", { destroyed: true });
    expect(fired).toBe(0);
    expect(s.inspect().furniture.find((f) => f.id === "c")!.state).toEqual({ hp: 0, maxHp: 1, destroyed: true });
    expect(s.inspect().floor).toEqual([]);
    expect(() => s.patchObject("c", { hp: "x" } as never)).toThrow(/hp must be a number/);
    expect(() => s.patchObject("plain", { hp: 1 })).toThrow(/isn't destructible/);
    s.destroy();
  });

  it("stays destroyed across a revisit and a checkpoint restore", async () => {
    const a = levelA(), b = open("B");
    const { s, fake } = await makeSession({ levels: [a, b], items: [potion] });
    await s.ready;
    s.fire("t");
    s.fire("t2");
    expect(await s.act("moveForward")).toBe(true); // onto the checkpoint: saved with the crates destroyed
    await settle();
    expect(s.getLastCheckpoint()).not.toBeNull();
    const shownCrates = () => fake.built[fake.built.length - 1].level.objects.filter((o) => o.kind === "decoration").map((o) => [o.id, o.props.sprite, o.props.destroyed]);
    await s.teleport(b.id, 1, 1);
    await s.teleport(a.id, 2, 2);
    expect(shownCrates()).toEqual([["c", "rubble", true]]); // "v" had no destroyed sprite: gone
    await s.restoreCheckpoint();
    expect(shownCrates()).toEqual([["c", "rubble", true]]);
    expect(s.inspect().furniture.every((f) => f.state.destroyed)).toBe(true);
    expect(s.inspect().floor).toHaveLength(1); // the drop is still lying there
    s.destroy();
  });
});

describe("applyDamage (host damage to furniture)", () => {
  const potion: ItemDef = { id: "item_potion", name: "Potion", sprite: "", kind: "consumable", valueTier: 1, slots: 1, value: 5 };
  const crate = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "decoration", x, z, props: { type: "crate", blocksMove: true, destructible: true, hp: 5, ...props } });
  const levelA = () => {
    const a = open("A");
    a.objects.push(
      crate("c", 5, 5, { destroyedSprite: "rubble", dropItemIds: ["item_potion"] }),
      crate("v", 6, 6, { hp: 1 }),
      { id: "plain", kind: "decoration", x: 4, z: 4, props: { type: "table" } },
      trap("cp", "checkpoint", 2, 1, { range: 0 }),
    );
    return a;
  };

  it("hurts the piece, emits furniturehit and passes a turn (monsters act)", async () => {
    const a = levelA();
    a.objects.push({ id: "g", kind: "monster", x: 7, z: 7, props: { type: "goblin", hitDice: "8", damage: "1", behaviour: "chase", sightRange: 10, leash: 0, hostile: true } });
    const { s } = await makeSession({ levels: [a], items: [potion] });
    await s.ready;
    const hits: unknown[] = [];
    let turns = 0;
    s.on("furniturehit", (e) => hits.push(e));
    s.on("turn", () => turns++);
    const r = await s.applyDamage("c", 2.4);
    expect(r).toEqual({ ok: true, id: "c", hp: 3, maxHp: 5, destroyed: false, text: "The crate takes 2 damage (3/5 HP)" });
    expect(hits).toEqual([expect.objectContaining({ id: "c", name: "crate", x: 5, z: 5, amount: 2, hp: 3, maxHp: 5, destroyed: false, text: "The crate takes 2 damage (3/5 HP)" })]);
    expect(turns).toBe(1);
    const g = s.inspect().monsters.find((m) => m.id === "g")!.state;
    expect(g.x + g.z).toBeLessThan(14); // it chased
    s.destroy();
  });

  it("reports the damage type: the one passed, else the party's; a bad one rejects and passes no turn", async () => {
    const { s } = await makeSession({ levels: [levelA()], items: [potion], party: { maxHp: 20, damageType: "cold" } });
    await s.ready;
    const hits: string[] = [];
    const gone: string[] = [];
    let turns = 0;
    s.on("furniturehit", (e) => hits.push(e.damageType));
    s.on("furnituredestroyed", (e) => gone.push(e.damageType));
    s.on("turn", () => turns++);
    await expect(s.applyDamage("c", 1, "water" as never)).rejects.toThrow(/applyDamage\(id, amount, type\) needs a damage type \(piercing, .*got "water"\)/);
    expect(turns).toBe(0);
    await s.applyDamage("c", 1);
    await s.applyDamage("c", 1, "fire");
    await s.applyDamage("c", 9, "acid");
    expect(hits).toEqual(["cold", "fire", "acid"]);
    expect(gone).toEqual(["acid"]);
    s.destroy();
  });

  it("swaps to the low HP sprite and then debris by stage, reports stage on furniturehit, and swaps back on repair", async () => {
    const a = open("A");
    a.objects.push(crate("w", 5, 5, { hp: 4, sprite: "crate", damagedSprite: "dmg", lowHpSprite: "low", destroyedSprite: "rubble" }));
    const { s, fake } = await makeSession({ levels: [a] });
    await s.ready;
    const stages: string[] = [];
    s.on("furniturehit", (e) => stages.push(e.stage));
    const last = () => fake.calls.setObjectSprite.filter((c) => c[0] === "w").pop()?.[1];
    await s.applyDamage("w", 1);
    expect(last()).toBe("dmg");
    await s.applyDamage("w", 1);
    expect(last()).toBe("low");
    s.patchObject("w", { hp: 4 });
    expect(last()).not.toBe("low");
    expect(last()).not.toBe("dmg");
    s.patchObject("w", { hp: 1 });
    expect(last()).toBe("low");
    await s.applyDamage("w", 1);
    expect(last()).toBe("rubble");
    expect(stages).toEqual(["damaged", "lowHp", "destroyed"]);
    s.destroy();
  });

  it("restoreCheckpoint restores the low HP look", async () => {
    const a = levelA();
    a.objects.push(crate("w", 5, 3, { hp: 4, sprite: "crate", lowHpSprite: "low" }));
    const { s, fake } = await makeSession({ levels: [a] });
    await s.ready;
    await s.applyDamage("w", 3);
    expect(await s.act("moveForward")).toBe(true); // onto the checkpoint
    await ((): Promise<void> => new Promise((r) => setTimeout(r, 0)))();
    expect(s.getLastCheckpoint()).not.toBeNull();
    await s.restoreCheckpoint();
    const built = fake.built[fake.built.length - 1].level.objects.find((o) => o.id === "w");
    expect(built?.props.sprite).toBe("low");
    s.destroy();
  });

  it("a monster smashing furniture lunges at the furniture's cell, not the party", async () => {
    const a = open("A");
    a.objects.push(
      crate("c", 2, 4),
      { id: "g", kind: "monster", x: 2, z: 6, props: { type: "goblin", hitDice: "8", damage: "1", behaviour: "chase", sightRange: 10, leash: 0, hostile: true, smashesFurniture: true } },
    );
    const { s, fake } = await makeSession({ levels: [a] });
    await s.ready;
    let attacks = 0;
    s.on("monsterattack", () => attacks++);
    for (let i = 0; i < 4 && !fake.calls.lungeAttack.length; i++) await s.act("wait");
    expect(fake.calls.lungeAttack[0]).toEqual(["g", { x: 2, z: 4 }]);
    expect(s.inspect().furniture.find((f) => f.id === "c")!.state.hp).toBeLessThan(5);
    expect(attacks).toBe(0);
    s.destroy();
  });

  it("a killing hit emits floor, furnituredestroyed, then furniturehit", async () => {
    const { s, fake } = await makeSession({ levels: [levelA()], items: [potion] });
    await s.ready;
    const order: string[] = [];
    s.on("floor", (e) => order.push(`floor:${e.added.length}`));
    s.on("furnituredestroyed", (e) => order.push(`destroyed:${e.id}:${e.sourceId ?? "-"}`));
    s.on("furniturehit", (e) => order.push(`hit:${e.id}:${e.hp}:${e.destroyed}`));
    expect(await s.applyDamage("c", 9)).toMatchObject({ ok: true, hp: 0, maxHp: 5, destroyed: true, text: "The crate takes 9 damage — it is destroyed!" });
    expect(order).toEqual(["floor:1", "destroyed:c:-", "hit:c:0:true"]);
    expect(fake.calls.setObjectSprite).toContainEqual(["c", "rubble"]);
    expect(await s.applyDamage("c", 1)).toEqual({ ok: false, reason: "destroyed", id: "c" });
    s.destroy();
  });

  it("is busy while paused (no turn passes)", async () => {
    const { s } = await makeSession({ levels: [levelA()], items: [potion] });
    await s.ready;
    let turns = 0;
    s.on("turn", () => turns++);
    s.pause();
    expect(await s.applyDamage("c", 1)).toEqual({ ok: false, reason: "busy" });
    expect(turns).toBe(0);
    expect(s.inspect().furniture.find((f) => f.id === "c")!.state.hp).toBe(5);
    s.destroy();
  });

  it("throws readable errors on bad input", async () => {
    const { s } = await makeSession({ levels: [levelA()], items: [potion] });
    await s.ready;
    await expect(s.applyDamage(3 as never, 1)).rejects.toThrow(/applyDamage\(id, amount\) needs a furniture id string/);
    await expect(s.applyDamage("", 1)).rejects.toThrow(/needs a furniture id string/);
    for (const n of [0, NaN, -2, 0.4, Infinity, "3" as never]) await expect(s.applyDamage("c", n)).rejects.toThrow(/needs an amount of 1 or more/);
    await expect(s.applyDamage("nope", 1)).rejects.toThrow('Roguelike: applyDamage(id) found no furniture "nope" on this level');
    await expect(s.applyDamage("cp", 1)).rejects.toThrow(/found no furniture "cp"/);
    await expect(s.applyDamage("plain", 1)).rejects.toThrow('furniture "plain" isn\'t destructible (tick Destructible)');
    s.destroy();
  });

  it("destruction survives a revisit and a checkpoint restore", async () => {
    const a = levelA(), b = open("B");
    const { s, fake } = await makeSession({ levels: [a, b], items: [potion] });
    await s.ready;
    await s.applyDamage("c", 5);
    await s.applyDamage("v", 1);
    expect(await s.act("moveForward")).toBe(true); // onto the checkpoint: saved with the crates destroyed
    await settle();
    expect(s.getLastCheckpoint()).not.toBeNull();
    const shownCrates = () => fake.built[fake.built.length - 1].level.objects.filter((o) => o.kind === "decoration" && o.id !== "plain").map((o) => [o.id, o.props.sprite, o.props.destroyed]);
    await s.teleport(b.id, 1, 1);
    await s.teleport(a.id, 2, 2);
    expect(shownCrates()).toEqual([["c", "rubble", true]]);
    await s.restoreCheckpoint();
    expect(shownCrates()).toEqual([["c", "rubble", true]]);
    expect(s.inspect().furniture.every((f) => f.state.destroyed)).toBe(true);
    s.destroy();
  });
});

describe("illusory wall looks", () => {
  /** A corridor down x = 2 (z 1..6), the party at (2,2) facing north... */
  const corridor = (objects: PlacedObject[]) => {
    const l = createLevel("C", 8, 8);
    for (let z = 1; z <= 6; z++) l.cells.solid[z * l.width + 2] = 0;
    l.objects.push(...objects);
    return l;
  };

  it("walking into a touch barrier opens it and spends the turn; the party stays put, and the next move enters", async () => {
    const { s, fake } = await makeSession({ levels: [corridor([trap("w", "illusoryWall", 2, 1, { startsRevealed: true })])] });
    await s.ready;
    const turn = s.getState().turn;
    expect(await s.act("moveForward")).toBe(true);
    expect(s.getState()).toMatchObject({ x: 2, z: 2, turn: turn + 1 });
    expect(fake.calls.setIllusion[fake.calls.setIllusion.length - 1]?.slice(0, 3)).toEqual([2, 1, "open"]);
    expect(await s.act("moveForward")).toBe(true);
    expect(s.getState()).toMatchObject({ x: 2, z: 1 });
    s.destroy();
  });

  it("walking into a never or detect magic barrier or wall is exactly like walking into rock: no log line, nothing opens", async () => {
    /** Walk into (2,1) and report where the party is, the turn count and what was logged. */
    const bumpInto = async (objects: PlacedObject[], rock = false) => {
      const l = corridor(objects);
      if (rock) l.cells.solid[1 * l.width + 2] = 1;
      const { s, fake } = await makeSession({ levels: [l] });
      await s.ready;
      const lines: string[] = [];
      s.on("log", (e) => lines.push(e.text));
      await s.act("moveForward");
      await settle();
      const { x, z, turn } = s.getState();
      const opened = fake.calls.setIllusion.length;
      s.destroy();
      return { x, z, turn, lines, opened };
    };
    const rock = await bumpInto([], true);
    expect(rock).toMatchObject({ x: 2, z: 2, lines: [], opened: 0 });
    for (const dispelledBy of ["never", "detect magic"])
      for (const startsRevealed of [true, false])
        expect(await bumpInto([trap("w", "illusoryWall", 2, 1, { startsRevealed, dispelledBy })]), `${dispelledBy} ${startsRevealed}`).toEqual(rock);
  });

  it("a monster can't step onto a barrier but sees the party through it", async () => {
    const monster: PlacedObject = { id: "m", kind: "monster", x: 2, z: 6, props: { hitDice: "8", behaviour: "chase", sightRange: 10, leash: 0 } };
    const { s } = await makeSession({ levels: [corridor([trap("w", "illusoryWall", 2, 4, { startsRevealed: true, dispelledBy: "never" }), monster])] });
    await s.ready;
    for (let i = 0; i < 6; i++) await s.act("wait");
    const m = s.inspect().monsters.find((k) => k.id === "m")!;
    expect(m.state.alerted).toBe(true);
    expect(m.state.z).toBe(5);
    s.destroy();
  });

  it("arriving on a never barrier's cell (a revisit) keeps the party's cell open until it leaves", async () => {
    const a = corridor([trap("w", "illusoryWall", 2, 4, { startsRevealed: true, dispelledBy: "never" })]), b = open("B");
    const { s, fake } = await makeSession({ levels: [a, b] });
    await s.ready;
    await s.teleport(b.id, 1, 1);
    fake.calls.setIllusion.length = 0;
    await s.teleport(a.id, 2, 4);
    const at = fake.calls.setIllusion.filter((c) => c[0] === 2 && c[1] === 4);
    expect(at[at.length - 1]?.[2]).toBe("barrier");
    expect(at[at.length - 1]?.[4]).toBe("party");
    expect(await s.act("moveBackward")).toBe(true); // leaving puts the barrier back
    const after = fake.calls.setIllusion.filter((c) => c[0] === 2 && c[1] === 4);
    expect(after[after.length - 1]?.[4]).toBeUndefined();
    s.destroy();
  });
});

describe("detect magic", () => {
  const scroll: ItemDef = { id: "scroll", name: "Scroll of detect magic", sprite: "", kind: "consumable", valueTier: 1, slots: 1, use: { detectMagic: true, text: "You read the scroll." } };
  /** An open 10x10 level, the party at (2,2) facing north. */
  const room = (objects: PlacedObject[], rock: [number, number][] = []) => {
    const l = open("R", 10, 10);
    for (const [x, z] of rock) l.cells.solid[z * l.width + x] = 1;
    l.objects.push(...objects);
    return l;
  };
  const dm = (id: string, x: number, z: number) => trap(id, "illusoryWall", x, z, { dispelledBy: "detect magic" });

  it("passes a turn, opens a detect magic wall in reach and fires magicdetected once, after the log lines", async () => {
    const { s, fake } = await makeSession({ levels: [room([dm("near", 4, 2), dm("far", 2, 7)])] });
    await s.ready;
    const turn = s.getState().turn;
    const order: string[] = [];
    const got: unknown[] = [];
    s.on("log", (e) => order.push(`log:${e.text}`));
    s.on("magicdetected", (e) => { order.push("magic"); got.push(e); });
    s.on("turn", () => order.push("turn"));
    const r = await s.detectMagic();
    expect(r).toMatchObject({ ok: true, found: [{ id: "near", kind: "wall", trapType: "illusoryWall", name: "Illusory wall", x: 4, z: 2 }] });
    expect(s.getState().turn).toBe(turn + 1);
    expect(got).toEqual([expect.objectContaining({ source: "method", found: (r as { found: unknown[] }).found, text: (r as { text: string }).text })]);
    expect(got[0]).not.toHaveProperty("itemUid");
    expect(order.indexOf("magic")).toBeGreaterThan(0);
    expect(order.indexOf("turn")).toBeGreaterThan(order.indexOf("magic"));
    expect(fake.calls.setIllusion.map((c) => c.slice(0, 3))).toContainEqual([4, 2, "open"]);
    expect(s.inspect().traps.find((t) => t.id === "far")!.state.enabled).toBe(true); // 5 cells away
    // A bigger radius reaches it.
    expect(await s.detectMagic({ radius: 5 })).toMatchObject({ ok: true, found: [{ id: "far" }] });
    s.destroy();
  });

  it("nothing found logs \"You sense no magic nearby.\" and still passes the turn", async () => {
    const { s } = await makeSession({ levels: [room([trap("p", "pressurePlate", 3, 2, { hidden: true })])] });
    await s.ready;
    const turn = s.getState().turn;
    const lines: string[] = [];
    s.on("log", (e) => lines.push(e.text));
    expect(await s.detectMagic()).toEqual({ ok: true, found: [], text: "You sense no magic nearby." });
    expect(lines).toContain("You sense no magic nearby.");
    expect(s.getState().turn).toBe(turn + 1);
    s.destroy();
  });

  it("doesn't reach a wall behind rock, and radius 0 reaches only the party's cell", async () => {
    const wall: [number, number][] = Array.from({ length: 10 }, (_, x) => [x, 4]);
    const { s } = await makeSession({ levels: [room([dm("hid", 2, 5), dm("side", 3, 2)], wall)] });
    await s.ready;
    expect(await s.detectMagic({ radius: 0 })).toMatchObject({ ok: true, found: [] });
    expect(await s.detectMagic()).toMatchObject({ ok: true, found: [{ id: "side" }] });
    expect(s.inspect().traps.find((t) => t.id === "hid")!.state.enabled).toBe(true);
    s.destroy();
  });

  it("spots a hidden magical trap and sees through an Illusory monster (trapdetected how magic)", async () => {
    const { s } = await makeSession({ levels: [room([trap("g", "glyph", 3, 3, { hidden: true, detectChance: 0 }), trap("m", "illusionMonster", 2, 4, { monster: "ogre", hidden: false })])] });
    await s.ready;
    const seen: unknown[] = [];
    s.on("trapdetected", (e) => seen.push([e.id, e.how]));
    const r = await s.detectMagic();
    expect(r).toMatchObject({ ok: true, found: [{ id: "g", kind: "trap" }, { id: "m", kind: "illusion" }], text: "You see through the illusory ogre." });
    expect(seen).toEqual([["g", "magic"], ["m", "magic"]]);
    expect(s.inspect().traps.find((t) => t.id === "m")!.state).toMatchObject({ disarmed: true, spent: true });
    s.destroy();
  });

  it("returns busy while paused, passing no turn", async () => {
    const { s } = await makeSession({ levels: [room([dm("near", 3, 2)])] });
    await s.ready;
    s.pause();
    const turn = s.getState().turn;
    expect(await s.detectMagic()).toEqual({ ok: false, reason: "busy" });
    expect(s.getState().turn).toBe(turn);
    expect(s.inspect().traps.find((t) => t.id === "near")!.state.enabled).toBe(true);
    s.destroy();
  });

  it("throws on bad options", async () => {
    const { s } = await makeSession();
    await s.ready;
    for (const bad of [null, [], 4, "x"]) await expect(s.detectMagic(bad as never)).rejects.toThrow(/opts/);
    for (const radius of [-1, 13, 1.5, NaN, Infinity, "4", null]) await expect(s.detectMagic({ radius } as never)).rejects.toThrow(/radius/);
    s.destroy();
  });

  it("using a detect magic scroll uses it up, detects and fires magicdetected with source item", async () => {
    const floor: PlacedObject = { id: "sc", kind: "item", x: 2, z: 2, props: { itemId: "scroll" } };
    const { s } = await makeSession({ levels: [room([floor, dm("near", 3, 2)])], items: [scroll] });
    await s.ready;
    const uid = s.floorItems()[0]!.item.uid;
    s.pickUp([uid]);
    expect(s.inventory().map((e) => e.uid)).toEqual([uid]);
    const turn = s.getState().turn;
    const got: unknown[] = [];
    s.on("magicdetected", (e) => got.push(e));
    const r = await s.useItem(uid);
    expect(r).toMatchObject({ ok: true, text: "You read the scroll.", found: [{ id: "near", kind: "wall" }] });
    expect(got).toEqual([expect.objectContaining({ source: "item", itemUid: uid })]);
    expect(s.inventory()).toEqual([]);
    expect(s.getState().turn).toBe(turn + 1);
    s.destroy();
  });
});

describe("click to disarm", () => {
  const plate = (id: string, x: number, z: number, props: Record<string, unknown> = {}) =>
    trap(id, "pressurePlate", x, z, { hidden: false, disarmChance: 6, ...props });

  it("a click on a trap beside the party disarms it (turn passes, trapdisarmed fires); a second click does nothing", async () => {
    const a = open("A");
    a.objects.push(plate("p", 3, 2)); // east of the party at (2,2), which faces north
    const { s, fake } = await makeSession({ levels: [a] });
    await s.ready;
    const seen: { id: string; success: boolean }[] = [];
    s.on("trapdisarmed", (e) => seen.push({ id: e.id, success: e.success }));
    const turn = s.getState().turn;
    fake.pick = () => ({ cx: 3.5, cz: 2.5, entityId: "p" });
    expect(s.clickAt(1, 1)).toBe(true);
    await vi.waitFor(() => expect(seen).toEqual([{ id: "p", success: true }]));
    await settle();
    expect(s.getState().turn).toBe(turn + 1);
    expect(s.inspect().traps.find((t) => t.id === "p")!.state.disarmed).toBe(true);
    s.clickAt(1, 1);
    await settle();
    expect(seen).toHaveLength(1);
    expect(s.getState().turn).toBe(turn + 1);
    s.destroy();
  });

  it("a click does nothing on a chance-0 trap, a hidden unseen trap or a trap two cells away", async () => {
    const a = open("A");
    a.objects.push(plate("pit", 3, 2, { disarmChance: 0 }), plate("hid", 2, 1, { hidden: true, detectChance: 0 }), plate("far", 2, 4));
    const { s, fake } = await makeSession({ levels: [a] });
    await s.ready;
    const seen: string[] = [];
    s.on("trapdisarmed", (e) => seen.push(e.id));
    const turn = s.getState().turn;
    for (const [id, cx, cz] of [["pit", 3.5, 2.5], ["hid", 2.5, 1.5], ["far", 2.5, 4.5]] as const) {
      fake.pick = () => ({ cx, cz, entityId: id });
      s.clickAt(1, 1);
      await settle();
    }
    expect(seen).toEqual([]);
    expect(s.getState().turn).toBe(turn);
    s.destroy();
  });

  it("paused, a click inspects instead of disarming", async () => {
    const a = open("A");
    a.objects.push(plate("p", 3, 2));
    const { s, fake } = await makeSession({ levels: [a] });
    await s.ready;
    const seen: string[] = [];
    s.on("trapdisarmed", (e) => seen.push(e.id));
    const inspected: unknown[] = [];
    s.on("inspect", (e) => inspected.push(e.id));
    s.pause();
    fake.pick = () => ({ cx: 3.5, cz: 2.5, entityId: "p" });
    s.clickAt(1, 1);
    await settle();
    expect(seen).toEqual([]);
    expect(inspected).toEqual(["p"]);
    s.destroy();
  });

  it("a floor click (no billboard) on a near cell of an area trap disarms it and counts as a hit; its far cells don't; hover agrees", async () => {
    const a = open("A");
    const pit = trap("g", "pit", 3, 2, { hidden: false, disarmChance: 6 });
    pit.area = [{ x: 4, z: 2 }, { x: 5, z: 2 }, { x: 6, z: 2 }];
    a.objects.push(pit);
    const { s, fake } = await makeSession({ levels: [a] });
    await s.ready;
    const seen: string[] = [];
    s.on("trapdisarmed", (e) => seen.push(e.id));
    fake.pick = () => ({ cx: 6.5, cz: 2.5 });
    expect(s.hoverAt(1, 1)).toBeNull();
    s.clickAt(1, 1);
    await settle();
    expect(seen).toEqual([]);
    fake.pick = () => ({ cx: 3.5, cz: 2.5 });
    expect(s.hoverAt(1, 1)).toMatchObject({ kind: "object", id: "g", what: "trap", disarmable: true, reachable: true });
    expect(s.clickAt(1, 1)).toBe(true);
    await vi.waitFor(() => expect(seen).toEqual(["g"]));
    s.destroy();
  });

  it("disarm({ objectId }) works on a side neighbour and disarmable() lists it; a diagonal is outOfReach", async () => {
    const a = open("A");
    a.objects.push(plate("side", 3, 2), plate("diag", 3, 3));
    const { s } = await makeSession({ levels: [a] });
    await s.ready;
    expect(s.disarmable().map((t) => t.id)).toEqual(["side"]);
    expect(await s.disarm("diag")).toMatchObject({ ok: false, reason: "outOfReach" });
    expect(await s.disarm("side")).toMatchObject({ ok: true, id: "side" });
    s.destroy();
  });
});

describe("hoverAt details", () => {
  const plate = (id: string, x: number, z: number, props: Record<string, unknown> = {}) =>
    trap(id, "pressurePlate", x, z, { hidden: false, disarmChance: 6, ...props });
  const sign = (id: string, x: number, z: number): PlacedObject => ({ id, kind: "decoration", x, z, props: { type: "sign", name: "Plaque", notes: "Turn back" } });

  it("a sign gives its text, read and canRead", async () => {
    const a = open("A");
    a.objects.push(sign("sg", 2, 1));
    const { s, fake } = await makeSession({ levels: [a] });
    await s.ready;
    fake.pick = () => ({ cx: 2.5, cz: 1.5, entityId: "sg" });
    expect(s.hoverAt(1, 1)).toMatchObject({ what: "sign", name: "Plaque", text: "Turn back", read: false, canRead: true, reachable: true });
    s.destroy();
  });

  it("a locked door reports its keys and canUnlock follows the pack", async () => {
    let held = false;
    const a = open("A");
    a.objects.push(trap("d", "door", 2, 1, { startsLocked: true, keyItemIds: ["key1"] }));
    const { s, fake } = await makeSession({ levels: [a], hasItem: (id) => held && id === "key1" });
    await s.ready;
    fake.pick = () => ({ cx: 2.5, cz: 1.5, entityId: "d" });
    expect(s.hoverAt(1, 1)).toMatchObject({ what: "door", open: false, locked: true, canUnlock: false, keyItemIds: ["key1"] });
    held = true;
    expect(s.hoverAt(1, 1)).toMatchObject({ canUnlock: true });
    s.destroy();
  });

  it("a wall lever reports what: lever and on", async () => {
    const a = open("A");
    a.cells.solid[3 * a.width + 4] = 1;
    a.objects.push(trap("lv", "lever", 4, 4, {}, 2));
    const { s, fake } = await makeSession({ levels: [a], start: { x: 4, z: 7 } });
    await s.ready;
    fake.pick = () => ({ cx: 4.5, cz: 3.5 });
    expect(s.hoverAt(1, 1)).toMatchObject({ what: "lever", on: false, reachable: true });
    s.destroy();
  });

  it("an adjacent disarmable trap is reachable and disarmable; a far one is neither; hidden is null", async () => {
    const a = open("A");
    a.objects.push(plate("near", 3, 2), plate("far", 2, 5), plate("hid", 2, 1, { hidden: true, detectChance: 0 }));
    const { s, fake } = await makeSession({ levels: [a] });
    await s.ready;
    fake.pick = () => ({ cx: 3.5, cz: 2.5, entityId: "near" });
    expect(s.hoverAt(1, 1)).toMatchObject({ what: "trap", trapType: "pressurePlate", disarmable: true, disarmChance: 6, armed: true, reachable: true });
    fake.pick = () => ({ cx: 2.5, cz: 5.5, entityId: "far" });
    const far = s.hoverAt(1, 1)!;
    expect(far).toMatchObject({ what: "trap", disarmable: false, reachable: false });
    expect("block" in far).toBe(false);
    fake.pick = () => ({ cx: 2.5, cz: 1.5, entityId: "hid" });
    expect(s.hoverAt(1, 1)).toBeNull();
    s.destroy();
  });

  it("a disarmed trap is not disarmable and says why", async () => {
    const a = open("A");
    a.objects.push(plate("p", 3, 2));
    const { s, fake } = await makeSession({ levels: [a] });
    await s.ready;
    expect(await s.disarm("p")).toMatchObject({ ok: true });
    fake.pick = () => ({ cx: 3.5, cz: 2.5, entityId: "p" });
    expect(s.hoverAt(1, 1)).toMatchObject({ disarmable: false, disarmed: true, block: "alreadyDisarmed", reachable: false });
    s.destroy();
  });

  it("paused, reachable and disarmable are false", async () => {
    const a = open("A");
    a.objects.push(plate("p", 3, 2));
    const { s, fake } = await makeSession({ levels: [a] });
    await s.ready;
    fake.pick = () => ({ cx: 3.5, cz: 2.5, entityId: "p" });
    s.pause();
    expect(s.hoverAt(1, 1)).toMatchObject({ what: "trap", disarmable: false, reachable: false });
    s.destroy();
  });

  it("a trap beside a sign: hovering the trap follows the click's decision and does not disarm", async () => {
    const a = open("A");
    a.objects.push(plate("p", 3, 2), sign("sg", 2, 1));
    const { s, fake } = await makeSession({ levels: [a] });
    await s.ready;
    const seen: string[] = [];
    for (const t of ["trapdisarmed", "log", "turn"] as const) s.on(t, () => seen.push(t));
    fake.pick = () => ({ cx: 3.5, cz: 2.5, entityId: "p" });
    expect(s.hoverAt(1, 1)).toMatchObject({ what: "trap", disarmable: true });
    fake.pick = () => ({ cx: 2.5, cz: 1.5, entityId: "sg" });
    expect(s.hoverAt(1, 1)).toMatchObject({ what: "sign", reachable: true });
    await settle();
    expect(seen).toEqual([]);
    s.destroy();
  });
});

describe("pits drop the party to the level below", () => {
  /** Level A with a pit north of the start (2,2 facing north), and level B below it. */
  const setup = (pitProps: Record<string, unknown> = {}) => {
    const a = open("A");
    const b = open("B");
    a.objects.push({ ...trap("p", "pit", 2, 1, { damage: "2", depth: 1, saveVs: "none", ...pitProps }), area: [] });
    return { a, b };
  };
  const record = (s: { on: (t: "damage" | "levelchange", fn: (e: { reason?: string }) => void) => void }) => {
    const seen: string[] = [];
    s.on("damage", () => seen.push("damage"));
    s.on("levelchange", (e) => seen.push(`levelchange:${e.reason}`));
    return seen;
  };

  it("takes the damage, then arrives in the same cell on the next level (reason fall, facing kept)", async () => {
    const { a, b } = setup();
    const { s } = await makeSession({ levels: [a, b], levelOrder: [a.id, b.id] });
    await s.ready;
    const seen = record(s as never);
    let arrival: { x: number; z: number; facing: number; from: string | null } | undefined;
    s.on("levelchange", (e) => { arrival = e; });
    expect(await s.act("moveForward")).toBe(true);
    await settle();
    expect(seen).toEqual(["damage", "levelchange:fall"]);
    expect(s.getState().levelId).toBe(b.id);
    expect(arrival).toMatchObject({ from: a.id, x: 2, z: 1, facing: 0 });
    expect(s.getState().hp).toBe(18);
    s.destroy();
  });

  it("stays in the pit when the cell below is solid", async () => {
    const { a, b } = setup();
    b.cells.solid[1 * b.width + 2] = 1;
    const { s } = await makeSession({ levels: [a, b], levelOrder: [a.id, b.id] });
    await s.ready;
    const seen = record(s as never);
    await s.act("moveForward");
    await settle();
    expect(seen).toEqual(["damage"]);
    expect(s.getState()).toMatchObject({ levelId: a.id, x: 2, z: 1 });
    s.destroy();
  });

  it("doesn't travel when the fall kills the party", async () => {
    const { a, b } = setup({ damage: "5" });
    const { s } = await makeSession({ levels: [a, b], levelOrder: [a.id, b.id], party: { maxHp: 1 } });
    await s.ready;
    const seen = record(s as never);
    await s.act("moveForward");
    await settle();
    expect(seen).toEqual(["damage"]);
    expect(s.getState().levelId).toBe(a.id);
    s.destroy();
  });

  it("a hidden pit drops the party the same way", async () => {
    const { a, b } = setup({ hidden: true });
    const { s } = await makeSession({ levels: [a, b], levelOrder: [a.id, b.id] });
    await s.ready;
    await s.act("moveForward");
    await settle();
    expect(s.getState().levelId).toBe(b.id);
    s.destroy();
  });

  it("only hurts on the last level, and without a level order", async () => {
    for (const order of [(a: Level, b: Level) => [b.id, a.id], () => undefined]) {
      const { a, b } = setup();
      const { s } = await makeSession({ levels: [a, b], levelOrder: order(a, b) });
      await s.ready;
      const seen = record(s as never);
      await s.act("moveForward");
      await settle();
      expect(seen).toEqual(["damage"]);
      expect(s.getState().levelId).toBe(a.id);
      s.destroy();
    }
  });

  it("ignores a stale Falls to level left in old saves: always the next level", async () => {
    const { a, b } = setup();
    const c = open("C");
    a.objects[0]!.props.fallsTo = { levelId: c.id, x: 0, z: 0 };
    const { s } = await makeSession({ levels: [a, b, c], levelOrder: [a.id, b.id, c.id] });
    await s.ready;
    await s.act("moveForward");
    await settle();
    expect(s.getState()).toMatchObject({ levelId: b.id, x: 2, z: 1 });
    s.destroy();
  });

  it("a disabled or disarmed pit doesn't drop the party", async () => {
    for (const props of [{ enabled: false }, { disarmed: true }]) {
      const { a, b } = setup();
      const { s } = await makeSession({ levels: [a, b], levelOrder: [a.id, b.id] });
      await s.ready;
      s.patchObject("p", props);
      const seen = record(s as never);
      await s.act("moveForward");
      await settle();
      expect(seen).toEqual([]);
      expect(s.getState().levelId).toBe(a.id);
      s.destroy();
    }
  });

  it("rejects a levelOrder that isn't an array of strings", async () => {
    await expect(makeSession({ levelOrder: [1] as unknown as string[] })).rejects.toThrow(/levelOrder/);
  });
});

describe("dormant monsters", () => {
  const goblin = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "8", damage: "1", sightRange: 10, leash: 0, behaviour: "chase", ...props } });

  it("monsterreleased fires with sourceId and the cell; it is drawn (addObject) and later engages normally", async () => {
    const a = open("A");
    a.objects.push(goblin("g", 2, 5, { dormant: "absent" }), trap("r", "receiver", 7, 7, { channel: "wake" }));
    a.links.push({ id: "l1", from: "r", to: "g", action: "activate" });
    const { s, fake } = await makeSession({ levels: [a], party: { maxHp: 999 } });
    await s.ready;
    expect(fake.built[0].level.objects.some((o) => o.id === "g")).toBe(false); // absent: not built
    const got: unknown[] = [];
    const engaged: string[] = [];
    s.on("monsterreleased", (e) => got.push(e));
    s.on("monsterengage", (e) => { if (e.engaged) engaged.push(e.id); });
    s.fire("r");
    expect(got).toEqual([expect.objectContaining({ id: "g", name: "goblin", x: 2, z: 5, sourceId: "r", from: "absent", text: "The goblin is released!" })]);
    expect(fake.calls.addObject).toContainEqual([expect.objectContaining({ id: "g", x: 2, z: 5 })]);
    s.fire("r");
    expect(got).toHaveLength(1); // already out
    for (let i = 0; i < 6 && !engaged.length; i++) await s.act("wait");
    expect(engaged).toEqual(["g"]);
    s.destroy();
  });

  it("stays released across a revisit and a checkpoint restore; an unreleased one stays hidden", async () => {
    const a = open("A"), b = open("B");
    a.objects.push(
      goblin("g", 5, 5, { dormant: "absent", behaviour: "static" }), goblin("h", 6, 6, { dormant: "absent", behaviour: "static" }),
      trap("r", "receiver", 7, 7, { channel: "wake" }), trap("cp", "checkpoint", 2, 1, { range: 0 }),
    );
    a.links.push({ id: "l1", from: "r", to: "g", action: "activate" });
    const { s, fake } = await makeSession({ levels: [a, b] });
    await s.ready;
    s.fire("r");
    expect(await s.act("moveForward")).toBe(true); // onto the checkpoint: saved with g released
    await settle();
    expect(s.getLastCheckpoint()).not.toBeNull();
    const shown = () => fake.built[fake.built.length - 1].level.objects.filter((o) => o.kind === "monster").map((o) => o.id);
    await s.teleport(b.id, 1, 1);
    await s.teleport(a.id, 2, 2);
    expect(shown()).toEqual(["g"]);
    await s.restoreCheckpoint();
    expect(shown()).toEqual(["g"]);
    expect(s.inspect().monsters.map((m) => [m.id, m.state.dormant])).toEqual([["g", false], ["h", true]]);
    s.destroy();
  });

  it("an inert dormant monster doesn't start combat when adjacent, isn't a monster click and hovers as dormant", async () => {
    const a = open("A");
    a.objects.push(goblin("g", 2, 1, { dormant: "inert" }));
    const { s, fake } = await makeSession({ levels: [a] });
    await s.ready;
    expect(fake.built[0].level.objects.find((o) => o.id === "g")).toMatchObject({ props: { sway: false } });
    let encounters = 0;
    s.on("encounter", () => encounters++);
    for (let i = 0; i < 4; i++) await s.act("wait");
    expect(encounters).toBe(0);
    expect(s.inspect().monsters[0]!.state).toMatchObject({ dormant: true, engaged: false, alerted: false });
    fake.pick = () => ({ cx: 2.5, cz: 1.5, entityId: "g" });
    expect(s.hoverAt(1, 1)).toMatchObject({ what: "monster", id: "g", dormant: true, reachable: false });
    s.destroy();
  });

  it("ignoreIds must be a Set of strings", async () => {
    await expect(makeSession({ ignoreIds: ["x"] as never })).rejects.toThrow("Roguelike: ignoreIds must be a Set of object id strings");
    await expect(makeSession({ ignoreIds: new Set([3]) as never })).rejects.toThrow(/ignoreIds/);
  });
});

describe("drinking healing potions", () => {
  const bottle: ItemDef = { id: "empty_med", name: "empty medium bottle", sprite: "items/0002 empty medium bottle", kind: "junk", valueTier: 0, slots: 1, value: 2 };
  const potion = (id: string, heal: number, empty?: string): ItemDef =>
    ({ id, name: `${id} potion`, sprite: "p", kind: "consumable", valueTier: 1, slots: 1, value: 10, use: { heal, text: "You drink.", ...(empty ? { empty } : {}) } });
  const items = [bottle, potion("tiny", 1, "empty_med"), potion("med", 3, "empty_med"), potion("lost", 2, "no_such_item")];
  const party = () => ({ maxHp: 8 });
  const setup = async (ids: string[]) => {
    const l = open("R", 8, 8);
    l.objects.push(...ids.map((id, i): PlacedObject => ({ id: `f${i}`, kind: "item", x: 2, z: 2, props: { itemId: id } })));
    const r = await makeSession({ levels: [l], items, party: party() });
    await r.s.ready;
    r.s.pickUp(r.s.floorItems().map((f) => f.item.uid));
    return r;
  };

  it("a tiny potion adds to the pool, leaves the empty bottle in its slot, fires events and passes a turn", async () => {
    const { s, fake } = await setup(["tiny"]);
    s.setHp(5);
    const slot = s.inventory()[0]!.slot, uid = s.inventory()[0]!.uid;
    const hpEvents: unknown[] = [], inv: { reason: string; added: { uid: string }[]; removed: { uid: string }[] }[] = [];
    s.on("hp", (e) => hpEvents.push(e));
    s.on("inventory", (e) => inv.push(e as never));
    const turn = s.getState().turn;
    fake.calls.showFloatingText.length = 0;
    expect(await s.useItem(uid)).toMatchObject({ ok: true, text: "You drink." });
    expect(s.getState().hp).toBe(6);
    expect(hpEvents).toEqual([{ hp: 6, maxHp: 8, prev: 5 }]);
    expect(fake.calls.showFloatingText.map((c) => c[1])).toEqual(["1"]);
    const e = s.inventory();
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ slot, defId: "empty_med", kind: "junk", sprite: "items/0002 empty medium bottle" });
    expect(e[0]!.uid).not.toBe(uid);
    expect(inv).toHaveLength(1);
    expect(inv[0]!.reason).toBe("use");
    expect(inv[0]!.removed.map((x) => x.uid)).toEqual([uid]);
    expect(inv[0]!.added.map((x) => x.uid)).toEqual([e[0]!.uid]);
    expect(s.getState().turn).toBe(turn + 1);
    s.destroy();
  });

  it("a medium potion is capped at max HP, and the number shows the HP gained", async () => {
    const { s, fake } = await setup(["med"]);
    s.setHp(7);
    fake.calls.showFloatingText.length = 0;
    await s.useItem(s.inventory()[0]!.uid);
    expect(s.getState().hp).toBe(8);
    expect(fake.calls.showFloatingText.map((c) => c[1])).toEqual(["1"]);
    s.destroy();
  });

  it("is refused at full HP and the potion is kept", async () => {
    const { s } = await setup(["tiny"]);
    const uid = s.inventory()[0]!.uid;
    const turn = s.getState().turn;
    expect(await s.useItem(uid)).toEqual({ ok: false, reason: "unhurt" });
    expect(s.inventory()[0]!.uid).toBe(uid);
    expect(s.getState().turn).toBe(turn);
    s.destroy();
  });

  it("an empty id missing from the catalogue removes the potion", async () => {
    const { s } = await setup(["lost"]);
    s.setHp(1);
    expect(await s.useItem(s.inventory()[0]!.uid)).toMatchObject({ ok: true });
    expect(s.inventory()).toEqual([]);
    s.destroy();
  });

  it("a checkpoint restore brings the potion back", async () => {
    const l = open("R", 8, 8);
    l.objects.push({ id: "f0", kind: "item", x: 2, z: 2, props: { itemId: "tiny" } }, trap("cp", "checkpoint", 2, 1, { range: 0 }));
    const { s } = await makeSession({ levels: [l], items, party: party() });
    await s.ready;
    s.pickUp(s.floorItems().map((f) => f.item.uid));
    const uid = s.inventory()[0]!.uid;
    expect(await s.act("moveForward")).toBe(true);
    await new Promise<void>((r) => setTimeout(r, 0));
    expect(s.getLastCheckpoint()).toBeTruthy();
    s.setHp(1);
    await s.useItem(uid);
    expect(s.inventory()[0]!.defId).toBe("empty_med");
    await s.restoreCheckpoint();
    expect(s.inventory().map((e) => e.uid)).toEqual([uid]);
    s.destroy();
  });
});
