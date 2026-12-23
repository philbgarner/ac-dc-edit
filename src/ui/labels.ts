/** Small labels and defaults several panels share. */
import type { PlayMode } from "../model/types";

/** An object's facing, by its stored number. */
export const FACINGS = ["north", "east", "south", "west"] as const;

/** "tiles/light0/flagstones" → "flagstones"; texture-pack names are shown as-is. */
export function tileLabel(name: string): string {
  return name.replace(/^tiles\/light0\//, "");
}

/** A seed for a Seed field (0 to 999999). */
export function randomSeed(): number {
  return Math.floor(Math.random() * 1_000_000);
}

/** The play modes, for a Select. */
export const PLAY_MODE_OPTIONS: readonly { value: PlayMode; label: string }[] = [
  { value: "auto", label: "Auto: realtime exploring, turn-based combat" },
  { value: "realtime", label: "Realtime" },
  { value: "turnBased", label: "Turn-based" },
];
