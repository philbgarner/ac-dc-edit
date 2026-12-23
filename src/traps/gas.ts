/** Gas clouds: pure constants and helpers shared by the simulator and the runtime's gas world. */

export type GasVariant = "poison" | "sleep" | "mist" | "acid";
/** Gas at or above this mass (1 = one full cell) counts: it hurts, monsters avoid it, it is drawn. */
export const GAS_THRESHOLD = 0.1;
export const DEFAULT_CLOUD_SIZE = 9;
export const MAX_CLOUD_SIZE = 49;
export const DEFAULT_FADE_TURNS = 6;
export const MAX_FADE_TURNS = 99;
/** What a cell's gas is: the gas trap that owns it and its mass (unclamped, ≥ 0). null = no gas. */
export type GasAt = (x: number, z: number) => { sourceId: string; density: number } | null;

/** A gas trap's `gas` prop as one of the four types ("poison gas" → poison); anything else is poison. */
export function gasVariant(prop: unknown): GasVariant {
  if (typeof prop !== "string") return "poison";
  if (prop.startsWith("mist")) return "mist";
  if (prop.startsWith("sleep")) return "sleep";
  if (prop.startsWith("acid")) return "acid";
  return "poison";
}

const wholeIn = (prop: unknown, max: number, d: number) =>
  typeof prop === "number" && Number.isFinite(prop) ? Math.min(max, Math.max(1, Math.round(prop))) : d;

/** Cloud size in cells' worth of gas: a whole number 1..MAX_CLOUD_SIZE (junk = the default). */
export const cloudSizeOf = (prop: unknown): number => wholeIn(prop, MAX_CLOUD_SIZE, DEFAULT_CLOUD_SIZE);

/** Fades over, in turns: a whole number 1..MAX_FADE_TURNS (junk = the default). */
export const fadeTurnsOf = (prop: unknown): number => wholeIn(prop, MAX_FADE_TURNS, DEFAULT_FADE_TURNS);

/**
 * May a monster standing in gas of density `here` (0 when it isn't standing anywhere yet) step to a
 * cell of density `there`? Clear air (below the threshold) always; gas only when it isn't gassier.
 */
export function gasMayEnter(here: number, there: number): boolean {
  return there < GAS_THRESHOLD || there <= here;
}
