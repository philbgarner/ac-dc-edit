// NetHack-style default sprites (ascii/NNN code page 437 glyphs) for objects the LLM features add when the
// project has no styled object of the same kind and type to copy. Pure. Codes are stored as numbers;
// glyphs.test.ts checks each one against the character it is meant to be.
import { asciiName } from "../engine/asciiGlyphs";

export type GlyphKind = "monster" | "decoration" | "loot";

/** NetHack letters; `boss` and `custom` are chosen. */
export const MONSTER_GLYPHS: Readonly<Record<string, number>> = Object.freeze({
  rat: 114, // r
  snake: 83, // S
  goblin: 111, // o
  skeleton: 90, // Z
  zombie: 90, // Z
  orc: 111, // o
  spider: 115, // s
  ogre: 79, // O
  boss: 38, // &
  custom: 38, // &
});

export const DECORATION_GLYPHS: Readonly<Record<string, number>> = Object.freeze({
  table: 209, // ╤
  chair: 210, // ╥
  bed: 240, // ≡
  chest: 40, // (
  coffin: 124, // |
  sarcophagus: 124, // |
  barrel: 48, // 0
  crate: 254, // ■
  bookshelf: 20, // ¶
  statue: 234, // Ω
  pillar: 9, // ○
  torch: 173, // ¡
  altar: 95, // _
  urn: 235, // δ
  bones: 37, // %
  rubble: 96, // `
  sign: 194, // ┬
  custom: 7, // •
});

export const LOOT_GLYPHS: Readonly<Record<string, number>> = Object.freeze({
  chest: 40, // (
  coffer: 40, // (
  sack: 40, // (
  urn: 235, // δ
  "coin pile": 36, // $
  sarcophagus: 124, // |
  custom: 40, // (
});

/** Item name rules, tested in order (case-insensitive); the first match wins. */
export const ITEM_NAME_GLYPHS: readonly { pattern: RegExp; code: number }[] = Object.freeze([
  { pattern: /gold|coin/i, code: 36 }, // $
  { pattern: /potion|flask|elixir|vial/i, code: 33 }, // !
  { pattern: /scroll/i, code: 63 }, // ?
  { pattern: /sword|axe|dagger|mace|spear|bow|club|hammer|blade/i, code: 41 }, // )
  { pattern: /armou?r|shield|helm|mail|gauntlet|boots/i, code: 91 }, // [
  { pattern: /ring/i, code: 61 }, // =
  { pattern: /amulet|necklace|talisman/i, code: 34 }, // "
  { pattern: /wand|staff|rod/i, code: 47 }, // /
  { pattern: /gem|jewel|ruby|emerald|sapphire|diamond/i, code: 42 }, // *
  { pattern: /key|lockpick|tool|lamp|candle|rope/i, code: 40 }, // (
]);

export const ITEM_KIND_GLYPHS: Readonly<Record<"treasure" | "consumable" | "key" | "junk" | "coins", number>> = Object.freeze({
  treasure: 42, // *
  consumable: 33, // !
  key: 40, // (
  junk: 96, // `
  coins: 36, // $
});

/** The fallback for an item of an unknown kind. */
const ITEM_FALLBACK = 42; // *

const own = (table: Readonly<Record<string, number>>, key: string): number | null =>
  Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null;

const KIND_TABLES: Readonly<Record<GlyphKind, Readonly<Record<string, number>>>> = {
  monster: MONSTER_GLYPHS,
  decoration: DECORATION_GLYPHS,
  loot: LOOT_GLYPHS,
};

/** `ascii/NNN` for a known type of the kind, else null. */
export function defaultGlyphSprite(kind: GlyphKind, type: string): string | null {
  const table = Object.prototype.hasOwnProperty.call(KIND_TABLES, kind) ? KIND_TABLES[kind] : null;
  if (!table || typeof type !== "string") return null;
  const code = own(table, type);
  return code === null ? null : asciiName(code);
}

/** The sprite for an item with no sprite of its own: the name rules first, then the kind, else `*`. */
export function itemGlyphSprite(name: string, kind: string): string {
  const text = typeof name === "string" ? name : "";
  for (const rule of ITEM_NAME_GLYPHS) if (rule.pattern.test(text)) return asciiName(rule.code);
  const code = typeof kind === "string" ? own(ITEM_KIND_GLYPHS, kind) : null;
  return asciiName(code ?? ITEM_FALLBACK);
}
