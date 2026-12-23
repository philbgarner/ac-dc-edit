/**
 * The party sprite (pure; no React, no atomic-core): one billboard for the whole party, authored on
 * the player start (`sprite`, `hurtSprite`, `hurtThreshold`, `deadSprite`) and drawn in preview and
 * the game at the party's tweened position. It shows only when the first-person camera offset pulls
 * the eye far enough from it, and changes look with the party's HP.
 */
import { eyeFromOffset } from "./cameraOffset";
import { normaliseDeathEffect, type DeathEffect } from "./deathEffects";
import { normaliseEffects, type SpriteEffect } from "./spriteEffects";
import { cleanTint } from "./tint";

/** The sprite is hidden while the eye is closer than this (cells, straight line) to its centre. */
export const PARTY_SPRITE_HIDE_WITHIN_CELLS = 0.9;
/** Height of the sprite's centre above the floor (cells), for the hide rule. */
export const PARTY_SPRITE_CENTRE_CELLS = 0.5;
/** A hit flash: hidden, shown, hidden (a third each), then back. */
export const PARTY_SPRITE_FLASH_MS = 240;
/** Default and limits of the hurt threshold (a fraction of the party's max HP). */
export const PARTY_HURT_THRESHOLD_DEFAULT = 0.5;
export const PARTY_HURT_THRESHOLD_MIN = 0.01;
export const PARTY_HURT_THRESHOLD_MAX = 0.99;

/** Which look the party shows. */
export type PartySpriteState = "normal" | "hurt" | "dead";

/**
 * The party sprite as authored: atlas names (`hurt` / `dead` absent = blank), the hurt threshold and
 * the player start's effect stack (absent when it has none).
 */
export interface PartySpriteConfig {
  normal: string;
  hurt?: string;
  dead?: string;
  hurtThreshold: number;
  effects?: SpriteEffect[];
  /** The death effect played on the dead sprite when the party is down; absent = none. */
  deathEffect?: DeathEffect;
  /** The player start's tint (`#rrggbb`, lowercase) and strength (0..1); absent when untinted. */
  tint?: string;
  tintStrength?: number;
}

/** A threshold that isn't a finite number falls back to 0.5; the rest is clamped to 0.01..0.99. */
export function clampHurtThreshold(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return PARTY_HURT_THRESHOLD_DEFAULT;
  return Math.min(PARTY_HURT_THRESHOLD_MAX, Math.max(PARTY_HURT_THRESHOLD_MIN, v));
}

const nameOf = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/**
 * The party sprite of a player start's props (or a game export's `playerStart`, which uses the same
 * field names), or null when its `sprite` is blank or not a string (nothing is drawn in play).
 */
export function partySpriteConfigOf(props: { sprite?: unknown; hurtSprite?: unknown; hurtThreshold?: unknown; deadSprite?: unknown; effects?: unknown; tint?: unknown; tintStrength?: unknown; deathEffect?: unknown } | null | undefined): PartySpriteConfig | null {
  if (!props || typeof props !== "object") return null;
  const normal = nameOf(props.sprite);
  if (!normal) return null;
  const hurt = nameOf(props.hurtSprite);
  const dead = nameOf(props.deadSprite);
  const effects = normaliseEffects(props.effects);
  const tint = cleanTint(props.tint, props.tintStrength);
  const deathEffect = normaliseDeathEffect(props.deathEffect);
  return { normal, ...(tint ? { tint: tint.tint, tintStrength: tint.strength } : {}), ...(hurt ? { hurt } : {}), ...(dead ? { dead } : {}), hurtThreshold: clampHurtThreshold(props.hurtThreshold), ...(effects.length ? { effects } : {}), ...(deathEffect ? { deathEffect } : {}) };
}

/**
 * Whether the sprite shows for a camera offset (cells, camera frame: x right, y up, z back): the
 * real eye (eyeFromOffset) is at least PARTY_SPRITE_HIDE_WITHIN_CELLS from the sprite's centre,
 * which sits PARTY_SPRITE_CENTRE_CELLS above the party's cell centre. Hidden at 0,0,0.
 */
export function partySpriteVisible(offset: { x?: unknown; y?: unknown; z?: unknown }): boolean {
  const eye = eyeFromOffset(offset);
  const d = Math.hypot(eye.back, eye.side, eye.height - PARTY_SPRITE_CENTRE_CELLS);
  return d >= PARTY_SPRITE_HIDE_WITHIN_CELLS - 1e-9;
}

/**
 * The party's look from its HP pool: dead at 0, hurt at or below `threshold` of its max HP, else normal.
 */
export function partySpriteState(pool: { hp: number; maxHp: number }, threshold: number): PartySpriteState {
  const t = clampHurtThreshold(threshold);
  if (pool.hp <= 0) return "dead";
  if (pool.hp <= t * pool.maxHp) return "hurt";
  return "normal";
}

/**
 * The atlas name to draw for a look. A blank hurt sprite keeps the normal one; a blank dead sprite
 * keeps the look the party had just before death (`before`).
 */
export function partySpriteTile(config: PartySpriteConfig, state: PartySpriteState, before: Exclude<PartySpriteState, "dead"> = "normal"): string {
  if (state === "dead") return config.dead || partySpriteTile(config, before);
  if (state === "hurt") return config.hurt || config.normal;
  return config.normal;
}
