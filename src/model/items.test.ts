import { describe, expect, it } from "vitest";
import { coinSprite } from "./coins";
import { cleanItemLook, itemLookOf, mergeItems, normaliseItem, normaliseThrown, normaliseUse, placedItemGold } from "./items";

describe("coinSprite", () => {
  it("picks the pile by gp thresholds 0 / 30 / 80 / 250 / 600", () => {
    const at = (gp: number) => coinSprite(gp);
    expect([1, 29].map(at)).toEqual(["items/0010 gold coin", "items/0010 gold coin"]);
    expect([30, 79].map(at)).toEqual(["items/0030 few gold coins", "items/0030 few gold coins"]);
    expect([80, 249].map(at)).toEqual(["items/0080 some gold coins", "items/0080 some gold coins"]);
    expect([250, 599].map(at)).toEqual(["items/0250 lots of gold coins", "items/0250 lots of gold coins"]);
    expect([600, 10000].map(at)).toEqual(["items/0600 pile of gold coins", "items/0600 pile of gold coins"]);
  });
});

describe("normaliseItem use", () => {
  const base = { id: "i", name: "Potion", kind: "consumable" as const };

  it("keeps a valid use", () => {
    expect(normaliseItem({ ...base, use: { heal: 3, text: "Gulp." } }).use).toEqual({ heal: 3, text: "Gulp." });
  });

  it("clamps heal to 1..99 (rounded), trims and caps text, and drops bad parts", () => {
    expect(normaliseItem({ ...base, use: { heal: 250 } }).use).toEqual({ heal: 99 });
    expect(normaliseItem({ ...base, use: { heal: 2.6 } }).use).toEqual({ heal: 3 });
    expect(normaliseItem({ ...base, use: { heal: 0, text: "  Hm.  " } }).use).toEqual({ text: "Hm." });
    expect(normaliseItem({ ...base, use: { heal: "2", text: 5 } as never }).use).toBeUndefined();
    expect(normaliseItem({ ...base, use: { text: "x".repeat(300) } }).use!.text).toHaveLength(200);
  });

  it("drops an empty or non-object use", () => {
    expect(normaliseItem({ ...base, use: {} }).use).toBeUndefined();
    expect(normaliseItem({ ...base, use: { heal: 0, text: "   " } })).not.toHaveProperty("use");
    expect(normaliseItem({ ...base, use: "heal" as never })).not.toHaveProperty("use");
    expect(normaliseItem({ ...base, use: [2] as never })).not.toHaveProperty("use");
  });

  it("keeps detectMagic only when true, and a detect-only use isn't dropped as empty", () => {
    expect(normaliseItem({ ...base, use: { detectMagic: true } }).use).toEqual({ detectMagic: true });
    expect(normaliseItem({ ...base, use: { heal: 2, detectMagic: true } }).use).toEqual({ heal: 2, detectMagic: true });
    expect(normaliseItem({ ...base, use: { heal: 2, detectMagic: false } }).use).toEqual({ heal: 2 });
    expect(normaliseItem({ ...base, use: { detectMagic: false } })).not.toHaveProperty("use");
    expect(normaliseItem({ ...base, use: { detectMagic: "yes" } as never })).not.toHaveProperty("use");
    expect(normaliseItem({ ...base, use: { detectMagic: 1 } as never })).not.toHaveProperty("use");
  });

});

describe("normaliseItem quality and article", () => {
  const base = { id: "i", name: "Vase" };

  it("keeps variableQuality only when it is true", () => {
    expect(normaliseItem({ ...base, variableQuality: true }).variableQuality).toBe(true);
    expect(normaliseItem({ ...base, variableQuality: false })).not.toHaveProperty("variableQuality");
    expect(normaliseItem({ ...base, variableQuality: "yes" as never })).not.toHaveProperty("variableQuality");
    expect(normaliseItem({ ...base, variableQuality: 1 as never })).not.toHaveProperty("variableQuality");
  });

  it("trims and caps the article, keeps \"\" and drops non-strings", () => {
    expect(normaliseItem({ ...base, article: "  some  " }).article).toBe("some");
    expect(normaliseItem({ ...base, article: "x".repeat(40) }).article).toHaveLength(20);
    expect(normaliseItem({ ...base, article: "" }).article).toBe("");
    expect(normaliseItem({ ...base, article: 3 as never })).not.toHaveProperty("article");
    expect(normaliseItem(base)).not.toHaveProperty("article");
  });
});

describe("placedItemGold", () => {
  it("is a whole number 1..100000, default 10", () => {
    expect(placedItemGold({})).toBe(10);
    expect(placedItemGold({ gold: "50" })).toBe(10);
    expect(placedItemGold({ gold: 0 })).toBe(1);
    expect(placedItemGold({ gold: 12.4 })).toBe(12);
    expect(placedItemGold({ gold: 1e9 })).toBe(100000);
  });
});

describe("normaliseUse empty", () => {
  it("keeps and trims empty, drops a blank or non-string one", () => {
    expect(normaliseUse({ heal: 2, empty: "  item_x  " })).toEqual({ heal: 2, empty: "item_x" });
    expect(normaliseUse({ heal: 2, empty: "   " })).toEqual({ heal: 2 });
    expect(normaliseUse({ heal: 2, empty: 5 })).toEqual({ heal: 2 });
  });
  it("keeps a use that holds only empty, and still drops an empty one", () => {
    expect(normaliseUse({ empty: "item_x" })).toEqual({ empty: "item_x" });
    expect(normaliseUse({ empty: "" })).toBeUndefined();
  });
});

describe("normaliseThrown", () => {
  it("keeps poison and charm", () => {
    expect(normaliseThrown({ effect: "poison" })).toEqual({ effect: "poison" });
    expect(normaliseThrown({ effect: "charm", text: "  Splash!  " })).toEqual({ effect: "charm", text: "Splash!" });
  });

  it("drops unknown effects and non-objects", () => {
    for (const v of [{ effect: "fire" }, { effect: "Poison" }, {}, null, undefined, "poison", 3, [{ effect: "poison" }]]) expect(normaliseThrown(v)).toBeUndefined();
  });

  it("trims the text to 200 characters and drops a blank one", () => {
    expect(normaliseThrown({ effect: "poison", text: "   " })).toEqual({ effect: "poison" });
    expect(normaliseThrown({ effect: "poison", text: 5 })).toEqual({ effect: "poison" });
    expect(normaliseThrown({ effect: "poison", text: "x".repeat(300) })!.text).toHaveLength(200);
  });

  it("normaliseItem keeps valid gear and drops bad gear", () => {
    expect(normaliseItem({ id: "g", gear: { slot: "weapon", damageType: "fire", attackBonus: 2 } }).gear).toEqual({ slot: "weapon", damageType: "fire", attackBonus: 2 });
    expect(normaliseItem({ id: "g", gear: { slot: "nope" } as never })).not.toHaveProperty("gear");
    expect(normaliseItem({ id: "g" })).not.toHaveProperty("gear");
  });

  it("normaliseItem keeps thrown, drops a bad one, and keeps a use holding only empty", () => {
    expect(normaliseItem({ id: "p", kind: "consumable", thrown: { effect: "charm" }, use: { empty: "item_e" } })).toMatchObject({ thrown: { effect: "charm" }, use: { empty: "item_e" } });
    expect(normaliseItem({ id: "p", thrown: { effect: "nope" } as never })).not.toHaveProperty("thrown");
    expect(normaliseItem({ id: "p" })).not.toHaveProperty("thrown");
  });
});

describe("item look", () => {
  const base = { id: "i", name: "Sword", kind: "treasure" as const };
  const glow = { id: "fx1", type: "glow", enabled: true, params: {} };

  it("normaliseItem keeps a good tint, strength and effect stack", () => {
    const it = normaliseItem({ ...base, tint: "#FF0000", tintStrength: 0.5, effects: [glow] as never });
    expect(it.tint).toBe("#ff0000");
    expect(it.tintStrength).toBe(0.5);
    expect(it.effects).toHaveLength(1);
    expect(it.effects![0]).toMatchObject({ id: "fx1", type: "glow", enabled: true });
  });

  it("drops white, strength 0, malformed hex, unknown effect types; omits strength 1 and empty stacks", () => {
    for (const bad of [{ tint: "#ffffff" }, { tint: "#ff0000", tintStrength: 0 }, { tint: "red" }, { tint: "#f00" }, { tintStrength: 0.5 }]) {
      const it = normaliseItem({ ...base, ...bad } as never);
      expect(it).not.toHaveProperty("tint");
      expect(it).not.toHaveProperty("tintStrength");
    }
    expect(normaliseItem({ ...base, tint: "#ff0000", tintStrength: 1 })).not.toHaveProperty("tintStrength");
    expect(normaliseItem({ ...base, tint: "#ff0000", tintStrength: 7 })).not.toHaveProperty("tintStrength");
    expect(normaliseItem({ ...base, effects: [{ type: "explode" }] as never })).not.toHaveProperty("effects");
    expect(normaliseItem({ ...base, effects: [] })).not.toHaveProperty("effects");
    expect(normaliseItem({ ...base, effects: "glow" as never })).not.toHaveProperty("effects");
  });

  it("caps the stack at 8 effects", () => {
    const many = Array.from({ length: 12 }, () => ({ type: "flicker" }));
    expect(normaliseItem({ ...base, effects: many as never }).effects).toHaveLength(8);
  });

  it("cleanItemLook and itemLookOf return only what changes something", () => {
    expect(cleanItemLook(null)).toEqual({});
    expect(cleanItemLook([])).toEqual({});
    expect(cleanItemLook({ tint: "#00FF00", tintStrength: 0.25, other: 1 })).toEqual({ tint: "#00ff00", tintStrength: 0.25 });
    expect(itemLookOf({ tint: "nope" })).toEqual({});
    expect(Object.keys(itemLookOf(undefined))).toEqual([]);
  });
});

describe("mergeItems", () => {
  it("adds cleaned definitions, skipping known and repeated ids, without mutating", () => {
    const old = [normaliseItem({ id: "a", name: "Old" })];
    const before = structuredClone(old);
    const out = mergeItems(old, [
      { id: "a", name: "New", sprite: "", kind: "junk", valueTier: 0, slots: 1 },
      { id: "b", name: "Vial", sprite: "", kind: "consumable", valueTier: 1, slots: 99, use: { heal: 500 } },
      { id: "b", name: "Again", sprite: "", kind: "junk", valueTier: 0, slots: 1 },
    ]);
    expect(out.map((i) => [i.id, i.name])).toEqual([["a", "Old"], ["b", "Vial"]]);
    expect(out[1]).toMatchObject({ slots: 4, use: { heal: 99 } });
    expect(old).toEqual(before);
    expect(out).not.toBe(old);
  });
});
