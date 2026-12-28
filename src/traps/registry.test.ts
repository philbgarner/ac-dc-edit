import { describe, expect, it } from "vitest";
import atlas from "../assets/tileAtlas.json";
import type { Level, PlacedObject } from "../model/types";
import { isGate } from "./gates";
import { PICKABLE_DAMAGE_TYPES } from "../model/damage";
import { CP437_CHARS } from "../engine/asciiGlyphs";
import { enumOptions, paramRowKeys, dormantOf, REMOVED_TRAP_TYPES, swayEnabled, checkpointName, checkpointRange, isCheckpoint, AXE_EXTENDED_SPRITE, AXE_MID_SPRITE, BLADE_TYPES, DEFAULT_DROPPED_FURNITURE, DEFAULT_PARTY_AC, DEFAULT_PARTY_ATTACK_BONUS, DEFAULT_PARTY_DAMAGE, DEFAULT_PLAYER_HP, partyStatsOf, DROPPED_FURNITURE_PARAMS, OBJECT_PARAMS, PLATE_WHO, TRIGGER_WHO, startingHp, defaultProps, displayOf, getTrapType, isBladeTrap, isDestructible, paramsFor, isSign, MAGICAL_DEFAULT_TYPES, QUEST_CHANNEL, questTokenOf, SIGN_CHANNEL, signReadOn, slideAnchorOf, slideDirectionOf, spriteQuarterTurnsOf, spriteRotationOf, TRAP_TYPES, TINT_HELP, WARD_SPRITE, WARD_TINT, paramEdit, trapDamageType, variantDamageType } from "./registry";

/** The item and tile art is not in the repository; these tests need its frame names. */
const noArt = Object.keys(atlas.frames).length === 0;

const trap = (trapType: string, props: Record<string, unknown> = {}): PlacedObject => ({ id: "t", kind: "trap", trapType, x: 1, z: 1, props });

describe("Magical param", () => {
  it("every type but the illusory wall, the light and the logic gates has it, on for the glyph, teleporter, flash and Illusory monster", () => {
    const on: string[] = [];
    for (const t of TRAP_TYPES) {
      const p = t.params.find((k) => k.key === "magical");
      if (t.id === "illusoryWall" || t.id === "light" || isGate({ kind: "trap", trapType: t.id })) { expect(p).toBeUndefined(); continue; }
      expect(p, t.id).toMatchObject({ type: "bool", label: "Magical" });
      if (p!.default === true) on.push(t.id);
      // before Starts enabled, when the type has one
      const keys = t.params.map((k) => k.key);
      if (keys.includes("startsEnabled")) expect(keys.indexOf("magical"), t.id).toBe(keys.indexOf("startsEnabled") - 1);
    }
    expect(on.sort()).toEqual([...MAGICAL_DEFAULT_TYPES].sort());
    expect([...MAGICAL_DEFAULT_TYPES].sort()).toEqual(["flash", "glyph", "illusionMonster", "teleport"]);
  });
});

describe("blade trap registry", () => {
  it("has no scythe; both blades resolve and are recognised", () => {
    expect(getTrapType("scythe")).toBeUndefined();
    expect([...BLADE_TYPES].sort()).toEqual(["axeBlade", "serratedDisc", "spikes"]);
    expect(isBladeTrap(trap("axeBlade"))).toBe(true);
    expect(isBladeTrap(trap("serratedDisc"))).toBe(true);
    expect(isBladeTrap(trap("darts"))).toBe(false);
    expect(isBladeTrap({ kind: "monster" })).toBe(false);
  });

  it("defaults: blades are visible billboards; other wall traps stay on the wall", () => {
    expect(displayOf(trap("axeBlade"))).toBe("billboard");
    expect(displayOf(trap("serratedDisc"))).toBe("billboard");
    for (const t of ["lever", "darts", "statueProjectile", "wallButton"]) expect(displayOf(trap(t))).toBe("wall");
    expect(displayOf(trap("spikes"))).toBe("billboard");
    expect(displayOf(trap("serratedDisc", { display: "wall" }))).toBe("wall");
  });

  it("the axe is always a billboard: no Display field, and a saved display is ignored", () => {
    expect(getTrapType("axeBlade")!.params.some((p) => p.key === "display")).toBe(false);
    for (const d of ["wall", "floor", "ceiling"]) expect(displayOf(trap("axeBlade", { display: d }))).toBe("billboard");
    expect(getTrapType("serratedDisc")!.params.some((p) => p.key === "display")).toBe(true);
  });

  it("axe has an anchor (default ceiling) and both have the extra frame sprites", () => {
    const axe = defaultProps(getTrapType("axeBlade")!.params);
    expect(axe).toMatchObject({ anchor: "ceiling", midSprite: "tiles/light0/axe_left", extendedSprite: "tiles/light0/axe_mid", hidden: false, attackBonus: 2, damage: "1d8" });
    const disc = defaultProps(getTrapType("serratedDisc")!.params);
    expect(disc).toMatchObject({ extendedSprite: "", anchor: "wall", slideDirection: "north" });
    expect(disc).not.toHaveProperty("midSprite"); // it slides: no 1/3-extended sprite
    expect(axe).not.toHaveProperty("slideDirection");
  });

  it("the disc's Anchor and Slide direction come first (next to Facing), falling back to wall / north", () => {
    const params = getTrapType("serratedDisc")!.params;
    expect(params[0]).toMatchObject({ key: "anchor", type: "enum", options: ["wall", "floor", "ceiling"] });
    expect(params[1]).toMatchObject({ key: "slideDirection", type: "enum", options: ["north", "south", "east", "west"] });
    expect(slideAnchorOf(trap("serratedDisc", { anchor: "ceiling" }))).toBe("ceiling");
    expect(slideAnchorOf(trap("serratedDisc", { anchor: null }))).toBe("wall");
    expect(slideDirectionOf(trap("serratedDisc", { slideDirection: "west" }))).toBe("west");
    expect(slideDirectionOf(trap("serratedDisc", { slideDirection: "X" }))).toBe("north");
    // Only a wall anchor uses it.
    const on = params[1].enabledWhen!;
    expect([{}, { anchor: "wall" }, { anchor: "floor" }, { anchor: "ceiling" }].map((props) => on(trap("serratedDisc", props)))).toEqual([true, true, false, false]);
    // Spikes default to the floor, so an unset anchor greys it out.
    expect(on(trap("spikes"))).toBe(false);
  });

  it("decoration has a trapDestroyer bool (default false); both blades have a blank brokenSprite", () => {
    const p = OBJECT_PARAMS.decoration.find((q) => q.key === "trapDestroyer");
    expect(p).toMatchObject({ type: "bool", default: false });
    for (const t of ["axeBlade", "serratedDisc"]) {
      expect(getTrapType(t)!.params.find((q) => q.key === "brokenSprite")).toMatchObject({ type: "sprite", default: "" });
    }
  });

  it("Low HP sprite and threshold exist for decorations and dropped furniture, only while Destructible is on", () => {
    for (const params of [OBJECT_PARAMS.decoration, DROPPED_FURNITURE_PARAMS]) {
      expect(params.find((q) => q.key === "lowHpSprite")).toMatchObject({ type: "sprite", default: "" });
      expect(params.find((q) => q.key === "lowHpThreshold")).toMatchObject({ type: "float", min: 0.01, max: 0.99, default: 0.5 });
      for (const key of ["lowHpSprite", "lowHpThreshold"]) {
        const on = params.find((q: { key: string }) => q.key === key)!.enabledWhen!;
        expect(on({ trapType: undefined, props: { destructible: true } })).toBe(true);
        expect(on({ trapType: undefined, props: {} })).toBe(false);
      }
    }
  });

  it("decoration has destructible params (off by default) that only apply while Destructible is on", () => {
    const props = defaultProps(OBJECT_PARAMS.decoration);
    expect(props).toMatchObject({ destructible: false, hp: 1, damagedSprite: "", destroyedSprite: "", dropItemIds: [] });
    const deco = (p: Record<string, unknown>): PlacedObject => ({ id: "d", kind: "decoration", x: 0, z: 0, props: p });
    expect(OBJECT_PARAMS.decoration.find((q) => q.key === "destructible")!.enabledWhen).toBeUndefined();
    for (const key of ["hp", "damagedSprite", "destroyedSprite", "dropItemIds"]) {
      const on = OBJECT_PARAMS.decoration.find((q) => q.key === key)!.enabledWhen!;
      expect(on(deco({ destructible: true }))).toBe(true);
      expect(on(deco({ destructible: false }))).toBe(false);
      expect(on(deco({}))).toBe(false);
    }
    expect(OBJECT_PARAMS.decoration.find((q) => q.key === "hp")).toMatchObject({ type: "int", min: 1, max: 999 });
    expect(isDestructible(deco({ destructible: true, type: "sign" }))).toBe(true);
    expect(isDestructible({ kind: "loot", props: { destructible: true } })).toBe(false);
  });

  it.skipIf(noArt)("the axe default sprites exist in the tile atlas", () => {
    const names = JSON.stringify(atlas);
    expect(names).toContain(`"${AXE_MID_SPRITE}"`);
    expect(names).toContain(`"${AXE_EXTENDED_SPRITE}"`);
  });

  it("exports the axe default names, and a new axe gets them in its props", () => {
    expect(AXE_MID_SPRITE).toBe("tiles/light0/axe_left");
    expect(AXE_EXTENDED_SPRITE).toBe("tiles/light0/axe_mid");
    expect(defaultProps(getTrapType("axeBlade")!.params)).toMatchObject({ midSprite: AXE_MID_SPRITE, extendedSprite: AXE_EXTENDED_SPRITE });
  });
});

describe("player start HP", () => {
  const lv = (objects: PlacedObject[]) => ({ objects }) as unknown as Level;
  const start = (props: Record<string, unknown>): PlacedObject => ({ id: "p", kind: "playerStart", x: 1, z: 1, props });

  it("has an HP param (default 20) that sets the starting HP", () => {
    expect(defaultProps(OBJECT_PARAMS.playerStart)).toEqual({ hp: DEFAULT_PLAYER_HP, ac: 9, attackBonus: 0, damage: "1d6", damageType: "slashing", tokens: {}, sprite: "", hurtSprite: "", hurtThreshold: 0.5, deadSprite: "", tint: "", tintStrength: 1 });
    expect(DEFAULT_PLAYER_HP).toBe(20);
    expect(startingHp([lv([]), lv([start({ hp: 35 })])])).toBe(35);
  });

  it("labels HP as the one party pool, and has AC, Attack bonus and Damage params", () => {
    const find = (k: string) => OBJECT_PARAMS.playerStart.find((q) => q.key === k);
    expect(find("hp")).toMatchObject({ label: "HP", type: "int", min: 1, max: 9999 });
    expect(find("hp")!.help).toMatch(/one pool/);
    expect(find("ac")).toMatchObject({ label: "AC", type: "int", min: -10, max: 10, default: 9 });
    expect(find("attackBonus")).toMatchObject({ label: "Attack bonus", type: "int", min: -10, max: 20, default: 0 });
    expect(find("damage")).toMatchObject({ label: "Damage", type: "dice", default: "1d6" });
    expect([DEFAULT_PARTY_AC, DEFAULT_PARTY_ATTACK_BONUS, DEFAULT_PARTY_DAMAGE]).toEqual([9, 0, "1d6"]);
    for (const k of ["hurtSprite", "hurtThreshold", "deadSprite"]) expect(find(k)!.help).not.toMatch(/character/);
  });

  it("partyStatsOf cleans the props: defaults, rounding, clamping and parsed dice", () => {
    expect(partyStatsOf({})).toEqual({ hp: 20, ac: 9, attackBonus: 0, damage: "1d6", dice: { count: 1, sides: 6, modifier: 0 }, damageType: "slashing" });
    expect(partyStatsOf(undefined).damage).toBe("1d6");
    expect(partyStatsOf({ hp: 12.6, ac: 3.4, attackBonus: 2, damage: " 2d4 + 1 " })).toEqual({ hp: 13, ac: 3, attackBonus: 2, damage: "2d4+1", dice: { count: 2, sides: 4, modifier: 1 }, damageType: "slashing" });
    expect(partyStatsOf({ hp: 1e6, ac: -50, attackBonus: 99 })).toMatchObject({ hp: 9999, ac: -10, attackBonus: 20 });
    expect(partyStatsOf({ hp: 0, ac: "4", attackBonus: NaN })).toMatchObject({ hp: 20, ac: 9, attackBonus: 0 });
    // Bad dice text (never evaluated) falls back to 1d6; a flat amount is a fixed roll.
    for (const bad of ["", "fire", "1d0", "Math.random()", 7, null]) expect(partyStatsOf({ damage: bad }).damage).toBe("1d6");
    expect(partyStatsOf({ damage: "3" })).toMatchObject({ damage: "1d1+2", dice: { count: 1, sides: 1, modifier: 2 } });
    expect(partyStatsOf({ damage: "0" }).damage).toBe("1d1");
    // Inherited keys aren't props.
    expect(partyStatsOf(Object.create({ hp: 50 }) as Record<string, unknown>).hp).toBe(20);
  });

  it("falls back to 20 with no player start or an unset / invalid HP", () => {
    expect(startingHp([lv([])])).toBe(20);
    expect(startingHp([lv([start({})])])).toBe(20);
    expect(startingHp([lv([start({ hp: 0 })])])).toBe(20);
  });

  it("has the party sprite params: three sprites and a hurt threshold like the low HP one", () => {
    const params = OBJECT_PARAMS.playerStart;
    for (const key of ["sprite", "hurtSprite", "deadSprite"]) expect(params.find((p) => p.key === key)).toMatchObject({ type: "sprite", default: "" });
    expect(params.find((p) => p.key === "hurtThreshold")).toMatchObject({ type: "float", min: 0.01, max: 0.99, step: 0.05, default: 0.5 });
  });
});

describe("spike trap", () => {
  it("is a sliding blade like the disc: anchor (default floor), slide direction, attack, one extended sprite", () => {
    const params = getTrapType("spikes")!.params;
    expect(params.slice(0, 2).map((p) => p.key)).toEqual(["anchor", "slideDirection"]);
    expect(slideAnchorOf(trap("spikes"))).toBe("floor");
    const d = defaultProps(params);
    expect(d).toMatchObject({ anchor: "floor", slideDirection: "north", attackBonus: 2, damage: "2d6", damageType: "piercing", extendedSprite: "", brokenSprite: "", hidden: true });
    expect(d).not.toHaveProperty("midSprite");
    expect(d).not.toHaveProperty("from");
    expect(d).not.toHaveProperty("saveVs");
    expect(isBladeTrap(trap("spikes"))).toBe(true);
  });
});

describe("spike Rotate", () => {
  it("only spikes have it (default 0), after Anchor and Slide direction", () => {
    const params = getTrapType("spikes")!.params;
    expect(params[2]).toMatchObject({ key: "rotate", type: "enum", options: ["0", "90", "180", "270"], default: "0" });
    expect(getTrapType("serratedDisc")!.params.some((p) => p.key === "rotate")).toBe(false);
    expect(["90", "180", "270", "0", "45", undefined].map((rotate) => spriteRotationOf({ props: { rotate } }))).toEqual([90, 180, 270, 0, 0, 0]);
  });
});

describe("Rotate for every object with Display as", () => {
  const rotateOf = (params: { key: string }[]) => params.filter((p) => p.key === "rotate");

  it("sits straight after Display as, as a 0/90/180/270 enum defaulting to 0, for traps, triggers, stairs, furniture, monsters and loot", () => {
    const lists = [
      ...TRAP_TYPES.filter((t) => t.id !== "door" && t.id !== "tripwire" && t.id !== "illusoryWall" && !BLADE_TYPES.has(t.id) && !isGate({ kind: "trap", trapType: t.id })).map((t) => [t.id, t.params] as const),
      ...(["stairs", "decoration", "monster", "loot"] as const).map((k) => [k, OBJECT_PARAMS[k]] as const),
    ];
    expect(lists.length).toBeGreaterThan(10);
    for (const [name, params] of lists) {
      const i = params.findIndex((p) => p.key === "display");
      expect(i, name).toBeGreaterThanOrEqual(0);
      expect(params[i + 1], name).toMatchObject({ key: "rotate", type: "enum", options: ["0", "90", "180", "270"], default: "0" });
      expect(rotateOf(params), name).toHaveLength(1);
    }
  });

  it("the illusory wall has only a wall-texture Sprite: no Display as, no Rotate, no Hidden; Starts revealed instead", () => {
    const params = getTrapType("illusoryWall")!.params;
    expect(params[0]).toMatchObject({ key: "sprite", type: "sprite", label: "Wall texture (atlas name)", default: "" });
    expect(params.filter((p) => p.key === "sprite")).toHaveLength(1);
    for (const key of ["display", "rotate", "hidden"]) expect(params.some((p) => p.key === key), key).toBe(false);
    expect(params.find((p) => p.key === "startsRevealed")).toMatchObject({ type: "bool", default: false });
    expect(displayOf({ id: "w", kind: "trap", trapType: "illusoryWall", x: 0, z: 0, props: { display: "wall" } })).toBe("floor");
  });

  it("the axe, disc, tripwire, door, items and the player start have none, and spikes have exactly one", () => {
    for (const id of ["axeBlade", "serratedDisc", "tripwire", "door", "illusoryWall"]) expect(rotateOf(getTrapType(id)!.params), id).toHaveLength(0);
    expect(rotateOf(OBJECT_PARAMS.item)).toHaveLength(0);
    expect(rotateOf(OBJECT_PARAMS.playerStart)).toHaveLength(0);
    expect(rotateOf(getTrapType("spikes")!.params)).toHaveLength(1);
  });

  it("spriteQuarterTurnsOf is Rotate in clockwise quarter turns, 0 for anything unrecognised", () => {
    expect(["0", "90", "180", "270", "45", undefined].map((rotate) => spriteQuarterTurnsOf({ props: { rotate } }))).toEqual([0, 1, 2, 3, 0, 0]);
  });
});

describe("tripwire params", () => {
  const wire = (props: Record<string, unknown>) => ({ props, trapType: "tripwire" });
  const params = getTrapType("tripwire")!.params;
  it("has no Display as or Rotate, but a colour and a width after the sprite", () => {
    expect(params.some((p) => p.key === "display" || p.key === "rotate")).toBe(false);
    expect(params.slice(0, 3).map((p) => p.key)).toEqual(["sprite", "lineColor", "lineWidth"]);
    expect(params[1]).toMatchObject({ type: "color", default: "#70541c" });
    expect(params[2]).toMatchObject({ type: "int", min: 1, max: 8, default: 2 });
  });
  it("the line fields apply only without a sprite (blank or none)", () => {
    for (const k of ["lineColor", "lineWidth"]) {
      const p = params.find((q) => q.key === k)!;
      expect(p.enabledWhen!(wire({ sprite: "wire" }))).toBe(false);
      expect(p.enabledWhen!(wire({ sprite: "" }))).toBe(true);
      expect(p.enabledWhen!(wire({ sprite: null }))).toBe(true);
    }
  });
  it("is always a billboard, ignoring a saved display; other traps keep theirs", () => {
    const base = { id: "w", kind: "trap" as const, x: 0, z: 0 };
    expect(displayOf({ ...base, trapType: "tripwire", props: { display: "floor" } })).toBe("billboard");
    expect(displayOf({ ...base, trapType: "pressurePlate", props: { display: "billboard" } })).toBe("billboard");
    expect(displayOf({ ...base, trapType: "pressurePlate", props: {} })).toBe("floor");
    expect(getTrapType("pressurePlate")!.params.some((p) => p.key === "display")).toBe(true);
  });
});

describe("sign furniture", () => {
  it("is a decoration type with three optional params that only apply to signs", () => {
    expect(SIGN_CHANNEL).toBe("sign");
    const props = defaultProps(OBJECT_PARAMS.decoration);
    expect(props).toMatchObject({ readOn: "interact", repeat: true, maxReads: 0 });
    for (const key of ["readOn", "repeat", "maxReads"]) {
      const on = OBJECT_PARAMS.decoration.find((p) => p.key === key)!.enabledWhen!;
      const deco = (type: string): PlacedObject => ({ id: "d", kind: "decoration", x: 0, z: 0, props: { type } });
      expect([on(deco("sign")), on(deco("table"))]).toEqual([true, false]);
    }
  });

  it("signReadOn falls back to interact for missing or junk values", () => {
    const read = (readOn: unknown) => signReadOn({ props: { readOn } });
    expect([read("adjacent"), read("both"), read("interact"), read(undefined), read("nope"), read(3)]).toEqual(["adjacent", "both", "interact", "interact", "interact", "interact"]);
    expect(isSign({ kind: "decoration", props: { type: "sign" } })).toBe(true);
    expect(isSign({ kind: "decoration", props: { type: "table" } })).toBe(false);
    expect(isSign({ kind: "monster", props: { type: "sign" } })).toBe(false);
  });
});

describe("quest token registry", () => {
  const q = (props: Record<string, unknown>) => trap("questToken", props);

  it("questToken is an effect with the documented defaults", () => {
    const def = getTrapType("questToken")!;
    expect(def.category).toBe("effect");
    expect(defaultProps(def.params)).toMatchObject({ op: "set", key: "quest", value: "true", rearm: "always", hidden: true });
    expect(QUEST_CHANNEL).toBe("quest");
  });

  it("the value param is disabled for clear", () => {
    const value = getTrapType("questToken")!.params.find((p) => p.key === "value")!;
    expect(value.enabledWhen!(q({ op: "clear" }))).toBe(false);
    expect(value.enabledWhen!(q({ op: "increment" }))).toBe(true);
  });

  it("questTokenOf parses the value, trims the key and rejects a blank key", () => {
    expect(questTokenOf(q({ key: " gems ", op: "increment", value: "3" }))).toEqual({ key: "gems", op: "increment", value: 3 });
    expect(questTokenOf(q({ key: "k", value: "false" }))).toEqual({ key: "k", op: "set", value: false });
    expect(questTokenOf(q({ key: "k", op: "bogus", value: "x y" }))).toEqual({ key: "k", op: "set", value: "x y" });
    expect(questTokenOf(q({ key: "  " }))).toBeNull();
    expect(questTokenOf(trap("door", { key: "k" }))).toBeNull();
  });

  it("the door has keyTokens and the player start has a tokenMap param", () => {
    expect(getTrapType("door")!.params.find((p) => p.key === "keyTokens")?.default).toBe("");
    expect(OBJECT_PARAMS.playerStart.find((p) => p.key === "tokens")).toMatchObject({ type: "tokenMap", default: {} });
  });
});

describe("monster combat params", () => {
  it("has an attackSprite sprite param after sprite, defaulting to empty", () => {
    const keys = OBJECT_PARAMS.monster.map((q) => q.key);
    expect(keys.indexOf("attackSprite")).toBe(keys.indexOf("sprite") + 1);
    expect(OBJECT_PARAMS.monster.find((q) => q.key === "attackSprite")).toMatchObject({ type: "sprite", default: "" });
    expect(defaultProps(OBJECT_PARAMS.monster)).toMatchObject({ attackSprite: "" });
  });

  it("damage defaults to 1d4; there are no weakTo / resists params", () => {
    const p = defaultProps(OBJECT_PARAMS.monster);
    expect(p).toMatchObject({ damage: "1d4" });
    expect(p).not.toHaveProperty("weakTo");
    expect(p).not.toHaveProperty("resists");
  });

  it("damageResists is a damage type list after AC, defaulting to none", () => {
    expect(OBJECT_PARAMS.monster.find((q) => q.key === "damageResists")).toMatchObject({ type: "damageTypes", default: [], options: PICKABLE_DAMAGE_TYPES });
    expect(defaultProps(OBJECT_PARAMS.monster)).toMatchObject({ damageResists: [] });
  });

  it("smashesFurniture is a bool after damage and its type, defaulting to false", () => {
    const keys = OBJECT_PARAMS.monster.map((q) => q.key);
    expect(keys.indexOf("smashesFurniture")).toBe(keys.indexOf("damageType") + 1);
    expect(OBJECT_PARAMS.monster.find((q) => q.key === "smashesFurniture")).toMatchObject({ type: "bool", default: false });
    expect(defaultProps(OBJECT_PARAMS.monster)).toMatchObject({ smashesFurniture: false });
  });
});

describe("quest token trigger registry", () => {
  it("is a cell trigger with on/off events and the documented defaults, and no Triggered by", () => {
    const def = getTrapType("tokenTrigger")!;
    expect(def).toMatchObject({ label: "Quest token trigger", category: "trigger", footprint: "cell", events: ["on", "off"] });
    expect(defaultProps(def.params)).toMatchObject({
      key: "quest", condition: "", delay: 0, maxActivations: 0, rearm: "always", rearmTurns: 10, hidden: true, startsEnabled: true,
    });
    expect(def.params.some((p) => p.key === "who")).toBe(false);
  });
});

describe("placed Item params", () => {
  it("has itemId (an item pick), gold (coins only), sprite, tint and notes", () => {
    const params = paramsFor("item");
    expect(params.map((p) => p.key)).toEqual(["itemId", "gold", "sprite", "tint", "tintStrength", "notes"]);
    expect(params[0]).toMatchObject({ type: "item", default: "" });
    const gold = params[1]!;
    expect(gold).toMatchObject({ type: "int", min: 1, max: 100000, default: 10 });
    expect(gold.enabledWhen!({ props: { itemId: "" } })).toBe(true);
    expect(gold.enabledWhen!({ props: { itemId: "item_x" } })).toBe(false);
    expect(defaultProps(params)).toEqual({ itemId: "", gold: 10, sprite: "", tint: "", tintStrength: 1, notes: "" });
    expect(displayOf({ id: "i", kind: "item", x: 0, z: 0, props: {} })).toBe("billboard");
  });
});

describe("checkpoint registry", () => {
  it("is a cell trigger with name, range and the standard sprite params", () => {
    const def = getTrapType("checkpoint")!;
    expect(def).toMatchObject({ category: "trigger", footprint: "cell" });
    const props = defaultProps(def.params);
    expect(props).toMatchObject({ name: "", range: 2, sprite: "" });
    const range = def.params.find((p) => p.key === "range")!;
    expect([range.min, range.max]).toEqual([0, 12]);
    expect(displayOf(trap("checkpoint"))).toBe("billboard");
  });
  it("helpers: isCheckpoint, name fallback, range clamp", () => {
    expect(isCheckpoint(trap("checkpoint"))).toBe(true);
    expect(isCheckpoint(trap("questToken"))).toBe(false);
    expect(isCheckpoint({ kind: "monster" })).toBe(false);
    expect(checkpointName(trap("checkpoint"))).toBe("Checkpoint");
    expect(checkpointName(trap("checkpoint", { name: "  Shrine " }))).toBe("Shrine");
    expect(checkpointRange(trap("checkpoint"))).toBe(2);
    expect(checkpointRange(trap("checkpoint", { range: 40 }))).toBe(12);
    expect(checkpointRange(trap("checkpoint", { range: "x" }))).toBe(2);
  });
  it("the quest token setter no longer talks about checkpoints", () => {
    expect(getTrapType("questToken")!.description!.toLowerCase()).not.toContain("checkpoint");
  });
});

describe("disarm params", () => {
  const keyOf = (t: string, k: string) => getTrapType(t)!.params.find((p) => p.key === k);
  it("disarmable traps get Disarm chance (default 2, pits 0) and Sets off on failed disarm (default off)", () => {
    for (const t of ["pressurePlate", "tripwire", "areaTrigger", "glyph", "darts", "spikes", "gas", "axeBlade", "serratedDisc"]) {
      expect(keyOf(t, "disarmChance")).toMatchObject({ type: "int", min: 0, max: 6, default: 2 });
      expect(keyOf(t, "disarmSetsOff")).toMatchObject({ type: "bool", default: false });
    }
    expect(keyOf("pit", "disarmChance")?.default).toBe(0);
    expect(defaultProps(getTrapType("pit")!.params)).toMatchObject({ disarmChance: 0, disarmSetsOff: false });
  });
  it("doors, levers, timers, buttons and the like have neither", () => {
    for (const t of ["door", "lever", "timer", "receiver", "wallButton", "illusoryWall", "broadcast", "checkpoint"]) {
      expect(keyOf(t, "disarmChance"), t).toBeUndefined();
      expect(keyOf(t, "disarmSetsOff"), t).toBeUndefined();
    }
  });
});

describe("Blocks vision", () => {
  it("is an always-enabled bool defaulting to off, on decorations and Dropped furniture", () => {
    for (const params of [OBJECT_PARAMS.decoration, DROPPED_FURNITURE_PARAMS]) {
      expect(params.find((q) => q.key === "blocksVision")).toMatchObject({ type: "bool", label: "Blocks vision", default: false });
      expect(params.find((q) => q.key === "blocksVision")!.enabledWhen).toBeUndefined();
    }
    expect(defaultProps(OBJECT_PARAMS.decoration).blocksVision).toBe(false);
    expect(DEFAULT_DROPPED_FURNITURE.blocksVision).toBe(false);
  });
});

describe("falling block dropped furniture", () => {
  it("roll settings follow Dropped furniture: Roll energy needs a drop, the rest need energy too", () => {
    const params = getTrapType("fallingBlock")!.params;
    const at = params.findIndex((q) => q.key === "furniture");
    expect(params.slice(at + 1, at + 5).map((q) => q.key)).toEqual(["rollEnergy", "rollDirection", "rollSpeed", "rollDamage"]);
    expect(defaultProps(params)).toMatchObject({ rollEnergy: 0, rollDirection: "north", rollSpeed: 1, rollDamage: "" });
    const on = (key: string, props: Record<string, unknown>) => params.find((q) => q.key === key)!.enabledWhen!({ trapType: "fallingBlock", props });
    expect(on("rollEnergy", { furniture: null })).toBe(false);
    expect(on("rollEnergy", { furniture: {} })).toBe(true);
    for (const k of ["rollDirection", "rollSpeed", "rollDamage"]) {
      expect(on(k, { furniture: {}, rollEnergy: 0 })).toBe(false);
      expect(on(k, { furniture: null, rollEnergy: 5 })).toBe(false);
      expect(on(k, { furniture: {}, rollEnergy: 5 })).toBe(true);
    }
  });

  it("has a furniture param and no seal* params; the default is a blocking, indestructible Fallen block", () => {
    const params = getTrapType("fallingBlock")!.params;
    const keys = params.map((q) => q.key);
    for (const k of ["sealsPassage", "sealSprite", "sealName", "sealHp", "sealBlocks"]) expect(keys).not.toContain(k);
    expect(params.find((q) => q.key === "furniture")).toMatchObject({ type: "furniture", label: "Dropped furniture" });
    const d = defaultProps(params);
    expect(d.rearm).toBe("reset");
    expect(d.furniture).toMatchObject({ name: "Fallen block", type: "rubble", sprite: "", blocksMove: true, destructible: false });
    expect(d.furniture).toEqual(DEFAULT_DROPPED_FURNITURE);
    // A fresh copy per placement (the default itself is frozen).
    expect(d.furniture).not.toBe(DEFAULT_DROPPED_FURNITURE);
    expect(Object.isFrozen(DEFAULT_DROPPED_FURNITURE)).toBe(true);
  });

  it("DROPPED_FURNITURE_PARAMS: Name, then a decoration's fields with no sign-only or light fields and no sign type", () => {
    const keys = DROPPED_FURNITURE_PARAMS.map((q) => q.key);
    expect(keys[0]).toBe("name");
    const left = ["readOn", "repeat", "maxReads", "light", "lightColour", "lightBrightness", "lightRadius", "lightStartsOn"];
    for (const k of left) expect(keys).not.toContain(k);
    const deco = OBJECT_PARAMS.decoration.map((q) => q.key).filter((k) => !left.includes(k));
    expect(keys.slice(1)).toEqual(deco);
    const type = DROPPED_FURNITURE_PARAMS.find((q) => q.key === "type")!;
    expect(type.options).not.toContain("sign");
    expect(type.options).toContain("rubble");
    expect(DROPPED_FURNITURE_PARAMS.find((q) => q.key === "hp")!.enabledWhen!({ props: { destructible: true } })).toBe(true);
    expect(DROPPED_FURNITURE_PARAMS.find((q) => q.key === "hp")!.enabledWhen!({ props: {} })).toBe(false);
  });
});

describe("fixedFacing", () => {
  const ff = (ps: { key: string }[]) => ps.find((q) => q.key === "fixedFacing") as (typeof OBJECT_PARAMS.decoration)[number];
  const deco = (props: Record<string, unknown>): PlacedObject => ({ id: "d", kind: "decoration", x: 0, z: 0, props });

  it("defaults to false on decorations and on dropped furniture", () => {
    expect(ff(OBJECT_PARAMS.decoration).default).toBe(false);
    expect(ff(DROPPED_FURNITURE_PARAMS).default).toBe(false);
    expect(DEFAULT_DROPPED_FURNITURE.fixedFacing).toBe(false);
  });

  it("is enabled only for billboard display", () => {
    const on = ff(OBJECT_PARAMS.decoration).enabledWhen!;
    expect(on({ props: {} })).toBe(true);
    expect(on({ props: { display: "billboard" } })).toBe(true);
    expect(on({ props: { display: "wall" } })).toBe(false);
    expect(on({ props: { display: "floor" } })).toBe(false);
  });

  it("turns idle sway off", () => {
    expect(swayEnabled(deco({ sway: true }))).toBe(true);
    expect(swayEnabled(deco({ sway: true, fixedFacing: true }))).toBe(false);
  });
});

describe("dormant monsters", () => {
  it("monsters have a Dormant param (no / absent / inert, default no) right after Hostile", () => {
    const params = paramsFor("monster");
    const i = params.findIndex((p) => p.key === "dormant");
    expect(params[i - 1]!.key).toBe("hostile");
    expect(params[i]).toMatchObject({ type: "enum", options: ["no", "absent", "inert"], default: "no" });
    expect(defaultProps(params).dormant).toBe("no");
  });

  it("dormantOf reads absent and inert; anything else (missing, junk) is no", () => {
    const m = (dormant: unknown): PlacedObject => ({ id: "m", kind: "monster", x: 1, z: 1, props: dormant === undefined ? {} : { dormant } });
    expect(dormantOf(m("absent"))).toBe("absent");
    expect(dormantOf(m("inert"))).toBe("inert");
    for (const v of [undefined, "no", "yes", true, 1, null, "Absent"]) expect(dormantOf(m(v))).toBe("no");
  });

  it("the Release hidden monster trap is gone and listed as removed; the Illusory monster stays", () => {
    expect(TRAP_TYPES.some((t) => t.id === "releaseMonster")).toBe(false);
    expect(getTrapType("releaseMonster")).toBeUndefined();
    expect(REMOVED_TRAP_TYPES.has("releaseMonster")).toBe(true);
    expect(getTrapType("illusionMonster")).toBeDefined();
  });

  it("the Flood / sand fill trap is gone and listed as removed; the Water source stays", () => {
    expect(TRAP_TYPES.some((t) => t.id === "flood")).toBe(false);
    expect(getTrapType("flood")).toBeUndefined();
    expect(REMOVED_TRAP_TYPES.has("flood")).toBe(true);
    expect(getTrapType("fluidSource")).toBeDefined();
  });
});

describe("sea", () => {
  it("is a cell effect with its own icon, on and hidden by default, with its fluid, height, speed and dice", () => {
    const t = getTrapType("sea")!;
    expect(t).toMatchObject({ label: "Sea", category: "effect", footprint: "cell", icon: "≈" });
    expect(TRAP_TYPES.filter((k) => k.icon === "≈")).toHaveLength(1);
    expect(CP437_CHARS).toContain("≈");
    expect(defaultProps(t.params)).toMatchObject({ fluid: "water", height: 0, levelsPerTurn: 7, drowns: "1d6", startsOpen: true, hidden: true, startsEnabled: true });
    expect(t.params.find((p) => p.key === "height")).toMatchObject({ type: "int", min: -10, max: 14 });
    expect(t.params.find((p) => p.key === "levelsPerTurn")).toMatchObject({ type: "int", min: 0, max: 70 });
  });
});

describe("logic gates", () => {
  it("AND, OR and NOT exist as cell triggers with on/off events, only Delay and Pulse turns, and no sprite", () => {
    for (const [id, icon] of [["gateAnd", "&"], ["gateOr", "+"], ["gateNot", "¬"]] as const) {
      const t = getTrapType(id)!;
      expect(t, id).toMatchObject({ category: "trigger", footprint: "cell", icon, events: ["on", "off"] });
      expect(CP437_CHARS, id).toContain(icon); // the DOS VGA editor font and the ASCII glyph pack can draw it
      expect(t.description, id).toBeTruthy();
      expect(t.params.map((p) => p.key), id).toEqual(["delay", "pulseTurns"]);
      expect(t.params.find((p) => p.key === "delay"), id).toMatchObject({ type: "int", min: 0, max: 999, default: 0 });
      expect(t.params.find((p) => p.key === "pulseTurns"), id).toMatchObject({ type: "int", min: 0, max: 999, default: 1 });
      expect(t.params.some((p) => p.type === "sprite"), id).toBe(false);
      expect(displayOf(trap(id, { display: "billboard" })), id).toBe("floor");
    }
  });
});

describe("tint params", () => {
  const tintKeys = (params: { key: string }[]) => params.map((p) => p.key).filter((k) => k === "tint" || k === "tintStrength");

  it("billboard kinds and trap types have an optional colour tint and a 0..1 strength", () => {
    const sets = [
      ...(["monster", "item", "decoration", "playerStart", "loot", "stairs"] as const).map((k) => [k, OBJECT_PARAMS[k]] as const),
      ...(["axeBlade", "tripwire", "checkpoint", "rotatingPuzzle", "illusionMonster"] as const).map((id) => [id, getTrapType(id)!.params] as const),
    ];
    for (const [name, params] of sets) {
      expect(tintKeys(params), name).toEqual(["tint", "tintStrength"]);
      expect(params.find((p) => p.key === "tint"), name).toMatchObject({ type: "color", optional: true, default: "" });
      expect(params.find((p) => p.key === "tintStrength"), name).toMatchObject({ type: "float", min: 0, max: 1, default: 1 });
      const d = defaultProps(params);
      expect(d.tint, name).toBe(""); // never white: the palette recolour pass would touch it
      expect(d.tintStrength, name).toBe(1);
    }
  });

  it("a pressure plate has up and pressed tints instead of the general ones", () => {
    const params = getTrapType("pressurePlate")!.params;
    expect(tintKeys(params)).toEqual([]);
    for (const key of ["tintUp", "tintDown"]) expect(params.find((p) => p.key === key)).toMatchObject({ type: "color", optional: true, default: "" });
    for (const key of ["tintUpStrength", "tintDownStrength"]) expect(params.find((p) => p.key === key)).toMatchObject({ type: "float", min: 0, max: 1, step: 0.05, default: 1 });
    expect(defaultProps(params)).toMatchObject({ tintUp: "", tintUpStrength: 1, tintDown: "", tintDownStrength: 1 });
    expect(params.findIndex((p) => p.key === "tintUp")).toBeLessThan(params.findIndex((p) => p.key === "tintDown"));
    expect(getTrapType("tripwire")!.params.some((p) => p.key === "tintUp")).toBe(false);
  });

  it("doors, logic gates and the illusory wall have none", () => {
    for (const id of ["door", "illusoryWall", "gateAnd", "gateOr", "gateNot"]) expect(tintKeys(getTrapType(id)!.params), id).toEqual([]);
  });

  it("no other colour param is optional (the tripwire's line colour keeps its default)", () => {
    for (const t of TRAP_TYPES) for (const p of t.params) if (p.type === "color" && p.key !== "tint" && p.key !== "tintUp" && p.key !== "tintDown") expect(p.optional, `${t.id}.${p.key}`).toBeUndefined();
    expect(getTrapType("tripwire")!.params.find((p) => p.key === "lineColor")!.default).not.toBe("");
  });

  it("is never disabled by Display as: it tints billboards and decals alike", () => {
    const kinds = ["monster", "item", "decoration", "playerStart", "loot", "stairs"] as const;
    const sets = [
      ...kinds.map((k) => [k, OBJECT_PARAMS[k]] as const),
      ...TRAP_TYPES.filter((t) => !["door", "illusoryWall", "gateAnd", "gateOr", "gateNot"].includes(t.id)).map((t) => [t.id, t.params] as const),
    ];
    for (const [name, params] of sets) {
      for (const key of ["tint", "tintStrength"]) {
        const p = params.find((q: { key: string }) => q.key === key);
        if (p) expect(p.enabledWhen, `${name}.${key}`).toBeUndefined();
      }
    }
    expect(tintKeys(OBJECT_PARAMS.decoration)).toEqual(["tint", "tintStrength"]);
    expect(tintKeys(getTrapType("lever")!.params)).toEqual(["tint", "tintStrength"]); // a wall decal by default
    expect(tintKeys(getTrapType("pressurePlate")!.params)).toEqual([]);
    for (const p of getTrapType("pressurePlate")!.params) if (p.key.startsWith("tint")) expect(p.enabledWhen, p.key).toBeUndefined();
    expect(TINT_HELP).not.toMatch(/decal/i);
  });
});

describe("water pressure plate params", () => {
  const who = (id: string) => getTrapType(id)!.params.find((p) => p.key === "who")!;
  const param = (key: string) => getTrapType("pressurePlate")!.params.find((p) => p.key === key)!;

  it("only the plate's Triggered by offers water", () => {
    expect(who("pressurePlate").options).toEqual([...TRIGGER_WHO, "water"]);
    expect(PLATE_WHO).toContain("water");
    for (const id of ["tripwire", "wallButton", "lever", "areaTrigger"]) expect(who(id).options).not.toContain("water");
    expect(who("pressurePlate").default).toBe("any");
  });

  it("Water level (1 to 28, default 7) and Fluid (any) exist", () => {
    expect(param("waterLevel")).toMatchObject({ type: "int", min: 1, max: 28, default: 7 });
    expect(param("waterFluid")).toMatchObject({ type: "fluid", default: "any", anyOption: true });
    expect(defaultProps(getTrapType("pressurePlate")!.params)).toMatchObject({ who: "any", waterLevel: 7, waterFluid: "any" });
  });

  it("both are enabled only when Triggered by is water", () => {
    for (const key of ["waterLevel", "waterFluid"]) {
      const on = param(key).enabledWhen!;
      expect(on(trap("pressurePlate", { who: "water" }))).toBe(true);
      for (const w of ["player", "monster", "furniture", "any"]) expect(on(trap("pressurePlate", { who: w }))).toBe(false);
      expect(on(trap("pressurePlate", {}))).toBe(false);
    }
  });
});

describe("warding glyph", () => {
  it("is an always-visible area effect with a pale blue floor glyph by default", () => {
    const t = getTrapType("ward")!;
    expect(t).toMatchObject({ category: "effect", footprint: "area", label: "Warding glyph" });
    expect(t.target).toBeUndefined();
    expect(defaultProps(t.params)).toMatchObject({ sprite: WARD_SPRITE, display: "floor", tint: WARD_TINT, tintStrength: 1, startsEnabled: true, magical: false });
    for (const key of ["hidden", "disarmChance", "rearm"]) expect(t.params.some((p) => p.key === key), key).toBe(false);
  });
  it("the sprite default changes only for the ward", () => {
    expect(defaultProps(getTrapType("alarm")!.params).sprite).toBe("");
    expect(defaultProps(getTrapType("alarm")!.params).tint).toBe("");
  });
  it("monsters have Ignores wards, off by default", () => {
    expect(OBJECT_PARAMS.monster.find((p) => p.key === "ignoresWards")).toMatchObject({ type: "bool", default: false });
    expect(defaultProps(OBJECT_PARAMS.monster).ignoresWards).toBe(false);
  });
});

describe("gas trap (gas clouds)", () => {
  it("is one cell with Cloud size and Fades over, and no Lingers", () => {
    const t = getTrapType("gas")!;
    expect(t).toMatchObject({ footprint: "cell", target: "cell" });
    expect(t.params.some((p) => p.key === "lingerTurns")).toBe(false);
    expect(t.params.find((p) => p.key === "cloudSize")).toMatchObject({ type: "int", min: 1, max: 49, default: 9 });
    expect(t.params.find((p) => p.key === "fadeTurns")).toMatchObject({ type: "int", min: 1, max: 99, default: 6 });
    const keys = t.params.map((p) => p.key);
    expect(keys.indexOf("cloudSize")).toBe(keys.indexOf("lethal") + 1);
    expect(keys.indexOf("fadeTurns")).toBe(keys.indexOf("cloudSize") + 1);
    expect(defaultProps(t.params)).toMatchObject({ gas: "poison", lethal: false, cloudSize: 9, fadeTurns: 6, damage: "2d6" });
  });
});

describe("damage types", () => {
  const VARIANTS: [string, string, [string, string | null][]][] = [
    ["gas", "gas", [["poison", "poison"], ["acid", "acid"], ["sleep", null], ["mist (harmless)", null]]],
    ["statueProjectile", "projectile", [["fireball", "fire"], ["frost", "cold"], ["lightning", "lightning"], ["acid spit", "acid"], ["arrow", "piercing"]]],
    ["glyph", "glyph", [["fireball", "fire"], ["lightning", "lightning"], ["sleep", null], ["paralysis", null], ["fear", null], ["teleport", null]]],
  ];

  it("a damaging variant edit also writes its damage type", () => {
    for (const [trapType, key, rows] of VARIANTS) {
      // Every option is in the table above, so a new variant can't be forgotten.
      expect(getTrapType(trapType)!.params.find((p) => p.key === key)!.options!.slice().sort()).toEqual(rows.map(([v]) => v).sort());
      for (const [value, type] of rows) {
        expect(variantDamageType(trapType, key, value), `${trapType} ${value}`).toBe(type);
        expect(paramEdit(trapType, key, value)).toEqual(type ? { [key]: value, damageType: type } : { [key]: value });
      }
      // The variant key belongs to one trap type (the multi-select Inspector relies on it).
      expect(TRAP_TYPES.filter((t) => t.params.some((p) => p.key === key)).map((t) => t.id)).toEqual([trapType]);
    }
    expect(variantDamageType("gas", "damage", "acid")).toBeNull();
    expect(variantDamageType("needle", "gas", "acid")).toBeNull();
    expect(variantDamageType("__proto__", "gas", "acid")).toBeNull();
    expect(variantDamageType("gas", "gas", "constructor")).toBeNull();
  });

  it("trapDamageType: the saved type, else the trap type's default, else piercing", () => {
    const of = (trapType: string, damageType?: unknown) => trapDamageType({ trapType, props: damageType === undefined ? {} : { damageType } });
    expect(of("gas", "acid")).toBe("acid");
    expect(of("gas", " Cold ")).toBe("cold");
    expect(of("gas", "drowning")).toBe("drowning");
    expect(of("gas", "water")).toBe("poison");
    expect(of("gas")).toBe("poison");
    expect(of("fallingBlock", 5)).toBe("bludgeoning");
    expect(of("nope")).toBe("piercing");
  });

  it("monsters and the player start have a slashing Damage type after Damage, without drowning", () => {
    for (const params of [OBJECT_PARAMS.monster, OBJECT_PARAMS.playerStart]) {
      const i = params.findIndex((p) => p.key === "damageType");
      expect(params[i - 1]!.key).toBe("damage");
      expect(params[i]).toMatchObject({ label: "Damage type", type: "enum", default: "slashing" });
      expect(params[i]!.options).not.toContain("drowning");
    }
    expect(partyStatsOf({ damageType: "fire" }).damageType).toBe("fire");
    expect(partyStatsOf({ damageType: "water" }).damageType).toBe("slashing");
  });
});

describe("damage types in the pickers and the debugger", () => {
  const picker = paramsFor("trap", "gas").find((p) => p.key === "damageType")!;
  const values = (v: unknown) => enumOptions(picker, v).map((o) => o.value);

  it("shows a saved type the picker doesn't offer first, and leaves other enums alone", () => {
    expect(values("acid")).toEqual(picker.options);
    expect(values(undefined)).toEqual(picker.options);
    expect(enumOptions(picker, "drowning")[0]).toEqual({ value: "drowning", label: "drowning" });
    expect(enumOptions(picker, "water")[0]).toEqual({ value: "water", label: "water (unknown, plays as poison)" });
    const gas = paramsFor("trap", "gas").find((p) => p.key === "gas")!;
    expect(enumOptions(gas, "nonsense").map((o) => o.value)).toEqual(gas.options);
  });

  it("saves and reverts a variant together with the damage type it set", () => {
    expect(paramRowKeys("gas", "gas", ["gas", "damageType"])).toEqual(["gas", "damageType"]);
    expect(paramRowKeys("gas", "gas", ["gas"])).toEqual(["gas"]);
    expect(paramRowKeys("gas", "damageType", ["gas", "damageType"])).toEqual(["damageType"]);
    expect(paramRowKeys("gas", "damage", ["damage", "damageType"])).toEqual(["damage"]);
    expect(paramRowKeys(undefined, "gas", ["gas", "damageType"])).toEqual(["gas"]);
  });
});
