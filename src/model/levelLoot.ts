// What the party can carry off a level, in gp, and tools to change it: the Dungeon window's Loot section. Values are
// averages of what the game rolls (rollContents in src/traps/simulate.ts). The tools change a level in place; the
// store makes them undoable. Pure.
import type { ItemDef, Level, PlacedObject, Project } from "./types";
import { isDestructible } from "../traps/registry";
import { formatDice, parseDice, type Rng } from "../traps/dice";
import { MAX_PLACED_GOLD, TIER_VALUES, adHocItem, itemIdsOf, placedItemGold } from "./items";
import { levelDepth } from "./ops";
import { QUALITIES, qualityValue, qualityWeights } from "./quality";

/** The average of the OSE gem table (gemValue in src/traps/simulate.ts). */
export const MEAN_GEM = 194.5;

/** One line of the list: containers of a type, a catalogue item on the floor, coins on the floor, or what is dropped. */
export interface LootGroup { key: string; label: string; count: number; coins: number; gems: number; items: number; /** The items held inside, by name, dearest first. */ held: HeldItem[] }
/** `key`: `id:` and the catalogue id, or `name:` and the name of one that isn't in the catalogue. */
export interface HeldItem { key: string; name: string; count: number; worth: number }
export interface LevelLoot { groups: LootGroup[]; coins: number; gems: number; items: number; total: number; /** Items held that aren't in the catalogue. */ missing: number }

const DELETED = "deleted item";
const DROPS = "drops";
const FLOOR_COINS = "coins";

/** The average roll; invalid dice roll 0, as in the game. */
export function meanDice(text: unknown): number {
  const d = typeof text === "string" || typeof text === "number" ? parseDice(String(text)) : null;
  return d ? Math.max(0, (d.count * (d.sides + 1)) / 2 + d.modifier) : 0;
}

/** Dice with about this average, of the same kind where they can be (3d6 halved is 1d6+2), never below 0. */
export function diceWithMean(text: unknown, mean: number): string {
  const d = typeof text === "string" || typeof text === "number" ? parseDice(String(text)) : null;
  if (!(mean >= 0.5)) return "0";
  if (!d || d.count === 0) return String(Math.round(mean));
  const die = (d.sides + 1) / 2;
  const was = meanDice(text);
  const count = Math.min(100, Math.floor(was > 0 ? (d.count * mean) / was : mean / die));
  if (count >= 1 && count * die <= mean + 0.5) return formatDice({ count, sides: d.sides, modifier: Math.max(0, Math.round(mean - count * die)) });
  // Less than one of its dice: a smaller one.
  const sides = Math.min(1000, Math.round(2 * mean - 1));
  return sides >= 2 ? `1d${sides}` : "1";
}

/** The average worth of a new instance of the item at that depth. */
export function meanItemValue(def: Pick<ItemDef, "valueTier" | "value" | "variableQuality">, depth: number): number {
  const base = typeof def.value === "number" && Number.isFinite(def.value) && def.value >= 0 ? def.value : def.valueTier === 0 ? 0.5 : TIER_VALUES[def.valueTier];
  if (!def.variableQuality) return base;
  const weights = qualityWeights(depth);
  return QUALITIES.reduce((sum, q, i) => sum + (qualityValue(base, q) * weights[i]) / 100, 0);
}

/** Which line an object counts on, or null when it holds no loot. */
function groupOf(o: PlacedObject): string | null {
  if (o.kind === "loot") return `loot:${typeof o.props.type === "string" && o.props.type ? o.props.type : "container"}`;
  if (o.kind === "item") return typeof o.props.itemId === "string" && o.props.itemId ? `item:${o.props.itemId}` : FLOOR_COINS;
  return (o.kind === "monster" || isDestructible(o)) && itemIdsOf({ itemIds: o.props.dropItemIds }).length ? DROPS : null;
}

/** The catalogue by lower-case name; the first of a name wins, as in the game. */
const itemsByName = (project: Project) => new Map([...project.items].reverse().map((d) => [d.name.trim().toLowerCase(), d]));
const keyOfName = (byName: ReadonlyMap<string, ItemDef>, name: string) => {
  const def = byName.get(name.toLowerCase());
  return def ? `id:${def.id}` : `name:${name.toLowerCase()}`;
};

export function levelLoot(project: Project, level: Level): LevelLoot {
  const depth = levelDepth(project.levels, level.id);
  const byId = new Map(project.items.map((d) => [d.id, d]));
  const byName = itemsByName(project);
  const groups = new Map<string, LootGroup>();
  let missing = 0;
  const hold = (g: LootGroup, key: string, name: string, worth: number) => {
    g.items += worth;
    const same = g.held.find((h) => h.key === key);
    if (same) { same.count++; same.worth += worth; } else g.held.push({ key, name, count: 1, worth });
  };
  const holdIds = (g: LootGroup, ids: readonly string[]) => {
    for (const id of ids) {
      const def = byId.get(id);
      if (!def) missing++;
      hold(g, `id:${id}`, def?.name ?? DELETED, def ? meanItemValue(def, depth) : 0);
    }
  };
  for (const o of level.objects) {
    const key = groupOf(o);
    if (key === null) continue;
    const label = key === FLOOR_COINS ? "coins on the floor" : key === DROPS ? "dropped when slain or broken"
      : key.startsWith("item:") ? `${byId.get(key.slice(5))?.name ?? DELETED} (floor)` : key.slice(5);
    const g = groups.get(key) ?? { key, label, count: 0, coins: 0, gems: 0, items: 0, held: [] };
    groups.set(key, g);
    g.count++;
    if (key === FLOOR_COINS) g.coins += placedItemGold(o.props);
    else if (o.kind === "item") holdIds(g, [key.slice(5)]);
    else if (o.kind === "loot") {
      g.coins += meanDice(o.props.gold);
      g.gems += meanDice(o.props.gems) * MEAN_GEM;
      holdIds(g, itemIdsOf(o.props));
      for (const name of (typeof o.props.items === "string" ? o.props.items : "").split(",").map((t) => t.trim()).filter(Boolean))
        {
          const def = byName.get(name.toLowerCase());
          hold(g, keyOfName(byName, name), def?.name ?? name, meanItemValue(def ?? adHocItem(name), depth));
        }
    } else holdIds(g, itemIdsOf({ itemIds: o.props.dropItemIds }));
  }
  for (const g of groups.values()) g.held.sort((a, b) => b.worth - a.worth || a.name.localeCompare(b.name));
  const list = [...groups.values()].sort((a, b) => groupTotal(b) - groupTotal(a) || b.count - a.count || a.label.localeCompare(b.label));
  const sum = (part: "coins" | "gems" | "items") => list.reduce((n, g) => n + g[part], 0);
  const [coins, gems, items] = [sum("coins"), sum("gems"), sum("items")];
  return { groups: list, coins, gems, items, total: coins + gems + items, missing };
}

export const groupTotal = (g: Pick<LootGroup, "coins" | "gems" | "items">): number => g.coins + g.gems + g.items;

/** The objects of one line of the list, or of every line (null). */
const inScope = (level: Level, scope: string | null) => level.objects.filter((o) => { const g = groupOf(o); return g !== null && (scope === null || g === scope); });
const holdsCoins = (o: PlacedObject) => o.kind === "loot" || groupOf(o) === FLOOR_COINS;
const coinsOf = (o: PlacedObject) => (o.kind === "loot" ? meanDice(o.props.gold) : placedItemGold(o.props));

/**
 * Change the coins of the scope so that they come to about `target` gp on average, each pile in proportion; with no
 * coins at all, the containers share it evenly. The rounding of one is made up by the next. Returns how many changed.
 */
export function setCoins(level: Level, scope: string | null, target: number): number {
  const piles = inScope(level, scope).filter(holdsCoins);
  const now = piles.reduce((sum, o) => sum + coinsOf(o), 0);
  let changed = 0;
  let owed = 0;
  for (const o of piles) {
    const want = (now > 0 ? (coinsOf(o) * target) / now : target / piles.length) + owed;
    const before = o.props.gold;
    if (o.kind === "loot") o.props.gold = now > 0 && coinsOf(o) === 0 ? before : diceWithMean(before, want);
    else o.props.gold = Math.max(1, Math.min(MAX_PLACED_GOLD, Math.round(want)));
    owed = want - coinsOf(o);
    if (o.props.gold !== before) changed++;
  }
  return changed;
}

/** A random share of the list, rounded. */
function share<T>(list: readonly T[], percent: number, rng: Rng): T[] {
  const left = [...list];
  const out: T[] = [];
  for (let n = Math.round((list.length * percent) / 100); n > 0; n--) out.push(...left.splice(Math.floor(rng() * left.length), 1));
  return out;
}

const holdsItems = (o: PlacedObject) => itemIdsOf(o.props).length > 0 || (typeof o.props.items === "string" && o.props.items.trim() !== "");
const isEmpty = (o: PlacedObject) => meanDice(o.props.gold) === 0 && meanDice(o.props.gems) === 0 && !holdsItems(o);

/** Take the coins and gems out of containers until about this share of the scope's containers is empty. Those with items stay as they are. */
export function emptyContainers(level: Level, scope: string | null, percent: number, rng: Rng): number {
  const all = inScope(level, scope).filter((o) => o.kind === "loot");
  const full = all.filter((o) => !isEmpty(o) && !holdsItems(o));
  const wanted = Math.round((all.length * percent) / 100) - all.filter(isEmpty).length;
  const chosen = wanted > 0 && full.length ? share(full, Math.min(100, (wanted * 100) / full.length), rng) : [];
  for (const o of chosen) { o.props.gold = "0"; o.props.gems = "0"; }
  return chosen.length;
}

/** Remove a share of the scope's containers and floor loot. Anything linked, any key and any container with items stays. */
export function removeLoot(project: Project, level: Level, scope: string | null, percent: number, rng: Rng): number {
  const linked = new Set(level.links.flatMap((l) => [l.from, l.to]));
  const keys = new Set(project.items.filter((d) => d.kind === "key").map((d) => d.id));
  const spare = inScope(level, scope).filter((o) =>
    !linked.has(o.id) && (o.kind === "loot" ? !holdsItems(o) : o.kind === "item" && !keys.has(String(o.props.itemId ?? ""))));
  const gone = new Set(share(spare, percent, rng));
  level.objects = level.objects.filter((o) => !gone.has(o));
  return gone.size;
}

/** Everything held or lying in the scope, by item, dearest first. */
export function itemsHeld(loot: LevelLoot, scope: string | null): HeldItem[] {
  const all = new Map<string, HeldItem>();
  for (const g of loot.groups) if (scope === null || g.key === scope) for (const h of g.held) {
    const same = all.get(h.key);
    if (same) { same.count += h.count; same.worth += h.worth; } else all.set(h.key, { ...h });
  }
  return [...all.values()].sort((a, b) => b.worth - a.worth || a.name.localeCompare(b.name));
}

/**
 * Take up to `count` of an item (HeldItem `key`) out of the scope, the last placed first. One on the floor goes with
 * its links; containers, monsters and furniture stay. Returns what each was taken from, once per item.
 */
export function takeItems(project: Project, level: Level, scope: string | null, key: string, count: number): PlacedObject[] {
  const byName = itemsByName(project);
  const from: PlacedObject[] = [];
  const gone = new Set<string>();
  for (const o of inScope(level, scope).reverse()) {
    const keep = (its: string) => {
      if (its !== key || from.length >= count) return true;
      from.push(o);
      return false;
    };
    if (o.kind === "item") {
      if (o.props.itemId && !keep(`id:${String(o.props.itemId)}`)) gone.add(o.id);
      continue;
    }
    const prop = o.kind === "loot" ? "itemIds" : "dropItemIds";
    const ids = itemIdsOf({ itemIds: o.props[prop] });
    const left = ids.filter((id) => keep(`id:${id}`));
    if (left.length < ids.length) o.props[prop] = left;
    if (o.kind !== "loot" || typeof o.props.items !== "string") continue;
    const names = o.props.items.split(",").map((t) => t.trim()).filter(Boolean);
    const stay = names.filter((name) => keep(keyOfName(byName, name)));
    if (stay.length < names.length) o.props.items = stay.join(", ");
  }
  level.objects = level.objects.filter((o) => !gone.has(o.id));
  level.links = level.links.filter((k) => !gone.has(k.from) && !gone.has(k.to));
  return from;
}
