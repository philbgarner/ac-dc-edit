/**
 * Roguelike runtime: play an editor "Export for game" bundle in any web page.
 *
 *   <script src="Roguelike-runtime.iife.js"></script>
 *   <script>
 *     Roguelike.load("mygame.game.zip", { container: document.getElementById("game") })
 *       .then((game) => game.on("broadcast", (e) => console.log(e.channel)));
 *   </script>
 *
 * The runtime draws only the 320x200 first-person view: it adds a single
 * <canvas class="sb-runtime-canvas"> to the container, nothing else, or renders
 * into a canvas the page already has (`canvas` option). HUD, menus, cutscenes
 * and game-over screens are the host's, driven by the session's events (see
 * SessionEvents in ./session.ts) and controlled with pause()/resume() etc.
 */
import type { AtlasSource } from "atomic-core";
export type { DungeonHandle } from "atomic-core";
import type { GraphicsSettings } from "../model/types";
import { decodeSky, type SkyImages } from "../engine/skyTexture";
import type { SkyDef } from "../model/sky";
import type { GameExport } from "../export/exportGame";
import { isZip, parseJsonBytes, readGameZip, type PackFiles, type PackJson } from "../export/gameZip";
import type { ItemDef } from "../model/types";
import { createAtlasBundle, rotatedNamesNeeded } from "../engine/placeholderAtlas";
import { HeightLoadError, type HeightSource } from "../engine/normalAtlas";
import type { TileRoles } from "../pixelEditor/types";
import { createGameAudio, type AudioChannel } from "../audio/context";
import { createSfxPlayer } from "../audio/player";
import { sfxUrl } from "../audio/sfx";
import { soundType } from "../model/sound";
import { levelsFromExport, parseGameExport, partySpriteOf, partyStatsOfBundle, removedObjectIds, startLocation } from "./bundle";
import { createMusicPlayer } from "./musicPlayer";
import { attachSfx } from "./sfxDriver";
import { partyDefOf, validateParty } from "./party";
import type { DamageType } from "../model/damage";
import { startingTokens, type TokenValue } from "./tokens";
import { ACTIONS, createSession, type KeyMap, type PlayMode, type Session, type SessionEvents } from "./session";
import type { InitiativeOptions } from "./encounter";
import { effectiveMode } from "../model/ops";
import { withHostItems } from "../model/items";
import { inventoryOptions, type InventoryOptions } from "./inventory";
import { resolvePaletteCheck, validatePaletteTolerance } from "../engine/paletteCheck";

export type { AudioChannel } from "../audio/context";
export type { ObjectSounds, ProjectSfx, SfxDef, SfxEventId } from "../model/sfx";
export type { MusicCondition, MusicCue, ProjectMusic } from "../model/music";
export type MusicEvent = SessionEvents["music"];
export { DAMAGE_TYPES } from "../model/damage";
export type { DamageType } from "../model/damage";
export { MINIMAP_COLORS, MINIMAP_SIZE } from "./minimap";
export type { MinimapColors } from "./minimap";
export { ACTIONS, COMBAT_STAT_DEFAULTS, DEFAULT_KEYS, DEFAULT_PLAY_MODE, PLAY_MODES } from "./session";
export type { Action, CombatInitiativeData, CombatOverData, CombatOverMonster, CombatOverReason, KeyMap, Location, LogLine, PlayMode, RespawnResult, Session, SessionEvents, SessionState, TravelReason } from "./session";
export type { FurnitureSnapshot, GateSnapshot, HoverItem, HoverTarget, InspectReason, LootSnapshot, MonsterPatch, MonsterSnapshot, ObjectPatch, SessionSnapshot, TrapSnapshot } from "./session";
export type { CellMark } from "./session";
export type { AddFluidOptions, FluidAt, FluidChangeReason, SeaInfo } from "./session";
export type { SeaInput } from "./sea";
export type { TideInfo, TidePhase } from "./tide";
export type { ApplyDamageResult, CheckpointEvent, DealDamageOptions, DealDamageResult, HealOptions, HealResult, DetectMagicOptions, DetectMagicResult, DisarmableTrap, DisarmOptions, DisarmResult, MagicFound } from "./session";
export type { SkillCheck, SkillCheckKind } from "../traps/skillcheck";
export type { HoverButton, HoverDecoration, HoverDoor, HoverLever, HoverLoot, HoverMonster, HoverNpc, HoverObject, HoverObjectBase, HoverSign, HoverStairs, HoverTrap, HoverTripwire } from "./hover";
export { CHECKPOINT_VERSION } from "./checkpoint";
export type { CheckpointLevelState, CheckpointState } from "./checkpoint";
export type { FluidSave } from "./fluidSave";
export type { BlockedBy } from "./blocker";
export type { GasSave, GasSaveCloud } from "./gasSave";
export type { PartySnapshot } from "./party";
export type { PackSnapshot } from "./inventory";
export type { InitiativeEntity, InitiativeEntry, InitiativeOptions } from "./encounter";
/** The payload of the "encounter" event (a fight starting, changing or ending). */
export type EncounterEvent = SessionEvents["encounter"];
/** The payload of the "rest" event (resting at a rest point: start, each turn, end or refused). */
export type RestEvent = SessionEvents["rest"];
export type RestInterruptEvent = SessionEvents["restinterrupt"];
/** The payload of the "door" event (a door opened, closed, was locked or unlocked). */
export type DoorEvent = SessionEvents["door"];
/** The payload of the "doorlocked" event (the party tried a door it can't open). */
export type DoorLockedEvent = SessionEvents["doorlocked"];
/** The payload of the "blocked" event (the party walked into something standing in a cell). */
export type BlockedEvent = SessionEvents["blocked"];
export type { RestAmbusher, RestPhase, RestRefusal, RestStopReason } from "./rest";
export type TalkEvent = SessionEvents["talk"];
export type { TalkChoiceView, TalkEndReason, TalkVia, TalkView } from "./talk";
export type { DialogueChoice, DialogueChoiceToken, DialogueLine, DialogueFlow, DialogueBranch, DialogueConditionNode, DialogueCompareOp } from "../model/dialogue";
export type PartyRemovedEvent = SessionEvents["partyremoved"];
/** The payload of the "furnitureremoved" event (destroyed furniture done: its death effect over, debris and drops out). */
export type FurnitureRemovedEvent = SessionEvents["furnitureremoved"];
/** The payload of the "furnituremove" event (a falling block's dropped furniture rolled one cell, or came to rest). */
export type FurnitureMoveEvent = SessionEvents["furnituremove"];
export type { RollStop } from "../traps/roll";
export type { GameExport, RoguelikeLevelExt } from "../export/exportGame";
export { QUEST_CHANNEL, SIGN_CHANNEL } from "../traps/registry";
export { startingTokens } from "./tokens";
export type { TokenChange, TokenOp, TokenValue } from "./tokens";
export type { SimEvent, SimEventKind, LootFound, ItemFound, FloorItem, DoorOp, CombatRoll, MonsterCast, MonsterState } from "../traps/simulate";
export type { FluidLevelAt } from "../traps/simulate";
export type { FurnitureState, FurnitureStatePatch, LootState, LootStatePatch, TrapState, TrapStatePatch } from "../traps/simulate";
export type { IllusionLook } from "../traps/illusion";
export type { ItemDef, ItemGear, ItemKind, ItemSpell, ItemThrown, ItemUse, LinkEvent, TriggerEvent } from "../model/types";
export type { SpriteEffect, SpriteEffectInput, SpriteEffectType } from "../model/spriteEffects";
export type { DeathEffect, DeathEffectInput, DeathEffectType } from "../model/deathEffects";
export type { CastResult, DropResult, InventoryEntry, InventoryOptions, SpellHit, SpellResult, SpellTarget, ThrowResult, UseResult } from "./inventory";
export { coinSprite } from "../model/coins";
export { itemDisplayName, QUALITIES, qualityWeights } from "../model/quality";
export type { ItemNameParts, QualityDef, QualityId } from "../model/quality";
export type { GearTotals } from "../model/gear";
export type { LightInfo } from "./session";
export type { HpChange, PartyState, StatChange } from "./party";
export { parseGameExport } from "./bundle";
export type { RoomGraph, RoomGraphRoom } from "../model/roomGraph";

/** Native game resolution. */
export const WIDTH = 320;
export const HEIGHT = 200;

export interface LoadOptions {
  /**
   * Element the game's canvas is added to (it's scaled to fit inside, see `scale`).
   * Optional when `canvas` is given (defaults to its parent element).
   */
  container?: HTMLElement;
  /**
   * Render into this existing canvas (e.g. `document.getElementById("three-canvas")`)
   * instead of adding one. The page owns it: the runtime adds nothing to the DOM,
   * leaves the canvas in place on destroy(), and (with the default `scale: "none"`)
   * doesn't touch its styles, so size, layer and pixelate it with your own CSS.
   * Its drawing buffer is always 320x200.
   */
  canvas?: HTMLCanvasElement;
  /**
   * The editor's exported texture pack (the .png and .json from "Export pack"). Not needed with an export zip
   * that has its textures in it; given anyway, it is used instead of them.
   * `height`: the pack's `<name>.height.png` (optional; without it every surface is flat).
   */
  texturePack?: { image: string; json: string; height?: string };
  /**
   * The folder or URL the sky images are read from when the game is loaded from its JSON (its `skies`
   * name them; they are in the export zip, beside the JSON). Default: the page's own folder. Not
   * needed with an export zip.
   */
  skyBase?: string;
  /** Folder/URL that bare sound names resolve against. Default "sfx/". */
  sfxBase?: string;
  /** Effects: play the game's sound effects and its broadcasts' sounds. false turns them off for the whole game; to let the player switch them, use setMuted() or setVolume(). Default true. */
  sound?: boolean;
  /** Effects: the volume to begin with, 0–1 (setVolume("effects", …) changes it). Default 1. */
  volume?: number;
  /** Play the levels' music. false = play your own by the "music" event, which fires either way. Default true. */
  music?: boolean;
  /** The music's volume to begin with, 0–1 (setVolume("music", …) changes it). Default 1. */
  musicVolume?: number;
  /** Keyboard controls (merged over DEFAULT_KEYS); false = call game.act() yourself. false also turns off the look keys, not the right-button drag (graphics.lookControls does both). */
  keys?: Partial<KeyMap> | false;
  /** While paused, the built-in keys do nothing ("ignore", default) or each press runs one step() ("step"). */
  pausedKeys?: "ignore" | "step";
  /**
   * "auto" (realtime while exploring, turn-based in combat), "realtime" (an idle turn every tickMs;
   * acting ends the tick early) or "turnBased". Default: the export's Gameplay setting, else "auto".
   */
  mode?: PlayMode;
  /** Legacy: true = mode "realtime", false = "turnBased". Ignored when `mode` is given. */
  realtime?: boolean;
  /** Initiative rules for combat: `dice`, `score` callback, `ties`, `joiners`. Default: 1d20, the roll is the score. */
  initiative?: InitiativeOptions;
  /** Realtime idle tick length in ms. Default: the export's Gameplay setting. */
  tickMs?: number;
  /** How far away (cells, Chebyshev, in view) a click can use a door, furniture, chest, sign or floor interact trigger, 1 to 12. Default: the export's Gameplay "Click range" (3 if absent). */
  clickRange?: number;
  /** Override the export's graphics settings (e.g. `{ cameraMotion: "exponential", cameraMoveMs: 160, cameraOffsetY: 0.3 }`). */
  graphics?: Partial<GraphicsSettings>;
  /**
   * "integer" (default) = largest whole-number scale that fits the container,
   * "fit" = any scale, "none" = a plain 320x200 canvas with no inline size, for
   * pages that scale and position the game themselves (style
   * `.sb-runtime-canvas`, or your own `canvas`, from your own CSS). Default
   * "none" when `canvas` is given.
   */
  scale?: "integer" | "fit" | "none";
  /**
   * The party's max HP (one pool for the whole party). Default: the export's player start HP
   * (`playerStart.hp`), else 20. A whole number of at least 1; anything else rejects load().
   */
  maxHp?: number;
  /** The party's starting HP (clamped to 0..maxHp). Default: maxHp. */
  hp?: number;
  /**
   * Party stats, merged over the export's (the player start's `ac`, `attackBonus` and `damage`, as
   * the melee stats in COMBAT_STAT_DEFAULTS), e.g. `{ ac: 4 }` keeps the export's damage. Any other
   * names are stored and reported (getStats(), "stat" events) but not interpreted. Finite numbers;
   * "hp" and "maxHp" are refused (use those options).
   */
  stats?: Record<string, number>;
  /**
   * The type of the party's melee damage. Default: the export's player start's, else slashing.
   * Anything not in DAMAGE_TYPES rejects load().
   */
  damageType?: DamageType;
  /**
   * The starting quest tokens, e.g. { red_key: true, gems: 2 } (values are strings, finite numbers
   * or booleans). restart() returns to them. Default: the Starting tokens on the project's player
   * start (none if unset). A bad key or value rejects load(). Save progress with getTokens().
   */
  tokens?: Record<string, TokenValue>;
  /**
   * Does the party carry this item (an `ItemDef.id`)? Locked doors with keys (`keyItemIds`) ask
   * this when the party walks into or uses them. Default: the runtime's pack holds one.
   */
  hasItem?: (defId: string) => boolean;
  /**
   * The pack: `slots` (whole number 1..64, default 16) and `coinSlotMax` (gp one
   * coin slot holds, whole number >= 1, default 1000). Anything else rejects load().
   */
  inventory?: InventoryOptions;
  /**
   * The game's own item definitions, added to the export's catalogue; one with the id of an item there takes its
   * place. giveItem() puts them in the pack. A list of items with an id and a name; anything else rejects load().
   */
  items?: ItemDef[];
  /**
   * Art QA: draw every final screen pixel that isn't a palette colour (within `paletteTolerance`)
   * magenta. `true` checks against the current level's palette (it follows level changes and
   * `setPalette`); an array of `"#rrggbb"` (or `"#rgb"`) colours, 1 to 64, checks against that.
   * Default off. Not for shipping. Anything else rejects load().
   */
  paletteCheck?: boolean | string[];
  /**
   * How far (0-255 steps) any one colour channel may be from a palette colour and still pass: a
   * number 0 to 16, rounded. Default 0 (an exact match). Ignored while `paletteCheck` is off;
   * anything else rejects load().
   */
  paletteTolerance?: number;
  /** Handlers subscribed before the first level loads (so the first "levelchange" isn't missed). */
  on?: { [K in keyof SessionEvents]?: (e: SessionEvents[K]) => void };
}

export interface Game extends Omit<Session, "setPaletteCheck" | "soundSource" | "soundObjects"> {
  /** The loaded export. */
  readonly bundle: GameExport;
  /** The item catalogue (bundle.items with the `items` option's); look up sprites/names by an entry's `defId`. */
  readonly items: readonly ItemDef[];
  /**
   * Where to load a sound from, by its name in the editor (a "talk" event's `voice`, a broadcast's `sound`): the file in the
   * export zip, as a blob: URL that lasts until destroy(), else the name under `sfxBase`. A URL comes back as it is.
   */
  soundUrl(name: string): string;
  /** The volume of the sound effects or the music, 0 to 1 (clamped). Throws on another channel, or anything but a finite number. */
  setVolume(channel: AudioChannel, volume: number): void;
  /** Silence all the game's sound, or let it be heard again. The volumes are kept. Throws on anything but true or false. */
  setMuted(on: boolean): void;
  /**
   * Play a sound at the effects volume, for your own menus: its name in the editor, a file under `sfxBase`, or a URL.
   * Resolves false when it couldn't be played: also before the first click or key, and with `sound: false`. Throws on a
   * name that isn't a non-empty string.
   */
  playSfx(name: string): Promise<boolean>;
  /** destroy() also removes the runtime's canvas (a `canvas` you passed in stays). */
  destroy(): void;
}

/** Class on the game's canvas, for host CSS. */
export const CANVAS_CLASS = "sb-runtime-canvas";

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Couldn't load ${url} (${res.status} ${res.statusText})`);
  return res.json();
}

/** What load() plays: an export zip or game JSON, as a URL, a Blob or File, or bytes; or the parsed game JSON. */
export type GameSource = string | Blob | ArrayBuffer | Uint8Array | GameExport;

/** The game in `source` and, from a zip, its textures, sky images and sounds (by file name). Zip or JSON is told by the content, not the name. */
async function readSource(source: GameSource): Promise<{ game: unknown; pack: PackFiles | null; images?: ReadonlyMap<string, Uint8Array>; sounds?: ReadonlyMap<string, Uint8Array> }> {
  let bytes: Uint8Array;
  if (typeof source === "string") {
    const res = await fetch(source);
    if (!res.ok) throw new Error(`Couldn't load ${source} (${res.status} ${res.statusText})`);
    bytes = new Uint8Array(await res.arrayBuffer());
  } else if (source instanceof Blob) bytes = new Uint8Array(await source.arrayBuffer());
  else if (source instanceof ArrayBuffer) bytes = new Uint8Array(source);
  else if (source instanceof Uint8Array) bytes = source;
  else return { game: source, pack: null };
  if (isZip(bytes)) return readGameZip(bytes);
  return { game: parseJsonBytes(bytes, typeof source === "string" ? source.slice(0, 200) : "The game export"), pack: null };
}

/** Decode every sky the game names, from the zip's images or else from `base`. */
async function loadSkies(skies: readonly SkyDef[], zipped: ReadonlyMap<string, Uint8Array> | undefined, base: string): Promise<Map<string, SkyImages>> {
  const out = new Map<string, SkyImages>();
  const urls = new Map<string, string>();
  for (const [file, png] of zipped ?? []) urls.set(file, pngUrl(png));
  try {
    for (const s of skies) out.set(s.id, await decodeSky(s.faces, (file) => urls.get(file) ?? base + file));
  } finally {
    for (const url of urls.values()) URL.revokeObjectURL(url);
  }
  return out;
}

interface PackSource {
  source: AtlasSource;
  roles?: Partial<TileRoles>;
  heights: HeightSource | null;
  /** Frees the object URLs, once the atlas is built. */
  release(): void;
}

const packSourceOf = (json: PackJson, image: string, height: string | undefined, release: () => void): PackSource => ({
  source: { imageUrl: image, atlasJson: json },
  roles: json.meta?.RoguelikeRoles,
  heights: height ? { imageUrl: height, frames: json.frames } : null,
  release,
});

async function packFromUrls(pack: NonNullable<LoadOptions["texturePack"]>): Promise<PackSource> {
  return packSourceOf((await fetchJson(pack.json)) as PackJson, pack.image, pack.height, () => {});
}

const pngUrl = (png: Uint8Array) => URL.createObjectURL(new Blob([png as Uint8Array<ArrayBuffer>], { type: "image/png" }));

function packFromZip(pack: PackFiles): PackSource {
  const image = pngUrl(pack.image);
  const height = pack.height ? pngUrl(pack.height) : undefined;
  return packSourceOf(pack.json, image, height, () => {
    URL.revokeObjectURL(image);
    if (height) URL.revokeObjectURL(height);
  });
}

/** `keys` must name only actions in ACTIONS (the combat menu's removed ones throw). */
function checkKeys(keys: unknown): void {
  if (keys === undefined || keys === false) return;
  if (keys === null || typeof keys !== "object" || Array.isArray(keys)) throw new Error("Roguelike.load: keys must be an object of action → key codes, or false");
  for (const k of Object.keys(keys)) {
    if (!(ACTIONS as readonly string[]).includes(k)) throw new Error(`Roguelike.load: unknown action "${k}" in keys (the actions are ${ACTIONS.join(", ")})`);
  }
}

/** Options that were removed: each makes load() throw with what to use instead. */
const REMOVED_OPTIONS = new Map<string, string>([
  ["combatSides", 'the "combatSides" option was removed (the combat menu is gone; see DOCUMENTATION.md 11.4)'],
  ["party", 'the "party" option was removed: the party is one HP pool now; pass maxHp, hp and stats instead (DOCUMENTATION.md 11.4)'],
  ["trapDamageShare", 'the "trapDamageShare" option was removed: the party is one HP pool now, so a trap\'s damage all comes off it (DOCUMENTATION.md 11.4)'],
]);

function checkRemoved(options: LoadOptions): void {
  for (const [key, msg] of REMOVED_OPTIONS) {
    if (Object.prototype.hasOwnProperty.call(options, key) && (options as Record<string, unknown>)[key] !== undefined) throw new Error(`Roguelike.load: ${msg}`);
  }
}

/** Load a game export (an "Export for game" zip, or its game JSON) into a container and start playing. */
export async function load(source: GameSource, options: LoadOptions): Promise<Game> {
  const hostCanvas = options.canvas;
  if (hostCanvas !== undefined && !(hostCanvas instanceof HTMLCanvasElement))
    throw new Error("Roguelike.load: options.canvas must be a <canvas> element");
  const container = options.container ?? hostCanvas?.parentElement;
  if (!container) throw new Error("Roguelike.load: options.container (or a canvas that's in the page) is required");
  // Removed options fail loudly, so a host written for the combat menu or the two-character party finds out at once.
  checkRemoved(options);
  checkKeys(options.keys);
  let paletteCheck;
  try {
    validateParty(partyDefOf({ hp: 20, ac: 9, attackBonus: 0, dice: { count: 1, sides: 6, modifier: 0 } }, options));
    inventoryOptions(options.inventory);
    withHostItems([], options.items);
    validatePaletteTolerance(options.paletteTolerance);
    const drawTops = options.graphics?.drawTops;
    if (drawTops !== undefined && typeof drawTops !== "boolean") throw new Error(`graphics.drawTops must be true or false (got ${drawTops === null ? "null" : typeof drawTops})`);
    // Any finite number is fine here; clampBumpAmount brings it into 0..2 later.
    const bumpAmount: unknown = options.graphics?.bumpAmount;
    if (bumpAmount !== undefined && (typeof bumpAmount !== "number" || !Number.isFinite(bumpAmount)))
      throw new Error(`graphics.bumpAmount must be a number from 0 to 2 (got ${bumpAmount === null ? "null" : typeof bumpAmount === "number" ? String(bumpAmount) : typeof bumpAmount})`);
    const cornerShading: unknown = options.graphics?.cornerShading;
    if (cornerShading !== undefined && (typeof cornerShading !== "number" || !Number.isFinite(cornerShading)))
      throw new Error(`graphics.cornerShading must be a number from 0 to 1 (got ${cornerShading === null ? "null" : typeof cornerShading === "number" ? String(cornerShading) : typeof cornerShading})`);
    const lookControls: unknown = options.graphics?.lookControls;
    if (lookControls !== undefined && typeof lookControls !== "boolean") throw new Error(`graphics.lookControls must be true or false (got ${lookControls === null ? "null" : typeof lookControls})`);
    for (const key of ["lookUpLimit", "lookDownLimit"] as const) {
      const v: unknown = options.graphics?.[key];
      if (v !== undefined && (typeof v !== "number" || !Number.isFinite(v))) throw new Error(`graphics.${key} must be a number from 0 to 90 (got ${v === null ? "null" : typeof v === "number" ? String(v) : typeof v})`);
    }
    const mipmaps: unknown = options.graphics?.mipmaps;
    if (mipmaps !== undefined && typeof mipmaps !== "boolean") throw new Error(`graphics.mipmaps must be true or false (got ${mipmaps === null ? "null" : typeof mipmaps})`);
    const underwater: unknown = options.graphics?.underwater;
    if (underwater !== undefined && (typeof underwater !== "number" || !Number.isFinite(underwater)))
      throw new Error(`graphics.underwater must be a number from 0 to 1 (got ${underwater === null ? "null" : typeof underwater === "number" ? String(underwater) : typeof underwater})`);
    const underwaterSway: unknown = options.graphics?.underwaterSway;
    if (underwaterSway !== undefined && typeof underwaterSway !== "boolean") throw new Error(`graphics.underwaterSway must be true or false (got ${underwaterSway === null ? "null" : typeof underwaterSway})`);
    const height: unknown = options.texturePack?.height;
    if (height !== undefined && typeof height !== "string") throw new Error(`texturePack.height must be a URL string (got ${height === null ? "null" : typeof height})`);
    const skyBase: unknown = options.skyBase;
    if (skyBase !== undefined && typeof skyBase !== "string") throw new Error(`skyBase must be a folder or URL string (got ${skyBase === null ? "null" : typeof skyBase})`);
    const music: unknown = options.music;
    if (music !== undefined && typeof music !== "boolean") throw new Error(`music must be true or false (got ${music === null ? "null" : typeof music})`);
    const musicVolume: unknown = options.musicVolume;
    if (musicVolume !== undefined && (typeof musicVolume !== "number" || !Number.isFinite(musicVolume)))
      throw new Error(`musicVolume must be a number from 0 to 1 (got ${musicVolume === null ? "null" : typeof musicVolume === "number" ? String(musicVolume) : typeof musicVolume})`);
    paletteCheck = resolvePaletteCheck(options.paletteCheck, options.paletteTolerance);
  } catch (e) {
    throw new Error(`Roguelike.load: ${e instanceof Error ? e.message : String(e)}`);
  }
  const read = await readSource(source);
  const bundle = parseGameExport(read.game);
  const items = withHostItems(bundle.items, options.items);
  const levels = levelsFromExport(bundle);
  const start = startLocation(bundle, levels);

  let skies: Map<string, SkyImages>;
  try {
    skies = await loadSkies(bundle.skies ?? [], read.images, options.skyBase ?? "");
  } catch (e) {
    throw new Error(`Roguelike.load: ${e instanceof Error ? e.message : String(e)}`);
  }

  const pack = options.texturePack ? await packFromUrls(options.texturePack) : read.pack && packFromZip(read.pack);
  // The roles active at export win; the pack's own roles fill any gaps. Except the Top role: the
  // bundle's decides alone (absent = None, so a bundle exported with no tops never gains them).
  let atlas;
  try {
    atlas = await createAtlasBundle(
      pack ? [pack.source] : [],
      { ...pack?.roles, ...bundle.textureRoles, topTile: bundle.textureRoles?.topTile ?? "" },
      rotatedNamesNeeded([...levels.values()].flatMap((l) => l.objects)),
      pack?.heights ?? null,
    );
  } catch (e) {
    if (e instanceof HeightLoadError) throw new Error(`Roguelike.load: couldn't load ${options.texturePack ? `texturePack.height ${options.texturePack.height}` : "the zip's height PNG"} (${e.message})`);
    throw e;
  } finally {
    pack?.release();
  }

  const mode = options.scale ?? (hostCanvas ? "none" : "integer");
  // atomic-core renders into a fixed 320x200 buffer and leaves the canvas's CSS
  // size to us. Without a host canvas a new one is made for every level (stairs,
  // teleport, restart), so this runs on each "levelchange" as well as on
  // container resizes. Only ever the renderer's own canvas: the container may
  // hold the page's other canvases (foreground art etc.).
  const fit = () => {
    const canvas = session.getCanvas();
    if (!canvas) return;
    if (!hostCanvas) {
      canvas.classList.add(CANVAS_CLASS);
      canvas.style.imageRendering = "pixelated";
    }
    // "none": the canvas's own 320x200 (or the page's CSS) is all.
    if (mode === "none") return;
    // Layout size, not getBoundingClientRect(): that includes CSS transforms on
    // ancestors, so a page that scales its own wrapper would get scaled twice.
    const raw = Math.min(container.clientWidth / WIDTH, container.clientHeight / HEIGHT) || 1;
    const s = mode === "fit" ? Math.max(raw, 0.25) : Math.max(1, Math.floor(raw));
    canvas.style.width = `${WIDTH * s}px`;
    canvas.style.height = `${HEIGHT * s}px`;
  };

  const sfxBase = options.sfxBase ?? "sfx/";
  const soundUrls = new Map<string, string>();
  const soundUrl = (sound: string): string => {
    const name = sound.trim();
    const bytes = read.sounds?.get(name);
    if (!bytes) return sfxUrl(name, sfxBase);
    let url = soundUrls.get(name);
    if (!url) soundUrls.set(name, url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: soundType(name) })));
    return url;
  };
  const audio = createGameAudio({ effects: options.volume });
  audio.setVolume("music", options.musicVolume ?? 1);
  const player = createSfxPlayer({
    audio,
    url: soundUrl,
    async bytes(name) {
      const zipped = read.sounds?.get(name.trim());
      if (zipped) return zipped.slice().buffer as ArrayBuffer;
      const res = await fetch(soundUrl(name));
      return res.ok ? res.arrayBuffer() : null;
    },
  });
  const effectsOn = options.sound !== false;
  const makeSession = () => createSession({
    container,
    canvas: hostCanvas,
    renderSize: { width: WIDTH, height: HEIGHT },
    levels: (id) => levels.get(id),
    tiles: bundle.tiles,
    skies: (id) => skies.get(id),
    items,
    depthOf: (id) => levels.get(id)?.depth ?? 1,
    levelOrder: [...levels.keys()],
    ignoreIds: removedObjectIds(bundle),
    graphics: { ...bundle.graphics, ...options.graphics },
    atlas,
    start,
    music: bundle.music,
    party: partyDefOf(partyStatsOfBundle(bundle), options),
    tokens: options.tokens ?? startingTokens([...levels.values()]),
    hasItem: options.hasItem,
    inventory: options.inventory,
    keys: options.keys,
    pausedKeys: options.pausedKeys,
    mode: options.mode ?? (options.realtime !== undefined ? (options.realtime ? "realtime" : "turnBased") : effectiveMode(bundle.gameplay)),
    initiative: options.initiative,
    tickMs: options.tickMs ?? bundle.gameplay.tickMs,
    fluids: bundle.fluids,
    coins: bundle.coins,
    clickRange: options.clickRange ?? bundle.gameplay.clickRange,
    floatingNumbers: bundle.gameplay.floatingNumbers,
    floatingColours: { damage: bundle.gameplay.floatingDamageColour, heal: bundle.gameplay.floatingHealColour, neutral: bundle.gameplay.floatingNeutralColour },
    paletteCheck,
    partySprite: partySpriteOf(bundle),
    playSound: effectsOn ? (s) => player.playFile(s) : undefined,
  });  let session: ReturnType<typeof makeSession>;
  try {
    session = makeSession();
  } catch (e) {
    audio.destroy(); // it listens for the first click
    throw e;
  }

  const effects = effectsOn ? attachSfx(session, { sfx: () => bundle.sfx, audio, player }) : null;
  const musicBus = options.music !== false && bundle.music ? audio.bus("music") : null;
  const musicPlayer = musicBus && createMusicPlayer({
    context: musicBus.context as AudioContext,
    output: musicBus,
    cue: (id) => bundle.music?.cues.find((m) => m.cue.id === id),
    async bytes(name) {
      const zipped = read.sounds?.get(name.trim());
      if (zipped) return zipped.slice().buffer as ArrayBuffer;
      const res = await fetch(soundUrl(name));
      if (!res.ok) throw new Error(`${res.status}`);
      return res.arrayBuffer();
    },
    onMissing: (name) => console.warn(`Roguelike: couldn't load "${name}" of the music`),
  });
  if (musicPlayer) {
    session.on("music", musicPlayer.play);
    session.on("underwater", ({ under }) => musicPlayer.setUnder(under));
  }
  // Before the host's handlers, so the canvas is sized when they run.
  session.on("levelchange", fit);
  const observer = mode !== "none" && typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
  observer?.observe(container);
  for (const [type, fn] of Object.entries(options.on ?? {}))
    if (fn) session.on(type as keyof SessionEvents, fn as (e: unknown) => void);

  const teardown = () => {
    observer?.disconnect();
    effects?.destroy();
    session.destroy();
    musicPlayer?.dispose();
    audio.destroy();
    for (const url of soundUrls.values()) URL.revokeObjectURL(url);
    soundUrls.clear();
  };
  try {
    await session.ready;
  } catch (e) {
    teardown();
    throw e;
  }
  // setPaletteCheck is the editor preview's (internal); hosts set the check with load()'s options. The other two are the sound effects'.
  const { setPaletteCheck: _internal, soundSource: _source, soundObjects: _objects, ...api } = session;
  return {
    ...api, bundle, items, soundUrl,
    setVolume: (channel, volume) => audio.setVolume(channel, volume),
    setMuted: (on) => audio.setMuted(on),
    playSfx(name) {
      if (typeof name !== "string" || !name.trim()) throw new Error(`Roguelike: playSfx(name) needs a sound's name (got ${typeof name === "string" ? "an empty one" : name === null ? "null" : typeof name})`);
      return effectsOn ? player.playFile(name) : Promise.resolve(false);
    },
    destroy: teardown,
  };
}
