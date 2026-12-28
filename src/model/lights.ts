/**
 * What gives light, a placed Light (trap type "light") or furniture with its `light` prop, and a level's ambient light. The first-person view
 * lights each cell by `ambient + lights`, capped at full brightness (atomic-core's cell lighting), so
 * lights only show on a level whose ambient light is below 100%.
 */
import type { CellLight } from "atomic-core";
import type { LinkAction, PlacedObject } from "./types";

export interface LightDef {
  /** `#rrggbb`, lowercase. */
  colour: string;
  /** 0.1..2; 1 = full brightness in the middle. */
  brightness: number;
  /** Reach in cells, 1..MAX_LIGHT_RADIUS. */
  radius: number;
}

export const DEFAULT_LIGHT: Readonly<LightDef> = Object.freeze({ colour: "#ffaa55", brightness: 1, radius: 4 });
export const MIN_LIGHT_BRIGHTNESS = 0.1;
export const MAX_LIGHT_BRIGHTNESS = 2;
export const MAX_LIGHT_RADIUS = 12;

const clampNumber = (v: unknown, lo: number, hi: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

/** A Light placed on the map by itself. */
export function isPlacedLight(o: Pick<PlacedObject, "kind" | "trapType">): boolean {
  return o.kind === "trap" && o.trapType === "light";
}

/** A placed Light, or furniture with "Gives light" ticked. */
export function givesLight(o: Pick<PlacedObject, "kind" | "trapType" | "props">): boolean {
  return isPlacedLight(o) || (o.kind === "decoration" && o.props.light === true);
}

/** Its "Starts lit". */
export const startsLit = (o: Pick<PlacedObject, "props">): boolean => (typeof o.props.lightStartsOn === "boolean" ? o.props.lightStartsOn : true);

/** The light an object gives while lit (bad values use the defaults), or null when it isn't a light. */
export function lightOf(o: Pick<PlacedObject, "kind" | "trapType" | "props">): LightDef | null {
  if (!givesLight(o)) return null;
  const c = o.props.lightColour;
  return {
    colour: typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : DEFAULT_LIGHT.colour,
    brightness: clampNumber(o.props.lightBrightness, MIN_LIGHT_BRIGHTNESS, MAX_LIGHT_BRIGHTNESS, DEFAULT_LIGHT.brightness),
    radius: clampNumber(o.props.lightRadius, 1, MAX_LIGHT_RADIUS, DEFAULT_LIGHT.radius),
  };
}

/** Clean a level's ambient light (untrusted): 0..1 in steps of 0.01. Undefined for 1 (the default) and for anything that isn't a finite number. */
export function clampAmbient(v: unknown): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  const a = Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;
  return a === 1 ? undefined : a;
}

/** The light as the renderer takes it, in cell (x, z). Channels are displayed values: no colour-space conversion. */
export function toCellLight(def: LightDef, x: number, z: number): CellLight {
  const channel = (i: number) => parseInt(def.colour.slice(1 + i * 2, 3 + i * 2), 16) / 255;
  return { x, z, color: [channel(0), channel(1), channel(2)], brightness: def.brightness, radius: def.radius };
}

/** Whether a light is lit after a link's `action`, given whether it was. */
export function lightSwitch(action: LinkAction, on: boolean): boolean {
  switch (action) {
    case "activate":
    case "toggle":
      return !on;
    case "enable":
    case "open":
    case "unlock":
      return true;
    case "disable":
    case "close":
    case "lock":
      return false;
  }
}
