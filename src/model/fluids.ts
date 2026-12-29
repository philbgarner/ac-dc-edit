/**
 * Fluid types (the Water source's "Fluid"): the built-in table (water, sand, mud, acid), the
 * project's edits and custom types (`Project.fluids`), and per-level look overrides
 * (`Level.fluidLooks`). Pure: no DOM, no atomic-core.
 *
 * Fluids draw as voxel water, modelled on Dwarf Fortress's ASCII mode: whole levels
 * (FLUID_LEVELS_PER_STEP per floor step), flat tops and sharp cliffs between cells. A type's look is
 * an ordered list of level bands (each a starting level and 1..MAX_BAND_FRAMES atlas frames shown on
 * the water's top, cycled every `frameMs` as a flow animation, tinted by the band's foreground
 * colour), plus an optional shade colour drawn beneath the glyphs at `shadeOpacity` (where their
 * pixels are transparent). No bands = flat shade-colour blocks. Flows and contact damage are
 * project-wide only (gameplay stays consistent per level).
 */
import { isDamageType, type DamageType } from "./damage";
import { normaliseHex } from "../palette";
import { isValidDice } from "../traps/dice";
import { EYE_HEIGHT_CELLS } from "./cameraOffset";

/** One level band: its frames show on the top of water at level `fromLevel` and up (until the next band). */
export interface FluidBandDef {
  /** Whole level, 1..MAX_FROM_LEVEL (FLUID_LEVELS_PER_STEP per floor step). The first band's is always 1. */
  fromLevel: number;
  /** 1..MAX_BAND_FRAMES atlas frame names, cycled every `frameMs` (one frame = a still top). */
  frames: string[];
  /** Foreground `#rrggbb` multiplied with the frames' pixels (tints a glyph); absent = white (unchanged). */
  colour?: string;
}

/** The look fields a level may override. */
export interface FluidLook {
  /** 0..MAX_FLUID_BANDS bands, ascending by fromLevel (see normaliseBands). Empty = flat shade colour. */
  bands: FluidBandDef[];
  /**
   * `#rrggbb` shade (background) colour, drawn beneath the glyphs where their pixels are transparent,
   * and the flat colour without bands; null = none (transparent pixels show the floor; no bands =
   * flat grey). Palette edits don't change it.
   */
  shadeColour: string | null;
  /** The shade's opacity, 0..1. */
  shadeOpacity: number;
  /** Flow speed: milliseconds per frame, 0..MAX_FRAME_MS (0 = still). */
  frameMs: number;
  /**
   * Foam where this (flowing) fluid falls at least `foam.minDrop` levels onto a cell, with a falling
   * sheet down the cliff face; null = no foam. A level override's `foam` replaces the whole block.
   */
  foam: FluidFoam | null;
}

/** How a fluid's foam looks where it falls (see FluidLook.foam). */
export interface FluidFoam {
  /** Whole levels 1..MAX_FROM_LEVEL (FLUID_LEVELS_PER_STEP per floor step): foam from a drop of at least this many levels. */
  minDrop: number;
  /** 0..MAX_BAND_FRAMES atlas frames, cycled every `frameMs` on the foam top and the sheet; none = a flat colour wash. */
  frames: string[];
  /** Lowercase `#rrggbb`: tints the frames (or is the wash colour). */
  colour: string;
  /** 0..1. */
  opacity: number;
  /** Milliseconds per frame, 0..MAX_FRAME_MS (also sets the sheet's scroll; 0 = still). */
  frameMs: number;
}

export interface FluidTypeDef extends FluidLook {
  /** Lowercase, unique; the built-ins' ids are fixed. */
  id: string;
  name: string;
  /** Water and acid flow downhill and level out; sand and mud (flows off) stay where they are poured. */
  flows: boolean;
  /** Contact damage dice per turn standing in it at any visible depth; absent = none. */
  damage?: string;
  /**
   * The contact damage's damage type (one of DAMAGE_TYPES); absent = the default for
   * the id (see fluidDamageType: "acid" for acid, "magic" otherwise). Kept only when it differs.
   */
  damageType?: DamageType;
}

/** atomic-core's fluid ids run 1..15 (the Water source's types). */
export const MAX_FLUID_TYPES = 15;
/** atomic-core's MAX_VOXEL_BANDS. */
export const MAX_FLUID_BANDS = 8;
/** atomic-core's MAX_VOXEL_FRAMES. */
export const MAX_BAND_FRAMES = 8;
/** Drawn water levels per floor step (Dwarf Fortress's 1-7). Level 7 = one step, the depth a Water source fills its cell to. */
export const FLUID_LEVELS_PER_STEP = 7;
/**
 * The drawn level at which a cell is "full" and drowns the party standing in it: one floor step
 * (Dwarf Fortress's 7/7), the depth a Water source fills its cell to.
 */
export const DROWN_LEVEL = FLUID_LEVELS_PER_STEP;
/** The most water a cell can start with, in drawn levels: 36 floor steps (six cells' height), the highest whole step a byte holds. */
export const MAX_START_WATER = 36 * FLUID_LEVELS_PER_STEP;
/** A starting water depth cleaned: a whole number clamped to 0..MAX_START_WATER; not a finite number = 0. */
export function cleanStartWater(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(MAX_START_WATER, Math.round(v))) : 0;
}
/** Floor steps in one cell's height (the ceiling's default height over a floor at 0). */
const STEPS_PER_CELL = 6;
/**
 * Whole drawn levels of fluid over a cell's floor that reach the camera's eye, for an eye `eyeCells`
 * cells above the floor: at least 1; not a finite number = the default eye height. A Sea drowns from here.
 */
export function viewUnderLevels(eyeCells: number): number {
  const eye = Number.isFinite(eyeCells) ? eyeCells : EYE_HEIGHT_CELLS;
  return Math.max(1, Math.ceil(eye * STEPS_PER_CELL * FLUID_LEVELS_PER_STEP - 1e-6));
}
/** The pressure plate's "Fluid" choice meaning every fluid type (a fluid param's `anyOption`). */
export const ANY_FLUID = "any";
/** Highest band start level (4 floor steps). */
export const MAX_FROM_LEVEL = 4 * FLUID_LEVELS_PER_STEP;
export const DEFAULT_FRAME_MS = 400;
export const MAX_FRAME_MS = 5000;
export const DEFAULT_SHADE_OPACITY = 1;
/** Water's and acid's built-in foam (and what the UI's foam checkbox turns on). */
export const DEFAULT_FOAM: Readonly<FluidFoam> = Object.freeze({ minDrop: FLUID_LEVELS_PER_STEP, frames: [] as string[], colour: "#ffffff", opacity: 0.7, frameMs: DEFAULT_FRAME_MS });
/** Milliseconds foam and its sheet take to fade once fluid stops falling (atomic-core's DEFAULT_VOXEL_FOAM_FADE_MS). */
export const DEFAULT_FOAM_FADE_MS = 600;
const MAX_NAME = 40;
const MAX_TILE_NAME = 200;
const ID_RE = /^[a-z][a-z0-9_-]{0,31}$/;
const DEFAULT_CUSTOM_COLOUR = "#808080";

const hasOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const clamp01 = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : d);
/** A copy of a foam block (null stays null). */
export const cloneFoam = (f: Readonly<FluidFoam> | null | undefined): FluidFoam | null => (f ? { minDrop: f.minDrop, frames: [...f.frames], colour: f.colour, opacity: f.opacity, frameMs: f.frameMs } : null);
const look = (shadeColour: string, foam: boolean) => ({ bands: [], shadeColour, shadeOpacity: DEFAULT_SHADE_OPACITY, frameMs: DEFAULT_FRAME_MS, foam: foam ? cloneFoam(DEFAULT_FOAM) : null });

/** The built-in types, in their fixed order (their core ids are 1..4). No frames until the author picks them. */
export const BUILTIN_FLUIDS: readonly Readonly<FluidTypeDef>[] = Object.freeze([
  { id: "water", name: "Water", ...look("#3a6fd8", true), flows: true },
  { id: "sand", name: "Sand", ...look("#d2b46c", false), flows: false },
  { id: "mud", name: "Mud", ...look("#6b4a2b", false), flows: false },
  { id: "acid", name: "Acid", ...look("#5fd03c", true), flows: true, damage: "1d4" },
]);

const BUILTIN_IDS = new Set(BUILTIN_FLUIDS.map((f) => f.id));
export const isBuiltinFluid = (id: string) => BUILTIN_IDS.has(id);

const cloneBands = (bands: readonly FluidBandDef[]): FluidBandDef[] => bands.map((b) => ({ fromLevel: b.fromLevel, frames: [...b.frames], ...(b.colour ? { colour: b.colour } : {}) }));
const cloneDef = (d: Readonly<FluidTypeDef>): FluidTypeDef => ({ ...d, bands: cloneBands(d.bands), foam: cloneFoam(d.foam) });

/** A band start level cleaned: a whole number clamped to 1..MAX_FROM_LEVEL; not a finite number = 1. */
export function cleanFromLevel(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(1, Math.min(MAX_FROM_LEVEL, Math.round(v))) : 1;
}

/** A frame name cleaned, or undefined (not a non-blank string, or too long). */
function cleanFrame(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t && t.length <= MAX_TILE_NAME ? t : undefined;
}

/**
 * Bands cleaned: frames kept when they are non-blank strings (at most MAX_BAND_FRAMES), a valid
 * foreground colour kept (white or invalid = absent), bands
 * without frames dropped, start levels cleaned (cleanFromLevel), sorted ascending (stable), the
 * first forced to 1, repeated levels dropped (the first kept), cut to MAX_FLUID_BANDS. Not an array = [].
 *
 * Also reads the interim depth-band shape (`{ tile, minDepth }`, minDepth in floor steps), as
 * `{ fromLevel: round(minDepth × FLUID_LEVELS_PER_STEP), frames: [tile] }`.
 */
export function normaliseBands(raw: unknown): FluidBandDef[] {
  if (!Array.isArray(raw)) return [];
  const list: FluidBandDef[] = [];
  for (const e of raw) {
    if (!isRecord(e)) continue;
    let frames: string[];
    let from: unknown;
    if (Array.isArray(e.frames)) {
      frames = e.frames.map(cleanFrame).filter((f): f is string => !!f).slice(0, MAX_BAND_FRAMES);
      from = e.fromLevel;
    } else {
      const tile = cleanFrame(e.tile);
      frames = tile ? [tile] : [];
      from = typeof e.minDepth === "number" ? e.minDepth * FLUID_LEVELS_PER_STEP : e.fromLevel;
    }
    if (!frames.length) continue;
    const colour = normaliseHex(e.colour);
    list.push({ fromLevel: cleanFromLevel(from), frames, ...(colour && colour !== "#ffffff" ? { colour } : {}) });
  }
  list.sort((a, b) => a.fromLevel - b.fromLevel);
  if (list.length) list[0] = { ...list[0], fromLevel: 1 };
  const out: FluidBandDef[] = [];
  for (const b of list) {
    if (out.length && out[out.length - 1].fromLevel === b.fromLevel) continue;
    out.push(b);
    if (out.length >= MAX_FLUID_BANDS) break;
  }
  return out;
}

/** Flow speed cleaned: a whole number of ms clamped to 0..MAX_FRAME_MS, or `d`. */
function cleanFrameMs(v: unknown, d: number): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(MAX_FRAME_MS, Math.round(v))) : d;
}

/**
 * A stored foam block cleaned: null stays null; a record is cleaned field by field over DEFAULT_FOAM
 * (minDrop a whole number 1..MAX_FROM_LEVEL, frames non-blank names cut to MAX_BAND_FRAMES, colour a
 * valid hex else white, opacity 0..1, frameMs 0..MAX_FRAME_MS); anything else returns `fallback`.
 */
export function normaliseFoam<F>(raw: unknown, fallback: F): FluidFoam | null | F {
  if (raw === null) return null;
  if (!isRecord(raw)) return fallback;
  const d = DEFAULT_FOAM;
  return {
    minDrop: typeof raw.minDrop === "number" && Number.isFinite(raw.minDrop) ? Math.max(1, Math.min(MAX_FROM_LEVEL, Math.round(raw.minDrop))) : d.minDrop,
    frames: Array.isArray(raw.frames) ? raw.frames.map(cleanFrame).filter((f): f is string => !!f).slice(0, MAX_BAND_FRAMES) : [],
    colour: normaliseHex(raw.colour) ?? d.colour,
    opacity: clamp01(raw.opacity, d.opacity),
    frameMs: cleanFrameMs(raw.frameMs, d.frameMs),
  };
}

/** "Foam from a drop of ≥ 7 levels (1 step)": a foam block's threshold for the UI. */
export function foamLabel(foam: Pick<FluidFoam, "minDrop">): string {
  const steps = foam.minDrop / FLUID_LEVELS_PER_STEP;
  const stepText = Number.isInteger(steps) ? `${steps} step${steps === 1 ? "" : "s"}` : `${Math.round(steps * 10) / 10} steps`;
  return `Foam from a drop of ≥ ${foam.minDrop} level${foam.minDrop === 1 ? "" : "s"} (${stepText})`;
}

/** The shade colour of a stored look: null (none), `shadeColour`, or the interim `colour` field; undefined when none is valid. */
function rawShadeColour(raw: Record<string, unknown>): string | null | undefined {
  if (hasOwn(raw, "shadeColour") && raw.shadeColour === null) return null;
  return normaliseHex(raw.shadeColour) ?? normaliseHex(raw.colour);
}

/** A dice string for contact damage, or undefined (blank or invalid). */
function cleanDamage(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  return s && isValidDice(s) ? s : undefined;
}

/** The default contact damage type for a fluid id: "acid" for the acid built-in, "magic" otherwise. */
export const defaultFluidDamageType = (id: string): DamageType => (id === "acid" ? "acid" : "magic");

/** A fluid type's contact damage type (its own, or the default for its id). */
export function fluidDamageType(def: Pick<FluidTypeDef, "id" | "damageType">): DamageType {
  return def.damageType ?? defaultFluidDamageType(def.id);
}

/** A stored damage type cleaned (trimmed, lowercased, one of DAMAGE_TYPES), or undefined. */
function cleanDamageType(v: unknown): DamageType | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim().toLowerCase();
  return isDamageType(s) ? s : undefined;
}

/**
 * One stored type merged over its defaults (`base`): each field falls back when invalid. The interim
 * look fields (`colour`, `opacity`, `glow`, `glowColour`, depth bands) are read or dropped.
 */
function cleanType(raw: Record<string, unknown>, base: Readonly<FluidTypeDef>): FluidTypeDef {
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, MAX_NAME) : base.name;
  const damage = hasOwn(raw, "damage") ? cleanDamage(raw.damage) : base.damage;
  const damageType = hasOwn(raw, "damageType") ? cleanDamageType(raw.damageType) : base.damageType;
  return {
    id: base.id,
    name,
    bands: hasOwn(raw, "bands") ? normaliseBands(raw.bands) : cloneBands(base.bands),
    shadeColour: rawShadeColour(raw) === undefined ? base.shadeColour : rawShadeColour(raw)!,
    shadeOpacity: clamp01(raw.shadeOpacity, base.shadeOpacity),
    frameMs: cleanFrameMs(raw.frameMs, base.frameMs),
    foam: hasOwn(raw, "foam") ? normaliseFoam(raw.foam, cloneFoam(base.foam)) : cloneFoam(base.foam),
    flows: typeof raw.flows === "boolean" ? raw.flows : base.flows,
    // A built-in with default damage (acid) that was cleared keeps an explicit "" (none): a missing key means its default.
    ...(damage ? { damage } : base.damage && hasOwn(raw, "damage") ? { damage: "" } : {}),
    ...(damageType && damageType !== defaultFluidDamageType(base.id) ? { damageType } : {}),
  };
}

/** A new custom type's defaults (flows, grey, no bands). */
export function customFluidDefaults(id: string, name = "Custom fluid"): FluidTypeDef {
  return { id, name, ...look(DEFAULT_CUSTOM_COLOUR, false), flows: true };
}

/**
 * A stored fluid list cleaned into the effective list: the built-ins first in their fixed order
 * (merged with stored edits by id), then valid custom types in stored order (lowercase ids matching
 * `[a-z][a-z0-9_-]*`, unique), at most MAX_FLUID_TYPES in total. Old or unknown fields (scroll,
 * ripple, glow) are ignored. Not an array = the built-in table.
 */
export function normaliseFluids(raw: unknown): FluidTypeDef[] {
  const stored = new Map<string, Record<string, unknown>>();
  const customOrder: string[] = [];
  if (Array.isArray(raw)) {
    for (const e of raw) {
      if (!isRecord(e) || typeof e.id !== "string") continue;
      const id = e.id.trim().toLowerCase();
      if (!ID_RE.test(id) || stored.has(id)) continue;
      stored.set(id, e);
      if (!BUILTIN_IDS.has(id)) customOrder.push(id);
    }
  }
  const out = BUILTIN_FLUIDS.map((b) => (stored.has(b.id) ? cleanType(stored.get(b.id)!, b) : cloneDef(b)));
  for (const id of customOrder) {
    if (out.length >= MAX_FLUID_TYPES) break;
    out.push(cleanType(stored.get(id)!, customFluidDefaults(id, id)));
  }
  return out;
}

/** True when a list equals the built-in table (so `Project.fluids` can stay absent). */
export function isDefaultFluids(list: readonly FluidTypeDef[]): boolean {
  return JSON.stringify(list) === JSON.stringify(normaliseFluids(undefined));
}

/** The project's effective fluid types: built-ins merged with `Project.fluids`, in order. Core id = index + 1. */
export function effectiveFluids(project: { fluids?: readonly unknown[] }): FluidTypeDef[] {
  return normaliseFluids(project.fluids);
}

/** `id` when the project has that fluid type, else "water" (a deleted custom type, an odd saved value). */
export function fluidIdOrWater(project: { fluids?: readonly unknown[] }, id: unknown): string {
  return typeof id === "string" && effectiveFluids(project).some((f) => f.id === id) ? id : "water";
}

/** One level look override cleaned: only valid look fields are kept (a null shade colour = none on this level; interim `colour` read as the shade colour); undefined when nothing is. */
export function normaliseFluidLook(raw: unknown): Partial<FluidLook> | undefined {
  if (!isRecord(raw)) return undefined;
  const out: Partial<FluidLook> = {};
  if (hasOwn(raw, "bands") && Array.isArray(raw.bands)) out.bands = normaliseBands(raw.bands);
  const shade = rawShadeColour(raw);
  if (shade !== undefined) out.shadeColour = shade;
  if (typeof raw.shadeOpacity === "number" && Number.isFinite(raw.shadeOpacity)) out.shadeOpacity = clamp01(raw.shadeOpacity, 0);
  if (typeof raw.frameMs === "number" && Number.isFinite(raw.frameMs)) out.frameMs = cleanFrameMs(raw.frameMs, DEFAULT_FRAME_MS);
  if (hasOwn(raw, "foam")) {
    const foam = normaliseFoam(raw.foam, undefined);
    if (foam !== undefined) out.foam = foam;
  }
  return Object.keys(out).length ? out : undefined;
}

/** A level's fluidLooks cleaned (valid ids, valid look fields); undefined when nothing is left. */
export function normaliseFluidLooks(raw: unknown): Record<string, Partial<FluidLook>> | undefined {
  if (!isRecord(raw)) return undefined;
  const entries: [string, Partial<FluidLook>][] = [];
  for (const [k, v] of Object.entries(raw)) {
    const id = k.trim().toLowerCase();
    if (!ID_RE.test(id) || entries.some(([e]) => e === id)) continue;
    const look = normaliseFluidLook(v);
    if (look) entries.push([id, look]);
  }
  return entries.length ? Object.fromEntries(entries) : undefined;
}

/** A level's override for a type (own properties only), or undefined. */
export function levelFluidLook(level: { fluidLooks?: Record<string, Partial<FluidLook>> } | undefined, id: string): Partial<FluidLook> | undefined {
  const looks = level?.fluidLooks;
  return looks && hasOwn(looks, id) ? looks[id] : undefined;
}

/** A type's look with a level override on top; an overriding `bands` (or `foam`, null = off) replaces the type's whole one. */
export function mergeFluidLook(def: FluidLook, over: Partial<FluidLook> | undefined): FluidLook {
  return {
    bands: cloneBands(over?.bands ?? def.bands),
    shadeColour: over?.shadeColour !== undefined ? over.shadeColour : def.shadeColour,
    shadeOpacity: over?.shadeOpacity ?? def.shadeOpacity,
    frameMs: over?.frameMs ?? def.frameMs,
    foam: over?.foam !== undefined ? cloneFoam(over.foam) : cloneFoam(def.foam),
  };
}

/** The look of a type on a level: the project's (water's when `id` is unknown) with the level's override on top. */
export function fluidLookFor(project: { fluids?: readonly unknown[] }, level: { fluidLooks?: Record<string, Partial<FluidLook>> } | undefined, id: string): FluidLook {
  const types = effectiveFluids(project);
  const def = types.find((f) => f.id === id) ?? types.find((f) => f.id === "water")!;
  return mergeFluidLook(def, levelFluidLook(level, def.id));
}

/** Level range labels for a band list: "1–2", "3–6", "7+" (one band: "all levels"). */
export function bandRangeLabels(bands: readonly FluidBandDef[]): string[] {
  if (bands.length === 1) return ["all levels"];
  return bands.map((b, i) => {
    if (i + 1 >= bands.length) return `${b.fromLevel}+`;
    const to = bands[i + 1].fromLevel - 1;
    return to === b.fromLevel ? `${b.fromLevel}` : `${b.fromLevel}–${to}`;
  });
}

/** A fresh custom type id ("custom1", "custom2"...) not in `taken`. */
export function newCustomFluidId(taken: readonly { id: string }[]): string {
  const ids = new Set(taken.map((t) => t.id));
  for (let n = 1; ; n++) if (!ids.has(`custom${n}`)) return `custom${n}`;
}
