/**
 * Trap detection: which hidden traps the party can spot, and the roll that spots them. Pure
 * (no DOM, no atomic-core, no simulator import): the simulator rolls with its own seeded rng.
 */
import type { CellRef, Facing, PlacedObject } from "../model/types";
import { isSnapped, isTripwire } from "../engine/tripwire";
import { rollDie, type Rng } from "./dice";
import { getTrapType } from "./registry";
import { FACING_STEP, footprintCells, mountWall } from "./target";

/** The slice of a trap's runtime state detection reads. */
export interface DetectState {
  revealed: boolean;
  spent: boolean;
  activations?: number;
  broken: boolean;
}

/**
 * A trap placed with Hidden on (whether or not the party has seen it since). Never an illusory wall:
 * it is never spotted (only touch, detect magic or links reveal it), even with a hand-edited Hidden.
 */
export const isHiddenTrap = (o: PlacedObject): boolean => o.kind === "trap" && o.trapType !== "illusoryWall" && o.props.hidden === true;

/**
 * Whether the party can see an object: anything not hidden, or a hidden trap that has been
 * revealed (spotted, set off, or a blade that swung). The one shared rule: callers never test
 * `props.hidden` themselves.
 */
export const isVisibleToParty = (o: PlacedObject, st: Pick<DetectState, "revealed"> | undefined): boolean =>
  !isHiddenTrap(o) || !!st?.revealed;

/** Wiring, not traps: there is nothing to see, so the party never spots these and going off doesn't reveal them. */
const WIRING: ReadonlySet<string | undefined> = new Set(["broadcast", "ending", "questToken", "receiver", "sea", "timer", "tokenTrigger", "voice"]);

/**
 * Whether a trap can still be spotted: hidden, unseen, not used up and not wiring. Disabled traps still can.
 * A snapped tripwire (spent, or at its Max activations) can't be spotted: it is gone.
 */
export function isSpottable(o: PlacedObject, st: DetectState | undefined): boolean {
  if (!st || !isHiddenTrap(o) || st.revealed || WIRING.has(o.trapType)) return false;
  if (isTripwire(o) && isSnapped(o, { spent: st.spent, activations: st.activations ?? 0 })) return false;
  return !st.spent && !st.broken;
}

/**
 * Whether the party, standing on `player` and looking `facing`, is looking at the trap: its
 * footprint covers the cell in front (a cell trap, a trigger area, any cell of a tripwire span), or,
 * for a wall trap, the party is in its cell facing the wall it is mounted on (opposite its Facing).
 */
export function facedBy(o: PlacedObject, player: CellRef, facing: Facing): boolean {
  if (getTrapType(o.trapType)?.footprint === "wall") return player.x === o.x && player.z === o.z && facing === mountWall(o);
  const step = FACING_STEP[facing]!;
  const ahead = { x: player.x + step.x, z: player.z + step.z };
  return footprintCells(o).some((c) => c.x === ahead.x && c.z === ahead.z);
}

/** The trap's Detect chance (in 6), clamped to 0-6. A missing or bad value is 2. */
export function detectChanceOf(o: PlacedObject): number {
  const v = o.props.detectChance;
  const n = typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : 2;
  return Math.max(0, Math.min(6, n));
}

/**
 * Roll 1d6 against a Detect chance: `rolled` is the natural die, or null when no die was rolled
 * (chance 0 never and 6 always spot, and use no rng).
 */
export function detectRollOf(chance: number, rng: Rng): { rolled: number | null; spotted: boolean } {
  if (chance <= 0) return { rolled: null, spotted: false };
  if (chance >= 6) return { rolled: null, spotted: true };
  const rolled = rollDie(6, rng);
  return { rolled, spotted: rolled <= chance };
}

/** Roll 1d6: spotted on a roll <= chance. Chance 0 never and 6 always spot, and use no rng. */
export function detectRoll(chance: number, rng: Rng): boolean {
  return detectRollOf(chance, rng).spotted;
}

/** The log line for a spotted trap, e.g. "You spot a pressure plate." */
export function spotText(o: PlacedObject): string {
  const name = typeof o.props.name === "string" ? o.props.name.trim() : "";
  const label = (name || getTrapType(o.trapType)?.label || "trap").toLowerCase();
  return `You spot ${/^[aeiou]/.test(label) ? "an" : "a"} ${label}.`;
}
