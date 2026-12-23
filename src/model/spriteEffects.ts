/**
 * Sprite effect stacks (pure; no React, no atomic-core): an ordered list of visual effects on a
 * billboard object, stored as `o.props.effects`. The stack applies in list order (each effect works on
 * the output of the ones before it) and each entry has its own on/off toggle. The GLSL lives in
 * src/engine/billboardEffects.ts; this module is the data model, its schema and its clean-up.
 */
import { normaliseHex } from "../palette";
import { isGate } from "../traps/gates";
import { displayOf, isShrine } from "../traps/registry";
import type { PlacedObject } from "./types";

export const EFFECT_TYPES = ["outline", "flicker", "wobble", "glow", "dissolve"] as const;
export type SpriteEffectType = (typeof EFFECT_TYPES)[number];

/** One entry of a stack. `id` is stable (the host addresses entries by it). */
export interface SpriteEffect {
  id: string;
  type: SpriteEffectType;
  enabled: boolean;
  params: Record<string, number | string | boolean>;
}

/** What a host or a saved file may give: cleaned by normaliseEffects (missing ids are assigned). */
export interface SpriteEffectInput {
  type: SpriteEffectType | string;
  id?: string;
  enabled?: boolean;
  params?: Record<string, unknown>;
}

/** At most this many entries per object; later ones are dropped on clean-up. */
export const MAX_EFFECTS = 8;

export type EffectParamSpec =
  | { kind: "int" | "float"; label: string; default: number; min: number; max: number; unit?: string }
  | { kind: "colour"; label: string; default: string }
  | { kind: "choice"; label: string; default: string; options: readonly string[] }
  | { kind: "bool"; label: string; default: boolean };

export interface EffectTypeSpec {
  label: string;
  /** Settings in display order. */
  params: Readonly<Record<string, EffectParamSpec>>;
}

export const DISSOLVE_PLAY = ["none", "in", "out", "loop"] as const;
export const WOBBLE_AXES = ["x", "y", "both"] as const;

/** Per-type settings: default, range / values and kind. */
export const EFFECT_SCHEMA: Readonly<Record<SpriteEffectType, EffectTypeSpec>> = {
  outline: {
    label: "Outline",
    params: {
      width: { kind: "int", label: "Width", default: 1, min: 1, max: 4, unit: "px" },
      colour: { kind: "colour", label: "Colour", default: "#ffffff" },
    },
  },
  flicker: {
    label: "Flicker",
    params: {
      speed: { kind: "float", label: "Speed", default: 6, min: 0.1, max: 20, unit: "Hz" },
      minBrightness: { kind: "float", label: "Min brightness", default: 0.5, min: 0, max: 1 },
    },
  },
  wobble: {
    label: "Wobble",
    params: {
      amplitude: { kind: "float", label: "Amplitude", default: 1, min: 0, max: 8, unit: "px" },
      speed: { kind: "float", label: "Speed", default: 1, min: 0.1, max: 10, unit: "Hz" },
      axis: { kind: "choice", label: "Axis", default: "x", options: WOBBLE_AXES },
    },
  },
  glow: {
    label: "Glow",
    params: {
      radius: { kind: "int", label: "Radius", default: 4, min: 1, max: 16, unit: "px" },
      strength: { kind: "float", label: "Strength", default: 1, min: 0, max: 2 },
      colour: { kind: "colour", label: "Colour", default: "#ffff55" },
      pulse: { kind: "bool", label: "Pulse", default: false },
      pulseSpeed: { kind: "float", label: "Pulse speed", default: 1, min: 0.1, max: 10, unit: "Hz" },
      hard: { kind: "bool", label: "Hard edge", default: false },
    },
  },
  dissolve: {
    label: "Dissolve",
    params: {
      amount: { kind: "float", label: "Amount", default: 0, min: 0, max: 1 },
      edgeColour: { kind: "colour", label: "Edge colour", default: "#ff5555" },
      edgeWidth: { kind: "float", label: "Edge width", default: 0.05, min: 0, max: 0.25 },
      play: { kind: "choice", label: "Play", default: "none", options: DISSOLVE_PLAY },
      durationMs: { kind: "int", label: "Duration", default: 1000, min: 100, max: 10000, unit: "ms" },
    },
  },
};

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Is `t` one of the five effect types (an own key of the fixed schema)? */
export function isEffectType(t: unknown): t is SpriteEffectType {
  return typeof t === "string" && has(EFFECT_SCHEMA, t);
}

/** A new entry of `type` with every setting at its default. */
export function defaultEffect(type: SpriteEffectType, id = "fx1"): SpriteEffect {
  const params: Record<string, number | string | boolean> = {};
  for (const [k, p] of Object.entries(EFFECT_SCHEMA[type].params)) params[k] = p.default;
  return { id, type, enabled: true, params };
}

/** The lowest unused `fx<n>` id (n from 1). */
export function nextEffectId(stack: readonly { id?: unknown }[]): string {
  const used = new Set(stack.map((e) => e.id));
  for (let n = 1; ; n++) if (!used.has(`fx${n}`)) return `fx${n}`;
}

/** Ids a host or a file may use: short and plain (letters, digits, `_`, `-`). */
const ID_RE = /^[A-Za-z0-9_-]{1,32}$/;
export const isValidEffectId = (v: unknown): v is string => typeof v === "string" && ID_RE.test(v);

/** One setting cleaned: clamped / validated, or `undefined` when unusable (death effects share it). */
export function cleanParam(spec: EffectParamSpec, v: unknown): number | string | boolean | undefined {
  switch (spec.kind) {
    case "int":
    case "float": {
      if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
      const n = spec.kind === "int" ? Math.round(v) : v;
      return Math.min(spec.max, Math.max(spec.min, n));
    }
    case "colour":
      return normaliseHex(v);
    case "choice":
      return typeof v === "string" && spec.options.includes(v) ? v : undefined;
    case "bool":
      return typeof v === "boolean" ? v : undefined;
  }
}

/** Every setting of `type` from `raw` (unknown keys dropped, bad values reset to the default). */
function cleanParams(type: SpriteEffectType, raw: unknown): Record<string, number | string | boolean> {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: Record<string, number | string | boolean> = {};
  for (const [k, spec] of Object.entries(EFFECT_SCHEMA[type].params)) {
    out[k] = (has(src, k) ? cleanParam(spec, src[k]) : undefined) ?? spec.default;
  }
  return out;
}

/**
 * A stored or host-given stack, cleaned: entries that aren't objects or have an unknown type are
 * dropped; settings are filled from defaults, clamped, colours lowercased (an invalid colour resets
 * to the default) and unknown keys dropped; `enabled` defaults to true; the list is cut to
 * MAX_EFFECTS. An entry with a missing or invalid id, or an id already used earlier in the list, gets
 * the lowest unused `fx<n>`. Not an array → [].
 */
export function normaliseEffects(raw: unknown): SpriteEffect[] {
  if (!Array.isArray(raw)) return [];
  const kept: { id: string | undefined; e: Omit<SpriteEffect, "id"> }[] = [];
  const used = new Set<string>();
  for (const r of raw) {
    if (kept.length >= MAX_EFFECTS) break;
    if (!r || typeof r !== "object" || Array.isArray(r)) continue;
    const rec = r as Record<string, unknown>;
    if (!isEffectType(rec.type)) continue;
    const id = isValidEffectId(rec.id) && !used.has(rec.id) ? rec.id : undefined;
    if (id) used.add(id);
    kept.push({ id, e: { type: rec.type, enabled: typeof rec.enabled === "boolean" ? rec.enabled : true, params: cleanParams(rec.type, rec.params) } });
  }
  const out: SpriteEffect[] = [];
  for (const { id, e } of kept) {
    let fid = id;
    if (!fid) {
      fid = nextEffectId([...used].map((u) => ({ id: u })));
      used.add(fid);
    }
    out.push({ id: fid, ...e });
  }
  return out;
}

/** An object's stack, cleaned ([] when it has none). */
export function effectsOf(o: Pick<PlacedObject, "props">): SpriteEffect[] {
  const raw = o.props?.effects;
  return raw === undefined ? [] : normaliseEffects(raw);
}

/** The stack with entry `fxId` moved to `toIndex` (clamped); the same array when `fxId` isn't in it. */
export function moveEffectTo(stack: readonly SpriteEffect[], fxId: string, toIndex: number): SpriteEffect[] {
  const from = stack.findIndex((e) => e.id === fxId);
  if (from < 0) return stack as SpriteEffect[];
  const to = Math.min(stack.length - 1, Math.max(0, Number.isFinite(toIndex) ? Math.trunc(toIndex) : from));
  const out = stack.slice();
  const [e] = out.splice(from, 1);
  out.splice(to, 0, e!);
  return out;
}

/** The stack without entry `fxId`. */
export function removeEffect(stack: readonly SpriteEffect[], fxId: string): SpriteEffect[] {
  return stack.filter((e) => e.id !== fxId);
}

/**
 * The stack with `params` merged into entry `fxId`: only the type's own keys, each cleaned; an
 * invalid value (a bad colour, a non-number, an unknown choice) leaves the old value. The same
 * array when `fxId` isn't in it.
 */
export function patchEffectParams(stack: readonly SpriteEffect[], fxId: string, params: Record<string, unknown>): SpriteEffect[] {
  const i = stack.findIndex((e) => e.id === fxId);
  if (i < 0) return stack as SpriteEffect[];
  const e = stack[i]!;
  const specs = EFFECT_SCHEMA[e.type].params;
  const next = { ...e.params };
  if (params && typeof params === "object") {
    for (const [k, v] of Object.entries(params)) {
      if (!has(specs, k)) continue;
      const c = cleanParam(specs[k]!, v);
      if (c !== undefined) next[k] = c;
    }
  }
  const out = stack.slice();
  out[i] = { ...e, params: next };
  return out;
}

/** The stack with entry `fxId` switched on or off (the same array when it isn't in it). */
export function setEffectEnabledIn(stack: readonly SpriteEffect[], fxId: string, enabled: boolean): SpriteEffect[] {
  const i = stack.findIndex((e) => e.id === fxId);
  if (i < 0) return stack as SpriteEffect[];
  const out = stack.slice();
  out[i] = { ...stack[i]!, enabled };
  return out;
}

const num = (e: SpriteEffect, k: string): number => {
  const v = e.params[k];
  const spec = EFFECT_SCHEMA[e.type].params[k];
  return typeof v === "number" && Number.isFinite(v) ? v : spec && (spec.kind === "int" || spec.kind === "float") ? spec.default : 0;
};

/**
 * A dissolve's amount `elapsedMs` after its play started: none → its `amount`; out → 0 to 1 over
 * `durationMs`, then 1; in → 1 to 0, then 0; loop → out then in, repeating (period 2 × duration).
 * Other types → 0.
 */
export function dissolveAmountAt(e: SpriteEffect, elapsedMs: number): number {
  if (e.type !== "dissolve") return 0;
  const play = e.params.play;
  if (play !== "in" && play !== "out" && play !== "loop") return Math.min(1, Math.max(0, num(e, "amount")));
  const dur = Math.max(1, num(e, "durationMs"));
  const t = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  if (play === "out") return Math.min(1, t / dur);
  if (play === "in") return 1 - Math.min(1, t / dur);
  const p = t % (2 * dur);
  return p < dur ? p / dur : 1 - (p - dur) / dur;
}

/** Extra sprite pixels one entry needs on every side (outline width, wobble amplitude, glow radius). */
export function effectMargin(e: SpriteEffect): number {
  switch (e.type) {
    case "outline": return num(e, "width");
    case "wobble": return Math.ceil(num(e, "amplitude"));
    case "glow": return num(e, "radius");
    default: return 0;
  }
}

/** The quad margin a stack needs: the largest effectMargin over its enabled entries. */
export function effectMarginPx(stack: readonly SpriteEffect[]): number {
  return stack.reduce((m, e) => (e.enabled ? Math.max(m, effectMargin(e)) : m), 0);
}

/** Is setting `key` of `type` a colour? */
export function isColourParam(type: SpriteEffectType, key: string): boolean {
  const params = EFFECT_SCHEMA[type].params;
  return has(params, key) && params[key]!.kind === "colour";
}

/**
 * The stack with every colour setting passed through `map` (palette follow). Returns the same array
 * when nothing changed; entries that didn't change keep their identity.
 */
export function remapEffectColours(stack: readonly SpriteEffect[], map: (hex: string) => string): SpriteEffect[] {
  let out: SpriteEffect[] | null = null;
  stack.forEach((e, i) => {
    let params: SpriteEffect["params"] | null = null;
    for (const [k, v] of Object.entries(e.params)) {
      if (typeof v !== "string" || !isColourParam(e.type, k)) continue;
      const next = map(v);
      if (next === v) continue;
      params ??= { ...e.params };
      params[k] = next;
    }
    if (params) {
      out ??= stack.slice();
      out[i] = { ...e, params };
    }
  });
  return out ?? (stack as SpriteEffect[]);
}

/**
 * Can `o` carry a stack? Objects drawn as billboards (a wall-displayed checkpoint too: it falls back
 * to a billboard when its mount wall is missing) and the player start, which stands for the party
 * sprite. Doors, logic gates and decal-displayed objects get none.
 */
export function hasEffects(o: PlacedObject): boolean {
  if (o.kind === "playerStart") return true;
  if (o.kind === "trap" && o.trapType === "door") return false;
  if (isGate(o)) return false;
  const d = displayOf(o);
  return d === "billboard" || (d === "wall" && isShrine(o));
}
