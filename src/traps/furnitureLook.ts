import { leavesDebris } from "./sealPiece";

/** Which look destructible furniture is in: by HP only (destroyed, low HP, damaged, normal). */
export type FurnitureStage = "normal" | "damaged" | "lowHp" | "destroyed";

/** The slice of the simulator's FurnitureState the look reads. */
export interface FurnitureHp { hp: number; maxHp: number; destroyed: boolean }

export const DEFAULT_LOW_HP_THRESHOLD = 0.5;
export const MIN_LOW_HP_THRESHOLD = 0.01;
export const MAX_LOW_HP_THRESHOLD = 0.99;

/** A non-blank sprite prop's name, else "" (blank, null "none" or not a string). */
const spriteOf = (v: unknown): string => (typeof v === "string" ? v : "");

/** The Low HP threshold as a fraction of max HP: a finite number clamped to 0.01..0.99, else 0.5. */
export function lowHpThresholdOf(props: Record<string, unknown>): number {
  const t = props.lowHpThreshold;
  if (typeof t !== "number" || !Number.isFinite(t)) return DEFAULT_LOW_HP_THRESHOLD;
  return Math.max(MIN_LOW_HP_THRESHOLD, Math.min(MAX_LOW_HP_THRESHOLD, t));
}

/**
 * The stage of a piece of furniture. Order: destroyed, then low HP (only when a Low HP sprite is
 * set, and `hp <= threshold * maxHp`, unrounded), then damaged (`hp < maxHp`), else normal.
 */
export function furnitureStage(props: Record<string, unknown>, fs: FurnitureHp): FurnitureStage {
  if (fs.destroyed) return "destroyed";
  if (spriteOf(props.lowHpSprite) !== "" && fs.hp <= lowHpThresholdOf(props) * fs.maxHp) return "lowHp";
  return fs.hp < fs.maxHp ? "damaged" : "normal";
}

/**
 * The stage and the sprite to draw. `sprite`: null = nothing is drawn (destroyed with no debris),
 * "" = the object's own look (the caller supplies it), else an atlas sprite name.
 */
export function furnitureLook(props: Record<string, unknown>, fs: FurnitureHp): { stage: FurnitureStage; sprite: string | null } {
  const stage = furnitureStage(props, fs);
  switch (stage) {
    case "destroyed": return { stage, sprite: leavesDebris(props) ? spriteOf(props.destroyedSprite) : null };
    case "lowHp": return { stage, sprite: spriteOf(props.lowHpSprite) };
    case "damaged": return { stage, sprite: spriteOf(props.damagedSprite) };
    default: return { stage, sprite: "" };
  }
}
