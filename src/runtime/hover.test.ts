import { describe, expect, it } from "vitest";
import type { PlacedObject } from "../model/types";
import { defaultProps, getTrapType } from "../traps/registry";
import { describeHover, hoverVisible, type HoverInput, type HoverTrapState } from "./hover";

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}, extra: Partial<PlacedObject> = {}): PlacedObject => ({
  id, kind: "trap", trapType, x, z, ...extra, props: { ...defaultProps(getTrapType(trapType)!.params), hidden: false, ...props },
});
const deco = (id: string, props: Record<string, unknown>): PlacedObject => ({ id, kind: "decoration", x: 1, z: 1, props });
const st = (p: Partial<HoverTrapState> = {}): HoverTrapState => ({ revealed: false, enabled: true, spent: false, broken: false, disarmed: false, activations: 0, on: false, ...p });
const input = (o: PlacedObject, p: Partial<HoverInput> = {}): HoverInput => ({ o, x: o.x, z: o.z, reachable: false, party: { x: o.x, z: o.z }, ...(o.kind === "trap" ? { trap: st() } : {}), ...p });

describe("what", () => {
  it("resolves from kind and trapType", () => {
    const m: PlacedObject = { id: "m", kind: "monster", x: 1, z: 1, props: { name: "Rat" } };
    expect(describeHover(input(m, { monsterHp: 3 }))).toMatchObject({ what: "monster", hp: 3, name: "Rat", kind: "object", objectKind: "monster" });
    expect(describeHover(input({ id: "s", kind: "stairs", x: 1, z: 1, props: {} }))).toMatchObject({ what: "stairs" });
    const n: PlacedObject = { id: "n", kind: "npc", x: 1, z: 1, props: { name: " Bob " } };
    expect(describeHover(input(n, { npcCanTalk: true, reachable: true }))).toMatchObject({ what: "npc", name: "Bob", canTalk: true, reachable: true, objectKind: "npc" });
    expect(describeHover(input(n, { npcCanTalk: false }))).toMatchObject({ what: "npc", canTalk: false });
    expect(describeHover(input({ ...n, props: {} }))).toMatchObject({ what: "npc", name: "NPC", canTalk: false });
    expect(describeHover(input({ id: "l", kind: "loot", x: 1, z: 1, props: { type: "urn" } }, { loot: { opened: true } }))).toMatchObject({ what: "loot", type: "urn", opened: true });
    expect(describeHover(input({ id: "l", kind: "loot", x: 1, z: 1, props: {} }))).toMatchObject({ what: "loot", type: "chest", opened: false });
    expect(describeHover(input(deco("c", { type: "chair" })))).toMatchObject({ what: "decoration", type: "chair", destroyed: false });
    expect(describeHover(input(trap("lv", "lever", 1, 1), { trap: st({ on: true }) }))).toMatchObject({ what: "lever", on: true });
    expect(describeHover(input(trap("b", "wallButton", 1, 1)))).toEqual(expect.objectContaining({ what: "button" }));
    expect(describeHover(input(trap("t", "tripwire", 1, 1)))).toMatchObject({ what: "tripwire", trapType: "tripwire" });
    expect(describeHover(input(trap("p", "pressurePlate", 1, 1)))).toMatchObject({ what: "trap", trapType: "pressurePlate" });
    expect(describeHover(input({ id: "ps", kind: "playerStart", x: 1, z: 1, props: {} }))).toBeNull();
  });
  it("a lever's on follows state; a button has no extras", () => {
    const lv = trap("lv", "lever", 1, 1);
    expect(describeHover(input(lv, { trap: st({ on: false }) }))).toMatchObject({ on: false });
    expect(Object.keys(describeHover(input(trap("b", "wallButton", 1, 1)))!).sort()).toEqual(["id", "kind", "name", "objectKind", "reachable", "what", "x", "z"]);
  });
});

describe("sign", () => {
  const sign = (p: Record<string, unknown> = {}) => deco("sg", { type: "sign", notes: " Beware ", ...p });
  it("gives text and read", () => {
    expect(describeHover(input(sign(), { signReads: 0 }))).toMatchObject({ what: "sign", text: "Beware", read: false });
    expect(describeHover(input(sign(), { signReads: 1 }))).toMatchObject({ read: true });
    expect(describeHover(input(sign({ notes: undefined })))).toMatchObject({ text: "" });
  });
  it("canRead honours readOn, repeat and maxReads", () => {
    expect(describeHover(input(sign({ readOn: "interact" }))) ).toMatchObject({ canRead: true });
    expect(describeHover(input(sign({ readOn: "adjacent" })))).toMatchObject({ canRead: false });
    expect(describeHover(input(sign({ readOn: "both" })))).toMatchObject({ canRead: true });
    expect(describeHover(input(sign({ repeat: false }), { signReads: 1 }))).toMatchObject({ canRead: false });
    expect(describeHover(input(sign({ repeat: false }), { signReads: 0 }))).toMatchObject({ canRead: true });
    expect(describeHover(input(sign({ maxReads: 2 }), { signReads: 2 }))).toMatchObject({ canRead: false });
    expect(describeHover(input(sign({ maxReads: 2 }), { signReads: 1 }))).toMatchObject({ canRead: true });
  });
});

describe("door", () => {
  const door = (p: Record<string, unknown> = {}) => trap("d", "door", 1, 1, p);
  it("reports open and locked with key fields", () => {
    const o = door({ keyItemIds: ["k1"], keyTokens: " red_key " });
    expect(describeHover(input(o, { door: { open: false, locked: true }, canUnlock: false }))).toMatchObject({ what: "door", open: false, locked: true, canUnlock: false, keyItemIds: ["k1"], keyTokens: "red_key" });
    expect(describeHover(input(o, { door: { open: false, locked: true }, canUnlock: true }))).toMatchObject({ canUnlock: true });
  });
  it("an unlocked door omits key fields", () => {
    const d = describeHover(input(door({ keyItemIds: ["k1"], keyTokens: "x" }), { door: { open: true, locked: false }, canUnlock: true }))!;
    expect(d).toMatchObject({ what: "door", open: true, locked: false, canUnlock: false });
    expect("keyItemIds" in d).toBe(false);
    expect("keyTokens" in d).toBe(false);
  });
  it("a legacy doorLock without door state is a plain trap", () => {
    expect(describeHover(input(trap("dl", "doorLock", 1, 1)))).toMatchObject({ what: "trap" });
  });
});

describe("visibility", () => {
  it("hidden unrevealed traps are not visible, revealed ones are", () => {
    const o = trap("p", "pressurePlate", 1, 1, { hidden: true });
    expect(hoverVisible(input(o, { trap: st({ revealed: false }) }))).toBe(false);
    expect(describeHover(input(o, { trap: st({ revealed: false }) }))).toBeNull();
    expect(hoverVisible(input(o, { trap: st({ revealed: true }) }))).toBe(true);
  });
  it("tripwires: near only, never snapped", () => {
    const o = trap("t", "tripwire", 3, 3);
    expect(hoverVisible(input(o, { party: { x: 5, z: 3 } }))).toBe(false);
    expect(hoverVisible(input(o, { party: { x: 4, z: 3 } }))).toBe(true);
    expect(hoverVisible(input(o, { party: { x: 4, z: 3 }, trap: st({ spent: true }) }))).toBe(false);
  });
  it("hidden unrevealed levers are not visible; revealed are", () => {
    const o = trap("lv", "lever", 1, 1, { hidden: true });
    expect(describeHover(input(o, { trap: st() }))).toBeNull();
    expect(describeHover(input(o, { trap: st({ revealed: true }) }))).toMatchObject({ what: "lever" });
  });
  it("an illusory wall passing for a wall is not visible", () => {
    const o = trap("iw", "illusoryWall", 1, 1);
    expect(hoverVisible(input(o, { trap: { ...st(), illusionRevealed: false } }))).toBe(false);
    expect(hoverVisible(input(o, { trap: { ...st(), illusionRevealed: true } }))).toBe(true);
  });
  it("destroyed furniture is hidden unless it leaves debris", () => {
    expect(hoverVisible(input(deco("c", { type: "crate" }), { furniture: { destroyed: true, hp: 0, maxHp: 3 } }))).toBe(false);
    expect(describeHover(input(deco("c", { type: "crate", destroyedSprite: "rubble" }), { furniture: { destroyed: true, hp: 0, maxHp: 3 } }))).toMatchObject({ destroyed: true });
  });
});

describe("destructible furniture", () => {
  it("a destructible decoration reports destructible, hp and maxHp", () => {
    const o = deco("c", { type: "crate", destructible: true, hp: 5 });
    expect(describeHover(input(o, { furniture: { destroyed: false, hp: 2, maxHp: 5 } }))).toMatchObject({ what: "decoration", destructible: true, hp: 2, maxHp: 5 });
  });
  it("a destroyed piece with debris reports hp 0", () => {
    const o = deco("c", { type: "crate", destructible: true, hp: 5, destroyedSprite: "rubble" });
    expect(describeHover(input(o, { furniture: { destroyed: true, hp: 0, maxHp: 5 } }))).toMatchObject({ destroyed: true, destructible: true, hp: 0, maxHp: 5 });
  });
  it("a destructible sign reports them too", () => {
    const o = deco("sg", { type: "sign", notes: "Hi", destructible: true, hp: 3 });
    expect(describeHover(input(o, { furniture: { destroyed: false, hp: 3, maxHp: 3 } }))).toMatchObject({ what: "sign", destructible: true, hp: 3, maxHp: 3 });
  });
  it("reports the stage (low HP only with a low HP sprite)", () => {
    const o = deco("c", { type: "crate", destructible: true, hp: 4, lowHpSprite: "low", destroyedSprite: "rubble" });
    const st = (hp: number, destroyed = false) => (describeHover(input(o, { furniture: { destroyed, hp, maxHp: 4 } })) as { stage?: string }).stage;
    expect([st(4), st(3), st(2), st(0, true)]).toEqual(["normal", "damaged", "lowHp", "destroyed"]);
    expect((describeHover(input(deco("p", { type: "crate", destructible: true, hp: 4 }), { furniture: { destroyed: false, hp: 1, maxHp: 4 } })) as { stage?: string }).stage).toBe("damaged");
    expect("stage" in describeHover(input(deco("t", { type: "table" })))!).toBe(false);
  });
  it("smashable is passed through for destructible furniture only when given", () => {
    const o = deco("c", { type: "crate", destructible: true, hp: 5 });
    expect(describeHover(input(o, { smashable: true }))).toMatchObject({ smashable: true });
    expect(describeHover(input(o, { smashable: false }))).toMatchObject({ smashable: false });
    expect("smashable" in describeHover(input(o))!).toBe(false);
    expect("smashable" in describeHover(input(deco("t", { type: "table" }), { smashable: true }))!).toBe(false);
  });
  it("a plain decoration or sign is destructible: false with no hp", () => {
    const d = describeHover(input(deco("c", { type: "table" })))!;
    expect(d).toMatchObject({ what: "decoration", destructible: false });
    expect("hp" in d || "maxHp" in d).toBe(false);
    const s = describeHover(input(deco("sg", { type: "sign" })))!;
    expect(s).toMatchObject({ what: "sign", destructible: false });
    expect("hp" in s).toBe(false);
  });
});

describe("disarmable", () => {
  const plate = trap("p", "pressurePlate", 1, 1, { disarmChance: 3 });
  it("true carries the chance and no block", () => {
    const d = describeHover(input(plate, { disarmable: true, reachable: true }))!;
    expect(d).toMatchObject({ what: "trap", disarmable: true, disarmChance: 3, armed: true, disarmed: false });
    expect("block" in d).toBe(false);
  });
  it("false gives the block", () => {
    expect(describeHover(input(plate, { trap: st({ disarmed: true, spent: true, enabled: false }) }))).toMatchObject({ disarmable: false, block: "alreadyDisarmed", disarmed: true, armed: false });
    expect(describeHover(input(plate, { trap: st({ spent: true }) }))).toMatchObject({ block: "alreadyDisarmed" });
    expect(describeHover(input(trap("p0", "pressurePlate", 1, 1, { disarmChance: 0 })))).toMatchObject({ block: "notDisarmable" });
    const blade = trap("bl", "axeBlade", 1, 1, { disarmChance: 3 });
    expect(describeHover(input(blade, { swinging: true }))).toMatchObject({ disarmable: false, block: "notDisarmable" });
    const d = describeHover(input(plate))!;
    expect("disarmChance" in d).toBe(false);
    expect("block" in d).toBe(false); // merely out of reach: no rule blocks it
  });
});

describe("dormant monsters", () => {
  const m: PlacedObject = { id: "m", kind: "monster", x: 1, z: 1, props: { name: "Rat" } };
  it("an absent dormant monster isn't there to hover", () => {
    expect(hoverVisible(input(m, { monsterDormant: "absent" }))).toBe(false);
    expect(describeHover(input(m, { monsterHp: 3, monsterDormant: "absent" }))).toBeNull();
  });
  it("an inert one hovers with dormant true; released (or never dormant) gives false", () => {
    expect(describeHover(input(m, { monsterHp: 3, monsterDormant: "inert" }))).toMatchObject({ what: "monster", hp: 3, dormant: true });
    expect(describeHover(input(m, { monsterHp: 3, monsterDormant: null }))).toMatchObject({ what: "monster", dormant: false });
  });

  it("a monster hover has no aggro target (aggro is gone)", () => {
    expect(describeHover(input(m, { monsterHp: 3 }))).not.toHaveProperty("aggro");
  });
});

describe("charmed and poisoned monsters", () => {
  const m: PlacedObject = { id: "g", kind: "monster", x: 1, z: 1, props: { type: "goblin" } };
  it("a monster hover carries charmed and its poison turns (false / 0 when absent)", () => {
    expect(describeHover(input(m, { monsterHp: 3, monsterCharmed: true, monsterPoisoned: 2 }))).toMatchObject({ what: "monster", charmed: true, poisoned: 2 });
    expect(describeHover(input(m, { monsterHp: 3 }))).toMatchObject({ what: "monster", charmed: false, poisoned: 0 });
  });
});
