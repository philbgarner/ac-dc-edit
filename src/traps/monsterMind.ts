/** What a monster can do besides walk up and hit: shoot, keep its distance, cast and flee. Read from its props. Pure. */
import type { ItemDef, ItemSpell, PlacedObject } from "../model/types";
import { damageTypeOf, type DamageType } from "../model/damage";
import { DEFAULT_SPELL_RANGE } from "../model/spells";
import { parseDice } from "./dice";

export const DEFAULT_SHOT_TYPE: DamageType = "piercing";
export const DEFAULT_SHOT_RANGE = 5;
export const MIN_SHOT_RANGE = 2;
export const MAX_SHOT_RANGE = 12;
export const DEFAULT_CAST_EVERY = 4;
export const MAX_CAST_EVERY = 99;
/** A monster that keeps its distance steps back from a party this near (steps, not counting walls). */
export const TOO_CLOSE = 2;
/** A fleeing monster loses every this-many-th step, so that the party can catch it. */
export const FLEE_STUMBLE = 3;
/** It heals itself below this share of its HP. */
export const HEAL_BELOW = 0.5;

export interface MonsterMind {
  shot: { damage: string; type: DamageType; range: number } | null;
  keepsDistance: boolean;
  /** `every`: turns from one spell to the start of the next. */
  cast: { itemId: string; name: string; spell: ItemSpell; range: number; every: number } | null;
  /** Flees below this many percent of its HP (0 = never). */
  fleesBelow: number;
}

const whole = (v: unknown, d: number, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : d;

/** Can a monster use this spell? Only damage and healing mean anything to a party's enemy. */
export const monsterCanCast = (spell: Pick<ItemSpell, "effect"> | undefined): boolean => spell?.effect === "damage" || spell?.effect === "heal";

/** Does it shoot? (Readable dice; blank, or a flat 0, = no.) */
export function shotDiceOf(props: Record<string, unknown>): string {
  const text = typeof props.rangedDamage === "string" ? props.rangedDamage.trim() : "";
  const d = text ? parseDice(text) : null;
  return d && d.count * d.sides + d.modifier > 0 ? text : "";
}

/** The monster's extra abilities, or null for one that has none (it then plays exactly as before there were any). */
export function mindOf(m: Pick<PlacedObject, "props">, itemById: ReadonlyMap<string, ItemDef>): MonsterMind | null {
  const p = m.props;
  const damage = shotDiceOf(p);
  const item = typeof p.castItemId === "string" && p.castItemId ? itemById.get(p.castItemId) : undefined;
  const spell = monsterCanCast(item?.spell) ? item!.spell! : undefined;
  const mind: MonsterMind = {
    shot: damage ? { damage, type: damageTypeOf(p.rangedDamageType, DEFAULT_SHOT_TYPE), range: whole(p.rangedRange, DEFAULT_SHOT_RANGE, MIN_SHOT_RANGE, MAX_SHOT_RANGE) } : null,
    keepsDistance: p.keepsDistance === true,
    cast: item && spell ? { itemId: item.id, name: spell.name ?? item.name, spell, range: spell.range ?? DEFAULT_SPELL_RANGE, every: whole(p.castEvery, DEFAULT_CAST_EVERY, 1, MAX_CAST_EVERY) } : null,
    fleesBelow: whole(p.fleesBelow, 0, 0, 100),
  };
  return mind.shot || mind.keepsDistance || mind.cast || mind.fleesBelow ? mind : null;
}

/** How far off it can hurt the party (0 = only beside it): its engage range is at least this. */
export const reachOfMind = (mind: MonsterMind): number =>
  Math.max(mind.shot?.range ?? 0, mind.cast?.spell.effect === "damage" ? mind.cast.range : 0);
