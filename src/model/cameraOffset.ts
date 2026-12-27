/**
 * First-person camera offset (pure; no React, no atomic-core). The offset is in cells, relative to
 * atomic-core's default eye, in the camera's own frame: x right, y up, z back. 0,0,0 is the normal view.
 */

/** Default eye height in cells (atomic-core's EYE_HEIGHT_FACTOR; keep in step). */
export const EYE_HEIGHT_CELLS = 0.66;
/** Default pull-back behind the party's cell centre, in cells (atomic-core's PULLBACK; keep in step). */
export const PULLBACK_CELLS = 0.5;
/** Right and back are each limited to -10..10 cells. */
export const MAX_OFFSET_SIDE_CELLS = 10;
/** The absolute eye height stays within 0.1..10 cells. */
export const MIN_EYE_CELLS = 0.1;
export const MAX_EYE_CELLS = 10;

export interface CameraOffset { x: number; y: number; z: number }

const tenths = (n: number) => Math.round(n * 10) / 10;
const finite = (n: unknown): number => (typeof n === "number" && Number.isFinite(n) ? n : 0);

/** Lowest and highest y offset (cells), whole tenths inside the eye height limits. */
export const MIN_OFFSET_Y_CELLS = Math.ceil((MIN_EYE_CELLS - EYE_HEIGHT_CELLS) * 10 - 1e-9) / 10;
export const MAX_OFFSET_Y_CELLS = Math.floor((MAX_EYE_CELLS - EYE_HEIGHT_CELLS) * 10 + 1e-9) / 10;

/** Clamp to the allowed ranges and round to tenths; anything that isn't a finite number becomes 0. */
export function clampCameraOffset(o: { x?: unknown; y?: unknown; z?: unknown }): CameraOffset {
  const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
  const side = (v: unknown) => tenths(clamp(finite(v), -MAX_OFFSET_SIDE_CELLS, MAX_OFFSET_SIDE_CELLS));
  const y = tenths(clamp(finite(o.y), MIN_EYE_CELLS - EYE_HEIGHT_CELLS, MAX_EYE_CELLS - EYE_HEIGHT_CELLS));
  return { x: side(o.x) + 0, y: clamp(y, MIN_OFFSET_Y_CELLS, MAX_OFFSET_Y_CELLS) + 0, z: side(o.z) + 0 };
}

/** The real eye position for a (clamped) offset: height above the floor, cells behind the cell centre, cells to the right. */
export function eyeFromOffset(o: { x?: unknown; y?: unknown; z?: unknown }): { height: number; back: number; side: number } {
  const c = clampCameraOffset(o);
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return { height: r2(EYE_HEIGHT_CELLS + c.y), back: r2(PULLBACK_CELLS + c.z), side: c.x };
}

/** The clamped offset in world units (cells times tile size). */
export function cameraOffsetWorld(o: { x?: unknown; y?: unknown; z?: unknown }, tileSize: number): CameraOffset {
  const c = clampCameraOffset(o);
  return { x: c.x * tileSize, y: c.y * tileSize, z: c.z * tileSize };
}

/** Panel conversions: the field shows whole tenths, the setting stores cells. */
export const offsetToTenths = (cells: number | undefined): number => Math.round(finite(cells) * 10);
export const tenthsToOffset = (t: number): number => t / 10 + 0;
