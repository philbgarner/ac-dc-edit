/** Rain (Level.rain): falling drops over a level's open sky cells. Looks only. Pure. */
import { normaliseHex } from "../palette";

export interface RainSettings {
  /** Drops in the air per cell of floor and cell of height, 1..MAX_RAIN_AMOUNT. */
  amount: number;
  /** Fall speed in cells per second, 1..MAX_RAIN_SPEED. */
  speed: number;
  /** The drops' colour (`#rrggbb`). */
  colour: string;
}

export const MAX_RAIN_AMOUNT = 100;
export const MAX_RAIN_SPEED = 100;
export const DEFAULT_RAIN: Readonly<RainSettings> = Object.freeze({ amount: 12, speed: 5, colour: "#aaaaaa" });

const whole = (v: unknown, max: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(1, Math.min(max, Math.round(v))) : d);

/** A stored rain: rounded and clamped, defaults for what is missing or wrong; undefined (no rain) when it isn't an object. */
export function normaliseRain(v: unknown): RainSettings | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const r = v as Record<string, unknown>;
  return { amount: whole(r.amount, MAX_RAIN_AMOUNT, DEFAULT_RAIN.amount), speed: whole(r.speed, MAX_RAIN_SPEED, DEFAULT_RAIN.speed), colour: normaliseHex(r.colour) ?? DEFAULT_RAIN.colour };
}

/** The rain drawn: the level's own, unless the host turned it on (a level without any gets the default) or off (`null` = the level decides). */
export function rainShown(level: RainSettings | undefined, override: boolean | null): RainSettings | null {
  if (override === false) return null;
  return level ?? (override ? DEFAULT_RAIN : null);
}
