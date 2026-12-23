/**
 * The per-level gas world: gas trap clouds on an atomic-core fluid field of their own (flat floor, so
 * pits and water don't matter; solid cells are walls and closed doors). Each cloud is one core type id
 * (slot k = id k + 1), so two clouds never mix. A cloud fades by a share of its mass each turn and is
 * gone after its Fades over turns.
 */
import { createFluidField, stepFluid, type FluidField } from "atomic-core";
import { GAS_THRESHOLD, MAX_CLOUD_SIZE, MAX_FADE_TURNS } from "../traps/gas";
import { floatsToBase64 } from "./fluidSave";
import { toBase64 } from "./snapshotCodec";
import type { GasSave, ParsedGasSave } from "./gasSave";

/** Sim seconds of fluid levelling per game turn for gas (tuned by the spread tests). */
export const GAS_SECONDS_PER_TURN = 0.25;
export const MAX_GAS_CLOUDS = 15;
/** Below this mass a cell's gas is cleared. */
const GAS_EPSILON = 1e-3;

export interface GasCloudView { sourceId: string; cells: { x: number; z: number }[]; density: number[] }

export interface GasWorld {
  /** Any cloud on the level. */
  readonly active: boolean;
  /** Puff `size` cells' worth of gas out of (x, z) for trap `sourceId`; returns the cells taken (0 = nothing, e.g. a solid cell). */
  puff(sourceId: string, x: number, z: number, size: number, fadeTurns: number): number;
  /** One turn: spread, then fade. False when there is no cloud. */
  step(): boolean;
  /** Walls and closed doors changed: rebuild the field (false when the mask is the same). */
  setSolid(mask: Uint8Array): boolean;
  densityAt(x: number, z: number): { sourceId: string; density: number } | null;
  /** Each cloud's cells at or above GAS_THRESHOLD, with their masses (what is drawn). */
  clouds(): GasCloudView[];
  /** The checkpoint shape; null with no cloud. */
  encode(): GasSave | null;
  /** Replace everything with a saved state; clouds whose trap `keep` rejects, and gas on cells now solid, are dropped. Never throws. */
  load(save: ParsedGasSave, keep: (sourceId: string) => boolean): void;
}

/** `fresh`: puffed this turn; its first step spreads it but doesn't fade it, so it hurts on all Fades over turns. */
type Slot = { sourceId: string; turnsLeft: number; fresh?: boolean } | null;

const whole = (v: number, max: number) => (Number.isFinite(v) ? Math.min(max, Math.max(1, Math.round(v))) : 1);

export function createGasWorld(opts: { width: number; height: number; solid: Uint8Array }): GasWorld {
  const { width, height } = opts;
  const n = width * height;
  const make = (solid: Uint8Array): FluidField =>
    createFluidField(width, height, { isSolid: solid.slice(), floorElevation: new Float32Array(n), evaporate: false });
  let field = make(opts.solid);
  let slots: Slot[] = new Array<Slot>(MAX_GAS_CLOUDS).fill(null);
  const inBounds = (x: number, z: number) => x >= 0 && z >= 0 && x < width && z < height;
  const clearCell = (i: number) => { field.cellType[i] = 0; field.mass[i] = 0; };
  /** Clear cells whose type names a free slot. */
  const sweepOrphans = () => {
    for (let i = 0; i < n; i++) {
      const t = field.cellType[i];
      if (t && (t > MAX_GAS_CLOUDS || !slots[t - 1])) clearCell(i);
    }
  };

  const world: GasWorld = {
    get active() {
      return slots.some((s) => s !== null);
    },
    puff(sourceId, x, z, size, fadeTurns) {
      const sz = whole(size, MAX_CLOUD_SIZE);
      const fade = whole(fadeTurns, MAX_FADE_TURNS);
      if (!Number.isInteger(x) || !Number.isInteger(z) || !inBounds(x, z) || field.isSolid[z * width + x]) return 0;
      let k = slots.findIndex((s) => s?.sourceId === sourceId);
      if (k < 0) k = slots.findIndex((s) => s === null);
      if (k < 0) {
        k = 0;
        for (let j = 1; j < slots.length; j++) if (slots[j]!.turnsLeft < slots[k]!.turnsLeft) k = j;
      }
      // A slot taken over from another cloud: its remaining gas becomes this trap's (same type id).
      slots[k] = { sourceId, turnsLeft: fade, fresh: true };
      const id = k + 1;
      // Breadth first from the trap's cell (N, E, S, W) through open cells not held by another cloud.
      const start = z * width + x;
      const taken: number[] = [];
      const seen = new Uint8Array(n);
      seen[start] = 1;
      const queue = [start];
      for (let q = 0; q < queue.length && taken.length < sz; q++) {
        const i = queue[q]!;
        taken.push(i);
        const cx = i % width, cz = (i - cx) / width;
        for (const [dx, dz] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) {
          const nx = cx + dx, nz = cz + dz;
          if (!inBounds(nx, nz)) continue;
          const j = nz * width + nx;
          if (seen[j] || field.isSolid[j]) continue;
          seen[j] = 1;
          if (field.cellType[j] && field.cellType[j] !== id && field.mass[j] > GAS_EPSILON) continue;
          queue.push(j);
        }
      }
      const extra = (sz - taken.length) / taken.length;
      for (const i of taken) {
        if (field.cellType[i] === id) field.mass[i] += 1 + extra;
        else { field.cellType[i] = id; field.mass[i] = 1 + extra; }
      }
      field.version++;
      return taken.length;
    },
    step() {
      if (!world.active) return false;
      stepFluid(field, GAS_SECONDS_PER_TURN);
      for (let k = 0; k < slots.length; k++) {
        const s = slots[k];
        if (!s) continue;
        // The turn it goes off counts as its first turn of Fades over: it spreads but doesn't fade yet
        // (else a Fades over 1 cloud would be gone before anyone was exposed to it).
        if (s.fresh) { s.fresh = false; continue; }
        const f = (s.turnsLeft - 1) / s.turnsLeft;
        const id = k + 1;
        for (let i = 0; i < n; i++) {
          if (field.cellType[i] !== id) continue;
          const m = field.mass[i] * f;
          if (m < GAS_EPSILON) clearCell(i);
          else field.mass[i] = m;
        }
        s.turnsLeft--;
        if (s.turnsLeft <= 0) slots[k] = null;
      }
      sweepOrphans();
      field.version++;
      return true;
    },
    setSolid(mask) {
      if (mask.length === field.isSolid.length && mask.every((v, i) => !!v === !!field.isSolid[i])) return false;
      const old = field;
      const next = make(mask);
      for (let i = 0; i < n; i++) {
        if (next.isSolid[i] || !old.cellType[i] || !(old.mass[i] > 0)) continue;
        next.cellType[i] = old.cellType[i];
        next.mass[i] = old.mass[i];
      }
      // Gas on cells that just became solid moves to their open neighbours (clear or the same cloud).
      for (let i = 0; i < n; i++) {
        const t = old.cellType[i];
        if (!next.isSolid[i] || old.isSolid[i] || !t || !(old.mass[i] > 0)) continue;
        const x = i % width, z = (i - x) / width;
        const to: number[] = [];
        for (const [dx, dz] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) {
          const nx = x + dx, nz = z + dz;
          if (!inBounds(nx, nz)) continue;
          const j = nz * width + nx;
          if (next.isSolid[j]) continue;
          if (next.cellType[j] && next.cellType[j] !== t && next.mass[j] > 0) continue;
          to.push(j);
        }
        if (!to.length) continue; // nowhere to go: lost
        const share = old.mass[i] / to.length;
        for (const j of to) { next.cellType[j] = t; next.mass[j] += share; }
      }
      next.accumulator = old.accumulator;
      next.fastAccumulator = old.fastAccumulator;
      next.version = old.version + 1;
      field = next;
      return true;
    },
    densityAt(x, z) {
      if (!Number.isInteger(x) || !Number.isInteger(z) || !inBounds(x, z)) return null;
      const i = z * width + x;
      const t = field.cellType[i];
      const m = field.mass[i];
      const s = t > 0 ? slots[t - 1] : null;
      return s && m > 0 ? { sourceId: s.sourceId, density: m } : null;
    },
    clouds() {
      const out: GasCloudView[] = [];
      for (let k = 0; k < slots.length; k++) {
        const s = slots[k];
        if (!s) continue;
        const cells: { x: number; z: number }[] = [];
        const density: number[] = [];
        for (let i = 0; i < n; i++) {
          if (field.cellType[i] !== k + 1 || !(field.mass[i] >= GAS_THRESHOLD)) continue;
          const x = i % width;
          cells.push({ x, z: (i - x) / width });
          density.push(field.mass[i]);
        }
        if (cells.length) out.push({ sourceId: s.sourceId, cells, density });
      }
      return out;
    },
    encode() {
      if (!world.active) return null;
      let last = -1;
      for (let k = 0; k < slots.length; k++) if (slots[k]) last = k;
      const clouds = slots.slice(0, last + 1).map((s) => (s ? { id: s.sourceId, turnsLeft: s.turnsLeft } : null));
      const cells = new Uint8Array(n);
      const mass = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const t = field.cellType[i];
        if (!t || !(field.mass[i] > 0) || !slots[t - 1]) continue;
        cells[i] = t;
        mass[i] = field.mass[i];
      }
      return { clouds, cells: toBase64(cells), mass: floatsToBase64(mass), acc: [field.accumulator, field.fastAccumulator] };
    },
    load(save, keep) {
      field.cellType.fill(0);
      field.mass.fill(0);
      slots = new Array<Slot>(MAX_GAS_CLOUDS).fill(null);
      save.clouds.forEach((c, k) => {
        if (c && k < MAX_GAS_CLOUDS && keep(c.id)) slots[k] = { sourceId: c.id, turnsLeft: c.turnsLeft };
      });
      const len = Math.min(n, save.cells.length, save.mass.length);
      for (let i = 0; i < len; i++) {
        const t = save.cells[i]!;
        if (!t || t > MAX_GAS_CLOUDS || field.isSolid[i] || !slots[t - 1] || !(save.mass[i]! > 0)) continue;
        field.cellType[i] = t;
        field.mass[i] = save.mass[i]!;
      }
      field.accumulator = save.acc[0];
      field.fastAccumulator = save.acc[1];
      field.version++;
    },
  };
  return world;
}
