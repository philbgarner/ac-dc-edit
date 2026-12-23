/**
 * A seeded random number generator whose state can be read and set, so a checkpoint can save it
 * and a restore replays the same rolls. Pure. Same LCG (Numerical Recipes constants) as
 * atomic-core's `makeRng`, so a given seed yields the same sequence.
 */
export interface StateRng {
  /** The next value in [0, 1]. */
  next: () => number;
  /** The current state: an integer 0..2^32-1. */
  getState(): number;
  /** Set the state (an integer 0..2^32-1); throws otherwise. */
  setState(n: number): void;
}

/** Is `n` a valid StateRng state (an integer 0..2^32-1)? */
export const isRngState = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 0xffffffff;

export function createStateRng(seed: number): StateRng {
  let s = seed >>> 0;
  return {
    next: () => {
      s = (Math.imul(1664525, s) + 1013904223) >>> 0;
      // Same values as atomic-core's makeRng, except its one exact 1.0 (state 0xffffffff), kept below 1 so a d6 can't roll 7.
      return s === 4294967295 ? 1 - Number.EPSILON / 2 : s / 4294967295;
    },
    getState: () => s,
    setState(n: number) {
      if (!isRngState(n)) throw new Error(`Roguelike: rng state must be an integer from 0 to 4294967295 (got ${String(n)})`);
      s = n;
    },
  };
}
