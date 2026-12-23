// The look of a furnished or generated piece from barrow's words (a real colour and glow/wobble), matched to the
// level's palette, keeping the hue. Untrusted input. Pure.
import { cleanItemLook, type ItemLook } from "../model/items";
import { effectsOf, hasEffects, normaliseEffects, type SpriteEffect, type SpriteEffectInput } from "../model/spriteEffects";
import type { ObjectKind, PlacedObject } from "../model/types";
import { nearestHue, nearestIn, normaliseHex, oklchOf } from "../palette";
import { isAsciiName } from "../engine/asciiGlyphs";

export interface LookWords { colour?: string; effects?: readonly string[] }
export type LivelyEffect = "glow" | "wobble";

/** At most this many glowing or wobbling pieces per room. */
export const MAX_LIVELY = 2;
/** Palette colours darker than this (OKLab lightness) are never a tint. */
export const MIN_TINT_L = 0.3;

/** A Map, so words such as "constructor" are only words. */
const COLOUR_WORDS = new Map<string, string>(Object.entries({
  brown: "#8b5a2b", tan: "#c19a6b", red: "#b22222", orange: "#e07b20", yellow: "#e8d44d", green: "#3f7d3a", teal: "#2f8f8f",
  blue: "#3658a8", purple: "#6a3d8f", pink: "#e58aa8", white: "#ffffff", grey: "#8a8d8f", gray: "#8a8d8f", black: "#222222",
  gold: "#d4a520", silver: "#c0c0c0",
}));

/** "#rgb", "#rrggbb", six hex digits or a plain colour word, as "#rrggbb". */
export function parseColour(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim().toLowerCase();
  return normaliseHex(s) ?? (/^[0-9a-f]{6}$/.test(s) ? `#${s}` : COLOUR_WORDS.get(s));
}

/** The glow and wobble words of a list, without repeats; everything else is dropped. */
export function parseEffects(v: unknown): LivelyEffect[] {
  const out: LivelyEffect[] = [];
  if (!Array.isArray(v)) return out;
  for (const e of v) {
    if (typeof e !== "string") continue;
    const s = e.trim().toLowerCase();
    const type = s === "glow" ? "glow" : s === "wobble" || s === "wiggle" ? "wobble" : null;
    if (type && !out.includes(type)) out.push(type);
  }
  return out;
}

/** The tint and effects for a glyph piece; {} when the words give nothing. */
export function lookFrom(words: LookWords, palette: readonly string[]): ItemLook {
  const colour = parseColour(words.colour);
  const candidates = palette.filter((c) => oklchOf(c).L >= MIN_TINT_L);
  const matched = colour && candidates.length ? nearestHue(candidates, colour) : undefined;
  const tint = matched === "#ffffff" ? undefined : matched;
  const lively = parseEffects(words.effects);
  const effects: { type: string; params: Record<string, number | string> }[] = [];
  if (lively.includes("wobble")) effects.push({ type: "wobble", params: { amplitude: 1, speed: 1, axis: "x" } });
  if (lively.includes("glow")) {
    const glow = matched ?? (candidates.length ? nearestHue(candidates, "#ffff55") : "#ffff55");
    effects.push({ type: "glow", params: { radius: 3, strength: 1, colour: glow } });
  }
  return cleanItemLook({ tint, effects });
}

/** As {@link lookFrom}; sprite art keeps its own colours, so it gets no tint. */
export function lookForSprite(words: LookWords, palette: readonly string[], sprite: string): ItemLook {
  const full = lookFrom(words, palette);
  if (isAsciiName(sprite)) return full;
  return cleanItemLook({ effects: full.effects });
}

/** The stack with a 1 px outline in the palette's nearest colour to black, under any glow or dissolve. A stack that already has an outline (on or off) keeps its own. */
export function withOutline(stack: readonly SpriteEffect[], palette: readonly string[]): SpriteEffect[] {
  if (stack.some((e) => e.type === "outline")) return [...stack];
  const outline: SpriteEffectInput = { type: "outline", params: { width: 1, colour: nearestIn(palette, "#000000") } };
  const at = stack.findIndex((e) => e.type === "glow" || e.type === "dissolve");
  const i = at < 0 ? stack.length : at;
  // Ids stay with their entries; the new one gets a free id.
  return normaliseEffects([...stack.slice(0, i), outline, ...stack.slice(i)]);
}

const INTERACTIVE: ReadonlySet<ObjectKind> = new Set<ObjectKind>(["monster", "npc", "loot", "item"]);

/**
 * The outline rule for what barrow adds: monsters, NPCs, chests and items get one, furniture has none. A placed item's
 * own stack replaces its catalogue item's, so it is left unset when that item has an outline, and copies its stack when not.
 */
export function outlineRule(o: PlacedObject, items: readonly ({ id: string } & ItemLook)[], palette: readonly string[]): PlacedObject {
  if (o.kind === "decoration") {
    const stack = effectsOf(o);
    if (!stack.some((e) => e.type === "outline")) return o;
    const { effects: _e, ...props } = o.props;
    const rest = stack.filter((e) => e.type !== "outline");
    return { ...o, props: rest.length ? { ...props, effects: rest } : props };
  }
  if (!INTERACTIVE.has(o.kind) || !hasEffects(o)) return o;
  let stack = effectsOf(o);
  if (o.kind === "item" && !stack.length) {
    stack = cleanItemLook(items.find((d) => d.id === o.props.itemId)).effects ?? [];
    if (stack.some((e) => e.type === "outline")) return o;
  }
  return { ...o, props: { ...o.props, effects: withOutline(stack, palette) } };
}

/** Keep the effects of the first `max` glowing or wobbling pieces and empty the rest. Same length and order. */
export function capLively<T extends LookWords>(pieces: readonly T[], max: number = MAX_LIVELY): T[] {
  let n = 0;
  return pieces.map((p) => {
    if (!parseEffects(p.effects).length) return p;
    if (n >= max) return { ...p, effects: [] };
    n++;
    return p;
  });
}

const MARKS = [["glow", "✦"], ["wobble", "≈"]] as const;

/** A piece's look for its Furnish row: the tint, a mark per effect and the same in words ("" for no look). */
export function lookMarks(props: Record<string, unknown>): { tint: string | null; marks: string; label: string } {
  const look = cleanItemLook(props);
  const tint = look.tint ?? null;
  const on = MARKS.filter(([type]) => look.effects?.some((e) => e.type === type && e.enabled));
  const label = [...(tint ? [`tinted ${tint}`] : []), ...on.map(([type]) => type)].join(", ");
  return { tint, marks: on.map(([, mark]) => mark).join(""), label };
}
