import type {
  Brush,
  CellLayers,
  CellRef,
  Facing,
  GameplaySettings,
  GraphicsSettings,
  LayerKey,
  Level,
  LevelDefaultTextures,
  Link,
  PlacedObject,
  PlayMode,
  Project,
  Room,
} from "./types";
import { LAYER_KEYS, PROJECT_VERSION } from "./types";
import { cleanStartWater, FLUID_LEVELS_PER_STEP } from "./fluids";
import { resolveRotation } from "./cellRotation";
import { TOP_NONE, topHeightByte, topStackValue } from "./cellTops";
import { DEFAULT_BACKGROUND, PALETTE, levelPalette, normaliseHex, normalisePalette, roomColor } from "../palette";
import type { NewLevelSettings } from "./levelSettings";
import { atlasCatalogue, ITEM_FRAME_NAMES } from "./quality";

// ── Ids ────────────────────────────────────────────────────────────────────────

let idCounter = 0;
export function newId(prefix: string): string {
  idCounter = (idCounter + 1) % 0xffff;
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

// ── Construction ───────────────────────────────────────────────────────────────

export function createCells(width: number, height: number): CellLayers {
  const n = width * height;
  return {
    solid: new Uint8Array(n).fill(1),
    roomId: new Uint8Array(n),
    floorH: new Int8Array(n),
    ceilH: new Int8Array(n),
    floorTile: new Uint8Array(n),
    wallTile: new Uint8Array(n),
    ceilTile: new Uint8Array(n),
    floorRot: new Uint8Array(n),
    wallRot: new Uint8Array(n),
    ceilRot: new Uint8Array(n),
    topTile: new Uint8Array(n),
    topRot: new Uint8Array(n),
    water: new Uint8Array(n),
    topH: new Uint8Array(n),
  };
}

/** A new level is 100% solid — rooms are dug out with brushes. */
export function createLevel(name: string, width: number, height: number, settings?: Pick<NewLevelSettings, "palette" | "defaultTextures">): Level {
  const dt = normaliseDefaultTextures(settings?.defaultTextures);
  return {
    id: newId("lvl"),
    name,
    width,
    height,
    cells: createCells(width, height),
    rooms: {},
    objects: [],
    links: [],
    palette: normalisePalette(settings?.palette) ?? [...PALETTE],
    ...(dt ? { defaultTextures: dt } : {}),
  };
}

export function defaultBrush(): Brush {
  return {
    id: newId("brush"),
    name: "Dig 1x1",
    mode: "dig",
    size: 1,
    shape: "square",
    room: { enabled: false, value: 0 },
    floorH: { enabled: false, value: 0 },
    ceilH: { enabled: false, value: 0 },
    floorTile: { enabled: false, value: [] },
    wallTile: { enabled: false, value: [] },
    ceilTile: { enabled: false, value: [] },
    floorRot: { enabled: false, value: 0 },
    wallRot: { enabled: false, value: 0 },
    ceilRot: { enabled: false, value: 0 },
    topTile: { enabled: false, value: [] },
    topRot: { enabled: false, value: 0 },
    water: { enabled: false, value: FLUID_LEVELS_PER_STEP },
    topH: { enabled: false, value: 0 },
  };
}

/** atomic-core overlays up to this many tiles per surface. */
export const MAX_TEXTURE_LAYERS = 4;

const sameStack = (a: string[], b: string[]) => a.length === b.length && a.every((n, i) => n === b[i]);

/**
 * 1-based index of a texture stack in the project's tile table (appending it if new); [] → 0 (default).
 * At most 254 stacks are added, so the value 255 stays free for the top layer's None (TOP_NONE);
 * a full table gives 0.
 */
export function tileIndex(tiles: string[][], layers: string[]): number {
  const stack = layers.filter(Boolean).slice(0, MAX_TEXTURE_LAYERS);
  if (!stack.length) return 0;
  let i = tiles.findIndex((t) => sameStack(t, stack));
  if (i < 0) {
    if (tiles.length >= 254) return 0; // Uint8 layers; 255 is TOP_NONE
    i = tiles.push(stack) - 1;
  }
  return i + 1;
}

/** Texture stack for a cell layer value (null = level default). */
export function tileLayers(tiles: string[][], index: number): string[] | null {
  return index > 0 ? (tiles[index - 1] ?? null) : null;
}

/** Matches the preview's original fogNear 4 / fogFar 22 world units (bands 1, 3, 5, 7). */
export const DEFAULT_GRAPHICS: GraphicsSettings = { fogNear: 1, fogFar: 7, cameraPitch: 12, lookControls: true, lookUpLimit: 45, lookDownLimit: 60, wallLightOffset: 0.5, cameraMotion: "linear", cameraMoveMs: 130, cameraTurnMs: 130, cameraOffsetX: 0, cameraOffsetY: 0, cameraOffsetZ: 0, drawTops: true, bumpAmount: 1, cornerShading: 0, mipmaps: false };

/** A valid project bump amount: anything that isn't a finite number gives 1; else clamped to 0..2, rounded to 0.01. */
export function clampBumpAmount(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return 1;
  return Math.round(Math.min(2, Math.max(0, v)) * 100) / 100;
}

/** A valid corner shading strength: anything that isn't a finite number gives 0 (off); else clamped to 0..1, rounded to 0.01. */
export function clampCornerShading(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return 0;
  return Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;
}

export const MIN_CLICK_RANGE = 1;
export const MAX_CLICK_RANGE = 12;
export const DEFAULT_CLICK_RANGE = 3;

/** A valid click range: rounded, clamped to 1..12; anything that isn't a number gives the default. */
export function clampClickRange(n: unknown): number {
  if (typeof n !== "number" || Number.isNaN(n)) return DEFAULT_CLICK_RANGE;
  return Math.min(MAX_CLICK_RANGE, Math.max(MIN_CLICK_RANGE, Math.round(n)));
}

export const DEFAULT_GAMEPLAY: GameplaySettings = { mode: "auto", realtime: true, tickMs: 250, clickRange: DEFAULT_CLICK_RANGE };

export const PLAY_MODES: readonly PlayMode[] = ["auto", "realtime", "turnBased"];

/** The play mode in effect: `mode`, else (older saves) realtime on → "auto", off → "turnBased". */
export function effectiveMode(g: Pick<GameplaySettings, "mode" | "realtime">): PlayMode {
  return g.mode && PLAY_MODES.includes(g.mode) ? g.mode : g.realtime ? "auto" : "turnBased";
}

/** The default colours of the floating numbers (the default VGA palette's light red, light green and light grey). */
export const DEFAULT_FLOATING_COLOURS = { damage: "#ff5555", heal: "#55ff55", neutral: "#aaaaaa" } as const;

/**
 * The floating-number settings, cleaned: `floatingNumbers` is kept only when it is exactly `false`
 * (on is the default and is never written); each colour is lowercased "#rrggbb", and a missing or
 * invalid one is left out so it reads as its default. Returns only the fields to set.
 */
export function normaliseFloatingSettings(g: Partial<GameplaySettings> | undefined): Pick<GameplaySettings, "floatingNumbers" | "floatingDamageColour" | "floatingHealColour" | "floatingNeutralColour"> {
  const out: Pick<GameplaySettings, "floatingNumbers" | "floatingDamageColour" | "floatingHealColour" | "floatingNeutralColour"> = {};
  if (g?.floatingNumbers === false) out.floatingNumbers = false;
  const damage = normaliseHex(g?.floatingDamageColour);
  const heal = normaliseHex(g?.floatingHealColour);
  const neutral = normaliseHex(g?.floatingNeutralColour);
  if (damage) out.floatingDamageColour = damage;
  if (heal) out.floatingHealColour = heal;
  if (neutral) out.floatingNeutralColour = neutral;
  return out;
}

/** The floating-number colours in effect for these settings: each one set, else its default. */
export function floatingColoursOf(g: Partial<GameplaySettings> | undefined): { damage: string; heal: string; neutral: string } {
  const n = normaliseFloatingSettings(g);
  return {
    damage: n.floatingDamageColour ?? DEFAULT_FLOATING_COLOURS.damage,
    heal: n.floatingHealColour ?? DEFAULT_FLOATING_COLOURS.heal,
    neutral: n.floatingNeutralColour ?? DEFAULT_FLOATING_COLOURS.neutral,
  };
}

/**
 * Saved/exported gameplay settings with the defaults filled in. `mode` is never filled in, so an
 * old save keeps deriving its mode from `realtime` (see effectiveMode). The floating-number fields
 * are cleaned (normaliseFloatingSettings): only an explicit `false` and valid colours survive.
 */
export function gameplayWithDefaults(g: Partial<GameplaySettings> | undefined): GameplaySettings {
  const { floatingNumbers: _n, floatingDamageColour: _d, floatingHealColour: _h, floatingNeutralColour: _u, ...rest } = g ?? {};
  return { realtime: DEFAULT_GAMEPLAY.realtime, tickMs: DEFAULT_GAMEPLAY.tickMs, ...rest, clickRange: clampClickRange(g?.clickRange), ...normaliseFloatingSettings(g) };
}

/** What a new project starts with; everything left out takes its default. */
export interface NewProjectOptions {
  title?: string;
  mode?: PlayMode;
  level?: NewLevelSettings;
  /** Take copies of this project's graphics, gameplay and fluids (`mode` still wins). */
  copyFrom?: Pick<Project, "graphics" | "gameplay" | "fluids">;
}

export function createProject(options: NewProjectOptions = {}): Project {
  const { mode, copyFrom } = options;
  const level = createLevel("Level 1", options.level?.width ?? 64, options.level?.height ?? 64, options.level);
  const gameplay = copyFrom ? gameplayWithDefaults(structuredClone(copyFrom.gameplay)) : { ...DEFAULT_GAMEPLAY };
  return {
    version: PROJECT_VERSION,
    meta: { title: options.title?.trim() || "Untitled dungeon", author: "", description: "" },
    graphics: copyFrom ? structuredClone(copyFrom.graphics) : { ...DEFAULT_GRAPHICS },
    gameplay: mode ? { ...gameplay, mode, realtime: mode !== "turnBased" } : gameplay,
    ...(copyFrom?.fluids ? { fluids: structuredClone(copyFrom.fluids) } : {}),
    levels: [level],
    brushes: [
      { ...defaultBrush(), name: "Dig 1x1" },
      { ...defaultBrush(), name: "Dig 3x3", size: 3 },
      { ...defaultBrush(), name: "Wall 1x1", mode: "wall" },
    ],
    tiles: [],
    // New projects start with the item atlas's catalogue (the old premade starter set is gone).
    items: atlasCatalogue(ITEM_FRAME_NAMES),
    startLevelId: level.id,
  };
}

/** Most levels deep a depth override can say. */
export const MAX_LEVEL_DEPTH = 99;

/** A valid depth override: an integer 1..99. */
export const isLevelDepth = (d: unknown): d is number => typeof d === "number" && Number.isInteger(d) && d >= 1 && d <= MAX_LEVEL_DEPTH;

/** Longest texture name a level default may carry. */
export const MAX_TEXTURE_NAME = 128;

const DEFAULT_TEXTURE_KEYS = ["wallTile", "floorTile", "ceilTile", "topTile"] as const;

/**
 * Clean a level's default textures (untrusted input): known keys only, names 1..128 chars;
 * `topTile` may also be `null` (None). Undefined when nothing is left.
 */
export function normaliseDefaultTextures(v: unknown): LevelDefaultTextures | undefined {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return undefined;
  const entries: [string, string | null][] = [];
  for (const k of DEFAULT_TEXTURE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(v, k)) continue;
    const n = (v as Record<string, unknown>)[k];
    if (typeof n === "string" && n.length > 0 && n.length <= MAX_TEXTURE_NAME) entries.push([k, n]);
    else if (n === null && k === "topTile") entries.push([k, null]);
  }
  return entries.length ? (Object.fromEntries(entries) as LevelDefaultTextures) : undefined;
}

/** The renderer background used when a level sets none (`#000000`); defined in src/palette.ts. */
export { DEFAULT_BACKGROUND };

/**
 * Clean a level background (untrusted input): any valid hex survives (lowercase `#rrggbb`, custom
 * off-palette colours included), and the default `#000000` maps to unset.
 */
export function normaliseBackground(v: unknown): string | undefined {
  const c = normaliseHex(v);
  return c === DEFAULT_BACKGROUND ? undefined : c;
}

/** A level's depth for item quality rolls: its `depth` override, else its 1-based position (1 if the id is unknown). */
export function levelDepth(levels: readonly Pick<Level, "id" | "depth">[], id: string): number {
  const i = levels.findIndex((l) => l.id === id);
  if (i < 0) return 1;
  const d = levels[i]!.depth;
  return isLevelDepth(d) ? d : i + 1;
}

export function addRoom(level: Level, name?: string): Room {
  let id = 1;
  while (level.rooms[id] && id < 255) id++;
  const room: Room = { id, name: name ?? `Room ${id}`, type: "none", color: roomColor(id, levelPalette(level)) };
  level.rooms[id] = room;
  return room;
}

/** Make sure room `id` exists on the level (e.g. painted with a typed-in id, or pasted from another level). */
export function ensureRoomId(level: Level, id: number): Room | null {
  if (id <= 0 || id > 255) return null;
  if (!level.rooms[id]) level.rooms[id] = { id, name: `Room ${id}`, type: "none", color: roomColor(id, levelPalette(level)) };
  return level.rooms[id];
}

// ── Geometry ───────────────────────────────────────────────────────────────────

export function inBounds(level: Level, x: number, z: number): boolean {
  return x >= 0 && z >= 0 && x < level.width && z < level.height;
}

export function cellIndex(level: Level, x: number, z: number): number {
  return z * level.width + x;
}

/** Cells covered by a brush of `size` centred on (cx, cz). Even sizes extend down/right. */
export function brushFootprint(cx: number, cz: number, size: number, shape: Brush["shape"]): CellRef[] {
  const out: CellRef[] = [];
  const lo = -Math.floor((size - 1) / 2);
  const hi = lo + size - 1;
  const r = size / 2;
  const centre = (lo + hi) / 2;
  for (let dz = lo; dz <= hi; dz++)
    for (let dx = lo; dx <= hi; dx++) {
      if (shape === "circle" && size > 2) {
        const ddx = dx - centre;
        const ddz = dz - centre;
        if (ddx * ddx + ddz * ddz > r * r) continue;
      }
      out.push({ x: cx + dx, z: cz + dz });
    }
  return out;
}

export function rectCells(a: CellRef, b: CellRef): CellRef[] {
  const out: CellRef[] = [];
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x);
  const z0 = Math.min(a.z, b.z), z1 = Math.max(a.z, b.z);
  for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) out.push({ x, z });
  return out;
}

/** Bresenham line, used to fill gaps between pointer samples during a drag. */
export function lineCells(a: CellRef, b: CellRef): CellRef[] {
  const out: CellRef[] = [];
  let x = a.x, z = a.z;
  const dx = Math.abs(b.x - a.x), dz = -Math.abs(b.z - a.z);
  const sx = a.x < b.x ? 1 : -1, sz = a.z < b.z ? 1 : -1;
  let err = dx + dz;
  for (;;) {
    out.push({ x, z });
    if (x === b.x && z === b.z) break;
    const e2 = 2 * err;
    if (e2 >= dz) { err += dz; x += sx; }
    if (e2 <= dx) { err += dx; z += sz; }
  }
  return out;
}

/** Facing that points from `a` towards `b` along the dominant axis (null if they're the same cell). */
export function facingBetween(a: CellRef, b: CellRef): Facing | null {
  const dx = b.x - a.x, dz = b.z - a.z;
  if (!dx && !dz) return null;
  if (Math.abs(dx) >= Math.abs(dz)) return dx > 0 ? 1 : 3;
  return dz > 0 ? 2 : 0;
}

/**
 * Write a two-node footprint onto an object: the start node is its own cell,
 * the end node is `to`. Edges (tripwires) run along the line between them;
 * areas fill the rectangle they span. Facing follows the start → end direction.
 */
export function applySpan(o: PlacedObject, footprint: "edge" | "area", start: CellRef, end: CellRef): void {
  o.x = start.x;
  o.z = start.z;
  o.to = { x: end.x, z: end.z };
  o.facing = facingBetween(start, end) ?? o.facing ?? 0;
  if (footprint === "area") o.area = rectCells(start, end).filter((c) => c.x !== start.x || c.z !== start.z);
  else delete o.area;
}

/** Even-odd point-in-polygon test. */
export function pointInPolygon(px: number, py: number, poly: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * Contiguous (4-way) cells sharing the start cell's solid flag and room id.
 * With `mask`, the fill can't leave cells whose mask byte is non-zero.
 */
export function floodCells(level: Level, start: CellRef, mask?: Uint8Array | null): CellRef[] {
  if (!inBounds(level, start.x, start.z)) return [];
  const { solid, roomId } = level.cells;
  const si = cellIndex(level, start.x, start.z);
  if (mask && !mask[si]) return [];
  const s = solid[si], r = roomId[si];
  const seen = new Uint8Array(level.width * level.height);
  const out: CellRef[] = [];
  const stack = [si];
  seen[si] = 1;
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % level.width, z = (i - x) / level.width;
    out.push({ x, z });
    const nbrs = [
      x > 0 ? i - 1 : -1,
      x < level.width - 1 ? i + 1 : -1,
      z > 0 ? i - level.width : -1,
      z < level.height - 1 ? i + level.width : -1,
    ];
    for (const n of nbrs) {
      if (n < 0 || seen[n] || solid[n] !== s || roomId[n] !== r || (mask && !mask[n])) continue;
      seen[n] = 1;
      stack.push(n);
    }
  }
  return out;
}

export function roomCells(level: Level, id: number): CellRef[] {
  const out: CellRef[] = [];
  const { roomId, solid } = level.cells;
  for (let i = 0; i < roomId.length; i++)
    if (roomId[i] === id && !solid[i]) out.push({ x: i % level.width, z: Math.floor(i / level.width) });
  return out;
}

// ── Cell patches ───────────────────────────────────────────────────────────────

export type LayerValues = Record<LayerKey, number[]>;

/** Before/after values for a set of cells — the unit of undo for cell edits. */
export interface CellPatch {
  idx: number[];
  before: LayerValues;
  after: LayerValues;
}

function emptyValues(): LayerValues {
  return { solid: [], roomId: [], floorH: [], ceilH: [], floorTile: [], wallTile: [], ceilTile: [], floorRot: [], wallRot: [], ceilRot: [], topTile: [], topRot: [], water: [], topH: [] };
}

/** What a brush would write to cell `i` at (x, z), or null to leave it untouched. `seed` picks "random" rotations. */
function brushResult(cells: CellLayers, i: number, x: number, z: number, brush: Brush, tileId: (layers: string[]) => number, seed: number): Partial<Record<LayerKey, number>> | null {
  const out: Partial<Record<LayerKey, number>> = {};
  // The top texture goes on every cell under the brush, solid or open, in every mode.
  if (brush.topTile?.enabled) out.topTile = brush.topTile.value === null ? TOP_NONE : topStackValue(tileId(brush.topTile.value));
  if (brush.topRot?.enabled) out.topRot = resolveRotation(brush.topRot.value, x, z, seed);
  if (brush.mode === "dig") { out.solid = 0; out.topH = 0; } // an open cell's top is at its ceiling: filled in again, the rock is automatic
  else if (brush.mode === "wall") { out.solid = 1; out.water = 0; } // rock holds no water: digging it out again finds it dry
  else if (cells.solid[i]) return Object.keys(out).length ? out : null; // floor brush: only the top on solid cells
  if (brush.room.enabled) out.roomId = brush.room.value;
  if (brush.mode !== "wall") {
    if (brush.floorH.enabled) out.floorH = brush.floorH.value;
    if (brush.ceilH.enabled) out.ceilH = brush.ceilH.value;
    if (brush.water?.enabled) out.water = cleanStartWater(brush.water.value);
    if (brush.floorTile.enabled) out.floorTile = tileId(brush.floorTile.value);
    if (brush.ceilTile.enabled) out.ceilTile = tileId(brush.ceilTile.value);
    if (brush.floorRot?.enabled) out.floorRot = resolveRotation(brush.floorRot.value, x, z, seed);
    if (brush.ceilRot?.enabled) out.ceilRot = resolveRotation(brush.ceilRot.value, x, z, seed);
  } else {
    if (brush.topH?.enabled) out.topH = topHeightByte(brush.topH.value);
    if (brush.wallTile.enabled) out.wallTile = tileId(brush.wallTile.value);
    if (brush.wallRot?.enabled) out.wallRot = resolveRotation(brush.wallRot.value, x, z, seed);
  }
  return out;
}

/** Write arbitrary per-cell values; returns the patch (or null if nothing changed). */
export function writeCells(
  level: Level,
  writes: { idx: number; values: Partial<Record<LayerKey, number>> }[],
): CellPatch | null {
  const c = level.cells;
  const patch: CellPatch = { idx: [], before: emptyValues(), after: emptyValues() };
  const seen = new Set<number>();
  for (const { idx, values } of writes) {
    if (seen.has(idx)) continue;
    let changed = false;
    for (const k of LAYER_KEYS) if (values[k] !== undefined && c[k][idx] !== values[k]) changed = true;
    if (!changed) continue;
    seen.add(idx);
    patch.idx.push(idx);
    for (const k of LAYER_KEYS) {
      patch.before[k].push(c[k][idx]);
      if (values[k] !== undefined) c[k][idx] = values[k]!;
      patch.after[k].push(c[k][idx]);
    }
  }
  return patch.idx.length ? patch : null;
}

/**
 * Apply a brush to the given cells (out-of-bounds cells are ignored).
 * `tiles` is the project's texture-stack table; new stacks are appended.
 * `seed` picks the "random" rotations (see randomQuarterTurn): the same seed gives the same turns,
 * so one stroke uses one seed.
 */
export function applyBrush(level: Level, cells: CellRef[], brush: Brush, tiles: string[][] = [], seed = 0): CellPatch | null {
  const tileId = (layers: string[]) => tileIndex(tiles, layers);
  const writes: { idx: number; values: Partial<Record<LayerKey, number>> }[] = [];
  const touched = new Set<number>();
  for (const { x, z } of cells) {
    if (!inBounds(level, x, z)) continue;
    const i = cellIndex(level, x, z);
    const values = brushResult(level.cells, i, x, z, brush, tileId, seed);
    if (values) {
      writes.push({ idx: i, values });
      touched.add(i);
    }
  }
  // Dig/floor brushes texture (and turn) the walls around what they touch.
  const wallRot = brush.wallRot?.enabled ? brush.wallRot.value : undefined;
  if (brush.mode !== "wall" && (brush.wallTile.enabled || wallRot !== undefined)) {
    const wallTile = brush.wallTile.enabled ? tileId(brush.wallTile.value) : undefined;
    for (const i of touched) {
      const x = i % level.width, z = (i - x) / level.width;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, nz = z + dz;
        if (!inBounds(level, nx, nz)) continue;
        const j = cellIndex(level, nx, nz);
        if (touched.has(j) || !level.cells.solid[j]) continue;
        const values: Partial<Record<LayerKey, number>> = {};
        if (wallTile !== undefined) values.wallTile = wallTile;
        if (wallRot !== undefined) values.wallRot = resolveRotation(wallRot, nx, nz, seed);
        writes.push({ idx: j, values });
      }
    }
  }
  return writeCells(level, writes);
}

export function applyCellPatch(level: Level, patch: CellPatch, direction: "undo" | "redo"): void {
  const src = direction === "undo" ? patch.before : patch.after;
  for (const k of LAYER_KEYS) {
    const arr = level.cells[k];
    const vals = src[k];
    for (let j = 0; j < patch.idx.length; j++) arr[patch.idx[j]] = vals[j];
  }
}

/** Fold `next` into `prev` so a whole drag stroke undoes as one step. */
export function mergeCellPatches(prev: CellPatch | null, next: CellPatch | null): CellPatch | null {
  if (!prev) return next;
  if (!next) return prev;
  const pos = new Map<number, number>();
  prev.idx.forEach((i, j) => pos.set(i, j));
  next.idx.forEach((i, j) => {
    const at = pos.get(i);
    if (at === undefined) {
      pos.set(i, prev.idx.length);
      prev.idx.push(i);
      for (const k of LAYER_KEYS) {
        prev.before[k].push(next.before[k][j]);
        prev.after[k].push(next.after[k][j]);
      }
    } else {
      for (const k of LAYER_KEYS) prev.after[k][at] = next.after[k][j];
    }
  });
  return prev;
}

// ── Clipboard ──────────────────────────────────────────────────────────────────

/** A rectangular chunk of cells (with a mask, so lasso shapes paste correctly) plus its objects. */
export interface Clipboard {
  width: number;
  height: number;
  mask: Uint8Array;
  values: Record<LayerKey, number[]>;
  /** Positions relative to the clip's top-left. */
  objects: PlacedObject[];
  /** Links whose both ends are inside the clip (ids refer to objects above). */
  links: Link[];
}

export function selectionBounds(cells: CellRef[]): { x0: number; z0: number; x1: number; z1: number } | null {
  if (!cells.length) return null;
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const { x, z } of cells) {
    x0 = Math.min(x0, x); z0 = Math.min(z0, z);
    x1 = Math.max(x1, x); z1 = Math.max(z1, z);
  }
  return { x0, z0, x1, z1 };
}

export function extractRegion(level: Level, cells: CellRef[]): Clipboard | null {
  const b = selectionBounds(cells.filter((c) => inBounds(level, c.x, c.z)));
  if (!b) return null;
  const width = b.x1 - b.x0 + 1, height = b.z1 - b.z0 + 1;
  const mask = new Uint8Array(width * height);
  const values = emptyValues();
  for (const k of LAYER_KEYS) values[k] = new Array(width * height).fill(0);
  const inSel = new Set<number>();
  for (const { x, z } of cells) {
    if (!inBounds(level, x, z)) continue;
    const li = (z - b.z0) * width + (x - b.x0);
    const gi = cellIndex(level, x, z);
    inSel.add(gi);
    mask[li] = 1;
    for (const k of LAYER_KEYS) values[k][li] = level.cells[k][gi];
  }
  const objects = level.objects
    .filter((o) => inSel.has(cellIndex(level, o.x, o.z)))
    .map((o) => relocateObject(o, -b.x0, -b.z0));
  const ids = new Set(objects.map((o) => o.id));
  const links = level.links.filter((l) => ids.has(l.from) && ids.has(l.to)).map((l) => ({ ...l }));
  return { width, height, mask, values, objects, links };
}

/** A deep copy of an object shifted by (dx, dz), its area and end node too. */
export function relocateObject(o: PlacedObject, dx: number, dz: number): PlacedObject {
  return {
    ...structuredClone(o),
    x: o.x + dx,
    z: o.z + dz,
    area: o.area?.map((c) => ({ x: c.x + dx, z: c.z + dz })),
    to: o.to ? { x: o.to.x + dx, z: o.to.z + dz } : undefined,
  };
}

/** Cells (in level space) a clip would cover at (ox, oz). */
export function clipCells(clip: Clipboard, ox: number, oz: number): CellRef[] {
  const out: CellRef[] = [];
  for (let z = 0; z < clip.height; z++)
    for (let x = 0; x < clip.width; x++) if (clip.mask[z * clip.width + x]) out.push({ x: ox + x, z: oz + z });
  return out;
}

/**
 * Paste a clip with its top-left at (ox, oz). Cell writes are returned as a
 * patch; new objects/links (fresh ids, single playerStart dropped) are
 * returned for the caller to add, since object edits are snapshot-undone.
 */
export function pasteRegion(
  level: Level,
  clip: Clipboard,
  ox: number,
  oz: number,
): { cells: CellPatch | null; objects: PlacedObject[]; links: Link[] } {
  const writes: { idx: number; values: Partial<Record<LayerKey, number>> }[] = [];
  for (let z = 0; z < clip.height; z++)
    for (let x = 0; x < clip.width; x++) {
      const li = z * clip.width + x;
      if (!clip.mask[li] || !inBounds(level, ox + x, oz + z)) continue;
      const values: Partial<Record<LayerKey, number>> = {};
      for (const k of LAYER_KEYS) values[k] = clip.values[k][li];
      writes.push({ idx: cellIndex(level, ox + x, oz + z), values });
    }
  const idMap = new Map<string, string>();
  const objects = clip.objects
    .filter((o) => o.kind !== "playerStart" && inBounds(level, ox + o.x, oz + o.z))
    .map((o) => {
      const moved = relocateObject(o, ox, oz);
      moved.id = newId("obj");
      idMap.set(o.id, moved.id);
      return moved;
    });
  const links = clip.links
    .filter((l) => idMap.has(l.from) && idMap.has(l.to))
    .map((l) => ({ ...l, id: newId("link"), from: idMap.get(l.from)!, to: idMap.get(l.to)! }));
  return { cells: writeCells(level, writes), objects, links };
}

/** Objects/links with any cell inside `cells` are removed (used by cut / fill). */
export function objectsOutside(level: Level, cells: CellRef[]): { objects: PlacedObject[]; links: Link[] } {
  const sel = new Set(cells.map((c) => cellIndex(level, c.x, c.z)));
  const objects = level.objects.filter((o) => !sel.has(cellIndex(level, o.x, o.z)));
  const ids = new Set(objects.map((o) => o.id));
  return { objects, links: level.links.filter((l) => ids.has(l.from) && ids.has(l.to)) };
}

export function fillSolid(level: Level, cells: CellRef[]): CellPatch | null {
  return writeCells(
    level,
    cells
      .filter((c) => inBounds(level, c.x, c.z))
      .map((c) => ({ idx: cellIndex(level, c.x, c.z), values: { solid: 1, roomId: 0, floorH: 0, ceilH: 0, water: 0, topH: 0 } })),
  );
}

/** What "use this sprite (or scale) on matching objects" matches on: the object's type, or its `name` prop. */
export type SpriteMatch = "type" | "name";

/**
 * An object's "type" for sprite matching: a trap's trap type (door, lever…), stairs' direction,
 * or the `type` prop (furniture, monster, loot). Empty if it has none.
 */
export function spriteTypeOf(o: PlacedObject): string {
  if (o.kind === "trap") return o.trapType ?? "";
  if (o.kind === "stairs") return typeof o.props.direction === "string" ? o.props.direction : "down";
  return typeof o.props.type === "string" ? o.props.type.trim() : "";
}

/**
 * Other objects on `level` of the same kind (and trap type) as `src` whose type (spriteTypeOf),
 * or trimmed non-empty `name` prop, equals src's. Used to copy src's sprites or scale onto all of them.
 */
export function objectsMatching(level: Level, src: PlacedObject, by: SpriteMatch): PlacedObject[] {
  const key = (o: PlacedObject) => (by === "type" ? spriteTypeOf(o) : typeof o.props.name === "string" ? o.props.name.trim() : "");
  const want = key(src);
  if (!want) return [];
  return level.objects.filter((o) => o.id !== src.id && o.kind === src.kind && o.trapType === src.trapType && key(o) === want);
}
