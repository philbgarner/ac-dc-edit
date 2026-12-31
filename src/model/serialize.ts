import { isDefaultCoinLook, normaliseCoinLook } from "./coins";
import { normaliseMaxStep } from "./maxStep";
import { normaliseRain } from "./rain";
import type { CellLayers, Facing, ItemDef, Level, Link, LinkEvent, PlacedObject, Project, TexturePackRef, ToggleValue } from "./types";
import { isRotationChoice, type RotationChoice } from "./cellRotation";
import { LAYER_KEYS, PROJECT_VERSION } from "./types";
import { normaliseItem } from "./items";
import { applyAtlasThrown, ATLAS_THROW, atlasCatalogue, healingPotionEmpty, ITEM_FRAME_NAMES, migrateToAtlasItems } from "./quality";
import { DEFAULT_GRAPHICS, defaultBrush, gameplayWithDefaults, isLevelDepth, normaliseBackground, normaliseDefaultTextures } from "./ops";
import { clampAmbient } from "./lights";
import { normalisePalette } from "../palette";
import { cleanTopHeight, topHeightByte } from "./cellTops";
import { cleanStartWater, isDefaultFluids, normaliseFluidLooks, normaliseFluids } from "./fluids";
import { normaliseEffects } from "./spriteEffects";
import { canHaveDeathEffect, normaliseDeathEffect } from "./deathEffects";
import { normaliseDialogue } from "./dialogue";
import { normaliseLevelGraph } from "./roomGraph";
import { normaliseLevelMusic, normaliseMusic, normaliseMusicPick } from "./music";
import { normaliseObjectSounds, normaliseProjectSfx } from "./sfx";
import { normaliseSounds } from "./sound";
import { levelSky, normaliseSkies, normaliseSkyWalls } from "./sky";
import { DEFAULT_DROPPED_FURNITURE, displayOf, getTrapType, isBladeTrap, isCheckpoint, MAGICAL_DEFAULT_TYPES, OLD_AXE_FRAME_DEFAULTS, REMOVED_TRAP_TYPES } from "../traps/registry";
import { isWallMounted } from "../traps/target";
import { isLinkEvent, typeEvents } from "../traps/linkEvents";

/** JSON-safe project: cell layers become base64 strings. */
export interface SerializedLevel extends Omit<Level, "cells"> {
  cells: Record<keyof CellLayers, string>;
}
export interface SerializedProject extends Omit<Project, "levels"> {
  format: "Roguelike-project";
  levels: SerializedLevel[];
}

function toBase64(arr: Uint8Array | Int8Array): string {
  const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  let s = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Cell layers as base64 strings (shared by project files and the game export). */
export function encodeCells(cells: CellLayers): Record<keyof CellLayers, string> {
  const enc = {} as Record<keyof CellLayers, string>;
  for (const k of LAYER_KEYS) enc[k] = toBase64(cells[k]);
  return enc;
}

/** Inverse of encodeCells; missing layers (added after a file was saved) start out empty. */
export function decodeCells(enc: Partial<Record<keyof CellLayers, string>>, width: number, height: number, name: string): CellLayers {
  const n = width * height;
  const raw = (k: keyof CellLayers) => {
    if (enc[k] === undefined) return new Uint8Array(n);
    const b = fromBase64(enc[k]);
    if (b.length !== n) throw new Error(`Level "${name}" layer ${k} has ${b.length} cells, expected ${n}`);
    return b;
  };
  return {
    solid: raw("solid"),
    roomId: raw("roomId"),
    floorH: new Int8Array(raw("floorH").buffer),
    ceilH: new Int8Array(raw("ceilH").buffer),
    floorTile: raw("floorTile"),
    wallTile: raw("wallTile"),
    ceilTile: raw("ceilTile"),
    // Quarter turns: mask stray bytes into 0–3.
    floorRot: raw("floorRot").map((v) => v & 3),
    wallRot: raw("wallRot").map((v) => v & 3),
    ceilRot: raw("ceilRot").map((v) => v & 3),
    // 0 = inherit, 255 = None, else a stack index; kept raw.
    topTile: raw("topTile"),
    topRot: raw("topRot").map((v) => v & 3),
    water: raw("water").map(cleanStartWater),
    // 0 = automatic, else 128 + the height.
    topH: raw("topH").map((v) => (v === 0 ? 0 : topHeightByte(v - 128))),
  };
}

export function serializeProject(project: Project): SerializedProject {
  return {
    ...structuredClone({ ...project, levels: [] }),
    format: "Roguelike-project",
    levels: project.levels.map((l) => {
      const { cells, ...rest } = l;
      return { ...structuredClone(rest), cells: encodeCells(cells) };
    }),
  };
}

/** A brush rotation toggle from a saved file: missing or malformed = disabled, a bad value = 0. */
function rotationToggle(v: unknown): ToggleValue<RotationChoice> {
  if (!v || typeof v !== "object") return { enabled: false, value: 0 };
  const t = v as { enabled?: unknown; value?: unknown };
  return { enabled: t.enabled === true, value: isRotationChoice(t.value) ? t.value : 0 };
}

/** v1 tile tables / brush textures were single names; v2 are layer stacks. */
const toStack = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((n): n is string => typeof n === "string" && n !== "") : typeof v === "string" && v ? [v] : [];

/** The brush's top texture toggle from a saved file: missing or malformed = disabled; a `null` value (None) is kept. */
function topToggle(v: unknown): ToggleValue<string[] | null> {
  if (!v || typeof v !== "object") return { enabled: false, value: [] };
  const t = v as { enabled?: unknown; value?: unknown };
  return { enabled: t.enabled === true, value: t.value === null ? null : toStack(t.value) };
}

/**
 * Project version 6 changed what Facing means on a wall object: it was the wall it is mounted on,
 * it is now the way it faces (mounted on the opposite wall). Returns copies with facing + 2 (mod 4)
 * on every wall-mounted object (see isWallMounted) except checkpoints, which are skipped as before
 * (their Facing was always the way the party faces); a missing facing counts as 0. Versioned: call it
 * once, only for data older than that change (deserializeProject for project version < 6, and
 * parseGameExport for game export version 2). Never put it in an unversioned migration, or it would
 * flip on every load.
 */
export function flipWallFacing(objects: readonly PlacedObject[]): PlacedObject[] {
  return objects.map((o) => (isWallMounted(o) && !isCheckpoint(o) ? { ...o, facing: ((((o.facing ?? 0) + 2) % 4 + 4) % 4) as Facing } : o));
}

/**
 * Before project v8 (level file 3, game export 4) a billboard trap with no `scale` drew at 0.6; now
 * every default is 1. Returns copies where such a trap (not a blade, not a door, billboard display
 * only; stairs are not included and grow to 1) gets an explicit 0.6. Never overwrites a stored scale.
 * Versioned: call it once, only for data older than that change. Never put it in migrateObjects.
 */
export function legacyTrapScale(objects: readonly PlacedObject[]): PlacedObject[] {
  return objects.map((o) =>
    o.kind === "trap" && o.scale === undefined && o.trapType !== "door" && !isBladeTrap(o) && displayOf(o) === "billboard" ? { ...o, scale: 0.6 } : o,
  );
}

/**
 * Before project v9 (level file 4, game export 5) an illusory wall was always walkable. Returns copies
 * where an illusory wall with no `blocksMovement` is pinned to false. An explicit value is never touched.
 * Versioned: call it once, only for data older than that change. Never put it in migrateObjects.
 */
export function legacyIllusionBlocks(objects: readonly PlacedObject[]): PlacedObject[] {
  return objects.map((o) =>
    o.kind === "trap" && o.trapType === "illusoryWall" && o.props.blocksMovement === undefined ? { ...o, props: { ...o.props, blocksMovement: false } } : o,
  );
}

/**
 * Before project v11 (level file 6, game export 7) an illusory wall had Hidden, Display as, Rotate and
 * an object Sprite; its Sprite is now the texture on its faces and Starts revealed is new. Returns
 * copies where every illusory wall loses `hidden`, `display`, `rotate` and `sprite` (so it uses the
 * level's default wall texture) and gets `startsRevealed: false` when it has none. An explicit
 * Starts revealed is kept; other objects are untouched. Versioned: call it once, only for data older
 * than that change. Never put it in migrateObjects.
 */
export function legacyIllusionReveal(objects: readonly PlacedObject[]): PlacedObject[] {
  return objects.map((o) => {
    if (o.kind !== "trap" || o.trapType !== "illusoryWall") return o;
    const { hidden: _hidden, display: _display, rotate: _rotate, sprite: _sprite, ...props } = o.props;
    return { ...o, props: { ...props, startsRevealed: typeof props.startsRevealed === "boolean" ? props.startsRevealed : false } };
  });
}

/**
 * Before project v12 (level file 7, game export 8) traps had no Magical setting. Returns copies where
 * every trap object (but an illusory wall) without a boolean `magical` gets its type's default (on
 * for the glyph, teleporter, flash of light and Illusory monster), so the Inspector shows what the
 * runtime does. Explicit values and other objects are untouched. Versioned: call it once, only for
 * data older than that change. Never put it in migrateObjects.
 */
export function legacyMagicalTraps(objects: readonly PlacedObject[]): PlacedObject[] {
  return objects.map((o) => {
    if (o.kind !== "trap" || o.trapType === "illusoryWall" || typeof o.props.magical === "boolean") return o;
    return { ...o, props: { ...o.props, magical: MAGICAL_DEFAULT_TYPES.has(o.trapType ?? "") } };
  });
}

/**
 * The per-object fixes for older saves, shared by project files and level files. Unversioned
 * (each fix only fires on the old shape), so it is safe on every load. Never put flipWallFacing here.
 */
export function migrateObjects(objects: PlacedObject[]): PlacedObject[] {
  return objects.map((saved) => cleanNpcDialogue(cleanObjectSounds(cleanObjectDeathEffect(cleanObjectEffects(migrateObject(saved))))));
}

/** An NPC's `props.dialogue` cleaned to a `DialogueFlow` (the old line array, with text conditions, is converted to nodes; never throws). Charts from before `opening` also get their safe lines taken off Start here; see `takeSafeLinesOffStart`. Other objects unchanged (same reference). */
export function cleanNpcDialogue(o: PlacedObject): PlacedObject {
  if (o.kind !== "npc" || !o.props || !Object.prototype.hasOwnProperty.call(o.props, "dialogue")) return o;
  return { ...o, props: { ...o.props, dialogue: normaliseDialogue(o.props.dialogue) } };
}

/**
 * A death effect (`props.deathEffect`) cleaned with normaliseDeathEffect: absent stays absent; a
 * value that cleans to nothing (malformed, "none", an unknown type) is dropped, not fatal, and so is
 * one on anything but a monster, the player start or a destructible billboard decoration
 * (canHaveDeathEffect); otherwise it is replaced with the cleaned value (settings clamped, unknown keys gone).
 */
export function cleanObjectDeathEffect(o: PlacedObject): PlacedObject {
  if (!o.props || !Object.prototype.hasOwnProperty.call(o.props, "deathEffect")) return o;
  const { deathEffect, ...rest } = o.props;
  const clean = canHaveDeathEffect(o) ? normaliseDeathEffect(deathEffect) : null;
  return { ...o, props: clean ? { ...rest, deathEffect: clean } : rest };
}

/**
 * An object's effect stack (`props.effects`) cleaned with normaliseEffects: absent stays absent, a
 * stack that cleans to nothing (malformed, or every entry unknown) is dropped, not fatal.
 */
export function cleanObjectEffects(o: PlacedObject): PlacedObject {
  if (!o.props || !Object.prototype.hasOwnProperty.call(o.props, "effects")) return o;
  const { effects, ...rest } = o.props;
  const clean = normaliseEffects(effects);
  return { ...o, props: clean.length ? { ...rest, effects: clean } : rest };
}

/** An object's own sounds (`props.sounds`) cleaned with normaliseObjectSounds: absent stays absent, and sounds that clean to nothing are dropped. */
export function cleanObjectSounds(o: PlacedObject): PlacedObject {
  if (!o.props || !Object.prototype.hasOwnProperty.call(o.props, "sounds")) return o;
  const { sounds, ...rest } = o.props;
  const clean = normaliseObjectSounds(sounds);
  return { ...o, props: clean ? { ...rest, sounds: clean } : rest };
}

/**
 * Gas clouds: a gas trap is one cell that puffs a spreading cloud. An older area gas trap loses its
 * area, end node and Lingers (`lingerTurns`; the new Cloud size / Fades over defaults apply).
 * Unversioned: only old gas has them, so it is safe on every load. Other objects unchanged (same reference).
 */
export function legacyGasTrap(o: PlacedObject): PlacedObject {
  if (o.kind !== "trap" || o.trapType !== "gas") return o;
  const hasLinger = !!o.props && Object.prototype.hasOwnProperty.call(o.props, "lingerTurns");
  if (o.area === undefined && o.to === undefined && !hasLinger) return o;
  const { lingerTurns: _l, ...props } = o.props ?? {};
  const { area: _a, to: _t, ...rest } = o;
  void _l; void _a; void _t;
  return { ...rest, props };
}

/** One object's fixes (see migrateObjects). */
function migrateObject(saved: PlacedObject): PlacedObject {
  // An area gas trap becomes one cell (before the painted-areas end-node fix below, which then skips it).
  // A pit's "Falls to level" (`fallsTo`) was removed: a pit always drops to the next level. The
  // stale prop is dropped (and the pit goes on through the fixes below, e.g. its area end node).
  let o = legacyGasTrap(saved);
  if (o.kind === "trap" && o.trapType === "pit" && "fallsTo" in o.props) {
    const { fallsTo, ...props } = o.props;
    void fallsTo;
    o = { ...o, props };
  }
  // A monster's one "Acts every" became "Moves every" (the same `speed`) and "Attacks every": a slow one stays slow at both.
  if (o.kind === "monster" && o.props.attackEvery === undefined && typeof o.props.speed === "number" && o.props.speed > 1) {
    o = { ...o, props: { ...o.props, attackEvery: o.props.speed } };
  }
  // Monsters placed before monster AI keep standing still (new placements default to "chase").
  if (o.kind === "monster" && o.props.behaviour === undefined) return { ...o, props: { ...o.props, behaviour: "static" } };
  // The scything blade became the Giant Axe Blade. Its saved default display ("floor") is dropped
  // so the axe hangs as a billboard; everything else (and a hand-set display) carries over.
  if (o.kind === "trap" && o.trapType === "scythe") {
    const { display, ...props } = o.props;
    return { ...o, trapType: "axeBlade", props: display === "floor" ? props : o.props };
  }
  // The spike trap became a sliding blade: "Spikes from" is now its Anchor, its saved default
  // display ("floor") is dropped so it stands as a billboard, and it attacks (default +2) like
  // the disc instead of allowing a save.
  if (o.kind === "trap" && o.trapType === "spikes" && o.props.anchor === undefined) {
    const { from, display, saveVs, onSave, saveTarget, ...props } = o.props;
    void saveVs; void onSave; void saveTarget;
    return { ...o, props: { ...props, anchor: typeof from === "string" ? from : "floor", attackBonus: props.attackBonus ?? 2, ...(display !== "floor" && display !== undefined ? { display } : {}) } };
  }
  // The axe's default 1/3 and extended frames were the wrong way round (it showed hanging
  // straight down first): swap them where an axe still has exactly the old defaults.
  if (o.kind === "trap" && o.trapType === "axeBlade" && o.props.midSprite === OLD_AXE_FRAME_DEFAULTS.midSprite && o.props.extendedSprite === OLD_AXE_FRAME_DEFAULTS.extendedSprite) {
    return { ...o, props: { ...o.props, midSprite: OLD_AXE_FRAME_DEFAULTS.extendedSprite, extendedSprite: OLD_AXE_FRAME_DEFAULTS.midSprite } };
  }
  // A Timer's "Countdown" (`turns`) became its Delay; Cooldown is new (absent = 0).
  if (o.kind === "trap" && o.trapType === "timer" && o.props.turns !== undefined && o.props.delay === undefined) {
    const { turns, ...props } = o.props;
    return { ...o, props: { ...props, delay: turns } };
  }
  // A falling block's "Seals passage" and Piece settings became its Dropped furniture (None
  // without Seals passage, and for blocks saved before it existed).
  if (isOldFallingBlock(o)) return { ...o, props: migrateSealProps(o.props) };
  // Areas painted before two-node footprints get an end node at their far bounding-box corner.
  if (o.to || getTrapType(o.trapType)?.footprint !== "area") return o;
  const cs = [o, ...(o.area ?? [])];
  const xs = cs.map((c) => c.x), zs = cs.map((c) => c.z);
  const x = o.x - Math.min(...xs) > Math.max(...xs) - o.x ? Math.min(...xs) : Math.max(...xs);
  const z = o.z - Math.min(...zs) > Math.max(...zs) - o.z ? Math.min(...zs) : Math.max(...zs);
  return { ...o, to: { x, z } };
}

/** The old falling block piece props, removed when they become its `furniture`. */
const OLD_SEAL_KEYS = ["sealsPassage", "sealSprite", "sealName", "sealHp", "sealBlocks"] as const;

/**
 * Falling blocks saved before Dropped furniture (no `furniture` key): their `sealsPassage` / `seal*`
 * props become an equivalent `furniture` (null = None). Unversioned (it only fires on the old
 * shape): migrateObjects runs it for projects and level files, and the runtime for game exports.
 */
export function legacySealPieces(objects: readonly PlacedObject[]): PlacedObject[] {
  return objects.map((o) => (isOldFallingBlock(o) ? { ...o, props: migrateSealProps(o.props) } : o));
}

const isOldFallingBlock = (o: PlacedObject) =>
  o.kind === "trap" && o.trapType === "fallingBlock" && !Object.prototype.hasOwnProperty.call(o.props, "furniture");

/** A falling block's props with `sealsPassage` / `seal*` turned into an equivalent `furniture` (null = None). */
function migrateSealProps(props: Record<string, unknown>): Record<string, unknown> {
  const out = { ...props };
  for (const k of OLD_SEAL_KEYS) delete out[k];
  if (props.sealsPassage !== true) return { ...out, furniture: null };
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const hp = typeof props.sealHp === "number" && Number.isFinite(props.sealHp) ? Math.min(999, Math.max(0, Math.round(props.sealHp))) : 0;
  return {
    ...out,
    furniture: {
      ...structuredClone(DEFAULT_DROPPED_FURNITURE),
      name: text(props.sealName) || "Fallen block",
      sprite: text(props.sealSprite), // blank = the trap's own sprite
      blocksMove: props.sealBlocks !== false,
      destructible: hp > 0,
      hp: Math.max(1, hp),
    },
  };
}

/**
 * Traps of a removed type (REMOVED_TRAP_TYPES, e.g. the old Release hidden monster) and every link
 * to or from them are dropped; `dropped` lists their ids. Unversioned (it only fires on the old
 * shape), so it is safe on every load: projects, level files and game exports.
 */
export function dropRemovedTraps(level: { objects: readonly PlacedObject[]; links: readonly Link[] }): { objects: PlacedObject[]; links: Link[]; dropped: string[] } {
  const dropped = level.objects.filter((o) => o.kind === "trap" && typeof o.trapType === "string" && REMOVED_TRAP_TYPES.has(o.trapType)).map((o) => o.id);
  if (!dropped.length) return { objects: [...level.objects], links: [...level.links], dropped };
  const gone = new Set(dropped);
  return {
    objects: level.objects.filter((o) => !gone.has(o.id)),
    links: level.links.filter((k) => !gone.has(k.from) && !gone.has(k.to)),
    dropped,
  };
}

/**
 * The old trigger Event param's defaults, per type (frozen here: the param is gone). A trigger saved
 * before per-link events with no `event` prop fired on these.
 */
const LEGACY_TRIGGER_EVENT: ReadonlyMap<string, string> = new Map([
  ["pressurePlate", "enter"], ["tripwire", "enter"], ["wallButton", "interact"], ["lever", "interact"], ["areaTrigger", "enter"], ["treasureTamper", "tamper"],
]);

/**
 * Per-link trigger events: the trigger's old Event moves onto each of its links. Unversioned and
 * idempotent: only a link with no (valid) `event` changes, and only the old shape lacks one.
 * - From a trigger with per-link events: the trigger's old Event (or the old default). When that is
 *   the type's only event (tripwire enter, button interact, tamper), or the source is a lever that
 *   fired on interact (or tamper: the same test), the link becomes "any" (a lever fired on every
 *   flip). Otherwise it keeps the old event: a plate's enter or leave, or a per-object legacy event
 *   such as a plate's interact (see traps/linkEvents).
 * - From anything else: "any".
 * Then the `event` prop goes from every trap. Returns new arrays; the input isn't changed.
 */
export function migrateLinkEvents(level: { objects: readonly PlacedObject[]; links: readonly Link[] }): { objects: PlacedObject[]; links: Link[] } {
  const byId = new Map(level.objects.map((o) => [o.id, o]));
  const links = level.links.map((l): Link => {
    if (!l || typeof l !== "object" || isLinkEvent(l.event)) return l;
    const { event: _bad, ...rest } = l;
    return { ...rest, event: legacyLinkEvent(byId.get(l.from)) };
  });
  const objects = level.objects.map((o) => {
    if (o.kind !== "trap" || !o.props || !Object.prototype.hasOwnProperty.call(o.props, "event")) return o;
    const { event: _event, ...props } = o.props;
    return { ...o, props };
  });
  return { objects, links };
}

/** The event an old link from `o` fires on (see migrateLinkEvents). */
function legacyLinkEvent(o: PlacedObject | undefined): LinkEvent {
  if (!o || o.kind !== "trap" || typeof o.trapType !== "string") return "any";
  const own = typeEvents(o);
  if (!own.length) return "any";
  const prop = o.props?.event;
  const old = typeof prop === "string" && prop ? prop : LEGACY_TRIGGER_EVENT.get(o.trapType) ?? "";
  if (!isLinkEvent(old) || old === "any") return "any";
  if (own.length === 1 && own[0] === old) return "any";
  if (o.trapType === "lever" && (old === "interact" || old === "tamper")) return "any";
  return old;
}

/**
 * Project 14: items that leave an empty bottle behind get `use.empty`. `table` maps an item's catalogue
 * id or sprite to the empty item's id. Items that already have an `empty` are kept; an empty-bottle
 * item missing from the catalogue is added from the atlas. Later plans add their entries to the
 * table below instead of bumping the version again.
 */
export function addEmptyBottles(items: readonly ItemDef[], table: ReadonlyMap<string, string>): ItemDef[] {
  const targets = new Set<string>();
  const out = items.map((d) => {
    const empty = table.get(d.id) ?? (d.sprite ? table.get(d.sprite) : undefined);
    if (!empty || d.use?.empty) return d;
    targets.add(empty);
    return { ...d, use: { ...d.use, empty } };
  });
  const have = new Set(out.map((d) => d.id));
  const atlas = new Map(atlasCatalogue(ITEM_FRAME_NAMES).map((d) => [d.id, d]));
  for (const id of targets) {
    const def = atlas.get(id);
    if (!have.has(id) && def) out.push(def);
  }
  return out;
}

/** Item id or sprite → empty item id, for the version 14 migration (the atlas healing potions). */
function emptyBottleTable(): Map<string, string> {
  const table = new Map<string, string>();
  for (const d of atlasCatalogue(ITEM_FRAME_NAMES)) {
    const empty = healingPotionEmpty(d);
    if (empty) { table.set(d.id, empty); table.set(d.sprite, empty); }
  }
  // The throwable potions (by id only): poison leaves the empty medium bottle, the philter of love its empty philter bottle.
  for (const [id, t] of ATLAS_THROW) table.set(id, t.empty);
  return table;
}

/** The project's texture pack (optional, unversioned): dropped when it names no pack. */
function normalisePackRef(v: unknown): TexturePackRef | undefined {
  const { id, name } = (v ?? {}) as { id?: unknown; name?: unknown };
  return typeof id === "string" && id && typeof name === "string" ? { id, name } : undefined;
}

export function deserializeProject(data: SerializedProject): Project {
  if ((data.format as string) === "Roguelike-project-zip") throw new Error("This JSON is part of a project zip: open the zip itself, which has its sounds and skies");
  if (data.format !== "Roguelike-project") throw new Error("Not a Roguelike project file");
  if (data.version > PROJECT_VERSION)
    throw new Error(`Project version ${data.version} is newer than this editor (${PROJECT_VERSION})`);
  const { format: _format, fluids: rawFluids, coins: rawCoins, skies: rawSkies, sounds: rawSounds, sfx: rawSfx, music: rawMusic, texturePack: rawPack, ...rest } = data;
  // Fluid types (optional, unversioned): cleaned; absent when they equal the built-in table.
  const fluids = normaliseFluids(rawFluids);
  // Coin sprites (optional, unversioned): cleaned; absent when they equal the default.
  const coins = normaliseCoinLook(rawCoins);
  // Skies (optional): cleaned; absent when none is left.
  const skies = normaliseSkies(rawSkies);
  // Sounds (optional, unversioned): cleaned; absent when none is left.
  const sounds = normaliseSounds(rawSounds);
  // Sound effects (optional, unversioned): cleaned; absent when none is left.
  const sfx = normaliseProjectSfx(rawSfx);
  // The music (optional, unversioned): cleaned, absent when no piece is left.
  const music = normaliseMusic(rawMusic);
  const texturePack = normalisePackRef(rawPack);
  const project: Project = {
    ...rest,
    ...(isDefaultFluids(fluids) ? {} : { fluids }),
    ...(isDefaultCoinLook(coins) ? {} : { coins }),
    ...(skies ? { skies } : {}),
    ...(sounds ? { sounds } : {}),
    ...(sfx ? { sfx } : {}),
    ...(music ? { music } : {}),
    ...(texturePack ? { texturePack } : {}),
    version: PROJECT_VERSION,
    graphics: { ...DEFAULT_GRAPHICS, ...rest.graphics },
    // `mode` stays absent in older saves: effectiveMode() derives it from `realtime`.
    gameplay: gameplayWithDefaults(rest.gameplay),
    tiles: (rest.tiles ?? []).map(toStack),
    // v2 files have no catalogue (loads as []).
    items: (rest.items ?? []).map(normaliseItem),
    brushes: rest.brushes.map((b) => {
      const brush = { ...defaultBrush(), ...b };
      // v1 brushes held a single texture name ("" = level default).
      for (const k of ["floorTile", "wallTile", "ceilTile"] as const) brush[k] = { ...brush[k], value: toStack(brush[k].value) };
      // Rotation toggles (project 13): absent in older brushes, a bad value goes back to 0.
      for (const k of ["floorRot", "wallRot", "ceilRot", "topRot"] as const) brush[k] = rotationToggle(brush[k]);
      // Top texture (unversioned): absent in older brushes = disabled; null = None.
      brush.topTile = topToggle(brush.topTile);
      // Starting water (unversioned): absent in older brushes = disabled.
      brush.water = { enabled: brush.water?.enabled === true, value: cleanStartWater(brush.water?.value) };
      // Rock top height (unversioned): absent in older brushes = disabled; null = automatic.
      const topH: unknown = brush.topH?.value;
      brush.topH = { enabled: brush.topH?.enabled === true, value: topH === null ? null : (cleanTopHeight(topH) ?? 0) };
      return brush;
    }),
    levels: data.levels.map((l) => {
      const cells = decodeCells(l.cells, l.width, l.height, l.name);
      // A removed trap type (the old Release hidden monster) goes, with its links.
      // Per-link trigger events: the trigger's old Event moves onto its links (unversioned).
      const { objects, links } = migrateLinkEvents(dropRemovedTraps({ objects: migrateObjects(l.objects), links: l.links ?? [] }));
      // A depth override is kept only when it's an integer 1..99 (absent = the level's position).
      const { depth, defaultTextures, background, ambientLight, palette, fluidLooks, graph, skyId, skyWalls, hideOuterWalls, rain, maxStep, music: rawLevelMusic, musicPick: rawMusicPick, ...level } = l;
      const dt = normaliseDefaultTextures(defaultTextures);
      const bg = normaliseBackground(background);
      // The colour palette (optional, unversioned): cleaned, or dropped when invalid so levelPalette falls back to VGA 16.
      const pal = normalisePalette(palette);
      // Fluid look overrides (optional, unversioned): cleaned, absent when nothing valid is left.
      const looks = normaliseFluidLooks(fluidLooks);
      // The generated room graph (optional, unversioned): cleaned, pruned to the level's rooms, dropped when nothing valid is left.
      const g = normaliseLevelGraph(graph, new Set(Object.keys(l.rooms ?? {}).map(Number)));
      const levelMusic = normaliseLevelMusic(rawLevelMusic, music);
      const musicPick = normaliseMusicPick(rawMusicPick, music);
      return {
        ...level, cells, objects, links, ...(isLevelDepth(depth) ? { depth } : {}), ...(dt ? { defaultTextures: dt } : {}), ...(bg ? { background: bg } : {}),
        ...(clampAmbient(ambientLight) !== undefined ? { ambientLight: clampAmbient(ambientLight) } : {}),
        ...(pal ? { palette: pal } : {}), ...(looks ? { fluidLooks: looks } : {}), ...(g ? { graph: g } : {}),
        ...(levelSky(skies, { skyId }) ? { skyId } : {}), ...(normaliseSkyWalls(skyWalls) ? { skyWalls: normaliseSkyWalls(skyWalls) } : {}),
        ...(hideOuterWalls === true ? { hideOuterWalls } : {}), ...(normaliseRain(rain) ? { rain: normaliseRain(rain) } : {}),
        ...(normaliseMaxStep(maxStep) !== undefined ? { maxStep: normaliseMaxStep(maxStep) } : {}),
        ...(levelMusic !== undefined ? { music: levelMusic } : {}),
        ...(musicPick ? { musicPick } : {}),
      };
    }),
  };
  // Before v5: the item-atlas catalogue replaces every non-atlas item, and references to them go.
  if (data.version < 5) {
    const m = migrateToAtlasItems(project.items, project.levels);
    project.items = m.items;
    project.levels = m.levels;
  }
  // Before v6: Facing on wall objects named the wall they sit on; flip it to the way they face.
  // A separate, versioned pass after the per-object fixes above (so a scythe is already an axe).
  if (data.version < 6) project.levels = project.levels.map((l) => ({ ...l, objects: flipWallFacing(l.objects) }));
  // Before v8: billboard traps with no stored scale drew at 0.6; the default is now 1, so keep their look.
  if (data.version < 8) project.levels = project.levels.map((l) => ({ ...l, objects: legacyTrapScale(l.objects) }));
  // Before v9: illusory walls were always walkable; pin the old ones so they stay that way.
  if (data.version < 9) project.levels = project.levels.map((l) => ({ ...l, objects: legacyIllusionBlocks(l.objects) }));
  // Before v11: illusory walls had Hidden, Display as, Rotate and an object Sprite; drop them, Starts revealed off.
  if (data.version < 11) project.levels = project.levels.map((l) => ({ ...l, objects: legacyIllusionReveal(l.objects) }));
  // Before v12: traps had no Magical setting; write each type's default so the Inspector shows it.
  if (data.version < 12) project.levels = project.levels.map((l) => ({ ...l, objects: legacyMagicalTraps(l.objects) }));
  // Before v14: healing potions leave an empty bottle in the pack (use.empty); the bottle of poison and philter of love are thrown (thrown, use.empty).
  // Empty bottles first (they add a missing empty-bottle item to the catalogue), then the throw effects.
  if (data.version < 14) project.items = applyAtlasThrown(addEmptyBottles(project.items, emptyBottleTable()));
  // Before v7: the palette changed; an exact old DawnBringer room colour becomes its nearest new colour.
  // Versioned (runs once), so a colour picked later that equals an old hex is never shifted.
  if (data.version < 7)
    project.levels = project.levels.map((l) => ({ ...l, rooms: Object.fromEntries(Object.entries(l.rooms).map(([id, r]) => [id, { ...r }])) }));
  return project;
}

export function projectToJson(project: Project): string {
  return JSON.stringify(serializeProject(project));
}

export function projectFromJson(json: string): Project {
  return deserializeProject(JSON.parse(json) as SerializedProject);
}
