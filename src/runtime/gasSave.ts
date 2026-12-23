/**
 * The checkpoint shape of one level's gas clouds (CheckpointLevelState.gas, version 5) and a forgiving
 * parser: gas is never worth failing a restore over, so anything it can't use comes back as "no gas".
 */
import { fromBase64, toBase64 } from "./snapshotCodec";
import { floatsFromBase64, floatsToBase64 } from "./fluidSave";
import { MAX_FADE_TURNS } from "../traps/gas";

/** One cloud slot: the gas trap that owns it and the turns until it is gone. */
export interface GasSaveCloud { id: string; turnsLeft: number }

/** One level's gas clouds in a checkpoint (CheckpointLevelState.gas, version 5). */
export interface GasSave {
  /** Slot k is cell value k + 1; null = a free slot. At most 15. */
  clouds: (GasSaveCloud | null)[];
  /** base64: one byte per cell (row-major): 0 = clear, k = clouds[k - 1]. */
  cells: string;
  /** base64: one little-endian float32 per cell, the gas mass (exact). */
  mass: string;
  /** The field's unspent sim time [levelling, fast] in seconds. Absent = [0, 0]. */
  acc?: [number, number];
}

export interface ParsedGasSave {
  clouds: (GasSaveCloud | null)[];
  cells: Uint8Array;
  mass: Float32Array;
  acc: [number, number];
  /** A copy of the saved JSON (a checkpoint taken before the level is visited again writes it back). */
  save: GasSave;
}

const MAX_SLOTS = 15;

const isPlain = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

function cloudOf(v: unknown): GasSaveCloud | null | undefined {
  if (v === null) return null;
  if (!isPlain(v)) return undefined;
  const { id, turnsLeft } = v;
  if (typeof id !== "string" || id.length < 1 || id.length > 200) return undefined;
  if (typeof turnsLeft !== "number" || !Number.isInteger(turnsLeft) || turnsLeft < 1 || turnsLeft > MAX_FADE_TURNS) return undefined;
  return { id, turnsLeft };
}

/** Check and decode a saved level's gas. Never throws: anything it can't use comes back as null (no gas). */
export function parseGasSave(raw: unknown, width: number, height: number): ParsedGasSave | null {
  if (!isPlain(raw)) return null;
  if (!Array.isArray(raw.clouds) || raw.clouds.length > MAX_SLOTS) return null;
  const clouds: (GasSaveCloud | null)[] = [];
  for (const c of raw.clouds as unknown[]) {
    const parsed = cloudOf(c);
    if (parsed === undefined) return null;
    clouds.push(parsed);
  }
  if (typeof raw.cells !== "string" || typeof raw.mass !== "string") return null;
  let cells: Uint8Array, mass: Float32Array;
  try {
    cells = fromBase64(raw.cells, "gas cells");
    mass = floatsFromBase64(raw.mass, "gas mass");
  } catch {
    return null;
  }
  const n = width * height;
  if (cells.length !== n || mass.length !== n) return null;
  for (let i = 0; i < n; i++) {
    const b = cells[i];
    if (b > clouds.length || (b > 0 && clouds[b - 1] === null)) cells[i] = 0;
    if (!Number.isFinite(mass[i]) || mass[i] < 0) mass[i] = 0;
  }
  const a = raw.acc;
  const acc: [number, number] = Array.isArray(a) && a.length === 2 && a.every((x) => typeof x === "number" && Number.isFinite(x) && x >= 0)
    ? [a[0] as number, a[1] as number]
    : [0, 0];
  let save: GasSave;
  try {
    save = JSON.parse(JSON.stringify(raw)) as GasSave;
  } catch {
    return null;
  }
  return { clouds, cells, mass, acc, save };
}

/**
 * A parsed gas save without the clouds whose gas trap `keep` rejects (deleted since the save): their
 * slots are freed and their cells cleared, in both the arrays and the `save` copy (the session writes
 * that back for a level not visited since the restore). The same object when every cloud stays; null
 * when none does.
 */
export function pruneGasSave(gas: ParsedGasSave, keep: (sourceId: string) => boolean): ParsedGasSave | null {
  if (gas.clouds.every((c) => c === null || keep(c.id))) return gas;
  const clouds = gas.clouds.map((c) => (c && keep(c.id) ? c : null));
  if (!clouds.some((c) => c !== null)) return null;
  const cells = gas.cells.slice();
  const mass = gas.mass.slice();
  for (let i = 0; i < cells.length; i++) {
    const b = cells[i];
    if (b > 0 && !clouds[b - 1]) {
      cells[i] = 0;
      mass[i] = 0;
    }
  }
  return {
    clouds,
    cells,
    mass,
    acc: gas.acc,
    save: {
      ...gas.save,
      clouds: clouds.map((c) => (c ? { id: c.id, turnsLeft: c.turnsLeft } : null)),
      cells: toBase64(cells),
      mass: floatsToBase64(mass),
    },
  };
}
