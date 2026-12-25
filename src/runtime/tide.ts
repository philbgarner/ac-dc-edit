/**
 * The tide of a Sea object (its Tide setting): where it is on a turn. Pure: the turn count alone decides it, so
 * nothing about it is saved, and it fits after a restart, a restored checkpoint or a visit to another level.
 */
import type { PlacedObject } from "../model/types";
import { FLUID_LEVELS_PER_STEP } from "../model/fluids";

export const TIDE_PHASES = ["low", "rising", "high", "falling"] as const;
export type TidePhase = (typeof TIDE_PHASES)[number];

/** The current level's tide (getTide). */
export interface TideInfo {
  phase: TidePhase;
  /** How far in it is: 0 at low water, 1 at high water. It turns slowly and runs fastest halfway. */
  part: number;
  /** Turns until the next phase, at least 1. */
  turnsLeft: number;
  /** The Sea object's id. */
  sourceId: string;
}

/** A tide with where it puts the sea's surface, in whole fluid levels (7 per floor step), and the quest token that follows it. */
export interface TideNow extends TideInfo { surface: number; token: string | null }

type Sea = Pick<PlacedObject, "id" | "kind" | "trapType" | "props">;

export const hasTide = (o: Pick<Sea, "kind" | "trapType" | "props">): boolean => o.kind === "trap" && o.trapType === "sea" && o.props.tide === true;

const DEFAULT_TURNS: Record<TidePhase, number> = { low: 480, rising: 240, high: 240, falling: 240 };
export const MAX_TIDE_TURNS = 9999;

const whole = (v: unknown, lo: number, hi: number, d: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) + 0 : d;

/** The quest token a tide keeps up to date, or null: no tide, or a blank Tide token. */
export function tideTokenOf(o: Pick<Sea, "kind" | "trapType" | "props">): string | null {
  if (!hasTide(o)) return null;
  const key = o.props.tideToken;
  return key === undefined ? "tide" : (typeof key === "string" && key.trim()) || null;
}

/**
 * The tide of `sea` on `turn`, with high water at `highSurface` (fluid levels); null when it has none.
 * `lowest`: the lowest floor height a sea may have. A low water above high water counts as no higher.
 */
export function tideAt(sea: Sea, turn: number, highSurface: number, lowest: number): TideNow | null {
  if (!hasTide(sea)) return null;
  const p = sea.props;
  const lowSurface = Math.min(highSurface, whole(p.lowHeight, lowest, Infinity, -2) * FLUID_LEVELS_PER_STEP);
  const turns = (phase: TidePhase) => whole(p[`${phase}Turns`], 1, MAX_TIDE_TURNS, DEFAULT_TURNS[phase]);
  const start = Math.max(0, TIDE_PHASES.indexOf(p.tideStart as TidePhase));
  const order = TIDE_PHASES.map((_, i) => TIDE_PHASES[(start + i) % TIDE_PHASES.length]);
  let left = Math.max(0, turn) % order.reduce((sum, phase) => sum + turns(phase), 0);
  let phase = order[0];
  for (phase of order) {
    if (left < turns(phase)) break;
    left -= turns(phase);
  }
  const eased = (1 - Math.cos((Math.PI * left) / turns(phase))) / 2;
  const part = phase === "low" ? 0 : phase === "high" ? 1 : phase === "rising" ? eased : 1 - eased;
  return {
    phase, part, turnsLeft: turns(phase) - left, sourceId: sea.id,
    surface: Math.round(lowSurface + (highSurface - lowSurface) * part) + 0, token: tideTokenOf(sea),
  };
}
