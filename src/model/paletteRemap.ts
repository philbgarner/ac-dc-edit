/**
 * The follow/snap pass for level palette edits (pure). When a level's palette changes, every stored
 * use of an OLD palette colour follows: an edited swatch rewrites its exact uses to the new colour,
 * and a colour that is gone snaps to its nearest colour in the new palette. Colours that weren't in
 * the old palette (custom off-palette colours) are left alone.
 *
 * Covered: the level background and rain colour, room colours, and object colours through the registered
 * visitors. The built-in visitors map every registry param of type "color" (paramsFor) and the
 * colours inside an object's effect stack (`props.effects`) and death effect (`props.deathEffect`); other features add their own with
 * registerObjectColourVisitor (the extension hook).
 */
import { nearestIn, normaliseHex } from "../palette";
import { paramsFor } from "../traps/registry";
import { remapEffectColours } from "./spriteEffects";
import { isDeathEffectType, remapDeathEffectColours, type DeathEffect } from "./deathEffects";
import type { Level, PlacedObject, Room } from "./types";

/** Maps one stored colour to its new value. */
export type ColourMap = (hex: string) => string;

/** Maps the colours stored on one object; returns the same object when nothing changed. */
export type ObjectColourVisitor = (o: PlacedObject, map: ColourMap) => PlacedObject;

const visitors: ObjectColourVisitor[] = [];

/**
 * Add an object colour visitor to the pass (the extension hook for colours stored outside the
 * registry's "color" params, e.g. inside an object's effect stack). Returns an unregister function.
 */
export function registerObjectColourVisitor(v: ObjectColourVisitor): () => void {
  visitors.push(v);
  return () => {
    const i = visitors.indexOf(v);
    if (i >= 0) visitors.splice(i, 1);
  };
}

/** Built-in visitor: every registry param of type "color" whose prop value is a string. */
const colorParamVisitor: ObjectColourVisitor = (o, map) => {
  let props: Record<string, unknown> | null = null;
  for (const p of paramsFor(o.kind, o.trapType)) {
    if (p.type !== "color" || !Object.prototype.hasOwnProperty.call(o.props, p.key)) continue;
    const v = o.props[p.key];
    if (typeof v !== "string") continue;
    const next = map(v);
    if (next === v) continue;
    props ??= { ...o.props };
    props[p.key] = next;
  }
  return props ? { ...o, props } : o;
};
registerObjectColourVisitor(colorParamVisitor);

/** Effect stack visitor: every colour setting (outline / glow `colour`, dissolve `edgeColour`) in `props.effects`. */
const effectColourVisitor: ObjectColourVisitor = (o, map) => {
  const stack = o.props.effects;
  if (!Array.isArray(stack) || stack.length === 0) return o;
  const next = remapEffectColours(stack, map);
  return next === stack ? o : { ...o, props: { ...o.props, effects: next } };
};
registerObjectColourVisitor(effectColourVisitor);

/** Death effect visitor: the colour settings (dissolve / slice `edgeColour`, flash / burn `colour`) in `props.deathEffect`. */
const deathEffectColourVisitor: ObjectColourVisitor = (o, map) => {
  const e = o.props.deathEffect as Partial<DeathEffect> | undefined;
  if (!e || typeof e !== "object" || !isDeathEffectType(e.type) || !e.params || typeof e.params !== "object") return o;
  const next = remapDeathEffectColours(e as DeathEffect, map);
  return next === e ? o : { ...o, props: { ...o.props, deathEffect: next } };
};
registerObjectColourVisitor(deathEffectColourVisitor);

/**
 * The colour map from one palette to the next, for a stored value (lowercased first):
 * not in `oldPalette` → unchanged (a custom colour); in `edits` → its edit; in `newPalette` →
 * unchanged; otherwise → nearest in `newPalette`. Invalid hex comes back unchanged.
 */
export function colourMapFor(oldPalette: readonly string[], newPalette: readonly string[], edits?: ReadonlyMap<string, string>): ColourMap {
  const oldSet = new Set(oldPalette);
  const newSet = new Set(newPalette);
  return (hex) => {
    const c = normaliseHex(hex);
    if (c === undefined || !oldSet.has(c)) return hex;
    const e = edits?.get(c);
    if (e !== undefined) return e;
    if (newSet.has(c)) return hex;
    return newPalette.length ? nearestIn(newPalette, c) : hex;
  };
}

export interface Recoloured {
  background: string | undefined;
  rain: Level["rain"];
  rooms: Record<number, Room>;
  objects: PlacedObject[];
  /** Whether anything (background, rain, a room or an object) changed. */
  changed: boolean;
}

/**
 * A level's colours after a palette change from `oldPalette` to `newPalette` (see colourMapFor).
 * Pure: never mutates `level`. An absent background stays absent (the default black isn't a stored
 * use); `rooms` / `objects` are the same references when none of them changed.
 */
export function recolourLevel(
  level: Pick<Level, "background" | "rain" | "rooms" | "objects">,
  oldPalette: readonly string[],
  newPalette: readonly string[],
  edits?: ReadonlyMap<string, string>,
): Recoloured {
  const map = colourMapFor(oldPalette, newPalette, edits);
  const background = level.background === undefined ? undefined : map(level.background);
  const rainColour = level.rain && map(level.rain.colour);
  const rain = level.rain && rainColour !== level.rain.colour ? { ...level.rain, colour: rainColour! } : level.rain;
  let changed = background !== level.background || rain !== level.rain;

  let rooms = level.rooms;
  const roomEntries = Object.entries(level.rooms).map(([k, r]) => {
    const color = map(r.color);
    return [k, color === r.color ? r : { ...r, color }] as const;
  });
  if (roomEntries.some(([k, r]) => r !== level.rooms[Number(k)])) {
    rooms = Object.fromEntries(roomEntries) as Record<number, Room>;
    changed = true;
  }

  let objects = level.objects;
  const mapped = level.objects.map((o) => visitors.reduce((acc, v) => v(acc, map), o));
  if (mapped.some((o, i) => o !== level.objects[i])) {
    objects = mapped;
    changed = true;
  }
  return { background, rain, rooms, objects, changed };
}
