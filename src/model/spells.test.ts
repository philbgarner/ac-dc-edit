import { describe, expect, it } from "vitest";
import { castText, chargesLeft, normaliseSpell, spellDamageType, spellDice, spellRange } from "./spells";
import { normaliseItem, withHostItems } from "./items";
import { gearTotals, normaliseGear } from "./gear";
import type { ItemDef } from "./types";

describe("normaliseSpell", () => {
  it("drops what isn't a spell", () => {
    for (const raw of [undefined, null, [], "damage", {}, { effect: "wish" }]) expect(normaliseSpell(raw)).toBeUndefined();
  });
  it("keeps a full spell, cleaned and clamped", () => {
    expect(normaliseSpell({ effect: "damage", name: " fire bolt ", dice: " 2d6 ", damageType: "fire", range: 40, radius: 1.2, charges: 500, text: " Whoosh " }))
      .toEqual({ effect: "damage", name: "fire bolt", dice: "2d6", damageType: "fire", range: 12, radius: 1, charges: 99, text: "Whoosh" });
  });
  it("drops bad values, defaults and fields the effect doesn't use", () => {
    expect(normaliseSpell({ effect: "damage", dice: "lots", damageType: "love", radius: 0, charges: 1, range: "far" })).toEqual({ effect: "damage" });
    expect(normaliseSpell({ effect: "heal", dice: "2d4", damageType: "fire", range: 3, radius: 2 })).toEqual({ effect: "heal", dice: "2d4" });
    expect(normaliseSpell({ effect: "charm", dice: "2d4", range: 3 })).toEqual({ effect: "charm", range: 3 });
    expect(normaliseSpell({ effect: "detectMagic", radius: 0 })).toEqual({ effect: "detectMagic", radius: 0 });
  });
  it("is kept by normaliseItem, and is stable", () => {
    const item = normaliseItem({ id: "a", name: "wand", spell: { effect: "poison", charges: 3 } });
    expect(item.spell).toEqual({ effect: "poison", charges: 3 });
    expect(JSON.stringify(normaliseItem(item))).toBe(JSON.stringify(item));
  });
});

it("fills in the defaults", () => {
  expect([spellDice({ effect: "damage" }), spellDice({ effect: "poison" }), spellDice({ effect: "heal" }), spellDice({ effect: "charm" })]).toEqual(["1d6", "1d4", "1d6", ""]);
  expect(spellRange({})).toBe(6);
  expect(spellDamageType({ effect: "damage" })).toBe("magic");
  expect(spellDamageType({ effect: "poison", damageType: "fire" })).toBe("poison");
  expect(chargesLeft({}, { charges: 4 })).toBe(4);
  expect(chargesLeft({ charges: 0 }, { charges: 4 })).toBe(0);
  expect(castText({ effect: "damage", name: "fire bolt" }, "staff")).toBe("You cast fire bolt from the staff.");
  expect(castText({ effect: "damage" }, "staff")).toBe("You call on the magic of the staff.");
});

describe("weapon dice", () => {
  it("are kept on weapons, when readable", () => {
    expect(normaliseGear({ slot: "weapon", damage: " 1d8+1 " })).toEqual({ slot: "weapon", damage: "1d8+1" });
    expect(normaliseGear({ slot: "weapon", damage: "sharp" })).toEqual({ slot: "weapon" });
    expect(normaliseGear({ slot: "worn", damage: "1d8" })).toEqual({ slot: "worn" });
  });
  it("count only while wielded", () => {
    const defs = new Map<string, ItemDef>([["axe", normaliseItem({ id: "axe", name: "axe", gear: { slot: "weapon", damage: "1d8" } })]]);
    const axe = { uid: "1", defId: "axe", kind: "treasure" };
    expect(gearTotals([{ ...axe, equipped: true }], defs, "slashing").damage).toBe("1d8");
    expect(gearTotals([axe], defs, "slashing")).not.toHaveProperty("damage");
  });
});

describe("withHostItems", () => {
  const base = [normaliseItem({ id: "a", name: "vase" }), normaliseItem({ id: "b", name: "key" })];
  it("adds items and replaces those with the same id, in place", () => {
    const out = withHostItems(base, [{ id: "c", name: "staff" }, { id: "a", name: "urn" }]);
    expect(out.map((i) => i.name)).toEqual(["urn", "key", "staff"]);
    expect(withHostItems(base, undefined)).toEqual(base);
  });
  it("throws readable errors", () => {
    expect(() => withHostItems(base, {})).toThrow(/items must be a list/);
    expect(() => withHostItems(base, [{ id: "c" }])).toThrow(/needs an id and a name/);
    expect(() => withHostItems(base, [{ id: "c", name: "x" }, { id: "c", name: "y" }])).toThrow(/"c" twice/);
  });
});
