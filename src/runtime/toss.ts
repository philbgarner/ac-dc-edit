/**
 * The little arc an item makes when it spills out of a container or is dropped:
 * up and over to its landing spot, then one small bounce. Positions are in
 * continuous cell units (see FloorItem); `y` is height above the floor in cells.
 */
export interface TossPoint {
  x: number;
  z: number;
  y: number;
}

/** How long a toss takes, and how far apart consecutive items start. */
export const TOSS_MS = 350;
export const TOSS_STAGGER_MS = 40;
/** Peak height of the main arc, and of the bounce, in cells. */
export const TOSS_PEAK = 0.35;
export const BOUNCE_PEAK = 0.06;
/** Share of the toss spent on the main arc (the rest is the bounce). */
const ARC = 0.8;

/** Where a tossed item is at `t` (0..1, clamped) on its way from `from` (height `fromY`) to `to` (on the floor). */
export function tossAt(t: number, from: { x: number; z: number }, to: { x: number; z: number }, fromY = 0.25): TossPoint {
  const u = Math.max(0, Math.min(1, t));
  if (u >= ARC) {
    const b = (u - ARC) / (1 - ARC);
    return { x: to.x, z: to.z, y: 4 * BOUNCE_PEAK * b * (1 - b) };
  }
  const a = u / ARC;
  // Ease out across the floor; a parabola from fromY up past TOSS_PEAK and down to 0.
  const e = 1 - (1 - a) * (1 - a);
  const y = fromY * (1 - a) + 4 * TOSS_PEAK * a * (1 - a);
  return { x: from.x + (to.x - from.x) * e, z: from.z + (to.z - from.z) * e, y };
}
