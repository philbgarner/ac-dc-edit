// The open areas of a room (the alcoves of a crypt, the caves of a cavern), found from each cell's distance to the
// nearest wall as atomic-core's cave generator does, but on a level as painted: a peak of the distance is the middle
// of an area, and one-wide passages have none. Decorate spreads big counts over them. Pure.
import type { CellRef, Level } from "../model/types";
import { inBounds } from "../model/ops";

/** Areas smaller than this aren't worth filling by themselves. */
const MIN_AREA = 4;

/** The eight directions: a diagonal wall counts, so a crossing of passages is as narrow as they are. */
const AROUND: readonly CellRef[] = [-1, 0, 1].flatMap((z) => [-1, 0, 1].map((x) => ({ x, z }))).filter((d) => d.x !== 0 || d.z !== 0);

/** Per cell, the steps (diagonals too) to the nearest rock or the level's edge: 0 for rock, 1 beside it. */
export function wallDistance(level: Level): Uint16Array {
  const { width, height } = level;
  const { solid } = level.cells;
  const out = new Uint16Array(width * height);
  let ring: CellRef[] = [];
  for (let z = 0; z < height; z++) {
    for (let x = 0; x < width; x++) {
      if (solid[z * width + x] || !AROUND.some((d) => !inBounds(level, x + d.x, z + d.z) || solid[(z + d.z) * width + x + d.x])) continue;
      out[z * width + x] = 1;
      ring.push({ x, z });
    }
  }
  for (let distance = 2; ring.length; distance++) {
    const next: CellRef[] = [];
    for (const c of ring) {
      for (const d of AROUND) {
        const x = c.x + d.x, z = c.z + d.z;
        if (!inBounds(level, x, z) || solid[z * width + x] || out[z * width + x]) continue;
        out[z * width + x] = distance;
        next.push({ x, z });
      }
    }
    ring = next;
  }
  return out;
}

/**
 * The room's open areas, biggest first: round each peak of the wall distance, the cells no further from it than the
 * wall is. Each cell is in one area at most, and passages are in none.
 */
export function openAreas(level: Level, roomId: number): CellRef[][] {
  const { width } = level;
  const distance = wallDistance(level);
  const key = (x: number, z: number) => z * width + x;
  const inRoom = (x: number, z: number) => inBounds(level, x, z) && !level.cells.solid[key(x, z)] && level.cells.roomId[key(x, z)] === roomId;

  const peaks: { cells: CellRef[]; distance: number }[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < distance.length; i++) {
    const start = { x: i % width, z: Math.floor(i / width) };
    if (distance[i] < 2 || seen.has(i) || !inRoom(start.x, start.z)) continue;
    // Neighbours at the same distance are one peak, unless one of them has a higher neighbour.
    const cells = [start];
    let isPeak = true;
    seen.add(i);
    for (let n = 0; n < cells.length; n++) {
      for (const d of AROUND) {
        const x = cells[n].x + d.x, z = cells[n].z + d.z;
        if (!inRoom(x, z)) continue;
        if (distance[key(x, z)] > distance[i]) isPeak = false;
        else if (distance[key(x, z)] === distance[i] && !seen.has(key(x, z))) { seen.add(key(x, z)); cells.push({ x, z }); }
      }
    }
    if (isPeak) peaks.push({ cells, distance: distance[i] });
  }

  const used = new Set<number>();
  return peaks
    .sort((a, b) => b.distance - a.distance)
    .map((peak) => {
      const reach = peak.distance - 1;
      const area: CellRef[] = [];
      for (const c of peak.cells) {
        for (let z = c.z - reach; z <= c.z + reach; z++) {
          for (let x = c.x - reach; x <= c.x + reach; x++) {
            if (!inRoom(x, z) || used.has(key(x, z))) continue;
            used.add(key(x, z));
            area.push({ x, z });
          }
        }
      }
      return area;
    })
    .filter((area) => area.length >= MIN_AREA)
    .sort((a, b) => b.length - a.length);
}
