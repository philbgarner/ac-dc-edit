/**
 * Death effects (pure; no React, no atomic-core): the animation a slain monster's sprite plays
 * before it disappears, stored as `o.props.deathEffect` on a monster (absent = none: it is removed
 * at once). The party sprite (on the player start) and destructible furniture drawn as a billboard
 * may carry one too (see canHaveDeathEffect). One object: a type, a duration and that type's own settings. The GLSL lives in
 * src/engine/billboardEffects.ts (the `death*` core types); this module is the data model, its
 * schema (the same shape as EFFECT_SCHEMA, so the editor reuses its fields) and its clean-up.
 *
 * Death types are death-only: they never appear in a `props.effects` stack (normaliseEffects keeps
 * rejecting them there).
 */
import { cleanParam, type EffectParamSpec, type EffectTypeSpec } from "./spriteEffects";
import type { PlacedObject } from "./types";
import { displayOf, isDestructible } from "../traps/registry";

export const DEATH_EFFECT_TYPES = ["dissolve", "slice", "sink", "flash", "burn", "shatter", "squash"] as const;
export type DeathEffectType = (typeof DEATH_EFFECT_TYPES)[number];

/** A cleaned death effect (see normaliseDeathEffect). */
export interface DeathEffect {
  type: DeathEffectType;
  /** Whole milliseconds, DEATH_DURATION.min..max. */
  durationMs: number;
  params: Record<string, number | string | boolean>;
}

/** What a host or a saved file may give (cleaned by normaliseDeathEffect). `"none"`: no animation. */
export interface DeathEffectInput {
  type: DeathEffectType | "none";
  durationMs?: number;
  params?: Record<string, unknown>;
}

/** The duration's range and default (ms). */
export const DEATH_DURATION = { min: 100, max: 5000, default: 800 } as const;

export const BURN_DIRECTIONS = ["up", "down"] as const;

/** Per-type settings: default, range / values and kind (EFFECT_SCHEMA's shape). */
export const DEATH_EFFECT_SCHEMA: Readonly<Record<DeathEffectType, EffectTypeSpec>> = {
  dissolve: {
    label: "Dissolve",
    params: {
      edgeColour: { kind: "colour", label: "Edge colour", default: "#ff5555" },
      edgeWidth: { kind: "float", label: "Edge width", default: 0.05, min: 0, max: 0.25 },
    },
  },
  slice: {
    label: "Slice",
    params: {
      angle: { kind: "float", label: "Angle", default: 30, min: -90, max: 90, unit: "°" },
      gap: { kind: "int", label: "Gap", default: 6, min: 1, max: 16, unit: "px" },
      edgeColour: { kind: "colour", label: "Edge colour", default: "#ffffff" },
    },
  },
  sink: {
    label: "Sink",
    params: {
      shake: { kind: "float", label: "Shake", default: 1, min: 0, max: 4, unit: "px" },
    },
  },
  flash: {
    label: "Flash",
    params: {
      colour: { kind: "colour", label: "Colour", default: "#ffffff" },
      flashPortion: { kind: "float", label: "Flash portion", default: 0.3, min: 0.05, max: 0.95 },
    },
  },
  burn: {
    label: "Burn",
    params: {
      colour: { kind: "colour", label: "Colour", default: "#ff5555" },
      edgeWidth: { kind: "float", label: "Edge width", default: 0.1, min: 0.02, max: 0.3 },
      direction: { kind: "choice", label: "Direction", default: "up", options: BURN_DIRECTIONS },
    },
  },
  shatter: {
    label: "Shatter",
    params: {
      block: { kind: "int", label: "Shard size", default: 4, min: 2, max: 16, unit: "px" },
      scatter: { kind: "int", label: "Scatter", default: 6, min: 0, max: 16, unit: "px" },
    },
  },
  squash: {
    label: "Squash",
    params: {
      widen: { kind: "float", label: "Widen", default: 0.5, min: 0, max: 1 },
    },
  },
};

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Is `t` one of the seven death types (an own key of the fixed schema)? */
export function isDeathEffectType(t: unknown): t is DeathEffectType {
  return typeof t === "string" && has(DEATH_EFFECT_SCHEMA, t);
}

/** A death effect of `type` with the default duration and every setting at its default. */
export function defaultDeathEffect(type: DeathEffectType): DeathEffect {
  const params: Record<string, number | string | boolean> = {};
  for (const [k, p] of Object.entries(DEATH_EFFECT_SCHEMA[type].params)) params[k] = p.default;
  return { type, durationMs: DEATH_DURATION.default, params };
}

/** A duration cleaned: a finite number rounded and clamped, else the default. */
export function cleanDeathDuration(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return DEATH_DURATION.default;
  return Math.min(DEATH_DURATION.max, Math.max(DEATH_DURATION.min, Math.round(v)));
}

/** Cross-setting rules: a shatter's scatter is at most twice its shard size (the shader searches 3×3 shards). */
function constrain(type: DeathEffectType, params: Record<string, number | string | boolean>) {
  if (type === "shatter" && typeof params.block === "number" && typeof params.scatter === "number") {
    params.scatter = Math.min(params.scatter, params.block * 2);
  }
}

/**
 * A stored or host-given death effect, cleaned; null for absent, `"none"`, an unknown type or not
 * an object. Missing settings are filled from defaults, numbers clamped, good hex lowercased and bad
 * hex reset to the default, unknown keys dropped; the duration is clamped (default 800 ms).
 */
export function normaliseDeathEffect(raw: unknown): DeathEffect | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isDeathEffectType(r.type)) return null;
  const type = r.type;
  const src = r.params && typeof r.params === "object" && !Array.isArray(r.params) ? (r.params as Record<string, unknown>) : {};
  const params: Record<string, number | string | boolean> = {};
  for (const [k, spec] of Object.entries(DEATH_EFFECT_SCHEMA[type].params)) {
    params[k] = (has(src, k) ? cleanParam(spec, src[k]) : undefined) ?? spec.default;
  }
  constrain(type, params);
  return { type, durationMs: cleanDeathDuration(r.durationMs), params };
}

/**
 * May this object carry a death effect (`props.deathEffect`)? A monster, the player start, or a
 * decoration that is Destructible and drawn as a billboard (a floor, wall or ceiling sprite has no
 * billboard to animate). A monster's own display is checked where the level is known (effectiveDisplay).
 */
export function canHaveDeathEffect(o: Pick<PlacedObject, "kind" | "trapType" | "props">): boolean {
  if (o.kind === "monster" || o.kind === "playerStart") return true;
  return isDestructible(o) && displayOf(o as PlacedObject) === "billboard";
}

/** The cleaned death effect (`props.deathEffect`) of a monster, the player start or destructible billboard furniture, else null (none, or another kind). */
export function deathEffectOf(o: Pick<PlacedObject, "kind" | "trapType" | "props">): DeathEffect | null {
  if (!canHaveDeathEffect(o)) return null;
  const raw = o.props?.deathEffect;
  return raw === undefined ? null : normaliseDeathEffect(raw);
}

/**
 * The effect with `params` merged in: only the type's own keys, each cleaned; an invalid value (a
 * bad colour, a non-number, an unknown choice) keeps the old one. The cross-setting rules apply.
 */
export function patchDeathParams(e: DeathEffect, params: Record<string, unknown>): DeathEffect {
  const specs = DEATH_EFFECT_SCHEMA[e.type].params;
  const next = { ...e.params };
  for (const [k, v] of Object.entries(params ?? {})) {
    if (!has(specs, k)) continue;
    const c = cleanParam(specs[k]!, v);
    if (c !== undefined) next[k] = c;
  }
  constrain(e.type, next);
  return { ...e, params: next };
}

/** Progress (0..1) `elapsedMs` into the animation. */
export function deathProgressAt(e: Pick<DeathEffect, "durationMs">, elapsedMs: number): number {
  const dur = Math.max(1, e.durationMs);
  const t = Number.isFinite(elapsedMs) ? elapsedMs / dur : 0;
  return Math.min(1, Math.max(0, t));
}

/** Is setting `key` of death type `type` a colour? */
export function isDeathColourParam(type: DeathEffectType, key: string): boolean {
  const params = DEATH_EFFECT_SCHEMA[type].params;
  return has(params, key) && (params[key] as EffectParamSpec).kind === "colour";
}

/** The effect with every colour setting passed through `map` (palette follow); the same object when nothing changed. */
export function remapDeathEffectColours(e: DeathEffect, map: (hex: string) => string): DeathEffect {
  let params: DeathEffect["params"] | null = null;
  for (const [k, v] of Object.entries(e.params)) {
    if (typeof v !== "string" || !isDeathColourParam(e.type, k)) continue;
    const next = map(v);
    if (next === v) continue;
    params ??= { ...e.params };
    params[k] = next;
  }
  return params ? { ...e, params } : e;
}
