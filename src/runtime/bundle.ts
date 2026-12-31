/**
 * Reading a "Roguelike-game" export back into editor Levels. Pure (no DOM),
 * so it's unit-tested alongside the export it mirrors (src/export/exportGame.ts).
 */
import { normaliseCoinLook } from "../model/coins";
import { normaliseMaxStep } from "../model/maxStep";
import { normaliseRain } from "../model/rain";
import type { GameExport } from "../export/exportGame";
import { GAME_EXPORT_VERSION } from "../export/exportGame";
import { decodeCells, dropRemovedTraps, flipWallFacing, migrateLinkEvents, legacyGasTrap, legacyIllusionBlocks, legacyIllusionReveal, legacyMagicalTraps, legacySealPieces, legacyTrapScale } from "../model/serialize";
import type { Facing, Level } from "../model/types";
import { normaliseItem } from "../model/items";
import { DEFAULT_GRAPHICS, gameplayWithDefaults, isLevelDepth, normaliseBackground, normaliseDefaultTextures } from "../model/ops";
import { clampAmbient } from "../model/lights";
import { normalisePalette } from "../palette";
import { normaliseFluidLooks, normaliseFluids } from "../model/fluids";
import type { Location } from "./session";
import { normaliseDeathEffect } from "../model/deathEffects";
import { normaliseLevelGraph } from "../model/roomGraph";
import { normaliseLevelMusic, normaliseMusic, normaliseMusicPick } from "../model/music";
import { normaliseProjectSfx } from "../model/sfx";
import { cleanSkies, isSkyFileName, levelSky, normaliseSkyWalls } from "../model/sky";
import { clampHurtThreshold, partySpriteConfigOf, type PartySpriteConfig } from "../model/partySprite";
import { partyStatsOf, type PartyStats } from "../traps/registry";

/** `credits` when it is an array of strings; anything else is ignored. */
const creditsOf = (v: unknown): string[] | undefined => (Array.isArray(v) && v.every((x) => typeof x === "string") && v.length ? (v as string[]) : undefined);

/**
 * The export's `playerStart` with its optional party sprite fields checked: a sprite name that isn't
 * a non-blank string is dropped, and a `hurtThreshold` that is present but not a finite number
 * becomes 0.5 (else it is clamped to 0.01..0.99). The party stats that are present (`hp`, `ac`,
 * `attackBonus`, `damage`) are cleaned by partyStatsOf (a bad value gives the default). Anything
 * else passes through unchanged.
 */
function playerStartOf(v: unknown): GameExport["playerStart"] {
  if (!v || typeof v !== "object") return null;
  const ps = { ...(v as Record<string, unknown>) };
  for (const key of ["sprite", "hurtSprite", "deadSprite"] as const) {
    if (!Object.prototype.hasOwnProperty.call(ps, key)) continue;
    const name = ps[key];
    if (typeof name === "string" && name.trim()) ps[key] = name.trim();
    else delete ps[key];
  }
  if (Object.prototype.hasOwnProperty.call(ps, "deathEffect")) {
    const clean = normaliseDeathEffect(ps.deathEffect);
    if (clean) ps.deathEffect = clean;
    else delete ps.deathEffect;
  }
  if (Object.prototype.hasOwnProperty.call(ps, "hurtThreshold")) ps.hurtThreshold = clampHurtThreshold(ps.hurtThreshold);
  const stats = partyStatsOf(ps);
  for (const key of ["hp", "ac", "attackBonus", "damage", "damageType"] as const) {
    if (Object.prototype.hasOwnProperty.call(ps, key)) ps[key] = stats[key];
  }
  return ps as unknown as GameExport["playerStart"];
}

/** The party sprite authored on the export's player start, or null when it has none (nothing is drawn). */
export function partySpriteOf(bundle: Pick<GameExport, "playerStart">): PartySpriteConfig | null {
  return partySpriteConfigOf(bundle.playerStart);
}

/** The party's stats from the export's player start: absent or bad fields give the defaults (HP 20, AC 9, +0, 1d6). */
export function partyStatsOfBundle(bundle: Pick<GameExport, "playerStart">): PartyStats {
  return partyStatsOf(bundle.playerStart as Record<string, unknown> | null);
}

/** Check a parsed JSON value is a game export this runtime can play. */
export function parseGameExport(data: unknown): GameExport {
  const d = data as Partial<GameExport> | null;
  if (!d || typeof d !== "object" || d.format !== "Roguelike-game")
    throw new Error("Not a Roguelike game export (expected format \"Roguelike-game\")");
  if (typeof d.version !== "number" || d.version < 2)
    throw new Error(`Game export version ${d.version} is too old for the runtime; re-export it from the editor ("Export for game")`);
  if (d.version > GAME_EXPORT_VERSION)
    throw new Error(`Game export version ${d.version} is newer than this runtime (${GAME_EXPORT_VERSION}); update the runtime`);
  if (!Array.isArray(d.levels) || !d.levels.length) throw new Error("Game export has no levels");
  // v2 bundles name the mounted wall in Facing; v3 names the way the object faces. Flip a copy.
  let levels = d.levels;
  // Before v4 a billboard trap with no scale drew at 0.6 (the default is now 1): make that explicit.
  // Before v5 an illusory wall was always walkable: pin it. Before v7 it had Hidden, Display as,
  // Rotate and an object Sprite: drop them (Starts revealed off). Before v8 traps had no Magical
  // setting: write each type's default. Per level: flip, scale, pin, reveal, magical.
  if (d.version < 8) {
    levels = d.levels.map((file) => {
      const objects = file?.Roguelike?.objects;
      if (!Array.isArray(objects)) throw new Error("Game export level has no Roguelike objects list");
      let out = d.version === 2 ? flipWallFacing(objects) : objects;
      if ((d.version as number) < 4) out = legacyTrapScale(out);
      if ((d.version as number) < 5) out = legacyIllusionBlocks(out);
      if ((d.version as number) < 7) out = legacyIllusionReveal(out);
      return { ...file, Roguelike: { ...file.Roguelike, objects: legacyMagicalTraps(out) } };
    });
  }
  // Gas clouds (unversioned: only old gas changes): an area gas trap becomes one cell with no Lingers.
  levels = levels.map((file) => {
    const objects = file?.Roguelike?.objects;
    // (Not this pass's job to validate the level: one without an objects list passes through as before.)
    if (!Array.isArray(objects)) return file;
    return { ...file, Roguelike: { ...file.Roguelike, objects: objects.map(legacyGasTrap) } };
  });
  const { credits, fluids, coins, skies: rawSkies, sfx: rawSfx, music: rawMusic, ...rest } = d;
  // Skies (absent in older exports): faces are file names, never paths or URLs.
  const skies = cleanSkies(rawSkies, isSkyFileName);
  // Sound effects: cleaned (absent in older exports = silent).
  const sfx = normaliseProjectSfx(rawSfx);
  // The music: cleaned (absent in older exports = none).
  const music = normaliseMusic(rawMusic);
  // Fluid types: cleaned (absent in older exports = the built-ins).
  return { ...rest, ...(sfx ? { sfx } : {}), ...(music ? { music } : {}), ...(skies ? { skies } : {}), ...(coins ? { coins: normaliseCoinLook(coins) } : {}), fluids: normaliseFluids(fluids), playerStart: playerStartOf(d.playerStart), levels, version: GAME_EXPORT_VERSION, graphics: { ...DEFAULT_GRAPHICS, ...d.graphics }, gameplay: gameplayWithDefaults(d.gameplay), tiles: d.tiles ?? [], items: (d.items ?? []).map(normaliseItem), ...(creditsOf(credits) ? { credits: creditsOf(credits) } : {}) } as GameExport;
}

/** Rebuild every level from its `Roguelike` block, keyed by level id. Each gets its `depth` (exported, else its 1-based position). */
export function levelsFromExport(bundle: GameExport): Map<string, Level> {
  const out = new Map<string, Level>();
  bundle.levels.forEach((file, index) => {
    const s = file.Roguelike;
    // Falling blocks exported before Dropped furniture (unversioned: only the old shape changes), and
    // removed trap types (the old Release hidden monster) dropped with their links, and per-link
    // trigger events (an old trigger's Event moves onto its links).
    const kept = Array.isArray(s.objects) ? migrateLinkEvents(dropRemovedTraps({ objects: legacySealPieces(s.objects), links: Array.isArray(s.links) ? s.links : [] })) : null;
    // The generated room graph (absent in older exports and on hand-made levels): cleaned and pruned to the rooms.
    const graph = normaliseLevelGraph(s.graph, new Set(Object.keys(s.rooms ?? {}).map(Number)));
    // Depth for quality rolls: the exported one (a whole number 1..99), else the level's position.
    out.set(s.levelId, {
      id: s.levelId,
      name: s.name,
      width: s.width,
      height: s.height,
      cells: decodeCells(s.cells, s.width, s.height, s.name),
      rooms: s.rooms,
      objects: kept ? kept.objects : s.objects,
      links: kept ? kept.links : s.links,
      depth: isLevelDepth(s.depth) ? s.depth : index + 1,
      ...(normaliseBackground(s.background) ? { background: normaliseBackground(s.background) } : {}),
      ...(clampAmbient(s.ambientLight) !== undefined ? { ambientLight: clampAmbient(s.ambientLight) } : {}),
      ...(normaliseDefaultTextures(s.defaultTextures) ? { defaultTextures: normaliseDefaultTextures(s.defaultTextures) } : {}),
      // The colour palette (absent in older exports: levelPalette then gives VGA 16).
      ...(normalisePalette(s.palette) ? { palette: normalisePalette(s.palette) } : {}),
      // Fluid look overrides (absent in older exports and on levels without any).
      ...(normaliseFluidLooks(s.fluidLooks) ? { fluidLooks: normaliseFluidLooks(s.fluidLooks) } : {}),
      ...(graph ? { graph } : {}),
      ...(levelSky(bundle.skies, { skyId: s.skyId }) ? { skyId: s.skyId } : {}),
      ...(normaliseSkyWalls(s.skyWalls) ? { skyWalls: normaliseSkyWalls(s.skyWalls) } : {}),
      ...(s.hideOuterWalls === true ? { hideOuterWalls: true as const } : {}),
      ...(normaliseRain(s.rain) ? { rain: normaliseRain(s.rain) } : {}),
      ...(normaliseMaxStep(s.maxStep) !== undefined ? { maxStep: normaliseMaxStep(s.maxStep) } : {}),
      ...(normaliseLevelMusic(s.music, bundle.music) !== undefined ? { music: normaliseLevelMusic(s.music, bundle.music) } : {}),
      ...(normaliseMusicPick(s.musicPick, bundle.music) ? { musicPick: normaliseMusicPick(s.musicPick, bundle.music) } : {}),
    });
  });
  return out;
}

/**
 * Ids of the objects levelsFromExport drops (removed trap types, across every level). A checkpoint
 * saved before the drop may still hold their state; the session skips it on restore.
 */
export function removedObjectIds(bundle: GameExport): Set<string> {
  const out = new Set<string>();
  for (const file of bundle.levels) {
    const s = file.Roguelike;
    if (!Array.isArray(s?.objects)) continue;
    for (const id of dropRemovedTraps({ objects: s.objects, links: [] }).dropped) out.add(id);
  }
  return out;
}

/** Where play begins: the player start, else the first open cell of the start level. */
export function startLocation(bundle: GameExport, levels: ReadonlyMap<string, Level>): Location {
  const ps = bundle.playerStart;
  if (ps && levels.has(ps.levelId)) return { levelId: ps.levelId, x: ps.x, z: ps.z, facing: ((ps.facing | 0) & 3) as Facing };
  const level = levels.get(bundle.startLevelId) ?? levels.values().next().value;
  if (!level) throw new Error("Game export has no levels");
  const i = level.cells.solid.indexOf(0);
  if (i < 0) return { levelId: level.id, x: Math.floor(level.width / 2), z: Math.floor(level.height / 2), facing: 0 };
  return { levelId: level.id, x: i % level.width, z: Math.floor(i / level.width), facing: 0 };
}
