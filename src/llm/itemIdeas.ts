// New items for "New level from a prompt": what to ask barrow for, its reply cleaned into catalogue items (fixed
// effect amounts, value caps, no repeats) for review, and their look for a palette. Untrusted input. Pure apart from
// newId; the project is only read.
import type { ItemDef, ItemKind, ItemThrown, ItemUse, Project } from "../model/types";
import { TIER_LABELS, normaliseItem, type ValueTier } from "../model/items";
import { newId } from "../model/ops";
import { atlasArticle } from "../model/quality";
import type { BarrowSettings } from "./barrowSettings";
import { barrowItems, type ClientOpts, type ItemDoes, type ItemWorth, type ItemsRequest } from "./barrowClient";
import type { BriefLoot, ParsedBrief } from "./briefFit";
import { avoidTerms, isAvoided } from "./catalogue";
import { itemArt, nameKey } from "./furnishSprites";
import { itemGlyphSprite } from "./glyphs";
import { capLively, lookForSprite, parseColour, parseEffects, withOutline, type LookWords } from "./look";

export const MAX_NEW_ITEMS = 12;
export const DEFAULT_NEW_ITEMS = 8;
const MAX_NAME = 40;
const MAX_THEME = 400;
const MAX_EXISTING = 60;

/** One reviewed idea. `def` has no tint or effects yet: newItems adds them for a palette. */
export interface ItemIdea { def: ItemDef; room?: string; words: LookWords }
/** An item to add and place; `room` is a brief room id. */
export interface NewItem { def: ItemDef; room?: string }
export interface ItemsAsk { count: number; theme: string; avoid: string[]; seed: number; model: string }

const WORTH: Readonly<Record<BriefLoot, readonly ItemWorth[]>> = {
  none: ["trivial", "modest"],
  poor: ["trivial", "modest"],
  modest: ["trivial", "modest", "valuable"],
  rich: ["trivial", "modest", "valuable", "rich", "priceless"],
};

/** Maps, so words such as "constructor" are only words. */
const TIERS: ReadonlyMap<unknown, ValueTier> = new Map<unknown, ValueTier>([["trivial", 1], ["modest", 2], ["valuable", 3], ["rich", 4], ["priceless", 5]]);
const KINDS: ReadonlyMap<unknown, ItemKind> = new Map<unknown, ItemKind>([["treasure", "treasure"], ["consumable", "consumable"], ["junk", "junk"]]);

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** True when the project has nothing to find yet: no treasure and no consumable. */
export function wantsItems(project: Project): boolean {
  return !project.items.some((i) => i.kind === "treasure" || i.kind === "consumable");
}

/** The effects to offer: the avoided ones go, and charm needs rich loot. Never empty (barrow refuses that): healing is the last resort. */
function offeredEffects(loot: BriefLoot, avoid: readonly string[]): ItemDoes[] {
  const terms = avoidTerms(avoid);
  const all: ItemDoes[] = ["heal", "detect magic", "poison", ...(loot === "rich" ? ["charm" as const] : [])];
  const kept = all.filter((d) => !isAvoided([d], terms));
  return kept.length ? kept : ["heal"];
}

export function buildItemsRequest(project: Project, brief: ParsedBrief, ask: ItemsAsk): ItemsRequest {
  const count = Number.isFinite(ask.count) ? Math.min(MAX_NEW_ITEMS, Math.max(1, Math.round(ask.count))) : DEFAULT_NEW_ITEMS;
  return {
    seed: ask.seed,
    ...(ask.model ? { model: ask.model } : {}),
    options: { temperature: 0.7, max_tokens: 200 + 60 * count, think: false },
    title: brief.title,
    theme: (brief.theme.trim() || ask.theme.trim() || brief.title).slice(0, MAX_THEME),
    avoid: ask.avoid,
    rooms: brief.rooms.map(({ id, name, type }) => ({ id, name, type })),
    loot: brief.loot,
    count,
    key: true,
    does: offeredEffects(brief.loot, ask.avoid),
    worth: [...WORTH[brief.loot]],
    existing: project.items.slice(0, MAX_EXISTING).map((i) => i.name.slice(0, MAX_NAME)),
  };
}

/** The use or throw effect of a consumable, or null when `does` isn't one the request offers. */
function effectOf(does: unknown, tier: ValueTier, allowed: readonly ItemDoes[]): { use?: ItemUse; thrown?: ItemThrown } | null {
  if (!(allowed as readonly unknown[]).includes(does)) return null;
  switch (does as ItemDoes) {
    case "heal": return { use: { heal: Math.min(4, tier) } };
    case "detect magic": return { use: { detectMagic: true } };
    case "poison": return { thrown: { effect: "poison" } };
    case "charm": return { thrown: { effect: "charm" } };
  }
}

/** Clean barrow's item ideas into catalogue items with fresh ids; what was dropped or changed is a warning. The key comes last. */
export function parseItemIdeas(raw: unknown, req: ItemsRequest, project: Project, spriteNames: readonly string[]): { ideas: ItemIdea[]; warnings: string[] } {
  if (!isPlainObject(raw) || !Array.isArray(raw.items)) return { ideas: [], warnings: ["barrow's items weren't usable"] };
  const warnings: string[] = [];
  const ideas: ItemIdea[] = [];
  const terms = avoidTerms(req.avoid);
  const keyOf = (name: string) => nameKey(name) || name.toLowerCase();
  const names = new Set(project.items.map((i) => keyOf(i.name)));
  const rooms = new Set<unknown>(req.rooms.map((r) => r.id));
  const nameOf = (entry: Record<string, unknown>) => (typeof entry.name === "string" ? entry.name.trim().slice(0, MAX_NAME).trim() : "");
  /** Not avoided and not a repeat; the name is taken from then on. */
  const accept = (name: string): boolean => {
    if (isAvoided([name], terms)) { warnings.push(`Dropped "${name}": on the avoid list`); return false; }
    const key = keyOf(name);
    if (names.has(key)) { warnings.push(`Dropped "${name}": there is already one`); return false; }
    names.add(key);
    return true;
  };
  const define = (name: string, kind: ItemKind, rest: Partial<ItemDef>) =>
    normaliseItem({ id: newId("item"), name, sprite: itemArt(name, spriteNames) ?? itemGlyphSprite(name, kind), kind, article: atlasArticle(name), ...rest });

  let priceless = false, charmed = false;
  for (const entry of raw.items.slice(0, req.count)) {
    if (!isPlainObject(entry)) continue;
    const name = nameOf(entry);
    if (!name) continue;
    let kind = KINDS.get(entry.kind);
    if (!kind) { warnings.push(`Dropped "${name}": unknown kind`); continue; }
    if (!accept(name)) continue;

    let tier: ValueTier = 0;
    if (kind !== "junk") {
      const allowed = (req.worth as readonly unknown[]).includes(entry.worth);
      tier = TIERS.get(allowed || !TIERS.has(entry.worth) ? entry.worth : req.worth[req.worth.length - 1]) ?? 1;
      if (tier === 5 && priceless) tier = 4;
      if (tier === 5) priceless = true;
    }

    let effect: ReturnType<typeof effectOf> = null;
    if (kind === "consumable") {
      effect = entry.does === "charm" && charmed ? null : effectOf(entry.does, tier, req.does);
      if (effect?.thrown?.effect === "charm") charmed = true;
      if (!effect) {
        kind = "treasure";
        warnings.push(`"${name}" has no usable effect; made it treasure`);
      }
    }

    ideas.push({
      def: define(name, kind, { valueTier: tier, slots: entry.size === "bulky" ? 2 : 1, ...effect, ...(kind === "treasure" ? { variableQuality: true } : {}) }),
      ...(rooms.has(entry.room) ? { room: entry.room as string } : {}),
      words: { colour: parseColour(entry.colour), effects: parseEffects(entry.effects) },
    });
  }

  if (req.key && isPlainObject(raw.key)) {
    const name = nameOf(raw.key);
    if (name && accept(name)) ideas.push({ def: define(name, "key", { valueTier: 1, slots: 1 }), words: { colour: parseColour(raw.key.colour) } });
  }

  const words = capLively(ideas.map((i) => i.words));
  return { ideas: ideas.map((idea, i) => ({ ...idea, words: words[i] })), warnings };
}

/** Ask barrow for items that suit the brief. Errors go to the caller. */
export async function askForItems(
  settings: BarrowSettings, project: Project, brief: ParsedBrief, ask: ItemsAsk, spriteNames: readonly string[], opts?: ClientOpts,
): Promise<{ ideas: ItemIdea[]; warnings: string[] }> {
  const req = buildItemsRequest(project, brief, ask);
  const res = await barrowItems(settings, req, opts);
  const { ideas, warnings } = parseItemIdeas(res.plan, req, project, spriteNames);
  return { ideas, warnings: [...res.warnings, ...warnings] };
}

/** The ideas as items to add, tinted (glyphs only), outlined and lit for this palette. */
export function newItems(ideas: readonly ItemIdea[], palette: readonly string[]): NewItem[] {
  return ideas.map(({ def, room, words }) => {
    const look = lookForSprite(words, palette, def.sprite);
    return { def: { ...def, ...look, effects: withOutline(look.effects ?? [], palette) }, ...(room !== undefined ? { room } : {}) };
  });
}

/** "consumable · heals 2 · modest · 2 slots". */
export function itemSummary(def: ItemDef): string {
  const parts: string[] = [def.kind];
  if (def.use?.heal !== undefined) parts.push(`heals ${def.use.heal}`);
  if (def.use?.detectMagic) parts.push("detects magic");
  if (def.thrown) parts.push(`thrown ${def.thrown.effect}`);
  if (def.kind !== "key" && def.kind !== "junk") parts.push(TIER_LABELS[def.valueTier]);
  if (def.slots === 2) parts.push("2 slots");
  return parts.join(" · ");
}
