/**
 * Item quality by dungeon depth, item names with articles, and the catalogue built from the
 * item atlas's frame names. Pure (no DOM), so the runtime bundle, the simulator and tests can
 * all import it.
 *
 * Frame names look like `items/<gp> [{v} ]<name>`: the 4-digit prefix is the base gp value and
 * `{v}` marks an item whose quality is rolled when an instance spawns (deeper = better odds).
 */
import type { ItemDef, ItemKind, ItemThrown, Level } from "./types";
import itemsJson from "../assets/items.json";
import { DEFAULT_COIN_LOOK } from "./coins";

export type QualityId = "ordinary" | "wellCrafted" | "finelyCrafted" | "superior" | "exceptional" | "masterful";

export interface QualityDef {
  id: QualityId;
  /** Shown before the name ("" for ordinary). */
  word: string;
  /** Wraps the item name on both sides ("" for ordinary). */
  symbol: string;
  multiplier: number;
  bonus: number;
}

/** Worst first. Value = round(base × multiplier + bonus). */
export const QUALITIES: readonly QualityDef[] = [
  { id: "ordinary", word: "", symbol: "", multiplier: 1, bonus: 0 },
  { id: "wellCrafted", word: "well-crafted", symbol: "-", multiplier: 1.1, bonus: 3 },
  { id: "finelyCrafted", word: "finely-crafted", symbol: "+", multiplier: 1.2, bonus: 6 },
  { id: "superior", word: "superior", symbol: "*", multiplier: 1.333, bonus: 10 },
  { id: "exceptional", word: "exceptional", symbol: "≡", multiplier: 1.5, bonus: 15 },
  { id: "masterful", word: "masterful", symbol: "☼", multiplier: 2, bonus: 30 },
];

const QUALITY_BY_ID = new Map<string, QualityDef>(QUALITIES.map((q) => [q.id, q]));

/** The quality with this id, or undefined. */
export function qualityById(id: string): QualityDef | undefined {
  return QUALITY_BY_ID.get(id);
}

/** Percent weights per depth (rows 1..8, each summing to 100), in QUALITIES order. */
const DEPTH_WEIGHTS: readonly (readonly number[])[] = [
  [90, 8, 2, 0, 0, 0],
  [80, 13, 5, 2, 0, 0],
  [70, 17, 8, 4, 1, 0],
  [58, 20, 11, 7, 3, 1],
  [46, 22, 14, 10, 6, 2],
  [35, 22, 16, 13, 9, 5],
  [25, 21, 18, 15, 12, 9],
  [18, 19, 18, 17, 15, 13],
];

/** Deepest row of the weight table; anything deeper uses it. */
export const MAX_WEIGHT_DEPTH = DEPTH_WEIGHTS.length;

/**
 * The six quality weights (percent, QUALITIES order) at `depth`. A non-integer or < 1 depth
 * counts as 1; deeper than 8 uses the depth-8 row.
 */
export function qualityWeights(depth: number): number[] {
  const d = Number.isInteger(depth) && depth >= 1 ? Math.min(depth, MAX_WEIGHT_DEPTH) : 1;
  return [...DEPTH_WEIGHTS[d - 1]!];
}

/** One rng draw against the depth's cumulative weights. */
export function rollQuality(depth: number, rng: () => number): QualityDef {
  const weights = qualityWeights(depth);
  const r = rng() * 100;
  let cum = 0;
  let last = QUALITIES[0]!;
  for (let i = 0; i < QUALITIES.length; i++) {
    if (weights[i]! <= 0) continue;
    last = QUALITIES[i]!;
    cum += weights[i]!;
    if (r < cum) return last;
  }
  return last;
}

/** An instance's gp value at quality `q`: round(base × multiplier + bonus), never below 0. */
export function qualityValue(base: number, q: QualityDef): number {
  return Math.max(0, Math.round(base * q.multiplier + q.bonus));
}

/**
 * The value tier for an exact gp value: 0 if ≤ 2, 1 if < 15, 2 if < 60, 3 if < 300, 4 if < 1500,
 * else 5 (roughly the geometric midpoints of TIER_VALUES, so each tier's own value maps back to it).
 */
export function valueTierOf(gp: number): ItemDef["valueTier"] {
  return gp <= 2 ? 0 : gp < 15 ? 1 : gp < 60 ? 2 : gp < 300 ? 3 : gp < 1500 ? 4 : 5;
}

/** "an" before a word starting with a vowel letter (any case), else "a". */
export function autoArticle(nextWord: string): "a" | "an" {
  return /^[aeiou]/i.test(nextWord.trim()) ? "an" : "a";
}

export interface ItemNameParts {
  /** The item's name with no article or quality, used as written. */
  baseName: string;
  /** Absent = automatic a/an; "" = none; anything else is used as written ("some", "a pair of"). */
  article?: string;
  /** Absent or "ordinary" = no word and no symbols. */
  quality?: QualityId;
}

/** The article an item name gets: the given one, else a/an from the word that follows it. */
export function articleFor(parts: ItemNameParts): string {
  const q = parts.quality ? qualityById(parts.quality) : undefined;
  // A custom plain "a"/"an" still follows the word after it, which a quality roll can change ("an superior").
  if (parts.article !== undefined && !/^an?$/i.test(parts.article.trim())) return parts.article;
  return autoArticle(q?.word || parts.baseName);
}

/**
 * The full display name: article, quality word, then the name wrapped in the quality's symbol.
 * "a ceramic vase", "a masterful ☼ceramic vase☼", "an exceptional ≡ceramic vase≡", "gold bars".
 */
export function itemDisplayName(parts: ItemNameParts): string {
  const q = parts.quality ? qualityById(parts.quality) : undefined;
  const core = q?.symbol ? `${q.symbol}${parts.baseName}${q.symbol}` : parts.baseName;
  return [articleFor(parts), q?.word ?? "", core].filter((s) => s !== "").join(" ");
}

export interface ParsedItemFrame {
  sprite: string;
  value: number;
  variableQuality: boolean;
  baseName: string;
}

const FRAME_RE = /^items\/(\d{4}) (\{v\} )?(.+)$/;

/** `items/0030 {v} ceramic vase` → { sprite, value: 30, variableQuality: true, baseName: "ceramic vase" }; null for anything else. */
export function parseItemFrame(name: string): ParsedItemFrame | null {
  if (name.startsWith("items/light")) return null;
  const m = FRAME_RE.exec(name);
  if (!m) return null;
  const baseName = m[3]!.trim();
  if (!baseName) return null;
  return { sprite: name, value: Number(m[1]), variableQuality: !!m[2], baseName };
}

/** Last words that are mass nouns: no article. */
const MASS_NOUNS = new Set(["armor", "armour", "attire"]);

/**
 * The article an atlas item gets: "" (none) when its head noun is plural (ends in "s" but not
 * "ss") or a mass noun (armor, armour, attire); otherwise undefined (automatic a/an). The head
 * noun is the last word, or the word before " of " ("bag of ancient coins" → "bag").
 */
export function atlasArticle(baseName: string): string | undefined {
  const lower = baseName.toLowerCase();
  const ofAt = lower.indexOf(" of ");
  const head = (ofAt > 0 ? lower.slice(0, ofAt) : lower).trim().split(/\s+/).pop() ?? "";
  if (MASS_NOUNS.has(head)) return "";
  if (head.endsWith("s") && !head.endsWith("ss")) return "";
  return undefined;
}

/** The throwable atlas potions: their atlas frame, throw effect and the empty bottle's atlas frame. */
const ATLAS_THROW_FRAMES: readonly { frame: string; effect: ItemThrown["effect"]; emptyFrame: string }[] = [
  { frame: "items/0020 bottle of poison", effect: "poison", emptyFrame: "items/0002 empty medium bottle" },
  { frame: "items/2500 philter of love", effect: "charm", emptyFrame: "items/0003 empty philter bottle" },
];

/** Throw effect by lower-case atlas item name ("bottle of poison" → poison). */
const ATLAS_THROW_NAMES: ReadonlyMap<string, ItemThrown["effect"]> = new Map(
  ATLAS_THROW_FRAMES.map((t) => [parseItemFrame(t.frame)!.baseName.toLowerCase(), t.effect]),
);

const POTION_HEAL: readonly (readonly [string, number])[] = [["tiny", 1], ["small", 2], ["medium", 3], ["large", 4]];

function atlasKind(baseName: string, value: number): { kind: ItemKind; heal?: number; thrown?: ItemThrown } {
  const lower = baseName.toLowerCase();
  if (lower === "key" || lower.endsWith(" key")) return { kind: "key" };
  const throwable = ATLAS_THROW_NAMES.get(lower);
  if (throwable) return { kind: "consumable", thrown: { effect: throwable } };
  if (lower.includes("healing potion")) {
    const heal = POTION_HEAL.find(([size]) => lower.split(/\s+/).includes(size))?.[1] ?? 2;
    return { kind: "consumable", heal };
  }
  if (value <= 3) return { kind: "junk" };
  return { kind: "treasure" };
}

/** The empty bottle each healing potion size leaves behind (atlas frame names). */
const ATLAS_EMPTY_FRAME: Readonly<Record<string, string>> = {
  tiny: "items/0001 empty glass vial",
  small: "items/0001 empty small bottle",
  medium: "items/0002 empty medium bottle",
  large: "items/0002 empty large bottle",
};

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

/** The catalogue id an atlas frame's item gets: `item_<gp>_<name slug>`, e.g. item_0030_ceramic_vase. */
export function atlasItemId(frame: ParsedItemFrame): string {
  return `item_${slug(`${String(frame.value).padStart(4, "0")} ${frame.baseName}`)}`;
}

const emptyIdOf = (frame: string): string => atlasItemId(parseItemFrame(frame)!);

/** Atlas catalogue ids of the four empty healing bottles by potion size (tiny, small, medium, large). */
export const ATLAS_EMPTY_BOTTLE: ReadonlyMap<string, string> = new Map(Object.entries(ATLAS_EMPTY_FRAME).map(([size, frame]) => [size, emptyIdOf(frame)]));

/**
 * The throwable atlas potions by catalogue id (item_0020_bottle_of_poison, item_2500_philter_of_love):
 * their throw effect and the empty-bottle item id they leave on the floor.
 */
export const ATLAS_THROW: ReadonlyMap<string, { effect: ItemThrown["effect"]; empty: string }> = new Map(
  ATLAS_THROW_FRAMES.map((t) => [emptyIdOf(t.frame), { effect: t.effect, empty: emptyIdOf(t.emptyFrame) }]),
);

/** The empty-bottle item id an atlas healing potion (a catalogue item or its sprite) leaves, or undefined when it isn't one. */
export function healingPotionEmpty(item: Pick<ItemDef, "name" | "sprite">): string | undefined {
  const lower = (item.sprite.startsWith("items/") ? (parseItemFrame(item.sprite)?.baseName ?? item.name) : item.name).toLowerCase();
  if (!lower.includes("healing potion")) return undefined;
  const size = lower.split(/\s+/).find((w) => ATLAS_EMPTY_BOTTLE.has(w));
  return size === undefined ? undefined : ATLAS_EMPTY_BOTTLE.get(size);
}

/**
 * The version 14 migration for the throwable atlas potions: a catalogue item whose id is in
 * ATLAS_THROW and that has no `thrown` becomes a consumable with the throw effect, and gets
 * `use.empty` when it has none. Name, sprite, value and the rest are left alone.
 */
export function applyAtlasThrown(items: readonly ItemDef[]): ItemDef[] {
  return items.map((d) => {
    const t = ATLAS_THROW.get(d.id);
    if (!t || d.thrown) return d;
    return { ...d, kind: "consumable", thrown: { effect: t.effect }, use: { ...d.use, empty: d.use?.empty ?? t.empty } };
  });
}

/** Text for the potions the atlas catalogue makes consumable. */
export const ATLAS_POTION_TEXT = "You drink the potion.";

/**
 * One catalogue item per item-atlas frame (frames that don't parse are skipped), sorted by name
 * then value. Ids are deterministic, so adding the atlas items again matches by sprite and id.
 */
export function atlasCatalogue(frameNames: readonly string[]): ItemDef[] {
  const out: ItemDef[] = [];
  // The coin frames draw coin piles and coin slots (coinSprite); as catalogue items they'd be 1-slot treasure, not gp.
  const coinFrames = new Set([...DEFAULT_COIN_LOOK.bands.map((b) => b.sprite), DEFAULT_COIN_LOOK.lots]);
  for (const name of frameNames) {
    const f = parseItemFrame(name);
    if (!f || coinFrames.has(f.sprite)) continue;
    const { kind, heal, thrown } = atlasKind(f.baseName, f.value);
    const item: ItemDef = {
      id: atlasItemId(f),
      name: f.baseName,
      sprite: f.sprite,
      kind,
      valueTier: valueTierOf(f.value),
      slots: 1,
      value: f.value,
    };
    if (f.variableQuality) item.variableQuality = true;
    const article = atlasArticle(f.baseName);
    if (article !== undefined) item.article = article;
    if (heal !== undefined) {
      item.use = { heal, text: ATLAS_POTION_TEXT };
      const empty = healingPotionEmpty(item);
      if (empty) item.use.empty = empty;
    }
    if (thrown) {
      item.thrown = thrown;
      const t = ATLAS_THROW.get(item.id);
      if (t) item.use = { empty: t.empty };
    }
    out.push(item);
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : (a.value ?? 0) - (b.value ?? 0)));
}

/** The item atlas's frame names (src/assets/items.json), in file order. */
export const ITEM_FRAME_NAMES: readonly string[] = Object.keys((itemsJson as { frames: Record<string, unknown> }).frames);

/**
 * Projects saved before v5: the atlas catalogue replaces every other item (the old starter set and
 * hand-made items alike). Items whose id is an atlas id are kept as saved; the rest of the atlas is
 * added (atlas order). References to removed items are cleaned up: loot `itemIds`, monster `dropItemIds` and door
 * `keyItemIds` lose them, and placed Item objects (and any links to them) that used one are removed.
 * Returns the removed item ids too.
 */
export function migrateToAtlasItems(items: readonly ItemDef[], levels: readonly Level[]): { items: ItemDef[]; levels: Level[]; removed: string[] } {
  const atlas = atlasCatalogue(ITEM_FRAME_NAMES);
  const atlasIds = new Set(atlas.map((d) => d.id));
  const saved = new Map(items.filter((d) => atlasIds.has(d.id)).map((d) => [d.id, d]));
  const removed = [...new Set(items.filter((d) => !atlasIds.has(d.id)).map((d) => d.id))];
  const gone = new Set(removed);
  const keep = (ids: unknown) => (Array.isArray(ids) ? ids.filter((id) => !(typeof id === "string" && gone.has(id))) : ids);
  const outLevels = levels.map((l) => {
    const dropped = new Set(
      l.objects.filter((o) => o.kind === "item" && typeof o.props.itemId === "string" && gone.has(o.props.itemId)).map((o) => o.id),
    );
    const objects = l.objects.filter((o) => !dropped.has(o.id)).map((o) => {
      if (o.kind === "loot" && Array.isArray(o.props.itemIds)) return { ...o, props: { ...o.props, itemIds: keep(o.props.itemIds) } };
      if (o.kind === "monster" && Array.isArray(o.props.dropItemIds)) return { ...o, props: { ...o.props, dropItemIds: keep(o.props.dropItemIds) } };
      if (o.kind === "trap" && o.trapType === "door" && Array.isArray(o.props.keyItemIds)) return { ...o, props: { ...o.props, keyItemIds: keep(o.props.keyItemIds) } };
      return o;
    });
    const links = l.links.filter((k) => !dropped.has(k.from) && !dropped.has(k.to));
    return { ...l, objects, links };
  });
  return { items: atlas.map((d) => saved.get(d.id) ?? d), levels: outLevels, removed };
}
