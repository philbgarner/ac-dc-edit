/** Level.maxStep: the largest floor height difference the party, monsters and NPCs can walk across, up or down.
 * Furniture can be pushed (or roll) down any ledge, but not up one over the limit. Pure. */
import { MAX_HEIGHT_STEPS } from "./sky";
import type { CellRef, Level } from "./types";

/** The largest difference two painted floors can have. */
export const MAX_MAX_STEP = MAX_HEIGHT_STEPS * 2;
/** What the editor starts a limit at: 2 floor steps, a third of a cell. */
export const DEFAULT_MAX_STEP = 2;

/** A whole number 0..MAX_MAX_STEP (0 = level ground only); anything that isn't a number = undefined, no limit. */
export function normaliseMaxStep(v: unknown): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  return Math.max(0, Math.min(MAX_MAX_STEP, Math.round(v)));
}

/** Which way the floor goes too far between two cells to walk, or null when it doesn't (or the level has no limit). */
export function tooSteep(level: Pick<Level, "width" | "height" | "cells" | "maxStep">, from: CellRef, to: CellRef): "up" | "down" | null {
  if (level.maxStep === undefined) return null;
  if (to.x < 0 || to.z < 0 || to.x >= level.width || to.z >= level.height) return null;
  const { floorH } = level.cells;
  const rise = floorH[to.z * level.width + to.x] - floorH[from.z * level.width + from.x];
  return Math.abs(rise) <= level.maxStep ? null : rise > 0 ? "up" : "down";
}
