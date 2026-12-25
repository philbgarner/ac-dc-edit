/**
 * The sea: one flat water surface for a whole level (the Sea object, or the host's setSea). Which sea
 * a level moves towards, how its surface moves each turn, how deep it is over a floor, and the checks
 * on host input. Pure (no DOM, no session, no fluid field): fluid.ts holds the sea in its world.
 *
 * Heights are floor heights in floor steps; `surface` is the same height in whole fluid levels
 * (FLUID_LEVELS_PER_STEP per floor step), so every drawn top is exactly level.
 */
import type { PlacedObject } from "../model/types";
import { FLUID_LEVELS_PER_STEP } from "../model/fluids";
import { isValidDice } from "../traps/dice";
import { hasTide, tideAt, type TideNow } from "./tide";
import { cleanDrowns, DEFAULT_DROWNS, HOST_FLUID_SOURCE } from "./fluidSave";

/** A sea to move towards. `surface` is in whole fluid levels (7 per floor step) from floor height 0. */
export interface SeaTarget { type: string; surface: number; levelsPerTurn: number; drowns: string; sourceId: string }
/** The sea as it stands. `falling`: nothing holds it up any more. */
export interface SeaState { type: string; surface: number; levelsPerTurn: number; drowns: string; sourceId: string; falling: boolean }

/** The highest and lowest surface a sea may have, in floor steps from floor height 0. */
export const MAX_SEA_HEIGHT = 100;
/** The fastest a sea's surface moves per turn, in levels (0 = at once). */
export const MAX_SEA_SPEED = 70;
export const DEFAULT_SEA_SPEED = FLUID_LEVELS_PER_STEP;
/** A receding sea higher than this many levels over the highest floor starts from there. */
const FALL_HEADROOM = 70;

/** A prop as a whole number in lo..hi (not a finite number = `d`). */
const whole = (v: unknown, lo: number, hi: number, d: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) + 0 : d;

const heightOf = (o: PlacedObject) => whole(o.props.height, -MAX_SEA_HEIGHT, MAX_SEA_HEIGHT, 0) * FLUID_LEVELS_PER_STEP;

/**
 * The tide on `turn`, or null: that of the Sea with a tide that `isOn` and has the highest high water (the first in
 * the list on a tie). It keeps its phase while another sea is higher and in charge.
 */
export function placedTide(objects: readonly PlacedObject[], isOn: (id: string) => boolean, turn: number): TideNow | null {
  let best: PlacedObject | null = null;
  for (const o of objects) if (hasTide(o) && isOn(o.id) && (!best || heightOf(o) > heightOf(best))) best = o;
  return best && tideAt(best, turn, heightOf(best), -MAX_SEA_HEIGHT);
}

/**
 * The Sea object in charge on `turn`: the highest of those `isOn` (the first in the list on a tie), or null. One with a
 * tide is as high as the tide is then.
 * A type that doesn't flow (`flows`, false for an unknown one too) is water.
 */
export function placedSea(objects: readonly PlacedObject[], isOn: (id: string) => boolean, flows: (type: string) => boolean, turn: number): SeaTarget | null {
  let best: SeaTarget | null = null;
  for (const o of objects) {
    if (o.kind !== "trap" || o.trapType !== "sea" || !isOn(o.id)) continue;
    const surface = tideAt(o, turn, heightOf(o), -MAX_SEA_HEIGHT)?.surface ?? heightOf(o);
    if (best && surface <= best.surface) continue;
    const type = o.props.fluid;
    best = {
      type: typeof type === "string" && flows(type) ? type : "water",
      surface,
      levelsPerTurn: whole(o.props.levelsPerTurn, 0, MAX_SEA_SPEED, DEFAULT_SEA_SPEED),
      drowns: typeof o.props.drowns === "string" ? cleanDrowns(o.props.drowns) : DEFAULT_DROWNS,
      sourceId: o.id,
    };
  }
  return best;
}

/**
 * The sea after one turn: `now` moved towards `target` (null = recede) by its levels per turn, never
 * past it. `floors`: the lowest and highest open floor in levels (null = no open cell, so no sea). A
 * new sea starts at the lowest floor (or at its target when that is lower: it then covers nothing); a
 * receding one is gone (null) once it is down to the lowest floor. `snap`: straight to the target.
 */
export function moveSea(now: SeaState | null, target: SeaTarget | null, floors: { lowest: number; highest: number } | null, snap: boolean): SeaState | null {
  if (!floors) return null;
  const lowest = Math.max(floors.lowest, -MAX_SEA_HEIGHT * FLUID_LEVELS_PER_STEP); // a checkpoint takes no lower surface
  if (target) {
    const { type, levelsPerTurn, drowns, sourceId } = target;
    const from = now ? now.surface : Math.min(lowest, target.surface);
    const by = snap || levelsPerTurn <= 0 ? Infinity : levelsPerTurn;
    const surface = from < target.surface ? Math.min(target.surface, from + by) : Math.max(target.surface, from - by);
    return { type, surface, levelsPerTurn, drowns, sourceId, falling: false };
  }
  if (!now || snap || now.levelsPerTurn <= 0) return null;
  const surface = Math.min(now.surface, floors.highest + FALL_HEADROOM) - now.levelsPerTurn;
  return surface <= lowest ? null : { ...now, surface, falling: true };
}

/** Depth in floor steps on a floor `elevation` steps high; 0 when it isn't covered. */
export function seaDepth(surface: number, elevation: number): number {
  const depth = surface / FLUID_LEVELS_PER_STEP - elevation;
  return depth < 1e-6 ? 0 : depth;
}

/** What the host gives setSea: `height` in floor steps (fractions allowed, rounded to sevenths). */
export interface SeaInput { height: number; type?: string; levelsPerTurn?: number; drowns?: string }

/** Check the host's setSea input (throws a readable Error naming `sig`) and turn it into a target. */
export function hostSea(sig: string, sea: unknown, types: readonly { id: string; flows: boolean }[]): SeaTarget {
  if (sea === null || typeof sea !== "object" || Array.isArray(sea)) throw new Error(`Roguelike: ${sig} needs an object with a height, or null to hold the sea off (got ${String(sea)})`);
  const { height, type = "water", levelsPerTurn = DEFAULT_SEA_SPEED, drowns = DEFAULT_DROWNS } = sea as Record<string, unknown>;
  if (typeof height !== "number" || !Number.isFinite(height) || Math.abs(height) > MAX_SEA_HEIGHT)
    throw new Error(`Roguelike: ${sig} needs height to be a number of floor steps from -${MAX_SEA_HEIGHT} to ${MAX_SEA_HEIGHT} (got ${String(height)})`);
  const flowing = types.filter((t) => t.flows).map((t) => t.id);
  if (typeof type !== "string" || !flowing.includes(type))
    throw new Error(`Roguelike: ${sig} needs type to be one of this game's flowing fluid ids (${flowing.join(", ")}) (got ${String(type)})`);
  if (!Number.isInteger(levelsPerTurn) || (levelsPerTurn as number) < 0 || (levelsPerTurn as number) > MAX_SEA_SPEED)
    throw new Error(`Roguelike: ${sig} needs levelsPerTurn to be a whole number from 0 to ${MAX_SEA_SPEED} (got ${String(levelsPerTurn)})`);
  if (typeof drowns !== "string" || drowns.trim().length > 64 || (drowns.trim() !== "" && !isValidDice(drowns.trim())))
    throw new Error(`Roguelike: ${sig} needs drowns to be dice like "2d4" or "" (got ${String(drowns)})`);
  return { type, surface: Math.round(height * FLUID_LEVELS_PER_STEP) + 0, levelsPerTurn: levelsPerTurn as number, drowns: drowns.trim(), sourceId: HOST_FLUID_SOURCE };
}
