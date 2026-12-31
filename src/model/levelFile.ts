/**
 * Level export and import: one level per file, carrying the item definitions and texture stacks it
 * uses so it can be dropped into another project. Pure (no DOM, no store).
 *
 * Files are untrusted input: everything is validated, nothing is executed, and dictionaries keyed
 * by user text (item ids, level ids and names) are Maps (or built with Object.fromEntries).
 */
import { normaliseMaxStep } from "./maxStep";
import { musicOf, normaliseLevelMusic, normaliseMusicPick, type MusicPick } from "./music";
import { normaliseRain } from "./rain";
import type { CellLayers, ItemDef, Level, LevelDefaultTextures, Link, PlacedObject, Project, Room } from "./types";
import { LEVEL_FILE_VERSION, LINK_ACTIONS, LINK_EVENTS, ROOM_TYPES } from "./types";
import { decodeCells, dropRemovedTraps, encodeCells, migrateLinkEvents, legacyIllusionBlocks, legacyIllusionReveal, legacyMagicalTraps, legacyTrapScale, migrateObjects, type SerializedLevel } from "./serialize";
import { normaliseItem } from "./items";
import { MAX_SOUNDS, normaliseSounds, renameObjectSounds, soundUses, withSound, type SoundDef } from "./sound";
import { isLevelDepth, newId, normaliseBackground, normaliseDefaultTextures } from "./ops";
import { clampAmbient } from "./lights";
import { normalisePalette } from "../palette";
import { normaliseFluidLooks } from "./fluids";
import { normaliseLevelGraph } from "./roomGraph";
import { TOP_NONE } from "./cellTops";
import { levelSky, MAX_SKIES, normaliseSkies, normaliseSkyWalls, sameSky, type SkyDef } from "./sky";
import { DROPPED_FURNITURE_PARAMS, getTrapType, paramsFor, type LevelCellValue, type ParamSchema } from "../traps/registry";

const OBJECT_KINDS = ["playerStart", "stairs", "decoration", "monster", "npc", "loot", "trap", "item"] as const;
/** The cell layers that index texture stacks. In topTile, TOP_NONE (255) means None, not a stack. */
const TILE_LAYERS = ["floorTile", "wallTile", "ceilTile", "topTile"] as const;
/** Cell tile layers are bytes, so a project holds at most 255 texture stacks. */
export const MAX_TILE_STACKS = 254; // 255 is TOP_NONE in topTile
const MAX_LEVEL_SIDE = 512;

/** The file as JSON. Cell layers are base64 and the tile layers index into `tiles` (0 = default). */
export interface SerializedLevelFile {
  format: "Roguelike-level";
  levelFileVersion: number;
  level: SerializedLevel;
  /** Only the texture stacks the level's cell layers use, in first-use order. */
  tiles: string[][];
  /** Only the item definitions the level references. */
  items: ItemDef[];
  /** Level id to level name in the source project, for every destination's level. */
  levelNames: Record<string, string>;
  /** The level's sky with its images (`level.skyId` is its id). Absent when it shows none. */
  sky?: SkyDef;
  /** The sounds its objects play, of those the project has. Absent when none. */
  sounds?: SoundDef[];
}

/** A parsed level file: the level's tile layers index into `tiles` (1-based, 0 = default). */
export interface LevelFile {
  level: Level;
  tiles: string[][];
  items: ItemDef[];
  levelNames: Map<string, string>;
  /** The level's sky; `level.skyId` is its id. */
  sky?: SkyDef;
  /** The sounds its objects play. */
  sounds?: SoundDef[];
}

const normName = (s: string) => s.trim().toLowerCase();

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function asLevelCell(v: unknown): LevelCellValue | null {
  return isRecord(v) && typeof v.levelId === "string" && typeof v.x === "number" && Number.isFinite(v.x) && typeof v.z === "number" && Number.isFinite(v.z)
    ? { levelId: v.levelId, x: v.x, z: v.z }
    : null;
}

/** Everything an object's props reference, found through the registry's param schemas. */
function referencesOf(o: PlacedObject): { items: string[]; cells: { key: string; value: unknown }[] } {
  const items: string[] = [];
  const cells: { key: string; value: unknown }[] = [];
  const walk = (params: readonly ParamSchema[], props: Record<string, unknown>) => {
    for (const p of params) {
      if (!Object.prototype.hasOwnProperty.call(props, p.key)) continue;
      const v = props[p.key];
      if (p.type === "item" && typeof v === "string" && v) items.push(v);
      else if (p.type === "itemList" && Array.isArray(v)) {
        for (const x of v) if (typeof x === "string" && x) items.push(x);
      } else if (p.type === "levelCell" && v !== null && v !== undefined) cells.push({ key: p.key, value: v });
      else if (p.type === "furniture" && isRecord(v)) walk(DROPPED_FURNITURE_PARAMS, v); // a falling block's dropped furniture (its drops)
    }
  };
  walk(paramsFor(o.kind, o.trapType), o.props);
  return { items, cells };
}

/** Catalogue item ids a level references (first-use order, no duplicates). */
export function referencedItemIds(level: Pick<Level, "objects">): string[] {
  const seen = new Set<string>();
  for (const o of level.objects) for (const id of referencesOf(o).items) seen.add(id);
  return [...seen];
}

/** Those of `sounds` that the level's objects play. */
function soundsOf(level: Level, sounds: readonly SoundDef[] | undefined): SoundDef[] {
  const used = new Set(soundUses({ levels: [level] }));
  return (sounds ?? []).filter((s) => used.has(s.name));
}

/** Build the file for one level of a project. */
export function exportLevelFile(project: Project, levelId: string): LevelFile {
  const level = project.levels.find((l) => l.id === levelId);
  if (!level) throw new Error("No such level");

  // Texture stacks, renumbered in first-use order.
  const tiles: string[][] = [];
  const renumber = new Map<number, number>();
  const cells = { ...level.cells } as CellLayers;
  for (const k of TILE_LAYERS) {
    const src = level.cells[k];
    const out = new Uint8Array(src.length);
    for (let i = 0; i < src.length; i++) {
      const v = src[i];
      if (!v) continue;
      if (k === "topTile" && v === TOP_NONE) { out[i] = TOP_NONE; continue; }
      const stack = project.tiles[v - 1];
      if (!stack) continue; // a dangling index falls back to the default
      let n = renumber.get(v);
      if (n === undefined) {
        tiles.push([...stack]);
        n = tiles.length;
        renumber.set(v, n);
      }
      out[i] = n;
    }
    cells[k] = out;
  }

  const wanted = new Set(referencedItemIds(level));
  // A potion's empty bottle (use.empty) travels with it, so drinking or throwing it on import leaves its bottle.
  for (const it of project.items) {
    const empty = wanted.has(it.id) ? it.use?.empty : undefined;
    if (empty) wanted.add(empty);
  }
  const items = project.items.filter((it) => wanted.has(it.id)).map((it) => structuredClone(it));

  const levelNames = new Map<string, string>();
  for (const o of level.objects)
    for (const c of referencesOf(o).cells) {
      const dest = asLevelCell(c.value);
      const target = dest && project.levels.find((l) => l.id === dest.levelId);
      if (dest && target) levelNames.set(dest.levelId, target.name);
    }

  const { cells: _cells, skyId: _skyId, ...rest } = level;
  void _cells;
  void _skyId;
  const sky = levelSky(project.skies, level);
  const sounds = soundsOf(level, project.sounds);
  return {
    level: { ...structuredClone(rest), ...(sky ? { skyId: sky.id } : {}), cells }, tiles, items, levelNames,
    ...(sky ? { sky: structuredClone(sky) } : {}), ...(sounds.length ? { sounds } : {}),
  };
}

export function serializeLevelFile(file: LevelFile): SerializedLevelFile {
  const { cells, ...rest } = file.level;
  return {
    format: "Roguelike-level",
    levelFileVersion: LEVEL_FILE_VERSION,
    level: { ...rest, cells: encodeCells(cells) },
    tiles: file.tiles,
    items: file.items,
    levelNames: Object.fromEntries(file.levelNames),
    ...(file.sky ? { sky: file.sky } : {}),
    ...(file.sounds ? { sounds: file.sounds } : {}),
  };
}

export const levelFileToJson = (file: LevelFile): string => JSON.stringify(serializeLevelFile(file));

function fail(msg: string): never {
  throw new Error(`Not a valid level file: ${msg}`);
}

/** A whole-number cell inside the level (objects and their area/end cells index cells as z * width + x). */
const cellRef = (v: unknown, what: string, width: number, height: number): { x: number; z: number } => {
  if (!isRecord(v) || typeof v.x !== "number" || typeof v.z !== "number" || !Number.isInteger(v.x) || !Number.isInteger(v.z)) fail(`${what} is not a cell`);
  if (v.x < 0 || v.z < 0 || v.x >= width || v.z >= height) fail(`${what} is outside the level (${v.x}, ${v.z})`);
  return { x: v.x, z: v.z };
};

function parseObject(raw: unknown, i: number, width: number, height: number): PlacedObject {
  if (!isRecord(raw)) fail(`object ${i + 1} is not an object`);
  if (typeof raw.id !== "string" || !raw.id) fail(`object ${i + 1} has no id`);
  if (typeof raw.kind !== "string" || !(OBJECT_KINDS as readonly string[]).includes(raw.kind)) fail(`object ${i + 1} has an unknown kind`);
  const { x, z } = cellRef(raw, `object ${i + 1}`, width, height);
  if (raw.props !== undefined && !isRecord(raw.props)) fail(`object ${i + 1} has invalid props`);
  const o: PlacedObject = { ...(structuredClone(raw) as unknown as PlacedObject), x, z, props: structuredClone((raw.props ?? {}) as Record<string, unknown>) };
  if (o.facing !== undefined && ![0, 1, 2, 3].includes(o.facing)) delete o.facing;
  if (raw.area !== undefined) {
    if (!Array.isArray(raw.area)) fail(`object ${i + 1} has an invalid area`);
    o.area = raw.area.map((c) => cellRef(c, `an area cell of object ${i + 1}`, width, height));
  }
  if (raw.to !== undefined) o.to = cellRef(raw.to, `the end node of object ${i + 1}`, width, height);
  return o;
}

/** Validate and decode a parsed JSON value. Throws an Error with a readable message. */
export function parseLevelFile(data: unknown): LevelFile {
  if (isRecord(data) && data.format === "Roguelike-level-zip") throw new Error("This JSON is part of a level zip: import the zip itself, which has its sounds and sky");
  if (!isRecord(data) || data.format !== "Roguelike-level")
    throw new Error("Not a Roguelike level file (a project file can't be imported as a level)");
  const ver = data.levelFileVersion;
  if (typeof ver !== "number" || !Number.isInteger(ver) || ver < 1) fail("missing or invalid levelFileVersion");
  if (ver > LEVEL_FILE_VERSION) throw new Error(`Level file version ${ver} is newer than this editor supports (${LEVEL_FILE_VERSION})`);

  const l = data.level;
  if (!isRecord(l)) fail("no level");
  if (typeof l.id !== "string" || !l.id) fail("the level has no id");
  if (typeof l.name !== "string" || !l.name.trim()) fail("the level has no name");
  if (l.defaultTextures !== undefined && (!isRecord(l.defaultTextures) || Array.isArray(l.defaultTextures))) fail("the level's defaultTextures is not an object");
  const defaultTextures = normaliseDefaultTextures(l.defaultTextures);
  const background = normaliseBackground(l.background);
  const ambientLight = clampAmbient(l.ambientLight);
  // The level's colour palette: cleaned, or dropped when invalid (the level then uses VGA 16).
  const palette = normalisePalette(l.palette);
  // Fluid look overrides: cleaned, or dropped when nothing valid is left.
  const fluidLooks = normaliseFluidLooks(l.fluidLooks);
  const { width, height } = l;
  for (const [k, v] of [["width", width], ["height", height]] as const)
    if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > MAX_LEVEL_SIDE) fail(`the level ${k} must be a whole number from 1 to ${MAX_LEVEL_SIDE}`);
  if (!isRecord(l.cells)) fail("the level has no cell data");
  const enc: Partial<Record<keyof CellLayers, string>> = {};
  for (const [k, v] of Object.entries(l.cells)) {
    if (typeof v !== "string") fail(`cell layer ${k} is not a string`);
    if (k === "solid" || k === "roomId" || k === "floorH" || k === "ceilH" || k === "floorTile" || k === "wallTile" || k === "ceilTile" || k === "floorRot" || k === "wallRot" || k === "ceilRot" || k === "topTile" || k === "topRot" || k === "water" || k === "topH") enc[k] = v;
  }
  let cells: CellLayers;
  try {
    cells = decodeCells(enc, width as number, height as number, l.name);
  } catch (e) {
    throw new Error(`Not a valid level file: ${(e as Error).message.replace(/^Level /, "level ")}`);
  }

  if (!Array.isArray(data.tiles)) fail("tiles is not a list");
  if (data.tiles.length > MAX_TILE_STACKS) fail("too many texture stacks");
  const tiles = data.tiles.map((s): string[] => {
    if (!Array.isArray(s)) fail("a texture stack is not a list");
    return s.filter((n): n is string => typeof n === "string" && n !== "");
  });
  for (const k of TILE_LAYERS) {
    const max = cells[k].reduce((m, v) => (k === "topTile" && v === TOP_NONE ? m : Math.max(m, v)), 0);
    if (max > tiles.length) fail(`${k} uses texture ${max} but the file has ${tiles.length}`);
  }

  if (!Array.isArray(data.items)) fail("items is not a list");
  const items = new Map<string, ItemDef>();
  for (const raw of data.items) {
    if (!isRecord(raw)) fail("an item is not an object");
    const it = normaliseItem(raw as Partial<ItemDef>);
    if (!items.has(it.id)) items.set(it.id, it);
  }

  if (!Array.isArray(l.objects)) fail("the level's objects is not a list");
  const parsed = migrateObjects(l.objects.map((raw, i) => parseObject(raw, i, width as number, height as number)));
  // Before level file 3 a billboard trap with no scale drew at 0.6 (the default is now 1).
  const scaled = ver < 3 ? legacyTrapScale(parsed) : parsed;
  // Before level file 4 an illusory wall was always walkable: pin it.
  const pinned = ver < 4 ? legacyIllusionBlocks(scaled) : scaled;
  // Before level file 6 an illusory wall had Hidden, Display as, Rotate and an object Sprite: drop them.
  const revealed = ver < 6 ? legacyIllusionReveal(pinned) : pinned;
  // Before level file 7 traps had no Magical setting: write each type's default.
  const magical = ver < 7 ? legacyMagicalTraps(revealed) : revealed;

  const parsedLinks: Link[] = [];
  if (l.links !== undefined) {
    if (!Array.isArray(l.links)) fail("the level's links is not a list");
    for (const k of l.links) {
      if (!isRecord(k) || typeof k.id !== "string" || typeof k.from !== "string" || typeof k.to !== "string" || !(LINK_ACTIONS as readonly unknown[]).includes(k.action)
        || (k.event !== undefined && !(LINK_EVENTS as readonly unknown[]).includes(k.event)))
        fail("a link is invalid");
      parsedLinks.push({ id: k.id, from: k.from, to: k.to, action: k.action as Link["action"], ...(k.event !== undefined ? { event: k.event as Link["event"] } : {}) });
    }
  }
  // A removed trap type (the old Release hidden monster) goes, with its links.
  // Per-link trigger events: an old trigger's Event moves onto its links (unversioned).
  const { objects, links } = migrateLinkEvents(dropRemovedTraps({ objects: magical, links: parsedLinks }));

  const rooms: Record<number, Room> = {};
  if (l.rooms !== undefined) {
    if (!isRecord(l.rooms)) fail("the level's rooms is not an object");
    for (const [k, r] of Object.entries(l.rooms)) {
      const id = Number(k);
      if (!/^\d+$/.test(k) || id < 1 || id > 255 || !isRecord(r)) fail(`room ${k} is invalid`);
      rooms[id] = {
        id,
        name: typeof r.name === "string" ? r.name : `Room ${id}`,
        type: (ROOM_TYPES as readonly unknown[]).includes(r.type) ? (r.type as Room["type"]) : "none",
        color: typeof r.color === "string" ? r.color : "#888888",
        ...(typeof r.description === "string" ? { description: r.description } : {}),
        ...(musicOf(r.music) ? { music: musicOf(r.music) } : {}),
      };
    }
  }

  // The generated room graph (optional, unversioned): cleaned, pruned to the file's rooms, dropped when nothing valid is left.
  const graph = normaliseLevelGraph(l.graph, new Set(Object.keys(rooms).map(Number)));

  const levelNames = new Map<string, string>();
  if (data.levelNames !== undefined) {
    if (!isRecord(data.levelNames)) fail("levelNames is not an object");
    for (const [k, v] of Object.entries(data.levelNames)) if (typeof v === "string") levelNames.set(k, v);
  }

  // The level's sky travels in the file: kept only when the level names it.
  const fileSky = normaliseSkies([data.sky])?.[0];
  const sky = fileSky && fileSky.id === l.skyId ? fileSky : undefined;
  const skyWalls = normaliseSkyWalls(l.skyWalls);

  const level: Level = {
    id: l.id,
    name: l.name.trim(),
    width: width as number,
    height: height as number,
    cells,
    rooms,
    objects,
    links,
    ...(isLevelDepth(l.depth) ? { depth: l.depth } : {}),
    ...(defaultTextures ? { defaultTextures } : {}),
    ...(background ? { background } : {}),
    ...(ambientLight !== undefined ? { ambientLight } : {}),
    ...(palette ? { palette } : {}),
    ...(fluidLooks ? { fluidLooks } : {}),
    ...(graph ? { graph } : {}),
    ...(sky ? { skyId: sky.id } : {}),
    ...(skyWalls ? { skyWalls } : {}),
    ...(l.hideOuterWalls === true ? { hideOuterWalls: true as const } : {}),
    ...(normaliseRain(l.rain) ? { rain: normaliseRain(l.rain) } : {}),
    ...(normaliseMaxStep(l.maxStep) !== undefined ? { maxStep: normaliseMaxStep(l.maxStep) } : {}),
    // Checked against the project's pieces on import: the file doesn't carry them.
    ...(l.music === null || typeof l.music === "string" ? { music: l.music } : {}),
    ...(l.musicPick && typeof l.musicPick === "object" ? { musicPick: l.musicPick as MusicPick } : {}),
  };
  const sounds = soundsOf(level, normaliseSounds(data.sounds));
  return { level, tiles, items: [...items.values()], levelNames, ...(sky ? { sky } : {}), ...(sounds.length ? { sounds } : {}) };
}

export function levelFileFromJson(json: string): LevelFile {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error("Not a Roguelike level file (it isn't valid JSON)");
  }
  return parseLevelFile(data);
}

// ── Import planning ───────────────────────────────────────────────────────────────

export interface ClearedDestination {
  label: string;
  x: number;
  z: number;
  /** The destination level's name in the source project (or its id when the file doesn't say). */
  destination: string;
}

export interface LevelImportPlan {
  /** The existing level (same name, case-insensitive and trimmed) the import replaces, or null. */
  target: Level | null;
  /** The id the imported level ends up with: the target's, or a fresh one. */
  finalId: string;
  /** File tile index (1-based; slot 0 = default) to project tile index. */
  tileMap: number[];
  tilesToAppend: string[][];
  itemsToAdd: ItemDef[];
  /** Ids of items the file defines differently from the project, where the project's version is kept. */
  itemsKeptYours: string[];
  /** File level id to the project level id it resolves to (null = cleared). */
  destinations: Map<string, string | null>;
  cleared: ClearedDestination[];
  /** The level's default textures that will be applied (names the project lacks are dropped when known textures were given). */
  defaultTextures?: LevelDefaultTextures;
  /** Default textures dropped because the project has no such texture, as "surface: name". */
  droppedDefaultTextures: string[];
  /** The project sky the level will show: one it already has with the same images, or skyToAdd. Absent = none. */
  skyId?: string;
  /** The file's sky, when the project has no sky with the same images (under a fresh id when its own is taken). */
  skyToAdd?: SkyDef;
  /** The file has a sky but the project is full: the level comes without it. */
  skyDropped: boolean;
  /** The project's sounds with the level's added. Absent when it brings none that the project lacks. */
  sounds?: SoundDef[];
  /** How many of the level's sounds are added. */
  soundsAdded: number;
  /** The file's name of a sound to its name in the project, where another sound had it. */
  soundNames: Map<string, string>;
  /** Sounds left out, as the project is full. */
  soundsDropped: string[];
  /** The imported level has a player start and another level already has one. */
  playerStartConflict: boolean;
  /** Overwriting removes the project's only player start (the replaced level had it, the imported one doesn't). */
  losesPlayerStart: boolean;
  summary: {
    old: { width: number; height: number; objects: number } | null;
    new: { width: number; height: number; objects: number };
  };
}

export type PlayerStartChoice = "keepExisting" | "keepImported";

const hasStart = (l: Pick<Level, "objects">) => l.objects.some((o) => o.kind === "playerStart");

/** Pure: which level's player start survives, as the levels that lose theirs. */
export function resolvePlayerStart(
  importedHasStart: boolean,
  otherLevelsWithStart: readonly string[],
  choice: PlayerStartChoice | undefined,
): { removeImported: boolean; removeFrom: string[] } {
  if (!importedHasStart || otherLevelsWithStart.length === 0) return { removeImported: false, removeFrom: [] };
  if (choice === undefined) throw new Error("Choose which player start to keep");
  return choice === "keepExisting" ? { removeImported: true, removeFrom: [] } : { removeImported: false, removeFrom: [...otherLevelsWithStart] };
}

const itemKey = (it: ItemDef) => JSON.stringify(normaliseItem(it));

export function findLevelByName(project: Project, name: string): Level | null {
  const n = normName(name);
  return project.levels.find((l) => normName(l.name) === n) ?? null;
}

/** Work out what an import would do, without changing the project. */
export function planLevelImport(project: Project, file: LevelFile, knownTextures?: ReadonlySet<string>): LevelImportPlan {
  const target = findLevelByName(project, file.level.name);
  const finalId = target ? target.id : newId("lvl");

  // Default textures: keep the ones the project has (all of them when the caller can't say).
  const keptDefaults: [string, string | null][] = [];
  const droppedDefaultTextures: string[] = [];
  for (const [surface, tex] of Object.entries(file.level.defaultTextures ?? {})) {
    if (tex === null) keptDefaults.push([surface, null]); // a None top default needs no texture
    else if (tex === undefined) continue;
    else if (knownTextures && !knownTextures.has(tex)) droppedDefaultTextures.push(`${surface.replace("Tile", "")}: ${tex}`);
    else keptDefaults.push([surface, tex]);
  }
  const defaultTextures = normaliseDefaultTextures(Object.fromEntries(keptDefaults));

  // Textures: reuse an identical stack or append (once).
  const tileMap: number[] = [0];
  const tilesToAppend: string[][] = [];
  file.tiles.forEach((stack) => {
    const same = (s: string[]) => s.length === stack.length && s.every((n, i) => n === stack[i]);
    let idx = project.tiles.findIndex(same);
    if (idx >= 0) tileMap.push(idx + 1);
    else {
      const j = tilesToAppend.findIndex(same);
      if (j >= 0) tileMap.push(project.tiles.length + j + 1);
      else {
        tilesToAppend.push([...stack]);
        idx = project.tiles.length + tilesToAppend.length - 1;
        tileMap.push(idx + 1);
      }
    }
  });
  if (project.tiles.length + tilesToAppend.length > MAX_TILE_STACKS)
    throw new Error(`Can't import: the project would need more than ${MAX_TILE_STACKS} texture stacks`);

  // Items.
  const have = new Map(project.items.map((it) => [it.id, it]));
  const itemsToAdd: ItemDef[] = [];
  const itemsKeptYours: string[] = [];
  for (const it of file.items) {
    const mine = have.get(it.id);
    if (!mine) itemsToAdd.push(structuredClone(it));
    else if (itemKey(mine) !== itemKey(it)) itemsKeptYours.push(it.id);
  }

  // Destinations.
  const destinations = new Map<string, string | null>();
  const resolve = (levelId: string): string | null => {
    if (levelId === file.level.id) return finalId;
    if (project.levels.some((l) => l.id === levelId)) return levelId;
    const name = file.levelNames.get(levelId);
    const byName = name === undefined ? null : findLevelByName(project, name);
    return byName ? byName.id : null;
  };
  const cleared: ClearedDestination[] = [];
  for (const o of file.level.objects)
    for (const c of referencesOf(o).cells) {
      const dest = asLevelCell(c.value);
      let to: string | null = null;
      if (dest) {
        if (!destinations.has(dest.levelId)) destinations.set(dest.levelId, resolve(dest.levelId));
        to = destinations.get(dest.levelId) ?? null;
      }
      if (to === null)
        cleared.push({
          label: o.kind === "trap" ? (getTrapType(o.trapType)?.label ?? "Trap") : o.kind === "playerStart" ? "Player start" : o.kind[0].toUpperCase() + o.kind.slice(1),
          x: o.x,
          z: o.z,
          destination: (dest && file.levelNames.get(dest.levelId)) || dest?.levelId || "an invalid destination",
        });
    }

  // The sky: reuse one with the same images, else bring it along when there is room.
  const skies = project.skies ?? [];
  const mySky = file.sky && skies.find((s) => sameSky(s, file.sky!));
  const skyDropped = !!file.sky && !mySky && skies.length >= MAX_SKIES;
  const skyToAdd = file.sky && !mySky && !skyDropped
    ? { ...structuredClone(file.sky), id: skies.some((s) => s.id === file.sky!.id) ? newId("sky") : file.sky.id }
    : undefined;
  const skyId = mySky?.id ?? skyToAdd?.id;

  // The sounds: the same file is reused, another one under a taken name gets a number.
  let sounds = project.sounds ?? [];
  const soundNames = new Map<string, string>();
  const soundsDropped: string[] = [];
  for (const s of file.sounds ?? []) {
    const put = withSound(sounds, s, false);
    if (put.sounds.length > MAX_SOUNDS) { soundsDropped.push(s.name); continue; }
    sounds = put.sounds;
    if (put.name !== s.name) soundNames.set(s.name, put.name);
  }
  const soundsAdded = sounds.length - (project.sounds?.length ?? 0);

  const others = project.levels.filter((l) => l !== target && hasStart(l));
  return {
    target,
    finalId,
    tileMap,
    tilesToAppend,
    itemsToAdd,
    itemsKeptYours,
    destinations,
    cleared,
    ...(defaultTextures ? { defaultTextures } : {}),
    droppedDefaultTextures,
    ...(skyId ? { skyId } : {}),
    ...(skyToAdd ? { skyToAdd } : {}),
    skyDropped,
    ...(soundsAdded ? { sounds } : {}),
    soundsAdded,
    soundNames,
    soundsDropped,
    playerStartConflict: hasStart(file.level) && others.length > 0,
    losesPlayerStart: !!target && hasStart(target) && !hasStart(file.level) && others.length === 0,
    summary: {
      old: target ? { width: target.width, height: target.height, objects: target.objects.length } : null,
      new: { width: file.level.width, height: file.level.height, objects: file.level.objects.length },
    },
  };
}

const MAX_LISTED = 8;

/** "a, b and N more" with at most MAX_LISTED entries shown. */
function listShort(parts: string[]): string {
  return parts.length <= MAX_LISTED ? parts.join("; ") : `${parts.slice(0, MAX_LISTED).join("; ")}; and ${parts.length - MAX_LISTED} more`;
}

const SKY_DROPPED = `the project already has ${MAX_SKIES} skies, so the level comes without its sky`;

export function clearedText(plan: Pick<LevelImportPlan, "cleared">): string {
  return listShort(plan.cleared.map((c) => `${c.label} at (${c.x},${c.z}) to ${c.destination}`));
}

/** The confirm() text for an import that overwrites a level. */
export function overwriteConfirmText(plan: LevelImportPlan, name: string): string {
  const o = plan.summary.old;
  const n = plan.summary.new;
  const lines = [`Replace the level "${plan.target?.name ?? name}" with the imported one?`];
  if (o) lines.push(`Size: ${o.width}x${o.height} becomes ${n.width}x${n.height}. Objects: ${o.objects} becomes ${n.objects}.`);
  if (plan.itemsToAdd.length || plan.tilesToAppend.length)
    lines.push(`Adds ${plan.itemsToAdd.length} item(s) and ${plan.tilesToAppend.length} texture stack(s) to the project.`);
  if (plan.cleared.length) lines.push(`${plan.cleared.length} destination(s) will be cleared: ${clearedText(plan)}.`);
  if (plan.droppedDefaultTextures.length) lines.push(`Default textures this project lacks fall back to the pack default: ${listShort(plan.droppedDefaultTextures)}.`);
  if (plan.skyToAdd) lines.push(`Adds the sky "${plan.skyToAdd.name}" to the project.`);
  if (plan.skyDropped) lines.push(`${SKY_DROPPED[0].toUpperCase()}${SKY_DROPPED.slice(1)}.`);
  if (plan.soundsAdded) lines.push(`Adds ${plan.soundsAdded} sound(s) to the project.`);
  if (plan.soundsDropped.length) lines.push(`The project already has ${MAX_SOUNDS} sounds, so these are left out: ${listShort(plan.soundsDropped)}.`);
  if (plan.losesPlayerStart) lines.push("The replaced level has the project's only player start and the imported one has none: the project will have no player start.");
  lines.push("Overwriting can't be undone (it clears this level's undo history).");
  return lines.join("\n\n");
}

/** A one-line result for the status bar. */
export function importStatusText(plan: LevelImportPlan, name: string): string {
  const parts = [`${plan.target ? "Replaced" : "Imported"} level "${name}"`];
  if (plan.itemsToAdd.length) parts.push(`${plan.itemsToAdd.length} item(s) added`);
  if (plan.tilesToAppend.length) parts.push(`${plan.tilesToAppend.length} texture stack(s) added`);
  if (plan.itemsKeptYours.length) parts.push(`kept your version of ${plan.itemsKeptYours.length} item(s)`);
  if (plan.cleared.length) parts.push(`warning: cleared ${plan.cleared.length} destination(s): ${clearedText(plan)}`);
  if (plan.droppedDefaultTextures.length) parts.push(`warning: missing default textures use the pack default: ${listShort(plan.droppedDefaultTextures)}`);
  if (plan.skyToAdd) parts.push(`sky "${plan.skyToAdd.name}" added`);
  if (plan.skyDropped) parts.push(`warning: ${SKY_DROPPED}`);
  if (plan.soundsAdded) parts.push(`${plan.soundsAdded} sound(s) added${plan.soundNames.size ? `, ${plan.soundNames.size} under a new name` : ""}`);
  if (plan.soundsDropped.length) parts.push(`warning: the project already has ${MAX_SOUNDS} sounds, so ${plan.soundsDropped.length} were left out`);
  return parts.join(", ");
}

/** The ids of other levels (not the one an import would replace) that have a player start. */
export function otherStartLevelIds(project: Project, plan: Pick<LevelImportPlan, "target">): string[] {
  return project.levels.filter((l) => l !== plan.target && hasStart(l)).map((l) => l.id);
}

// ── Applying ──────────────────────────────────────────────────────────────────────

/** The level with new object and link ids (links and links' ends follow). */
function withFreshIds(l: Level): Level {
  const ids = new Map<string, string>();
  for (const o of l.objects) ids.set(o.id, newId(o.id.split("_")[0] || "obj"));
  return {
    ...l,
    objects: l.objects.map((o) => ({ ...o, id: ids.get(o.id)! })),
    links: l.links.map((k) => ({ ...k, id: newId("link"), from: ids.get(k.from) ?? k.from, to: ids.get(k.to) ?? k.to })),
  };
}

const withoutStarts = (l: Level): Level => {
  const gone = new Set(l.objects.filter((o) => o.kind === "playerStart").map((o) => o.id));
  return { ...l, objects: l.objects.filter((o) => !gone.has(o.id)), links: l.links.filter((k) => !gone.has(k.from) && !gone.has(k.to)) };
};

export interface ImportOutcome {
  project: Project;
  level: Level;
  /** Ids of the other levels whose objects changed (their player start was removed). */
  touchedLevelIds: string[];
}

/** A new Project with the level imported (the input project is not modified). */
export function applyLevelImport(project: Project, file: LevelFile, plan: LevelImportPlan, choice?: PlayerStartChoice): ImportOutcome {
  const others = otherStartLevelIds(project, plan);
  const start = resolvePlayerStart(hasStart(file.level), others, choice);

  const remap = (src: Uint8Array, keepNone = false) => {
    const out = new Uint8Array(src.length);
    for (let i = 0; i < src.length; i++) out[i] = keepNone && src[i] === TOP_NONE ? TOP_NONE : (plan.tileMap[src[i]] ?? 0);
    return out;
  };
  const cells: CellLayers = {
    solid: file.level.cells.solid.slice(),
    roomId: file.level.cells.roomId.slice(),
    floorH: file.level.cells.floorH.slice(),
    ceilH: file.level.cells.ceilH.slice(),
    floorTile: remap(file.level.cells.floorTile),
    wallTile: remap(file.level.cells.wallTile),
    ceilTile: remap(file.level.cells.ceilTile),
    // Rotations are quarter turns, not texture indices: copied as they are.
    floorRot: file.level.cells.floorRot.slice(),
    wallRot: file.level.cells.wallRot.slice(),
    ceilRot: file.level.cells.ceilRot.slice(),
    // A top of 255 is None, not a stack: kept as it is.
    topTile: remap(file.level.cells.topTile, true),
    topRot: file.level.cells.topRot.slice(),
    water: file.level.cells.water.slice(),
    topH: file.level.cells.topH.slice(),
  };

  const objects = structuredClone(file.level.objects).map((o) => renameObjectSounds(o, plan.soundNames)).map((o) => {
    for (const c of referencesOf(o).cells) {
      const dest = asLevelCell(c.value);
      const to = dest ? (plan.destinations.get(dest.levelId) ?? null) : null;
      o.props[c.key] = dest && to !== null ? { levelId: to, x: dest.x, z: dest.z } : null;
    }
    return o;
  });

  const music = normaliseLevelMusic(file.level.music, project.music);
  const musicPick = normaliseMusicPick(file.level.musicPick, project.music);
  let level: Level = {
    id: plan.finalId,
    name: file.level.name,
    width: file.level.width,
    height: file.level.height,
    cells,
    rooms: structuredClone(file.level.rooms),
    objects,
    links: structuredClone(file.level.links),
    // Overwrite keeps the target's depth; an appended level takes the file's.
    ...(plan.defaultTextures ? { defaultTextures: { ...plan.defaultTextures } } : {}),
    ...(file.level.background ? { background: file.level.background } : {}),
    ...(file.level.ambientLight !== undefined ? { ambientLight: file.level.ambientLight } : {}),
    ...(file.level.palette ? { palette: [...file.level.palette] } : {}),
    ...(file.level.fluidLooks ? { fluidLooks: structuredClone(file.level.fluidLooks) } : {}),
    ...(file.level.graph ? { graph: structuredClone(file.level.graph) } : {}),
    ...(plan.skyId ? { skyId: plan.skyId } : {}),
    ...(file.level.skyWalls ? { skyWalls: file.level.skyWalls } : {}),
    ...(file.level.hideOuterWalls ? { hideOuterWalls: true as const } : {}),
    ...(file.level.rain ? { rain: { ...file.level.rain } } : {}),
    ...(file.level.maxStep !== undefined ? { maxStep: file.level.maxStep } : {}),
    ...(music !== undefined ? { music } : {}),
    ...(musicPick ? { musicPick } : {}),
    ...(plan.target ? (plan.target.depth !== undefined ? { depth: plan.target.depth } : {}) : file.level.depth !== undefined ? { depth: file.level.depth } : {}),
  };
  if (start.removeImported) level = withoutStarts(level);
  // Imported as a new level: fresh object and link ids, so they can't clash with another level's
  // (a file exported from this project would otherwise duplicate the original level's ids).
  if (!plan.target) level = withFreshIds(level);

  const removeFrom = new Set(start.removeFrom);
  const levels = project.levels.map((l) => (l === plan.target ? level : removeFrom.has(l.id) ? withoutStarts(l) : l));
  if (!plan.target) levels.push(level);

  const next: Project = {
    ...project,
    tiles: [...project.tiles, ...plan.tilesToAppend.map((s) => [...s])],
    items: [...project.items, ...plan.itemsToAdd.map((it) => structuredClone(it))],
    ...(plan.skyToAdd ? { skies: [...(project.skies ?? []), plan.skyToAdd] } : {}),
    ...(plan.sounds ? { sounds: plan.sounds } : {}),
    levels,
    // When this level holds the project's only player start, it is the start level.
    startLevelId: hasStart(level) && !levels.some((l) => l !== level && hasStart(l)) ? level.id : project.startLevelId,
  };
  return { project: next, level, touchedLevelIds: [...removeFrom] };
}
