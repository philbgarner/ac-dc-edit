/** Picking a map cell with a ray, for any mix of floor and wall heights. Pure (no three.js, no DOM). */

export interface PickRay {
  origin: { x: number; y: number; z: number };
  dir: { x: number; y: number; z: number };
}

export interface PickMap {
  width: number;
  height: number;
  /** World size of a cell. */
  tileSize: number;
  isSolid(x: number, z: number): boolean;
  /** World Y of the cell's surface seen from above: an open cell's floor, a solid cell's cap. */
  surfaceY(x: number, z: number): number;
}

/**
 * The first cell whose surface a downward ray meets, walking the cells it crosses in order: an open
 * cell's floor (or the side of a raised one) or the top of a solid cell. Null when it meets nothing
 * in the map, or meets the side of a solid cell first (the caller decides what a wall face means).
 */
export function pickCell({ origin, dir }: PickRay, map: PickMap): { x: number; z: number } | null {
  if (!(dir.y < 0)) return null;
  const s = map.tileSize;
  let x = Math.floor(origin.x / s), z = Math.floor(origin.z / s);
  const stepX = Math.sign(dir.x), stepZ = Math.sign(dir.z);
  // Ray distance to the next cell border on each axis.
  const border = (cell: number, step: number, from: number, d: number) => (step === 0 ? Infinity : ((cell + (step > 0 ? 1 : 0)) * s - from) / d);
  const yAt = (t: number) => origin.y + dir.y * t;
  let enter = 0;
  for (;;) {
    // Past the map and moving away from it: nothing left to meet.
    if ((x < 0 && stepX <= 0) || (x >= map.width && stepX >= 0) || (z < 0 && stepZ <= 0) || (z >= map.height && stepZ >= 0)) return null;
    const tx = border(x, stepX, origin.x, dir.x), tz = border(z, stepZ, origin.z, dir.z);
    const exit = Math.min(tx, tz);
    if (x >= 0 && z >= 0 && x < map.width && z < map.height) {
      const y = map.surfaceY(x, z);
      if (exit === Infinity || yAt(exit) <= y) {
        // Came in below a solid cell's top: that is its side, not its cap. The camera's own cell has no side.
        if (map.isSolid(x, z) && enter > 0 && yAt(enter) < y) return null;
        return { x, z };
      }
    }
    if (tx <= tz) x += stepX;
    else z += stepZ;
    enter = exit;
  }
}
