// Clickable prompt suggestions: random ingredients (who, what happened), built-in suggestions that need no
// model, and the request and reply check for barrow's /v1/level/suggest, which phrases the ingredients. Pure.
import type { SuggestContext, SuggestKind, SuggestRequest } from "./barrowClient";
import { avoidTerms, isAvoided } from "./catalogue";
import { seededRng } from "./slots";

export type { SuggestKind };
export interface Ingredient { who: string; twist: string }

export const WHO: readonly string[] = [
  "salt miners", "river traders", "monks", "a hill tribe", "tax collectors", "mushroom farmers", "goblin cooks", "shipwrights", "plague doctors", "charcoal burners",
  "a wolf-hunting clan", "exiled nobles", "deserters", "bell founders", "ferrymen", "beekeepers", "grave robbers", "desert nomads", "toll keepers", "glass blowers",
  "eel fishers", "a mercenary company", "pilgrims", "orc smiths", "clerks", "mammoth hunters", "smugglers", "weavers", "cave painters", "stone cutters",
  "a troupe of actors", "horse breeders", "alchemists", "lighthouse keepers", "goat herders", "brewers", "hermits", "map makers", "ship's carpenters", "falconers",
];

export const TWIST: readonly string[] = [
  "left in a hurry", "flooded to the knee", "looted twice", "now a beast's den", "still kept spotless", "sealed for a century", "half burned", "overgrown with roots",
  "in the middle of a feast", "short of everything", "rich from one good year", "hiding from the law", "dug in for winter", "split by a feud", "abandoned after a cave-in",
  "taken over by squatters", "ready for a siege", "mourning their dead", "crusted with salt", "furnished with stolen goods", "lived in for ten generations", "only half moved in",
  "buried in dust", "waiting for someone to return", "patched up with scrap", "gnawed by rats", "preparing for a festival", "stripped for firewood", "frozen solid", "lit day and night",
];

export const CHANGE: readonly string[] = [
  "poorer", "richer", "older", "more sacred", "damaged by fire", "recently lived in", "abandoned for years", "more warlike", "more crowded", "tidier",
  "ransacked", "water damaged", "fit for a chief", "home-made", "more sinister", "cosier",
];

export const LEVEL_PLACE: readonly string[] = [
  "a drowned abbey", "an old salt mine", "a toll fort under a bridge", "a buried bath house", "a collapsed granary", "a smugglers' cave", "a royal tomb", "a mountain hall",
  "a forgotten prison", "a brewery cellar", "a sunken theatre", "a watchtower's cellars", "a plague hospital", "a ruined library", "a coin mint", "a dry cistern",
  "an iron foundry", "a hill fort", "a hunting lodge", "a pilgrim hostel",
];

/** A seeded shuffle of the entries that aren't avoided. */
function shuffled(list: readonly string[], rng: () => number, terms: readonly string[]): string[] {
  const out = list.filter((s) => !isAvoided([s], terms));
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Up to `n` ingredients, no word used twice in one draw. For a change `who` is ""; for a level `twist` is the place. */
export function drawIngredients(kind: SuggestKind, n: number, seed: number, avoid: readonly string[]): Ingredient[] {
  const rng = seededRng(seed);
  const terms = avoidTerms(avoid);
  const who = kind === "change" ? null : shuffled(WHO, rng, terms);
  const twist = shuffled(kind === "change" ? CHANGE : kind === "level" ? LEVEL_PLACE : TWIST, rng, terms);
  const count = Math.max(0, Math.min(n, twist.length, who ? who.length : Infinity));
  return Array.from({ length: count }, (_, i) => ({ who: who ? who[i] : "", twist: twist[i] }));
}

export function builtInSuggestion(kind: SuggestKind, i: Ingredient): string {
  if (kind === "change") return i.twist;
  if (kind === "level") return `${i.twist}, now home to ${i.who}`;
  return `${i.who}${i.who.endsWith("s") ? "'" : "'s"} rooms, ${i.twist}`;
}

const same = (s: string) => s.trim().toLowerCase();

/** `n` built-in suggestions not shown yet; once they run out, ones that were shown but aren't in `current`. */
export function freshBuiltIns(kind: SuggestKind, n: number, seed: number, avoid: readonly string[], shown: readonly string[], current: readonly string[] = []): string[] {
  const old = new Set(shown.map(same)), now = new Set(current.map(same));
  const fresh: string[] = [], again: string[] = [];
  for (let round = 0; round < 8 && fresh.length < n; round++) {
    for (const i of drawIngredients(kind, 40, seed + round, avoid)) {
      const s = builtInSuggestion(kind, i);
      if (now.has(same(s)) || fresh.includes(s) || again.includes(s)) continue;
      (old.has(same(s)) ? again : fresh).push(s);
    }
  }
  return [...fresh, ...again].slice(0, n);
}

const MAX_SHOWN = 30;

export function buildSuggestRequest(
  kind: SuggestKind, context: SuggestContext, ingredients: readonly Ingredient[], shown: readonly string[], seed: number, model: string,
): SuggestRequest {
  return {
    seed, ...(model ? { model } : {}), kind,
    context: {
      level: context.level.slice(0, 80), theme: context.theme.trim().slice(0, 400),
      rooms: context.rooms.slice(0, 12).map((r) => ({ name: r.name.slice(0, 40), type: r.type.slice(0, 40) })),
      items: context.items.slice(0, 20).map((s) => s.slice(0, 40)),
    },
    ingredients: ingredients.slice(0, 6).map((i) => ({ who: i.who, twist: i.twist })),
    shown: shown.slice(-MAX_SHOWN).map((s) => s.slice(0, 200)),
  };
}

const DANGLING = new Set(["of", "the", "a", "an", "and", "with", "in", "on", "to", "by", "for"]);
const MAX_SUGGESTION = 140;

/** The usable suggestions of a reply: cleaned, not cut short, not shown before, not repeated. */
export function parseSuggestions(raw: unknown, shown: readonly string[], avoid: readonly string[] = []): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set(shown.map(same));
  const terms = avoidTerms(avoid);
  const out: string[] = [];
  for (const v of raw.slice(0, 12)) {
    if (typeof v !== "string") continue;
    const s = v.replace(/\s+/g, " ").trim().replace(/^(\d+[.)]|[-*•])\s*/, "").replace(/^["'“”‘’]+|["“”]+$/g, "").replace(/\.$/, "").trim();
    const last = s.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean).slice(-1)[0];
    if (!s || !last || s.length > MAX_SUGGESTION || DANGLING.has(last) || seen.has(same(s)) || isAvoided([s], terms)) continue;
    seen.add(same(s));
    out.push(s);
  }
  return out;
}
