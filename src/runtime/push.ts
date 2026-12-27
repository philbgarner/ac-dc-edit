/**
 * Pushable furniture rules. Pure (no DOM/atomic-core/editor store) so the
 * preview and a future standalone game runtime can share them.
 *
 * Furniture that doesn't block movement is pushable: walking into its cell
 * shoves it one cell further in the same direction and the player steps into
 * the cell it left (Sokoban style). If the far cell isn't free, nothing moves. Signs are never
 * pushable: the simulator reads them at their placed cell. With `pushable` false (a rug, a wall
 * hanging) the piece stays put and is walked over; a missing value means pushable.
 */
import { tooSteep } from "../model/maxStep";
import type { CellRef, Level, PlacedObject } from "../model/types";

/** Live positions of objects that have moved since the level loaded (id → cell). */
export type Positions = ReadonlyMap<string, CellRef>;

export const isPushable = (o: PlacedObject) => o.kind === "decoration" && o.props.blocksMove === false && o.props.pushable !== false && o.props.type !== "sign";

const posOf = (o: PlacedObject, positions: Positions): CellRef => positions.get(o.id) ?? { x: o.x, z: o.z };

/** Is this object gone from play (e.g. destroyed furniture)? Matches it rejects are skipped. */
export type Gone = (id: string) => boolean;

/** The pushable object currently on a cell, if any. `gone` skips destroyed furniture (debris isn't pushable). */
export function pushableAt(level: Level, positions: Positions, x: number, z: number, gone?: Gone): PlacedObject | null {
  return level.objects.find((o) => {
    if (!isPushable(o) || gone?.(o.id)) return false;
    const p = posOf(o, positions);
    return p.x === x && p.z === z;
  }) ?? null;
}

/**
 * The trap-destroyer decoration currently on a cell, if any (live positions). Pushed or placed
 * there; it need not be pushable itself. `gone` skips destroyed furniture (a broken boulder jams nothing).
 */
export function trapDestroyerAt(level: Level, positions: Positions, x: number, z: number, gone?: Gone): PlacedObject | null {
  return level.objects.find((o) => {
    if (o.kind !== "decoration" || o.props.trapDestroyer !== true || gone?.(o.id)) return false;
    const p = posOf(o, positions);
    return p.x === x && p.z === z;
  }) ?? null;
}

export interface PushPlan {
  id: string;
  from: CellRef;
  to: CellRef;
}

export type PushResult = { kind: "none" } | { kind: "push"; plan: PushPlan } | { kind: "blocked"; object: PlacedObject };

/**
 * What happens when the player at `from` moves by `dir`. `isWalkable` is the
 * host's view of the destination (walls, blocking furniture/monsters, closed
 * doors); pushables can't stack, so another pushable there also blocks. Over the level's step limit (Level.maxStep) a piece
 * can be pushed down but not up. `gone` skips destroyed
 * furniture, which can neither be pushed nor stop a push.
 */
export function planPush(
  level: Level,
  positions: Positions,
  from: CellRef,
  dir: CellRef,
  isWalkable: (x: number, z: number) => boolean,
  gone?: Gone,
): PushResult {
  const at = { x: from.x + dir.x, z: from.z + dir.z };
  const object = pushableAt(level, positions, at.x, at.z, gone);
  if (!object) return { kind: "none" };
  const to = { x: at.x + dir.x, z: at.z + dir.z };
  const inside = to.x >= 0 && to.z >= 0 && to.x < level.width && to.z < level.height;
  if (!inside || level.cells.solid[to.z * level.width + to.x] || !isWalkable(to.x, to.z) || pushableAt(level, positions, to.x, to.z, gone)
    || tooSteep(level, at, to) === "up")
    return { kind: "blocked", object };
  return { kind: "push", plan: { id: object.id, from: at, to } };
}

/** The level with moved objects at their live positions (for rebuilding a revisited level). */
export function withPositions(level: Level, positions: Positions): Level {
  if (!positions.size) return level;
  return { ...level, objects: level.objects.map((o) => (positions.has(o.id) ? { ...o, ...positions.get(o.id)! } : o)) };
}
