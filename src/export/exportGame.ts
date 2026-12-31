/**
 * "Export for game": one JSON bundle containing an atomic-core DungeonMapFile
 * per level (loadable with importDungeonMap) plus a `Roguelike` extension
 * block carrying what atomic-core doesn't model — rooms, traps, links, stairs —
 * and the editor's own cell layers, so the runtime (src/runtime) can rebuild
 * each Level exactly as the preview sees it.
 */
import type { CoinLook } from "../model/coins";
import type { DamageType } from "../model/damage";
import { createGame, exportDungeonMap } from "atomic-core";
import type { BspDungeonOutputs, DungeonMapFile } from "atomic-core";
import type { CellLayers, GameplaySettings, GraphicsSettings, ItemDef, Level, Project } from "../model/types";
import type { TileRoles } from "../pixelEditor/types";
import { encodeCells } from "../model/serialize";
import { ASCII_CREDIT, usesAsciiName } from "../engine/asciiGlyphs";
import { levelDepth } from "../model/ops";
import { levelPalette } from "../palette";
import { effectiveFluids, type FluidTypeDef } from "../model/fluids";
import { clampHurtThreshold } from "../model/partySprite";
import { normaliseDeathEffect, type DeathEffect } from "../model/deathEffects";
import { cleanTint } from "../model/tint";
import { normaliseEffects, type SpriteEffect } from "../model/spriteEffects";
import { usedMusic, type MusicPick, type ProjectMusic } from "../model/music";
import type { ProjectSfx } from "../model/sfx";
import { soundBytes, soundUses } from "../model/sound";
import { levelSky, pngDataUrlBytes, SKY_FACES, skyFileName, type SkyDef } from "../model/sky";
import { partyStatsOf } from "../traps/registry";
import { applyPreviewRules, CEILING_HEIGHT, doorRecordsFor, firstPersonView, objectsToPlacements, OFFSET_FACTOR, surfacePaintFor, TILE_SIZE, writeLevelToOutputs } from "../engine/liveLevel";
import { DEFAULT_CEIL, DEFAULT_FLOOR, DEFAULT_WALL, itemBrushesFor, type AtlasBundle } from "../engine/placeholderAtlas";

/**
 * v2 added cells, tiles, graphics and textureRoles (everything the runtime needs). v3 changed wall
 * objects' Facing to the way they face (mounted on the opposite wall); v2 bundles are flipped on read. v4 made every default scale 1 (billboard traps were 0.6); older bundles get an explicit 0.6 on read.
 * v9 added the floorRot/wallRot/ceilRot cell layers and the matching paintMap turns (absent in older bundles = 0; no migration).
 * v10 added the topTile/topRot cell layers (0 = inherit, 255 = None, else a 1-based stack; 0–3
 * turns), `top`/`topRotation` paint in paintMap (already resolved: a cap goes exactly where `top`
 * is), `textureRoles.topTile` and `graphics.drawTops`. Absent in older bundles = no tops (None), and
 * drawn on.
 * v11 added open sky cells (ceilH -128, `ceilingHeightOffset` 0), `skies`, and each level's `skyId` and
 * `skyWalls`. Absent in older bundles = no sky; an older runtime would draw a sky cell as a very tall shaft.
 * `graphics.bumpAmount` (0..2, absent = 1) is optional with no version bump; older runtimes ignore it.
 * So is `graphics.cornerShading` (0..1, absent = 0).
 * `graphics.mipmaps` (boolean, absent = off), `graphics.underwater` (0..1, absent = 1) and `graphics.underwaterSway`
 * (boolean, absent = on) are optional with no version bump; older runtimes ignore them.
 * `Roguelike.graph`, `Roguelike.hideOuterWalls`, `Roguelike.rain`, `Roguelike.maxStep`, `Roguelike.music`, `Roguelike.musicPick`, `coins`,
 * `sfx`, `music` and the `water` (starting water, absent = dry) and `topH` (rock top heights, absent = automatic) cell layers are optional with no version bump.
 */
export const GAME_EXPORT_VERSION = 11;

export interface RoguelikeLevelExt {
  levelId: string;
  name: string;
  width: number;
  height: number;
  /** The editor's cell layers, base64 (see encodeCells in src/model/serialize.ts). */
  cells: Record<keyof CellLayers, string>;
  rooms: Level["rooms"];
  objects: Level["objects"];
  links: Level["links"];
  /** Depth for item quality rolls (the level's override, else its position). Additive: absent in older exports, where readers use the position. */
  depth?: number;
  /** The level's own default floor/wall/ceiling textures (informational: `paintMap` already includes them). Absent when unset and in older exports. */
  defaultTextures?: Level["defaultTextures"];
  /** The level's first-person background colour (a hex colour, normally one of the level's palette). Absent = `#000000` (unset, and in older exports). */
  background?: string;
  /** The level's ambient light, 0..1. Absent = 1, fully lit (unset, and in older exports). */
  ambientLight?: number;
  /** The level's colour palette (lowercase `#rrggbb`, 1-255). Absent in older exports, where readers use VGA 16. */
  palette?: string[];
  /** The level's fluid look overrides by fluid type id (Level.fluidLooks). Absent when it has none, and in older exports. */
  fluidLooks?: Level["fluidLooks"];
  /** The generated room graph (Level.graph): editor room ids, rects in cells, connections. Absent on hand-made levels and in older exports. */
  graph?: Level["graph"];
  /** The sky the level shows (an id in GameExport.skies). Absent when none, and in older exports. */
  skyId?: string;
  /** Extra wall rows (1..4) above the ceiling line around open sky cells. Absent = none. */
  skyWalls?: number;
  /** The walls at the edge of the map aren't drawn (they still block). Absent = drawn. */
  hideOuterWalls?: true;
  /** Rain over the open sky cells (Level.rain). Absent = none. */
  rain?: Level["rain"];
  /** The largest floor height difference (floor steps, up or down) the party and monsters can walk across. Absent = no limit (and in older exports). */
  maxStep?: number;
  /** The piece of music it plays (an id in GameExport.music), null = Silence. Absent = the default one, and in older exports. */
  music?: string | null;
  /** What plays of that piece: `cue` is its id, `stems` the ids of stems and compositions. Absent = all of it, and in older exports. */
  musicPick?: MusicPick;
}

export interface GameExport {
  format: "Roguelike-game";
  version: number;
  exportedAt: string;
  title: string;
  startLevelId: string;
  /**
   * Where play begins. The party sprite fields (the player start's props, all optional, omitted when
   * blank; absent in older exports): `sprite`, `hurtSprite`, `deadSprite` (atlas names) and
   * `hurtThreshold` (fraction 0.01..0.99, readers default it to 0.5). The party's stats (optional,
   * written when the start has them, cleaned by partyStatsOf; absent in older exports, readers
   * default them): `hp` (the pool's max HP), `ac`, `attackBonus`, `damage` (dice text, e.g. "1d6") and `damageType` (of the party's melee).
   */
  playerStart: ({ levelId: string; x: number; z: number; facing: number } & PlayerStartSprite & PlayerStartStats) | null;
  /** Project.tiles: the texture stacks the floorTile/wallTile/ceilTile layers index into. */
  tiles: string[][];
  graphics: GraphicsSettings;
  /** Realtime vs turn-based play (added after v2 shipped; readers default it). */
  gameplay: GameplaySettings;
  /** Item catalogue (Project.items); additive, readers default it to []. */
  items: ItemDef[];
  /** The wall/floor/ceiling (and, from v10, top) default textures that were active at export. No topTile = None. */
  textureRoles: TileRoles;
  levels: (DungeonMapFile & { Roguelike: RoguelikeLevelExt })[];
  /**
   * Fluid types for Water sources (the project's effective list: built-ins water, sand, mud, acid with
   * the project's edits, then custom types; core id = index + 1). Absent in older exports, where
   * readers use the built-ins.
   */
  fluids?: FluidTypeDef[];
  /** The sprites coin piles draw, by amount (Project.coins). Absent = the item sheet's, and in older exports. */
  coins?: CoinLook;
  /** The skies the levels show. Each face is the **name** of a PNG file beside this JSON (in the zip). Absent when no level has one, and in older exports. */
  skies?: SkyDef[];
  /** What the game's events sound like, by event id (Project.sfx). Absent = silent, and in older exports. */
  sfx?: ProjectSfx;
  /** The pieces of music the levels play, and the default one. Each stem's `assetId` is the name of a sound file. Absent = none, and in older exports. */
  music?: ProjectMusic;
  /** Credit lines a host must show when it ships art from the editor's built-in packs (the ASCII glyphs), and those of the music. Omitted when none are used; absent in older exports. */
  credits?: string[];
}

/** The party sprite fields of the export's `playerStart` (see GameExport). */
export interface PlayerStartSprite {
  sprite?: string;
  hurtSprite?: string;
  hurtThreshold?: number;
  deadSprite?: string;
  /** The player start's effect stack (`props.effects`, cleaned), for the party sprite; absent when empty. */
  effects?: SpriteEffect[];
  /** The player start's death effect (`props.deathEffect`, cleaned), played on the party sprite when the party is down; absent when none. */
  deathEffect?: DeathEffect;
  /** The player start's tint (`#rrggbb`) and strength (0..1) for the party sprite; absent when untinted. */
  tint?: string;
  tintStrength?: number;
}

/** The party stat fields of the export's `playerStart` (see GameExport). */
export interface PlayerStartStats {
  hp?: number;
  ac?: number;
  attackBonus?: number;
  damage?: string;
  damageType?: DamageType;
}

/** The party stat fields from a player start's props: each one the start has, cleaned by partyStatsOf. */
export function playerStartStatsOf(props: Record<string, unknown>): PlayerStartStats {
  const clean = partyStatsOf(props);
  const out: PlayerStartStats = {};
  for (const key of ["hp", "ac", "attackBonus", "damage", "damageType"] as const) {
    if (Object.prototype.hasOwnProperty.call(props, key)) (out as Record<string, unknown>)[key] = clean[key];
  }
  return out;
}

/**
 * The party sprite fields from a player start's props: non-blank names, the threshold when it is a
 * number (clamped) and the effect stack when it has entries.
 */
export function playerStartSpriteOf(props: Record<string, unknown>): PlayerStartSprite {
  const out: PlayerStartSprite = {};
  for (const key of ["sprite", "hurtSprite", "deadSprite"] as const) {
    const v = props[key];
    if (typeof v === "string" && v.trim()) out[key] = v.trim();
  }
  if (typeof props.hurtThreshold === "number" && Number.isFinite(props.hurtThreshold)) out.hurtThreshold = clampHurtThreshold(props.hurtThreshold);
  const effects = normaliseEffects(props.effects);
  if (effects.length) out.effects = effects;
  const deathEffect = normaliseDeathEffect(props.deathEffect);
  if (deathEffect) out.deathEffect = deathEffect;
  const tint = cleanTint(props.tint, props.tintStrength);
  if (tint) { out.tint = tint.tint; out.tintStrength = tint.strength; }
  return out;
}

async function exportLevel(project: Project, level: Level, atlas?: AtlasBundle): Promise<DungeonMapFile & { Roguelike: RoguelikeLevelExt }> {
  // createGame only stores its element; a detached div (or a stub outside the browser) is enough.
  const host = typeof document !== "undefined" ? document.createElement("div") : ({} as HTMLElement);
  const generatorOptions = { width: level.width, height: level.height, seed: 1 };
  const game = createGame(host, { dungeon: generatorOptions });
  try {
    await game.generate();
    const outputs = game.dungeon.outputs!;
    writeLevelToOutputs(outputs, level);
    applyPreviewRules(outputs, level);
    const file = exportDungeonMap(outputs as BspDungeonOutputs, {
      meta: { title: `${project.meta.title} — ${level.name}`, author: project.meta.author, description: project.meta.description },
      generatorOptions,
      rendererOptions: {
        tileSize: TILE_SIZE,
        ceilingHeight: CEILING_HEIGHT,
        offsetFactor: OFFSET_FACTOR,
        wallTile: atlas?.wallTile ?? DEFAULT_WALL,
        floorTile: atlas?.floorTile ?? DEFAULT_FLOOR,
        ceilTile: atlas?.ceilTile ?? DEFAULT_CEIL,
        ...firstPersonView(project.graphics, atlas ? itemBrushesFor(atlas) : undefined, level.background),
      },
      objectPlacements: objectsToPlacements(level, "preview", false, atlas),
      // Illusory walls are written solid (applyPreviewRules), so their wall texture goes in too.
      paintMap: surfacePaintFor(level, project.tiles, atlas, { illusions: true }),
      doors: doorRecordsFor(level),
    });
    return {
      ...file,
      Roguelike: {
        levelId: level.id,
        name: level.name,
        width: level.width,
        height: level.height,
        cells: encodeCells(level.cells),
        rooms: structuredClone(level.rooms),
        objects: structuredClone(level.objects),
        links: structuredClone(level.links),
        depth: levelDepth(project.levels, level.id),
        ...(level.defaultTextures ? { defaultTextures: structuredClone(level.defaultTextures) } : {}),
        ...(level.background ? { background: level.background } : {}),
        ...(level.ambientLight !== undefined ? { ambientLight: level.ambientLight } : {}),
        palette: [...levelPalette(level)],
        ...(level.fluidLooks ? { fluidLooks: structuredClone(level.fluidLooks) } : {}),
        ...(level.graph ? { graph: structuredClone(level.graph) } : {}),
        ...(levelSky(project.skies, level) ? { skyId: level.skyId } : {}),
        ...(level.skyWalls ? { skyWalls: level.skyWalls } : {}),
        ...(level.hideOuterWalls ? { hideOuterWalls: true as const } : {}),
        ...(level.rain ? { rain: { ...level.rain } } : {}),
        ...(level.maxStep !== undefined ? { maxStep: level.maxStep } : {}),
        ...(level.music !== undefined ? { music: level.music } : {}),
        ...(level.musicPick ? { musicPick: structuredClone(level.musicPick) } : {}),
      },
    };
  } finally {
    game.destroy();
  }
}

/** True when any level, brush texture stack, item or setting names an `ascii/NNN` glyph sprite. */
export const usesAsciiSprites = (project: Project): boolean => usesAsciiName([project.levels, project.tiles, project.items, project.coins]);

/** The skies an exported level shows, in project order. */
const usedSkies = (project: Project): SkyDef[] => (project.skies ?? []).filter((s) => project.levels.some((l) => l.skyId === s.id));

/** The sky images `game` names, as file name → PNG bytes, from the project it was exported from. */
export function skyFilesFor(project: Project, game: GameExport): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  for (const { id, faces } of game.skies ?? []) {
    const sky = project.skies?.find((s) => s.id === id);
    for (const f of SKY_FACES) {
      const file = faces[f], url = sky?.faces[f];
      if (file && url) out.set(file, pngDataUrlBytes(url));
    }
  }
  return out;
}

/** The project's sounds that the game uses, as file name → bytes. */
export function soundFilesFor(project: Pick<Project, "levels" | "sounds" | "sfx" | "music">): Map<string, Uint8Array> {
  const used = new Set(soundUses({ ...project, music: usedMusic(project.music, project.levels) }));
  return new Map((project.sounds ?? []).filter((s) => used.has(s.name)).map((s) => [s.name, soundBytes(s.data)]));
}

export async function exportGame(project: Project, atlas?: AtlasBundle): Promise<GameExport> {
  const levels = [];
  for (const l of project.levels) levels.push(await exportLevel(project, l, atlas));
  let playerStart: GameExport["playerStart"] = null;
  for (const l of project.levels) {
    const ps = l.objects.find((o) => o.kind === "playerStart");
    if (ps) { playerStart = { levelId: l.id, x: ps.x, z: ps.z, facing: ps.facing ?? 0, ...playerStartSpriteOf(ps.props), ...playerStartStatsOf(ps.props) }; break; }
  }
  const music = usedMusic(project.music, project.levels);
  const out: GameExport = {
    format: "Roguelike-game",
    version: GAME_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    title: project.meta.title,
    startLevelId: playerStart?.levelId ?? project.startLevelId,
    playerStart,
    tiles: structuredClone(project.tiles),
    graphics: { ...project.graphics },
    gameplay: { ...project.gameplay },
    items: structuredClone(project.items),
    fluids: effectiveFluids(project),
    ...(project.coins ? { coins: structuredClone(project.coins) } : {}),
    ...(project.sfx ? { sfx: structuredClone(project.sfx) } : {}),
    ...(music ? { music: structuredClone(music) } : {}),
    textureRoles: {
      wallTile: atlas?.wallTile ?? DEFAULT_WALL,
      floorTile: atlas?.floorTile ?? DEFAULT_FLOOR,
      ceilTile: atlas?.ceilTile ?? DEFAULT_CEIL,
      ...(atlas?.topTile ? { topTile: atlas.topTile } : {}),
    },
    levels,
  };
  const skies = usedSkies(project);
  if (skies.length) out.skies = skies.map((s, i) => ({ id: s.id, name: s.name, faces: Object.fromEntries(SKY_FACES.filter((f) => s.faces[f]).map((f) => [f, skyFileName(i, f)])) }));
  // Credit the ASCII glyph pack (CC BY-SA) in every export: the runtime draws the floating damage and healing
  // numbers from its glyphs (automatic ones, and the host's showFloatingText, which works whatever the
  // settings), so any shipped game can show them. Scanning for sprite use is no longer needed to decide.
  out.credits = [...new Set([ASCII_CREDIT, ...(music?.cues ?? []).flatMap((m) => m.credits?.trim() || [])])];
  return out;
}
