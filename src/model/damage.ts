export const DAMAGE_TYPES = ["piercing", "slashing", "bludgeoning", "poison", "fire", "cold", "acid", "lightning", "magic", "drowning"] as const;
export type DamageType = (typeof DAMAGE_TYPES)[number];
/** What the editor's pickers offer: everything but drowning. */
export const PICKABLE_DAMAGE_TYPES: readonly DamageType[] = DAMAGE_TYPES.filter((t) => t !== "drowning");
export const DEFAULT_MELEE_DAMAGE_TYPE: DamageType = "slashing";
/** One hit: what it takes and of what type. */
export interface Hit { amount: number; type: DamageType }
/** Exactly one of DAMAGE_TYPES (host input). */
export function isDamageType(v: unknown): v is DamageType {
  return typeof v === "string" && DAMAGE_TYPES.includes(v as DamageType);
}
/** A saved value as a type: trimmed and lowercased; not a string or not in the list = fallback. */
export function damageTypeOf(v: unknown, fallback: DamageType): DamageType {
  if (typeof v === "string") {
    const trimmed = v.trim().toLowerCase();
    if (DAMAGE_TYPES.includes(trimmed as DamageType)) {
      return trimmed as DamageType;
    }
  }
  return fallback;
}

/**
 * A saved list of damage types: each entry trimmed and lowercased, unknown ones and non-strings dropped,
 * each type once, in DAMAGE_TYPES order. Anything that isn't an array gives [].
 */
export function damageTypeList(v: unknown): DamageType[] {
  if (!Array.isArray(v)) return [];
  const words = new Set(v.map((x) => (typeof x === "string" ? x.trim().toLowerCase() : "")));
  return DAMAGE_TYPES.filter((t) => words.has(t));
}
