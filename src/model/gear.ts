/** Gear rules: what wielded, worn and carried items do for the party. Pure. */
import type { ItemDef, ItemGear } from "./types";
import { parseDice } from "../traps/dice";
import { isDamageType, type DamageType, type Hit } from "./damage";

export const GEAR_SLOTS: readonly ItemGear["slot"][] = ["weapon", "worn", "carried"];
export const MAX_GEAR_BONUS = 9;

/** What all the gear in use adds up to. */
export interface GearTotals {
  /** The dice of the wielded weapon, in place of the party's own; absent when it has none. */
  damage?: string;
  /** The type of the party's melee damage now. */
  damageType: DamageType;
  /** The damage types halved for the party, each once. */
  resists: DamageType[];
  attackBonus: number;
  damageBonus: number;
  /** Positive = better (taken off the descending AC). */
  acBonus: number;
}

/** The pack entry fields the rules read. */
export interface GearEntry { uid: string; defId: string | null; kind: string; equipped?: boolean }

function typeOrNone(v: unknown): DamageType | undefined {
  const s = typeof v === "string" ? v.trim().toLowerCase() : v;
  return isDamageType(s) ? s : undefined;
}

function bonusOf(v: unknown): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  const n = Math.max(-MAX_GEAR_BONUS, Math.min(MAX_GEAR_BONUS, Math.round(v)));
  return n === 0 ? undefined : n;
}

/**
 * Valid gear, or undefined when `raw` isn't an object with a known slot. Unknown damage types and zero or
 * non-number bonuses are dropped; bonuses are rounded and clamped; damage (readable dice) and damageType are kept on weapons only.
 * The key order is fixed (level import compares items as JSON).
 */
export function normaliseGear(raw: unknown): ItemGear | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const slot = GEAR_SLOTS.find((s) => s === r.slot);
  if (!slot) return undefined;
  const gear: ItemGear = { slot };
  if (slot === "weapon" && typeof r.damage === "string" && parseDice(r.damage)) gear.damage = r.damage.trim();
  const damageType = slot === "weapon" ? typeOrNone(r.damageType) : undefined;
  if (damageType) gear.damageType = damageType;
  const resist = typeOrNone(r.resist);
  if (resist) gear.resist = resist;
  for (const k of ["attackBonus", "damageBonus", "acBonus"] as const) {
    const n = bonusOf(r[k]);
    if (n !== undefined) gear[k] = n;
  }
  return gear;
}

/** The slot using this item equips it in, or null: no gear, carried gear, or a consumable. */
export function equipSlotOf(kind: string, gear: ItemGear | undefined): "weapon" | "worn" | null {
  if (!gear || kind === "consumable" || gear.slot === "carried") return null;
  return gear.slot;
}

const gearOf = (e: GearEntry, itemById: ReadonlyMap<string, ItemDef>): ItemGear | undefined =>
  e.defId === null || e.kind === "consumable" ? undefined : itemById.get(e.defId)?.gear;

/** The gear working now: the first equipped entry of each slot, and each carried catalogue item once. */
export function activeGear(entries: readonly GearEntry[], itemById: ReadonlyMap<string, ItemDef>): ItemGear[] {
  const out: ItemGear[] = [];
  const slots = new Set<string>();
  const carried = new Set<string>();
  for (const e of entries) {
    const gear = gearOf(e, itemById);
    if (!gear || e.defId === null) continue;
    if (gear.slot === "carried") {
      if (carried.has(e.defId)) continue;
      carried.add(e.defId);
    } else {
      if (e.equipped !== true || slots.has(gear.slot)) continue;
      slots.add(gear.slot);
    }
    out.push(gear);
  }
  return out;
}

/** Everything the gear in use does. `baseType`: the party's own melee type. */
export function gearTotals(entries: readonly GearEntry[], itemById: ReadonlyMap<string, ItemDef>, baseType: DamageType): GearTotals {
  const t: GearTotals = { damageType: baseType, resists: [], attackBonus: 0, damageBonus: 0, acBonus: 0 };
  for (const g of activeGear(entries, itemById)) {
    if (g.slot === "weapon" && g.damage) t.damage = g.damage;
    if (g.slot === "weapon" && g.damageType) t.damageType = g.damageType;
    if (g.resist && !t.resists.includes(g.resist)) t.resists.push(g.resist);
    t.attackBonus += g.attackBonus ?? 0;
    t.damageBonus += g.damageBonus ?? 0;
    t.acBonus += g.acBonus ?? 0;
  }
  return t;
}

/** Equipped entries that shouldn't be: not equippable any more, or a second one in the same slot. */
export function staleEquipped(entries: readonly GearEntry[], itemById: ReadonlyMap<string, ItemDef>): string[] {
  const out: string[] = [];
  const slots = new Set<string>();
  for (const e of entries) {
    if (e.equipped !== true) continue;
    const slot = equipSlotOf(e.kind, gearOf(e, itemById));
    if (slot === null || slots.has(slot)) out.push(e.uid);
    else slots.add(slot);
  }
  return out;
}

/** A hit after resistance: a resisted type is halved, rounded down, at least 1. `resisted`: how much was taken off. */
export function resistHit(hit: Hit, resists: readonly DamageType[]): { amount: number; resisted: number } {
  if (hit.amount <= 1 || !resists.includes(hit.type)) return { amount: hit.amount, resisted: 0 };
  const amount = Math.max(1, Math.floor(hit.amount / 2));
  return { amount, resisted: hit.amount - amount };
}

/** One line for the debugger: "fire · resists cold, acid · +1 to hit · +2 damage · -1 AC". */
export function gearText(t: GearTotals): string {
  const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
  const parts: string[] = [t.damage ? `${t.damage} ${t.damageType}` : t.damageType];
  if (t.resists.length) parts.push(`resists ${t.resists.join(", ")}`);
  if (t.attackBonus) parts.push(`${signed(t.attackBonus)} to hit`);
  if (t.damageBonus) parts.push(`${signed(t.damageBonus)} damage`);
  if (t.acBonus) parts.push(`${signed(t.acBonus)} AC`);
  return parts.join(" · ");
}
