/**
 * Object tint (pure; no React, no atomic-core): `props.tint` (`#rrggbb`, unset = none) and
 * `props.tintStrength` (0..1, default 1) multiply a sprite's colours. White, strength 0 and anything
 * malformed all mean "untinted", so old saves and bad data look as before.
 */
import type { PlacedObject } from "./types";

const HEX6 = /^#[0-9a-f]{6}$/i;

/** Is `v` a `#rrggbb` string (any case)? Short forms and names are not. */
export const isTintHex = (v: unknown): v is string => typeof v === "string" && HEX6.test(v);

/** A tint that applies: a lowercase `#rrggbb` and a strength in (0, 1]. */
export interface Tint {
  tint: string;
  strength: number;
}

/** A strength clamped to 0..1; a missing or non-finite one is 1. */
export function clampTintStrength(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
}

/** The tint for a colour and strength, or null when it changes nothing (unset, malformed, white or strength 0). */
export function cleanTint(colour: unknown, strength?: unknown): Tint | null {
  if (!isTintHex(colour)) return null; // "#fff" and names are not tints
  const hex = colour.toLowerCase();
  if (hex === "#ffffff") return null;
  const s = clampTintStrength(strength);
  return s > 0 ? { tint: hex, strength: s } : null;
}

/** An object's authored tint (its props), or null when untinted. */
export function tintOf(o: Pick<PlacedObject, "props"> | null | undefined): Tint | null {
  return cleanTint(o?.props?.tint, o?.props?.tintStrength);
}

/** A tint the host set at runtime (setTint): a colour and its strength. */
export interface RuntimeTint {
  tint: string;
  strength: number;
}

/** What shows: the runtime tint when the host set one (it may un-tint with white or strength 0), else the authored one. */
export function mergeRuntimeTint(authored: Tint | null, runtime: RuntimeTint | undefined): Tint | null {
  return runtime ? cleanTint(runtime.tint, runtime.strength) : authored;
}

/**
 * A pressure plate's state tint: `props.tintUp` / `tintUpStrength` while it is up, `tintDown` /
 * `tintDownStrength` while it is held down. Null when that state's colour is None, white or strength 0.
 */
export function plateTintOf(o: Pick<PlacedObject, "props"> | null | undefined, held: boolean): Tint | null {
  const p = o?.props;
  return held ? cleanTint(p?.tintDown, p?.tintDownStrength) : cleanTint(p?.tintUp, p?.tintUpStrength);
}

/** What a plate shows: its state tint, else the authored general tint (a fallback for old saves). */
export function effectivePlateTint(o: Pick<PlacedObject, "props"> | null | undefined, held: boolean): Tint | null {
  return plateTintOf(o, held) ?? tintOf(o);
}
