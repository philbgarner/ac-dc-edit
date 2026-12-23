/**
 * Pure animation math for a monster's idle shuffle, its sprite flip, and the
 * attack lunge — no THREE.js, no atomic-core, no DOM. `liveLevel.ts` is the
 * only caller; it converts these sprite-width / cell-fraction numbers into
 * placement offsets and drives them from a rAF loop.
 *
 * Measured against the reference GIF (`~/Downloads/GIF_10-11-2026_3-40-30_PM.gif`):
 * a sprite ~90 px wide holds still, hops ~5 px (≈1/16 of its width) four times in one
 * direction (0 → +5 → +11 → +17 → +21 px), mirrors at once, then hops back the same way —
 * a stepped, pixel-art shuffle, not a smooth drift.
 */

export type ArtFacing = "left" | "right";
export type ArtFacingOverride = "auto" | ArtFacing;

/** Deterministic PRNG from an integer seed (mulberry32). Pure: same seed → same sequence. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SwayOptions {
  /** "step": hold, then hop (the reference look). "smooth": eased drift. Default "step". */
  style: "step" | "smooth";
  /** Hop length, as a fraction of the sprite's width. Default 1/16. */
  hop: number;
  /** Hops before turning around. Default 4 (≈ ¼ sprite width end to end). */
  hops: number;
  /** Hold between hops, ms: [min, max] (seeded jitter). Default [1100, 1400]. */
  hold: [number, number];
  /** How long one hop takes, ms (0 = instant snap, as in the GIF). Default 0; "smooth" uses hold-length eased drifts. */
  hopMs: number;
}

export const SWAY_DEFAULTS: SwayOptions = {
  style: "step",
  hop: 1 / 16,
  hops: 4,
  hold: [1100, 1400],
  hopMs: 0,
};

/**
 * Where an idle sprite is at time `t` (ms): its sideways offset in sprite widths (centred, so it
 * ranges over ±hops·hop/2), and which way it's going (+1 right, -1 left).
 *
 * The cycle is hold → hop, `hops` times in direction `dir`; at the far end `dir` flips at once
 * (the sprite mirrors as it turns, before its first hop back), then it hops back the same number
 * of times. Deterministic from `seed` (a hash of the object id): a seeded starting phase and
 * jittered holds, so monsters don't shuffle in step and any `t` can be evaluated statelessly.
 */
export function swayAt(t: number, seed: number, opts?: Partial<SwayOptions>): { x: number; dir: 1 | -1 } {
  const o: SwayOptions = { ...SWAY_DEFAULTS, ...opts };
  const hops = Math.max(1, Math.floor(o.hops));
  const steps = hops * 2;
  const rand = mulberry32(Math.floor(seed) >>> 0);

  // One full cycle's hold durations, fixed per seed (the first `rand()` calls), plus a seeded
  // starting phase — together these randomise both the starting position and starting direction.
  const holds: number[] = new Array(steps);
  let total = 0;
  for (let i = 0; i < steps; i++) {
    const d = o.hold[0] + rand() * Math.max(0, o.hold[1] - o.hold[0]);
    holds[i] = d;
    total += d;
  }
  if (total <= 0) return { x: 0, dir: 1 };
  const phase = rand() * total;
  const tt = (((t + phase) % total) + total) % total;

  let i = 0;
  let acc = 0;
  for (; i < steps - 1; i++) {
    if (tt < acc + holds[i]) break;
    acc += holds[i];
  }
  const dur = holds[i];
  const into = Math.min(dur, Math.max(0, tt - acc));

  // Hold position for segment i (0..hops out, hops..2hops-1 back down to 1), and the direction of
  // the hop that ends it (out while i < hops, back from i == hops, which is "mirrors at once").
  const kAt = (idx: number) => (idx <= hops ? idx : steps - idx);
  const dirAt = (idx: number): 1 | -1 => (idx < hops ? 1 : -1);

  const center = (hops * o.hop) / 2;
  const kCur = kAt(i);
  const dir = dirAt(i);
  const xCur = kCur * o.hop - center;

  if (o.style === "smooth") {
    const kNext = kAt((i + 1) % steps);
    const xNext = kNext * o.hop - center;
    const frac = dur > 0 ? into / dur : 0;
    const e = frac * frac * (3 - 2 * frac); // smoothstep
    return { x: xCur + (xNext - xCur) * e, dir };
  }

  // "step": flat at xCur for the whole hold. hopMs > 0 eases into the next position over the
  // hold's last hopMs — 0 (the default) is an instant snap at the boundary, as in the GIF.
  if (o.hopMs > 0 && dur > 0) {
    const remaining = dur - into;
    if (remaining < o.hopMs) {
      const kNext = kAt((i + 1) % steps);
      const xNext = kNext * o.hop - center;
      const e = Math.min(1, Math.max(0, 1 - remaining / o.hopMs));
      return { x: xCur + (xNext - xCur) * e, dir };
    }
  }
  return { x: xCur, dir };
}

/** World-space "screen right" unit vector (in x/z) for a first-person camera at yaw `yaw` (radians). */
export function screenRight(yaw: number): { x: number; z: number } {
  return { x: Math.cos(yaw), z: -Math.sin(yaw) };
}

/**
 * Which way an object's sprite faces on screen, combining the atlas sprite's own `facing`
 * attribute with a per-object override. `override: "auto"` (the default) uses the sprite
 * attribute; anything else (no attribute, or an override of "left"/"right") wins outright.
 * Unknown defaults to "right".
 */
export function spriteFacing(attr: Record<string, string | number | boolean> | undefined, override: ArtFacingOverride = "auto"): ArtFacing {
  if (override === "left" || override === "right") return override;
  return attr?.facing === "left" ? "left" : "right";
}

/**
 * Whether a billboard moving `dir` on screen (1 = right, -1 = left) is drawn mirrored. Only an
 * "auto" art facing flips (when it moves against the way its art looks); an object whose Art faces
 * is set to "left" or "right" is never mirrored.
 */
export function swayFlip(dir: 1 | -1, art: ArtFacing, override: ArtFacingOverride = "auto"): boolean {
  if (override !== "auto") return false;
  return (dir === 1 ? "right" : "left") !== art;
}

export interface LungeOptions {
  /** Total duration, ms. Default 250. */
  durationMs: number;
  /** Peak distance toward the target, as a fraction of a cell. Default 0.2. */
  distance: number;
}

export const LUNGE_DEFAULTS: LungeOptions = { durationMs: 250, distance: 0.2 };

/**
 * Progress of an attack lunge at elapsed ms `t` since the swing started: 0 before it starts and
 * once it ends — so handing back to the idle sway's own position is seamless, no discontinuity —
 * easing up to `distance` at the midpoint and back down to 0. `seed` is accepted for API parity
 * with `swayAt` (room for per-monster variation later); it isn't used yet.
 */
export function lungeAt(t: number, seed: number, opts?: Partial<LungeOptions>): number {
  void seed;
  const o: LungeOptions = { ...LUNGE_DEFAULTS, ...opts };
  if (o.durationMs <= 0 || t <= 0 || t >= o.durationMs) return 0;
  return Math.sin((Math.PI * t) / o.durationMs) * o.distance;
}

/** The attack-sprite rush: a real move toward the camera, then back, then a hold on the attack frame. */
export const ATTACK_RUSH = { rushMs: 110, returnMs: 170, holdMs: 120, minGap: 0.3, maxPeak: 0.7 } as const;
/** Whole sequence, ms: the attack frame shows for all of it. */
export const ATTACK_TOTAL_MS = ATTACK_RUSH.rushMs + ATTACK_RUSH.returnMs + ATTACK_RUSH.holdMs;

/** How far (cells) a monster `dist` cells from the party rushes: never closer than `minGap` to it, never past `maxPeak`. */
export function rushPeak(dist: number): number {
  if (!Number.isFinite(dist)) return 0;
  return Math.min(ATTACK_RUSH.maxPeak, Math.max(0, dist - ATTACK_RUSH.minGap));
}

/**
 * Offset toward the party (cells, 0..peak) at elapsed ms `t` into an attack-sprite sequence:
 * ease-out up over `rushMs`, ease-in-out back down over `returnMs`, 0 during the hold and outside the sequence.
 */
export function attackRushAt(t: number, peak: number): number {
  const { rushMs, returnMs } = ATTACK_RUSH;
  if (!(peak > 0) || !(t > 0) || t >= ATTACK_TOTAL_MS) return 0;
  if (t < rushMs) {
    const f = t / rushMs;
    return peak * (1 - (1 - f) * (1 - f));
  }
  if (t < rushMs + returnMs) {
    const f = (t - rushMs) / returnMs;
    return peak * (1 - f * f * (3 - 2 * f));
  }
  return 0;
}
