/**
 * The party's pack: a fixed number of slots the runtime owns (the host only draws it). Pure and
 * framework-free, so the session and tests share it.
 *
 * Slots are numbered 0..size-1. Even slots are on the left, odd slots on the right, and a slot's
 * row is Math.floor(slot / 2), so new items (which take the lowest free slot) alternate left,
 * right, left... Items keep their slot until they're used or dropped.
 *
 * Coins stack: a coin slot is an ordinary slot holding one coin entry whose `amount` is the gp.
 * Each side has at most one coin slot (so at most two), holding up to `coinSlotMax` gp. Picking up
 * coins tops up the existing coin slots first, then opens one on a side that has none, at that
 * side's lowest free slot (left first). Whatever doesn't fit is the `leftover`.
 */
import type { ItemDef, ItemSpell, ItemThrown, ItemUse } from "../model/types";
import type { CoinLook } from "../model/coins";
import { coinFields, type FloorItem, type ItemFound } from "../traps/simulate";
import type { MagicFound } from "../traps/detectMagic";
import { withCleanLook } from "../model/items";

export type Side = "left" | "right";

/** One item in the pack: an ItemFound plus where it sits. */
export interface InventoryEntry extends ItemFound {
  /** 0..size-1. Even = left, odd = right. */
  slot: number;
  side: Side;
  /** Math.floor(slot / 2): the row within its side, top first. */
  row: number;
  /** True while it is wielded or worn; absent otherwise. */
  equipped?: true;
}

/** A pack entry as a plain item: without the fields that say where it sits in the pack. */
export function bareItem(entry: ItemFound & Partial<InventoryEntry>): ItemFound {
  const { slot: _slot, side: _side, row: _row, equipped: _equipped, ...item } = entry;
  return item;
}

/** The `inventory` load option. */
export interface InventoryOptions {
  /** Slots on each side, a whole number 1..32. Default 8 (16 slots). */
  slotsPerSide?: number;
  /** Most gp one coin slot holds, a whole number of at least 1. Default 1000. */
  coinSlotMax?: number;
}

/**
 * useItem()'s result. `found`: what a Detect magic item revealed (only on those items; see detectMagic()).
 * `equipped`: set for weapons and worn items only: true = now in use, false = taken off.
 */
export type UseResult =
  | { ok: true; text: string; found?: MagicFound[]; equipped?: boolean }
  | { ok: false; reason: "missing" | "notUsable" | "unhurt" | "busy" };

/**
 * throwItem()'s result. ok: `target` is the monster hit, `effect` what the potion did, `empty` the
 * empty bottle that landed in the monster's cell (null when the item leaves none). Refusals pass no
 * turn: "missing" (not in the pack), "notThrowable" (no throw effect), "noTarget" (no monster in the
 * faced cell), "alreadyCharmed" (a philter at a charmed monster), "busy" (paused, mid-action, dead or loading).
 */
export type ThrowResult =
  | { ok: true; text: string; target: string; effect: ItemThrown["effect"]; empty: FloorItem | null }
  | { ok: false; reason: "missing" | "notThrowable" | "noTarget" | "alreadyCharmed" | "busy" };

/** A monster a spell hit: the damage it took, its HP after it and whether it died (a charm: amount 0). */
export interface SpellHit { id: string; amount: number; hp: number; dead: boolean }

/** A monster castItem() could aim at now (spellTargets()): the one it picks by itself comes first. */
export interface SpellTarget { id: string; name: string; x: number; z: number; hostile: boolean }

/** What a casting did, as castItem() resolves and "spellcast" reports. Only the fields of its effect are there. */
export interface SpellResult {
  effect: ItemSpell["effect"];
  /** The log line. */
  text: string;
  /** Castings left in the item (0 = spent, or used up). */
  charges: number;
  /** The monster it was cast at; absent for one cast at a cell without a monster. */
  target?: string;
  /** Every monster hit, the target first; may be empty for one cast at a cell. */
  hits?: SpellHit[];
  /** HP the party got back. */
  healed?: number;
  /** What a Detect magic spell revealed. */
  found?: MagicFound[];
}

/**
 * castItem()'s result. Refusals pass no turn and use no charge: "missing" (not in the pack), "notCastable" (no
 * spell), "noCharges" (spent), "noTarget" (no monster in range and sight, or not the one or the cell asked for),
 * "alreadyCharmed", "unhurt" (a Heal at full HP) and "busy" (paused, mid-action, dead or loading).
 */
export type CastResult =
  | ({ ok: true } & SpellResult)
  | { ok: false; reason: "missing" | "notCastable" | "noCharges" | "noTarget" | "alreadyCharmed" | "unhurt" | "busy" };

/** dropItem()'s result. "key": keys can't be dropped. "busy": paused, busy, dead or loading. */
export type DropResult = "ok" | "missing" | "key" | "busy";

export const DEFAULT_SLOTS_PER_SIDE = 8;
export const MAX_SLOTS_PER_SIDE = 32;
export const DEFAULT_COIN_SLOT_MAX = 1000;

export const sideOf = (slot: number): Side => (slot % 2 === 0 ? "left" : "right");
export const rowOf = (slot: number): number => Math.floor(slot / 2);

/** What add() did: new entries, entries whose contents changed (coin slots), and gp that didn't fit. */
export interface AddResult {
  added: InventoryEntry[];
  changed: InventoryEntry[];
  /** Coins only: gp that didn't fit (0 when it all went in). */
  leftover: number;
}

export interface Inventory {
  /** Total slots (2 × slotsPerSide). */
  readonly size: number;
  readonly coinSlotMax: number;
  /** Every entry (copies), sorted by slot. */
  entries(): InventoryEntry[];
  /** One entry by uid (a copy), or undefined. */
  get(uid: string): InventoryEntry | undefined;
  freeSlots(): number;
  /** Would add() take any of it? Coins: room in a coin slot, or a free slot on a side with no coin slot. */
  canFit(item: ItemFound): boolean;
  /** Put an item in the pack (see AddResult). A non-coin that doesn't fit gives `added: []`. */
  add(item: ItemFound): AddResult;
  /** Take an entry out by uid; null if it isn't there. */
  remove(uid: string): InventoryEntry | null;
  /**
   * Swap the entry `uid` for `item` (which brings its own uid), in the same slot. Null when `uid`
   * isn't there; the new entry otherwise. If the item can't sit in the old slot (coins), it is
   * removed then added (it may then land elsewhere, or be lost when the pack is full: null).
   */
  replace(uid: string, item: ItemFound): InventoryEntry | null;
  /**
   * Split `amount` gp (default: all of it; clamped to what's held) off a coin slot as a new pile
   * (uid `coins_drop_<n>`). `entry` is the coin slot afterwards, or null when it emptied. Null for
   * an unknown uid or a non-coin entry.
   */
  takeCoins(uid: string, amount?: number): { pile: ItemFound; entry: InventoryEntry | null } | null;
  /** Does any entry have this catalogue id? (Locked doors' keys.) */
  holds(defId: string): boolean;
  /**
   * Mark the entry `uid` as wielded or worn, or not; returns the new entry, null (and no change) for an
   * unknown uid. It knows nothing of gear slots: the session keeps one item in each.
   */
  setEquipped(uid: string, on: boolean): InventoryEntry | null;
  /** Set the spell charges left in the entry `uid`; returns the new entry, null (and no change) for an unknown uid. */
  setCharges(uid: string, charges: number): InventoryEntry | null;
  /** Empty the pack and restart the coin uid counter. */
  clear(): void;
  /** The pack's contents (entries with their slots) and coin uid counter, as plain JSON data (a checkpoint). */
  snapshot(): PackSnapshot;
  /** Replace the contents and coin counter with a snapshot. Validated first (see validatePackSnapshot); nothing changes on a throw. */
  restore(s: PackSnapshot): void;
}

/** The pack as a checkpoint saves it (Inventory.snapshot). */
export interface PackSnapshot {
  entries: InventoryEntry[];
  /** The coin uid counter (`coins_<n>`, `coins_drop_<n>`), so uids stay unique after a restore. */
  coinSeq: number;
}

const OPTIONAL_TEXT = ["baseName", "article", "quality", "qualityWord", "qualitySymbol"] as const;

/**
 * Check a saved pack (throws a readable Error): entries with unique uids in distinct slots 0..size-1
 * (a save from a game with a bigger pack throws), the item fields of the right types, and a whole
 * coinSeq of at least 0.
 */
export function validatePackSnapshot(v: unknown, size: number): asserts v is PackSnapshot {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("Roguelike: saved pack must be an object { entries, coinSeq }");
  const o = v as Record<string, unknown>;
  if (typeof o.coinSeq !== "number" || !Number.isInteger(o.coinSeq) || o.coinSeq < 0) throw new Error(`Roguelike: saved pack coinSeq must be a whole number of at least 0 (got ${String(o.coinSeq)})`);
  if (!Array.isArray(o.entries)) throw new Error("Roguelike: saved pack entries must be a list");
  const slotsUsed = new Set<number>();
  const uids = new Set<string>();
  for (const e of o.entries as unknown[]) {
    if (!e || typeof e !== "object" || Array.isArray(e)) throw new Error("Roguelike: every saved pack entry must be an object");
    const it = e as Record<string, unknown>;
    const what = typeof it.uid === "string" ? `saved pack item "${it.uid}"` : "a saved pack item";
    if (typeof it.uid !== "string" || !it.uid) throw new Error("Roguelike: every saved pack item needs a uid");
    if (uids.has(it.uid)) throw new Error(`Roguelike: saved pack lists "${it.uid}" twice`);
    uids.add(it.uid);
    if (typeof it.slot !== "number" || !Number.isInteger(it.slot) || it.slot < 0) throw new Error(`Roguelike: ${what} has a bad slot (${String(it.slot)})`);
    if (it.slot >= size) throw new Error(`Roguelike: ${what} is in slot ${it.slot}, but this pack has only ${size} slots`);
    if (slotsUsed.has(it.slot)) throw new Error(`Roguelike: saved pack has two items in slot ${it.slot}`);
    slotsUsed.add(it.slot);
    if (it.defId !== null && typeof it.defId !== "string") throw new Error(`Roguelike: ${what} defId must be text or null`);
    for (const k of ["name", "sprite", "kind"] as const) if (typeof it[k] !== "string") throw new Error(`Roguelike: ${what} ${k} must be text`);
    for (const k of ["valueTier", "value", "slots"] as const) if (typeof it[k] !== "number" || !Number.isFinite(it[k])) throw new Error(`Roguelike: ${what} ${k} must be a finite number`);
    if (it.amount !== undefined && (typeof it.amount !== "number" || !Number.isFinite(it.amount))) throw new Error(`Roguelike: ${what} amount must be a finite number`);
    if (it.charges !== undefined && (typeof it.charges !== "number" || !Number.isInteger(it.charges) || it.charges < 0)) throw new Error(`Roguelike: ${what} charges must be a whole number of at least 0`);
    if (it.equipped !== undefined && it.equipped !== true) throw new Error(`Roguelike: ${what} equipped must be true or absent`);
    for (const k of OPTIONAL_TEXT) if (it[k] !== undefined && typeof it[k] !== "string") throw new Error(`Roguelike: ${what} ${k} must be text`);
  }
}

const isCoins = (item: Pick<ItemFound, "kind">) => item.kind === "coins";
export const gpOf = (item: ItemFound) => Math.max(0, Math.round(item.amount ?? item.value ?? 0));

function wholeNumber(v: unknown, what: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max)
    throw new Error(`inventory.${what} must be a whole number from ${min} to ${max === Infinity ? "up" : max} (got ${String(v)})`);
  return v;
}

/** Validate the `inventory` option (throws a readable Error) and fill in the defaults. */
export function inventoryOptions(opts: InventoryOptions | undefined): Required<InventoryOptions> {
  if (opts !== undefined && (opts === null || typeof opts !== "object" || Array.isArray(opts)))
    throw new Error("inventory must be an object like { slotsPerSide: 8, coinSlotMax: 1000 }");
  const o = opts ?? {};
  for (const k of Object.keys(o))
    if (k !== "slotsPerSide" && k !== "coinSlotMax") throw new Error(`inventory has no option "${k}" (slotsPerSide, coinSlotMax)`);
  return {
    slotsPerSide: o.slotsPerSide === undefined ? DEFAULT_SLOTS_PER_SIDE : wholeNumber(o.slotsPerSide, "slotsPerSide", 1, MAX_SLOTS_PER_SIDE),
    coinSlotMax: o.coinSlotMax === undefined ? DEFAULT_COIN_SLOT_MAX : wholeNumber(o.coinSlotMax, "coinSlotMax", 1, Infinity),
  };
}

/**
 * Slots one item needs. Every item takes 1 slot for now; bulky items (ItemDef.slots > 1) could
 * later return item.slots here behind an option (off by default) and claim consecutive rows on one side.
 */
const slotsNeeded = (_item: ItemFound): number => 1;

export function createInventory(opts?: InventoryOptions, coins?: CoinLook): Inventory {
  const { slotsPerSide, coinSlotMax } = inventoryOptions(opts);
  const size = slotsPerSide * 2;
  const slots = new Map<number, ItemFound>();
  const equipped = new Set<string>();
  let coinSeq = 0;

  const entryOf = (slot: number, item: ItemFound): InventoryEntry => ({
    ...item, slot, side: sideOf(slot), row: rowOf(slot), ...(equipped.has(item.uid) ? { equipped: true as const } : {}),
  });
  const free = (): number[] => {
    const out: number[] = [];
    for (let s = 0; s < size; s++) if (!slots.has(s)) out.push(s);
    return out;
  };
  const lowestFree = (side?: Side) => free().find((s) => side === undefined || sideOf(s) === side);
  const coinSlots = () => [...slots].filter(([, it]) => isCoins(it)).map(([s]) => s).sort((a, b) => a - b);
  /** Sides with no coin slot that still have a free slot, left first. */
  const openCoinSides = (): Side[] => {
    const used = new Set(coinSlots().map(sideOf));
    return (["left", "right"] as const).filter((side) => !used.has(side) && lowestFree(side) !== undefined);
  };
  const coinItem = (uid: string, gp: number): ItemFound => ({ uid, defId: null, ...coinFields(gp, coins), slots: 1 });
  const findSlot = (uid: string) => [...slots].find(([, it]) => it.uid === uid)?.[0];

  function addCoins(gp: number): AddResult {
    let left = gp;
    const added: InventoryEntry[] = [];
    const changed: InventoryEntry[] = [];
    for (const s of coinSlots()) {
      if (left <= 0) break;
      const it = slots.get(s)!;
      const take = Math.min(coinSlotMax - gpOf(it), left);
      if (take <= 0) continue;
      const next = coinItem(it.uid, gpOf(it) + take);
      slots.set(s, next);
      changed.push(entryOf(s, next));
      left -= take;
    }
    for (const side of openCoinSides()) {
      if (left <= 0) break;
      const s = lowestFree(side)!;
      const take = Math.min(coinSlotMax, left);
      const it = coinItem(`coins_${++coinSeq}`, take);
      slots.set(s, it);
      added.push(entryOf(s, it));
      left -= take;
    }
    return { added, changed, leftover: left };
  }

  return {
    size,
    coinSlotMax,
    entries: () => [...slots].sort(([a], [b]) => a - b).map(([s, it]) => entryOf(s, it)),
    get(uid) {
      const s = findSlot(uid);
      return s === undefined ? undefined : entryOf(s, slots.get(s)!);
    },
    freeSlots: () => size - slots.size,
    canFit(item) {
      if (isCoins(item)) return coinSlots().some((s) => gpOf(slots.get(s)!) < coinSlotMax) || openCoinSides().length > 0;
      return free().length >= slotsNeeded(item);
    },
    add(item) {
      if (isCoins(item)) return addCoins(gpOf(item));
      const s = lowestFree();
      if (s === undefined) return { added: [], changed: [], leftover: 0 };
      const it = bareItem(item);
      slots.set(s, it);
      return { added: [entryOf(s, it)], changed: [], leftover: 0 };
    },
    remove(uid) {
      const s = findSlot(uid);
      if (s === undefined) return null;
      const e = entryOf(s, slots.get(s)!);
      slots.delete(s);
      equipped.delete(uid);
      return e;
    },
    replace(uid, item) {
      const s = findSlot(uid);
      if (s === undefined) return null;
      equipped.delete(uid);
      if (isCoins(item) || slotsNeeded(item) > 1) {
        slots.delete(s);
        return this.add(item).added[0] ?? null;
      }
      const it = bareItem(item);
      slots.set(s, it);
      return entryOf(s, it);
    },
    takeCoins(uid, amount) {
      const s = findSlot(uid);
      const it = s === undefined ? undefined : slots.get(s);
      if (s === undefined || !it || !isCoins(it)) return null;
      const held = gpOf(it);
      const n = Math.max(0, Math.min(held, amount === undefined ? held : Math.round(amount)));
      const pile = coinItem(`coins_drop_${++coinSeq}`, n);
      if (held - n <= 0) {
        slots.delete(s);
        return { pile, entry: null };
      }
      const next = coinItem(it.uid, held - n);
      slots.set(s, next);
      return { pile, entry: entryOf(s, next) };
    },
    holds: (defId) => [...slots.values()].some((it) => it.defId === defId),
    setEquipped(uid, on) {
      const s = findSlot(uid);
      if (s === undefined) return null;
      if (on) equipped.add(uid);
      else equipped.delete(uid);
      return entryOf(s, slots.get(s)!);
    },
    setCharges(uid, charges) {
      const s = findSlot(uid);
      if (s === undefined) return null;
      const next = { ...slots.get(s)!, charges };
      slots.set(s, next);
      return entryOf(s, next);
    },
    clear() {
      equipped.clear();
      slots.clear();
      coinSeq = 0;
    },
    snapshot: () => ({
      entries: [...slots].sort(([a], [b]) => a - b).map(([s, it]) => entryOf(s, it)),
      coinSeq,
    }),
    restore(snap) {
      validatePackSnapshot(snap, size);
      slots.clear();
      equipped.clear();
      for (const e of snap.entries) {
        slots.set(e.slot, withCleanLook(bareItem(e)));
        if (e.equipped) equipped.add(e.uid);
      }
      coinSeq = snap.coinSeq;
    },
  };
}

/** What using an item would do: the HP to add to the party's pool, whether it detects magic, the empty bottle left, and the log text. */
export type UseEffect =
  | { ok: true; text: string; heal: number; detectMagic: boolean; empty?: string }
  | { ok: false; reason: "notUsable" | "unhurt" };

/**
 * Pure: what using `item` does to the party, from its catalogue `use` (look it up by defId).
 * Not a consumable, or neither a `use.heal` nor `use.detectMagic` → "notUsable". A Heal without
 * Detect magic and the party unhurt (at full HP, or down) → "unhurt". Otherwise `heal` is the HP to add
 * to the pool, min(use.heal, maxHp − hp) (0 when unhurt, down or it has no Heal), `detectMagic` says whether
 * it detects magic, and `empty` is `use.empty` (the item left behind); the text is `use.text`, else
 * "You use the <baseName>." (the name without its article).
 */
export function itemUseEffect(item: Pick<ItemFound, "kind" | "name" | "baseName">, use: ItemUse | undefined, party: { hp: number; maxHp: number }): UseEffect {
  const heal = use?.heal !== undefined && use.heal >= 1 ? use.heal : 0;
  const detectMagic = use?.detectMagic === true;
  if (item.kind !== "consumable" || (!heal && !detectMagic)) return { ok: false, reason: "notUsable" };
  const hurt = party.hp > 0 && party.hp < party.maxHp;
  if (heal && !detectMagic && !hurt) return { ok: false, reason: "unhurt" };
  const healed = heal && hurt ? Math.min(heal, party.maxHp - party.hp) : 0;
  return {
    ok: true,
    text: use?.text || `You use the ${item.baseName ?? item.name}.`,
    heal: healed,
    detectMagic,
    ...(use?.empty ? { empty: use.empty } : {}),
  };
}

/** What throwing a pack item does (pure): its effect and log line, or "notThrowable" (not a consumable, or no `thrown`). */
export type ThrowEffect =
  | { ok: true; effect: ItemThrown["effect"]; text: string }
  | { ok: false; reason: "notThrowable" };

/** The throw effect of `item` given its catalogue `thrown`. The default text is "You throw the <baseName>.". */
export function itemThrowEffect(item: Pick<ItemFound, "kind" | "name" | "baseName">, thrown: ItemThrown | undefined): ThrowEffect {
  if (item.kind !== "consumable" || !thrown || (thrown.effect !== "poison" && thrown.effect !== "charm")) return { ok: false, reason: "notThrowable" };
  return { ok: true, effect: thrown.effect, text: thrown.text || `You throw the ${item.baseName ?? item.name}.` };
}

/** The catalogue's `thrown` for an item (by defId), if any. */
export function itemThrownOf(item: Pick<ItemFound, "defId">, itemById: ReadonlyMap<string, ItemDef>): ItemThrown | undefined {
  return item.defId ? itemById.get(item.defId)?.thrown : undefined;
}

/** The catalogue's `use` for an item (by defId), if any. */
export function itemUseOf(item: Pick<ItemFound, "defId">, itemById: ReadonlyMap<string, ItemDef>): ItemUse | undefined {
  return item.defId ? itemById.get(item.defId)?.use : undefined;
}

/** What changed between two pack listings (by uid): new entries, gone entries, and entries whose slot or contents changed. */
export function diffInventory(before: readonly InventoryEntry[], after: readonly InventoryEntry[]): { added: InventoryEntry[]; removed: InventoryEntry[]; changed: InventoryEntry[] } {
  const was = new Map(before.map((e) => [e.uid, e]));
  const now = new Set(after.map((e) => e.uid));
  const same = (a: InventoryEntry, b: InventoryEntry) =>
    a.slot === b.slot && a.amount === b.amount && a.value === b.value && a.name === b.name && a.sprite === b.sprite && a.valueTier === b.valueTier && a.quality === b.quality && a.equipped === b.equipped && a.charges === b.charges;
  return {
    added: after.filter((e) => !was.has(e.uid)),
    removed: before.filter((e) => !now.has(e.uid)),
    changed: after.filter((e) => was.has(e.uid) && !same(was.get(e.uid)!, e)),
  };
}
