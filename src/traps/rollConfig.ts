/** Limits and defaults of a falling block's roll settings. No imports: the registry and roll.ts both read them. */

/** Roll direction options; the index is the FACING_STEP index. */
export const ROLL_DIRECTIONS = ["north", "east", "south", "west"] as const;
export const MAX_ROLL_ENERGY = 99;
/** Cells per turn. */
export const MAX_ROLL_SPEED = 9;
export const DEFAULT_ROLL_SPEED = 1;
