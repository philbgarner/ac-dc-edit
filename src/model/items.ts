/**
 * Item catalogue helpers (Project.items). Pure (no DOM), so the runtime
 * bundle, the simulator and tests can all import it.
 */
import type { ItemDef, ItemKind, ItemThrown, ItemUse } from "./types";
import type { Rng } from "../traps/dice";
import { newId } from "./ops";
import { cleanTint } from "./tint";
import { normaliseGear } from "./gear";
import { normaliseSpell } from "./spells";
import { normaliseEffects, type SpriteEffect } from "./spriteEffects";

export const ITEM_KINDS: readonly ItemKind[] = ["treasure", "consumable", "key", "junk"];

export type ValueTier = ItemDef["valueTier"];

/** Fixed gp per value tier (before +/-25% jitter). Tier 0 is junk. */
export const TIER_VALUES: Record<ValueTier, number> = { 0: 0, 1: 5, 2: 25, 3: 100, 4: 500, 5: 2500 };
export const TIER_LABELS: Record<ValueTier, string> = { 0: "junk", 1: "trivial", 2: "modest", 3: "valuable", 4: "rich", 5: "priceless" };

export const MAX_SLOTS = 4;

/** A tier-0 item with no exact value is worth 0 or 1 gp. Otherwise tier gp +/-25%, using the simulator rng. */
export function deriveValue(def: Pick<ItemDef, "valueTier" | "value">, rng: Rng): number {
  if (typeof def.value === "number" && Number.isFinite(def.value) && def.value >= 0) return def.value;
  const tier = clampTier(def.valueTier);
  if (tier === 0) return rng() < 0.5 ? 0 : 1;
  return Math.round(TIER_VALUES[tier] * (0.75 + rng() * 0.5));
}

/** Tier for an OSE gem value (10/50/100/500/1000 gp). */
export function gemTier(gp: number): ValueTier {
  return gp >= 1000 ? 5 : gp >= 500 ? 4 : gp >= 100 ? 3 : gp >= 50 ? 2 : 1;
}

/** Tier for a coin pile of `gp`. */
export function coinTier(gp: number): ValueTier {
  return gp < 100 ? 1 : gp < 500 ? 2 : gp < 2000 ? 3 : gp < 10000 ? 4 : 5;
}

/**
 * Coin sprites from the item atlas, smallest pile first: `[minGp, sprite]` (thresholds from the
 * frame names' gp prefixes). A coin pile or coin slot draws the last entry whose minGp <= its gp.
 */
export const COIN_SPRITES: readonly (readonly [number, string])[] = [
  [0, "items/0010 gold coin"],
  [30, "items/0030 few gold coins"],
  [80, "items/0080 some gold coins"],
  [250, "items/0250 lots of gold coins"],
  [600, "items/0600 pile of gold coins"],
];

/** The item-atlas sprite for a pile of `gp` coins (see COIN_SPRITES). */
export function coinSprite(gp: number): string {
  let out = COIN_SPRITES[0]![1];
  for (const [min, sprite] of COIN_SPRITES) if (gp >= min) out = sprite;
  return out;
}

/** Most gp a placed coin pile (an Item object with no catalogue item) can hold. */
export const MAX_PLACED_GOLD = 100000;

/** A placed Item object's `gold` prop: a whole number 1..100000, default 10. */
export function placedItemGold(props: Record<string, unknown>): number {
  const g = props.gold;
  if (typeof g !== "number" || !Number.isFinite(g)) return 10;
  return Math.max(1, Math.min(MAX_PLACED_GOLD, Math.round(g)));
}

/** Coins take 1 slot per 100 gp, rounded up (min 1). */
export const coinSlots = (gp: number): number => Math.max(1, Math.ceil(gp / 100));

/** A legacy free-text item name that matches no catalogue entry: tier 1, 1-slot treasure. */
export function adHocItem(name: string): Omit<ItemDef, "id"> & { id: null } {
  return { id: null, name, sprite: "", kind: "treasure", valueTier: 1, slots: 1 };
}

function clampTier(t: unknown): ValueTier {
  const n = typeof t === "number" && Number.isFinite(t) ? Math.round(t) : 1;
  return Math.max(0, Math.min(5, n)) as ValueTier;
}

/** Longest use text kept. */
export const MAX_USE_TEXT = 200;
export const MAX_HEAL = 99;

/**
 * A valid use effect, or undefined when there's nothing usable in it. `heal`: an integer 1..99;
 * `text`: trimmed, at most 200 chars; `detectMagic`: kept only when exactly true; `empty`: a trimmed non-empty
 * catalogue id (a `use` holding only `empty` is kept).
 */
export function normaliseUse(raw: unknown): ItemUse | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const use: ItemUse = {};
  if (typeof r.heal === "number" && Number.isFinite(r.heal)) {
    const heal = Math.min(MAX_HEAL, Math.round(r.heal));
    if (heal >= 1) use.heal = heal;
  }
  if (typeof r.text === "string") {
    const text = r.text.trim().slice(0, MAX_USE_TEXT);
    if (text) use.text = text;
  }
  if (r.detectMagic === true) use.detectMagic = true;
  if (typeof r.empty === "string") {
    const empty = r.empty.trim();
    if (empty) use.empty = empty;
  }
  // A use holding only `empty` is kept: the throwable potions have no drink effect.
  return use.heal !== undefined || use.text !== undefined || use.detectMagic || use.empty !== undefined ? use : undefined;
}

/**
 * A valid throw effect, or undefined: `effect` must be "poison" or "charm" (anything else drops the
 * whole `thrown`); `text` is trimmed to 200 chars and dropped when blank.
 */
export function normaliseThrown(raw: unknown): ItemThrown | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (r.effect !== "poison" && r.effect !== "charm") return undefined;
  const thrown: ItemThrown = { effect: r.effect };
  if (typeof r.text === "string") {
    const text = r.text.trim().slice(0, MAX_USE_TEXT);
    if (text) thrown.text = text;
  }
  return thrown;
}

/** Longest custom article kept. */
export const MAX_ARTICLE = 20;

/** Coerce a possibly hand-edited / partial item into a valid ItemDef. */
export function normaliseItem(raw: Partial<ItemDef> | null | undefined): ItemDef {
  const r = (raw ?? {}) as Partial<ItemDef>;
  const slots = typeof r.slots === "number" && Number.isFinite(r.slots) ? Math.round(r.slots) : 1;
  const item: ItemDef = {
    id: typeof r.id === "string" && r.id ? r.id : newId("item"),
    name: typeof r.name === "string" ? r.name : "Item",
    sprite: typeof r.sprite === "string" ? r.sprite : "",
    kind: ITEM_KINDS.includes(r.kind as ItemKind) ? (r.kind as ItemKind) : "treasure",
    valueTier: clampTier(r.valueTier),
    slots: Math.max(1, Math.min(MAX_SLOTS, slots)),
  };
  if (typeof r.value === "number" && Number.isFinite(r.value) && r.value >= 0) item.value = r.value;
  if (typeof r.notes === "string" && r.notes) item.notes = r.notes;
  const use = normaliseUse(r.use);
  if (use) item.use = use;
  const thrown = normaliseThrown(r.thrown);
  if (thrown) item.thrown = thrown;
  const gear = normaliseGear(r.gear);
  if (gear) item.gear = gear;
  const spell = normaliseSpell(r.spell);
  if (spell) item.spell = spell;
  if (r.variableQuality === true) item.variableQuality = true;
  if (typeof r.article === "string") item.article = r.article.trim().slice(0, MAX_ARTICLE);
  Object.assign(item, cleanItemLook(r));
  return item;
}

/** The catalogue with these definitions added (cleaned); one whose id is already there is left out. A new array. */
export function mergeItems(items: readonly ItemDef[], defs: readonly ItemDef[]): ItemDef[] {
  const out = [...items];
  const ids = new Set(items.map((i) => i.id));
  for (const def of defs) {
    const item = normaliseItem(def);
    if (ids.has(item.id)) continue;
    ids.add(item.id);
    out.push(item);
  }
  return out;
}

/**
 * The catalogue a game plays with: `items` with the host's own definitions added (cleaned). One with the id of
 * an item already there takes its place. Throws a readable Error unless `defs` is a list of items with an id
 * and a name, each id once.
 */
export function withHostItems(items: readonly ItemDef[], defs: unknown): ItemDef[] {
  if (defs === undefined) return [...items];
  if (!Array.isArray(defs)) throw new Error("items must be a list of item definitions");
  const own = new Map<string, ItemDef>();
  for (const d of defs as unknown[]) {
    const { id, name } = (d ?? {}) as Partial<ItemDef>;
    if (typeof id !== "string" || !id || typeof name !== "string" || !name) throw new Error("items: every item needs an id and a name");
    if (own.has(id)) throw new Error(`items lists "${id}" twice`);
    own.set(id, normaliseItem(d as ItemDef));
  }
  const out = items.map((i) => own.get(i.id) ?? i);
  const known = new Set(items.map((i) => i.id));
  return [...out, ...[...own.values()].filter((i) => !known.has(i.id))];
}

/** The look an item carries: tint, strength and effect stack, each present only when it changes something. */
export interface ItemLook {
  tint?: string;
  tintStrength?: number;
  effects?: SpriteEffect[];
}

/**
 * Clean a possibly hand-made or host-supplied look: the tint only when cleanTint keeps it (lowercase
 * hex, strength in (0, 1], omitted when 1), the stack only when normaliseEffects leaves entries.
 * Returns an object with no keys when there is no look.
 */
export function cleanItemLook(raw: unknown): ItemLook {
  const out: ItemLook = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  const t = cleanTint(r.tint, r.tintStrength);
  if (t) {
    out.tint = t.tint;
    if (t.strength < 1) out.tintStrength = t.strength;
  }
  const effects = normaliseEffects(r.effects);
  if (effects.length) out.effects = effects;
  return out;
}

/** An item def's look, or an empty object when it has none (spread it onto an ItemFound). */
export const itemLookOf = (def: ItemLook | null | undefined): ItemLook => cleanItemLook(def);

/** Replace an ItemFound-like object's look fields with their cleaned versions (other fields untouched). */
export function withCleanLook<T extends ItemLook>(item: T): T {
  const { tint: _t, tintStrength: _s, effects: _e, ...rest } = item;
  return { ...rest, ...cleanItemLook(item) } as T;
}

/** The catalogue ids a loot object's `itemIds` prop holds (tolerates undefined / non-arrays). */
export function itemIdsOf(props: Record<string, unknown>): string[] {
  const v = props.itemIds;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

