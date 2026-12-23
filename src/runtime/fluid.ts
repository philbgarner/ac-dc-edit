/**
 * The per-level fluid world (water, sand, mud, acid... from Water sources and the host's addFluid):
 * atomic-core's fluid field, stepped once per game turn by the session. Pure (no DOM,
 * no renderer), deterministic: fixed sim time per turn, fixed order.
 *
 * Fluid type ids in the core field are `index + 1` in the session's effective type list; saved data
 * uses the string ids.
 */
import { createFluidField, DEFAULT_STEP_HEIGHT, FLUID_VISIBLE_THRESHOLD, fluidLevel, MAX_MASS, stepFluid, type FluidField } from "atomic-core";
import type { CellRef, Level } from "../model/types";
import type { DamageType } from "../model/damage";
import { PIT_SINK_STEPS } from "../model/pitFall";
import { staticFluidIds } from "../engine/fluidLook";
import { DROWN_LEVEL, FLUID_LEVELS_PER_STEP } from "../model/fluids";
import { CAP_CEILING_HEIGHT, CAP_STEP } from "../model/cellTops";
import { SKY_CEIL } from "../model/sky";
import { fluidFalls } from "./fluidFalls";
import { floatsToBase64, type FluidSave, type ParsedFluidSave } from "./fluidSave";
import { toBase64 } from "./snapshotCodec";
import { isValidDice } from "../traps/dice";

/** Sim seconds per game turn: one stepFluid(field, 1) is 15 fast ticks and 300 levelling ticks. */
export const FLUID_SECONDS_PER_TURN = 1;
/** One floor step, in mass units: the depth a Water source fills its cell to. */
export const FLOOD_DEPTH = MAX_MASS;
/** Below this largest per-cell change in a turn the world counts as settled. */
const SETTLE_EPSILON = 1e-4;

/** The drowning dice for fluid that no source set them for (host water). */
export const DEFAULT_DROWNS = "1d6";

/**
 * Drowning dice from authored or host data, cleaned the way the checkpoint reader checks them:
 * trimmed, "" (doesn't drown) kept, anything else that isn't valid dice (or is over 64 characters)
 * becomes DEFAULT_DROWNS. Keeps a checkpoint restorable.
 */
export function cleanDrowns(v: string): string {
  const s = v.trim();
  return s === "" || (s.length <= 64 && isValidDice(s)) ? s : DEFAULT_DROWNS;
}
/** The source id reported for fluid from the host's addFluid. */
export const HOST_FLUID_SOURCE = "fluid";

/** What the world needs of a fluid type. */
export interface FluidWorldType {
  id: string;
  flows: boolean;
  /** Display name (contact damage log lines); absent = the id. */
  name?: string;
  /** Contact damage dice per turn at any visible depth; absent or blank = none. */
  damage?: string;
  /** The contact damage's damage type; absent = "magic". */
  damageType?: DamageType;
}

/**
 * What standing on a cell does: its fluid as drawn (`level`, FLUID_LEVELS_PER_STEP per floor step;
 * `depth` in floor steps), whether it is `full` (level ≥ DROWN_LEVEL), the type's drowning dice
 * (`drowns`, "" = doesn't drown) and the source that set them (`sourceId`, HOST_FLUID_SOURCE for host
 * water), and its contact damage (`contact` dice, "" = none) with `damageType`.
 */
export interface FluidHazard {
  type: string;
  name: string;
  depth: number;
  level: number;
  full: boolean;
  drowns: string;
  sourceId: string;
  contact: string;
  damageType: DamageType;
}

/** Mass of one drawn water level (FLUID_LEVELS_PER_STEP per floor step). */
export const FLUID_LEVEL = MAX_MASS / FLUID_LEVELS_PER_STEP;

const clampInt = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.floor(v) || 0));

/** Where a drain is mounted (its Display as), which sets its cap. */
export type DrainMount = "billboard" | "floor" | "wall" | "ceiling";

/**
 * A drain's cap in whole fluid levels above its cell's floor: how high flowing fluid may stand in
 * the drain's own cell. `elevation` is the cell's fluid-world floor elevation in floor steps (a
 * sunken pit included), `ceilH` the cell's ceiling height value. Floor (and any unknown mount) = 0,
 * the cell stays dry; billboard and wall = half the floor-to-ceiling height; ceiling = the full
 * height. Rounded down, never negative.
 */
export function drainCapLevels(mount: string, elevation: number, ceilH: number): number {
  const h = Number.isFinite(ceilH) && ceilH !== SKY_CEIL ? ceilH : 0; // open sky counts as the normal ceiling height
  const ceilingSteps = (CAP_CEILING_HEIGHT - h * CAP_STEP) / CAP_STEP;
  const height = Math.max(0, ceilingSteps - (Number.isFinite(elevation) ? elevation : 0));
  let levels = 0;
  if (mount === "ceiling") levels = Math.floor(height * FLUID_LEVELS_PER_STEP);
  else if (mount === "billboard" || mount === "wall") levels = Math.floor((height * FLUID_LEVELS_PER_STEP) / 2);
  return Math.max(0, levels);
}

/**
 * A per-turn tap on one cell: a water source adding `levels` levels of `type` (up to FLOOD_DEPTH on
 * that cell, and never above an open drain's cap there; nothing when the cell holds another type),
 * or a drain working on its own cell only: it caps the cell at `capLevels` and removes up to
 * `levels` levels of the flowing fluid above the cap each turn (static types such as sand aren't
 * drained or capped).
 */
export interface FluidTap {
  kind: "source" | "drain";
  x: number;
  z: number;
  /** Levels per turn, 1..FLUID_LEVELS_PER_STEP. */
  levels: number;
  /** The source's fluid type id (unknown = water). Ignored by drains. */
  type?: string;
  /**
   * The source's drowning dice ("" = doesn't drown) and trap id. When it pours, they become its
   * type's drowning dice on this level (the last to pour wins). Ignored by drains.
   */
  drowns?: string;
  sourceId?: string;
  /** Drains only: whole levels above the cell's floor the cell may hold (0 = dry; absent = 0). Ignored by sources. */
  capLevels?: number;
}

export interface FluidWorld {
  /** The current field (replaced when the solid mask or elevation changes). Read-only for the renderer. */
  readonly field: FluidField;
  /** Fluid not yet settled. step() does nothing while false. */
  readonly active: boolean;
  /** The types, in core id order (core id = index + 1). */
  readonly types: readonly FluidWorldType[];
  /**
   * Replace the fluid-solid mask (and optionally the floor elevation): rebuilds the field when either
   * changed, copying fluid across. Mass on a cell that just became solid is shared among its open
   * 4-neighbours that are dry or hold the same type (lost when there are none). Returns whether it rebuilt.
   */
  setSolid(mask: Uint8Array, elevation?: Float32Array): boolean;
  /** One game turn: step the sim. Returns whether any cell changed. */
  step(): boolean;
  /**
   * Apply this turn's water sources and drains (before step()). Each open drain caps its own cell
   * (until the next applyTaps), which water sources and add() can't fill above, and removes
   * up to its levels of the flowing fluid above the cap. Returns whether any cell changed; a change
   * wakes the world so the next step() runs.
   */
  applyTaps(taps: readonly FluidTap[]): boolean;
  /** The fluid on a cell (deeper than the visible threshold), or null. Depth in floor steps. */
  cellAt(x: number, z: number): { type: string; depth: number } | null;
  /**
   * The fluid on a cell as drawn: its type id and whole drawn level (FLUID_LEVELS_PER_STEP per floor
   * step, atomic-core's `fluidLevel`, the same rounding the renderer uses), or null when nothing is
   * visible there (dry, under the visible threshold, a solid cell or out of bounds).
   */
  levelAt(x: number, z: number): { type: string; level: number } | null;
  /** The core id for a type string (unknown = water's). */
  typeId(type: string): number;
  /**
   * What the last applyTaps() did: a water source added fluid (`poured`), a drain removed some
   * (`drained`), and the `sourceId`s of the sources that added a real amount (`sources`).
   */
  readonly tapped: { poured: boolean; drained: boolean; sources: readonly string[] };
  /**
   * Add `amount` floor steps of `type` to every open cell within `radius` cells (Euclidean, on cell
   * coordinates; 0 = just that cell). Cells holding another type are skipped, and a flowing type fills
   * a drain-capped cell only up to its cap (a cell at its cap isn't counted). `drowns`, when given,
   * becomes the type's drowning dice (source HOST_FLUID_SOURCE). Wakes the world. Returns the cells changed.
   */
  add(x: number, z: number, type: string, amount: number, radius?: number, drowns?: string): number;
  /** Empty the cells within `radius` of (x, z), or every cell with no cell. Returns the cells emptied. */
  remove(x?: number, z?: number, radius?: number): number;
  /** A type's drowning dice ("" = doesn't drown) and the source that set them ({ "1d6", "fluid" } when none did). */
  drownsFor(type: string): { dice: string; sourceId: string };
  /** What standing on a cell does (see FluidHazard), or null when nothing is visible there. */
  hazardAt(x: number, z: number): FluidHazard | null;
  /** Cells with visible fluid (levelAt not null). */
  wetCells(): number;
  /** The world as checkpoint data (see FluidSave), or null when it holds no fluid. */
  encode(): FluidSave | null;
  /**
   * Replace the world's fluid and drowning dice with a saved state (parseFluidSave's output)
   * on the terrain it has now. Mass saved on a cell that is solid now is dropped; unknown type ids
   * become water.
   */
  load(save: ParsedFluidSave): void;
  /**
   * Where flowing fluid fell in the last step (atomic-core's `setFoam` mask: per cell a bitmask of
   * FALL_FROM_N/S/W/E), zeroed by an idle step, load(), remove(), add() and a rebuilding setSolid().
   * Read-only for callers. Not saved in encode().
   */
  readonly falls: Uint8Array;
  /** Whether the last step(), load(), remove(), add() or setSolid() changed any entry of `falls`. */
  readonly fallsChanged: boolean;
  /** Replace the per-core-id foam thresholds (see createFluidWorld's `minDrop`); used from the next step(). */
  setMinDrop(list: readonly number[]): void;
}

/** Fluid-solid cells: the level's solid cells plus `blockers` (closed doors, standing illusory walls, falling-block pieces). */
export function fluidSolidMask(level: Pick<Level, "width" | "height" | "cells">, blockers: readonly CellRef[]): Uint8Array {
  const out = new Uint8Array(level.width * level.height);
  for (let i = 0; i < out.length; i++) out[i] = level.cells.solid[i] ? 1 : 0;
  for (const c of blockers) if (c.x >= 0 && c.z >= 0 && c.x < level.width && c.z < level.height) out[c.z * level.width + c.x] = 1;
  return out;
}

/** Floor elevation in mass units: floorH, less PIT_SINK_STEPS on sunken (visible) pit cells, as the renderer draws them. */
export function fluidElevation(level: Pick<Level, "width" | "height" | "cells">, sunkenPits: readonly CellRef[]): Float32Array {
  const out = new Float32Array(level.width * level.height);
  for (let i = 0; i < out.length; i++) out[i] = level.cells.floorH[i] * DEFAULT_STEP_HEIGHT;
  for (const c of sunkenPits) {
    if (c.x < 0 || c.z < 0 || c.x >= level.width || c.z >= level.height) continue;
    const i = c.z * level.width + c.x;
    out[i] = (level.cells.floorH[i] - PIT_SINK_STEPS) * DEFAULT_STEP_HEIGHT;
  }
  return out;
}

const sameArray = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

export function createFluidWorld(opts: {
  level: Pick<Level, "width" | "height">;
  types: readonly FluidWorldType[];
  solid: Uint8Array;
  elevation: Float32Array;
  /** Per core id (index 0 unused): the drop in levels from which the type foams; 0 = never (see foamMinDrops). Default: none foam. */
  minDrop?: readonly number[];
}): FluidWorld {
  const { width, height } = opts.level;
  const types = opts.types.slice(0, 15).map((t): FluidWorldType => ({
    id: t.id, flows: t.flows, ...(t.name ? { name: t.name } : {}), ...(t.damage ? { damage: t.damage } : {}), ...(t.damageType ? { damageType: t.damageType } : {}),
  }));
  const staticTypes = staticFluidIds(types);
  const water = Math.max(1, types.findIndex((t) => t.id === "water") + 1);
  const make = (solid: Uint8Array, elevation: Float32Array) =>
    createFluidField(width, height, { isSolid: solid.slice(), floorElevation: elevation.slice(), evaporate: false, staticTypes });
  let field = make(opts.solid, opts.elevation);
  /** Per core type id: the drowning dice and the source that set them. */
  const drowns = new Map<number, { dice: string; sourceId: string }>();
  const tapped = { poured: false, drained: false, sources: [] as string[] };
  /** Open drains' caps from the last applyTaps(): cell index to the most mass a flowing type may hold there. */
  const caps = new Map<number, number>();
  let settled = true;
  const scratchMass = new Float32Array(width * height);
  const scratchType = new Uint8Array(width * height);
  const preMass = new Float32Array(width * height);
  const preType = new Uint8Array(width * height);
  const falls = new Uint8Array(width * height);
  const nextFalls = new Uint8Array(width * height);
  let fallsChanged = false;
  let minDrop: readonly number[] = opts.minDrop ? [...opts.minDrop] : [];
  /** Zero `falls`, noting whether anything was set. */
  const clearFalls = () => {
    fallsChanged = false;
    for (let i = 0; i < falls.length; i++) if (falls[i]) { fallsChanged = true; break; }
    if (fallsChanged) falls.fill(0);
  };

  const typeId = (type: string) => {
    const i = types.findIndex((t) => t.id === type);
    return i >= 0 ? i + 1 : water;
  };

  const hasFluid = () => {
    for (let i = 0; i < field.mass.length; i++) if (field.cellType[i] && field.mass[i] > 0) return true;
    return false;
  };

  const flows = (t: number) => !!t && (types[t - 1]?.flows ?? true);

  /**
   * A drain at cell `i` removes up to `amount` of the flowing fluid above `cap` (mass) from its own
   * cell, leaving fluid at or below the cap alone; with a cap of 0 it also clears a film under the
   * visible threshold. Static types (sand) aren't drained. Returns whether anything was removed.
   */
  function drainCell(i: number, amount: number, cap: number): boolean {
    const t = field.cellType[i];
    const m = field.mass[i];
    if (!(m > 0) || !flows(t)) return false;
    const excess = m - cap;
    if (cap > 0 && excess <= FLUID_VISIBLE_THRESHOLD) return false;
    if (cap === 0 && m <= FLUID_VISIBLE_THRESHOLD) { field.mass[i] = 0; field.cellType[i] = 0; return true; }
    const take = Math.min(amount, excess);
    const rest = m - take;
    if (rest > FLUID_VISIBLE_THRESHOLD) field.mass[i] = rest;
    else { field.mass[i] = 0; field.cellType[i] = 0; }
    return true;
  }

  /**
   * The pool of one flowing type connected (4-way, through open cells holding it) to the drain at
   * cell `i`, the drain's own cell included even when dry. If the pool holds fluid and every cell of
   * it is under one drawn level (FLUID_LEVEL), it is cleared: that film no longer flows into the
   * drain. Returns whether anything was cleared.
   */
  function clearStalledFilm(i: number): boolean {
    const holds = (k: number) => !field.isSolid[k] && field.mass[k] > 0 && flows(field.cellType[k]);
    let type = holds(i) ? field.cellType[i] : 0;
    const neighbours = (k: number): number[] => {
      const x = k % width, z = (k - x) / width;
      const out: number[] = [];
      if (z > 0) out.push(k - width);
      if (x < width - 1) out.push(k + 1);
      if (z < height - 1) out.push(k + width);
      if (x > 0) out.push(k - 1);
      return out;
    };
    if (!type) for (const k of neighbours(i)) if (holds(k)) { type = field.cellType[k]; break; }
    if (!type) return false;
    const seen = new Set<number>([i]);
    const pool: number[] = [];
    const queue = [i];
    while (queue.length) {
      const k = queue.pop()!;
      if (holds(k) && field.cellType[k] === type) {
        if (field.mass[k] >= FLUID_LEVEL) return false; // still at least a level deep somewhere: it flows
        pool.push(k);
      } else if (k !== i) continue; // only the drain's own cell is crossed while dry
      for (const n of neighbours(k)) if (!seen.has(n)) { seen.add(n); queue.push(n); }
    }
    if (!pool.length) return false;
    for (const k of pool) { field.mass[k] = 0; field.cellType[k] = 0; }
    return true;
  }

  /**
   * Level every connected pool of a flowing type to one flat surface (water-filling over the cells'
   * floor elevations, keeping each pool's volume). Run once the sim has settled: its levelling pass
   * stops moving water once the differences fall below its minimum flow, which would leave a
   * staircase of whole drawn levels across a pool (and a thin film a drain can't reach). Cells whose
   * floor ends up above the surface go dry. Returns the largest change to a cell.
   */
  function levelPools(): number {
    const n = field.mass.length;
    const seen = new Uint8Array(n);
    let most = 0;
    for (let s0 = 0; s0 < n; s0++) {
      const t = field.cellType[s0];
      if (seen[s0] || !flows(t) || !(field.mass[s0] > 0) || field.isSolid[s0]) continue;
      // The pool: 4-connected open cells holding this type.
      const pool = [s0];
      seen[s0] = 1;
      for (let q = 0; q < pool.length; q++) {
        const j = pool[q], x = j % width, z = (j - x) / width;
        for (const [dx, dz] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) {
          const nx = x + dx, nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= width || nz >= height) continue;
          const k = nz * width + nx;
          if (seen[k] || field.isSolid[k] || field.cellType[k] !== t || !(field.mass[k] > 0)) continue;
          seen[k] = 1;
          pool.push(k);
        }
      }
      if (pool.length < 2) continue;
      let volume = 0;
      for (const j of pool) volume += field.mass[j];
      const byFloor = pool.slice().sort((a, b) => field.floorElevation[a] - field.floorElevation[b] || a - b);
      // The surface: the lowest k cells hold all the water when it stays at or below the next floor.
      let surface = 0, floors = 0;
      for (let k = 0; k < byFloor.length; k++) {
        floors += field.floorElevation[byFloor[k]];
        surface = (volume + floors) / (k + 1);
        if (k + 1 === byFloor.length || surface <= field.floorElevation[byFloor[k + 1]]) break;
      }
      for (const j of pool) {
        const m = Math.max(0, surface - field.floorElevation[j]);
        most = Math.max(most, Math.abs(m - field.mass[j]));
        if (m > FLUID_VISIBLE_THRESHOLD) field.mass[j] = m;
        else { field.mass[j] = 0; field.cellType[j] = 0; }
      }
    }
    return most;
  }

  const world: FluidWorld = {
    get field() { return field; },
    get active() { return !settled && hasFluid(); },
    falls,
    get fallsChanged() { return fallsChanged; },
    setMinDrop(list) { minDrop = [...list]; },
    types,
    typeId,
    setSolid(mask, elevation) {
      const elev = elevation ?? field.floorElevation;
      if (sameArray(mask, field.isSolid) && sameArray(elev, field.floorElevation)) return false;
      const old = field;
      const next = make(mask, elev);
      for (let i = 0; i < next.mass.length; i++) {
        if (next.isSolid[i] || !old.cellType[i] || !(old.mass[i] > 0)) continue;
        next.cellType[i] = old.cellType[i];
        next.mass[i] = old.mass[i];
      }
      // Fluid on cells that just became solid moves to their open neighbours (dry or the same type).
      for (let i = 0; i < next.mass.length; i++) {
        const t = old.cellType[i];
        if (!next.isSolid[i] || old.isSolid[i] || !t || !(old.mass[i] > 0)) continue;
        const x = i % width, z = (i - x) / width;
        const to: number[] = [];
        for (const [dx, dz] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) {
          const nx = x + dx, nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= width || nz >= height) continue;
          const j = nz * width + nx;
          if (next.isSolid[j]) continue;
          if (next.cellType[j] && next.cellType[j] !== t && next.mass[j] > 0) continue;
          to.push(j);
        }
        const share = old.mass[i] / (to.length || 1);
        for (const j of to) { next.cellType[j] = t; next.mass[j] += share; }
      }
      next.accumulator = old.accumulator;
      next.fastAccumulator = old.fastAccumulator;
      next.version = old.version + 1;
      field = next;
      settled = false;
      clearFalls();
      return true;
    },
    step() {
      if (!world.active) { clearFalls(); return false; }
      scratchMass.set(field.mass);
      scratchType.set(field.cellType);
      preMass.set(field.mass);
      preType.set(field.cellType);
      field.version++;
      stepFluid(field, FLUID_SECONDS_PER_TURN);
      fluidFalls({
        width, height, isSolid: field.isSolid, floorElevation: field.floorElevation,
        before: preMass, beforeType: preType, after: field.mass, afterType: field.cellType,
        minDrop, levelsPerStep: FLUID_LEVELS_PER_STEP,
      }, nextFalls);
      fallsChanged = !sameArray(falls, nextFalls);
      if (fallsChanged) falls.set(nextFalls);
      let most = 0;
      let typeChanged = false;
      for (let i = 0; i < field.mass.length; i++) {
        const d = Math.abs(field.mass[i] - scratchMass[i]);
        if (d > most) most = d;
        if (field.cellType[i] !== scratchType[i]) typeChanged = true;
      }
      let changed = most > SETTLE_EPSILON || typeChanged;
      // Settled flow: finish levelling each pool (see levelPools).
      if (!changed && levelPools() > SETTLE_EPSILON) { changed = true; field.version++; }
      settled = !changed;
      return changed;
    },
    applyTaps(taps) {
      let changed = false;
      tapped.poured = false;
      tapped.drained = false;
      tapped.sources = [];
      caps.clear();
      for (const tap of taps) {
        if (tap.kind !== "drain" || tap.x < 0 || tap.z < 0 || tap.x >= width || tap.z >= height) continue;
        const i = tap.z * width + tap.x;
        if (field.isSolid[i]) continue;
        const cap = clampInt(tap.capLevels ?? 0, 0, 1000) * FLUID_LEVEL;
        const had = caps.get(i);
        caps.set(i, had === undefined ? cap : Math.min(had, cap));
      }
      for (const tap of taps) {
        if (tap.x < 0 || tap.z < 0 || tap.x >= width || tap.z >= height) continue;
        const i = tap.z * width + tap.x;
        if (field.isSolid[i]) continue;
        const amount = Math.max(1, Math.min(FLUID_LEVELS_PER_STEP, Math.round(tap.levels) || 1)) * FLUID_LEVEL;
        const t = field.cellType[i];
        const m = field.mass[i];
        if (tap.kind === "source") {
          const id = typeId(tap.type ?? "water");
          if (t && t !== id && m > 0) continue; // types never mix
          const cap = flows(id) ? caps.get(i) : undefined;
          const limit = cap === undefined ? FLOOD_DEPTH : Math.min(FLOOD_DEPTH, cap);
          const add = Math.min(amount, limit - m);
          if (!(add > 0)) continue;
          field.cellType[i] = id;
          field.mass[i] = m + add;
          changed = true;
          tapped.poured = true;
          // A real amount only: float32 mass filled by sevenths can sit a hair under full, and topping
          // up that rounding error must not count as a turn poured (Run for (turns)).
          if (tap.sourceId && add > 1e-4) tapped.sources.push(tap.sourceId);
          if (typeof tap.drowns === "string") drowns.set(id, { dice: cleanDrowns(tap.drowns), sourceId: tap.sourceId || HOST_FLUID_SOURCE });
        } else if (drainCell(i, amount, caps.get(i) ?? 0)) { changed = true; tapped.drained = true; }
      }
      // A floor drain's (cap 0) last film: once every cell of the pool connected to it is under one
      // drawn level, the sim's levelling has stalled and nothing more flows in, so the film is cleared.
      for (const [i, cap] of caps) if (cap === 0 && clearStalledFilm(i)) { changed = true; tapped.drained = true; }
      if (changed) { field.version++; settled = false; }
      return changed;
    },
    levelAt(x, z) {
      if (!Number.isInteger(x) || !Number.isInteger(z) || x < 0 || z < 0 || x >= width || z >= height) return null;
      const i = z * width + x;
      const t = field.cellType[i];
      const m = field.mass[i];
      if (!t || !(m > FLUID_VISIBLE_THRESHOLD)) return null;
      const level = fluidLevel(m, FLUID_LEVELS_PER_STEP);
      return level >= 1 ? { type: types[t - 1]?.id ?? "water", level } : null;
    },
    cellAt(x, z) {
      if (x < 0 || z < 0 || x >= width || z >= height) return null;
      const i = z * width + x;
      const t = field.cellType[i];
      const m = field.mass[i];
      if (!t || !(m > FLUID_VISIBLE_THRESHOLD)) return null;
      return { type: types[t - 1]?.id ?? "water", depth: m };
    },
    get tapped() { return { ...tapped, sources: [...tapped.sources] }; },
    add(x, z, type, amount, radius = 0, dice) {
      const id = typeId(type);
      if (typeof dice === "string") drowns.set(id, { dice: cleanDrowns(dice), sourceId: HOST_FLUID_SOURCE });
      if (!(amount > 0) || !Number.isFinite(amount)) return 0;
      let n = 0;
      eachCell(x, z, radius, (i) => {
        const t = field.cellType[i];
        const m = field.mass[i];
        if (t && t !== id && m > 0) return; // types never mix
        const base = t === id ? m : 0;
        const cap = flows(id) ? caps.get(i) : undefined;
        const here = cap === undefined ? amount : Math.min(amount, Math.max(0, cap - base));
        if (!(here > 0)) return; // an open drain's cell at its cap
        field.cellType[i] = id;
        field.mass[i] = base + here;
        n++;
      });
      if (n) { field.version++; settled = false; clearFalls(); }
      return n;
    },
    remove(x, z, radius = 0) {
      let n = 0;
      const empty = (i: number) => {
        if (!field.cellType[i] && !(field.mass[i] > 0)) return;
        if (field.cellType[i] && field.mass[i] > FLUID_VISIBLE_THRESHOLD) n++;
        field.cellType[i] = 0;
        field.mass[i] = 0;
      };
      if (x === undefined || z === undefined) {
        for (let i = 0; i < field.mass.length; i++) empty(i);
      } else eachCell(x, z, radius, empty);
      field.version++;
      settled = false;
      clearFalls();
      return n;
    },
    drownsFor(type) {
      return drowns.get(typeId(type)) ?? { dice: DEFAULT_DROWNS, sourceId: HOST_FLUID_SOURCE };
    },
    hazardAt(x, z) {
      const drawn = world.levelAt(x, z);
      if (!drawn) return null;
      const t = types.find((k) => k.id === drawn.type);
      const d = world.drownsFor(drawn.type);
      return {
        type: drawn.type, name: t?.name || drawn.type, depth: field.mass[z * width + x], level: drawn.level, full: drawn.level >= DROWN_LEVEL,
        drowns: d.dice, sourceId: d.sourceId, contact: t?.damage?.trim() ?? "", damageType: t?.damageType || "magic",
      };
    },
    wetCells() {
      let n = 0;
      for (let i = 0; i < field.mass.length; i++) if (field.cellType[i] && field.mass[i] > FLUID_VISIBLE_THRESHOLD && fluidLevel(field.mass[i], FLUID_LEVELS_PER_STEP) >= 1) n++;
      return n;
    },
    encode() {
      if (!hasFluid()) return null;
      // Saved type list: index 0 = dry, then the world's types in core id order.
      const cells = new Uint8Array(field.mass.length);
      const mass = new Float32Array(field.mass.length);
      for (let i = 0; i < cells.length; i++) {
        if (!field.cellType[i] || !(field.mass[i] > 0)) continue;
        cells[i] = field.cellType[i];
        mass[i] = field.mass[i];
      }
      const name = (id: number) => types[id - 1]?.id ?? "water";
      return {
        types: ["", ...types.map((t) => t.id)],
        cells: toBase64(cells),
        mass: floatsToBase64(mass),
        sources: [],
        drowns: [...drowns].map(([id, d]): [string, string, string] => [name(id), d.dice, d.sourceId]),
        settled,
        acc: [field.accumulator, field.fastAccumulator],
      };
    },
    load(save) {
      const ids = save.types.map((t, k) => (k === 0 ? 0 : typeId(t)));
      field.cellType.fill(0);
      field.mass.fill(0);
      // Fluid saved on a cell that is solid now (a door closed since, a changed layout) is dropped:
      // the rest isn't level any more, so the world wakes up and re-levels.
      let dropped = false;
      for (let i = 0; i < field.mass.length && i < save.cells.length; i++) {
        const k = save.cells[i];
        if (k && field.isSolid[i] && save.mass[i] > 0) dropped = true;
        if (!k || field.isSolid[i] || !(save.mass[i] > 0)) continue;
        field.cellType[i] = ids[k];
        field.mass[i] = save.mass[i];
      }
      drowns.clear();
      for (const [type, dice, sourceId] of save.drowns) drowns.set(typeId(type), { dice: cleanDrowns(dice), sourceId });
      field.accumulator = save.acc[0];
      field.fastAccumulator = save.acc[1];
      field.version++;
      settled = save.settled && !dropped;
      clearFalls();
    },
  };

  /** Run `fn` on each open in-bounds cell within `radius` of (cx, cz) (Euclidean on cell coordinates). */
  function eachCell(cx: number, cz: number, radius: number, fn: (i: number) => void) {
    const r = Math.max(0, Math.floor(radius));
    for (let z = Math.max(0, cz - r); z <= Math.min(height - 1, cz + r); z++)
      for (let x = Math.max(0, cx - r); x <= Math.min(width - 1, cx + r); x++) {
        if ((x - cx) ** 2 + (z - cz) ** 2 > r * r) continue;
        const i = z * width + x;
        if (!field.isSolid[i]) fn(i);
      }
  }
  return world;
}
