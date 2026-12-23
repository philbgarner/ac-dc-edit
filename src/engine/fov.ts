/**
 * Field of view by recursive shadowcasting over 8 octants: the same algorithm (and radius) atomic-core
 * uses for its minimap fog, which it doesn't export. Pure: no DOM, no atomic-core.
 */

/** atomic-core's FOV radius (cells). */
export const FOV_RADIUS = 12;

const OCTANTS: readonly (readonly [number, number, number, number])[] = [
  [1, 0, 0, 1], [0, 1, 1, 0], [0, -1, 1, 0], [-1, 0, 0, 1],
  [-1, 0, 0, -1], [0, -1, -1, 0], [0, 1, -1, 0], [1, 0, 0, -1],
];

/**
 * Visit every cell visible from (ox, oz) within `radius`. Opaque cells are visited (you see the wall)
 * but block what's behind them. `visit` may get out-of-map cells: bounds-check there.
 */
export function computeFov(
  ox: number, oz: number,
  isOpaque: (x: number, z: number) => boolean,
  visit: (x: number, z: number) => void,
  radius = FOV_RADIUS,
): void {
  const radiusSq = radius * radius;
  visit(ox, oz);
  const cast = (row: number, start: number, end: number, xx: number, xy: number, yx: number, yy: number): void => {
    if (start < end) return;
    for (let j = row; j <= radius; j++) {
      const dy = -j;
      let blocked = false;
      let newStart = 0;
      for (let dx = -j; dx <= 0; dx++) {
        const lSlope = (dx - 0.5) / (dy + 0.5);
        const rSlope = (dx + 0.5) / (dy - 0.5);
        if (start < rSlope) continue;
        if (end > lSlope) break;
        const mx = ox + dx * xx + dy * xy;
        const mz = oz + dx * yx + dy * yy;
        if (dx * dx + dy * dy <= radiusSq) visit(mx, mz);
        if (blocked) {
          if (isOpaque(mx, mz)) newStart = rSlope;
          else { blocked = false; start = newStart; }
        } else if (isOpaque(mx, mz) && j < radius) {
          blocked = true;
          cast(j + 1, start, lSlope, xx, xy, yx, yy);
          newStart = rSlope;
        }
      }
      if (blocked) break;
    }
  };
  for (const [xx, xy, yx, yy] of OCTANTS) cast(1, 1, 0, xx, xy, yx, yy);
}

/**
 * Reset a fog state (explored/visible masks, `width` cells per row) to what can be seen from (ox, oz)
 * right now: everything else is unexplored. Out-of-map cells count as opaque.
 */
export function resetFog(
  fog: { explored: Uint8Array; visible: Uint8Array },
  width: number, height: number, ox: number, oz: number,
  isOpaque: (x: number, z: number) => boolean,
): void {
  fog.explored.fill(0);
  fog.visible.fill(0);
  const opaque = (x: number, z: number) => x < 0 || z < 0 || x >= width || z >= height || isOpaque(x, z);
  computeFov(ox, oz, opaque, (x, z) => {
    if (x < 0 || z < 0 || x >= width || z >= height) return;
    const i = z * width + x;
    fog.visible[i] = 1;
    fog.explored[i] = 1;
  });
}

/**
 * Visit every cell within `range` cells of `from` (Chebyshev distance: a square) that is in line of
 * sight. It runs `computeFov` with radius `range·√2` (computeFov's radius is Euclidean, so that
 * covers the square's corners) and drops cells outside the square. As with `computeFov`, an opaque
 * cell is visited (you see its face) but hides what's behind it; `visit` may get out-of-map cells.
 * Range 0 visits only `from`. Shared by checkpoints and the click range.
 */
export function visibleWithin(
  from: { x: number; z: number },
  range: number,
  isOpaque: (x: number, z: number) => boolean,
  visit: (x: number, z: number) => void,
): void {
  const r = Math.max(0, Math.floor(range));
  if (r === 0) { visit(from.x, from.z); return; }
  computeFov(from.x, from.z, isOpaque, (x, z) => {
    if (Math.max(Math.abs(x - from.x), Math.abs(z - from.z)) <= r) visit(x, z);
  }, r * Math.SQRT2);
}

/**
 * True when `to` is within `range` cells of `from` (Chebyshev) and in line of sight: walls and closed
 * doors (whatever `isOpaque` says) block it, but an opaque `to` itself counts as seen (a wall button,
 * a door). False at once, with no FOV work, when `to` is out of range. Shared by checkpoints and the
 * click range.
 */
export function withinSight(
  from: { x: number; z: number },
  to: { x: number; z: number },
  range: number,
  isOpaque: (x: number, z: number) => boolean,
): boolean {
  if (Math.max(Math.abs(to.x - from.x), Math.abs(to.z - from.z)) > Math.max(0, Math.floor(range))) return false;
  let seen = false;
  visibleWithin(from, range, isOpaque, (x, z) => { if (x === to.x && z === to.z) seen = true; });
  return seen;
}
