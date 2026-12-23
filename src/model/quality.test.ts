import { describe, expect, it } from "vitest";
import {
  applyAtlasThrown, atlasArticle, atlasCatalogue, ATLAS_EMPTY_BOTTLE, ATLAS_THROW, healingPotionEmpty, autoArticle, itemDisplayName, ITEM_FRAME_NAMES, parseItemFrame, QUALITIES, qualityById, qualityValue,
  qualityWeights, rollQuality, valueTierOf,
} from "./quality";
import { TIER_VALUES, type ValueTier } from "./items";

/** The item and tile art is not in the repository; these tests need its frame names. */
const noArt = ITEM_FRAME_NAMES.length === 0;

const q = (id: string) => qualityById(id)!;

describe("qualityWeights", () => {
  it("every row sums to 100 and has six weights", () => {
    for (let d = 1; d <= 10; d++) {
      const w = qualityWeights(d);
      expect(w).toHaveLength(QUALITIES.length);
      expect(w.reduce((a, b) => a + b, 0)).toBe(100);
    }
  });

  it("depth 1 is at least 90% ordinary, and masterful is 0 at depths 1-3", () => {
    expect(qualityWeights(1)[0]).toBeGreaterThanOrEqual(90);
    for (const d of [1, 2, 3]) expect(qualityWeights(d)[5]).toBe(0);
    expect(qualityWeights(4)[5]).toBe(1);
    expect(qualityWeights(8)).toEqual([18, 19, 18, 17, 15, 13]);
  });

  it("clamps bad depths to 1 and deep ones to the depth-8 row", () => {
    expect(qualityWeights(0)).toEqual(qualityWeights(1));
    expect(qualityWeights(-3)).toEqual(qualityWeights(1));
    expect(qualityWeights(NaN)).toEqual(qualityWeights(1));
    expect(qualityWeights(2.5)).toEqual(qualityWeights(1));
    expect(qualityWeights(50)).toEqual(qualityWeights(8));
  });

  it("returns a copy", () => {
    qualityWeights(1)[0] = 0;
    expect(qualityWeights(1)[0]).toBe(90);
  });
});

describe("rollQuality", () => {
  it("draws once and picks by cumulative weight at depth 1", () => {
    const at = (r: number) => { let n = 0; const id = rollQuality(1, () => (n++, r)).id; expect(n).toBe(1); return id; };
    expect(at(0)).toBe("ordinary");
    expect(at(0.8999)).toBe("ordinary");
    expect(at(0.9)).toBe("wellCrafted");
    expect(at(0.9799)).toBe("wellCrafted");
    expect(at(0.98)).toBe("finelyCrafted");
    expect(at(0.9999)).toBe("finelyCrafted");
  });

  it("never picks a zero-weight quality, even for a draw of 1", () => {
    expect(rollQuality(1, () => 1).id).toBe("finelyCrafted");
    expect(rollQuality(8, () => 0.9999).id).toBe("masterful");
  });
});

describe("qualityValue / valueTierOf", () => {
  it("is round(base × multiplier + bonus)", () => {
    expect(qualityValue(30, q("masterful"))).toBe(90);
    expect(qualityValue(30, q("wellCrafted"))).toBe(36);
    expect(qualityValue(0, q("superior"))).toBe(10);
    expect(qualityValue(30, q("ordinary"))).toBe(30);
  });

  it("maps each tier's own value back to it, with the boundaries", () => {
    for (const t of [0, 1, 2, 3, 4, 5] as ValueTier[]) expect(valueTierOf(TIER_VALUES[t])).toBe(t);
    expect([2, 3, 14, 15, 59, 60, 299, 300, 1499, 1500].map(valueTierOf)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4, 5]);
  });
});

describe("names and articles", () => {
  it("autoArticle picks an before a vowel letter", () => {
    expect(autoArticle("ceramic")).toBe("a");
    expect(autoArticle("exceptional")).toBe("an");
    expect(autoArticle("Arcane")).toBe("an");
  });

  it("a custom plain a/an follows the quality word; other custom articles are kept", () => {
    expect(itemDisplayName({ baseName: "ancient vase", article: "an", quality: "superior" })).toBe("a superior *ancient vase*");
    expect(itemDisplayName({ baseName: "vase", article: "a", quality: "exceptional" })).toBe("an exceptional ≡vase≡");
    expect(itemDisplayName({ baseName: "boots", article: "a pair of", quality: "exceptional" })).toBe("a pair of exceptional ≡boots≡");
  });

  it("itemDisplayName wraps only the name in the quality symbol", () => {
    expect(itemDisplayName({ baseName: "ceramic vase" })).toBe("a ceramic vase");
    expect(itemDisplayName({ baseName: "ceramic vase", quality: "masterful" })).toBe("a masterful ☼ceramic vase☼");
    expect(itemDisplayName({ baseName: "ceramic vase", quality: "exceptional" })).toBe("an exceptional ≡ceramic vase≡");
    expect(itemDisplayName({ baseName: "ceramic vase", quality: "wellCrafted" })).toBe("a well-crafted -ceramic vase-");
    expect(itemDisplayName({ baseName: "ceramic vase", quality: "ordinary" })).toBe("a ceramic vase");
    expect(itemDisplayName({ baseName: "arcane scroll" })).toBe("an arcane scroll");
    expect(itemDisplayName({ baseName: "gold bars", article: "" })).toBe("gold bars");
    expect(itemDisplayName({ baseName: "gold boots", article: "a pair of" })).toBe("a pair of gold boots");
    expect(itemDisplayName({ baseName: "gold bars", article: "", quality: "superior" })).toBe("superior *gold bars*");
  });
});

describe("parseItemFrame", () => {
  it("reads the gp prefix, {v} and the name", () => {
    expect(parseItemFrame("items/0030 {v} ceramic vase")).toEqual({ sprite: "items/0030 {v} ceramic vase", value: 30, variableQuality: true, baseName: "ceramic vase" });
    expect(parseItemFrame("items/0250 arcane scroll")).toEqual({ sprite: "items/0250 arcane scroll", value: 250, variableQuality: false, baseName: "arcane scroll" });
  });

  it("ignores light-band variants and other names", () => {
    expect(parseItemFrame("items/light1/0030 {v} ceramic vase")).toBeNull();
    expect(parseItemFrame("items/foo")).toBeNull();
    expect(parseItemFrame("tiles/0030 vase")).toBeNull();
  });
});

describe("atlasArticle", () => {
  it("gives no article to plural and mass head nouns", () => {
    expect(atlasArticle("gold bars")).toBe("");
    expect(atlasArticle("workshop notes")).toBe("");
    expect(atlasArticle("steel plate armor")).toBe("");
    expect(atlasArticle("merchant attire")).toBe("");
    expect(atlasArticle("lots of gold coins")).toBe("");
    expect(atlasArticle("ceramic vase")).toBeUndefined();
    expect(atlasArticle("glass")).toBeUndefined();
    expect(atlasArticle("bag of ancient coins")).toBeUndefined();
  });
});

describe("atlasCatalogue (items.json)", () => {
  const cat = atlasCatalogue(ITEM_FRAME_NAMES);
  const named = (n: string) => cat.filter((i) => i.name === n);

  it.skipIf(noArt)("has one entry per frame with unique ids", () => {
    // 169 frames minus the 5 coin frames (coin piles and coin slots, not catalogue items).
    expect(cat).toHaveLength(164);
    expect(cat.filter((i) => i.variableQuality)).toHaveLength(56);
    expect(new Set(cat.map((i) => i.id)).size).toBe(164);
    expect(new Set(cat.map((i) => i.sprite)).size).toBe(164);
    expect(cat.some((i) => i.sprite === "items/0600 pile of gold coins")).toBe(false);
    expect(cat.some((i) => i.sprite === "items/1800 bag of ancient coins")).toBe(true);
  });

  it.skipIf(noArt)("builds ids, values and tiers from the frame names", () => {
    const [vase] = named("ceramic vase");
    expect(vase).toEqual({ id: "item_0030_ceramic_vase", name: "ceramic vase", sprite: "items/0030 {v} ceramic vase", kind: "treasure", valueTier: 2, slots: 1, value: 30, variableQuality: true });
    expect(vase).not.toHaveProperty("article");
    expect(named("gold staff").map((i) => i.value)).toEqual([950, 1600]);
  });

  it.skipIf(noArt)("picks kinds and articles", () => {
    expect(named("gold key")[0]!.kind).toBe("key");
    expect(named("large healing potion")[0]).toMatchObject({ kind: "consumable", use: { heal: 4, text: "You drink the potion." } });
    expect(named("tiny healing potion")[0]!.use!.heal).toBe(1);
    expect(named("empty small bottle")[0]!.kind).toBe("junk");
    expect(named("gold bars")[0]!.article).toBe("");
  });

  it("is sorted by name then value", () => {
    const keys = cat.map((i) => [i.name, i.value ?? 0] as const);
    const sorted = [...keys].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]));
    expect(keys).toEqual(sorted);
  });
});

describe("healing potion empty bottles", () => {
  const cat = atlasCatalogue(ITEM_FRAME_NAMES);
  const byId = new Map(cat.map((d) => [d.id, d]));
  it.skipIf(noArt)("each of the four potions leaves the matching empty bottle", () => {
    const want: Record<string, string> = { tiny: "empty glass vial", small: "empty small bottle", medium: "empty medium bottle", large: "empty large bottle" };
    for (const [size, name] of Object.entries(want)) {
      const potion = cat.find((d) => d.name === `${size} healing potion`)!;
      const target = byId.get(potion.use!.empty!)!;
      expect(target).toBeDefined();
      expect(target.name).toBe(name);
      expect(target.kind).toBe("junk");
      expect(target.use).toBeUndefined();
      expect(healingPotionEmpty(potion)).toBe(target.id);
      expect(ATLAS_EMPTY_BOTTLE.get(size)).toBe(target.id);
    }
  });
  it.skipIf(noArt)("other items have no empty bottle (the four healing potions and the two throwables do)", () => {
    expect(cat.filter((d) => d.use?.empty)).toHaveLength(6);
    expect(cat.filter((d) => d.use?.empty && !d.thrown)).toHaveLength(4);
    expect(healingPotionEmpty({ name: "ceramic vase", sprite: "" })).toBeUndefined();
  });
});

describe("throwable atlas potions", () => {
  const cat = atlasCatalogue(ITEM_FRAME_NAMES);
  const byId = new Map(cat.map((d) => [d.id, d]));

  it.skipIf(noArt)("the bottle of poison is a consumable thrown for poison, leaving the empty medium bottle", () => {
    const d = byId.get("item_0020_bottle_of_poison")!;
    expect(d).toMatchObject({ kind: "consumable", thrown: { effect: "poison" }, use: { empty: "item_0002_empty_medium_bottle" } });
    expect(d.use?.heal).toBeUndefined();
  });

  it.skipIf(noArt)("the philter of love is thrown to charm, leaving the empty philter bottle", () => {
    expect(byId.get("item_2500_philter_of_love")).toMatchObject({ kind: "consumable", thrown: { effect: "charm" }, use: { empty: "item_0003_empty_philter_bottle" } });
  });

  it.skipIf(noArt)("the empty bottles exist in the catalogue as junk, and nothing else is thrown", () => {
    for (const [id, t] of ATLAS_THROW) {
      expect(byId.has(id)).toBe(true);
      expect(byId.get(t.empty)?.kind).toBe("junk");
    }
    expect(cat.filter((d) => d.thrown).map((d) => d.id).sort()).toEqual(["item_0020_bottle_of_poison", "item_2500_philter_of_love"]);
  });

  it("applyAtlasThrown sets kind, thrown and a missing use.empty, leaving the rest alone", () => {
    const old = { id: "item_0020_bottle_of_poison", name: "my poison", sprite: "x", kind: "treasure" as const, valueTier: 2 as const, slots: 1, value: 7 };
    const [d] = applyAtlasThrown([old]);
    expect(d).toEqual({ ...old, kind: "consumable", thrown: { effect: "poison" }, use: { empty: "item_0002_empty_medium_bottle" } });
    const own = { ...old, use: { empty: "custom" } };
    expect(applyAtlasThrown([own])[0]!.use).toEqual({ empty: "custom" });
    const set = { ...old, thrown: { effect: "charm" as const } };
    expect(applyAtlasThrown([set])[0]).toBe(set);
    const other = { ...old, id: "item_0030_ceramic_vase" };
    expect(applyAtlasThrown([other])[0]).toBe(other);
  });
});
