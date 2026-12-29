/**
 * A level's fluid world as saved in a checkpoint (CheckpointLevelState.fluid, version 3): its shape,
 * the exact mass bytes, and validation. Pure (no DOM, no atomic-core): fluid.ts encodes and loads
 * worlds, checkpoint.ts validates what a host hands back.
 */
import { fromBase64, toBase64 } from "./snapshotCodec";
import { isValidDice } from "../traps/dice";
import type { SeaState, SeaTarget } from "./sea";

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

/** One level's fluid in a checkpoint (see DOCUMENTATION.md §12). */
export interface FluidSave {
  /** Index 0 = dry (""), index k = the type id string of cell value k. */
  types: string[];
  /** base64: one byte per cell (row-major), an index into `types`. */
  cells: string;
  /** base64: one little-endian float32 per cell, the fluid's depth in floor steps (exact, so a restore is deterministic). */
  mass: string;
  /** Deprecated: held the removed flood trap's pouring state. Written as [], ignored on load. */
  sources?: unknown[];
  /** Per fluid type: [type, drowning dice ("" = doesn't drown), source id (the Water source's id, or "fluid")]. */
  drowns: [string, string, string][];
  /** Whether the water had come to rest (no step runs until something changes it). Absent = false. */
  settled?: boolean;
  /** The core field's unspent sim time: [levelling accumulator, fast accumulator] in seconds. Absent = [0, 0]. */
  acc?: [number, number];
  /**
   * The level's sea as it stands (version 6); the cells it covers are saved with their own fluid, which it hides. `surface` in whole
   * levels (7 per floor step) from floor height 0. Absent = none.
   */
  sea?: { type: string; surface: number; levelsPerTurn: number; drowns: string; sourceId: string; falling: boolean };
  /** The level has shown a sea, or one was on its way (version 6): on a restore it carries on from `sea` instead of arriving full. Absent = false. */
  seaSeen?: true;
  /** The host's setSea on this level (version 6): a sea to move towards, null = held off, absent = no override. */
  seaHost?: { type: string; surface: number; levelsPerTurn: number; drowns: string; sourceId: string } | null;
}

/** A FluidSave decoded and checked against the level's size. */
export interface ParsedFluidSave {
  types: string[];
  cells: Uint8Array;
  mass: Float32Array;
  drowns: [string, string, string][];
  settled: boolean;
  acc: [number, number];
  sea?: SeaState;
  seaHost?: SeaTarget | null;
  seaSeen: boolean;
  /** A copy of the saved JSON (a checkpoint taken before the level is visited again writes it back). */
  save: FluidSave;
}

/** The save of a level of `n` cells with no fluid at all (to carry the host's setSea and seaSeen). */
export function dryFluidSave(n: number): FluidSave {
  return { types: [""], cells: toBase64(new Uint8Array(n)), mass: floatsToBase64(new Float32Array(n)), sources: [], drowns: [], settled: true, acc: [0, 0] };
}

/** Float32 values as base64 little-endian bytes. */
export function floatsToBase64(values: Float32Array): string {
  const bytes = new Uint8Array(values.length * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < values.length; i++) view.setFloat32(i * 4, values[i], true);
  return toBase64(bytes);
}

/** Base64 little-endian bytes back to float32 values; throws a readable Error (naming `path`) on bad text. */
export function floatsFromBase64(s: string, path: string): Float32Array {
  const bytes = fromBase64(s, path);
  if (bytes.length % 4) throw new Error(`Roguelike: ${path} isn't a whole number of float32 values`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(bytes.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
  return out;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isText = (v: unknown, max = 200): v is string => typeof v === "string" && v.length <= max;

/**
 * Check and decode a saved level fluid (throws a readable Error naming `where`, e.g. `level "Cellar"`):
 * cells and masses one per cell of a `width`×`height` level, cell values indexing `types`, masses
 * finite and at least 0, drowning dice valid, the sea and the host's sea complete and within range.
 * Type ids are kept as text (the world maps unknown ones to water).
 */
export function parseFluidSave(raw: unknown, width: number, height: number, where: string): ParsedFluidSave {
  const fail = (msg: string): never => { throw new Error(`Roguelike: checkpoint data for ${where} fluid ${msg}`); };
  if (!isObject(raw)) return fail("must be an object { types, cells, mass, drowns }");
  const n = width * height;
  if (!Array.isArray(raw.types) || raw.types.length < 1 || raw.types.length > 16 || !raw.types.every((t) => isText(t, 64)))
    fail("types must be a list of 1 to 16 type ids (index 0 = dry)");
  const types = (raw.types as string[]).slice();
  if (typeof raw.cells !== "string") fail("cells must be base64 text");
  if (typeof raw.mass !== "string") fail("mass must be base64 text");
  const cells = fromBase64(raw.cells as string, `${where} fluid cells`);
  if (cells.length !== n) fail(`cells has ${cells.length} entries, but the level has ${n} cells (the level was resized)`);
  const mass = floatsFromBase64(raw.mass as string, `${where} fluid mass`);
  if (mass.length !== n) fail(`mass has ${mass.length} entries, but the level has ${n} cells (the level was resized)`);
  for (let i = 0; i < n; i++) {
    if (cells[i] >= types.length) fail(`cell ${i} names type ${cells[i]}, but there are only ${types.length} types`);
    if (!Number.isFinite(mass[i]) || mass[i] < 0) fail(`mass at cell ${i} must be a finite number of at least 0 (got ${mass[i]})`);
  }

  if (!Array.isArray(raw.drowns)) fail("drowns must be a list of [type, dice, sourceId]");
  const drowns: [string, string, string][] = [];
  for (const d of raw.drowns as unknown[]) {
    if (!Array.isArray(d) || d.length !== 3 || !isText(d[0], 64) || !isText(d[1], 64) || !isText(d[2]) || (d[1] !== "" && !isValidDice(d[1])))
      return fail("has a bad drowns entry (expected [type, dice or \"\", sourceId])");
    drowns.push([d[0], d[1], d[2]]);
  }

  if (raw.settled !== undefined && typeof raw.settled !== "boolean") fail("settled must be true or false");
  let acc: [number, number] = [0, 0];
  if (raw.acc !== undefined) {
    const a = raw.acc;
    if (!Array.isArray(a) || a.length !== 2 || !a.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0)) return fail("acc must be [number, number] (at least 0)");
    acc = [a[0] as number, a[1] as number];
  }

  /** The fields a saved sea and a saved host sea share. */
  const seaTarget = (v: unknown, name: string): SeaTarget => {
    if (!isObject(v)) return fail(`${name} must be an object { type, surface, levelsPerTurn, drowns, sourceId }`);
    const { type, surface, levelsPerTurn, drowns: dice, sourceId } = v;
    const whole = (n: unknown, lo: number, hi: number): n is number => Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi;
    if (!isText(type, 64)) return fail(`${name}.type must be a fluid type id`);
    if (!whole(surface, -700, 700)) return fail(`${name}.surface must be a whole number from -700 to 700 (got ${String(surface)})`);
    if (!whole(levelsPerTurn, 0, 70)) return fail(`${name}.levelsPerTurn must be a whole number from 0 to 70 (got ${String(levelsPerTurn)})`);
    if (!isText(dice, 64) || (dice !== "" && !isValidDice(dice))) return fail(`${name}.drowns must be dice or "" (got ${String(dice)})`);
    if (!isText(sourceId)) return fail(`${name}.sourceId must be an object id`);
    return { type, surface, levelsPerTurn, drowns: dice, sourceId };
  };
  let sea: SeaState | undefined;
  if (raw.sea !== undefined) {
    const falling = isObject(raw.sea) ? raw.sea.falling : undefined;
    const base = seaTarget(raw.sea, "sea");
    if (typeof falling !== "boolean") return fail("sea.falling must be true or false");
    sea = { ...base, falling };
  }
  const seaHost = raw.seaHost === undefined ? undefined : raw.seaHost === null ? null : seaTarget(raw.seaHost, "seaHost");
  return { types, cells, mass, drowns, settled: raw.settled === true, acc, ...(sea ? { sea } : {}), ...(seaHost !== undefined ? { seaHost } : {}), seaSeen: raw.seaSeen === true || !!sea || seaHost !== undefined, save: JSON.parse(JSON.stringify(raw)) as FluidSave };
}
