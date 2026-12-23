/**
 * The five sprite effects (outline, flicker, wobble, glow, dissolve) and the six death-only types
 * (deathSlice, deathSink, deathFlash, deathBurn, deathShatter, deathSquash; a dissolve death reuses
 * `dissolve`) as atomic-core billboard effects: their GLSL, their uniform params and quad margins,
 * and the conversion from a saved SpriteEffect stack / DeathEffect to the core's
 * `ObjectPlacement.effects` shape.
 *
 * The GLSL is fixed source in this file: nothing from a saved file or the host ever reaches a
 * shader. Host and saved stacks name a type, which is looked up in EFFECT_SCHEMA (the five types),
 * and their params are numbers clamped by normaliseEffects; a death effect's type is looked up in
 * DEATH_EFFECT_SCHEMA and its params clamped by normaliseDeathEffect. The shader contract (tokens `$prev`,
 * `$param`, `$time`, `$texel`, the `Fx` struct, `fxHash11` / `fxHash21`) is atomic-core's
 * `registerBillboardEffect` (src/lib/rendering/billboardEffects.ts in atomic-core).
 *
 * Pixel art stays crisp: offsets are whole sprite pixels (`$texel` steps) and the dissolve's noise is
 * per sprite pixel.
 */
import { normaliseHex } from "../palette";
import type { SpriteEffect, SpriteEffectType } from "../model/spriteEffects";
import type { DeathEffect } from "../model/deathEffects";

/** The core's billboard effect entry (atomic-core `BillboardEffect`). */
export interface CoreBillboardEffect {
  type: string;
  enabled?: boolean;
  params?: Record<string, number | number[]>;
}

/** The core's effect definition (atomic-core `registerBillboardEffect`'s `def`). */
export interface CoreEffectDef {
  params: Record<string, "float" | "vec3">;
  glsl: string;
  margin?: (params: Record<string, number | number[]>) => number;
  emissive?: boolean;
}

export type RegisterBillboardEffect = (type: string, def: CoreEffectDef) => () => void;

const numParam = (p: Record<string, number | number[]>, k: string): number => {
  const v = p[k];
  const n = Array.isArray(v) ? v[0] : v;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
};

const OUTLINE_GLSL = /* glsl */ `
  Fx p = $prev(uv);
  if (p.c.a >= 0.5) return p;
  float hit = 0.0;
  for (int r = 1; r <= 4; r++) {
    if (float(r) > $param(width) + 0.5) break;
    for (int d = 0; d < 8; d++) {
      float a = float(d) * 0.78539816;
      vec2 dir = floor(vec2(cos(a), sin(a)) + 0.5);
      hit = max(hit, $prev(uv + dir * float(r) * $texel).c.a);
    }
  }
  if (hit >= 0.5) return Fx(vec4($param(colour), 1.0), 1.0);
  return p;
`;

const FLICKER_GLSL = /* glsl */ `
  Fx p = $prev(uv);
  float t = $time * $param(speed) + $param(seed);
  float i = floor(t);
  float f = fract(t);
  float n = mix(fxHash11(i), fxHash11(i + 1.0), f * f * (3.0 - 2.0 * f));
  p.c.rgb *= mix($param(minBrightness), 1.0, n);
  return p;
`;

const WOBBLE_GLSL = /* glsl */ `
  float ph = $time * $param(speed) * 6.2831853;
  vec2 cell = (floor(uv / $texel) + 0.5) * $texel;
  vec2 q = uv;
  q.x += floor(sin(cell.y * 12.5663706 + ph) * $param(amplitude) * $param(axisX) + 0.5) * $texel.x;
  q.y += floor(sin(cell.x * 12.5663706 + ph) * $param(amplitude) * $param(axisY) + 0.5) * $texel.y;
  return $prev(q);
`;

const GLOW_GLSL = /* glsl */ `
  Fx p = $prev(uv);
  if (p.c.a >= 0.5) return p;
  float R = max($param(radius), 1.0);
  float d = 1.0e4;
  for (int ring = 1; ring <= 4; ring++) {
    float r = max(1.0, floor(R * float(ring) / 4.0 + 0.5));
    for (int k = 0; k < 16; k++) {
      float a = float(k) * 0.39269908;
      vec2 off = floor(vec2(cos(a), sin(a)) * r + 0.5);
      if ($prev(uv + off * $texel).c.a >= 0.5) d = min(d, length(off));
    }
    if (d < 1.0e3) break;
  }
  if (d > R + 0.001) return p;
  float s = $param(strength) * mix(1.0, 0.6 + 0.4 * sin($time * $param(pulseSpeed) * 6.2831853), $param(pulse));
  if (s <= 0.0) return p;
  float alpha = 1.0;
  if ($param(hard) < 0.5) {
    float k2 = clamp(1.0 - (d - 1.0) / R, 0.0, 1.0);
    alpha = clamp(s * k2 * k2, 0.0, 1.0);
  }
  return Fx(vec4($param(colour), alpha), 1.0);
`;

const DISSOLVE_GLSL = /* glsl */ `
  Fx p = $prev(uv);
  float amt = $param(amount);
  if (amt <= 0.0) return p;
  float h = fxHash21(floor(uv / $texel) + 17.0);
  if (h < amt) return Fx(vec4(0.0), 0.0);
  if (h < amt + $param(edgeWidth) && p.c.a >= 0.5) return Fx(vec4($param(edgeColour), p.c.a), 1.0);
  return p;
`;

/** The core definitions of the five effects. */
export const CORE_EFFECT_DEFS: Readonly<Record<SpriteEffectType, CoreEffectDef>> = {
  outline: {
    params: { width: "float", colour: "vec3" },
    glsl: OUTLINE_GLSL,
    margin: (p) => numParam(p, "width"),
    emissive: true,
  },
  flicker: {
    params: { speed: "float", minBrightness: "float", seed: "float" },
    glsl: FLICKER_GLSL,
  },
  wobble: {
    params: { amplitude: "float", speed: "float", axisX: "float", axisY: "float" },
    glsl: WOBBLE_GLSL,
    margin: (p) => Math.ceil(numParam(p, "amplitude")),
  },
  glow: {
    params: { radius: "float", strength: "float", colour: "vec3", pulse: "float", pulseSpeed: "float", hard: "float" },
    glsl: GLOW_GLSL,
    margin: (p) => numParam(p, "radius"),
    emissive: true,
  },
  dissolve: {
    params: { amount: "float", edgeColour: "vec3", edgeWidth: "float" },
    glsl: DISSOLVE_GLSL,
    emissive: true,
  },
};

// ── Death effects ──────────────────────────────────────────────────────────────────────────────
// Shared contract: every death type has a float param `t` (progress 0..1, written per frame by
// liveLevel's death driver) and returns fully transparent at t = 1. Offsets are whole sprite pixels.
// In tile uv, y = 0 is the bottom of the sprite's frame (the floor end) and y = 1 its top.

const DEATH_SLICE_GLSL = /* glsl */ `
  float T = $param(t);
  if (T >= 1.0) return Fx(vec4(0.0), 0.0);
  float a = radians($param(angle));
  vec2 dir = vec2(cos(a), sin(a));
  vec2 n = vec2(-dir.y, dir.x);
  vec2 C = 0.5 / $texel;
  vec2 P = floor(uv / $texel) + 0.5;
  float d = dot(P - C, n);
  float s = d >= 0.0 ? 1.0 : -1.0;
  float k = 1.0 - (1.0 - T) * (1.0 - T);
  vec2 off = floor(dir * $param(gap) * k + 0.5);
  if (T < 0.3 && abs(d) < 0.5) {
    Fx o = $prev(P * $texel);
    if (o.c.a >= 0.5) return Fx(vec4($param(edgeColour), o.c.a), 1.0);
  }
  vec2 Q = P - s * off;
  if (dot(Q - C, n) * s < 0.0) return Fx(vec4(0.0), 0.0);
  Fx p = $prev(Q * $texel);
  p.c.a *= 1.0 - smoothstep(0.6, 1.0, T);
  return p;
`;

const DEATH_SINK_GLSL = /* glsl */ `
  float T = $param(t);
  if (T >= 1.0 || uv.y < 0.0) return Fx(vec4(0.0), 0.0);
  float j = floor(sin($time * 40.0) * $param(shake) * (1.0 - T) + 0.5) * $texel.x;
  float dy = floor(T / $texel.y + 0.5) * $texel.y;
  return $prev(vec2(uv.x + j, uv.y + dy));
`;

const DEATH_FLASH_GLSL = /* glsl */ `
  float T = $param(t);
  if (T >= 1.0) return Fx(vec4(0.0), 0.0);
  Fx p = $prev(uv);
  if (p.c.a < 0.01) return p;
  float fp = $param(flashPortion);
  if (T < fp) {
    float k = T / fp;
    return Fx(vec4(mix(p.c.rgb, $param(colour), k), p.c.a), max(p.e, k));
  }
  float k2 = (T - fp) / max(1.0 - fp, 0.001);
  return Fx(vec4($param(colour), p.c.a * (1.0 - k2)), 1.0);
`;

const DEATH_BURN_GLSL = /* glsl */ `
  float T = $param(t);
  if (T >= 1.0) return Fx(vec4(0.0), 0.0);
  Fx p = $prev(uv);
  vec2 cell = floor(uv / $texel);
  float y = (cell.y + 0.5) * $texel.y;
  float h = mix(y, 1.0 - y, $param(direction)) + fxHash21(cell + 31.0) * 0.15;
  float w = $param(edgeWidth);
  float front = T * (1.0 + w + 0.15);
  if (h < front) return Fx(vec4(0.0), 0.0);
  if (h < front + w && p.c.a >= 0.5) {
    float fl = 0.75 + 0.25 * fxHash11(floor($time * 12.0) + cell.x * 7.0 + cell.y);
    return Fx(vec4($param(colour) * fl, p.c.a), 1.0);
  }
  return p;
`;

const DEATH_SHATTER_GLSL = /* glsl */ `
  float T = $param(t);
  if (T >= 1.0) return Fx(vec4(0.0), 0.0);
  vec2 P = floor(uv / $texel);
  float bs = max($param(block), 1.0);
  if (T < 0.4) {
    float b = max(1.0, floor(mix(1.0, bs, T / 0.4) + 0.5));
    return $prev((floor(floor(P / b) * b + b * 0.5) + 0.5) * $texel);
  }
  float k = (T - 0.4) / 0.6;
  float sc = $param(scatter);
  vec2 B = floor(P / bs);
  for (int iy = -2; iy <= 2; iy++) {
    for (int ix = -2; ix <= 2; ix++) {
      vec2 Bn = B + vec2(float(ix), float(iy));
      vec2 hd = vec2(fxHash21(Bn + 3.7), fxHash21(Bn + 11.3)) * 2.0 - 1.0;
      vec2 m = floor(hd * sc * k * 0.5 + vec2(0.0, -k * k * sc * 0.5) + 0.5);
      vec2 Q = P - m;
      if (all(equal(floor(Q / bs), Bn))) {
        Fx sh = $prev((floor(Bn * bs + bs * 0.5) + 0.5) * $texel);
        if (sh.c.a >= 0.01) {
          sh.c.a *= 1.0 - k;
          return sh;
        }
      }
    }
  }
  return Fx(vec4(0.0), 0.0);
`;

const DEATH_SQUASH_GLSL = /* glsl */ `
  float T = $param(t);
  if (T >= 1.0) return Fx(vec4(0.0), 0.0);
  float k = 1.0 - (1.0 - T) * (1.0 - T);
  float sy = max(1.0 - k, 0.001);
  float sx = 1.0 + $param(widen) * k;
  vec2 q = vec2(0.5 + (uv.x - 0.5) / sx, uv.y / sy);
  Fx p = $prev((floor(q / $texel) + 0.5) * $texel);
  p.c.a *= 1.0 - smoothstep(0.7, 1.0, T);
  return p;
`;

/** The six death-only core types (a dissolve death uses the stack's `dissolve` type). */
export const CORE_DEATH_TYPES = ["deathSlice", "deathSink", "deathFlash", "deathBurn", "deathShatter", "deathSquash"] as const;
export type CoreDeathType = (typeof CORE_DEATH_TYPES)[number];

/** The core definitions of the death-only types. Every one has `t` (progress) and `spriteW` (frame width, px). */
export const CORE_DEATH_DEFS: Readonly<Record<CoreDeathType, CoreEffectDef>> = {
  deathSlice: {
    params: { t: "float", spriteW: "float", angle: "float", gap: "float", edgeColour: "vec3" },
    glsl: DEATH_SLICE_GLSL,
    margin: (p) => Math.ceil(numParam(p, "gap")),
    emissive: true,
  },
  deathSink: {
    params: { t: "float", spriteW: "float", shake: "float" },
    glsl: DEATH_SINK_GLSL,
    margin: (p) => Math.ceil(numParam(p, "shake")),
  },
  deathFlash: {
    params: { t: "float", spriteW: "float", colour: "vec3", flashPortion: "float" },
    glsl: DEATH_FLASH_GLSL,
    emissive: true,
  },
  deathBurn: {
    params: { t: "float", spriteW: "float", colour: "vec3", edgeWidth: "float", direction: "float" },
    glsl: DEATH_BURN_GLSL,
    emissive: true,
  },
  deathShatter: {
    params: { t: "float", spriteW: "float", block: "float", scatter: "float" },
    glsl: DEATH_SHATTER_GLSL,
    margin: (p) => Math.ceil(numParam(p, "scatter") + numParam(p, "block")),
  },
  deathSquash: {
    params: { t: "float", spriteW: "float", widen: "float" },
    glsl: DEATH_SQUASH_GLSL,
    margin: (p) => Math.ceil((numParam(p, "widen") * numParam(p, "spriteW")) / 2),
  },
};

// ── Floating numbers ───────────────────────────────────────────────────────────────────────────
// An internal fade for the floating damage / healing numbers (liveLevel's floating-text driver):
// one float `alpha` (0..1, written per frame) multiplies the glyph's opacity, and it is emissive so
// lighting never darkens the number. Kept out of CORE_EFFECT_DEFS / SpriteEffectType on purpose: it is
// not a stack effect, so it never shows in the effect editor and a saved or host stack can't name it.

const NUMBER_FADE_GLSL = /* glsl */ `
  Fx p = $prev(uv);
  p.c.a *= clamp($param(alpha), 0.0, 1.0);
  p.e = 1.0;
  return p;
`;

/** The core type name of the floating-number fade. */
export const NUMBER_FADE_TYPE = "numberFade";

/** The core definition of the floating-number fade. */
export const CORE_NUMBER_FADE_DEF: CoreEffectDef = {
  params: { alpha: "float" },
  glsl: NUMBER_FADE_GLSL,
  emissive: true,
};

/** A floating number's core fade entry at `alpha` (clamped 0..1). */
export function numberFadeEffect(alpha: number): CoreBillboardEffect {
  return { type: NUMBER_FADE_TYPE, enabled: true, params: { alpha: clamp01(alpha) } };
}

/** Write `alpha` (clamped 0..1) into an entry made by numberFadeEffect. */
export function setNumberFadeAlpha(core: CoreBillboardEffect, alpha: number): void {
  (core.params ??= {}).alpha = clamp01(alpha);
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/**
 * A death effect as the core entry appended after the stack (always enabled): colours → [r, g, b]
 * in 0..1, burn's direction → 0 (up) / 1 (down), plus progress `t` (clamped 0..1) and `spriteW`.
 * A dissolve death is the stack's `dissolve` type with `amount = t × (1 + edgeWidth)`, so its rim
 * has gone too by the end.
 */
export function toCoreDeathEffect(e: DeathEffect, t: number, spriteW: number): CoreBillboardEffect {
  const p = e.params;
  const n = (k: string) => (typeof p[k] === "number" && Number.isFinite(p[k]) ? (p[k] as number) : 0);
  const tt = clamp01(t);
  const w = Number.isFinite(spriteW) && spriteW > 0 ? spriteW : 0;
  const base = { t: tt, spriteW: w };
  switch (e.type) {
    case "dissolve":
      return { type: "dissolve", enabled: true, params: { amount: tt * (1 + n("edgeWidth")), edgeColour: hexToRgb01(p.edgeColour), edgeWidth: n("edgeWidth") } };
    case "slice":
      return { type: "deathSlice", enabled: true, params: { ...base, angle: n("angle"), gap: n("gap"), edgeColour: hexToRgb01(p.edgeColour) } };
    case "sink":
      return { type: "deathSink", enabled: true, params: { ...base, shake: n("shake") } };
    case "flash":
      return { type: "deathFlash", enabled: true, params: { ...base, colour: hexToRgb01(p.colour), flashPortion: n("flashPortion") } };
    case "burn":
      return { type: "deathBurn", enabled: true, params: { ...base, colour: hexToRgb01(p.colour), edgeWidth: n("edgeWidth"), direction: p.direction === "down" ? 1 : 0 } };
    case "shatter":
      return { type: "deathShatter", enabled: true, params: { ...base, block: n("block"), scatter: n("scatter") } };
    case "squash":
      return { type: "deathSquash", enabled: true, params: { ...base, widen: n("widen") } };
  }
}

/** Write progress `t` into a core death entry made by toCoreDeathEffect (dissolve: its amount). */
export function setCoreDeathProgress(core: CoreBillboardEffect, t: number): void {
  const params = (core.params ??= {});
  const tt = clamp01(t);
  if (core.type === "dissolve") params.amount = tt * (1 + numParam(params, "edgeWidth"));
  else params.t = tt;
}

/** The quad margin (sprite pixels) a core death entry asks for. */
export function coreDeathMargin(core: CoreBillboardEffect): number {
  const def = core.type === "dissolve" ? CORE_EFFECT_DEFS.dissolve : (CORE_DEATH_DEFS as Record<string, CoreEffectDef>)[core.type];
  return def?.margin ? def.margin(core.params ?? {}) : 0;
}

/** "#rrggbb" → [r, g, b] in 0..1 (black for an invalid colour; stacks are cleaned before this). */
export function hexToRgb01(hex: unknown): [number, number, number] {
  const h = normaliseHex(hex);
  if (!h) return [0, 0, 0];
  const n = parseInt(h.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** A stable 0..1000 phase from a placement id, so neighbouring flickers don't pulse in step. */
export function effectSeed(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 100000) / 100;
}

/**
 * One entry's uniform params in the core's shape: colours → [r, g, b] in 0..1, booleans → 0 / 1,
 * wobble's axis → axisX / axisY, flicker gets `seed`; dissolve's play and duration stay here
 * (liveLevel drives its amount). `amount` overrides the dissolve amount.
 */
export function toCoreParams(e: SpriteEffect, opts: { seed?: number; amount?: number } = {}): Record<string, number | number[]> {
  const p = e.params;
  const n = (k: string) => (typeof p[k] === "number" && Number.isFinite(p[k]) ? (p[k] as number) : 0);
  const b = (k: string) => (p[k] === true ? 1 : 0);
  switch (e.type) {
    case "outline":
      return { width: n("width"), colour: hexToRgb01(p.colour) };
    case "flicker":
      return { speed: n("speed"), minBrightness: n("minBrightness"), seed: opts.seed ?? 0 };
    case "wobble":
      return { amplitude: n("amplitude"), speed: n("speed"), axisX: p.axis === "y" ? 0 : 1, axisY: p.axis === "y" || p.axis === "both" ? 1 : 0 };
    case "glow":
      return { radius: n("radius"), strength: n("strength"), colour: hexToRgb01(p.colour), pulse: b("pulse"), pulseSpeed: n("pulseSpeed"), hard: b("hard") };
    case "dissolve":
      return { amount: opts.amount ?? n("amount"), edgeColour: hexToRgb01(p.edgeColour), edgeWidth: n("edgeWidth") };
  }
}

/**
 * A stack in the core's `ObjectPlacement.effects` shape (disabled entries kept, so toggling never
 * recompiles). `amountOf` gives a playing dissolve's current amount (see dissolveAmountAt).
 */
export function toCoreEffects(stack: readonly SpriteEffect[], opts: { seed?: number; amountOf?: (e: SpriteEffect) => number | undefined } = {}): CoreBillboardEffect[] {
  return stack.map((e) => ({ type: e.type, enabled: e.enabled, params: toCoreParams(e, { seed: opts.seed, amount: opts.amountOf?.(e) }) }));
}

/** The margin the core computes for this entry from its core params (matches effectMargin). */
export function coreMargin(e: SpriteEffect): number {
  const def = CORE_EFFECT_DEFS[e.type];
  return def.margin ? def.margin(toCoreParams(e)) : 0;
}

const registeredWith = new WeakSet<RegisterBillboardEffect>();

/**
 * Register the five stack effects, the six death-only types and the floating-number fade with atomic-core
 * (`registerBillboardEffect`). Runs once per register function and is idempotent; returns whether
 * it registered this time.
 */
export function registerRoguelikeEffects(register: RegisterBillboardEffect): boolean {
  if (registeredWith.has(register)) return false;
  registeredWith.add(register);
  for (const [type, def] of Object.entries(CORE_EFFECT_DEFS)) register(type, def);
  for (const [type, def] of Object.entries(CORE_DEATH_DEFS)) register(type, def);
  register(NUMBER_FADE_TYPE, CORE_NUMBER_FADE_DEF);
  return true;
}
