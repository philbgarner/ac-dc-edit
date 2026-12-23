/**
 * Floating damage and healing numbers in a session: which event paths
 * show a number, how many (exactly one per hit or miss), the colours, the project toggle, and the
 * host's showFloatingText. The fake live level records each call (id, text, colour).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLevel, DEFAULT_FLOATING_COLOURS } from "../model/ops";
import type { ItemDef, Level, PlacedObject } from "../model/types";
import { defaultProps, getTrapType, OBJECT_PARAMS } from "../traps/registry";
import { makeSession, type MakeSessionOptions } from "./testing/fakeLive";
import type { PartyDef } from "./party";
import type { SessionEvents } from "./session";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

/** The live level's id for the party sprite (liveLevel's PARTY_SPRITE_ID; not imported: this file mocks that module). */
const PARTY_SPRITE_ID = "party:sprite";
const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const { damage: RED, heal: GREEN, neutral: GREY } = DEFAULT_FLOATING_COLOURS;

const open = (name = "A"): Level => {
  const lv = createLevel(name, 8, 8);
  lv.id = name;
  lv.cells.solid.fill(0);
  return lv;
};
const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "monster", x, z, props: { type: "goblin", name: "Gob", hitDice: "200", damage: "3", armourClass: 7, sightRange: 10, leash: 0, behaviour: "guard", ...props } });
const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), hidden: false, ...props } });
const crate = (id: string, x: number, z: number): PlacedObject =>
  ({ id, kind: "decoration", x, z, props: { ...defaultProps(OBJECT_PARAMS.decoration), type: "crate", name: "Crate", destructible: true, hp: 3 } });
const needle = (damage: string): PlacedObject => trap("t", "needle", 2, 2, { damage, saveVs: "none", lethal: false, rearm: "always" });

/** A party in armour so bad every blow hits (with a high rng), with a sword arm that does not miss. */
const duo = (): PartyDef => ({ maxHp: 20, stats: { ac: 30, attackBonus: 30, damageDie: 6 } });
const items: ItemDef[] = [
  { id: "heal", name: "healing potion", sprite: "p", kind: "consumable", valueTier: 1, slots: 1, value: 5, use: { heal: 6 } },
  { id: "poison", name: "bottle of poison", sprite: "p", kind: "consumable", valueTier: 2, slots: 1, value: 20, thrown: { effect: "poison" } },
];

/** How many removals and deaths the fake had seen when showFloatingText was called (aligned with its call log). */
type Seen = { removed: number; dying: number; sprites: number; blocking: number };

/** A session on `levels`; `calls` snapshots the world at each showFloatingText call (reset it with the fake's log). */
async function setup(levels: Level[], over: MakeSessionOptions = {}) {
  const r = await makeSession({ levels, items, party: duo(), ...over });
  await r.s.ready;
  const calls: Seen[] = [];
  r.fake.floatingShown = () => {
    calls.push({ removed: r.fake.calls.removeObject.length, dying: r.fake.calls.playDeath.length, sprites: r.fake.calls.setObjectSprite.length, blocking: r.fake.calls.setObjectBlocking.length });
    return true;
  };
  const on = <K extends keyof SessionEvents>(k: K) => {
    const out: SessionEvents[K][] = [];
    r.s.on(k, (e) => out.push(e));
    return out;
  };
  return { ...r, calls, on };
}


afterEach(() => vi.restoreAllMocks());

describe("floating numbers: party swings (one number per hit or miss)", () => {
  it("a hit shows its damage once above the monster, in the damage colour, though it fires both a combat and a monster event", async () => {
    const lv = open();
    lv.objects.push(monster("m", 2, 1));
    const t = await setup([lv], { rng: () => 0.99 });
    const combats = t.on("combat");
    const hurts = t.on("monster");
    t.fake.calls.showFloatingText.length = 0;
    t.calls.length = 0;
    // Bump: walking into the faced, hostile goblin attacks it (twice).
    expect(await t.s.act("moveForward")).toBe(true);
    expect(await t.s.act("moveForward")).toBe(true);
    const swings = combats.filter((e) => e.by === "party");
    const partyHits = hurts; // only the party hurts the monster here
    expect(swings.length).toBeGreaterThan(0);
    expect(swings.every((e) => e.hit)).toBe(true);
    // Every swing came as a "combat" event AND a "monster" event, and made exactly one number.
    expect(partyHits).toHaveLength(swings.length);
    const onMonster = t.fake.calls.showFloatingText.filter((c) => c[0] === "m");
    expect(onMonster).toHaveLength(swings.length);
    expect(onMonster.map((c) => c.slice(1))).toEqual(partyHits.map((e) => [String(e.amount), RED]));
    t.s.destroy();
  });

  it("a miss shows one \"Miss\" in the neutral colour, and no damage number", async () => {
    const lv = open();
    lv.objects.push(monster("m", 2, 1));
    const t = await setup([lv], { rng: () => 0 });
    const combats = t.on("combat");
    const hurts = t.on("monster");
    t.fake.calls.showFloatingText.length = 0;
    expect(await t.s.act("moveForward")).toBe(true);
    expect(await t.s.act("interact")).toBe(true);
    const misses = combats.filter((e) => e.by === "party" && !e.hit);
    expect(misses.length).toBeGreaterThan(0);
    expect(hurts).toHaveLength(0);
    const onMonster = t.fake.calls.showFloatingText.filter((c) => c[0] === "m");
    expect(onMonster).toHaveLength(misses.length);
    for (const c of onMonster) expect(c.slice(1)).toEqual(["Miss", GREY]);
    t.s.destroy();
  });

  it("a kill shows one number, drawn before the death starts or the monster is removed", async () => {
    const lv = open();
    lv.objects.push(monster("m", 2, 1, { hitDice: "1" }));
    const t = await setup([lv], { rng: () => 0.99 });
    const hurts = t.on("monster");
    t.fake.calls.showFloatingText.length = 0;
    t.calls.length = 0;
    expect(await t.s.act("moveForward")).toBe(true);
    const kill = hurts.find((e) => e.dead)!;
    expect(kill).toBeTruthy();
    const onMonster = t.fake.calls.showFloatingText.map((c, i) => ({ c, at: t.calls[i]! })).filter((x) => x.c[0] === "m");
    // The blow kills it: one number.
    expect(onMonster).toHaveLength(hurts.length);
    expect(onMonster[0]!.c.slice(1)).toEqual([String(kill.lost), RED]); // the HP it had left, not the overkill
    for (const x of onMonster) expect(x.at).toMatchObject({ removed: 0, dying: 0 });
    // And the removal itself happened (no death effect: at once), after the number.
    expect(t.fake.calls.removeObject.map((c) => c[0])).toContain("m");
    t.s.destroy();
  });
});

describe("floating numbers: monster blows and traps (one total above the party)", () => {
  it("a monster's blow shows the HP actually lost as one number on the party, in the damage colour", async () => {
    const lv = open();
    lv.objects.push(monster("m", 2, 1, { behaviour: "chase", damage: "3" }));
    const t = await setup([lv], { rng: () => 0.99 });
    const blows = t.on("damage");
    for (let i = 0; i < 12 && !blows.length; i++) await t.s.act("wait");
    expect(blows.length).toBeGreaterThan(0);
    const onParty = t.fake.calls.showFloatingText.filter((c) => c[0] === PARTY_SPRITE_ID);
    expect(onParty.map((c) => c.slice(1))).toEqual(blows.map((b) => [String(b.lost), RED]));
    t.s.destroy();
  });

  it("a monster's miss shows one \"Miss\" on the party, in the neutral colour", async () => {
    const lv = open();
    lv.objects.push(monster("m", 2, 1, { behaviour: "chase" }));
    const t = await setup([lv], { rng: () => 0 });
    const swings = t.on("combat");
    for (let i = 0; i < 12 && !swings.some((e) => e.by === "monster"); i++) await t.s.act("wait");
    const misses = swings.filter((e) => e.by === "monster" && !e.hit);
    expect(misses.length).toBeGreaterThan(0);
    const onParty = t.fake.calls.showFloatingText.filter((c) => c[0] === PARTY_SPRITE_ID);
    expect(onParty).toHaveLength(misses.length);
    for (const c of onParty) expect(c.slice(1)).toEqual(["Miss", GREY]);
    t.s.destroy();
  });

  it("a trap's damage shows ONE number on the party: the HP lost", async () => {
    const lv = open();
    lv.objects.push(needle("5"));
    const t = await setup([lv]);
    const dmg = t.on("damage");
    t.s.fire("t");
    await settle();
    expect(dmg).toHaveLength(1);
    expect(dmg[0]!.lost).toBe(5);
    expect(t.fake.calls.showFloatingText).toEqual([[PARTY_SPRITE_ID, "5", RED]]);
    t.s.destroy();
  });

  it("the number is the HP actually lost, not the damage rolled (the party at 1 HP)", async () => {
    const lv = open();
    lv.objects.push(needle("9"));
    const t = await setup([lv]);
    t.s.setHp(1);
    t.fake.calls.showFloatingText.length = 0;
    const dmg = t.on("damage");
    t.s.fire("t");
    await settle();
    expect(dmg[0]!.lost).toBe(1);
    expect(t.fake.calls.showFloatingText).toEqual([[PARTY_SPRITE_ID, "1", RED]]);
    t.s.destroy();
  });

  it("a hit that takes no HP (0 damage) shows a neutral \"0\"", async () => {
    const lv = open();
    lv.objects.push(needle("0"));
    const t = await setup([lv]);
    const dmg = t.on("damage");
    t.s.fire("t");
    await settle();
    expect(dmg).toHaveLength(1);
    expect(dmg[0]!.lost).toBe(0);
    expect(t.fake.calls.showFloatingText).toEqual([[PARTY_SPRITE_ID, "0", GREY]]);
    t.s.destroy();
  });
});

describe("floating numbers: healing", () => {
  it("a potion shows the HP gained as one number in the heal colour", async () => {
    const lv = open();
    lv.objects.push({ id: "f", kind: "item", x: 2, z: 2, props: { itemId: "heal" } });
    const t = await setup([lv]);
    t.s.pickUp(t.s.floorItems().map((f) => f.item.uid));
    t.s.setHp(17);
    t.fake.calls.showFloatingText.length = 0; // setHp shows nothing; checked below
    const uid = t.s.inventory().find((e) => e.defId === "heal")!.uid;
    expect((await t.s.useItem(uid)).ok).toBe(true);
    // Heal 6, capped at max HP 20: 3 gained.
    expect(t.s.getState().hp).toBe(20);
    expect(t.fake.calls.showFloatingText).toEqual([[PARTY_SPRITE_ID, "3", GREEN]]);
    t.s.destroy();
  });

  it("setHp, setStat and a debug monster patch show nothing", async () => {
    const lv = open();
    lv.objects.push(monster("m", 5, 5));
    const t = await setup([lv]);
    t.s.setHp(3);
    t.s.setHp(12);
    t.s.setStat("hp", 7);
    t.s.patchMonster("m", { hp: 1 });
    await settle();
    expect(t.fake.calls.showFloatingText).toEqual([]);
    t.s.destroy();
  });
});

describe("floating numbers: monsters hurt by other things, and furniture", () => {
  it("a thrown bottle of poison and its poison ticks show one number each, matching the monster events", async () => {
    const lv = open();
    lv.objects.push(monster("m", 2, 1, { behaviour: "static", hostile: false }), { id: "f", kind: "item", x: 2, z: 2, props: { itemId: "poison" } });
    const t = await setup([lv], { rng: () => 0.5 });
    t.s.pickUp(t.s.floorItems().map((f) => f.item.uid));
    const hurts = t.on("monster");
    const uid = t.s.inventory().find((e) => e.defId === "poison")!.uid;
    expect((await t.s.throwItem(uid)).ok).toBe(true);
    for (let i = 0; i < 3; i++) await t.s.act("wait");
    expect(hurts.length).toBeGreaterThan(1); // the impact, then at least a tick
    const onM = t.fake.calls.showFloatingText.filter((c) => c[0] === "m");
    expect(onM.map((c) => c.slice(1))).toEqual(hurts.map((e) => [String(e.amount), RED]));
    t.s.destroy();
  });

  it("an overkill shows the HP the monster actually lost, not the damage dealt", async () => {
    const lv = open();
    // One hit die: at most 8 HP, so a 9-point needle always overkills.
    lv.objects.push(monster("m", 2, 2, { behaviour: "static", hostile: false, hitDice: "1" }), trap("t", "needle", 2, 2, { damage: "9", saveVs: "none", rearm: "always", who: "monster" }));
    const t = await setup([lv]);
    const hurts = t.on("monster");
    t.s.fire("t");
    await settle();
    const hurt = hurts.find((e) => e.id === "m")!;
    expect(hurt.amount).toBe(9);
    expect(hurt.lost).toBeLessThan(9);
    const onM = t.fake.calls.showFloatingText.filter((c) => c[0] === "m");
    expect(onM.map((c) => c[1])).toEqual([String(hurt.lost)]);
    t.s.destroy();
  });

  it("a trap hitting a monster shows its damage on the monster", async () => {
    const lv = open();
    lv.objects.push(monster("m", 2, 2, { behaviour: "static", hostile: false }), trap("t", "needle", 2, 2, { damage: "2", saveVs: "none", rearm: "always", who: "monster" }));
    const t = await setup([lv]);
    const hurts = t.on("monster");
    t.s.fire("t");
    await settle();
    const onM = t.fake.calls.showFloatingText.filter((c) => c[0] === "m");
    expect(onM.length).toBe(hurts.filter((e) => e.id === "m").length);
    for (const c of onM) expect(c[2]).toBe(RED);
    t.s.destroy();
  });

  it("click damage on furniture shows the damage on it, once per hit, the smashing one too", async () => {
    const lv = open();
    lv.objects.push(crate("c", 2, 1));
    const t = await setup([lv]);
    t.s.setClickDamage(1);
    const hits = t.on("furniturehit");
    t.fake.pick = () => ({ cx: 2, cz: 1, entityId: "c" });
    for (let i = 0; i < 3; i++) { t.s.clickAt(1, 1); await settle(); await settle(); }
    expect(hits.map((h) => h.destroyed)).toEqual([false, false, true]);
    expect(t.fake.calls.showFloatingText.map((c) => [c[0], c[1], c[2]])).toEqual([["c", "1", RED], ["c", "1", RED], ["c", "1", RED]]);
    // The destroying blow's number is shown before the piece is removed or swapped for debris.
    const last = t.calls[2]!;
    expect(last.removed + last.blocking + last.sprites).toBeLessThan(t.fake.calls.removeObject.length + t.fake.calls.setObjectBlocking.length + t.fake.calls.setObjectSprite.length);
    t.s.destroy();
  });
});

describe("floating numbers: the project's settings", () => {
  it("floatingNumbers: false silences the automatic numbers, but the host's showFloatingText still draws", async () => {
    const lv = open();
    lv.objects.push(needle("4"), monster("m", 6, 6));
    const t = await setup([lv], { floatingNumbers: false });
    t.s.fire("t");
    await settle();
    expect(t.fake.calls.showFloatingText).toEqual([]);
    expect(t.s.showFloatingText("m", "Hi")).toBe(true);
    expect(t.fake.calls.showFloatingText).toEqual([["m", "Hi", GREY]]);
    t.s.destroy();
  });

  it("uses the project's colours for damage, heal and neutral", async () => {
    const lv = open();
    lv.objects.push(needle("4"));
    const t = await setup([lv], { floatingColours: { damage: "#0000FF", heal: "#00ff00", neutral: "#123456" } });
    t.s.fire("t");
    await settle();
    expect(t.fake.calls.showFloatingText[0]![2]).toBe("#0000ff");
    expect(t.s.showFloatingText("m", "x")).toBe(false); // no such monster on this level (warned)
    t.s.destroy();
  });

  it("an invalid colour in the options falls back to its default", async () => {
    const lv = open();
    lv.objects.push(needle("4"));
    const t = await setup([lv], { floatingColours: { damage: "red", heal: undefined, neutral: 5 as never } });
    t.s.fire("t");
    await settle();
    expect(t.fake.calls.showFloatingText[0]![2]).toBe(RED);
    t.s.destroy();
  });
});

describe("showFloatingText (host method)", () => {
  async function hostSetup() {
    const lv = open();
    lv.objects.push(monster("m", 5, 5), { id: "ps", kind: "playerStart", x: 2, z: 2, facing: 0, props: {} }, { id: "f", kind: "item", x: 3, z: 3, props: { itemId: "heal" } });
    return setup([lv]);
  }

  it("draws on an object id, an item:<uid> and the player start id (the party sprite), neutral by default", async () => {
    const t = await hostSetup();
    const uid = t.s.floorItems()[0]!.item.uid;
    expect(t.s.showFloatingText("m", "42")).toBe(true);
    expect(t.s.showFloatingText(`item:${uid}`, "7", "#abcdef")).toBe(true);
    expect(t.s.showFloatingText("ps", "Hi", "#FFFFFF")).toBe(true);
    expect(t.fake.calls.showFloatingText).toEqual([["m", "42", GREY], [`item:${uid}`, "7", "#abcdef"], [PARTY_SPRITE_ID, "Hi", "#ffffff"]]);
    t.s.destroy();
  });

  it("returns false when the live level had nothing to draw it on (a hidden party sprite)", async () => {
    const t = await hostSetup();
    t.fake.floatingShown = () => false;
    expect(t.s.showFloatingText("ps", "Hi")).toBe(false);
    t.s.destroy();
  });

  it("returns false with a warning for a target that is not a billboard on this level, and when no level is loaded", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = await hostSetup();
    expect(t.s.showFloatingText("ghost", "Hi")).toBe(false);
    expect(t.s.showFloatingText("item:nope", "Hi")).toBe(false);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(t.fake.calls.showFloatingText).toEqual([]);
    t.s.destroy();
    expect(t.s.showFloatingText("m", "Hi")).toBe(false);
  });

  it("throws readable errors for a bad target, text or colour (nothing is drawn)", async () => {
    const t = await hostSetup();
    for (const bad of [undefined, null, 5, "", {}, ["m"]]) expect(() => t.s.showFloatingText(bad as never, "x")).toThrow(/showFloatingText\(target, text, colour\?\) needs an object id/);
    for (const bad of [undefined, null, 5, "", {}, ["x"]]) expect(() => t.s.showFloatingText("m", bad as never)).toThrow(/needs text to be a non-empty string/);
    for (const bad of ["red", "#12", "#gggggg", 5, null, {}, "javascript:alert(1)"]) expect(() => t.s.showFloatingText("m", "x", bad as never)).toThrow(/needs colour to be a "#rrggbb" string/);
    expect(t.fake.calls.showFloatingText).toEqual([]);
    t.s.destroy();
  });

  it("passes text through as data: a hostile string is handed on untouched (the live level only looks up glyph names)", async () => {
    const t = await hostSetup();
    const evil = "<img src=x onerror=alert(1)>\"; DROP TABLE";
    expect(t.s.showFloatingText("m", evil)).toBe(true);
    expect(t.fake.calls.showFloatingText[0]![1]).toBe(evil);
    t.s.destroy();
  });

  it("a number for an object id like __proto__ is just an unknown target", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = await hostSetup();
    expect(t.s.showFloatingText("__proto__", "x")).toBe(false);
    expect(t.s.showFloatingText("constructor", "x")).toBe(false);
    t.s.destroy();
  });
});
