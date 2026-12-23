/**
 * A clock that can be frozen: while frozen its virtual time stands still, and after it unfreezes it
 * carries on from where it stopped (no jump). The preview's visual-only animations (idle sway,
 * attack lunges, glide facing, item tosses) read it instead of performance.now(), so pausing the
 * session freezes them mid-pose.
 */
export interface FreezableClock {
  /** Virtual time in ms: real time minus every frozen stretch so far. */
  now(): number;
  freeze(on: boolean): void;
  readonly frozen: boolean;
}

export function createFreezableClock(now: () => number = () => performance.now()): FreezableClock {
  /** Total real ms spent frozen (before the current freeze, if any). */
  let lost = 0;
  /** Real time the current freeze started, or null while running. */
  let frozenAt: number | null = null;
  return {
    now: () => (frozenAt ?? now()) - lost,
    freeze(on) {
      if (on && frozenAt === null) frozenAt = now();
      else if (!on && frozenAt !== null) {
        lost += now() - frozenAt;
        frozenAt = null;
      }
    },
    get frozen() { return frozenAt !== null; },
  };
}
