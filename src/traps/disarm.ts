/**
 * Disarming: which traps the party can try to disarm, and from where. Pure (no DOM, no atomic-core,
 * no simulator import): the simulator rolls and applies the result, the session picks the target.
 */
import type { CellRef, Facing, PlacedObject } from "../model/types";
import { facedBy, isVisibleToParty } from "./detect";
import { DEFAULT_DISARM_CHANCE, getTrapType, isBladeTrap } from "./registry";
import { FACING_STEP, footprintCells } from "./target";

/** The slice of a trap's runtime state disarming reads. */
export interface DisarmState {
  revealed: boolean;
  enabled: boolean;
  spent: boolean;
  broken: boolean;
  disarmed: boolean;
}

/** Why a trap can't be disarmed. */
export type DisarmBlock = "notVisible" | "notDisarmable" | "alreadyDisarmed";

/** Does this trap type have the Disarm chance param at all? (Doors, levers, timers... don't.) */
export const hasDisarmParams = (o: Pick<PlacedObject, "trapType">): boolean =>
  !!getTrapType(o.trapType)?.params.some((p) => p.key === "disarmChance");

/** The trap's Disarm chance (in 6), clamped to 0-6. A missing or bad value is the type's default (2; pits 0). */
export function disarmChanceOf(o: PlacedObject): number {
  const v = o.props.disarmChance;
  if (typeof v === "number" && Number.isFinite(v)) return Math.max(0, Math.min(6, Math.floor(v)));
  const d = getTrapType(o.trapType)?.params.find((p) => p.key === "disarmChance")?.default;
  return typeof d === "number" ? d : DEFAULT_DISARM_CHANCE;
}

/** Does a failed attempt set the trap off? Off unless the trap says otherwise. */
export const disarmSetsOffOf = (o: PlacedObject): boolean => o.props.disarmSetsOff === true;

/**
 * Why `o` can't be disarmed right now, or null if it can. Checked in this order, so a hidden
 * trap the party hasn't seen answers "notVisible" whatever its type or state:
 * not a trap -> notVisible (hidden and unseen) -> notDisarmable (no param, chance 0, or a blade
 * mid-swing) -> alreadyDisarmed (disarmed, spent or broken; a disabled trap can still be disarmed).
 * `swinging`: a blade trap is mid-swing (the session knows; the rules only allow a retracted one).
 */
export function disarmBlock(o: PlacedObject, st: DisarmState | undefined, swinging = false): DisarmBlock | null {
  if (o.kind !== "trap" || !st) return "notDisarmable";
  if (!isVisibleToParty(o, st)) return "notVisible";
  if (!hasDisarmParams(o) || disarmChanceOf(o) <= 0) return "notDisarmable";
  // A trap waiting to be enabled by a link can be disarmed ahead of time.
  if (st.disarmed || st.spent || st.broken) return "alreadyDisarmed";
  if (swinging && isBladeTrap(o)) return "notDisarmable";
  return null;
}

/** The cells within disarm reach: the party's own cell and its four orthogonal neighbours (no diagonals). */
export function reachCells(player: CellRef): CellRef[] {
  return [{ x: player.x, z: player.z }, ...FACING_STEP.map((s) => ({ x: player.x + s.x, z: player.z + s.z }))];
}

/**
 * Is the trap within reach of the party standing on `player` and looking `facing`? Its footprint
 * covers the party's own cell or one of the four orthogonal neighbours (so a tripwire or painted
 * area is in reach from any cell of it). A wall trap keeps its rule: faced, or the party stands in
 * the cell it is mounted in (any facing). Click range does not extend this.
 */
export function reachable(o: PlacedObject, player: CellRef, facing: Facing): boolean {
  if (getTrapType(o.trapType)?.footprint === "wall") {
    return facedBy(o, player, facing) || footprintCells(o).some((c) => c.x === player.x && c.z === player.z);
  }
  const reach = reachCells(player);
  return footprintCells(o).some((c) => reach.some((r) => r.x === c.x && r.z === c.z));
}

/** The trap objects in reach: the faced one(s) first, then those under the party, then the rest, each group by id. */
export function disarmCandidates(objects: readonly PlacedObject[], player: CellRef, facing: Facing): PlacedObject[] {
  const rank = (o: PlacedObject): number =>
    facedBy(o, player, facing) ? 0 : footprintCells(o).some((c) => c.x === player.x && c.z === player.z) ? 1 : 2;
  return objects
    .filter((o) => o.kind === "trap" && reachable(o, player, facing))
    .map((o) => ({ o, r: rank(o) }))
    .sort((a, b) => a.r - b.r || (a.o.id < b.o.id ? -1 : a.o.id > b.o.id ? 1 : 0))
    .map((e) => e.o);
}

/**
 * THE disarm predicate: can the party try to disarm `o` right now? Not blocked (`disarmBlock`) and
 * in reach. `disarm()`, `disarmable()`, clicks and hover all call this so they can't disagree.
 */
export function canDisarmNow(o: PlacedObject, st: DisarmState | undefined, ctx: { player: CellRef; facing: Facing; swinging?: boolean }): boolean {
  return disarmBlock(o, st, ctx.swinging) === null && reachable(o, ctx.player, ctx.facing);
}

/** The log line for a disarmed trap, e.g. "You disarm the tripwire." */
export function disarmText(label: string): string {
  return `You disarm the ${label.toLowerCase()}.`;
}
