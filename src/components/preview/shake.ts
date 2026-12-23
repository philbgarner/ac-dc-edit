/**
 * Screenshake sizing for the preview (reference recipe, DOCUMENTATION.md §11.8): the harder a
 * single strike, the bigger and longer the shake. 1–9 damage scales from a light tap up to a firm
 * jolt; 10 or more in one strike (or a lethal hit) gives the strong shake.
 */
export interface Shake {
  /** How long the shake lasts. */
  ms: number;
  /** Peak jitter in screen pixels (it decays to 0 over `ms`). */
  amplitudePx: number;
}

/** Damage in one strike at which the shake becomes strong. */
export const STRONG_SHAKE_DAMAGE = 10;
const LIGHT: Shake = { ms: 150, amplitudePx: 2 };
const FIRM: Shake = { ms: 260, amplitudePx: 5 };
const STRONG: Shake = { ms: 450, amplitudePx: 10 };

export function shakeFor(amount: number, lethal = false): Shake {
  if (lethal || amount >= STRONG_SHAKE_DAMAGE) return STRONG;
  // 1 → LIGHT, 9 → FIRM, linear between (0 or less shakes like 1).
  const t = Math.min(1, Math.max(0, (amount - 1) / (STRONG_SHAKE_DAMAGE - 2)));
  return {
    ms: Math.round(LIGHT.ms + (FIRM.ms - LIGHT.ms) * t),
    amplitudePx: LIGHT.amplitudePx + (FIRM.amplitudePx - LIGHT.amplitudePx) * t,
  };
}
