/**
 * Rest points: the pure rules of resting (params, healing shares, ambush templates, refusals and
 * which rest point an interact uses). The session runs the turns.
 */
import type { CellRef, Level, PlacedObject } from "../model/types";
import { isValidDice } from "../traps/dice";
import { dormantOf, isRestPoint, REST_TURN_MS_DEFAULT, REST_TURN_MS_MAX } from "../traps/registry";
import { effectiveDisplay, mountWallCell } from "../traps/target";

/** Why a rest ended. */
export type RestStopReason = "complete" | "input" | "attacked" | "damaged" | "combat" | "ambush" | "death" | "levelchange" | "reset" | "talk";
/** Why a rest was refused. */
export type RestRefusal = "combat" | "damaged" | "used";
/** The `rest` event's phase. */
export type RestPhase = "start" | "turn" | "end" | "refused";
/** A monster an ambush spawned (the `rest` event's `monsters`). */
export interface RestAmbusher {
  id: string;
  templateId: string;
  name: string;
  x: number;
  z: number;
}

export interface RestParams {
  turns: number;
  /** Milliseconds per rest turn; 0 = the project's tick length. */
  turnMs: number;
  /** HP over the whole rest ("" = full). */
  heal: string;
  /** 0 = unlimited. */
  uses: number;
  /** In 6, per turn. */
  ambushChance: number;
}

const intIn = (v: unknown, lo: number, hi: number, d: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d;

/** A rest point's params, rounded and clamped to their ranges (defaults 6 turns of half a second, full heal, unlimited, 1 in 6). */
export function restParamsOf(o: Pick<PlacedObject, "props">): RestParams {
  const h = o.props.heal;
  return {
    turns: intIn(o.props.turns, 1, Number.MAX_SAFE_INTEGER, 6),
    turnMs: intIn(o.props.turnMs, 0, REST_TURN_MS_MAX, REST_TURN_MS_DEFAULT),
    heal: typeof h === "string" && h.trim() !== "" && isValidDice(h.trim()) ? h.trim() : "",
    uses: intIn(o.props.uses, 0, 99, 0),
    ambushChance: intIn(o.props.ambushChance, 0, 6, 1),
  };
}

/** Uses left: null when unlimited (`uses` 0). */
export function usesLeft(uses: number, used: number): number | null {
  return uses === 0 ? null : Math.max(0, uses - used);
}

/** The HP of rest turn `turnNo` (1-based) out of `turns`, so the turns' shares sum to `total`. */
export function restShare(total: number, turns: number, turnNo: number): number {
  return Math.floor((total * turnNo) / turns) - Math.floor((total * (turnNo - 1)) / turns);
}

/** The ambush templates of rest point `restId`: the dormant monsters it links to, in link order, no duplicates. */
export function ambushTemplates(level: Pick<Level, "links" | "objects">, restId: string): PlacedObject[] {
  const out: PlacedObject[] = [];
  for (const l of level.links) {
    if (l.from !== restId) continue;
    const o = level.objects.find((k) => k.id === l.to);
    if (!o || o.kind !== "monster" || dormantOf(o) === "no" || out.includes(o)) continue;
    out.push(o);
  }
  return out;
}

/** Why the party can't rest now, or null. Checked in this order: engaged, hurt this turn, no uses left. Full HP is no reason: the party may rest to pass the time. */
export function restRefusal(i: { engaged: boolean; hurt: boolean; usesLeft: number | null }): RestRefusal | null {
  if (i.engaged) return "combat";
  if (i.hurt) return "damaged";
  if (i.usesLeft === 0) return "used";
  return null;
}

const same = (a: CellRef, b: CellRef) => a.x === b.x && a.z === b.z;

/**
 * The rest point an interact on `target` from `player` uses (the last in object order wins), or
 * undefined. A wall one (as drawn) answers its mount wall cell from its own cell, or its own cell;
 * from afar (`remote`) only when the host listed it in `wallIds`. Any other display answers its own
 * cell. With nothing matched, a near interact uses a rest point underfoot unless the faced cell is
 * busy (`faceBusy`: a door or another usable object there).
 */
export function restPointToUse(i: { level: Level; target: CellRef; player: CellRef; remote: boolean; wallIds?: readonly string[]; faceBusy: boolean }): PlacedObject | undefined {
  const rps = i.level.objects.filter(isRestPoint);
  let found: PlacedObject | undefined;
  for (const o of rps) {
    const own = { x: o.x, z: o.z };
    if (effectiveDisplay(i.level, o) === "wall") {
      const wall = mountWallCell(o);
      if (i.remote) {
        if (i.wallIds?.includes(o.id) && (same(i.target, wall) || same(i.target, own))) found = o;
      } else if ((same(i.target, wall) && same(i.player, own)) || same(i.target, own)) found = o;
    } else if (same(i.target, own)) found = o;
  }
  if (found || i.remote || i.faceBusy) return found;
  let under: PlacedObject | undefined;
  for (const o of rps) if (same(i.player, { x: o.x, z: o.z })) under = o;
  return under;
}
