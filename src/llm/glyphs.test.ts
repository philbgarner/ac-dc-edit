import { describe, expect, it } from "vitest";
import { CP437_CHARS } from "../engine/asciiGlyphs";
import { DECORATION_TYPES, LOOT_TYPES, MONSTER_TYPES } from "../traps/registry";
import {
  DECORATION_GLYPHS, ITEM_KIND_GLYPHS, ITEM_NAME_GLYPHS, LOOT_GLYPHS, MONSTER_GLYPHS, defaultGlyphSprite, itemGlyphSprite,
} from "./glyphs";

// The plan's tables, as characters: a wrong code can't hide behind a comment.
const MONSTER_CHARS: Record<string, string> = { rat: "r", snake: "S", goblin: "o", skeleton: "Z", zombie: "Z", orc: "o", spider: "s", ogre: "O", custom: "&" };
const DECORATION_CHARS: Record<string, string> = {
  table: "╤", chair: "╥", bed: "≡", chest: "(", coffin: "|", sarcophagus: "|", barrel: "0", crate: "■", bookshelf: "¶",
  statue: "Ω", pillar: "○", torch: "¡", altar: "_", urn: "δ", bones: "%", rubble: "`", sign: "┬", custom: "•",
};
const LOOT_CHARS: Record<string, string> = { chest: "(", coffer: "(", sack: "(", urn: "δ", "coin pile": "$", sarcophagus: "|", custom: "(" };
const ITEM_RULE_CHARS = ["$", "!", "?", ")", "[", "=", '"', "/", "*", "("];
const KIND_CHARS: Record<string, string> = { treasure: "*", consumable: "!", key: "(", junk: "`", coins: "$" };

const charOf = (sprite: string) => CP437_CHARS[Number(sprite.slice(6))];

describe("ASCII default glyphs", () => {
  it("has an entry for every registry type", () => {
    for (const t of MONSTER_TYPES) expect(Object.prototype.hasOwnProperty.call(MONSTER_GLYPHS, t), t).toBe(true);
    for (const t of DECORATION_TYPES) expect(Object.prototype.hasOwnProperty.call(DECORATION_GLYPHS, t), t).toBe(true);
    for (const t of LOOT_TYPES) expect(Object.prototype.hasOwnProperty.call(LOOT_GLYPHS, t), t).toBe(true);
    expect(Object.keys(MONSTER_GLYPHS).sort()).toEqual([...MONSTER_TYPES].sort());
    expect(Object.keys(DECORATION_GLYPHS).sort()).toEqual([...DECORATION_TYPES].sort());
    expect(Object.keys(LOOT_GLYPHS).sort()).toEqual([...LOOT_TYPES].sort());
  });

  it("each code's CP437 character is the table's character", () => {
    for (const [t, ch] of Object.entries(MONSTER_CHARS)) expect(CP437_CHARS[MONSTER_GLYPHS[t]], t).toBe(ch);
    for (const [t, ch] of Object.entries(DECORATION_CHARS)) expect(CP437_CHARS[DECORATION_GLYPHS[t]], t).toBe(ch);
    for (const [t, ch] of Object.entries(LOOT_CHARS)) expect(CP437_CHARS[LOOT_GLYPHS[t]], t).toBe(ch);
    expect(ITEM_NAME_GLYPHS.map((r) => CP437_CHARS[r.code])).toEqual(ITEM_RULE_CHARS);
    for (const [k, ch] of Object.entries(KIND_CHARS)) expect(CP437_CHARS[ITEM_KIND_GLYPHS[k as keyof typeof ITEM_KIND_GLYPHS]], k).toBe(ch);
  });

  it("names sprites ascii/NNN", () => {
    expect(defaultGlyphSprite("monster", "rat")).toBe("ascii/114");
    expect(defaultGlyphSprite("decoration", "pillar")).toBe("ascii/009");
    expect(defaultGlyphSprite("loot", "coin pile")).toBe("ascii/036");
  });

  it("gives null for an unknown type, including Object.prototype keys", () => {
    expect(defaultGlyphSprite("monster", "dragon")).toBeNull();
    expect(defaultGlyphSprite("monster", "toString")).toBeNull();
    expect(defaultGlyphSprite("loot", "__proto__")).toBeNull();
    expect(defaultGlyphSprite("nope" as "monster", "rat")).toBeNull();
  });

  it("applies the item name rules in order, then the kind", () => {
    expect(charOf(itemGlyphSprite("Potion of healing", "consumable"))).toBe("!");
    expect(charOf(itemGlyphSprite("Gold ring", "treasure"))).toBe("$");
    expect(charOf(itemGlyphSprite("Iron helm", "treasure"))).toBe("[");
    expect(charOf(itemGlyphSprite("Scroll", "consumable"))).toBe("?");
    expect(charOf(itemGlyphSprite("Silver RING", "treasure"))).toBe("=");
    expect(charOf(itemGlyphSprite("Odd thing", "treasure"))).toBe("*");
    expect(charOf(itemGlyphSprite("Odd thing", "consumable"))).toBe("!");
    expect(charOf(itemGlyphSprite("Odd thing", "key"))).toBe("(");
    expect(charOf(itemGlyphSprite("Odd thing", "junk"))).toBe("`");
    expect(charOf(itemGlyphSprite("Odd thing", "coins"))).toBe("$");
    expect(charOf(itemGlyphSprite("Odd thing", "mystery"))).toBe("*");
    expect(charOf(itemGlyphSprite("Odd thing", "constructor"))).toBe("*");
  });
});
