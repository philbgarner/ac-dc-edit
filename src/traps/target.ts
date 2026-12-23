/**
 * Where traps are and where their effects land. Pure (no DOM/atomic-core):
 * the simulator uses it to decide who gets hurt and the editor to draw a
 * trap's target area.
 */
import type { CellRef, Facing, Level, PlacedObject } from "../model/types";
import { lineCells } from "../model/ops";
import { displayOf, getTrapType, isShrine, type Display } from "./registry";

/** Facing → unit grid step (0 north, 1 east, 2 south, 3 west), as in liveLevel's facingToYaw. */
export const FACING_STEP: readonly CellRef[] = [{ x: 0, z: -1 }, { x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }];

/**
 * Whether Facing on this object means "the way it faces, mounted on the opposite wall": its trap
 * type's footprint is `wall`, or it is displayed as a wall decal (Display as = wall). The one
 * predicate behind decals, the damage line, detection, clicks and the v6 facing migration.
 */
export function isWallMounted(o: PlacedObject): boolean {
  // Facing already means something else here (the way the party faces on arrival at a teleporter), so it's never flipped.
  if (o.kind === "playerStart" || FACING_OWN_MEANING.has(o.trapType ?? "")) return false;
  return getTrapType(o.trapType)?.footprint === "wall" || displayOf(o) === "wall";
}

/** Trap types whose Facing is a gameplay direction (teleport arrival), not a wall. A checkpoint's Facing is the way the party faces on restore, but its glyph is still mounted opposite it. */
const FACING_OWN_MEANING: ReadonlySet<string> = new Set(["teleport"]);

/**
 * The wall of its cell an object is drawn on with Display as = wall: the mounted wall for
 * wall-mounted objects (including a wall-displayed checkpoint); for teleporters, whose Facing means
 * something else, the wall Facing names.
 */
export function decalWall(o: PlacedObject): Facing {
  return isWallMounted(o) ? mountWall(o) : ((((o.facing ?? 0) % 4) + 4) % 4) as Facing;
}

/** The wall of its own cell a wall-mounted object sits on: opposite its facing (a button facing north is on the south wall). */
export function mountWall(o: PlacedObject): Facing {
  return ((((o.facing ?? 0) % 4) + 6) % 4) as Facing;
}

/** The solid cell a wall-mounted object's decal is on: one step from its own cell, opposite its Facing. */
export function mountWallCell(o: PlacedObject): CellRef {
  const step = FACING_STEP[mountWall(o)]!;
  return { x: o.x + step.x, z: o.z + step.z };
}

/** Is the cell a wall-mounted object's decal is on a solid cell inside the level? Out of bounds is not solid. */
export function mountEdgeSolid(level: Level, o: PlacedObject): boolean {
  const c = mountWallCell(o);
  return c.x >= 0 && c.z >= 0 && c.x < level.width && c.z < level.height && !!level.cells.solid[c.z * level.width + c.x];
}

/**
 * The display that is actually drawn: a checkpoint or rest point set to Display as = wall with no solid wall in
 * its mount cell falls back to a billboard. Other types keep their display.
 */
export function effectiveDisplay(level: Level, o: PlacedObject): Display {
  const d = displayOf(o);
  return d === "wall" && isShrine(o) && !mountEdgeSolid(level, o) ? "billboard" : d;
}

/**
 * Is `p` on the open side of a wall-mounted object: in the half-plane on its Facing side (its own
 * cell included, never beside or behind the mount wall)?
 */
export function onOpenSide(o: PlacedObject, p: CellRef): boolean {
  const f = FACING_STEP[(((o.facing ?? 0) % 4) + 4) % 4]!;
  return (p.x - o.x) * f.x + (p.z - o.z) * f.z >= 0;
}

/** Cells an object is triggered from: its cell, plus a tripwire's line or a painted area. */
export function footprintCells(o: PlacedObject): CellRef[] {
  // Tripwires cover every cell along the wire between their two nodes.
  if (o.to && getTrapType(o.trapType)?.footprint === "edge") return lineCells(o, o.to);
  const cells = [{ x: o.x, z: o.z }];
  if (o.area) cells.push(...o.area);
  if (o.to) cells.push(o.to);
  return cells;
}

const isOpen = (level: Level, c: CellRef) =>
  c.x >= 0 && c.z >= 0 && c.x < level.width && c.z < level.height && !level.cells.solid[c.z * level.width + c.x];

const intProp = (o: PlacedObject, key: string, d: number) => {
  const v = o.props[key];
  return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : d;
};

/**
 * Cells a trap's effect lands on (see TargetShape in the registry). Lines and
 * bursts start on the trap's own cell and stop at walls; traps that don't
 * affect creatures return [].
 */
export function targetCells(level: Level, o: PlacedObject): CellRef[] {
  const shape = getTrapType(o.trapType)?.target;
  const here = { x: o.x, z: o.z };
  switch (shape) {
    case "cell":
      return [here];
    case "footprint":
      return footprintCells(o);
    case "line": {
      // Out of the trap's wall (opposite its facing), across its cell and onward along its facing.
      const step = FACING_STEP[(((o.facing ?? 0) % 4) + 4) % 4]!;
      const range = Math.max(1, intProp(o, "range", 4));
      const out: CellRef[] = [];
      for (let c = here; out.length < range && isOpen(level, c); c = { x: c.x + step.x, z: c.z + step.z }) out.push(c);
      return out;
    }
    case "burst": {
      // Flood through open cells (4-way), keeping those within the radius.
      const r = intProp(o, "radius", 1);
      if (!isOpen(level, here)) return [here];
      const seen = new Set([`${here.x},${here.z}`]);
      const out: CellRef[] = [];
      const queue = [here];
      while (queue.length) {
        const c = queue.shift()!;
        out.push(c);
        for (const s of FACING_STEP) {
          const n = { x: c.x + s.x, z: c.z + s.z };
          const key = `${n.x},${n.z}`;
          if (seen.has(key)) continue;
          seen.add(key);
          if (isOpen(level, n) && Math.hypot(n.x - here.x, n.z - here.z) <= r + 1e-6) queue.push(n);
        }
      }
      return out;
    }
    default:
      return [];
  }
}
