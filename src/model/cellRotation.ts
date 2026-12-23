import type { Level } from "./types";

/**
 * Per-cell texture rotation (the floorRot / wallRot / ceilRot cell layers).
 *
 * A stored value is a clockwise quarter turn (0–3) as seen looking at the surface, the same
 * convention as an object's Rotate setting. atomic-core counts counter-clockwise, so
 * toAtomicRotation is the only place stored turns are converted.
 */

/** Clockwise quarter turns as seen looking at the surface. */
export type QuarterTurns = 0 | 1 | 2 | 3;

/** A brush rotation: a fixed turn, or a random turn for each painted cell. */
export type RotationChoice = QuarterTurns | "random";

/** Is `v` a valid brush rotation (0–3 or "random")? */
export function isRotationChoice(v: unknown): v is RotationChoice {
  return v === 0 || v === 1 || v === 2 || v === 3 || v === "random";
}

/** atomic-core's face rotation (counter-clockwise quarter turns as seen on the face) for a stored clockwise turn. */
export function toAtomicRotation(cw: number): QuarterTurns {
  return ((4 - (cw & 3)) % 4) as QuarterTurns;
}

/**
 * A deterministic random quarter turn for cell (x, z) under `seed`. One stroke uses one seed, so a
 * cell the brush passes over twice keeps its first turn; a new stroke (new seed) rerolls.
 */
export function randomQuarterTurn(x: number, z: number, seed: number): QuarterTurns {
  let h = Math.imul(x | 0, 0x9e3779b1) ^ Math.imul(z | 0, 0x85ebca77) ^ Math.imul(seed | 0, 0xc2b2ae3d);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return ((h >>> 0) & 3) as QuarterTurns;
}

/** The turn a brush choice stores at cell (x, z). */
export function resolveRotation(choice: RotationChoice, x: number, z: number, seed: number): QuarterTurns {
  return choice === "random" ? randomQuarterTurn(x, z, seed) : ((choice & 3) as QuarterTurns);
}

/**
 * Hover status suffix for cell `i`: " · turned floor 90° ceil 180° top 270°" (open),
 * " · wall turned 90° top 180°" (solid), or "".
 */
export function rotationStatus(level: Level, i: number): string {
  const { solid, floorRot, wallRot, ceilRot, topRot } = level.cells;
  const t = (topRot?.[i] ?? 0) & 3;
  const top = t ? `top ${t * 90}°` : "";
  if (solid[i]) {
    const w = wallRot[i] & 3;
    if (w) return ` · wall turned ${w * 90}°${top ? ` ${top}` : ""}`;
    return top ? ` · turned ${top}` : "";
  }
  const parts: string[] = [];
  const f = floorRot[i] & 3;
  const c = ceilRot[i] & 3;
  if (f) parts.push(`floor ${f * 90}°`);
  if (c) parts.push(`ceil ${c * 90}°`);
  if (top) parts.push(top);
  return parts.length ? ` · turned ${parts.join(" ")}` : "";
}
