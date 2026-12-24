/**
 * Checkpoints: which ones the party can see, which it just came up to, and the saved game's shape
 * and validation. Pure (no DOM, atomic-core or session): the session captures and restores.
 *
 * A checkpoint fires when the party's cell is within its Range (Chebyshev, a square) of it and it is
 * in line of sight (walls and closed doors block; see withinSight), on every approach: coming into
 * range from outside fires again, staying in range doesn't.
 */
import type { CellRef, Facing, Level } from "../model/types";
import { withinSight } from "../engine/fov";
import { checkpointName, checkpointRange, isCheckpoint, isRestPoint } from "../traps/registry";
import { sealPieceBlock } from "../traps/sealPiece";
import { spawnTemplateOf } from "../traps/spawn";
import { validatePartySnapshot, type PartySnapshot } from "./party";
import { validatePackSnapshot, type PackSnapshot } from "./inventory";
import { validateTokenRecord, type TokenValue } from "./tokens";
import { isRngState } from "./rng";
import { decode, fromBase64 } from "./snapshotCodec";
import type { SeenMonsters } from "./minimap";
import { MAX_PALETTE_COLORS, normaliseHex, normalisePalette } from "../palette";
import { normaliseEffects, type SpriteEffect } from "../model/spriteEffects";
import { clampTintStrength, isTintHex, type RuntimeTint } from "../model/tint";
import { normaliseDeathEffect, type DeathEffect } from "../model/deathEffects";
import { parseFluidSave, type FluidSave, type ParsedFluidSave } from "./fluidSave";
import { parseGasSave, pruneGasSave, type GasSave, type ParsedGasSave } from "./gasSave";

/**
 * The CheckpointState format this runtime writes (and the newest it reads). 3 added each level's
 * fluid; 4 added ambush copies (spawned monsters) and rest point uses; 5 added each level's gas
 * clouds; 6 added each level's sea and the host's sea override (in its fluid). 2 to 5 still load.
 */
export const CHECKPOINT_VERSION = 6;

/** One visited level in a CheckpointState. */
export interface CheckpointLevelState {
  /** The level's simulator state (Simulator.snapshot(): traps, loot, floor items, monsters, signs, timers). */
  sim: unknown;
  /** Pushed furniture: [object id, x, z]. */
  moved: [string, number, number][];
  /** Doors: [door id, open, locked]. */
  doors: [string, boolean, boolean][];
  /** The minimap's explored cells (one byte per cell, base64), or null before any were tracked. */
  explored: string | null;
  /** The minimap's remembered monsters (encoded Map of id → { x, z, hostile }). */
  seen: unknown;
  /** The level's colour palette when the host set one (setPalette): 1-255 `#rrggbb`. Absent = the level's exported palette. */
  palette?: string[];
  /**
   * Effect stacks the host set on this level (setEffects, addEffect...): [target id, stack]. An
   * empty stack is a stack the host cleared. Absent = none (every billboard shows its authored stack).
   */
  effects?: [string, SpriteEffect[]][];
  /**
   * Tints the host set on this level (setTint): [target id, `#rrggbb`, strength 0..1]. Absent =
   * none (every billboard shows its authored tint).
   */
  tints?: [string, string, number?][];
  /**
   * Death effects the host set on this level (setDeathEffect): [monster, furniture, piece or falling block id, effect]; `{ type: "none" }`
   * is an override that turns the animation off. Absent = none (every monster dies as authored).
   */
  deathEffects?: [string, DeathEffect | { type: "none" }][];
  /**
   * The level's fluid world (water, sand, host water...): exact masses, types
   * and drowning dice (see FluidSave). Absent = dry (and always absent in version 2).
   */
  fluid?: FluidSave;
  /** Rest point uses spent on this level: [rest point id, uses]. Absent = none (and always absent before version 4). */
  rests?: [string, number][];
  /** The level's gas clouds (see GasSave). Absent = none (and always before version 5). */
  gas?: GasSave;
}

/**
 * A saved game, as plain versioned JSON (getLastCheckpoint(); the "checkpoint" event says when a new
 * one was taken). A host can store it (e.g. JSON.stringify into localStorage) and hand it back to
 * restoreCheckpoint().
 */
export interface CheckpointState {
  version: number;
  /** The checkpoint that fired. */
  checkpoint: { id: string; levelId: string; name: string };
  /** Where the party stood (and faced) when it fired: a restore puts it back there. */
  at: { levelId: string; x: number; z: number; facing: Facing };
  turn: number;
  /** The session's rng state (null when the host supplied its own rng). */
  rng: number | null;
  /** The party's HP pool and stats. */
  party: PartySnapshot;
  pack: PackSnapshot;
  tokens: Record<string, TokenValue>;
  /** Checkpoint ids the party was in range of, so a restore doesn't fire again at once. */
  inside: string[];
  /** Every visited level, by level id. */
  levels: Record<string, CheckpointLevelState>;
}

/** The checkpoints (ids, placement order) on `level` that `player` is within range of, in sight. */
export function checkpointsInSight(level: Level, player: CellRef, isOpaque: (x: number, z: number) => boolean): string[] {
  return level.objects
    .filter((o) => isCheckpoint(o) && withinSight(player, o, checkpointRange(o), isOpaque))
    .map((o) => o.id);
}

/** The ids in `nowInside` that weren't in `prevInside`: just approached (in `nowInside`'s order). */
export function enteredCheckpoints(prevInside: ReadonlySet<string>, nowInside: readonly string[]): string[] {
  return nowInside.filter((id) => !prevInside.has(id));
}

/** A checkpoint's display name by id on a level (blank name = "Checkpoint"). */
export function checkpointNameOn(level: Level, id: string): string {
  const o = level.objects.find((k) => k.id === id);
  return o ? checkpointName(o) : "Checkpoint";
}

/** One level of a parsed checkpoint, decoded and checked against the level. */
export interface ParsedCheckpointLevel {
  level: Level;
  sim: unknown;
  moved: Map<string, CellRef>;
  doors: Map<string, { open: boolean; locked: boolean }>;
  explored: Uint8Array | null;
  seen: SeenMonsters;
  /** A host-set colour palette (lowercase `#rrggbb`), when saved. */
  palette?: string[];
  /** Host-set effect stacks by target id (cleaned), when saved. */
  effects?: Map<string, SpriteEffect[]>;
  /** Host-set tints by target id (lowercase colour, strength 0..1), when saved. */
  tints?: Map<string, RuntimeTint>;
  /** Host-set death effects by monster id (cleaned; "none" = no animation), when saved. */
  deathEffects?: Map<string, DeathEffect | "none">;
  /** The level's fluid, decoded and checked (version 3), when saved. */
  fluid?: ParsedFluidSave;
  /** Rest point uses spent, by rest point id (version 4), when any. */
  rests?: Map<string, number>;
  /** The level's gas clouds (version 5), when saved and usable (forgiving: bad or resized gas is dropped). */
  gas?: ParsedGasSave;
}

export interface ParsedCheckpoint {
  /** A deep copy of the validated input. */
  state: CheckpointState;
  levels: Map<string, ParsedCheckpointLevel>;
}

export interface CheckpointContext {
  levels: (id: string) => Level | undefined;
  /** The pack's slot count. */
  packSize: number;
  /**
   * Is `id` a party target on `level` (a player start id, whose tint and effects are the party
   * sprite's and may live on another level)? Such ids' tints, effects and death effects are kept.
   */
  isPartyTarget?: (level: Level, id: string) => boolean;
}

function fail(msg: string): never {
  throw new Error(`Roguelike: ${msg}`);
}
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const inBounds = (level: Level, x: unknown, z: unknown) => isInt(x) && isInt(z) && x >= 0 && z >= 0 && x < level.width && z < level.height;

/**
 * Check a stored checkpoint against this game (throws a readable Error on the first problem, so
 * a host can show it): version, shapes, level ids, cells in bounds, the party, pack size, token
 * values, fog size. Data for objects the level no longer has (pushed furniture, doors, remembered
 * monsters, tints, effects, death effects, gas clouds) is dropped, so a save keeps loading after the
 * level is edited. The simulators' own data is checked (and forgets deleted objects the same way)
 * when the session builds them from it (see SimulatorOptions.from). Changes nothing.
 */
export function parseCheckpointState(input: unknown, ctx: CheckpointContext): ParsedCheckpoint {
  if (!isObject(input)) fail("checkpoint must be an object (a getLastCheckpoint() value)");
  const s = input as Record<string, unknown>;
  if (!isInt(s.version) || s.version < 1) fail(`checkpoint has no valid version (got ${String(s.version)})`);
  if ((s.version as number) < 2) fail(`checkpoint version ${String(s.version)} is from before the single-party combat and can't be restored (start again or use a newer save)`);
  if ((s.version as number) > CHECKPOINT_VERSION) fail(`checkpoint version ${String(s.version)} is newer than this runtime supports (${CHECKPOINT_VERSION})`);

  const levelOf = (id: unknown, what: string): Level => {
    if (typeof id !== "string" || !id) return fail(`checkpoint ${what} needs a level id`);
    return ctx.levels(id) ?? fail(`checkpoint ${what} is on level "${id}", which this game doesn't have`);
  };

  if (!isObject(s.checkpoint)) fail("checkpoint.checkpoint must be an object { id, levelId, name }");
  const cp = s.checkpoint as Record<string, unknown>;
  if (typeof cp.id !== "string" || typeof cp.name !== "string") fail("checkpoint.checkpoint needs a text id and name");
  levelOf(cp.levelId, "checkpoint.checkpoint");

  if (!isObject(s.at)) fail("checkpoint.at must be an object { levelId, x, z, facing }");
  const at = s.at as Record<string, unknown>;
  const atLevel = levelOf(at.levelId, "position (at)");
  if (!inBounds(atLevel, at.x, at.z)) fail(`checkpoint position (${String(at.x)}, ${String(at.z)}) is outside level "${atLevel.name || atLevel.id}"`);
  if (at.facing !== 0 && at.facing !== 1 && at.facing !== 2 && at.facing !== 3) fail(`checkpoint facing must be 0, 1, 2 or 3 (got ${String(at.facing)})`);

  if (!isInt(s.turn) || s.turn < 0) fail(`checkpoint turn must be a whole number of at least 0 (got ${String(s.turn)})`);
  if (s.rng !== null && !isRngState(s.rng)) fail(`checkpoint rng must be null or a whole number from 0 to 4294967295 (got ${String(s.rng)})`);
  validatePartySnapshot(s.party);
  validatePackSnapshot(s.pack, ctx.packSize);
  validateTokenRecord(s.tokens);
  if (!Array.isArray(s.inside) || !s.inside.every((id) => typeof id === "string")) fail("checkpoint.inside must be a list of checkpoint ids");

  if (!isObject(s.levels)) fail("checkpoint.levels must be an object of level id → level state");
  const levels = new Map<string, ParsedCheckpointLevel>();
  const rawLevels = s.levels as Record<string, unknown>;
  for (const levelId of Object.keys(rawLevels)) {
    const level = levelOf(levelId, "data");
    const name = level.name || level.id;
    const l = rawLevels[levelId];
    if (!isObject(l)) return fail(`checkpoint data for level "${name}" must be an object`);
    if (!own(l, "sim")) fail(`checkpoint data for level "${name}" has no simulator state`);
    const ids = new Set(level.objects.map((o) => o.id));
    const unknown = (id: unknown) => fail(`checkpoint data doesn't match level "${name}" (unknown object ${String(id)})`);
    /** An ambush copy (`<templateId>~spawn<n>`) whose template monster is still on the level. */
    const isCopy = (id: string) => {
      const t = spawnTemplateOf(id);
      return t !== undefined && level.objects.some((o) => o.id === t && o.kind === "monster");
    };
    /** Can a host-set tint, effect stack or death effect on `id` still apply? Floor items ("item:<uid>") are kept. */
    const isTarget = (id: string) => id.startsWith("item:") || ids.has(id) || !!sealPieceBlock(level, id) || isCopy(id) || !!ctx.isPartyTarget?.(level, id);

    if (!Array.isArray(l.moved)) fail(`checkpoint data for level "${name}" moved must be a list`);
    const moved = new Map<string, CellRef>();
    for (const m of l.moved as unknown[]) {
      if (!Array.isArray(m) || m.length !== 3 || typeof m[0] !== "string") return fail(`checkpoint data for level "${name}" has a bad moved entry`);
      // Furniture deleted since the save is forgotten. A pushed falling-block piece (`<blockId>~seal<n>`,
      // never in level.objects) is kept while its block still drops furniture (as the simulator does).
      if (!ids.has(m[0]) && !sealPieceBlock(level, m[0])) continue;
      if (!inBounds(level, m[1], m[2])) fail(`checkpoint data moves ${m[0]} outside level "${name}"`);
      moved.set(m[0], { x: m[1] as number, z: m[2] as number });
    }

    if (!Array.isArray(l.doors)) fail(`checkpoint data for level "${name}" doors must be a list`);
    const doors = new Map<string, { open: boolean; locked: boolean }>();
    for (const d of l.doors as unknown[]) {
      if (!Array.isArray(d) || d.length !== 3 || typeof d[0] !== "string" || typeof d[1] !== "boolean" || typeof d[2] !== "boolean")
        return fail(`checkpoint data for level "${name}" has a bad door entry (expected [id, open, locked])`);
      if (!ids.has(d[0])) continue; // a door deleted since the save
      doors.set(d[0], { open: d[1], locked: d[2] });
    }

    let explored: Uint8Array | null = null;
    if (l.explored !== null) {
      if (typeof l.explored !== "string") fail(`checkpoint data for level "${name}" explored must be base64 text or null`);
      explored = fromBase64(l.explored as string, `level "${name}" explored`);
      if (explored.length !== level.width * level.height) fail(`checkpoint data for level "${name}" has a map of the wrong size (the level was resized)`);
    }

    const seenRaw = decode(l.seen, `level "${name}" seen`);
    if (!(seenRaw instanceof Map)) return fail(`checkpoint data for level "${name}" seen must be an encoded map`);
    const seen: SeenMonsters = new Map();
    for (const [id, e] of seenRaw) {
      if (typeof id !== "string") unknown(id);
      // A monster deleted since the save is forgotten; an ambush copy is kept while its template is on the level.
      if (!ids.has(id as string) && !isCopy(id as string)) continue;
      if (!isObject(e) || !inBounds(level, e.x, e.z) || typeof e.hostile !== "boolean") fail(`checkpoint data for level "${name}" has a bad remembered monster ${String(id)}`);
      const m = e as { x: number; z: number; hostile: boolean };
      seen.set(id as string, { x: m.x, z: m.z, hostile: m.hostile });
    }

    let palette: string[] | undefined;
    if (l.palette !== undefined) {
      const raw = l.palette;
      if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_PALETTE_COLORS || !raw.every((c) => normaliseHex(c) !== undefined))
        fail(`checkpoint data for level "${name}" palette must be a list of 1 to ${MAX_PALETTE_COLORS} "#rrggbb" colours`);
      palette = normalisePalette(raw);
    }

    // Effect stacks: optional and forgiving. Entries that aren't [id, array] are dropped and each
    // stack is cleaned (normaliseEffects); a later entry for the same id wins.
    let effects: Map<string, SpriteEffect[]> | undefined;
    if (Array.isArray(l.effects)) {
      effects = new Map();
      for (const e of l.effects as unknown[]) {
        if (!Array.isArray(e) || e.length !== 2 || typeof e[0] !== "string" || !e[0] || e[0].length > 200 || !Array.isArray(e[1])) continue;
        if (!isTarget(e[0])) continue;
        effects.set(e[0], normaliseEffects(e[1]));
      }
    }

    // Tints: optional and forgiving. Entries without a valid id and `#rrggbb` colour are dropped, the
    // strength is clamped (missing = 1); a later entry for the same id wins.
    let tints: Map<string, RuntimeTint> | undefined;
    if (Array.isArray(l.tints)) {
      tints = new Map();
      for (const t of l.tints as unknown[]) {
        if (!Array.isArray(t) || typeof t[0] !== "string" || !t[0] || t[0].length > 200 || !isTintHex(t[1])) continue;
        if (!isTarget(t[0])) continue;
        tints.set(t[0], { tint: t[1].toLowerCase(), strength: clampTintStrength(t[2]) });
      }
    }

    // Death effects: optional and forgiving. Entries without a valid id, or whose effect neither
    // cleans (normaliseDeathEffect) nor is { type: "none" }, are dropped; a later entry for the same id wins.
    let deathEffects: Map<string, DeathEffect | "none"> | undefined;
    if (Array.isArray(l.deathEffects)) {
      deathEffects = new Map();
      for (const e of l.deathEffects as unknown[]) {
        if (!Array.isArray(e) || e.length !== 2 || typeof e[0] !== "string" || !e[0] || e[0].length > 200) continue;
        if (!isTarget(e[0])) continue;
        if (isObject(e[1]) && e[1].type === "none") { deathEffects.set(e[0], "none"); continue; }
        const clean = normaliseDeathEffect(e[1]);
        if (clean) deathEffects.set(e[0], clean);
      }
    }

    // Fluid (version 3): strict, like the fog (a bad one would restore the wrong water). Ignored in version 2.
    let fluid: ParsedFluidSave | undefined;
    if ((s.version as number) >= 3 && l.fluid !== undefined && l.fluid !== null) {
      // The sea came with version 6: an older save's fluid has none.
      const raw = (s.version as number) >= 6 || !isObject(l.fluid) ? l.fluid : { ...l.fluid, sea: undefined, seaHost: undefined, seaSeen: undefined };
      fluid = parseFluidSave(raw, level.width, level.height, `level "${name}"`);
    }

    // Rest point uses (version 4): optional and forgiving. Only [rest point id on the level, whole number >= 1] is kept.
    let rests: Map<string, number> | undefined;
    if (Array.isArray(l.rests)) {
      rests = new Map();
      for (const r of l.rests as unknown[]) {
        if (!Array.isArray(r) || r.length !== 2 || typeof r[0] !== "string" || !Number.isInteger(r[1]) || (r[1] as number) < 1) continue;
        const id = r[0];
        if (!level.objects.some((o) => o.id === id && isRestPoint(o))) continue;
        rests.set(id, r[1] as number);
      }
    }

    // Gas clouds (version 5): forgiving, never fatal: anything unusable (or a resized level) means no gas.
    // A cloud whose gas trap was deleted since the save is dropped.
    let gas: ParsedGasSave | undefined;
    if ((s.version as number) >= 5 && l.gas !== undefined && l.gas !== null) {
      const parsedGas = parseGasSave(l.gas, level.width, level.height);
      gas = parsedGas ? pruneGasSave(parsedGas, (id) => level.objects.some((o) => o.id === id && o.kind === "trap" && o.trapType === "gas")) ?? undefined : undefined;
    }

    levels.set(levelId, {
      level, sim: l.sim, moved, doors, explored, seen, ...(palette ? { palette } : {}), ...(effects?.size ? { effects } : {}), ...(tints?.size ? { tints } : {}),
      ...(deathEffects?.size ? { deathEffects } : {}), ...(fluid ? { fluid } : {}), ...(rests?.size ? { rests } : {}), ...(gas ? { gas } : {}),
    });
  }
  if (!levels.has(at.levelId as string)) fail(`checkpoint has no data for its own level "${String(at.levelId)}"`);

  // A JSON copy: it is JSON data by now, and the host keeps its own object.
  return { state: JSON.parse(JSON.stringify(input)) as CheckpointState, levels };
}
