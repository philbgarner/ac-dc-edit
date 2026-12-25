// What the LLM features may add: registry types with tags, project items, avoid matching (as barrow's
// _avoid_terms), the `catalog` payload barrow gets, and the props for a new object (a project template's
// sprite and stats, else registry defaults plus a NetHack-style ASCII glyph). Pure.
import { LOOT_TYPES, MONSTER_TYPES, defaultProps, paramsFor } from "../traps/registry";
import { ROOM_TYPES, type PlacedObject, type Project } from "../model/types";
import type { DungeonGenerateRequest } from "./barrowClient";
import { defaultGlyphSprite, itemGlyphSprite } from "./glyphs";
import { RECIPES } from "./recipes";

export type CatalogueKind = "monster" | "loot" | "item";
export interface CatalogueEntry { kind: CatalogueKind; id: string; label: string; tags: string[] }

export const MONSTER_TAGS: Readonly<Record<string, string[]>> = Object.freeze({
  rat: ["beast", "animal", "vermin"],
  snake: ["beast", "animal", "poison"],
  goblin: ["humanoid", "goblin"],
  skeleton: ["undead"],
  zombie: ["undead"],
  orc: ["humanoid", "orc"],
  spider: ["beast", "insect", "poison"],
  ogre: ["giant", "humanoid"],
});

export const LOOT_TAGS: Readonly<Record<string, string[]>> = Object.freeze({
  chest: ["container", "treasure"],
  coffer: ["container", "treasure"],
  sack: ["container"],
  urn: ["container", "grave"],
  "coin pile": ["treasure", "gold"],
  sarcophagus: ["grave", "container", "stone"],
});

const has = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);
const tagsOf = (table: Readonly<Record<string, string[]>>, key: string): string[] | null => (has(table, key) ? [...table[key]] : null);

const STOP_WORDS = new Set(["the", "and", "with", "for", "from", "into", "no"]);

/** Lowercase avoid terms: each phrase (a leading "no " dropped) and its words of 3+ letters, deduped in order. */
export function avoidTerms(avoid: readonly string[]): string[] {
  const out: string[] = [];
  for (const item of avoid) {
    if (typeof item !== "string") continue;
    for (const part of item.toLowerCase().split(/[/,;]/)) {
      let phrase = part.trim();
      if (phrase.startsWith("no ")) phrase = phrase.slice(3).trim();
      if (!phrase) continue;
      out.push(phrase);
      for (const word of phrase.split(/[^a-z0-9]+/)) if (word.length >= 3 && !STOP_WORDS.has(word)) out.push(word);
    }
  }
  return [...new Set(out)];
}

/** True when any term is a substring of the parts joined by spaces (lowercased). */
export function isAvoided(parts: readonly string[], terms: readonly string[]): boolean {
  if (terms.length === 0) return false;
  const hay = parts.join(" ").toLowerCase();
  return terms.some((t) => hay.includes(t));
}

/** Registry types (no sign or custom) and project items, minus the avoided ones. Monsters, loot, items (furniture is Furnish's job: ./furnish). */
export function catalogueEntries(project: Project, avoid: readonly string[]): CatalogueEntry[] {
  const terms = avoidTerms(avoid);
  const out: CatalogueEntry[] = [];
  const add = (kind: CatalogueKind, types: readonly string[], table: Readonly<Record<string, string[]>>) => {
    for (const id of types) {
      const tags = tagsOf(table, id);
      if (tags) out.push({ kind, id, label: id, tags });
    }
  };
  add("monster", MONSTER_TYPES, MONSTER_TAGS);
  add("loot", LOOT_TYPES, LOOT_TAGS);
  for (const def of project.items) out.push({ kind: "item", id: def.id, label: def.name, tags: [def.kind] });
  return out.filter((e) => !isAvoided([e.id, e.label, ...e.tags], terms));
}

/** The `catalog` the editor always sends with a generate request. */
export function generateCatalog(avoid: readonly string[]): DungeonGenerateRequest["catalog"] {
  const terms = avoidTerms(avoid);
  const all = RECIPES.map((r) => ({ id: r.id, description: r.description, tags: [...r.tags] }));
  const kept = all.filter((r) => !isAvoided([r.id, r.description, ...r.tags], terms));
  const monsters = MONSTER_TYPES.flatMap((id) => {
    const tags = tagsOf(MONSTER_TAGS, id);
    return tags && !isAvoided([id, ...tags], terms) ? [{ id, tags }] : [];
  });
  return {
    room_types: ROOM_TYPES.filter((t) => t !== "none"),
    // barrow rejects an empty recipe list: send them all and let its own avoid handling report it.
    recipes: kept.length ? kept : all,
    monsters,
  };
}

/** Keys a template copy never takes: they belong to that one placed object. */
const PER_INSTANCE: Readonly<Record<"decoration" | "monster" | "loot", readonly string[]>> = {
  monster: ["notes", "name", "dormant", "alertChannel", "deathChannel", "dropItemIds"],
  loot: ["notes", "name", "itemIds", "items", "gold", "gems", "startsLocked"],
  decoration: ["notes", "name", "dropItemIds", "readOn", "repeat", "maxReads"],
};

type PropsKind = "decoration" | "monster" | "loot";

/** The project's first object of that kind and type with a sprite. */
function templateFor(project: Project, kind: PropsKind, type: string): PlacedObject | null {
  for (const level of project.levels)
    for (const o of level.objects)
      if (o.kind === kind && o.props.type === type && typeof o.props.sprite === "string" && o.props.sprite !== "") return o;
  return null;
}

/** The sprite propsForNew would copy from a styled project object, or null when there is none. */
export function templateSprite(project: Project, kind: PropsKind, type: string): string | null {
  return (templateFor(project, kind, type)?.props.sprite as string | undefined) ?? null;
}

/**
 * Props for a new object of a kind and type: a copy of the first project object of that kind and type with a
 * sprite (per-instance keys dropped, missing keys defaulted), else registry defaults with the ASCII glyph.
 */
export function propsForNew(project: Project, kind: PropsKind, type: string): Record<string, unknown> {
  const template = templateFor(project, kind, type);
  if (template) {
    const p = structuredClone(template.props);
    for (const key of PER_INSTANCE[kind]) delete p[key];
    return { ...defaultProps(paramsFor(kind)), ...p, type };
  }
  const p = defaultProps(paramsFor(kind));
  p.type = type;
  p.sprite = defaultGlyphSprite(kind, type) ?? "";
  return p;
}

/** Props for a floor `item` object: the item's own sprite, or a glyph when the catalogue item has none. */
export function itemObjectProps(project: Project, itemId: string): Record<string, unknown> {
  const p = defaultProps(paramsFor("item"));
  p.itemId = itemId;
  const def = project.items.find((d) => d.id === itemId);
  if (def && def.sprite === "") p.sprite = itemGlyphSprite(def.name, def.kind);
  return p;
}

/** The `catalog` the editor always sends with a decorate request (ids already filtered by the avoid list; decorations stay empty: Furnish places furniture). */
export interface DecorateCatalog {
  room_types: string[];
  decorations: { id: string; tags: string[] }[];
  monsters: { id: string; tags: string[] }[];
  loot: { id: string; tags: string[] }[];
  items: { id: string; name: string; kind: string }[];
  recipes: { id: string; description: string; tags: string[] }[];
}

export function decorateCatalog(project: Project, avoid: readonly string[], allowTraps: boolean): DecorateCatalog {
  const entries = catalogueEntries(project, avoid);
  const tagged = (kind: CatalogueKind) => entries.filter((e) => e.kind === kind).map((e) => ({ id: e.id, tags: [...e.tags] }));
  const generate = generateCatalog(avoid);
  return {
    room_types: generate.room_types,
    decorations: [],
    monsters: tagged("monster"),
    loot: tagged("loot"),
    items: entries.filter((e) => e.kind === "item").map((e) => ({ id: e.id, name: e.label, kind: e.tags[0] ?? "" })),
    recipes: allowTraps ? generate.recipes : [],
  };
}
