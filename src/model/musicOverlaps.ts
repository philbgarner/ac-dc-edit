/** Which music areas the party can be in at once on a level, for the Dungeon window. Pure. */
import { musicAreasAt } from "../runtime/musicAreas";
import { footprintCells } from "../traps/target";
import { hasBattle, heardStems, heldOf, musicOf, type MusicCue } from "./music";
import type { CellRef, Level } from "./types";

export interface MusicOverlap {
  /** In the order of their names. A single one is here because a fight adds to it. */
  areas: string[];
  /** Where the party can stand in all of them, and in no other. */
  cells: CellRef[];
  /** A fight there adds its music too. */
  battle: boolean;
}

const sameMix = (a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>) => a.size === b.size && [...a].every(([id, v]) => b.get(id) === v);

/**
 * Every set of areas that stack: more is heard than one of them alone plays. Those of whole loops don't, as they take
 * turns. The larger sets come first. `canStand`: whether the party can get to a cell.
 */
export function musicOverlaps(level: Level, piece: MusicCue, canStand: (c: CellRef) => boolean): MusicOverlap[] {
  // Only cells that some area covers, as looking one up goes through every trigger.
  const cells = new Map<number, CellRef>();
  const add = (c: CellRef) => { if (c.x >= 0 && c.z >= 0 && c.x < level.width && c.z < level.height) cells.set(c.z * level.width + c.x, c); };
  for (const o of level.objects) if (o.kind === "trap" && o.trapType === "areaTrigger" && musicOf(o.props.music)) footprintCells(o).forEach(add);
  const fights = hasBattle(piece);
  if (fights) level.cells.roomId.forEach((id, i) => { if (id && musicOf(level.rooms[id]?.music)) add({ x: i % level.width, z: Math.floor(i / level.width) }); });

  const sets = new Map<string, { areas: string[]; cells: CellRef[] }>();
  for (const [, cell] of [...cells].sort(([a], [b]) => a - b)) {
    if (!canStand(cell)) continue;
    const names = heldOf(piece, { areas: [...new Set(musicAreasAt(level, cell).map((a) => a.name))], battle: false }).areas;
    if (!names.length) continue;
    names.sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    const key = JSON.stringify(names);
    const set = sets.get(key) ?? { areas: names, cells: [] };
    set.cells.push(cell);
    sets.set(key, set);
  }

  const out: MusicOverlap[] = [];
  for (const { areas, cells: at } of sets.values()) {
    const mix = heardStems(piece, { areas, battle: false });
    const stacks = areas.length > 1 && !areas.some((a) => sameMix(mix, heardStems(piece, { areas: [a], battle: false })));
    const fight = heardStems(piece, { areas, battle: true });
    const battle = fights && !sameMix(fight, mix) && !sameMix(fight, heardStems(piece, { areas: [], battle: true }));
    if (stacks || battle) out.push({ areas, cells: at, battle });
  }
  return out.sort((a, b) => b.areas.length - a.areas.length || b.cells.length - a.cells.length);
}
