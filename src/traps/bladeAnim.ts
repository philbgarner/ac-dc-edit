/**
 * Frame timeline of the animated blade traps (axe blade, serrated disc). Pure and keyed to the
 * session's turn counter, never wall-clock time, so it holds while the game is paused or in combat.
 * Frame 0 = recessed, 1 = 1/3 extended, 2 = fully extended.
 */

export type BladeFrame = 0 | 1 | 2;

/** Turns a blade's swing lasts: 1/3 out, fully out, 1/3 out (then back to recessed). */
export const BLADE_FRAMES = 3;

/** The frame to show on `turn` for a blade that fired on `firedTurn` (undefined = never fired). */
export function bladeFrame(firedTurn: number | undefined, turn: number): BladeFrame {
  if (firedTurn === undefined || turn < firedTurn) return 0;
  const step = turn - firedTurn;
  return step === 0 ? 1 : step === 1 ? 2 : step === 2 ? 1 : 0;
}

/**
 * Is the blade on its way back (the second 1/3-extended frame, two turns after firing)? That frame
 * is drawn mirrored horizontally so the swing reads as going out and coming back.
 */
export function bladeRetracting(firedTurn: number | undefined, turn: number): boolean {
  return firedTurn !== undefined && turn - firedTurn === 2;
}

/** The first turn on which a blade fired on `firedTurn` is back to its recessed frame. */
export const bladeEndTurn = (firedTurn: number): number => firedTurn + BLADE_FRAMES;

/**
 * How far out a sliding blade (the serrated disc) is on each frame, as a fraction of its full
 * travel: recessed 0, 1/3 extended 1/3, fully extended 1. The renderer glides between these.
 */
export function slideOut(frame: BladeFrame): number {
  return frame === 2 ? 1 : frame === 1 ? 1 / 3 : 0;
}

/** How far out the serrated disc slides: half way, spinning and then stopped. */
export const DISC_OUT = 1 / 2;

/** The serrated disc's phase on `turn`, fired on `firedTurn` with `spinTurns` turns of spin. */
export type DiscPhase = "recessed" | "spinning" | "stopped";

/**
 * Fired on turn T it slides half way out spinning, keeps spinning through turn T + spinTurns,
 * stands stopped (still half out) on the next turn and is recessed the turn after that.
 */
export function discPhase(firedTurn: number, turn: number, spinTurns: number): DiscPhase {
  const step = turn - firedTurn;
  if (step < 0) return "recessed";
  return step <= spinTurns ? "spinning" : step === spinTurns + 1 ? "stopped" : "recessed";
}

/** The blades that slide (glide between frames out of their wall, floor or ceiling) rather than swing. */
export const SLIDING_TYPES: ReadonlySet<string> = new Set(["serratedDisc", "spikes"]);

/** Does this blade slide (glide between frames along its Anchor / Slide direction) rather than swing? */
export const slidesOut = (trapType: string | undefined): boolean => !!trapType && SLIDING_TYPES.has(trapType);
