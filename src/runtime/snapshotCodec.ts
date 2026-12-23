/**
 * A generic JSON-safe encoding for snapshot data (checkpoints). Pure: no DOM, no atomic-core.
 *
 * `encode` turns primitives, arrays, plain objects, `Map`, `Set` and `Uint8Array` into plain JSON:
 * - Map → `{ $map: [[key, value], ...] }`
 * - Set → `{ $set: [...] }`
 * - Uint8Array → `{ $u8: "<base64>" }`
 * - ±Infinity → `{ $num: "Infinity" | "-Infinity" }` (JSON has no Infinity; a fire that burns forever uses it)
 * - a plain object with a key starting with "$" → `{ $obj: [[key, value], ...] }` (so it never reads as one of the above)
 *
 * It throws on functions, class instances, symbols, bigints, NaN and `undefined` inside arrays.
 * `undefined` object properties are left out (as JSON.stringify does). `decode` reverses it and
 * throws a readable Error on anything it didn't produce.
 */

const TAGS = ["$map", "$set", "$u8", "$num", "$obj"] as const;

function isPlainObject(v: object): boolean {
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** Bytes as base64 text. */
export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}

/** Base64 text back to bytes; throws a readable Error (naming `path`) on bad text. */
export function fromBase64(s: string, path = "$"): Uint8Array {
  let bin: string;
  try {
    bin = atob(s);
  } catch {
    throw new Error(`Roguelike: snapshot value at ${path} isn't valid base64`);
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Encode a value as plain JSON data (see the module comment). Throws on anything it can't represent. */
export function encode(v: unknown, path = "$"): unknown {
  if (v === null || typeof v === "string" || typeof v === "boolean") return v;
  if (typeof v === "number") {
    if (Number.isNaN(v)) throw new Error(`Roguelike: can't save NaN (at ${path})`);
    if (!Number.isFinite(v)) return { $num: v > 0 ? "Infinity" : "-Infinity" };
    return v;
  }
  if (typeof v === "undefined") throw new Error(`Roguelike: can't save undefined (at ${path})`);
  if (typeof v !== "object") throw new Error(`Roguelike: can't save a ${typeof v} (at ${path})`);
  if (Array.isArray(v)) return v.map((x, i) => encode(x, `${path}[${i}]`));
  if (v instanceof Map) return { $map: [...v].map(([k, x], i) => [encode(k, `${path}.$map[${i}].key`), encode(x, `${path}.$map[${i}]`)]) };
  if (v instanceof Set) return { $set: [...v].map((x, i) => encode(x, `${path}.$set[${i}]`)) };
  if (v instanceof Uint8Array) return { $u8: toBase64(v) };
  if (!isPlainObject(v)) throw new Error(`Roguelike: can't save a class instance (at ${path})`);
  const entries: [string, unknown][] = [];
  for (const [k, x] of Object.entries(v)) {
    if (x === undefined) continue;
    entries.push([k, encode(x, `${path}.${k}`)]);
  }
  if (entries.some(([k]) => k.startsWith("$"))) return { $obj: entries };
  return Object.fromEntries(entries);
}

const tagOf = (o: object): (typeof TAGS)[number] | null => {
  const keys = Object.keys(o);
  if (keys.length !== 1) return null;
  const k = keys[0]!;
  return (TAGS as readonly string[]).includes(k) ? (k as (typeof TAGS)[number]) : null;
};

function pairs(v: unknown, path: string): [unknown, unknown][] {
  if (!Array.isArray(v) || !v.every((p) => Array.isArray(p) && p.length === 2)) {
    throw new Error(`Roguelike: snapshot value at ${path} should be a list of [key, value] pairs`);
  }
  return v as [unknown, unknown][];
}

/** Reverse `encode`. Throws a readable Error on data `encode` wouldn't produce. */
export function decode(v: unknown, path = "$"): unknown {
  if (v === null || typeof v === "string" || typeof v === "boolean") return v;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error(`Roguelike: snapshot value at ${path} isn't a finite number`);
    return v;
  }
  if (typeof v !== "object") throw new Error(`Roguelike: snapshot value at ${path} has an unsupported type (${typeof v})`);
  if (Array.isArray(v)) return v.map((x, i) => decode(x, `${path}[${i}]`));
  const o = v as Record<string, unknown>;
  switch (tagOf(o)) {
    case "$map": return new Map(pairs(o.$map, `${path}.$map`).map(([k, x], i) => [decode(k, `${path}.$map[${i}].key`), decode(x, `${path}.$map[${i}]`)]));
    case "$set": {
      if (!Array.isArray(o.$set)) throw new Error(`Roguelike: snapshot value at ${path}.$set should be a list`);
      return new Set(o.$set.map((x, i) => decode(x, `${path}.$set[${i}]`)));
    }
    case "$u8": {
      if (typeof o.$u8 !== "string") throw new Error(`Roguelike: snapshot value at ${path}.$u8 should be a base64 string`);
      return fromBase64(o.$u8, `${path}.$u8`);
    }
    case "$num": {
      if (o.$num === "Infinity") return Infinity;
      if (o.$num === "-Infinity") return -Infinity;
      throw new Error(`Roguelike: snapshot value at ${path}.$num should be "Infinity" or "-Infinity"`);
    }
    case "$obj": {
      const entries = pairs(o.$obj, `${path}.$obj`);
      if (!entries.every(([k]) => typeof k === "string")) throw new Error(`Roguelike: snapshot value at ${path}.$obj has a non-text key`);
      return Object.fromEntries(entries.map(([k, x]) => [k, decode(x, `${path}.${String(k)}`)]));
    }
    default: {
      if (!isPlainObject(o)) throw new Error(`Roguelike: snapshot value at ${path} isn't plain data`);
      for (const k of Object.keys(o)) if (k.startsWith("$")) throw new Error(`Roguelike: snapshot value at ${path} has an unknown tag "${k}"`);
      return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, decode(x, `${path}.${k}`)]));
    }
  }
}
