// What already fills a level's cells, in layers, so a rug can lie under a table and a hanging can share a
// cell with a chest: "solid" is anything that takes the floor space, "floor" walk-over floor pieces and
// "wall" whatever hangs on one face of a cell (levers and buttons too). `blocked` is what nobody can walk through. Pure.
import type { CellRef, Level, PlacedObject } from "../model/types";
import { displayOf } from "../traps/registry";
import { isWallMounted } from "../traps/target";

export type Layer = "solid" | "floor" | "wall";
export interface Occupancy { solid: Set<number>; floor: Set<number>; wall: Set<string>; blocked: Set<number> }

/** Every cell an object occupies: its own, its area cells and its `to` cell. */
export function objectCells(o: PlacedObject): CellRef[] {
  return [{ x: o.x, z: o.z }, ...(o.area ?? []), ...(o.to ? [o.to] : [])];
}

/** "floor" or "wall" for a walk-over decoration (not blocking, not pushable) drawn there; else "solid". */
export function layerOf(o: PlacedObject): Layer {
  if (o.kind !== "decoration" || o.props.blocksMove !== false || o.props.pushable !== false) return "solid";
  const display = displayOf(o);
  return display === "floor" || display === "wall" ? display : "solid";
}

/** `z * width + x` of the object's cells that are inside the level. */
function cellKeys(level: Level, o: PlacedObject): number[] {
  return objectCells(o)
    .filter((c) => c.x >= 0 && c.z >= 0 && c.x < level.width && c.z < level.height)
    .map((c) => c.z * level.width + c.x);
}

const wallKey = (cellKey: number, o: PlacedObject) => `${cellKey}:${o.facing ?? 0}`;

export function occupancyOf(level: Level): Occupancy {
  const occ: Occupancy = { solid: new Set(), floor: new Set(), wall: new Set(), blocked: new Set() };
  for (const o of level.objects) occupy(occ, level, o);
  return occ;
}

/** Is any of the object's cells already filled in its own layer? */
export function conflicts(occ: Occupancy, level: Level, o: PlacedObject): boolean {
  const layer = layerOf(o);
  const onWall = isWallMounted(o);
  return cellKeys(level, o).some((k) => (layer !== "wall" && occ[layer].has(k)) || (onWall && occ.wall.has(wallKey(k, o))));
}

export function occupy(occ: Occupancy, level: Level, o: PlacedObject): void {
  const layer = layerOf(o);
  // A trap, stairs or the player start fill the floor layer too, so a rug never hides them.
  const underToo = o.kind === "trap" || o.kind === "stairs" || o.kind === "playerStart";
  const blocks = (o.kind === "decoration" || o.kind === "loot") && o.props.blocksMove !== false;
  for (const k of cellKeys(level, o)) {
    if (isWallMounted(o)) occ.wall.add(wallKey(k, o));
    if (layer !== "wall") occ[layer].add(k);
    if (underToo) occ.floor.add(k);
    if (blocks) occ.blocked.add(k);
  }
}
