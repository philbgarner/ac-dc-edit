/** Item spells: what an item's magic does, and how many times (ItemDef.spell; the runtime's castItem). Pure. */
import type { ItemDef, ItemSpell } from "./types";
import { isDamageType, type DamageType } from "./damage";
import { parseDice } from "../traps/dice";

export const SPELL_EFFECTS: readonly ItemSpell["effect"][] = ["damage", "poison", "charm", "heal", "detectMagic"];
export const MAX_SPELL_CHARGES = 99;
export const MAX_SPELL_RANGE = 12;
export const DEFAULT_SPELL_RANGE = 6;
/** Largest burst around the target; Detect magic may reach as far as MAX_SPELL_RANGE. */
export const MAX_SPELL_BURST = 4;
export const DEFAULT_SPELL_DAMAGE_TYPE: DamageType = "magic";
export const MAX_SPELL_NAME = 40;
const MAX_TEXT = 200;
const DEFAULT_DICE = { damage: "1d6", poison: "1d4", heal: "1d6" } as const;

/** Is it cast at a monster (rather than on the party or its surroundings)? */
export const spellNeedsTarget = (effect: ItemSpell["effect"]): boolean => effect === "damage" || effect === "poison" || effect === "charm";
/** Does the effect roll dice? */
export const spellRolls = (effect: ItemSpell["effect"]): effect is keyof typeof DEFAULT_DICE => Object.prototype.hasOwnProperty.call(DEFAULT_DICE, effect);

/** The dice a spell rolls ("" for the effects that roll none). */
export const spellDice = (s: Pick<ItemSpell, "effect" | "dice">): string => (spellRolls(s.effect) ? (s.dice ?? DEFAULT_DICE[s.effect]) : "");
export const spellRange = (s: Pick<ItemSpell, "range">): number => s.range ?? DEFAULT_SPELL_RANGE;
/** The type of the spell's damage (poison spells: always poison). */
export const spellDamageType = (s: Pick<ItemSpell, "effect" | "damageType">): DamageType => (s.effect === "poison" ? "poison" : (s.damageType ?? DEFAULT_SPELL_DAMAGE_TYPE));

const whole = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : undefined;
const line = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);

/**
 * A valid spell, or undefined when `raw` isn't an object with a known effect. Fields the effect doesn't
 * use, unreadable dice and defaults are dropped; numbers are rounded and clamped. The key order is fixed
 * (level import compares items as JSON).
 */
export function normaliseSpell(raw: unknown): ItemSpell | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const effect = SPELL_EFFECTS.find((e) => e === r.effect);
  if (!effect) return undefined;
  const spell: ItemSpell = { effect };
  const name = line(r.name, MAX_SPELL_NAME);
  if (name) spell.name = name;
  if (spellRolls(effect) && typeof r.dice === "string" && parseDice(r.dice)) spell.dice = r.dice.trim();
  if (effect === "damage" && isDamageType(r.damageType)) spell.damageType = r.damageType;
  if (spellNeedsTarget(effect)) {
    const range = whole(r.range, 1, MAX_SPELL_RANGE);
    if (range !== undefined) spell.range = range;
    const radius = whole(r.radius, 0, MAX_SPELL_BURST);
    if (radius) spell.radius = radius;
  } else if (effect === "detectMagic") {
    const radius = whole(r.radius, 0, MAX_SPELL_RANGE);
    if (radius !== undefined) spell.radius = radius;
  }
  const charges = whole(r.charges, 1, MAX_SPELL_CHARGES);
  if (charges !== undefined && charges > 1) spell.charges = charges;
  const text = line(r.text, MAX_TEXT);
  if (text) spell.text = text;
  return spell;
}

/** The charges a new item with this spell has. */
export const fullCharges = (s: Pick<ItemSpell, "charges">): number => s.charges ?? 1;

/** The charges `item` has left: its own count, else (an item saved before it had a spell) all of them. */
export const chargesLeft = (item: { charges?: number }, spell: Pick<ItemSpell, "charges">): number => item.charges ?? fullCharges(spell);

/** The spell of an item (by defId), if any. */
export function itemSpellOf(item: { defId: string | null }, itemById: ReadonlyMap<string, ItemDef>): ItemSpell | undefined {
  return item.defId === null ? undefined : itemById.get(item.defId)?.spell;
}

/** The log line of casting `spell` from an item called `itemName` (no article). */
export function castText(spell: ItemSpell, itemName: string): string {
  return spell.text || (spell.name ? `You cast ${spell.name} from the ${itemName}.` : `You call on the magic of the ${itemName}.`);
}
