/** First-person look up/down: limits, clamping, key speed and drag distance. Degrees, positive = down. */
import type { GraphicsSettings } from "./types";

export const DEFAULT_CAMERA_PITCH = 12; // must match DEFAULT_GRAPHICS.cameraPitch (tested)
export const DEFAULT_LOOK_UP = 45;
export const DEFAULT_LOOK_DOWN = 60;
export const MAX_LOOK_LIMIT = 90;
export const LOOK_KEY_DEG_PER_SEC = 90;
export const LOOK_KEY_MAX_STEP_MS = 100;
export const LOOK_DRAG_DEG_PER_HEIGHT = 90;
export const LOOK_DRAG_THRESHOLD_PX = 4;

/** Degrees, positive = down: min is the highest look up, max the furthest down. */
export interface PitchLimits { min: number; max: number }

export function clampLookLimit(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(MAX_LOOK_LIMIT, Math.max(0, v)) : fallback;
}

/** The pitch the view starts at (and recentres to): Camera pitch as it is, unclamped. */
export function restingPitch(g: Partial<GraphicsSettings>): number {
  const p = g.cameraPitch;
  return typeof p === "number" && Number.isFinite(p) ? p : DEFAULT_CAMERA_PITCH;
}

/** The limits in effect: the project's, widened to include Camera pitch. */
export function pitchLimits(g: Partial<GraphicsSettings>): PitchLimits {
  const up = clampLookLimit(g.lookUpLimit, DEFAULT_LOOK_UP);
  const down = clampLookLimit(g.lookDownLimit, DEFAULT_LOOK_DOWN);
  const rest = restingPitch(g);
  return { min: Math.min(-up, rest) + 0, max: Math.max(down, rest) }; // + 0: no -0
}

export function clampPitch(degrees: number, limits: PitchLimits): number {
  return Math.min(limits.max, Math.max(limits.min, degrees));
}

/** Degrees a held look key tilts in a frame of `dtMs` (capped, so a stalled tab doesn't jump). */
export function keyPitchStep(direction: -1 | 0 | 1, dtMs: number): number {
  return (direction * LOOK_KEY_DEG_PER_SEC * Math.min(LOOK_KEY_MAX_STEP_MS, Math.max(0, dtMs))) / 1000;
}

/** Degrees for a vertical drag of `dyPx` (screen y grows downwards, so mouse up looks up). */
export function dragPitchDelta(dyPx: number, heightPx: number): number {
  return heightPx > 0 ? (dyPx * LOOK_DRAG_DEG_PER_HEIGHT) / heightPx : 0;
}

export function isLookDrag(dxPx: number, dyPx: number): boolean {
  return Math.hypot(dxPx, dyPx) >= LOOK_DRAG_THRESHOLD_PX;
}
