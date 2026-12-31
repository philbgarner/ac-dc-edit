/**
 * A playable game session: one first-person LiveLevel at a time, the trap
 * simulators and pushed-furniture positions for every level visited, HP and
 * the turn counter. Framework-free (no React, no editor store), so the
 * editor's preview and the standalone runtime (src/runtime/index.ts) share
 * exactly the same game rules.
 *
 * Input goes through act(); the optional built-in keyboard bindings are just
 * one caller. Everything that happens is reported through on(...) events, so
 * the host draws its own HUD and decides what death, broadcasts etc. mean.
 *
 * Play modes (PlayMode). Turn-based: a turn passes when the player acts.
 * Realtime: an idle turn also passes every `tickMs` while the player stands
 * still, so trap timers keep counting; acting ends the current tick early (the
 * action runs at once and the idle countdown restarts), so moving is never
 * delayed. Auto (the default): realtime while exploring, turn-based while a
 * fight is on. Presses that arrive while an action is still resolving are
 * queued (one deep). The idle clock stops while paused, dead or loading.
 *
 * Debugging (the editor preview's debug pane uses these; any host may): pause() also freezes the
 * level's visual-only animations, step() runs one action while paused, inspect() snapshots every
 * monster, trap and container, and patchMonster()/patchObject() change their runtime state.
 * atomic-core itself always runs turn-based; the session owns the clock (see
 * ./clock).
 *
 * Combat: after every turn the simulator's engaged monsters feed an encounter
 * (./encounter), which rolls initiative when a fight starts. Monsters that beat
 * the party get an opening strike (one extra turn with no party action); from
 * then on monsters act in initiative order, and the fight ends when nothing is
 * engaged any more. It's tracked in every mode; only "auto" changes the clock.
 *
 * Melee: the party attacks a monster by walking into it (a hostile one; a peaceful one is in the
 * way, a charmed one swaps places), by interacting with the faced monster, or by clicking one on an
 * orthogonal neighbour (the party turns to face it first; a strafe or backstep into one does too).
 * Each attack is one game turn: the simulator resolves it first (TurnInput.attack), so a monster
 * killed by it never strikes back, then the monsters act.
 *
 * Inventory: the runtime owns the party's pack (./inventory): a fixed number of slots (even = left,
 * odd = right) that persists across levels and empties on restart(). Interact picks up everything in
 * reach (a turn); clicking a reachable floor item picks it up at once (no turn). useItem()/dropItem()
 * each pass a turn.
 *
 * Checkpoints (../runtime/checkpoint): coming within a Checkpoint object's range, in sight, saves the
 * whole game (every visited level, party, pack, tokens, turn, rng, position) once the action has
 * settled and no fight is on. getLastCheckpoint() hands it to the host as JSON; restoreCheckpoint()
 * puts it (or a stored one) back. Doors are remembered per level, so revisits keep them as left.
 */
import { attachKeybindings, isWalkableCell, type DungeonHandle, type VoxelPour } from "atomic-core";
import type { CellRef, Facing, GraphicsSettings, ItemDef, ItemSpell, Level, ObjectKind, PlacedObject, PlayMode } from "../model/types";
import { isSnapped, isTripwire } from "../engine/tripwire";
import { canDisarmNow, disarmBlock, disarmCandidates, reachCells, reachable as disarmReach, type DisarmBlock } from "../traps/disarm";
import { withCleanLook } from "../model/items";
import { createLiveLevel, ITEM_ID_PREFIX, PARTY_SPRITE_ID, placedItemEffects, yawToFacing, type LiveLevel } from "../engine/liveLevel";
import { clampTintStrength, isTintHex, plateTintOf, type RuntimeTint } from "../model/tint";
import {
  effectsOf, hasEffects, isEffectType, isValidEffectId, MAX_EFFECTS, moveEffectTo, nextEffectId, normaliseEffects,
  patchEffectParams, removeEffect as removeEffectFrom, setEffectEnabledIn, type SpriteEffect, type SpriteEffectInput,
} from "../model/spriteEffects";
import { partySpriteConfigOf, partySpriteState, partySpriteVisible, type PartySpriteConfig, type PartySpriteState } from "../model/partySprite";
import type { AtlasBundle } from "../engine/placeholderAtlas";
import { checkPaletteFor, type PaletteCheckSetting } from "../engine/paletteCheck";
import { levelPalette, MAX_PALETTE_COLORS, normaliseHex } from "../palette";
import {
  coinFields, itemFromDef,
  channelOf, createSimulator, FACING_STEP, objectLabel, PARTY_ID, type Combatant, type CombatRoll, type DoorOp, type FloorItem, type FurnitureState, type FurnitureStatePatch, type ItemFound, type LootFound, type LootState,
  type LootStatePatch, type MonsterCast, type MonsterPatch, type MonsterState, type SimEvent, type SimEventKind, type Simulator, type TrapState,
  type TrapStatePatch,
} from "../traps/simulate";
import { BLANK_SPRITE, FLIP_SUFFIX, rotatedSprite, spriteForObject } from "../engine/placeholderAtlas";
import { asLeft, droppedPieces, spriteProp, withPieces } from "./asLeft";
import { normaliseCoinLook, type CoinLook } from "../model/coins";
import { tooSteep } from "../model/maxStep";
import { conditionAreas, knowsArea, levelCue, levelStems, type ProjectMusic } from "../model/music";
import { areaNames, enterOrder, musicAreasAt, type MusicArea } from "./musicAreas";
import { blockedBy, blockedText, blockerName, standingAt, type BlockedBy } from "./blocker";
import { displayOf, dormantOf, isBladeTrap, isDestructible, isRestPoint, isSign, npcName, restPointName, QUEST_CHANNEL, SIGN_CHANNEL, spriteRotationOf, tintable, type LevelCellValue } from "../traps/registry";
import { createBladeAnimator, type BladeAnimator } from "./bladeAnimator";
import { DISC_OUT, slideOut, slidesOut } from "../traps/bladeAnim";
import { isValidDice, parseDice, rollDice, rollDie, type Rng } from "../traps/dice";
import type { SkyImages } from "../engine/skyTexture";
import { clampUnderwater } from "../model/underwater";
import { clampBumpAmount, clampClickRange, clampCornerShading, DEFAULT_CLICK_RANGE, floatingColoursOf, PLAY_MODES } from "../model/ops";
import { visibleWithin, withinSight } from "../engine/fov";
import { effectiveDisplay, footprintCells, mountWallCell, onOpenSide } from "../traps/target";
import { canHaveDeathEffect, deathEffectOf, normaliseDeathEffect, type DeathEffect, type DeathEffectInput, type DeathEffectType } from "../model/deathEffects";
import { visionBlockerCells } from "../traps/furnitureSight";
import { fallTarget, sunkenPitCells } from "../model/pitFall";
import { furnitureLook, furnitureStage, type FurnitureStage } from "../traps/furnitureLook";
import { dropsFurniture, isSealPieceId, leavesDebris, sealBlockIdOf, sealPieceBlock, sealPieceFor, sealPieceId, sealPieceIndex, sealPieceOf } from "../traps/sealPiece";
import { illusionBlocks, illusionLook } from "../traps/illusion";
import { normaliseObjectSounds, type ObjectSounds } from "../model/sfx";
import { givesLight, isPlacedLight, lightOf, toCellLight } from "../model/lights";
import { fluidDamageType, FLUID_LEVELS_PER_STEP, normaliseFluids, viewUnderLevels, type FluidTypeDef } from "../model/fluids";
import { eyeFromOffset } from "../model/cameraOffset";
import { createFluidWorld, drainCapLevels, fluidElevation, fluidSolidMask, type FluidTap, type FluidWorld, type FluidWorldType } from "./fluid";
import { samePours, sourcePours } from "./fluidPours";
import { foamMinDrops } from "../engine/fluidLook";
import { dryFluidSave, type ParsedFluidSave } from "./fluidSave";
import { hostSea, placedSea, placedTide, type SeaInput, type SeaTarget } from "./sea";
import type { TideInfo, TidePhase } from "./tide";
import { createGasWorld, type GasWorld } from "./gasCloud";
import type { ParsedGasSave } from "./gasSave";
import { gasVariant, type GasAt } from "../traps/gas";
import { overCheck, type SkillCheck } from "../traps/skillcheck";
import type { RollStop } from "../traps/roll";
import { spawnTemplateOf } from "../traps/spawn";
import { ambushTemplates, restParamsOf, restPointToUse, restRefusal, restShare, usesLeft, type RestAmbusher, type RestPhase, type RestRefusal, type RestStopReason } from "./rest";
import { DETECT_MAGIC_RADIUS, MAX_DETECT_MAGIC_RADIUS, NO_MAGIC_TEXT, type MagicFound } from "../traps/detectMagic";
import { clickedDecoration, clickUses, resolveClick, signClickReads, smashTarget, wallTriggerAt } from "./clickTarget";
import { planPush, pushableAt, trapDestroyerAt } from "./push";
import { createEmitter } from "./events";
import { createTrapFx, type TrapFxPlayer } from "./trapFx";
import { clampTickMs, clockShouldRun, createActionQueue, createTurnClock } from "./clock";
import { createEncounter, type InitiativeEntity, type InitiativeEntry, type InitiativeOptions } from "./encounter";
import { createTokens, type TokenChange, type TokenOp, type TokenValue } from "./tokens";
import { leadsTo, normaliseDialogue, pickLine, type DialogueFlow, type DialogueLine } from "../model/dialogue";
import { answerChoice, nextLine, talkView, type TalkEndReason, type TalkVia, type TalkView } from "./talk";
import { itemDisplayName } from "../model/quality";
import { DAMAGE_TYPES, DEFAULT_MELEE_DAMAGE_TYPE, isDamageType, type DamageType, type Hit } from "../model/damage";
import { roomGraphView, type RoomGraph } from "../model/roomGraph";
import { COMBAT_STAT_DEFAULTS, createParty, type HpChange, type PartyDef, type StatChange } from "./party";
import { matchingKey, tokenUnlocks } from "./keys";
import { describeHover, type HoverObject } from "./hover";
import { createInventory, diffInventory, gpOf, itemThrowEffect, itemThrownOf, itemUseEffect, itemUseOf, bareItem, type CastResult, type DropResult, type InventoryEntry, type InventoryOptions, type SpellHit, type SpellResult, type SpellTarget, type ThrowResult, type UseResult } from "./inventory";
import { castText, chargesLeft, fullCharges, itemSpellOf, MAX_SPELL_CHARGES, spellDice, spellNeedsTarget, spellRange } from "../model/spells";
import { equipSlotOf, gearTotals, resistHit, staleEquipped, type GearTotals } from "../model/gear";
import { isTyping } from "./isTyping";
import { attachLookInput, lookKeys } from "./lookInput";
import { clampPitch, pitchLimits, restingPitch } from "../model/cameraPitch";
import { createStateRng } from "./rng";
import { TOSS_MS } from "./toss";
import { encode, toBase64 } from "./snapshotCodec";
import { CHECKPOINT_VERSION, checkpointNameOn, checkpointsInSight, enteredCheckpoints, parseCheckpointState, type CheckpointLevelState, type CheckpointState } from "./checkpoint";
import {
  mergeExplored, MINIMAP_SIZE, renderMinimap, resolveDefaultColors, resolveMinimapColors, updateSeenMonsters,
  type MinimapColors, type MinimapInput, type ResolvedColors, type SeenMonsters,
} from "./minimap";

/** How far out (fraction of its travel) a broken sliding blade is stuck. */
const JAMMED_OUT = 1 / 3;
/** Real time (ms) past a party death effect's duration after which a wait on it gives up (a hidden tab stops animation frames). */
const PARTY_DEATH_SAFETY_MS = 1000;

export const ACTIONS = [
  "moveForward", "moveBackward", "strafeLeft", "strafeRight", "turnLeft", "turnRight", "interact", "wait",
] as const;
export type Action = (typeof ACTIONS)[number];
/** Action → KeyboardEvent.code values (e.g. "KeyW", "ArrowUp"). */
export type KeyMap = Record<Action, string[]>;

export const DEFAULT_KEYS: KeyMap = {
  moveForward: ["KeyW", "ArrowUp"],
  moveBackward: ["KeyS", "ArrowDown"],
  strafeLeft: ["KeyA"],
  strafeRight: ["KeyD"],
  turnLeft: ["KeyQ", "ArrowLeft"],
  turnRight: ["KeyE", "ArrowRight"],
  interact: ["KeyF", "Space", "Enter"],
  wait: ["Period"],
};

/** The party stats melee reads (from the player start, overridable with setStat), with their defaults. */
export { COMBAT_STAT_DEFAULTS };

export const DEFAULT_TICK_MS = 250;

export type { PlayMode };
export { PLAY_MODES };
export const DEFAULT_PLAY_MODE: PlayMode = "auto";

/**
 * Why a fight ended. "resolved": the last engaged monster stopped pursuing (gave up, lost the party,
 * went home or turned peaceful). "monsterdeath": the last engaged monster just died. "death": the
 * party died. "levelchange" (stairs, teleport, a pit fall, host travel), "restart" and "checkpoint" (a restore) cut the fight short.
 */
/** What respawn() did: "checkpoint" restored the last checkpoint, "restart" started over (there was none). */
export type RespawnResult = "checkpoint" | "restart";

export type CombatOverReason = "resolved" | "monsterdeath" | "death" | "levelchange" | "restart" | "checkpoint";

/** `data` of a "combat_initiative" log line: the initiative order the text lists, highest first. */
export interface CombatInitiativeData {
  turn: number;
  /** As getState().initiative. The party is one entry (id "party"). */
  order: InitiativeEntry[];
  /** The monsters that beat the party and get the opening strike. */
  ahead: string[];
}

/** A monster named in a "combat_over" line. */
export interface CombatOverMonster {
  id: string;
  name: string;
  /** It died (as opposed to disengaging, or still fighting when the fight was cut short). */
  died: boolean;
}

/** `data` of a "combat_over" log line. */
export interface CombatOverData {
  turn: number;
  reason: CombatOverReason;
  /**
   * The monster that ended it: for "monsterdeath" the one that died, for "resolved" the one that
   * disengaged. Null for "death", "levelchange", "restart" and "checkpoint".
   */
  monster: CombatOverMonster | null;
  /**
   * Every monster involved: for "resolved"/"monsterdeath" all that dropped out on the final turn
   * (usually just `monster`); otherwise the ones still fighting when it was cut short.
   */
  monsters: CombatOverMonster[];
}

export type LogLine =
  | { kind: SimEventKind | "info" | "blocked"; text: string; levelId: string | null }
  | { kind: "combat_initiative"; text: string; levelId: string | null; data: CombatInitiativeData }
  | { kind: "combat_over"; text: string; levelId: string | null; data: CombatOverData };

export interface Location {
  levelId: string;
  x: number;
  z: number;
  facing: Facing;
}

/**
 * Why a level was (re)built. "checkpoint": restoreCheckpoint() put the party back at a saved checkpoint.
 * "fall": the party fell through a pit to the level below (after the pit's "damage" event).
 */
export type TravelReason = "start" | "stairs" | "teleport" | "restart" | "host" | "rebuild" | "checkpoint" | "fall";

/**
 * Why an "inspect" event fired. "patch": patchMonster()/patchObject() changed something (`id`).
 * "settled": an action finished while paused (so `busy` is false again and a pause is now complete).
 * "click": a billboard was clicked while paused (`id` = its object id, or `uid` for a floor item).
 */
export type InspectReason = "patch" | "settled" | "click";

/** A monster on the current level, as inspect() sees it (copies). */
export interface MonsterSnapshot {
  id: string;
  name: string;
  /** The placed object, with its authored props. */
  object: PlacedObject;
  state: MonsterState;
  /** Its initiative entry while it's in the fight. */
  initiative?: InitiativeEntry;
}

/** A trap or trigger on the current level, as inspect() sees it (copies). */
export interface TrapSnapshot {
  id: string;
  trapType: string;
  name: string;
  object: PlacedObject;
  state: TrapState;
  /** Doors only: the door's live state (doors live in atomic-core, not the simulator). */
  door?: { open: boolean; locked: boolean };
  /** Logic gates only: the operation and the inputs (its output is `state.on`). */
  gate?: GateSnapshot;
}

/**
 * A logic gate's inputs, as inspect() sees them: one per source linked into it, in link order. `on`:
 * the input counts as on now; `until`: the last turn a momentary input counts (absent when off,
 * latched, or held by a plate, lever or gate).
 */
export interface GateSnapshot {
  op: "and" | "or" | "not";
  inputs: { from: string; name: string; on: boolean; until?: number }[];
}

/** A loot container on the current level, as inspect() sees it (copies). */
export interface LootSnapshot {
  id: string;
  name: string;
  object: PlacedObject;
  state: LootState;
}

/** A destructible decoration on the current level, as inspect() sees it (copies). */
export interface FurnitureSnapshot {
  id: string;
  name: string;
  object: PlacedObject;
  state: FurnitureState;
}

/** getState() plus everything on the current level with its runtime state. All copies. */
export interface SessionSnapshot extends SessionState {
  monsters: MonsterSnapshot[];
  traps: TrapSnapshot[];
  loot: LootSnapshot[];
  /** Destructible furniture (decorations with Destructible on) only. */
  furniture: FurnitureSnapshot[];
  floor: (FloorItem & { reachable: boolean })[];
  /** Ids of the monsters engaged with the party, in placement order. */
  engaged: string[];
  /** Every broadcast/receiver/alarm channel and monster alert/death channel on the level, sorted. */
  channels: string[];
}

/**
 * patchObject(): trap state (TrapStatePatch), loot state (`locked`, `opened`), destructible
 * furniture state (`hp`, `destroyed`: FurnitureStatePatch), or for a Door object just `open` and
 * `locked` (applied to the door itself).
 */
export type ObjectPatch = TrapStatePatch & LootStatePatch & FurnitureStatePatch;

export type { MonsterPatch };

/** The music the party should hear: the payload of the "music" event. */
export interface MusicNow {
  /** The level's piece (an id in the export's `music.cues`), or null: Silence, or no default. */
  cue: string | null;
  /** The piece's name in the editor; "" with no piece. */
  name: string;
  /** What plays of the piece: the ids of its stems and arrangements. null = all of it, as it was made. */
  stems: string[] | null;
  /** The music area on top: the last one entered that the piece knows. With no piece, the last one entered. */
  area: string | null;
  /** Every music area the party is in or whose condition holds, the last one entered first. */
  areas: string[];
  /** A fight is on. Its music is added to the areas' layers, or plays over them. */
  battle: boolean;
  /** The game went back (a restart or a checkpoint): start the music over if you like. */
  restarted: boolean;
}

interface At {
  levelId: string;
  turn: number;
}

/** disarm()'s options. */
export interface DisarmOptions {
  /** The host's own roll: true disarms, false fails. Skips the Disarm chance roll (but not a chance of 0). */
  result?: boolean;
}

/** A trap the party could try to disarm right now (see disarmable()). */
export interface DisarmableTrap {
  id: string;
  trapType: string;
  /** Its name, or its type's label. */
  label: string;
  x: number;
  z: number;
}

/** What disarm() resolved to. `ok` is true only when the trap was disarmed. */
export interface DisarmResult {
  ok: boolean;
  /**
   * Why not: "notVisible" (hidden and unseen), "outOfReach" (not in the party's own cell or an orthogonal neighbour; a wall trap needs its own cell, facing its wall),
   * "notDisarmable" (the wrong kind of object, Disarm chance 0, a blade mid-swing, or nothing in
   * reach when no id was given), "alreadyDisarmed" (disarmed, spent or broken; a disabled trap waiting for a link can be disarmed),
   * "failed" (the attempt failed; see `triggered`) or "busy" (no turn passes).
   */
  reason?: "notVisible" | "outOfReach" | "notDisarmable" | "alreadyDisarmed" | "failed" | "busy";
  /** On "failed": the trap was set off by the failure (it has "Sets off on failed disarm"). */
  triggered?: boolean;
  /** The trap attempted (absent for "busy", and for "notDisarmable" with no id). */
  id?: string;
  /** The log line (success and failure only). */
  text?: string;
}

/**
 * What applyDamage() resolved to. `ok`: the hit landed (a turn passed); `hp`/`maxHp` are the piece's
 * after it, `destroyed` whether this hit broke it, `text` the log line. Not ok: "busy" (paused,
 * mid-action, dead, loading; no turn) or "destroyed" (already broken; no turn).
 */
export type ApplyDamageResult =
  | { ok: true; id: string; hp: number; maxHp: number; destroyed: boolean; text: string }
  | { ok: false; reason: "busy" | "destroyed"; id?: string };

export interface DealDamageOptions {
  /** Default "magic". */
  type?: DamageType;
  /** The log line and the event's `text`, instead of the runtime's own. */
  text?: string;
  /** A monster turns on the party, as after an attack (default). False: it takes it as from a trap. */
  provoke?: boolean;
}

/**
 * What dealDamage() resolved to. `amount`: the damage after resistance (`resisted`: what that took off, absent when
 * nothing); `lost`: the HP it cost; `hp`/`maxHp`: after it; `dead`: it killed or destroyed the target. Not ok: "dead"
 * (the target, or the party), "destroyed" (furniture), "dormant" (a monster not released yet) or "loading" (no level).
 */
export type DealDamageResult =
  | { ok: true; target: string; amount: number; lost: number; hp: number; maxHp: number; dead: boolean; resisted?: number; text: string }
  | { ok: false; reason: "dead" | "destroyed" | "dormant" | "loading"; target: string };

export interface HealOptions {
  /** A line for the log (default: none). */
  text?: string;
}

/** What heal() resolved to. `healed`: the HP gained; `hp`/`maxHp`: after it. Not ok: "unhurt" (full HP), or as dealDamage(). */
export type HealResult =
  | { ok: true; target: string; healed: number; hp: number; maxHp: number }
  | { ok: false; reason: "unhurt" | "dead" | "destroyed" | "dormant" | "loading"; target: string };

/** detectMagic()'s options. */
export interface DetectMagicOptions {
  /** How far it reaches (Chebyshev cells, in line of sight): a whole number 0-12, default 4. 0 = only the party's own cell. */
  radius?: number;
}

export type { MagicFound } from "../traps/detectMagic";

/**
 * What detectMagic() resolved to. `ok`: a turn passed; `found` lists what it revealed (in the order
 * it was revealed: walls, then traps, then Illusory monsters) and `text` is the last log line it
 * wrote ("You sense no magic nearby." when `found` is empty). "busy": paused, mid-action, dead or
 * loading (nothing happens, no turn passes).
 */
export type DetectMagicResult =
  | { ok: true; found: MagicFound[]; text: string }
  | { ok: false; reason: "busy" };

/** Fluid on a cell (getFluidAt): its type id, depth in floor steps, and drawn level (7 per floor step). */
export interface FluidAt {
  type: string;
  depth: number;
  level: number;
}

/** Why a "fluidchange" fired. */
export type FluidChangeReason = "sea" | "flood" | "drain" | "flow" | "host";

/** The current level's sea (getSea). Heights are floor heights in floor steps. */
export interface SeaInfo {
  /** Fluid type id. */
  type: string;
  /** The surface now. A floor below it is under water. */
  height: number;
  /** The surface it moves towards; null while it is going away. */
  target: number | null;
  /** How fast it moves, in levels (7 per floor step); 0 = at once. */
  levelsPerTurn: number;
  /** The Sea object's id, or "fluid" for the host's. */
  sourceId: string;
  /** Whether the host's setSea is in charge on this level instead of the placed Sea objects. */
  host: boolean;
}

/** addFluid's options: `radius` 0..8 cells (0 = just that cell); `drowns`, the type's drowning dice from now on ("" = it doesn't drown). */
export interface AddFluidOptions {
  radius?: number;
  drowns?: string;
}

/** The "checkpoint" event. */
export type CheckpointEvent = At & { id: string; name: string; x: number; z: number };

/** A placed Light, or furniture that gives light, as getLights() lists it. `x`/`z`: where it stands now. */
export type LightInfo = { id: string; name: string; x: number; z: number; on: boolean; colour: string; brightness: number; radius: number };

export interface SessionEvents {
  /** A level finished building and is playable (also fires for the first level). */
  /** `palette`: the level's colour palette, as getPalette() returns it (a copy). */
  levelchange: { from: string | null; to: string; name: string; reason: TravelReason; x: number; z: number; facing: Facing; turn: number; palette: string[] };
  /** A game turn finished (turning on the spot isn't a turn; in realtime, idle ticks are). */
  turn: At & { x: number; z: number; facing: Facing };
  /** A Broadcast (or Alarm) went off. The main hook for cutscenes and screen changes. */
  broadcast: At & { channel: string; message?: string; sound?: string; sourceId?: string; text: string; token?: TokenChange };
  /**
   * The party reached an Ending: show it, and the game is over. `name` is its Name ("" = none), which tells endings
   * apart, `message` its Closing text ("" = none), `text` the log line. The game goes on until the host pauses it.
   * Not sent once the party is dead.
   */
  ending: At & { id: string; name: string; message: string; text: string };
  /** A quest token changed (a setter, setToken() or the debugger). Not fired by restart(). Followed by a "broadcast" on channel "quest". */
  tokenchange: At & TokenChange;
  /**
   * The party saw a hidden trap: `how` "passive" (spotted on entering a cell or turning, by the
   * automatic roll), "trigger" (it went off) or "magic" (detect magic spotted a magical trap, or saw
   * through an Illusory monster, hidden or not). It's drawn from now on; `x`/`z` is the trap's cell.
   */
  trapdetected: At & { id: string; trapType: string; name: string; x: number; z: number; how: "passive" | "trigger" | "magic" };
  /**
   * A detect magic finished (detectMagic(), `source: "method"`, or a Detect magic item, `source:
   * "item"` with its `itemUid`): `found` is what it revealed (empty: `text` is "You sense no magic
   * nearby."). Fires once per use, after the per-find "trapdetected", "sim" and "log" events and
   * before the turn passes.
   */
  magicdetected: At & { found: MagicFound[]; text: string; source: "method" | "item"; itemUid?: string };
  /**
   * The party tried to disarm a trap (disarm()), and it took a turn: `success`, or a failure
   * (`triggered`: the failure set it off). Fires after the log lines and any effects of the failure,
   * before the turn passes. A success is permanent (TrapState.disarmed). No quest broadcast.
   */
  trapdisarmed: At & { id: string; trapType: string; name: string; x: number; z: number; success: boolean; triggered: boolean; text: string };
  /**
   * A pass/fail roll was made: a disarm, a passive trap spot that succeeded, a saving throw, a
   * to-hit roll (party, monster or blade). Fires at the moment of the roll, before
   * the events of the same action ("combat", "damage", "trapdisarmed", "trapdetected"). `success`
   * is authoritative; `roll` is absent for a disarm that rolled nothing. See DOCUMENTATION.md 11.6.
   */
  skillcheck: At & SkillCheck;
  /** A Voice trap (or the simulator) has something to say. */
  message: At & { text: string; sourceId?: string };
  /**
   * The party was hurt (a trap, a monster's blow, a falling block...): `amount` came off the one HP
   * pool (all of it if `lethal`). `damageType`: one of DAMAGE_TYPES, always set. `lost` is the HP actually lost (less than `amount` when the party
   * had less left); `hp`/`maxHp` are the pool after the hit. Fires after the "stat"/"hp" events.
   */
  damage: At & {
    amount: number; damageType: DamageType; lethal: boolean; lost: number; hp: number; maxHp: number; sourceId?: string; text: string;
    /** How much the party's gear resistance took off `amount` (already applied); absent when nothing. */
    resisted?: number;
  };
  /**
   * The party ended a turn on a full cell (fluid at drawn level 7 or more: one floor step deep) of a
   * fluid that drowns, or in a sea that is over the camera (level 28 for the default eye height, more
   * for a raised one). `amount` is the rolled drowning damage (the Water source's or sea's dice); the matching
   * "damage" event (`damageType: "drowning"`) follows. `depth` is in floor steps, `level` the drawn
   * level (7 per step). `sourceId`: the Water source that set the dice, the Sea object, or "fluid" for host water.
   */
  drowning: At & { x: number; z: number; type: string; depth: number; level: number; amount: number; sourceId: string };
  /**
   * The current level's fluid changed: after a turn in which it moved (`reason` "sea": the sea moved;
   * else "flood": a Water source poured; "drain": a drain removed some or it ran into the sea; "flow":
   * it ran or levelled), at most once per turn and not while it rests; or right after
   * addFluid/removeFluid, or setSea with `levelsPerTurn` 0 ("host"). Not on restore,
   * restart or level entry (read getFluidAt then). `wetCells`: cells with visible fluid; `party`: the
   * party's cell (null when dry).
   */
  fluidchange: At & { reason: FluidChangeReason; wetCells: number; party: FluidAt | null };
  /**
   * The current level's sea rose, fell, changed fluid, appeared or went, right after that turn's
   * "fluidchange" (at most once per turn; also after setSea with `levelsPerTurn` 0). `height`: its
   * surface as a floor height, null when the last of it has gone; `target`: where it is heading, null while
   * it goes away. Not on restore, restart or level entry (read getSea then).
   */
  seachange: At & { type: string; height: number | null; target: number | null; sourceId: string };
  /**
   * The tide of the current level's sea turned: low, rising, high or falling. After "turn", before that turn's "seachange".
   * Not on restore, restart or level entry (read getTide then).
   */
  tidechange: At & { phase: TidePhase; sourceId: string };
  /**
   * The camera went below the surface of a flowing fluid (`under` true) or came up again; `type` is
   * the fluid. By the camera, not the party's cell. Fires with the view turned off too; leaving a
   * level while under fires `under: false` first.
   */
  underwater: At & { under: boolean; type: string };
  /**
   * What music to play. Fires on every level (also the first), after its "levelchange", then only when something in it
   * changes: after "turn" when the party walks into or out of a music area, after "encounter" when a fight starts or ends,
   * and soon after "hp" or "tokenchange" when that switches an area with a condition (MusicCue.when).
   */
  music: At & MusicNow;
  /**
   * A melee attack roll, either way: `by: "party"` (the party, id "party", swung at monster `target`)
   * or `by: "monster"` (monster `attacker` attacked the party, `target` "party"). Fires before the
   * matching "monster"/"damage" event on a hit.
   */
  combat: At & CombatRoll & { text: string };
  /** A monster stepped to a neighbouring cell (it glides there). */
  monstermove: At & { id: string; x: number; z: number; fromX: number; fromZ: number };
  /** A monster spotted the party for the first time. */
  monsteralert: At & { id: string; x: number; z: number; text: string };
  /** A monster's attack animation started (visual only; the result is "combat"). attackSprite is null when it played the small lunge instead. */
  monsterattack: At & { id: string; x: number; z: number; attackSprite: string | null; text: string };
  /**
   * A monster's spell. "begin": the warning, one action before it lands. "cast": it landed; a damage spell's "damage"
   * event follows, a healing one has `healed`. "lost": the party was out of its sight or range, and nothing happens.
   */
  monstercast: At & MonsterCast & { x: number; z: number; text: string };
  /** A monster joined (`engaged`) or left the fight. Not written to the log. */
  monsterengage: At & { id: string; engaged: boolean; text: string };
  /**
   * A link reached a dormant monster and it came out (`from` "absent": it appears on `x`/`z`, its
   * placed cell or the nearest free cell within 3) or woke in place (`from` "inert"). `sourceId`:
   * the link's source (a trigger, trap, sign or destroyed furniture). Nothing fires when an absent
   * one has no room (it stays dormant; a later link retries).
   */
  monsterreleased: At & { id: string; name: string; x: number; z: number; sourceId?: string; from: "absent" | "inert"; text: string };
  /**
   * A fight started, changed or ended (in every play mode; in "auto" it also stops and restarts
   * the idle clock). `order` is the initiative order, first to act first (empty on "end");
   * `joined`/`left` are the monster ids that came or went (on "update"; `left` also on "end").
   */
  encounter: At & { state: "start" | "update" | "end"; order: InitiativeEntry[]; joined: string[]; left: string[] };
  /**
   * Resting at a rest point. `phase` "start": the rest began; "turn": a rest turn passed (`healed`:
   * this turn's HP, `done` of `turns`); "end": it stopped (`reason` a RestStopReason; `monsters`, on
   * an "ambush" end, the copies that appeared); "refused": interacting didn't start one (`reason` a
   * RestRefusal). `total`: HP healed since the start. `usesLeft`: null when unlimited. `x`/`z`: the
   * rest point's cell.
   */
  /** An NPC talk opened (via click/interact/bump) or a choice jumped to another line (via "jump"). No turn passes while it is open. */
  talk: At & TalkView;
  /** answerTalk took a choice: before its token change and before the next "talk" or the "talkend". */
  talkchoice: At & { npcId: string; lineId: string; index: number; label: string; token: { key: string; op: TokenOp; value: TokenValue | null } | null; goto: string | null };
  /**
   * The choice just taken carries an action for the game ("buy", "sell" or the designer's own): open your shop here. Last
   * of the choice's events: the next line is open, or the talk has closed.
   */
  talkaction: At & { action: string; npcId: string; name: string; lineId: string; index: number; label: string };
  /** The talk closed (`reason`: host, choice, level, restart, death, checkpoint). */
  talkend: At & { npcId: string; lineId: string; reason: TalkEndReason };
  /**
   * The player's input is about to end a rest. cancel(), called by a handler right away, keeps the party resting and
   * drops the input. Without it the rest ends as usual (the "rest" event, phase "end").
   */
  restinterrupt: At & { id: string; name: string; x: number; z: number; done: number; turns: number; total: number; usesLeft: number | null; by: "input" | "talk"; cancel(): void };
  /** An NPC stepped to a neighbouring cell ("monstermove" never fires for NPCs). */
  npcmove: At & { id: string; x: number; z: number; fromX: number; fromZ: number };
  rest: At & {
    id: string; name: string; x: number; z: number; phase: RestPhase; done: number; turns: number; healed: number; total: number;
    usesLeft: number | null; reason?: RestStopReason | RestRefusal; monsters?: RestAmbusher[];
  };
  /**
   * The player opened a loot container. Everything in it spills onto the floor in front of it
   * (`spilled`, also listed as `entries`); later opens find it empty. Gems are gp values.
   */
  loot: At & LootFound & { sourceId?: string; text: string };
  /**
   * The player clicked an item lying on the floor. `reachable`: it's in the player's cell or the
   * faced cell. Right after this event a reachable item goes into the pack (no turn passes).
   */
  itemclick: At & FloorItem & { uid: string; reachable: boolean };
  /**
   * Items appeared on (spilled, dropped) or left (picked up) the current level's floor. A coin pile
   * only partly picked up (the coin slots are full) is in both: `removed` its uid, `added` the smaller pile.
   */
  floor: At & { added: FloorItem[]; removed: string[] };
  /**
   * The pack changed: `items` is the whole pack (sorted by slot; redraw from it), `added`/`removed`/
   * `changed` the entries that came, went or changed (a coin slot's amount and sprite, by uid).
   * `reason` "restart" always fires after restart() (with an empty pack), even if it was empty, and
   * "checkpoint" always fires after restoreCheckpoint() (with the saved pack). "throw": throwItem()
   * took the potion out of the pack (its empty bottle lands on the floor, not in the pack).
   * "equip": useItem() wielded, put on or took off gear (a swap lists both entries in `changed`).
   * "cast": castItem() took a charge (the item in `changed`, or in `removed` when used up). "give": giveItem() or
   * giveCoins(). "take": takeItem(). "charges": setCharges().
   */
  inventory: At & {
    items: InventoryEntry[]; added: InventoryEntry[]; removed: InventoryEntry[]; changed: InventoryEntry[];
    reason: "pickup" | "use" | "drop" | "throw" | "restart" | "checkpoint" | "equip" | "cast" | "give" | "take" | "charges";
  };
  /**
   * castItem() cast the spell of pack item `uid`; `item` is as it was before. The other fields are the
   * SpellResult; `x`/`z` is the target's cell, or the party's for a spell on itself. Fires after "inventory" (reason
   * "cast") and the "monster", "hp", "magicdetected" and "encounter" events it causes, before the turn passes.
   */
  spellcast: At & SpellResult & { uid: string; item: ItemFound; name: string; x: number; z: number };
  /**
   * throwItem() threw a potion at the monster `target` on cell `x`/`z`. `item` is the thrown pack
   * item; `effect` what it did; `amount` (poison only) the impact damage, `hp` the monster's HP after
   * it and `dead` whether it died; `empty` the empty bottle that landed in the monster's cell (null
   * when the item leaves none); `text` the throw text. Fires after "inventory" (reason "throw"),
   * the "monster" event, "floor" and any "monsterengage"/"encounter", before the turn passes.
   */
  potionthrown: At & {
    uid: string; item: ItemFound; target: string; effect: "poison" | "charm"; x: number; z: number;
    amount?: number; hp?: number; dead?: boolean; empty: FloorItem | null; text: string;
  };
  /**
   * The party came within range of a Checkpoint, in sight, and the game was saved: getLastCheckpoint()
   * now returns it. `x`/`z` is the checkpoint's cell; `name` its Name ("Checkpoint" when blank).
   */
  checkpoint: CheckpointEvent;
  /**
   * Destructible furniture was destroyed (by a trap, a smashing monster or applyDamage; not fired by
   * a debugger patch). `sourceId`: the trap or monster that dealt the final hit (absent for
   * applyDamage). `destroyedSprite`: what it is drawn as once gone (null: it disappears). With no
   * death effect it fires after the "floor" event for its `dropped` items, it is already drawn as
   * `destroyedSprite` and no longer blocks movement or sight. With a death effect (section 5) the
   * piece stays drawn intact and keeps blocking movement while the effect plays (it is destroyed for
   * everything else: links, sight, clicks); `dropped` land on the floor ("floor") and the debris
   * appears when it ends ("furnitureremoved"). A handler's setDeathEffect on it picks this death.
   * Individual trap and monster hits only reach the log (and "sim"); applyDamage hits also fire "furniturehit".
   */
  furnituredestroyed: At & { id: string; name: string; x: number; z: number; sourceId?: string; damageType: DamageType; destroyedSprite: string | null; dropped: FloorItem[]; text: string };
  /** A placed Light, or furniture that gives light, went on or out: a link did it, or setLight ("host"). `x`/`z`: where it stands. Not when it is destroyed. */
  light: At & { id: string; name: string; x: number; z: number; on: boolean; by: "link" | "host"; text: string };
  /**
   * A door changed: `open` and `locked` are its state now. One event per change: a locked door opened with a key is one
   * "open", and locking an open door is a "close" with `locked`. `by`: the party (its hands, a key or tokens), a link, or
   * the "host" (patchObject). `text` is "". Not when a level is built, restored or restarted.
   */
  door: At & { id: string; name: string; x: number; z: number; change: "open" | "close" | "lock" | "unlock"; open: boolean; locked: boolean; by: "party" | "link" | "host"; text: string };
  /** The party used or walked into a locked door and has nothing that opens it. `text`: the log line. */
  doorlocked: At & { id: string; name: string; x: number; z: number; text: string };
  /**
   * heal() gave `id` ("party", a monster or furniture) `healed` HP. Only heal() fires it: potions, rests and spells don't.
   * `text`: its log line, "" for none.
   */
  heal: At & { id: string; healed: number; hp: number; maxHp: number; text: string };
  /**
   * applyDamage() or dealDamage() hit furniture `id` (only they fire it). `x`/`z`: its live cell. `amount`:
   * the damage dealt; `hp`/`maxHp`: after the hit; `destroyed`: this hit broke it (then it follows
   * "floor" and "furnituredestroyed"). `text`: the log line.
   */
  furniturehit: At & { id: string; name: string; x: number; z: number; amount: number; damageType: DamageType; hp: number; maxHp: number; destroyed: boolean; stage: FurnitureStage; text: string };
  /**
   * A falling block's dropped furniture (`id`, from block `sourceId`) rolled one cell, `fromX`/`fromZ`
   * to `x`/`z` (`stopped` null), or came to rest: `stopped` says why, and both cells are where it
   * rests. `energy`: what it has left. One per cell, then one for the stop; a piece destroyed as it
   * rolls has a "furnituredestroyed" and no stop. The party pushing furniture doesn't fire it.
   */
  furnituremove: At & {
    id: string; name: string; sourceId: string; x: number; z: number; fromX: number; fromZ: number;
    cause: "roll"; energy: number; stopped: RollStop | null; text: string;
  };
  /** A trap or the party hurt a monster (`dead`: it was slain and removed from play). `dropped`: what it dropped as it died, after their "floor" event; absent when nothing. `resisted`: how much its resistance took off `amount` (already applied); absent when nothing. */
  monster: At & { id: string; amount: number; damageType?: DamageType; lost?: number; resisted?: number; hp: number; dead: boolean; dropped?: FloorItem[]; sourceId?: string; text: string };
  /**
   * A slain monster's sprite is gone (section 5, Death effects): after its death effect, or straight
   * after "monster" (dead) for effect "none". `x`/`z`: where it died. `interrupted`: the animation
   * was cut short by leaving or rebuilding the level, or a debugger revive. Not sent for animations
   * wiped by restoreCheckpoint() or restart().
   */
  monsterremoved: At & { id: string; name: string; x: number; z: number; effect: DeathEffectType | "none"; interrupted: boolean };
  /**
   * Destroyed furniture is done (section 5, Death effects): its death effect ended, or straight after
   * "furnituredestroyed" for effect "none". Its debris is drawn (or it is gone), it no longer blocks
   * movement and its drops are on the floor. `x`/`z`: its cell. `interrupted`: the animation was cut
   * short by leaving or rebuilding the level, a debugger repair or its falling block dropping again
   * (the debris and drops still apply). Not sent for animations wiped by restoreCheckpoint() or restart().
   */
  furnitureremoved: At & { id: string; name: string; x: number; z: number; effect: DeathEffectType | "none"; interrupted: boolean };
  /**
   * The party sprite's death is over (section 5, Death effects), once per party-down, after "death":
   * its effect ended, or straight away when nothing could play (no party sprite on screen, or no
   * effect). `effect`: the type played, or "none" when nothing played. `interrupted`: the animation
   * was cut short by a revive, a rebuild of the level, or a wait that ended early (paused game,
   * hidden tab); false when it ran to its end and for the "none" case. Not sent by destroy().
   * restart(), restoreCheckpoint() and respawn() wait for a playing effect first.
   */
  partyremoved: At & { effect: DeathEffectType | "none"; interrupted: boolean };
  /** The party's HP or maxHp changed, for any reason (damage, healing, setHp, setStat, restart, a restore). */
  hp: HpChange;
  /** Any party stat changed, including "hp" and "maxHp" (which also fire "hp"). */
  stat: StatChange;
  /**
   * The party's HP reached 0: it is dead. Fires once per death. Actions are ignored until restart() /
   * respawn() / restoreCheckpoint() (or its HP is above 0 again). `sourceId`: what dealt the blow, if anything.
   */
  death: At & { sourceId?: string };
  /** Every raw simulator event (triggers, effects, state changes, ...). */
  sim: At & { event: SimEvent };
  /**
   * Human-readable log lines, as the editor preview shows them. The combat lines carry their
   * facts in `data` too, so a host can word (or skip) them itself.
   */
  log: LogLine;
  /**
   * The party tried to move into a cell something is standing in, and stayed put. `id` is the object
   * (or a falling block's piece), `x`/`z` the cell it holds, `pushable` true for a pushable that
   * couldn't be shoved. `text` is the line for it (logged as kind "blocked", or as "info" for a stuck
   * pushable and a monster or NPC "in the way"). Fires on every attempt. Not for walls, doors, attacks,
   * talks, swaps, or a cell showing an illusory wall as solid. `turn`: before any turn the bump spends.
   */
  blocked: At & { id: string; name: string; kind: BlockedBy; x: number; z: number; pushable: boolean; text: string };
  error: { error: Error };
  /**
   * pause() or resume() changed the paused state. `busy`: an action was still resolving when it
   * paused; the pause is complete once it finishes (an "inspect" event with reason "settled").
   */
  pause: { paused: boolean; turn: number; busy: boolean };
  /** Debug state changed outside a turn (see InspectReason): refresh anything drawn from inspect(). */
  inspect: At & { reason: InspectReason; id?: string; uid?: string };
}

export interface SessionState {
  levelId: string | null;
  levelName: string | null;
  x: number;
  z: number;
  facing: Facing;
  /** The party's HP. */
  hp: number;
  /** The party's max HP. */
  maxHp: number;
  /** The party's stats (a copy; as getStats()): hp, maxHp and every other stat. */
  stats: Record<string, number>;
  /** The quest token dictionary (a copy). */
  tokens: Record<string, TokenValue>;
  turn: number;
  dead: boolean;
  paused: boolean;
  /** The play mode setting. */
  mode: PlayMode;
  /**
   * The realtime clock is in effect right now: mode "realtime", or "auto" outside combat
   * (idle ticks still stop while paused, dead or loading).
   */
  realtime: boolean;
  /** A fight is on. */
  combat: boolean;
  /** An NPC talk is open (see getTalk): actions are refused and the clock is stopped until it closes. */
  talking: boolean;
  /** Initiative order while in combat, first to act first (the party is one entry); empty otherwise. */
  initiative: InitiativeEntry[];
  tickMs: number;
  /** Click range in cells (1..12): how far away a click can use a door or object. */
  clickRange: number;
  /** True while a level is being (re)built. */
  loading: boolean;
  /** The pack (copies, sorted by slot). */
  inventory: InventoryEntry[];
  /** An action is still resolving (animating). A pause takes full effect once this is false. */
  busy: boolean;
}

export interface SessionOptions {
  container: HTMLElement;
  /**
   * Fixed drawing-buffer size (e.g. 320x200); the host sizes the canvas with CSS.
   * Default: the buffer follows the container's layout size.
   */
  renderSize?: { width: number; height: number };
  /**
   * Render into this existing canvas instead of adding one to the container. The
   * host owns it: every level renders into it and destroy() leaves it in place.
   */
  canvas?: HTMLCanvasElement;
  levels: (id: string) => Level | undefined;
  /** Project.tiles: the texture stacks cell tile layers index into. */
  tiles: string[][];
  /** The decoded images of a project sky (Level.skyId), read at every level build. Default: no level shows a sky. */
  skies?: (skyId: string) => SkyImages | undefined;
  /** The pieces of music (Project.music / GameExport.music), for the "music" event. The session plays nothing itself. Default: none. */
  music?: ProjectMusic;
  /** The item catalogue (Project.items / GameExport.items) loot rolls resolve `itemIds` against. */
  items?: ItemDef[];
  /** A level's depth for item quality rolls (deeper rolls better qualities). Default: 1 for every level. */
  depthOf?: (levelId: string) => number;
  /**
   * The level ids in project order: a pit drops the party to the level after its own. Default:
   * none, so pits only hurt. Throws unless it is an array of strings.
   */
  levelOrder?: readonly string[];
  /**
   * Object ids a load migration dropped from the levels (a removed trap type, see bundle.ts
   * removedObjectIds). A checkpoint saved before the migration may still hold their state: it is
   * skipped on restore. Restore forgets the state of any object the level no longer has anyway, so
   * this is rarely needed (only for an id that is still on the level). Default: none.
   * Throws unless it is a Set of strings.
   */
  ignoreIds?: ReadonlySet<string>;
  /**
   * Does the party carry this catalogue item? Locked doors with `keyItemIds` ask it when the
   * party walks into or uses them. Default: the pack holds an item with that defId.
   */
  hasItem?: (defId: string) => boolean;
  /** The pack's size and coin slot cap. Throws on a bad value. */
  inventory?: InventoryOptions;
  graphics: GraphicsSettings;
  atlas: AtlasBundle;
  start: Location;
  /** The party: one HP pool and its stats (see partyDefOf). Default: `{ maxHp: 20 }` with the COMBAT_STAT_DEFAULTS. */
  party?: PartyDef;
  /** The starting quest tokens (restart() returns to them). Default: none. Throws on a bad key or value. */
  tokens?: Record<string, TokenValue>;
  /** Draw hidden traps (editor preview debugging). */
  showHidden?: boolean;
  /** Built-in keyboard controls (merged over DEFAULT_KEYS); false = the host calls act() itself. */
  keys?: Partial<KeyMap> | false;
  /**
   * What the built-in keys do while paused. "ignore" (default): nothing, so the host can use them
   * for menus. "step": each press runs that one action with step() (frame-by-frame debugging).
   */
  pausedKeys?: "ignore" | "step";
  /**
   * "auto" (default): realtime while exploring, turn-based in combat. "realtime": an idle turn
   * every `tickMs` while the player doesn't act (acting ends the tick early). "turnBased": a turn
   * only when the player acts.
   */
  mode?: PlayMode;
  /** Legacy: true = mode "realtime", false = "turnBased". Ignored when `mode` is given. */
  realtime?: boolean;
  /** Initiative rules for combat (dice, score callback, ties, joiners). Default: 1d20, the roll is the score. */
  initiative?: InitiativeOptions;
  /** Realtime idle tick length in milliseconds. Default 250, minimum 16. */
  tickMs?: number;
  /**
   * Fluid types for Water sources (the project's effective list, see src/model/fluids.ts); cleaned
   * here (absent or invalid = the built-ins: water, sand, mud, acid).
   */
  fluids?: readonly FluidTypeDef[];
  /** The sprites coin piles and coin slots draw, by amount (Project.coins, see src/model/coins.ts); cleaned here (absent = the item sheet's). */
  coins?: CoinLook;
  /** How far away (cells, Chebyshev, in view) a click can use a door, furniture, chest, sign or floor interact trigger. Default 3, clamped to 1..12. Throws on a non-number. */
  clickRange?: number;
  /**
   * Floating damage / healing numbers (the project's gameplay setting): false turns the automatic
   * ones off; anything else leaves them on. The host's `showFloatingText` draws either way.
   */
  floatingNumbers?: boolean;
  /** Colours of the automatic numbers, "#rrggbb"; a missing or invalid one uses its default (damage #ff5555, heal #55ff55, neutral #aaaaaa). */
  floatingColours?: { damage?: string; heal?: string; neutral?: string };
  /** Play a broadcast's sound; resolve false if it couldn't be played (logged). Omit for silence. */
  playSound?: (sound: string) => Promise<boolean> | void;
  rng?: Rng;
  /**
   * Palette check: final screen pixels off `palette` (within `tolerance`) draw magenta, for art QA.
   * Already resolved and validated (resolvePaletteCheck); `palette: "level"` checks each level against
   * its own palette (getPalette). Every level build keeps it. Default: off.
   */
  paletteCheck?: PaletteCheckSetting | null;
  /**
   * The party sprite authored on the player start (partySpriteConfigOf / the bundle's partySpriteOf).
   * Every level build draws it; its look follows the party's HP and it blinks on party damage.
   * Configuration, not state: checkpoints don't save it. Default: none.
   */
  partySprite?: PartySpriteConfig | null;
}

/** A cell coloured by `Session.markCells`. */
export interface CellMark { x: number; z: number; colour: string; opacity?: number }

/** What `Session.hoverAt` found under the pointer. */
export type HoverTarget = HoverItem | HoverObject;

/** A floor item under the pointer. */
export interface HoverItem { kind: "item"; uid: string; item: ItemFound; x: number; z: number; reachable: boolean }

export interface Session {
  on: <K extends keyof SessionEvents>(type: K, fn: (e: SessionEvents[K]) => void) => () => void;
  once: <K extends keyof SessionEvents>(type: K, fn: (e: SessionEvents[K]) => void) => () => void;
  off: <K extends keyof SessionEvents>(type: K, fn: (e: SessionEvents[K]) => void) => void;
  /** Resolves once the start level is playable; rejects if it can't be built. */
  readonly ready: Promise<void>;
  /**
   * Perform a player action; resolves true if it happened (false while paused, dead or loading).
   * Actions run immediately (in realtime they also end the current idle tick). An action
   * requested while another is still resolving is queued, one deep: a newer request
   * replaces it, and the replaced one resolves false. Throws on a name that isn't one of ACTIONS.
   */
  act(action: Action): Promise<boolean>;
  /**
   * Stop accepting actions (e.g. during a cutscene or menu) and freeze the level's visual-only
   * animations (idle sway, attack lunges, item tosses). The camera still renders; atomic-core's
   * own trap particles keep drifting. Fires "pause".
   */
  pause(): void;
  resume(): void;
  /**
   * While paused: run exactly one action (default "wait", which in realtime/auto is one idle tick)
   * and stay paused. Resolves false if it didn't happen (busy, dead, loading). Not paused: act(). Throws on an unknown action.
   */
  step(action?: Action): Promise<boolean>;
  /** A snapshot of the session and every monster, trap, container and floor item on the level. */
  inspect(): SessionSnapshot;
  /**
   * Debugging: change a monster's runtime state on the current level (see MonsterPatch). Returns
   * the new state; throws with a readable message on a bad id or value. Fires "inspect", plus
   * "monster" if its HP or death changed, and updates the fight.
   */
  patchMonster(id: string, patch: MonsterPatch): MonsterState;
  /** Debugging: change a trap's, door's, loot container's or destructible furniture's runtime state (see ObjectPatch). Throws on bad input. Fires "inspect". */
  patchObject(id: string, patch: ObjectPatch): void;
  /**
   * Take an NPC off the current level for good, e.g. when it turns into a monster: it isn't drawn, its cell is free and
   * nothing can talk to it. An open talk with it ends ("talkend", reason "host"). Kept across revisits and saved in
   * checkpoints; restart() brings it back. Passes no turn. False for an NPC that is gone already; throws on any other id.
   */
  removeNpc(id: string): boolean;
  /** Rebuild the current level's view from its live state (e.g. after changing objects' sprites). */
  rebuild(): Promise<void>;
  /** Back to the start with fresh traps, furniture and HP. Clears the last checkpoint. */
  restart(): Promise<void>;
  /** The last checkpoint taken (or restored), as plain JSON data: a deep copy. Null before any (and after restart()). */
  getLastCheckpoint(): CheckpointState | null;
  /**
   * Put the game back as a checkpoint saved it: `state` (e.g. one the host stored), else the last
   * one. Every visited level, the party, pack, tokens, turn and rng come back, and the party stands
   * where it stood when it fired. Ends any fight; fires "levelchange" (reason "checkpoint") and
   * "inventory" (reason "checkpoint"). Validated first: throws a readable Error (and changes
   * nothing) when there is no checkpoint, or the state is malformed, newer than this runtime, or
   * doesn't match this game's levels, party or pack. The restored state becomes the last checkpoint.
   */
  restoreCheckpoint(state?: CheckpointState): Promise<void>;
  /**
   * The host's "try again" after a death: restores the last checkpoint (like restoreCheckpoint()),
   * or restarts (like restart()) when there is none. Resolves which one it did. Works whether or not
   * the party is dead, and is safe to call straight from a "death" handler (it waits for the running
   * action to finish). Restored HP is the saved HP (call setHp() afterwards to top up). The rng state
   * comes back too, so the same actions roll the same again. Throws what those two throw.
   */
  respawn(): Promise<RespawnResult>;
  /** Move the player to any level and cell. Rejects if the level doesn't exist. */
  teleport(levelId: string, x: number, z: number, facing?: Facing): Promise<void>;
  /** Fire every Receiver on a channel in the current level. */
  send(channel: string): void;
  /** Fire one trap/trigger object in the current level by id. */
  fire(objectId: string): void;
  /**
   * Pick items up off the current level's floor into the pack, by `ItemFound.uid`. Returns what went
   * in (a coin pile only partly taken is returned with the gp taken; the rest stays on the floor).
   * Unknown uids are ignored; what doesn't fit stays on the floor ("Your pack is full"). Never
   * throws. Doesn't check reach: the host decides. No turn passes; works while paused.
   */
  pickUp(uids: string[]): ItemFound[];
  /**
   * Drop items on the floor in front of the player (the half of their cell they face); they're
   * tossed down from eye level. Returns where each landed. Any pack entry with the same uid leaves
   * the pack. Throws if `items` is empty or no level is loaded. No turn passes; works while paused.
   */
  dropItems(items: ItemFound[]): FloorItem[];
  /** The pack: every entry (copies) with its slot, side and row, sorted by slot. */
  inventory(): InventoryEntry[];
  /** How many slots are empty. */
  freeSlots(): number;
  /**
   * Would the pack take this item (a floor item's uid on the current level, or an ItemFound)? Coins
   * fit while a coin slot has room or there is a free slot. Unknown uid: false.
   */
  canFit(item: string | ItemFound): boolean;
  /**
   * Use a pack item: a consumable with a Heal effect adds its points to the party's HP (capped at max HP); one with
   * Detect magic detects magic as detectMagic() does (radius 4; "magicdetected" with source "item"),
   * after its use text. It is used up either way. Passes a turn. Resolves `{ ok: true, text, found? }` (`found` only
   * for Detect magic items), or `{ ok: false, reason }`: "missing" (not in the pack), "notUsable"
   * (not a consumable with Heal or Detect magic), "unhurt" (a Heal item without Detect magic, and
   * the party at full HP or down; no turn passes) or "busy" (paused, mid-action, dead or loading). Throws on a uid
   * that isn't a string.
   */
  useItem(uid: string): Promise<UseResult>;
  /**
   * Throw a pack potion (an item with Thrown set) at the monster in the faced cell; it always hits
   * (no to-hit roll). Poison: 1d4 damage, then poisoned for 3 of its turns (a new throw resets it to
   * 3); an uncharmed monster turns hostile and fights. Charm (philter of love): it is charmed for
   * good (follows, never attacks; walk into it to swap places; any attack on it breaks it). The
   * potion leaves the pack (inventory reason "throw") and its `use.empty` bottle lands in the
   * monster's cell. Passes a turn. Resolves ThrowResult; refusals pass no turn and log nothing: "missing",
   * "notThrowable", "noTarget" (no monster faced), "alreadyCharmed" (a charm at a charmed monster)
   * or "busy" (paused, mid-action, dead or loading). Throws on a uid that isn't a non-empty string.
   */
  throwItem(uid: string): Promise<ThrowResult>;
  /**
   * Cast the spell of a pack item (ItemDef.spell: a staff, a scroll), taking one of its charges and passing a
   * turn. It needn't be wielded. Damage, poison and charm go at `opts.target` (a monster's id), else at the
   * first of spellTargets(uid), and always hit; hostile monsters within the spell's radius of it are hit too.
   * At 0 charges a consumable leaves the pack (its `use.empty` takes the slot) and any other item stays, spent. Resolves
   * CastResult; refusals pass no turn. Throws on a uid that isn't a string or bad opts.
   *
   * `opts.at` aims at a cell instead (one of spellCells(uid)): at the monster on it, if any, else the spell lands on
   * the floor there and hits the hostile monsters within its radius, maybe none.
   */
  castItem(uid: string, opts?: { target?: string; at?: CellRef }): Promise<CastResult>;
  /**
   * The monsters castItem(uid) could aim at now: alive, released, in the spell's range and in sight. The one it picks by
   * itself comes first: fighting the party, then hostile, then nearest. Peaceful ones are listed last, and are only
   * picked by a charm or when faced. Empty for a spell that takes no target or an unknown uid.
   */
  spellTargets(uid: string): SpellTarget[];
  /**
   * The open cells castItem(uid, { at }) could aim at now: in the spell's range and in sight, the party's own included.
   * With `at`: the cells the spell would reach from there, [] when it can't be aimed there. Empty for a spell that
   * takes no target or an unknown uid.
   */
  spellCells(uid: string, at?: CellRef): CellRef[];
  /**
   * Put a new item of the catalogue in the pack (a starting kit, a quest reward): its entry, or null when the
   * pack is full. `equip`: wield or wear it at once, taking off the one in its slot. Fires "inventory" (reason "give");
   * logs nothing and passes no turn; works while paused. Throws on an unknown id or while no level is loaded.
   */
  giveItem(itemId: string, opts?: { equip?: boolean }): InventoryEntry | null;
  /**
   * Put `amount` gp in the pack (what a shop pays, a reward) and return how much went in: less when the coin slots are
   * full. Fires "inventory" (reason "give"); logs nothing and passes no turn; works while paused. Throws on an amount
   * that isn't a whole number >= 1 or while no level is loaded.
   */
  giveCoins(amount: number): number;
  /**
   * Take a pack item away for good (sold, handed over), keys and gear in use too, and return it. For a coin slot,
   * `amount` gp of it (default: all). Null, with nothing taken, for an unknown uid or more gp than the slot holds. Fires
   * "inventory" (reason "take"); logs nothing and passes no turn; works while paused. Throws on a uid that isn't a string
   * or an amount that isn't a whole number >= 1.
   */
  takeItem(uid: string, amount?: number): ItemFound | null;
  /**
   * Set how many times pack item `uid` can still be cast; without `charges`, fill it to what a new one has. More than
   * that is allowed, up to 99, and at 0 it stays in the pack, spent. Returns its entry, or null for an unknown uid or an
   * item with no spell. Fires "inventory" (reason "charges") on a change; logs nothing and passes no turn; works while
   * paused. Throws on a uid that isn't a string or charges that aren't a whole number 0-99.
   */
  setCharges(uid: string, charges?: number): InventoryEntry | null;
  /**
   * Drop a pack item in front of the player, passing a turn (as useItem). A coin slot drops all its
   * gp, or `amount` gp (the slot empties at 0). Resolves "ok", "missing", "key" (keys can't be
   * dropped) or "busy". Throws on a uid that isn't a string or an amount that isn't a whole number >= 1.
   */
  dropItem(uid: string, amount?: number): Promise<DropResult>;
  /**
   * The traps the party could try to disarm now, in order (the faced one first, then those under
   * the party, then the rest by id): visible (not hidden, or already spotted), armed, with a Disarm
   * chance above 0, and in reach: the footprint covers the party's own cell or one of the four
   * orthogonal neighbours (no diagonals); a wall trap needs the party in its own cell facing its
   * wall. Click range doesn't extend this. A left click on such a trap disarms it too (see clickAt).
   * Empty while paused, dead, loading or after destroy().
   */
  disarmable(): DisarmableTrap[];
  /**
   * Try to disarm a trap, passing a turn whether it works or not. With no `objectId`, the first of
   * disarmable(). Rolls 1d6 (on the seeded rng) against the trap's Disarm chance: success
   * disarms it for good (it never fires again, even from a link; not even a tripwire, which also
   * disappears); a failure leaves it armed and sets it off only if it has "Sets off on failed
   * disarm". `opts.result` replaces the roll with the host's own (it can't disarm a trap whose
   * Disarm chance is 0). Resolves `{ ok, reason?, ... }` (see DisarmResult); "busy" (paused,
   * mid-action, dead, loading) passes no turn and queues nothing. Emits "trapdisarmed". Throws
   * on an `objectId` that isn't a non-empty string, `opts` that isn't an object, a `result`
   * that isn't a boolean, or an id that isn't a trap on this level.
   */
  disarm(objectId?: string, opts?: DisarmOptions): Promise<DisarmResult>;
  /**
   * The host hurts destructible furniture `id` (a placed decoration or a falling block's piece,
   * `<blockId>~seal<n>`) for `amount` (rounded; the host does any rolling: no roll or save here).
   * No reach check. `type`: the hit's damage type (default: the party's melee type). At 0 HP it is destroyed the normal way (debris or gone, drops, links,
   * "furnituredestroyed"). Passes a turn like interact (monsters act afterwards). Emits "furniturehit". Resolves ApplyDamageResult: "busy"
   * (paused, mid-action, dead, loading) and "destroyed" (already broken) pass no turn. Throws on an
   * id that isn't a non-empty string, an amount that isn't finite or rounds below 1, a type not in DAMAGE_TYPES, an id that
   * isn't furniture on this level, or furniture that isn't destructible.
   */
  applyDamage(id: string, amount: number, type?: DamageType): Promise<ApplyDamageResult>;
  /**
   * The host hurts `target` ("party", a monster's id or destructible furniture's) for `amount` (rounded), at once: no
   * roll, no save, no reach check. Resistance counts, and a kill is like any other: drops, deathChannel, links, death
   * effect. Fires what a trap's hit does ("damage", "monster", or "furniturehit" and "furnituredestroyed"). Passes no
   * turn; works in event handlers and while paused. Returns DealDamageResult. Throws on an id that is none of these on
   * this level, an amount that isn't finite or rounds below 1, and bad opts.
   */
  dealDamage(target: string, amount: number, opts?: DealDamageOptions): DealDamageResult;
  /**
   * The host gives `target` (as dealDamage()) up to `amount` HP (rounded) back, at most to its maximum; never revives.
   * Fires "heal" (for the party after "stat" and "hp") and shows the number. Passes no turn; works in event handlers and
   * while paused. Returns HealResult. Throws as dealDamage().
   */
  heal(target: string, amount: number, opts?: HealOptions): HealResult;
  /**
   * Detect magic (a spell, say), passing a turn as useItem does, even when nothing is found. It reaches every cell within `opts.radius` (default
   * 4) of the party in line of sight (walls and closed doors hide what's behind them; a solid
   * illusory wall in view is reached) and: opens illusory walls Revealed by detect magic; spots
   * hidden traps with Magical on (no Detect chance roll; they stay armed); and sees through Illusory
   * monsters with Magical on (spotted and disarmed for good, with no "trapdisarmed" event). Each find
   * logs its line and fires "trapdetected" (how "magic") for traps and Illusory monsters; then
   * "magicdetected" (source "method") fires. Nothing found logs "You sense no magic nearby.".
   * "busy" (paused, mid-action, dead or loading) passes no turn and queues nothing. Throws on `opts`
   * that isn't an object or a `radius` that isn't a whole number 0-12. No charges: limits are the host's.
   */
  detectMagic(opts?: DetectMagicOptions): Promise<DetectMagicResult>;
  /** The items on the current level's floor (all, or only `reachable` ones), oldest first. */
  floorItems(opts?: { reachable?: boolean }): (FloorItem & { reachable: boolean })[];
  /** Set the party's HP (clamped to 0..maxHp). Throws on a non-number (the old setHp(character, n) form included). */
  setHp(hp: number): void;
  /** Set any party stat: "hp", "maxHp", a melee stat (COMBAT_STAT_DEFAULTS) or a host-defined name. Throws on a bad name or value. */
  setStat(stat: string, value: number): void;
  /** The party's stats (a copy): `{ hp, maxHp, ...stats }`. */
  getStats(): Record<string, number>;
  /** The type of the party's melee damage now: the wielded weapon's, else the player start's or load()'s damageType. */
  getDamageType(): DamageType;
  /** What the party's gear does now: melee type, resisted types and bonuses (a copy). getStats() stays without them. */
  getGear(): GearTotals;
  /** One quest token's value, or undefined when it isn't set. */
  getToken(key: string): TokenValue | undefined;
  /** The whole quest token dictionary (a copy). */
  getTokens(): Record<string, TokenValue>;
  /** Set a quest token (`undefined` deletes it). Fires "tokenchange" on a real change. Throws on a blank key or a bad value. Works while paused. */
  setToken(key: string, value: TokenValue | undefined): void;
  /** Switch the play mode on the fly. Throws on an unknown mode. */
  setMode(mode: PlayMode): void;
  getMode(): PlayMode;
  /** Legacy: setMode(on ? "realtime" : "turnBased"). */
  setRealtime(on: boolean): void;
  setTickMs(ms: number): void;
  /** Change the click range (cells, 1..12; rounded). Throws on a non-number. */
  setClickRange(n: number): void;
  /**
   * Click damage (default off): while set, a left click that would interact with destructible,
   * standing furniture (decorations, destructible signs, falling-block pieces) calls
   * `applyDamage(id, amount)` for it instead, with the same reach rules as interact clicks (faced,
   * own cell, or within the click range and in view; otherwise "Out of reach"). Doors, levers, loot,
   * monsters, non-destructible furniture and right-clicks are unchanged. A hit passes a turn like
   * applyDamage, rolls nothing (no "skillcheck") and fires "furniturehit". `amount` is a whole
   * number of 1 or more (it rounds); `null` or 0 turns it off. It survives level changes, restarts
   * and checkpoint restores. Throws on anything else.
   */
  setClickDamage(amount: number | null): void;
  /** Rebuild the current level with hidden traps drawn (or not). */
  setShowHidden(show: boolean): Promise<void>;
  getState(): SessionState;
  /** The canvas the current level draws into (null while loading). */
  getCanvas(): HTMLCanvasElement | null;
  /**
   * Click at page (client) coordinates, like a `MouseEvent`'s, through the same path as a real click
   * (for hosts with an overlay canvas). Returns true if it hit an object, item or wall button/lever
   * (it reports "hit", not "acted"). A left click on a visible, armed, disarmable trap in reach
   * disarms it like disarm(id) (a turn passes, "trapdisarmed" fires), unless something else usable
   * shares the cell (door, loot, furniture, sign, interact trigger, monster).
   * Throws on non-finite coordinates; returns false while loading, dead or destroyed.
   */
  clickAt(clientX: number, clientY: number): boolean;
  /**
   * What is under page (client) coordinates, for a hover cursor or tooltip over an overlay canvas:
   * a floor item, or an object, monster, door or wall lever/button (when the party is on its open
   * side). `reachable`: a left click right now would act on it (an item: the itemclick event's
   * meaning; false while paused, when a click only inspects). Read-only: no event, turn, log or
   * pickup. Null for bare floor/wall/ceiling, a miss, outside the canvas, while loading, dead or
   * destroyed. Throws on non-finite coordinates.
   */
  hoverAt(clientX: number, clientY: number): HoverTarget | null;
  /**
   * The cell under page (client) coordinates, also a bare floor, wall (the solid cell) or ceiling, e.g. to aim a spell.
   * `id`: the object or monster there whose sprite is under the pointer; the cell is then the one it stands on.
   * Read-only, works while paused. Null as for hoverAt, but not for bare surfaces.
   */
  cellAt(clientX: number, clientY: number): { x: number; z: number; id?: string } | null;
  /**
   * Colour the floor of these cells in the 3D view, e.g. a spell's reach, until the next call or level load. It replaces
   * the cells marked before; [] clears them. Colours are "#rrggbb"; `opacity` 0..1, default 0.45. Only a picture: no
   * event or turn. Later cells win where one is listed twice. Throws on bad cells.
   */
  markCells(cells: readonly CellMark[]): void;
  /**
   * Take choice `index` (0-based) of the open NPC line: emits "talkchoice", applies its token change
   * ("tokenchange"), then shows the line it jumps to ("talk", via "jump") or closes the talk
   * ("talkend", reason "choice"), then emits "talkaction" when the choice has an action. False when no talk is open or `index` isn't one of its choices.
   * Throws on a non-integer. No turn passes.
   */
  answerTalk(index: number): boolean;
  /**
   * Go on from an open NPC line that has no choices, after its last page: shows the line that follows it ("talk", via
   * "jump"), or closes the talk when none does ("talkend", reason "host"). False when no talk is open or the line has
   * choices (use answerTalk). No turn passes.
   */
  continueTalk(): boolean;
  /** Close the open NPC talk ("talkend", reason "host"). False when none is open. */
  endTalk(): boolean;
  /** Get the party up from a rest ("rest", phase "end", reason "input"), without a restinterrupt event. False when it isn't resting. */
  endRest(): boolean;
  /** The open NPC line, as the last "talk" event carried it (a copy), or null. */
  getTalk(): TalkView | null;
  /**
   * The current level's atomic-core dungeon handle (null while loading). A new one is
   * made for every level, so fetch it again after "levelchange". Changes made through
   * it bypass the trap simulator.
   */
  getDungeon(): DungeonHandle | null;
  /**
   * The room graph of a generated level (levelId, else the current level), a copy: rooms
   * { id, kind, name, rect, connections } in graph order, startRoomId, endRoomId (0 = none).
   * Null for a level without one, an unknown level, while loading (no levelId) or after destroy().
   */
  getRoomGraph(levelId?: string): RoomGraph | null;
  /**
   * The minimap: one shared 32x32 canvas (a pixel per cell, the party at pixel 16,16) to `drawImage`,
   * re-rendered only after a turn, level build, restart, floor change, debug patch or new colours. `colors` (hex strings) becomes the
   * preferred palette until changed; unknown keys and bad values throw. Null while loading or destroyed.
   */
  getMinimap(colors?: Partial<MinimapColors>): HTMLCanvasElement | null;
  /**
   * The current level's colour palette (lowercase `#rrggbb`, 1-255 entries), a copy: the level's
   * exported palette unless setPalette changed it. Empty while loading or destroyed.
   */
  getPalette(): string[];
  /**
   * Replace the current level's colour palette for the rest of the game: it lasts across revisits
   * and is saved in checkpoints; restart() forgets it. Re-applies the palette check (when it checks
   * the level's palette) and trap particle colours (they snap to the nearest palette colour). Object
   * colours, the background and room colours are left alone. Throws a readable Error for a
   * non-array, an empty list, a bad colour (named by index), more than 255 colours, or while no
   * level is loaded.
   */
  setPalette(colours: string[]): void;
  /**
   * Turn the cell tops (the caps seen from above, solid and open) on or off in play. They are
   * one-sided, so they only show with a camera raised above the ceiling. Overrides
   * `graphics.drawTops` until called again; lasts across level changes, rebuilds and restart(), and
   * isn't saved in checkpoints (configuration). With no level loaded it is stored and applied at the
   * next build. Throws a readable Error unless `on` is a boolean.
   */
  setTopsVisible(on: boolean): void;
  /**
   * Rain over the open sky cells: `true` = on (with the level's own settings, or the defaults on a level
   * without rain), `false` = off, `null` = as each level says, the default. Looks only. Lasts across level
   * changes, rebuilds and restart(), and isn't saved in checkpoints. With no level loaded it is stored and
   * applied at the next build. Throws a readable Error for anything else.
   */
  setRain(on: boolean | null): void;
  /**
   * How strongly the texture pack's height maps light the 3D view: 0 = flat (off), 1 = as painted,
   * 2 = double; values outside 0..2 are clamped. Overrides `graphics.bumpAmount` until called
   * again; lasts across level changes, rebuilds and restart(), and isn't saved in checkpoints
   * (configuration). With no level loaded it is stored and applied at the next build. Throws a
   * readable Error unless `amount` is a finite number.
   */
  setBumpAmount(amount: number): void;
  /** The bump amount in effect: the setBumpAmount override, else `graphics.bumpAmount`, else 1. */
  getBumpAmount(): number;
  /**
   * How dark the inner corners of rooms and corridors get in the 3D view: 0 = off, 1 = black in the
   * corner; values outside 0..1 are clamped. Overrides `graphics.cornerShading` until called again;
   * lasts across level changes, rebuilds and restart(), and isn't saved in checkpoints
   * (configuration). With no level loaded it is stored and applied at the next build. Throws a
   * readable Error unless `amount` is a finite number.
   */
  setCornerShading(amount: number): void;
  /**
   * Light a placed Light or furniture that gives light, or put it out (section 11.5g). Current level only; no
   * turn passes. Fires "light" (`by: "host"`) when it changes; true also when it was so already. Wrong
   * argument types throw. Unknown, not a light, destroyed or no level: false and a warning.
   */
  setLight(id: string, on: boolean): boolean;
  /** The current level's lights (copies), lit or not, without destroyed ones. `[]` with no level. */
  getLights(): LightInfo[];
  /** The corner shading in effect: the setCornerShading override, else `graphics.cornerShading`, else 0. */
  getCornerShading(): number;
  /**
   * Mipmaps on distant walls, floors, ceilings and doors: less shimmer, a softer look. Overrides
   * `graphics.mipmaps` until called again; kept across level changes, rebuilds and restart(); not in
   * checkpoints. With no level loaded it is applied at the next build. Throws unless `on` is a boolean.
   */
  setMipmaps(on: boolean): void;
  /** Whether mipmaps are on: the setMipmaps override, else `graphics.mipmaps`, else false. */
  getMipmaps(): boolean;
  /**
   * Tilt the first-person view: degrees, positive = down, clamped to graphics.lookUpLimit and lookDownLimit
   * (widened to include graphics.cameraPitch). No turn passes. Kept across level changes and rebuilds; restart()
   * and checkpoint restores go back to Camera pitch; not saved. Throws unless `degrees` is a finite number.
   */
  setCameraPitch(degrees: number): void;
  /** The view's pitch in degrees, positive = down (graphics.cameraPitch until something tilts it). */
  getCameraPitch(): number;
  /**
   * The underwater view (tint, murk, sway) while the camera is below a flowing fluid's surface:
   * `amount` 0..1 (0 = off; clamped), `sway` false keeps the picture still (absent = as it was).
   * Only a picture. Overrides `graphics.underwater` and `graphics.underwaterSway` until called again;
   * kept across level changes, rebuilds and restart(); not in checkpoints. Throws unless `amount` is a
   * finite number and `sway` a boolean. The "underwater" event still fires at 0.
   */
  setUnderwater(amount: number, opts?: { sway?: boolean }): void;
  /** The underwater view in effect, and the fluid the camera is below now (its type id, or null). */
  getUnderwater(): { amount: number; sway: boolean; under: string | null };
  /**
   * Fluid (section 11.5), on the current level only. addFluid adds `amount` floor steps (default 1)
   * of fluid type `type` (a project fluid id) to each open cell within `radius` cells (default 0 =
   * just that cell); cells holding another fluid are skipped. `drowns` sets the type's drowning dice
   * on this level. Returns the cells changed. It draws at once and fires "fluidchange" (reason
   * "host"); no turn passes and nothing drowns until the next turn ends. Throws a readable Error for
   * an unknown type, a cell out of bounds (or solid, with radius 0), an amount that isn't a finite
   * number above 0, a radius that isn't a whole number 0..8, bad dice, or no level loaded.
   */
  addFluid(x: number, z: number, type: string, amount?: number, opts?: AddFluidOptions): number;
  /**
   * Set the drowning dice of fluid type `type` on the current level, such as "2d4", or "" so that it doesn't
   * drown (for a game with rules of its own). A Water source that pours the type sets them again; a sea has
   * its own. A level never told otherwise uses "1d6". Throws for an unknown type, bad dice or no level loaded.
   */
  setDrowning(type: string, dice: string): void;
  /**
   * Empty the cells within `radius` (0..8, default 0) of (x, z), or the whole current level
   * with no arguments. Returns the cells emptied; fires "fluidchange"
   * ("host") when any were. Throws for a cell out of bounds, only one coordinate, a bad radius, or
   * no level loaded.
   */
  removeFluid(x?: number, z?: number, radius?: number): number;
  /** The fluid on a cell of the current level, or null when nothing is visible there. Throws for a cell out of bounds or no level loaded. */
  getFluidAt(x: number, z: number): FluidAt | null;
  /**
   * Put a sea on the current level in place of its Sea objects: `height` is the surface's floor height
   * in floor steps (-100..100, fractions rounded to sevenths), `type` a flowing fluid (default "water"),
   * `levelsPerTurn` how fast it moves (0..70, default 7; 0 = at once), `drowns` its drowning dice (default
   * "1d6", "" = doesn't drown). null holds the sea off. It starts moving on the next turn, but with
   * `levelsPerTurn` 0 it is drawn at once with "fluidchange" ("host") and "seachange". Saved in
   * checkpoints, forgotten on restart. Throws a readable Error for a bad value or no level loaded.
   */
  setSea(sea: SeaInput | null): void;
  /** Hand the current level's sea back to its Sea objects, from the next turn. Throws when no level is loaded. */
  resetSea(): void;
  /** The current level's sea, or null when there is none now. Throws when no level is loaded. */
  getSea(): SeaInfo | null;
  /** The tide of the current level's sea, or null: no sea with a tide is on, or the host's setSea is in charge. Throws when no level is loaded. */
  getTide(): TideInfo | null;
  /**
   * Sprite effects (section 11.5). `target` is a level object id on the current level that can
   * carry a stack (a billboard, or a wall-displayed checkpoint), `"item:<uid>"` for a floor item
   * here, or the player start's id for the party sprite. Stacks set here replace the authored
   * `props.effects` on this level: they last across revisits and are saved in checkpoints;
   * restart() forgets them; they are never written to the project. Picking a floor item up drops
   * its entry. Wrong argument types throw a readable Error; an unknown target, type or entry id, a
   * full stack (8) or no level loaded return false / null and log a warning.
   *
   * getEffects: the stack drawn now (the runtime one, else the authored one), a copy; null for an
   * unknown target.
   */
  getEffects(target: string): SpriteEffect[] | null;
  /**
   * Tint a billboard or a wall, floor or ceiling decal (section 11.5). `objectId` is the id of any
   * object on the current level except a door, logic gate or illusory wall, `"item:<uid>"` for a
   * floor item, or the player start's id for the party sprite. `colour` is `#rrggbb` (any other string returns false and changes nothing);
   * `null` clears the runtime tint so the authored one (`props.tint`) shows again, and a strength
   * given with `null` is ignored. `strength` is clamped to 0..1; left out, it is 1 for a new tint or
   * the runtime strength already set. White or strength 0 shows the sprite untinted (so it can
   * un-tint an authored tint). The tint multiplies the sprite's colours (before its effects on a billboard, before lighting and fog on a decal). Like
   * effects it lasts across revisits and is saved in checkpoints; restart() forgets it; it is never
   * written to the project; picking a floor item up drops its entry. Wrong argument types throw a
   * readable Error; an unknown target (a door, logic gate, illusory wall or an object elsewhere) or no level
   * loaded returns false and logs a warning. Returns true when applied.
   */
  setTint(objectId: string, colour: string | null, strength?: number): boolean;
  /**
   * Float `text` up from above a billboard, rising and fading (about 0.9 s; several on one target
   * start 150 ms apart). `target` is an object id, `"item:<uid>"` or the player start id (the party
   * sprite: nothing is drawn while it is hidden, see the camera offset). `text` is a non-empty
   * string drawn in the built-in ASCII glyphs (CP437; characters with no glyph are dropped, at most
   * 12 kept); `colour` an optional "#rrggbb" (default: the project's neutral number colour). It
   * draws whatever the project's "Floating numbers" setting says, only while the level is live, and
   * is frozen by pause(). Throws a readable Error on a bad target, text or colour. Returns true
   * when drawn, false (with a warning for an unknown target) when there was nothing to draw it on:
   * no level loaded, a target that isn't a billboard on the current level, a hidden party sprite,
   * or text with no drawable character.
   */
  showFloatingText(target: string, text: string, colour?: string): boolean;
  /** Replace the whole stack (cleaned like a saved one; missing ids assigned). `null` puts the authored stack back. */
  setEffects(target: string, stack: SpriteEffectInput[] | null): boolean;
  /**
   * Insert an effect at `index` (default the end; clamped). Returns its id: `effect.id` when given
   * and unused, else the lowest free `fx<n>`. Null for an unknown target or type, or a full stack.
   */
  addEffect(target: string, effect: SpriteEffectInput, index?: number): string | null;
  /** Remove entry `fxId`. */
  removeEffect(target: string, fxId: string): boolean;
  /** Move entry `fxId` to `toIndex` (clamped). Ids stay as they are. */
  moveEffect(target: string, fxId: string, toIndex: number): boolean;
  /** Switch entry `fxId` on or off (its settings are kept). */
  setEffectEnabled(target: string, fxId: string, enabled: boolean): boolean;
  /**
   * Merge settings into entry `fxId`, clamped; unknown keys are ignored and an invalid value (a bad
   * colour, say) keeps the old one. A dissolve with `play: "none"` follows its `amount`, so a host
   * loop can animate it; changing `play` restarts the play.
   */
  patchEffect(target: string, fxId: string, params: Record<string, unknown>): boolean;
  /**
   * Override the death effect of a monster or of destructible billboard furniture on the current
   * level (section 11.5): a placed piece, a falling block's dropped piece (`<blockId>~seal<n>`) or the
   * falling block itself (all its pieces; a piece's own override wins). `null` puts the authored one
   * (`props.deathEffect`) back, `{ type: "none" }` turns the animation off (removed at once),
   * anything else is cleaned like a saved one (settings clamped, unknown keys dropped). Called from
   * a "monster" (or "furnituredestroyed") handler for the killing blow, it picks that death. Kept
   * across revisits and saved in checkpoints; restart() forgets it. Never throws: an id that isn't a
   * monster or destructible billboard furniture on the current level, an unknown type or a value
   * that isn't an object returns false with a warning.
   */
  setDeathEffect(id: string, effect: DeathEffectInput | null): boolean;
  /**
   * A monster's or destructible furniture's death effect now (the override, else the authored one), a
   * copy; null for none, a decal-drawn monster or piece, or an unknown id.
   */
  getDeathEffect(id: string): DeathEffect | null;
  /**
   * Internal (the editor preview's checkbox; not on the runtime's Game): turn the palette check
   * on (an already resolved setting; `palette: "level"` follows each level's palette) or off (`null`).
   * Applies to the current level now and to every level built later (level change, restart,
   * rebuild, checkpoint restore).
   */
  setPaletteCheck(check: PaletteCheckSetting | null): void;
  /** Internal (the sound effects; not on the runtime's Game): where an object of the current level is, dead or not, and its own sounds. Null for an unknown id. */
  soundSource(id: string): SoundSource | null;
  /** Internal, as soundSource: the ids of the current level's objects with an ambient sound. */
  soundObjects(): string[];
  destroy(): void;
}

/** What `Session.soundSource` says about an object. */
export interface SoundSource {
  x: number;
  z: number;
  trapType?: string;
  sounds?: ObjectSounds;
  /** False when it is dead, gone or not here yet, and for a light that is out: its ambient sound is silent. */
  live: boolean;
}

/**
 * A host's setPalette() list, validated: an array of 1-255 `#rgb` / `#rrggbb` colours, returned as
 * lowercase `#rrggbb` with duplicates dropped (the first kept). Throws a readable Error otherwise
 * (nothing is silently trimmed).
 */
function validatePalette(v: unknown): string[] {
  if (!Array.isArray(v)) throw new Error(`Roguelike: setPalette(colours) needs an array of "#rrggbb" colours (got ${v === null ? "null" : typeof v})`);
  if (v.length === 0) throw new Error("Roguelike: setPalette(colours): the palette is empty; give at least one \"#rrggbb\" colour");
  if (v.length > MAX_PALETTE_COLORS) throw new Error(`Roguelike: setPalette(colours): the palette has ${v.length} colours; at most ${MAX_PALETTE_COLORS} are allowed`);
  const out = new Set<string>();
  v.forEach((c: unknown, i) => {
    const hex = normaliseHex(c);
    if (hex === undefined) throw new Error(`Roguelike: setPalette(colours): colours[${i}] must be a "#rgb" or "#rrggbb" colour (got ${typeof c === "string" ? JSON.stringify(c.slice(0, 40)) : typeof c})`);
    out.add(hex);
  });
  return [...out];
}

/** atomic-core's explored/visible masks (its private `_internal.minimapState`), or null if the shape changed. */
function atomicFog(game: unknown, width: number, height: number): { explored: Uint8Array; visible: Uint8Array } | null {
  const st = (game as { _internal?: { minimapState?: { explored?: unknown; visible?: unknown } | null } } | null)?._internal?.minimapState;
  const n = width * height;
  if (!st || !(st.explored instanceof Uint8Array) || !(st.visible instanceof Uint8Array)) return null;
  return st.explored.length === n && st.visible.length === n ? { explored: st.explored, visible: st.visible } : null;
}

interface Current {
  level: Level;
  live: LiveLevel;
  sim: Simulator;
  /** The overlay layers markCells() drew. */
  marks?: string[];
  /** Where pushed furniture has ended up on this level. */
  pos: Map<string, CellRef>;
  /** Player cell at the end of the last simulated turn. */
  lastPos: CellRef;
  /** Trap particle effects on this level's renderer. */
  fx: TrapFxPlayer;
  /** The held state each pressure plate's tint was last synced to (absent = up, as built). */
  plateHeld?: Map<string, boolean>;
  /** Firing turns of this level's animated blade traps (frames advance with the turn counter). */
  blades: BladeAnimator;
  /** Falling blocks' standing furniture pieces (piece ids) on the live level right now (see syncSealed). */
  sealed?: Set<string>;
  /** Gas trap ids whose cloud is drawn on this level now (each under fx source id `gas:<trapId>`). */
  gasShown: Set<string>;
  /** Blocking illusory walls re-enabled under the party: they block once it steps off (see syncParty). */
  pendingWalls?: Set<string>;
  /** Falling blocks waiting for the party's push-aside move to finish before their newest piece is shown. */
  sealPushes?: Map<string, CellRef>;
  /** Rolling pieces that shoved the party out of the cell they took (see flushSealPushes). */
  rollPushes?: string[];
  /** The party's move those shoves add up to: from where it stood at the first to where the last left it. */
  partyPush?: { from: CellRef; to: CellRef };
  /** Falling blocks with Dropped furniture on this level, and the cached playLevel (see there). */
  pieceBlocks?: PlacedObject[];
  play?: { key: string; level: Level };
  /**
   * Slain monsters and destroyed furniture playing their death effect on this live level: what
   * monsterremoved / furnitureremoved will report. `furniture`: the piece and the drops still to toss
   * when it ends (a monster has none).
   */
  /**
   * Death effects playing. A furniture entry with type "none" is a placeholder held while its
   * "furnituredestroyed" handlers run, so a handler that moves the game on finishes (or, on a
   * restart or restore, silently drops) it like any other; `gone` = nothing left to draw (forgotten,
   * or already drawn destroyed).
   */
  dying?: Map<string, { type: DeathEffectType | "none"; x: number; z: number; name: string; furniture?: { o: PlacedObject; dropped: FloorItem[]; gone?: boolean } }>;
}

type Mover = { id: string; at: CellRef; prev: CellRef };

type Destination = { d: LevelCellValue; why: string; reason: TravelReason; facing?: Facing };

/** A monster's display name: its `name` prop, else its type. */
const monsterNameOf = (o: PlacedObject) => (typeof o.props.name === "string" && o.props.name.trim()) || String(o.props.type || "monster");

export function createSession(opts: SessionOptions): Session {
  // The combat menu's options are gone: a host still passing them is told so (fail loudly).
  if ((opts as { combatSides?: unknown }).combatSides !== undefined)
    throw new Error('Roguelike: the "combatSides" option was removed (the combat menu is gone; see DOCUMENTATION.md 11.4)');
  /** The party's pack (host input validated here too). */
  /** The sprites coin piles draw, by amount, cleaned at the boundary. */
  const coinLook = normaliseCoinLook(opts.coins);
  const pack = createInventory(opts.inventory, coinLook);
  const itemById = new Map((opts.items ?? []).map((d) => [d.id, d]));
  /** Items giveItem() has made. */
  let givenSeq = 0;
  if (opts.depthOf !== undefined && typeof opts.depthOf !== "function") throw new Error("Roguelike: depthOf must be a function (levelId) => depth");
  if (opts.levelOrder !== undefined && (!Array.isArray(opts.levelOrder) || !opts.levelOrder.every((id) => typeof id === "string")))
    throw new Error("Roguelike: levelOrder must be an array of level id strings");
  const levelOrder: readonly string[] = opts.levelOrder ? [...opts.levelOrder] : [];
  if (opts.ignoreIds !== undefined && (!(opts.ignoreIds instanceof Set) || ![...opts.ignoreIds].every((id) => typeof id === "string")))
    throw new Error("Roguelike: ignoreIds must be a Set of object id strings");
  const ignoreIds: ReadonlySet<string> = new Set(opts.ignoreIds ?? []);
  /** A level's depth for quality rolls (host input: checked when the level is first built). */
  const depthFor = (levelId: string): number => {
    if (!opts.depthOf) return 1;
    const d = opts.depthOf(levelId);
    if (typeof d !== "number" || !Number.isInteger(d) || d < 1)
      throw new Error(`Roguelike: depthOf("${levelId}") returned ${String(d)}; expected a whole number of at least 1`);
    return d;
  };
  const events = createEmitter<SessionEvents>((err, type) => console.error(`Roguelike: "${String(type)}" handler threw`, err));
  /** The session's rng, with readable state so checkpoints save it (none when the host passes its own `rng`). */
  const stateRng = opts.rng ? null : createStateRng(Date.now() & 0x7fffffff);
  const rng: Rng = opts.rng ?? stateRng!.next;
  /** Per level, kept across stairs/teleports so revisited levels remember their traps and furniture. */
  const sims = new Map<string, Simulator>();
  const moved = new Map<string, Map<string, CellRef>>();
  /** What a level's simulator calls when it moves furniture (a rolling piece): the one record of where it stands. */
  const placeFurnitureOn = (levelId: string) => (id: string, cell: CellRef) => {
    let at = moved.get(levelId);
    if (!at) moved.set(levelId, (at = new Map()));
    at.set(id, cell);
  };
  let current: Current | null = null;
  /** Doors per level (open/locked by door id), remembered on leaving and rebuilding a level; restart() forgets them. */
  const doorsByLevel = new Map<string, Map<string, { open: boolean; locked: boolean }>>();
  /** Fluid types (core id = index + 1), cleaned at the boundary. */
  const fluidTypes = normaliseFluids(opts.fluids);
  /** What the fluid worlds need of the types (contact damage with its effective damage type). */
  const fluidWorldTypes: FluidWorldType[] = fluidTypes.map((t) => ({
    id: t.id, flows: t.flows, name: t.name, ...(t.damage ? { damage: t.damage } : {}), damageType: fluidDamageType(t),
  }));
  /**
   * The fluid world per level (Water sources' and the host's fluid), built on first use and kept across
   * revisits and saved in checkpoints; restart() forgets it.
   */
  const fluidByLevel = new Map<string, FluidWorld>();
  /** The host's setSea per level, in place of its Sea objects: a sea to move towards, or null = held off. */
  const seaHostByLevel = new Map<string, SeaTarget | null>();
  /** Levels whose sea has been shown or was set moving: from then on it moves there, it no longer arrives at full height. Saved. */
  const seaSeen = new Set<string>();
  /** Levels whose starting water (CellLayers.water) has been poured, or that a checkpoint restored: it never comes back. */
  const startWaterSet = new Set<string>();
  /** Source streams drawn since each world's last turn. Not saved: a restore builds new worlds. */
  const poursByWorld = new WeakMap<FluidWorld, VoxelPour[]>();
  /**
   * Fluid from a restored checkpoint for levels not built since: each becomes the level's world
   * when the level is next built (on the terrain it has then), and is saved as is meanwhile.
   */
  const pendingFluid = new Map<string, ParsedFluidSave>();
  /** The gas world per level (gas trap clouds), built on the first puff, kept across revisits and saved in checkpoints; restart() forgets it. */
  const gasByLevel = new Map<string, GasWorld>();
  /** Gas from a restored checkpoint for levels not built since (as pendingFluid). */
  const pendingGas = new Map<string, ParsedGasSave>();
  /**
   * Effect stacks the host set (setEffects, addEffect...), per level by target id; they replace the
   * authored stack (an empty one too). Kept across revisits and saved in checkpoints; restart() forgets them.
   */
  const effectsByLevel = new Map<string, Map<string, SpriteEffect[]>>();
  /**
   * Death effects the host set (setDeathEffect), per level by monster, furniture, piece or falling
   * block id; "none" = no animation. They replace the authored `props.deathEffect`. Kept across
   * revisits and saved in checkpoints; restart() forgets them.
   */
  const deathByLevel = new Map<string, Map<string, DeathEffect | "none">>();
  /**
   * What a death effect can be set on by `id` on `level`: a monster; destructible billboard furniture
   * (canHaveDeathEffect); a falling block's piece of such furniture (built from its block; whether the
   * sim still has it isn't checked here); or a falling block whose dropped furniture is such (`o`: its
   * first piece). undefined for anything else.
   */
  function deathSubject(level: Level, id: string): { kind: "monster" | "furniture" | "piece" | "block"; o: PlacedObject } | undefined {
    const o = level.objects.find((k) => k.id === id);
    // An ambush copy (not in the host's level): its template's.
    const templateId = o ? undefined : spawnTemplateOf(id);
    const template = templateId === undefined ? undefined : level.objects.find((k) => k.id === templateId && k.kind === "monster");
    if (template) return { kind: "monster", o: { ...template, id } };
    if (o) {
      if (o.kind === "monster") return { kind: "monster", o };
      if (o.kind === "decoration") return canHaveDeathEffect(o) ? { kind: "furniture", o } : undefined;
      const first = dropsFurniture(o) ? sealPieceOf(o, 1) : null;
      return first && canHaveDeathEffect(first) ? { kind: "block", o: first } : undefined;
    }
    const piece = isSealPieceId(id) ? sealPieceFor(level, id) : undefined;
    return piece && canHaveDeathEffect(piece) ? { kind: "piece", o: piece } : undefined;
  }
  /**
   * A monster's or destructible furniture's death effect on `level` now: the host's override (for a
   * falling block's piece: its own, else its block's), else the authored one (a piece's comes from
   * its block's dropped furniture); null for none, an unknown id, or a monster or piece drawn as a
   * decal (no sprite to animate).
   */
  function effectiveDeath(level: Level, id: string): DeathEffect | null {
    const sub = deathSubject(level, id);
    if (!sub) return null;
    if (sub.kind === "monster" && effectiveDisplay(level, sub.o) !== "billboard") return null;
    const overrides = deathByLevel.get(level.id);
    let ov = overrides?.get(id);
    if (ov === undefined && sub.kind === "piece") ov = overrides?.get(sealBlockIdOf(id)!);
    if (ov === "none") return null;
    return ov ?? deathEffectOf(sub.o);
  }
  /** Tints the host set (setTint), per level by target id. Kept across revisits and saved in checkpoints; restart() forgets them. */
  const tintsByLevel = new Map<string, Map<string, RuntimeTint>>();
  /** Colour palettes the host set (setPalette), per level; absent = the level's exported palette. restart() forgets them. */
  const paletteByLevel = new Map<string, string[]>();
  /** A level's palette: the host's (setPalette), else its own (levelPalette). */
  const paletteOf = (level: Level): readonly string[] => paletteByLevel.get(level.id) ?? levelPalette(level);
  /** Checkpoints: the ones the party is in range of on this level, the one waiting to be saved, and the last save. */
  let inside = new Set<string>();
  let due: string | null = null;
  let lastCheckpoint: CheckpointState | null = null;
  /** Minimap: fog and remembered monsters per level (cleared by restart()), the shared image and its dirty flag. */
  const exploredByLevel = new Map<string, Uint8Array>();
  const seenMonstersByLevel = new Map<string, SeenMonsters>();
  let minimap: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; image: ImageData } | null = null;
  let minimapDirty = true;
  /** Levels whose pending shoves of the party are being run, and that run (see flushSealPushes). */
  const flushingPushes = new WeakMap<Current, Promise<void>>();
  let minimapColors: ResolvedColors = resolveDefaultColors();
  let fogWarned = false;
  /** The party sprite (re-checked: sprite names must be strings, the threshold is clamped), or null for none. */
  const partySprite: PartySpriteConfig | null = opts.partySprite
    ? partySpriteConfigOf({ sprite: opts.partySprite.normal, hurtSprite: opts.partySprite.hurt, deadSprite: opts.partySprite.dead, hurtThreshold: opts.partySprite.hurtThreshold, effects: opts.partySprite.effects, tint: opts.partySprite.tint, tintStrength: opts.partySprite.tintStrength, deathEffect: opts.partySprite.deathEffect })
    : null;
  /** The party sprite's last non-dead look: a dead party without a dead sprite keeps it. */
  let partyLookBefore: Exclude<PartySpriteState, "dead"> = "normal";
  /** A party look update is waiting for the end of the running HP changes (one per damage event, not per character). */
  let partyLookQueued = false;
  const party = createParty(
    opts.party ?? { maxHp: 20 },
    (c) => events.emit("stat", c),
    (c) => {
      queuePartyLook();
      queueMusic();
      events.emit("hp", c);
    },
  );
  /** Part of the party's definition, not its state: restart() keeps it and checkpoints don't save it. */
  const basePartyDamageType = opts.party?.damageType ?? DEFAULT_MELEE_DAMAGE_TYPE;
  /** What the party's gear does now (read live: the pack changes). */
  const gearNow = (): GearTotals => gearTotals(pack.entries(), itemById, basePartyDamageType);
  /**
   * Show the party sprite's look for the party's HP now (every level build, and after HP changes).
   * `partyLookBefore` only moves on a look that isn't dead, so a dead sprite left blank keeps the look
   * the party had just before the blow that killed it.
   */
  function syncPartyLook(startDeath = true) {
    partyLookQueued = false; // this sync covers a queued one
    if (partySprite) {
      const state = partySpriteState(party.state(), partySprite.hurtThreshold);
      if (state !== "dead") partyLookBefore = state;
      current?.live.setPartyLook(state, partyLookBefore);
    }
    // A party that is down (a level built while dead, or a look sync after the blow) starts its death.
    if (startDeath && dead && partyDeath === "idle" && startPartyDeath() === "none") finishPartyDeath("none", false);
  }
  /** After an HP change: one look update once the whole change (a restore, a maxHp change) has landed. */
  function queuePartyLook() {
    if (!partySprite || partyLookQueued) return;
    partyLookQueued = true;
    queueMicrotask(() => {
      if (!partyLookQueued) return; // a direct sync already did it
      partyLookQueued = false;
      if (!destroyed) syncPartyLook();
    });
  }
  /** The starting tokens, never written: what quest token triggers on a never-visited level compare with. */
  const startTokens = createTokens(opts.tokens);
  /** A queued fireTokenTriggers() is waiting (see queueTokenTriggers). */
  let tokenTriggersQueued = false;
  /** The tide is writing its token (see followTide). */
  let tideWrites = false;
  /** The tide's phase when followTide last looked, on the current level. */
  let tidePhase: TidePhase | null = null;
  /** Set once the session is up; token changes before that have no level to report. */
  const tokens = createTokens(opts.tokens, (c) => {
    const at = { levelId: current?.level.id ?? "", turn };
    events.emit("tokenchange", { ...c, ...at });
    const text = c.value === undefined ? `Quest: ${c.key} cleared` : `Quest: ${c.key} = ${String(c.value)}`;
    events.emit("broadcast", {
      ...at, channel: QUEST_CHANNEL, message: c.value === undefined ? c.key : `${c.key}=${String(c.value)}`,
      token: c, sourceId: c.sourceId, text,
    });
    // The tide would fill the log.
    if (!tideWrites) log("broadcast", text);
    // Never checked here: this runs inside apply(), and the simulator must not be re-entered.
    queueTokenTriggers();
    queueMusic();
  });
  events.on("floor", () => { minimapDirty = true; });
  let turn = 0;
  let dead = false;
  let paused = false;
  let destroyed = false;
  let busy = false;
  /** restoreCheckpoint() calls waiting for the running action to settle; runTask() wakes them. */
  let idleWaiters: (() => void)[] = [];
  /**
   * The party sprite's death: "idle" (alive, or not started), "playing" its effect, or "gone" (done
   * or cut short; the sprite stays hidden until a revive, restart or restore).
   */
  let partyDeath: "idle" | "playing" | "gone" = "idle";
  /** Real-time safety for a playing party death (a hidden tab stops animation frames). */
  let partyDeathTimer: ReturnType<typeof setTimeout> | null = null;
  /** Calls (restart, restoreCheckpoint, respawn) waiting for the party death effect to end. */
  let partyDeathWaiters: { resolve: () => void; reject: (e: Error) => void }[] = [];
  /** The effect type a playing party death reports in "partyremoved". */
  let partyDeathType: DeathEffectType | "none" = "none";
  /** The respawn() in flight: a second call shares it. */
  let respawning: Promise<RespawnResult> | null = null;
  /** A restart() waiting on the party death effect: a second call meanwhile shares it (one rebuild). */
  let restartingAfterDeath: Promise<void> | null = null;
  /** The playing party death's effect length, for re-arming the safety timer after a pause. */
  let partyDeathMs = 0;
  /** step() is running its one action while paused. */
  let stepping = false;
  let rebuildTimer: ReturnType<typeof setTimeout> | null = null;
  const pausedKeys = opts.pausedKeys ?? "ignore";
  let showHidden = !!opts.showHidden;
  /** The palette check every level build gets (setPaletteCheck changes it). */
  let paletteCheck: PaletteCheckSetting | null = opts.paletteCheck ?? null;
  /** setTopsVisible's override of graphics.drawTops (null = follow the graphics). Configuration: not in checkpoints. */
  let topsOverride: boolean | null = null;
  /** setRain's override of the levels' own rain (null = follow them). Not in checkpoints. */
  let rainOverride: boolean | null = null;
  const topsOn = () => topsOverride ?? opts.graphics.drawTops !== false;
  /** setBumpAmount's override of graphics.bumpAmount (null = follow the graphics). Configuration: not in checkpoints. */
  let bumpOverride: number | null = null;
  /** setCornerShading's override of graphics.cornerShading (null = follow the graphics). Configuration: not in checkpoints. */
  let cornerOverride: number | null = null;
  /** setMipmaps's override of graphics.mipmaps (null = follow the graphics). Configuration: not in checkpoints. */
  let mipmapOverride: boolean | null = null;
  /** The tilt from setCameraPitch or the look input (null = Camera pitch). Not in checkpoints. */
  let pitchOverride: number | null = null;
  const pitchNow = () => pitchOverride ?? restingPitch(opts.graphics);
  /** setUnderwater's overrides of graphics.underwater and underwaterSway (null = follow the graphics). Configuration: not in checkpoints. */
  let underwaterOverride: { amount: number | null; sway: boolean | null } = { amount: null, sway: null };
  const underwaterNow = () => ({
    amount: underwaterOverride.amount ?? clampUnderwater(opts.graphics.underwater),
    sway: underwaterOverride.sway ?? opts.graphics.underwaterSway !== false,
  });
  /** The fluid the camera is below, as last reported by "underwater"; null = none. */
  let underFluid: string | null = null;
  /** The camera went below a fluid's surface (its type), or came up (null): "underwater", when that is news. */
  function setUnderFluid(levelId: string, type: string | null) {
    if (type === underFluid) return;
    const was = underFluid;
    underFluid = type;
    events.emit("underwater", { levelId, turn, under: type !== null, type: type ?? was! });
  }
  /** The music areas the party is in or whose condition holds, the oldest first, and the level they are on. Never saved: they follow from the rest. */
  let held: MusicArea[] = [];
  let heldLevel: string | null = null;
  let musicRestarted = false;
  /** The last "music" event, to tell what is news. */
  let musicKey = "";
  /** A quest token for the music. A tide's stands still on other levels than its own, so there the turn says where the tide is. */
  function musicToken(cur: Current, key: string) {
    if (tideNow(cur)?.token === key) return tokens.get(key);
    for (const id of levelOrder) {
      const level = id === cur.level.id || seaHostByLevel.has(id) ? undefined : opts.levels(id);
      if (!level) continue;
      const sim = sims.get(id);
      const tide = placedTide(level.objects, sim ? seaIsOn({ sim }) : (oid) => level.objects.some((o) => o.id === oid && o.props.startsOpen !== false && o.props.startsEnabled !== false), turn);
      if (tide?.token === key) return tide.phase;
    }
    return tokens.get(key);
  }
  let musicQueued = false;
  /** After a change of HP or a token: look once the running code is done. Arriving on a level looks by itself. */
  function queueMusic() {
    if (musicQueued || !opts.music?.cues.some((m) => m.when)) return;
    musicQueued = true;
    queueMicrotask(() => {
      musicQueued = false;
      if (current && heldLevel === current.level.id && !musicRestarted) syncMusic(current);
    });
  }
  function syncMusic(cur: Current) {
    if (current !== cur || destroyed) return;
    const piece = levelCue(opts.music, cur.level);
    const { hp, maxHp } = party.state();
    const on = piece ? conditionAreas(piece, { hp, maxHp, token: (key) => musicToken(cur, key) }) : [];
    held = enterOrder(heldLevel === cur.level.id && !musicRestarted ? held : [], [...musicAreasAt(cur.level, playerCell(cur)), ...on.map((name) => ({ source: `when:${name}`, name }))]);
    heldLevel = cur.level.id;
    const areas = areaNames(held);
    const area = (piece ? areas.find((a) => knowsArea(piece.cue, a)) : areas[0]) ?? null;
    const now = { cue: piece?.cue.id ?? null, name: piece?.cue.name ?? "", stems: levelStems(opts.music, cur.level), area, areas, battle: combat };
    const key = JSON.stringify([cur.level.id, now]);
    const restarted = musicRestarted;
    musicRestarted = false;
    if (key === musicKey && !restarted) return;
    musicKey = key;
    events.emit("music", { levelId: cur.level.id, turn, ...now, restarted });
  }
  const mipmapsNow = () => mipmapOverride ?? opts.graphics.mipmaps === true;
  const cornerNow = () => cornerOverride ?? clampCornerShading(opts.graphics.cornerShading);
  const bumpNow = () => bumpOverride ?? clampBumpAmount(opts.graphics.bumpAmount ?? 1);
  let mode: PlayMode = opts.mode ?? (opts.realtime === undefined ? DEFAULT_PLAY_MODE : opts.realtime ? "realtime" : "turnBased");
  if (!PLAY_MODES.includes(mode)) throw new Error(`Roguelike: unknown play mode "${String(mode)}"`);
  /** A fight is on (see syncEncounter). */
  let combat = false;
  /**
   * The rest in progress at a rest point (see beginRest), or null. Never saved: a restore, restart or
   * level change ends it. `hp`: the party's HP after the last rest turn; `swings`: monsterSwings then.
   */
  let rest: null | {
    id: string; levelId: string; name: string; x: number; z: number; turns: number; turnMs: number; done: number; total: number;
    healTotal: number; hp: number; swings: number; spent: boolean; uses: number; ambushChance: number;
  } = null;
  /** Rest point uses spent, per level by rest point id. Saved in checkpoints; restart() forgets them. */
  const restUses = new Map<string, Map<string, number>>();
  /** Monster attack swings so far (hit or miss): a swing during a rest stops it. */
  let monsterSwings = 0;
  /** The open NPC talk (see openTalk), or null. Never saved: a restore, restart, level change or rebuild closes it. */
  let talk: { cur: Current; view: TalkView; flow: DialogueFlow; line: DialogueLine } | null = null;
  const encounter = createEncounter(opts.initiative ?? {}, rng);
  let tickMs = clampTickMs(opts.tickMs ?? DEFAULT_TICK_MS);
  /** Configuration, not state: not part of checkpoints. */
  const checkedClickRange = (n: unknown): number => {
    if (typeof n !== "number" || Number.isNaN(n)) throw new Error(`Roguelike: click range must be a number, got ${String(n)}`);
    return clampClickRange(n);
  };
  /** Click damage per hit (0 = off, clicks interact). */
  let clickDamage = 0;
  let clickRange = opts.clickRange === undefined ? DEFAULT_CLICK_RANGE : checkedClickRange(opts.clickRange);
  let loadSeq = 0;
  /** Automatic floating numbers: on unless the project turned them off; the colours are its project-wide ones. */
  const floatOn = opts.floatingNumbers !== false;
  const floatColours = floatingColoursOf({ floatingDamageColour: opts.floatingColours?.damage, floatingHealColour: opts.floatingColours?.heal, floatingNeutralColour: opts.floatingColours?.neutral });
  /** A damage or healing amount as the plain integer a number shows. */
  const floatAmount = (n: unknown) => String(typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0);
  /**
   * An automatic number above `target` (a placement id; PARTY_SPRITE_ID for the party) on the level
   * being played. One call per hit or miss; a zero amount is a neutral "0". Skipped when the project
   * turned them off, the level isn't the current one any more, or the session is gone.
   */
  function floatNumber(cur: Current, target: string, kind: "damage" | "heal" | "miss" | "zero", amount = 0) {
    if (!floatOn || destroyed || current !== cur) return;
    const text = kind === "miss" ? "Miss" : floatAmount(amount);
    const colour = kind === "damage" ? floatColours.damage : kind === "heal" ? floatColours.heal : floatColours.neutral;
    cur.live.showFloatingText(target, text, colour);
  }
  if (opts.keys !== undefined && opts.keys !== false) {
    if (opts.keys === null || typeof opts.keys !== "object" || Array.isArray(opts.keys)) throw new Error("Roguelike: keys must be an object of action → key codes, or false");
    for (const k of Object.keys(opts.keys)) {
      if (!(ACTIONS as readonly string[]).includes(k)) throw new Error(`Roguelike: unknown action "${k}" in keys (the actions are ${ACTIONS.join(", ")})`);
    }
  }
  const keymap: KeyMap | null = opts.keys === false ? null : { ...DEFAULT_KEYS, ...opts.keys };

  function setPitch(degrees: number) {
    pitchOverride = clampPitch(degrees, pitchLimits(opts.graphics));
    if (current && !destroyed) current.live.setCameraPitch(pitchOverride);
  }
  function recentre() {
    pitchOverride = null;
    if (current && !destroyed) current.live.setCameraPitch(restingPitch(opts.graphics));
  }
  /** The built-in look up/down input; null when turned off, or with no DOM. */
  const lookIn = opts.graphics.lookControls !== false && typeof document !== "undefined" && typeof window !== "undefined"
    ? attachLookInput({
        keys: lookKeys(keymap), canvas: () => current?.live.renderer.canvas ?? null,
        allowed: () => !paused && !dead && !destroyed && !talk,
        tilt: (d) => setPitch(pitchNow() + d), recentre,
        rightClick: (x, y) => current?.live.dispatchRightClick(x, y),
      }, { doc: document, win: window, raf: (cb) => requestAnimationFrame(cb), caf: (id) => cancelAnimationFrame(id) })
    : null;

  const log = (kind: SimEventKind | "info" | "blocked", text: string) =>
    events.emit("log", { kind, text, levelId: current?.level.id ?? null });

  /**
   * After any HP change: the party dies when its HP reaches 0, and revives when it is above 0 again.
   * The one place `dead` changes and "death" fires (once per death).
   */
  const checkDeath = (sourceId?: string) => {
    const down = party.state().hp <= 0;
    if (down && !dead) {
      dead = true;
      lookIn?.release();
      interruptRest("death");
      closeTalk("death");
      due = null; // no checkpoint for the turn the party died in
      endCombat("death");
      syncMode();
      // The effect starts before "death" is emitted, so a handler calling restart() already finds it playing.
      syncPartyLook(false);
      const started = startPartyDeath();
      events.emit("death", { levelId: current?.level.id ?? "", turn, ...(sourceId !== undefined ? { sourceId } : {}) });
      if (started === "none" && partyDeath === "gone") finishPartyDeath("none", false);
    } else if (!down && dead) {
      dead = false;
      syncMode();
      // A revive (HP above 0 again, a restart or a restore): the sprite goes back to the look for the HP now.
      current?.live.cancelPartyDeath();
      if (partyDeath === "playing") finishPartyDeath(partyDeathType, true);
      partyDeath = "idle";
      syncPartyLook(false);
    }
  };

  /**
   * Begin the party sprite's death effect on the live level. "playing" when an effect started;
   * otherwise "none": the phase is "gone" at once and the caller reports it (finishPartyDeath).
   */
  function startPartyDeath(): "playing" | "none" {
    const effect = partySprite?.deathEffect ?? null;
    const live = current?.live;
    if (effect && live) {
      partyDeath = "playing";
      if (live.playPartyDeath(effect, () => { if (partyDeath === "playing") finishPartyDeath(effect.type, false); })) {
        if (partyDeath === "playing") {
          partyDeathType = effect.type;
          partyDeathMs = effect.durationMs;
          if (!paused) armPartyDeathSafety();
        }
        return "playing";
      }
    }
    partyDeath = "gone";
    return "none";
  }

  /**
   * (Re)start the real-time safety for a playing party death (a hidden tab stops animation frames).
   * It runs only while the game runs: a pause freezes the effect on purpose and clears it, and a
   * resume re-arms it with the effect's full length plus the margin, so paused time never counts.
   */
  function armPartyDeathSafety() {
    if (partyDeathTimer !== null) clearTimeout(partyDeathTimer);
    partyDeathTimer = setTimeout(() => {
      partyDeathTimer = null;
      interruptPartyDeath();
    }, partyDeathMs + PARTY_DEATH_SAFETY_MS);
  }

  /** The party death is over: report "partyremoved", then wake the calls waiting on it (event first). */
  function finishPartyDeath(effect: DeathEffectType | "none", interrupted: boolean) {
    if (partyDeathTimer !== null) { clearTimeout(partyDeathTimer); partyDeathTimer = null; }
    partyDeath = "gone";
    events.emit("partyremoved", { levelId: current?.level.id ?? "", turn, effect, interrupted });
    const waiters = partyDeathWaiters;
    partyDeathWaiters = [];
    for (const w of waiters) w.resolve();
  }

  /** Cut a playing party death short (paused game, timeout): the sprite is hidden now, as if it had ended. */
  function interruptPartyDeath() {
    if (partyDeath !== "playing") return;
    current?.live.cancelPartyDeath();
    current?.live.hidePartySprite();
    finishPartyDeath(partyDeathType, true);
  }

  /**
   * Resolves once the party death effect has ended; at once when none is playing. A paused game
   * (its animation clock is frozen) skips the wait. A destroyed session rejects.
   */
  async function waitPartyDeath(): Promise<void> {
    if (partyDeath !== "playing") return;
    if (paused) { interruptPartyDeath(); return; }
    await new Promise<void>((resolve, reject) => partyDeathWaiters.push({ resolve, reject }));
    if (destroyed) throw new Error("Roguelike: the session has been destroyed");
  }

  type Queued = { action: Action; resolve: (ok: boolean) => void };
  /** Presses that arrived while an action was still resolving (one deep). */
  const queue = createActionQueue<Queued>();
  const clearQueue = () => queue.clear()?.resolve(false);
  /** Realtime: passes an idle turn (a wait) when the player hasn't acted for a tick. */
  const clock = createTurnClock({
    tickMs,
    onIdleTick() {
      const cur = current;
      // Mid-action: that action's turn resets the clock when it finishes. A fight may have
      // started inside the last tick (auto mode): no more idle turns.
      if (!cur || busy || !canAct() || !clockOn()) return;
      run(cur, "wait").catch((e) => console.error("Roguelike: idle tick failed", e));
    },
  });

  const clockOn = () => clockShouldRun({ mode, current: !!current, paused, dead, destroyed, combat, resting: rest !== null, modalOpen: talk !== null });

  /**
   * Idle ticks only run while someone can actually play, and (in auto mode) not during a fight.
   * atomic-core always runs turn-based.
   */
  function syncMode() {
    clock.setTickMs(rest?.turnMs || tickMs); // a rest point may set its own turn time (0 = the tick length)
    current?.live.game.turns.setMode("turnBased");
    if (clockOn()) clock.start();
    else clock.stop();
    if (paused || dead || destroyed || !current) clearQueue();
  }

  /** Hook a freshly built level up to the keyboard and the realtime clock. */
  function wire(cur: Current) {
    const { game } = cur.live;
    if (keymap) {
      // Fires on keydown (held keys repeat every 150 ms), in realtime too.
      attachKeybindings(game, {
        bindings: keymap,
        onAction(action, e) {
          if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
          // While paused/dead the keys are the host's (menus, cutscenes), unless they step.
          if (dead) return;
          if (paused) {
            if (pausedKeys !== "step") return;
            e.preventDefault();
            void step(action as Action);
            return;
          }
          e.preventDefault();
          // Still held from before the rest, as from the press that began it: no wish to get up.
          if (rest && e.repeat) return;
          void act(action as Action);
        },
      });
    }
    syncMode();
  }

  /** The party's melee stats from its pool (COMBAT_STAT_DEFAULTS for any it lacks): AC, to-hit and "NdM±B" damage. */
  function combatant(): Combatant {
    const d = COMBAT_STAT_DEFAULTS;
    const p = party.state();
    const s = (k: keyof typeof d) => (Object.prototype.hasOwnProperty.call(p.stats, k) && Number.isFinite(p.stats[k]) ? p.stats[k]! : d[k]);
    const gear = gearNow();
    // A weapon's own dice replace the party's; a flat number is 1d1 and the rest.
    const own = gear.damage === undefined ? null : parseDice(gear.damage);
    const count = own ? Math.max(1, own.count) : Math.max(1, Math.round(s("damageDice")));
    const die = own ? Math.max(1, own.sides) : Math.max(1, Math.round(s("damageDie")));
    const bonus = Math.round(s("damageBonus")) + gear.damageBonus + (own ? own.modifier - (own.count === 0 ? 1 : 0) : 0);
    return {
      damageType: gear.damageType,
      ac: s("ac") - gear.acBonus, attackBonus: s("attackBonus") + gear.attackBonus, down: p.down,
      damage: `${count}d${die}${bonus ? (bonus > 0 ? `+${bonus}` : `-${-bonus}`) : ""}`,
    };
  }

  /** Can a monster step here? Collider flags (walls, blockers, other monsters' cells), doors and pushable furniture. */
  function monsterWalkable(cur: Current) {
    const { game } = cur.live;
    const flags = game.dungeon.outputs!.textures.colliderFlags.image.data as Uint8Array;
    return (x: number, z: number) => {
      if (x < 0 || z < 0 || x >= cur.level.width || z >= cur.level.height) return false;
      if (!isWalkableCell(flags[z * cur.level.width + x])) return false;
      const door = game.dungeon.doors.at(x, z);
      if (door && !door.open) return false;
      return !pushableAt(playLevel(cur), cur.pos, x, z, furnitureGone(cur));
    };
  }

  /**
   * The level as pushes, walkability and trap destroyers see it: its objects plus every piece its
   * falling blocks have dropped (destroyed ones are skipped through furnitureGone). Positions come
   * from cur.pos, pieces included.
   */
  function playLevel(cur: Current): Level {
    // Cached per piece count (walkability is asked thousands of times a turn); a debugger patch clears it.
    // The count is enough: the sim forgets pieces only when a block drops one (the count changes) or
    // for a debugger's sealed: false (which clears cur.play).
    const blocks = (cur.pieceBlocks ??= cur.level.objects.filter(dropsFurniture));
    if (!blocks.length) return cur.level;
    let key = "";
    for (const b of blocks) key += `${cur.sim.stateOf(b.id)?.pieces ?? 0},`;
    if (cur.play?.key !== key) cur.play = { key, level: withPieces(cur.level, cur.sim) };
    return cur.play.level;
  }

  /** Is this decoration destroyed (debris: not pushable, no trap destroyer)? */
  function furnitureGone(cur: Current) {
    return (id: string) => !!cur.sim.furnitureState(id)?.destroyed;
  }

  /** Where a decoration stands now (pushed furniture at its live cell). */
  function furnitureCell(cur: Current, o: PlacedObject): CellRef {
    return cur.pos.get(o.id) ?? { x: o.x, z: o.z };
  }

  /** The lights on this level: placed ones, and furniture that gives light and still stands. */
  const standingLights = (cur: Current) => cur.level.objects.filter((o) => givesLight(o) && !cur.sim.furnitureState(o.id)?.destroyed);

  const lightName = (o: PlacedObject) => (isPlacedLight(o) ? objectLabel(o) : furnitureNameOf(o));

  /** Hand the renderer the lights that are lit, where they stand now. */
  function refreshLights(cur: Current) {
    cur.live.setLights(standingLights(cur).filter((o) => cur.sim.lightOn(o.id)).map((o) => {
      const c = furnitureCell(cur, o);
      return toCellLight(lightOf(o)!, c.x, c.z);
    }));
  }

  /** The destroyed sprite destroyed furniture leaves (its debris), or null when it is gone once destroyed. */
  const debrisOf = (o: PlacedObject): string | null => (leavesDebris(o.props) ? spriteProp(o.props.destroyedSprite) : "") || null;

  /**
   * Draw destructible furniture as the sim has it: destroyed, its destroyed sprite (no longer
   * blocking) or gone; otherwise (with a low HP or damaged sprite) the look its HP calls for, else its own look.
   * Returns the destroyed sprite drawn (null: gone), or undefined when it isn't destroyed.
   */
  function showFurniture(cur: Current, o: PlacedObject): string | null | undefined {
    const fs = cur.sim.furnitureState(o.id);
    if (!fs) return undefined;
    if (fs.destroyed) {
      const debris = debrisOf(o);
      if (debris) {
        cur.live.setObjectSprite(o.id, debris);
        cur.live.setObjectBlocking(o.id, false);
        return debris;
      }
      cur.live.setObjectSprite(o.id, null);
      cur.live.removeObject(o.id);
      return null;
    }
    // Low HP, damaged or normal by HP (also on repairs, so a healed piece goes back).
    if (spriteProp(o.props.lowHpSprite) || spriteProp(o.props.damagedSprite)) cur.live.setObjectSprite(o.id, furnitureLook(o.props, fs).sprite || spriteForObject(o));
    return undefined;
  }

  /**
   * Does this cell block sight (monster notice, click and hover reach, checkpoint range, detect magic)?
   * Solid (including illusory walls), a closed door, or live furniture with Blocks vision (at its
   * pushed position, dropped pieces included; destroyed or removed pieces don't count). The furniture
   * cells are gathered once per call, not per cell asked, so callers should reuse the closure.
   */
  function sightBlocked(cur: Current) {
    const { game } = cur.live;
    const solid = game.dungeon.outputs!.textures.solid.image.data as Uint8Array;
    const furniture = visionBlockerCells(playLevel(cur), cur.pos, furnitureGone(cur));
    return (x: number, z: number) => {
      if (x < 0 || z < 0 || x >= cur.level.width || z >= cur.level.height) return true;
      const i = z * cur.level.width + x;
      if (solid[i] || furniture.has(i)) return true;
      const door = game.dungeon.doors.at(x, z);
      return !!door && !door.open;
    };
  }

  // ── Rest points ────────────────────────────────────────────────────────────

  /** Uses left at rest point `id` on `levelId` (null = unlimited). */
  function restUsesLeft(levelId: string, id: string, uses: number): number | null {
    return usesLeft(uses, restUses.get(levelId)?.get(id) ?? 0);
  }

  /** Emit a "rest" event for `r` (the rest in progress, or one that just ended). */
  function emitRest(r: NonNullable<typeof rest>, phase: RestPhase, healed: number, extra: { reason?: RestStopReason | RestRefusal; monsters?: RestAmbusher[] } = {}) {
    events.emit("rest", {
      levelId: r.levelId, turn, id: r.id, name: r.name, x: r.x, z: r.z, phase, done: r.done, turns: r.turns, healed, total: r.total,
      usesLeft: restUsesLeft(r.levelId, r.id, r.uses), ...extra,
    });
  }

  /**
   * The player does something that ends a rest: ask the host (`restinterrupt`), then end it. False when a handler
   * cancelled: the rest goes on, and the caller must drop the input. True without a rest.
   */
  function leaveRest(by: "input" | "talk" = "input"): boolean {
    if (!rest) return true;
    const r = rest;
    let kept = false;
    events.emit("restinterrupt", {
      levelId: r.levelId, turn, id: r.id, name: r.name, x: r.x, z: r.z, done: r.done, turns: r.turns, total: r.total,
      usesLeft: restUsesLeft(r.levelId, r.id, r.uses), by, cancel() { kept = true; },
    });
    if (kept && rest) return false;
    interruptRest(by);
    return true;
  }

  /** End the rest in progress (no-op when there is none): log it and emit phase "end". The HP gained is kept. */
  function interruptRest(reason: RestStopReason, monsters?: RestAmbusher[]): void {
    if (!rest) return;
    const r = rest;
    rest = null;
    syncMode();
    clock.reset(); // don't wait out a long rest turn before the next idle one
    const gained = r.total > 0 ? ` (+${r.total} HP)` : ""; // a rest at full HP only passes the time
    if (reason === "complete") log("info", `You finish resting${gained}.`);
    else if (reason === "ambush") log("info", "Something attacks your camp!");
    else if (reason === "input") log("info", `You get up${gained}.`);
    else if (reason !== "reset" && reason !== "levelchange") log("info", `Your rest is interrupted${gained}.`);
    emitRest(r, "end", 0, { reason, ...(monsters ? { monsters } : {}) });
  }

  /**
   * Talk to NPC `npcId` (a click, interact or bump): show the first line whose condition holds. False
   * when nothing happened (wrong level, a talk already open, paused, dead, in a fight, no such NPC);
   * true when the action was used (a line opened, or "has nothing to say"). Never takes a turn.
   */
  function openTalk(cur: Current, npcId: string, via: "click" | "interact" | "bump"): boolean {
    if (current !== cur || talk || paused || dead || destroyed) return false;
    if (combat) { log("info", "Not now: you're in a fight"); return false; }
    const o = cur.level.objects.find((k) => k.id === npcId && k.kind === "npc");
    const ns = cur.sim.npcState(npcId);
    if (!o || !ns) return false;
    const flow = normaliseDialogue(o.props.dialogue);
    const line = pickLine(flow, new Set(ns.seen), (k) => tokens.get(k));
    if (!line) { log("info", `${npcName(o)} has nothing to say.`); return true; }
    if (!leaveRest("talk")) return false;
    showLine(cur, o, flow, line, via);
    return true;
  }

  /** Open (or move the open talk to) `line` of NPC `o`: mark it seen, log its first page, emit "talk". */
  function showLine(cur: Current, o: PlacedObject, flow: DialogueFlow, line: DialogueLine, via: TalkVia): void {
    const ns = cur.sim.npcState(o.id)!;
    cur.sim.markLineSeen(o.id, line.id);
    const view = talkView({ id: o.id, name: npcName(o), x: ns.x, z: ns.z }, line, via, (k) => tokens.get(k), nextLine(flow, line, (k) => tokens.get(k)) !== null);
    talk = { cur, view, flow, line };
    log("info", `${view.name}: "${view.pages[0]}"`);
    events.emit("talk", { levelId: cur.level.id, turn, ...view, pages: [...view.pages], choices: view.choices.map((c) => ({ ...c })) });
    lookIn?.release();
    clearQueue();
    syncMode();
  }

  /** Take choice `index` of the open line (host method). */
  function answerTalk(index: number): boolean {
    if (typeof index !== "number" || !Number.isInteger(index)) throw new Error(`Roguelike: answerTalk(index) needs an integer (got ${String(index)})`);
    if (!talk) return false;
    const t = talk;
    const r = answerChoice(t.line, index);
    if (!r) return false;
    const { action } = t.line.choices[index];
    events.emit("talkchoice", { levelId: t.cur.level.id, turn, npcId: t.view.npcId, lineId: t.line.id, ...r.choice, label: t.view.choices[index].label, token: r.choice.token ? { ...r.choice.token } : null });
    if (r.choice.token) {
      const { key, op, value } = r.choice.token;
      tokens.apply(key, op, op === "set" ? (value ?? true) : (value ?? undefined), t.view.npcId);
    }
    // Unless a handler closed or replaced the talk: then it stays as it is now.
    if (talk === t) {
      const next = leadsTo(t.flow, r.choice.goto, (k) => tokens.get(k));
      const o = next ? t.cur.level.objects.find((k) => k.id === t.view.npcId) : undefined;
      if (next && o) showLine(t.cur, o, t.flow, next, "jump");
      else closeTalk("choice");
    }
    if (action !== undefined && !destroyed) {
      events.emit("talkaction", { levelId: t.cur.level.id, turn, action, npcId: t.view.npcId, name: t.view.name, lineId: t.line.id, index, label: t.view.choices[index].label });
    }
    return true;
  }

  /** Go on from an open line that has no choices (host method): to the line that follows, or the talk ends. */
  function continueTalk(): boolean {
    if (!talk || talk.line.choices.length > 0) return false;
    const t = talk;
    const next = nextLine(t.flow, t.line, (k) => tokens.get(k));
    const o = next ? t.cur.level.objects.find((k) => k.id === t.view.npcId) : undefined;
    if (next && o) showLine(t.cur, o, t.flow, next, "jump");
    else closeTalk("host");
    return true;
  }

  /** Close the open talk (host method). */
  function endTalk(): boolean {
    if (!talk) return false;
    closeTalk("host");
    return true;
  }

  /** The open line, as the last "talk" event carried it (a copy), or null. */
  function getTalk(): TalkView | null {
    if (!talk) return null;
    const v = talk.view;
    return { ...v, pages: [...v.pages], choices: v.choices.map((c) => ({ ...c })) };
  }

  /** Close the open talk, if any, and emit "talkend". */
  function closeTalk(reason: TalkEndReason): void {
    if (!talk) return;
    const t = talk;
    talk = null;
    events.emit("talkend", { levelId: t.cur.level.id, turn, npcId: t.view.npcId, lineId: t.line.id, reason });
    syncMode();
    queueTokenTriggers(); // token triggers wait while a talk is open
  }

  /**
   * Set off the current level's quest token triggers whose token or condition changed since they last
   * looked, and settle what they do. Repeats while that changes more tokens; each trigger goes off at
   * most once per event in one call. Waits while a talk is open. Returns whether anything happened.
   * It ends once a pass only stopped repeats: a token a host handler or a gate changes in answer to
   * that waits for the next check, or a handler that writes a token on every log line would never end.
   */
  function fireTokenTriggers(): boolean {
    const fired = new Set<string>();
    let any = false;
    for (;;) {
      const cur = current;
      if (!cur || talk || dead || destroyed) break;
      const before = fired.size;
      const evs = cur.sim.checkTokens(turn, tokens.get, fired, playerCell(cur), surroundings(cur));
      if (!evs.length) break;
      any = true;
      settle(cur, evs, null);
      if (fired.size === before) break;
    }
    // The changes made meanwhile have been checked, or wait: the check they queued is off.
    tokenTriggersQueued = false;
    return any;
  }

  /** Check the token triggers once the running code is done (a token changed, or a talk closed). */
  function queueTokenTriggers(): void {
    if (tokenTriggersQueued) return;
    tokenTriggersQueued = true;
    queueMicrotask(() => {
      if (!tokenTriggersQueued) return; // a direct check already did it
      tokenTriggersQueued = false;
      const cur = current;
      if (!cur || destroyed || !fireTokenTriggers()) return;
      if (current === cur) {
        if (!busy) void flushSealPushes(cur);
        syncEncounter(cur, false);
      }
      if (paused && current) events.emit("inspect", { levelId: current.level.id, turn, reason: "patch" });
    });
  }

  /** A hostile monster is engaged, or a fight is on. */
  const restEngaged = (cur: Current) => combat || cur.sim.engaged().some((id) => !!cur.sim.monsterState(id)?.hostile);

  /** Interacting used rest point `o` (after its turn): start resting, or refuse (phase "refused"). */
  function beginRest(cur: Current, o: PlacedObject, hpBefore: number, swingsBefore: number) {
    if (current !== cur || dead || destroyed) return;
    const p = restParamsOf(o);
    const { hp, maxHp } = party.state();
    const r: NonNullable<typeof rest> = {
      id: o.id, levelId: cur.level.id, name: restPointName(o), x: o.x, z: o.z, turns: p.turns, turnMs: p.turnMs, done: 0, total: 0,
      healTotal: 0, hp, swings: monsterSwings, spent: false, uses: p.uses, ambushChance: p.ambushChance,
    };
    const refusal = restRefusal({
      engaged: restEngaged(cur), hurt: hp < hpBefore || monsterSwings > swingsBefore,
      usesLeft: restUsesLeft(cur.level.id, o.id, p.uses),
    });
    if (refusal) {
      log("info", refusal === "used" ? "You can't rest here again" : "You can't rest with enemies upon you");
      emitRest(r, "refused", 0, { reason: refusal });
      return;
    }
    r.healTotal = p.heal === "" ? maxHp - hp : Math.max(0, rollDice(p.heal, rng));
    // Starting a rest spends a use, whatever happens after (an ambush or getting up at once included),
    // so a limited rest point can't be used to farm ambushes.
    if (r.uses > 0) {
      const m = restUses.get(r.levelId) ?? new Map<string, number>();
      m.set(r.id, (m.get(r.id) ?? 0) + 1);
      restUses.set(r.levelId, m);
      r.spent = true;
    }
    rest = r;
    syncMode();
    clock.reset();
    log("info", "You settle down to rest.");
    emitRest(r, "start", 0);
  }

  /** One rest turn has passed (after its endTurn): stop on trouble, roll for an ambush, then heal. */
  function restStep(cur: Current) {
    const r = rest;
    if (!r || current !== cur || destroyed) return;
    if (dead) { interruptRest("death"); return; }
    if (monsterSwings > r.swings) { interruptRest("attacked"); return; }
    if (party.state().hp < r.hp) { interruptRest("damaged"); return; }
    if (restEngaged(cur)) { interruptRest("combat"); return; }
    const templates = ambushTemplates(cur.level, r.id);
    if (templates.length && r.ambushChance > 0) {
      const roll = rollDie(6, rng);
      const c = overCheck({
        check: "ambush", actor: "party", dice: "d6", target: r.ambushChance + 1, roll, sourceId: r.id, x: r.x, z: r.z,
        label: "Watch for ambush", pass: "undisturbed", fail: "ambushed",
      });
      events.emit("skillcheck", { levelId: cur.level.id, turn, ...c });
      if (current !== cur || rest !== r) return; // a handler moved on
      if (!c.success) {
        const monsters: RestAmbusher[] = [];
        for (const t of templates) {
          const o = cur.sim.spawnMonster(t.id, playerCell(cur), turn);
          if (!o) continue;
          cur.level.objects.push(o);
          cur.live.addObject(o);
          monsters.push({ id: o.id, templateId: t.id, name: monsterNameOf(o), x: o.x, z: o.z });
        }
        if (monsters.length) {
          cur.play = undefined;
          minimapDirty = true;
          trackFog(cur);
          interruptRest("ambush", monsters);
          return;
        }
      }
    }
    r.done++;
    const healed = party.heal(restShare(r.healTotal, r.turns, r.done));
    if (healed > 0) floatNumber(cur, PARTY_SPRITE_ID, "heal", healed);
    r.total += healed;
    r.hp = party.state().hp;
    if (rest !== r) return; // an hp handler ended it
    emitRest(r, "turn", healed);
    if (rest === r && r.done >= r.turns) interruptRest("complete");
  }

  /** Fold the current view into the level's fog and the remembered monsters. Cheap; run each turn and level build. */
  function trackFog(cur: Current) {
    const { width, height, id } = cur.level;
    const fog = atomicFog(cur.live.game, width, height);
    if (!fog) {
      if (!fogWarned) { fogWarned = true; log("info", "Minimap: atomic-core's explored/visible state isn't available; the map shows no fog"); }
      return;
    }
    exploredByLevel.set(id, mergeExplored(exploredByLevel.get(id), fog.explored, fog.visible));
    let mem = seenMonstersByLevel.get(id);
    if (!mem) seenMonstersByLevel.set(id, (mem = new Map()));
    updateSeenMonsters(mem, livingMonsters(cur), fog.visible, width);
  }

  function livingMonsters(cur: Current) {
    const out: { id: string; x: number; z: number; hostile: boolean }[] = [];
    for (const o of cur.level.objects) {
      if (o.kind !== "monster") continue;
      const ms = cur.sim.monsterState(o.id);
      // A dormant "absent" monster isn't there yet; an inert one is drawn, so it shows.
      if (ms && !ms.dead && !(ms.dormant && dormantOf(o) === "absent")) out.push({ id: o.id, x: ms.x, z: ms.z, hostile: ms.hostile });
    }
    return out;
  }

  /** Gather the minimap's input from the live level. */
  function minimapInput(cur: Current): MinimapInput {
    const { width, height, id } = cur.level;
    const fog = atomicFog(cur.live.game, width, height);
    const n = width * height;
    const visible = fog ? fog.visible : new Uint8Array(n);
    const explored = exploredByLevel.get(id) ?? new Uint8Array(n);
    const cellOf = (o: PlacedObject) => cur.pos.get(o.id) ?? { x: o.x, z: o.z };
    const objs = cur.level.objects;
    const party = cur.live.game.player;
    const remembered = [...(seenMonstersByLevel.get(id) ?? new Map()).values()].filter((m) => !visible[m.z * width + m.x]);
    return {
      width, height, solid: cur.level.cells.solid, explored, visible,
      party: { x: party.x, z: party.z },
      doors: cur.live.game.dungeon.doors.list.map((d) => ({ x: d.x, z: d.z, open: !!d.open, locked: !!d.locked })),
      stairs: objs.filter((o) => o.kind === "stairs").map((o) => ({ x: o.x, z: o.z })),
      chests: objs.filter((o) => o.kind === "loot").map(cellOf),
      signs: objs.filter(isSign).map(cellOf),
      monsters: livingMonsters(cur),
      remembered,
      items: floorOf(cur).map((f) => ({ x: f.x, z: f.z })),
    };
  }

  /** What the simulator asks about the level as it stands: where monsters can walk, what jams a blade, and what stops or slows a rolling piece. */
  function surroundings(cur: Current) {
    return {
      walkable: monsterWalkable(cur),
      destroyerAt: (x: number, z: number) => {
        const d = trapDestroyerAt(playLevel(cur), cur.pos, x, z, furnitureGone(cur));
        return d ? String(d.props.name || d.props.type || "furniture").trim() : undefined;
      },
      doorShut: (x: number, z: number) => { const d = cur.live.game.dungeon.doors.at(x, z); return !!d && !d.open; },
      fluidLevelAt: (x: number, z: number) => fluidByLevel.get(cur.level.id)?.levelAt(x, z)?.level ?? 0,
    };
  }

  /**
   * Advance the trap simulation (and the monsters) one turn and react to it. `attack`: the cell the
   * party swings at this turn (resolved first). In a fight monsters act in initiative order; `only`
   * limits who acts (the opening strike).
   */
  function endTurn(cur: Current, now: CellRef, interact: CellRef | null, movers: Mover[], attack: CellRef | null = null, only?: string[], remote = false, wallIds?: string[]) {
    const prev = cur.lastPos;
    cur.lastPos = now;
    turn++;
    const evs = cur.sim.step({
      turn, player: now, prev, interact, movers, ...(remote ? { interactRemote: true } : {}), ...(wallIds ? { interactWallIds: wallIds } : {}), ...(attack ? { attack } : {}),
      ...surroundings(cur), opaque: sightBlocked(cur), party: combatant(),
      ...(encounter.active ? { order: encounter.monsterOrder() } : {}),
      ...(only ? { only } : {}),
      ...gasReader(cur),
    });
    cur.fx.tick(turn);
    for (const { id, frame, flipped, spinning } of cur.blades.tick(turn)) showBladeFrame(cur, id, frame, flipped, spinning);
    syncParty(cur);
    trackFog(cur);
    minimapDirty = true;
    events.emit("turn", { levelId: cur.level.id, turn, x: now.x, z: now.z, facing: yawToFacing(cur.live.game.player.facing) });
    syncMusic(cur);
    settle(cur, evs, prev);
    if (current === cur) followTide(cur, true);
    // Tokens the turn changed set their triggers off now, so a door they open lets water through this turn.
    if (current === cur) fireTokenTriggers();
    // Fluid moves once per turn, after the turn's effects (a source opened, a door opened).
    const seaBefore = fluidByLevel.get(cur.level.id)?.sea ?? null;
    const fluidChange = stepFluids(cur);
    // Water pressure plates read the level the fluid just reached, so they go off the same turn.
    settleWaterPlates(cur, turn);
    syncPlateTints(cur);
    // Then the party, where it ends the turn: drowning, then contact damage (acid).
    fluidHazards(cur);
    // Gas spreads and fades once per turn, then hurts whoever ends the turn in it.
    stepGas(cur);
    gasHazards(cur);
    if (fluidChange && current === cur) emitFluidChange(cur, fluidChange);
    if (fluidChange === "sea" && current === cur) emitSeaChange(cur, seaBefore);
    // Settling applies the turn's effects (a lever opening a door) after "turn" fired: render again.
    minimapDirty = true;
    // The opening strike is itself a turn; it never earns another.
    syncEncounter(cur, !only);
    checkCheckpoints(cur);
  }

  // ── Fluid ──────────────────────────────────────────────────────────────────

  /**
   * The fluid world's terrain on the live level now: solid cells plus closed doors, standing
   * blocking illusory walls and standing falling-block pieces; floor elevation with the visible pits sunk.
   */
  function fluidTerrain(cur: Current): { solid: Uint8Array; elevation: Float32Array } {
    const blockers: CellRef[] = [];
    for (const d of cur.live.game.dungeon.doors.list) if (!d.open) blockers.push({ x: d.x, z: d.z });
    for (const o of cur.level.objects)
      if (o.kind === "trap" && o.trapType === "illusoryWall" && illusionBlocks(o) && illusionLook(o, cur.sim.stateOf(o.id)) === "wall") blockers.push({ x: o.x, z: o.z });
    for (const o of standingPieces(cur)) blockers.push(cur.pos.get(o.id) ?? { x: o.x, z: o.z });
    const sunk = sunkenPitCells(cur.level, (id) => !!cur.sim.stateOf(id)?.revealed);
    return { solid: fluidSolidMask(cur.level, blockers), elevation: fluidElevation(cur.level, sunk) };
  }

  /** The level's fluid world, built on first use (a Water source flowing, a sea, addFluid, a restored save). */
  function fluidWorldFor(cur: Current): FluidWorld {
    let w = fluidByLevel.get(cur.level.id);
    if (!w) {
      const { cameraOffsetX: x, cameraOffsetY: y, cameraOffsetZ: z } = opts.graphics;
      w = createFluidWorld({
        level: cur.level, types: fluidWorldTypes, ...fluidTerrain(cur), minDrop: foamMinDrops(fluidTypes, cur.level.fluidLooks),
        viewUnder: viewUnderLevels(eyeFromOffset({ x, y, z }).height),
      });
      fluidByLevel.set(cur.level.id, w);
    }
    return w;
  }

  const seaIsOn = (cur: Pick<Current, "sim">) => (id: string) => {
    const st = cur.sim.stateOf(id);
    return !!st && st.open && st.enabled && !st.broken && !st.disarmed;
  };
  /** The level's tide now, also while another sea is higher; null = none, or the host's sea is in charge. */
  const tideNow = (cur: Current) => (seaHostByLevel.has(cur.level.id) ? null : placedTide(cur.level.objects, seaIsOn(cur), turn));

  /** The sea the level moves towards now: the host's (setSea), else the highest Sea object that is on; null = none. */
  function seaTarget(cur: Current): SeaTarget | null {
    const host = seaHostByLevel.get(cur.level.id);
    if (host !== undefined) return host;
    return placedSea(cur.level.objects, seaIsOn(cur), (type) => fluidTypes.some((t) => t.id === type && t.flows), turn);
  }

  /** Keep the tide's quest token up to date and, with `tell`, say when it turned ("tidechange"). */
  function followTide(cur: Current, tell: boolean) {
    const tide = tideNow(cur);
    const turned = !!tide && tide.phase !== tidePhase;
    tidePhase = tide?.phase ?? null;
    if (!tide) return;
    if (tide.token !== null) {
      tideWrites = true;
      try {
        tokens.set(tide.token, tide.phase, tide.sourceId);
      } finally {
        tideWrites = false;
      }
    }
    if (turned && tell && current === cur) events.emit("tidechange", { levelId: cur.level.id, turn, phase: tide.phase, sourceId: tide.sourceId });
  }

  /** This turn's open, enabled water sources and drains on the level (their sim state; links open and close them). */
  function fluidTaps(cur: Current, elevation: Float32Array): FluidTap[] {
    const taps: FluidTap[] = [];
    for (const o of cur.level.objects) {
      if (o.kind !== "trap" || (o.trapType !== "fluidSource" && o.trapType !== "drain")) continue;
      const st = cur.sim.stateOf(o.id);
      if (!st || !st.open || !st.enabled || st.broken || st.disarmed) continue;
      const def = o.trapType === "drain" ? 7 : 1;
      const levels = typeof o.props.levelsPerTurn === "number" ? o.props.levelsPerTurn : def;
      if (o.trapType === "fluidSource")
        taps.push({ kind: "source", x: o.x, z: o.z, levels, type: typeof o.props.fluid === "string" ? o.props.fluid : "water", drowns: typeof o.props.drowns === "string" ? o.props.drowns : "1d6", sourceId: o.id });
      else {
        // An open drain caps its own cell by where it's mounted (its Display as).
        if (o.x < 0 || o.z < 0 || o.x >= cur.level.width || o.z >= cur.level.height) continue;
        const i = o.z * cur.level.width + o.x;
        taps.push({ kind: "drain", x: o.x, z: o.z, levels, capLevels: drainCapLevels(displayOf(o), elevation[i], cur.level.cells.ceilH[i]) });
      }
    }
    return taps;
  }

  /** Draw the level's fluid world on its live level, easing over `easeMs`, with where fluid fell last step (the foam). */
  function showFluid(cur: Current, w: FluidWorld, solidChanged: boolean, easeMs: number) {
    cur.live.setFluid(w.field, { types: fluidTypes, looks: cur.level.fluidLooks, solidChanged, easeMs, falls: w.falls, pours: poursByWorld.get(w) ?? [], sea: w.sea ? { surface: w.sea.surface, mask: w.seaMask } : null });
  }

  /**
   * One turn of the current level's fluid: terrain changes (doors...), then the sea moves, then the
   * water sources and drains, then a sim step; redrawn when anything changed. Returns why the fluid
   * changed (for "fluidchange"; "sea" = the sea moved, for "seachange"), or null when it didn't.
   */
  function stepFluids(cur: Current): FluidChangeReason | null {
    if (current !== cur) return null;
    const t = fluidTerrain(cur);
    const taps = fluidTaps(cur, t.elevation);
    const target = seaTarget(cur);
    if (target) seaSeen.add(cur.level.id);
    // A flowing source or a sea builds the world; drains alone have nothing to drain.
    const w = target || taps.some((k) => k.kind === "source") ? fluidWorldFor(cur) : fluidByLevel.get(cur.level.id);
    if (!w) return null;
    const solidChanged = w.setSolid(t.solid, t.elevation);
    const seaShifted = w.takeSeaShift(); // a door opened or shut in the sea
    const seaMoved = w.setSea(target, false);
    const tapped = w.applyTaps(taps);
    const { poured, sources } = w.tapped;
    // Streams from the sources that poured this turn (Display as sets their height); visual only.
    const pours = sourcePours(cur.level, cur.level.objects, sources, t.elevation, (id) => w.typeId(id));
    const poursChanged = !samePours(poursByWorld.get(w) ?? [], pours);
    poursByWorld.set(w, pours);
    // The level's looks set the foam thresholds (a level override may turn foam off or change its drop).
    w.setMinDrop(foamMinDrops(fluidTypes, cur.level.fluidLooks));
    const changed = w.step() || tapped || seaMoved || seaShifted;
    const drained = w.tapped.drained; // after the step: fluid that ran into the sea counts
    // A step that clears the last falls may move no fluid: redraw anyway so the foam fades.
    if (changed || solidChanged || w.fallsChanged || poursChanged) showFluid(cur, w, solidChanged, Math.min(tickMs, 350));
    const reason: FluidChangeReason | null = !changed ? null : seaMoved ? "sea" : poured ? "flood" : drained ? "drain" : "flow";
    // Limited sources count the turns they poured on, and close on the last.
    if (sources.length) {
      const evs = cur.sim.sourcesPoured(turn, sources, playerCell(cur));
      if (evs.length) settle(cur, evs, null);
    }
    return reason;
  }

  /** The party's cell's fluid on the current level, or null. */
  function fluidAt(cur: Current, x: number, z: number): FluidAt | null {
    const h = fluidByLevel.get(cur.level.id)?.hazardAt(x, z);
    return h ? { type: h.type, depth: h.depth, level: h.level } : null;
  }

  function emitFluidChange(cur: Current, reason: FluidChangeReason) {
    const w = fluidByLevel.get(cur.level.id);
    if (!w) return;
    const p = playerCell(cur);
    events.emit("fluidchange", { levelId: cur.level.id, turn, reason, wetCells: w.wetCells(), party: fluidAt(cur, p.x, p.z) });
  }

  /** The sea moved: "seachange". `before`: the sea before it moved, which names one that has just gone. */
  function emitSeaChange(cur: Current, before: { type: string; sourceId: string } | null) {
    const now = fluidByLevel.get(cur.level.id)?.sea ?? null;
    const of = now ?? before;
    if (!of) return;
    const target = seaTarget(cur);
    events.emit("seachange", {
      levelId: cur.level.id, turn, type: of.type, height: now ? now.surface / FLUID_LEVELS_PER_STEP : null,
      target: target ? target.surface / FLUID_LEVELS_PER_STEP : null, sourceId: of.sourceId,
    });
  }

  /**
   * Fluid hurts the party where it ends the turn (once per turn, after the fluid step and the water
   * plates): a full cell of a fluid that drowns (in a sea: water over the camera) rolls its drowning dice ("drowning", then "damage"
   * with damageType "drowning"), then a fluid with contact damage (acid) rolls that, at any depth.
   * Both go through apply()'s damage handling (flash, number, death). A handler that moves the game
   * on (restart, teleport, another level) or a death stops the rest. Monsters wade unharmed.
   */
  function fluidHazards(cur: Current) {
    if (current !== cur || dead) return;
    const w = fluidByLevel.get(cur.level.id);
    if (!w) return;
    const p = playerCell(cur);
    const h = w.hazardAt(p.x, p.z);
    if (!h) return;
    const still = () => current === cur && !dead && playerCell(cur).x === p.x && playerCell(cur).z === p.z;
    if (h.full && h.drowns) {
      const amount = rollDice(h.drowns, rng);
      events.emit("drowning", { levelId: cur.level.id, turn, x: p.x, z: p.z, type: h.type, depth: h.depth, level: h.level, amount, sourceId: h.sourceId });
      if (!still()) return;
      hurtPartyByFluid(cur, { amount, type: "drowning" }, h.sourceId, "You are drowning!");
      if (!still()) return;
    }
    if (h.contact) {
      const amount = rollDice(h.contact, rng);
      hurtPartyByFluid(cur, { amount, type: h.damageType }, h.sourceId, `The ${h.name.toLowerCase()} burns!`);
    }
  }

  /** Fluid's hit on the party, through apply()'s damage handling. */
  function hurtPartyByFluid(cur: Current, hit: Hit, sourceId: string, text: string) {
    const { amount, resisted } = resistHit(hit, gearNow().resists);
    settle(cur, [{ kind: "damage", turn, amount, damageType: hit.type, sourceId, text: resisted ? `${text} (resisted)` : text, ...(resisted ? { resisted } : {}) }], null);
  }

  // ── Gas clouds (gas traps) ───────────────────────────────────────────────────

  /** The level's gas world, built on the first puff. Gas sits on a flat field: walls and closed doors block it. */
  function gasWorldFor(cur: Current): GasWorld {
    let w = gasByLevel.get(cur.level.id);
    if (!w) {
      w = createGasWorld({ width: cur.level.width, height: cur.level.height, solid: fluidTerrain(cur).solid });
      gasByLevel.set(cur.level.id, w);
    }
    return w;
  }

  /** The level's gas for the simulator (monsters avoid it); nothing when the level never had gas. */
  function gasReader(cur: Current): { gasAt?: GasAt } {
    const w = gasByLevel.get(cur.level.id);
    return w ? { gasAt: (x, z) => w.densityAt(x, z) } : {};
  }

  /** Draw each cloud (re-played on every change, so it follows the gas and the palette); stop the ones gone. */
  function showGas(cur: Current, w: GasWorld) {
    const listed = new Set<string>();
    for (const v of w.clouds()) {
      const trap = cur.level.objects.find((o) => o.id === v.sourceId);
      cur.fx.play({ preset: `gasCloud:${gasVariant(trap?.props.gas)}`, cells: v.cells, density: v.density, turns: 0 }, `gas:${v.sourceId}`, turn);
      listed.add(v.sourceId);
    }
    for (const id of cur.gasShown) if (!listed.has(id)) cur.fx.stop(`gas:${id}`);
    cur.gasShown = listed;
  }

  /** A gas trap went off: puff its cloud into the level's gas. */
  function puffGas(cur: Current, g: NonNullable<SimEvent["gas"]>, sourceId: string) {
    const w = gasWorldFor(cur);
    w.setSolid(fluidTerrain(cur).solid);
    if (w.puff(sourceId, g.x, g.z, g.size, g.fadeTurns)) showGas(cur, w);
  }

  /** One turn of gas: follow the terrain (doors opened or closed), spread and fade. */
  function stepGas(cur: Current) {
    if (current !== cur) return;
    const w = gasByLevel.get(cur.level.id);
    if (!w) return;
    const solidChanged = w.setSolid(fluidTerrain(cur).solid);
    const changed = w.step();
    if (changed || solidChanged) showGas(cur, w);
  }

  /** Whoever ends the turn in a gas cloud saves or takes its trap's effect (simulator gasExposure, settled like any sim event). */
  function gasHazards(cur: Current) {
    if (current !== cur || dead) return;
    const w = gasByLevel.get(cur.level.id);
    if (!w || !w.active) return;
    const evs = cur.sim.gasExposure(turn, (x, z) => w.densityAt(x, z), playerCell(cur));
    if (evs.length) settle(cur, evs, null);
  }

  /** A level's gas for a checkpoint: its world's, or the restored one it hasn't been built with yet; nothing when clear. */
  function gasSaveFor(levelId: string): Pick<CheckpointLevelState, "gas"> {
    const w = gasByLevel.get(levelId);
    const save = w ? w.encode() : pendingGas.has(levelId) ? structuredClone(pendingGas.get(levelId)!.save) : null;
    return save ? { gas: save } : {};
  }

  /** Water pressure plates (who "water") on the current level react to the fluid as it stands now. */
  function settleWaterPlates(cur: Current, turn: number) {
    if (current !== cur || dead) return;
    if (!cur.level.objects.some((o) => o.kind === "trap" && o.trapType === "pressurePlate" && o.props.who === "water")) return;
    const w = fluidByLevel.get(cur.level.id);
    // No world (nothing ever poured, or a level restored dry): every plate reads dry.
    const evs = cur.sim.fluidPlates(turn, (x, z) => (w ? w.levelAt(x, z) : null), playerCell(cur));
    if (evs.length) settle(cur, evs, null);
  }

  // ── Checkpoints ──────────────────────────────────────────────────────────────

  /**
   * Which checkpoints the party is in range of now (in sight). One just approached becomes `due`
   * (the last in placement order if several); a due one that's out of range again is dropped. The
   * save itself waits for the session to be idle (see tryCheckpoint).
   */
  function checkCheckpoints(cur: Current) {
    if (current !== cur || destroyed) return;
    // No checkpoint for the turn the party died in (a host revive mustn't save it later).
    if (dead) { inside = new Set(checkpointsInSight(cur.level, playerCell(cur), sightBlocked(cur))); due = null; return; }
    const now = checkpointsInSight(cur.level, playerCell(cur), sightBlocked(cur));
    const entered = enteredCheckpoints(inside, now);
    if (due !== null && !now.includes(due)) due = null;
    if (entered.length) due = entered[entered.length - 1]!;
    inside = new Set(now);
    try { tryCheckpoint(); } catch (e) { console.warn("Roguelike: checkpoint capture failed:", e); }
  }

  /** Save the due checkpoint once the session is idle and consistent: not busy, dead, loading or fighting. */
  function tryCheckpoint() {
    const cur = current;
    if (due === null || !cur || busy || dead || destroyed || combat) return;
    const id = due;
    due = null;
    if (cur.level.objects.some((o) => o.id === id)) captureCheckpoint(cur, id);
  }

  /** Remember the current level's doors (open/locked by id) for a revisit, rebuild or checkpoint. */
  function rememberDoors(cur: Current) {
    doorsByLevel.set(cur.level.id, new Map(cur.live.game.dungeon.doors.list.map((d) => [d.id, { open: !!d.open, locked: !!d.locked }])));
  }

  /**
   * A level's fluid for a checkpoint: its world's, or the restored one it hasn't been built with yet,
   * with the host's setSea and whether its sea was seen; nothing when dry with neither.
   */
  function fluidSaveFor(levelId: string): Pick<CheckpointLevelState, "fluid"> {
    const w = fluidByLevel.get(levelId);
    const save = w ? w.encode() : pendingFluid.has(levelId) ? structuredClone(pendingFluid.get(levelId)!.save) : null;
    const host = seaHostByLevel.get(levelId);
    const level = opts.levels(levelId);
    const seen = seaSeen.has(levelId);
    if ((host !== undefined || seen) && level)
      return { fluid: { ...(save ?? dryFluidSave(level.width * level.height)), ...(seen ? { seaSeen: true as const } : {}), ...(host !== undefined ? { seaHost: host && { ...host } } : {}) } };
    return save ? { fluid: save } : {};
  }

  /** Save the whole game as a CheckpointState (see restoreCheckpoint), then log and report it. */
  function captureCheckpoint(cur: Current, id: string) {
    trackFog(cur);
    rememberDoors(cur);
    const at = here()!;
    const levels: [string, CheckpointLevelState][] = [];
    for (const [levelId, sim] of sims) {
      const explored = exploredByLevel.get(levelId);
      levels.push([levelId, {
        sim: sim.snapshot(),
        // A falling block's piece the sim has forgotten has nowhere to be (a restore or debugger left its entry).
        moved: [...(moved.get(levelId) ?? [])].filter(([oid]) => !isSealPieceId(oid) || !!sim.furnitureState(oid))
          .map(([oid, c]): [string, number, number] => [oid, c.x, c.z]),
        doors: [...(doorsByLevel.get(levelId) ?? [])].map(([did, d]): [string, boolean, boolean] => [did, d.open, d.locked]),
        explored: explored ? toBase64(explored) : null,
        seen: encode(seenMonstersByLevel.get(levelId) ?? new Map()),
        ...(paletteByLevel.has(levelId) ? { palette: [...paletteByLevel.get(levelId)!] } : {}),
        ...(tintsByLevel.get(levelId)?.size ? { tints: [...tintsByLevel.get(levelId)!].map(([t, v]): [string, string, number] => [t, v.tint, v.strength]) } : {}),
        ...(effectsByLevel.get(levelId)?.size ? { effects: [...effectsByLevel.get(levelId)!].map(([t, st]): [string, SpriteEffect[]] => [t, structuredClone(st)]) } : {}),
        ...(deathByLevel.get(levelId)?.size
          ? { deathEffects: [...deathByLevel.get(levelId)!].map(([id, e]): [string, DeathEffect | { type: "none" }] => [id, e === "none" ? { type: "none" } : structuredClone(e)]) }
          : {}),
        ...fluidSaveFor(levelId),
        ...gasSaveFor(levelId),
        ...(restUses.get(levelId)?.size ? { rests: [...restUses.get(levelId)!] } : {}),
      }]);
    }
    const name = checkpointNameOn(cur.level, id);
    lastCheckpoint = {
      version: CHECKPOINT_VERSION,
      checkpoint: { id, levelId: cur.level.id, name },
      at: { levelId: at.levelId, x: at.x, z: at.z, facing: at.facing },
      turn,
      rng: stateRng ? stateRng.getState() : null,
      party: party.snapshot(),
      pack: pack.snapshot(),
      tokens: tokens.all(),
      inside: [...inside],
      levels: Object.fromEntries(levels),
    };
    const o = cur.level.objects.find((k) => k.id === id)!;
    log("info", `Checkpoint: ${name}`);
    events.emit("checkpoint", { levelId: cur.level.id, turn, id, name, x: o.x, z: o.z });
  }

  /** What the encounter needs to know about a monster (its score callback gets this). */
  function monsterEntity(cur: Current, id: string): InitiativeEntity | null {
    const o = cur.level.objects.find((k) => k.id === id);
    if (!o) return null;
    const name = monsterNameOf(o);
    const d = parseDice(String(o.props.hitDice ?? "1d8"));
    return { kind: "monster", id, name, hitDice: Math.max(1, d && d.count > 0 ? d.count : 1), props: { ...o.props } };
  }

  /** A slain monster with a death effect keeps its cell in the simulator until its animation ends (see startDeath). */
  const holdsCellFor = (level: Level) => (id: string) => effectiveDeath(level, id) !== null;

  /**
   * A monster was just slain (after its "monster" event, so a handler's setDeathEffect counts):
   * remove it at once (effect none) or play its death effect, which keeps its cell held until
   * finishDeath. The hold the simulator made at kill time is brought in line with the effect now.
   */
  function startDeath(cur: Current, id: string) {
    if (cur.dying?.has(id)) return;
    if (current !== cur || destroyed) {
      // This level was left (or the game destroyed) mid-loop: drop the hold the simulator made at
      // kill time, or the corpse would block its cell when the party comes back.
      // Its live level is gone or going, so there is nothing to remove there.
      cur.sim.releaseCell(id);
      return;
    }
    const o = cur.level.objects.find((k) => k.id === id);
    const ms = cur.sim.monsterState(id);
    const at = { x: ms?.x ?? o?.x ?? 0, z: ms?.z ?? o?.z ?? 0 };
    const name = o ? monsterNameOf(o) : "monster";
    const effect = effectiveDeath(cur.level, id);
    if (!effect) {
      cur.sim.releaseCell(id);
      cur.live.removeObject(id);
      events.emit("monsterremoved", { levelId: cur.level.id, turn, id, name, ...at, effect: "none", interrupted: false });
      return;
    }
    cur.sim.holdCell(id);
    (cur.dying ??= new Map()).set(id, { type: effect.type, ...at, name });
    cur.live.playDeath(id, effect, () => finishDeath(cur, id, false));
  }

  /** A death effect ended (or was cut short): the cell is free again and the host hears "monsterremoved". */
  function finishDeath(cur: Current, id: string, interrupted: boolean) {
    const d = cur.dying?.get(id);
    if (!d || d.furniture) return;
    cur.dying!.delete(id);
    cur.sim.releaseCell(id);
    minimapDirty = true;
    if (destroyed) return;
    events.emit("monsterremoved", { levelId: cur.level.id, turn, id, name: d.name, x: d.x, z: d.z, effect: d.type, interrupted });
  }

  /**
   * The live level is about to go: running deaths end now, reported as interrupted (leaving,
   * rebuilding) or silently (`silent`: a restart or checkpoint restore replaces the world). Every
   * corpse hold on its simulator is dropped either way (none outlives its live level).
   */
  function endDeaths(cur: Current, silent: boolean) {
    for (const [id, d] of [...(cur.dying ?? [])]) {
      cur.live.cancelDeath(id);
      if (silent) {
        // The world is replaced: no debris, drops or event.
        cur.dying!.delete(id);
        if (d.furniture) cur.sim.releaseFurniture(id);
      } else if (d.furniture) finishFurnitureDeath(cur, id, true);
      else finishDeath(cur, id, true);
    }
    for (const o of cur.level.objects) {
      if (o.kind === "monster") cur.sim.releaseCell(o.id);
      else if (o.kind === "decoration") cur.sim.releaseFurniture(o.id);
    }
  }

  /**
   * The floor items the party and host can see: the simulator's floor less the drops destroyed
   * furniture holds back while its death effect plays (they are on the sim floor already, but are
   * only drawn, reachable and reported once tossDrops lands them).
   */
  function floorOf(cur: Current): FloorItem[] {
    const all = cur.sim.floorItems();
    if (!cur.dying?.size) return all;
    const held = new Set<string>();
    for (const d of cur.dying.values()) for (const f of d.furniture?.dropped ?? []) held.add(f.item.uid);
    return held.size ? all.filter((f) => !held.has(f.item.uid)) : all;
  }

  /** Items landed on the floor from destroyed furniture or a slain monster at cell `c`: they arc out of its middle (only those still on the floor), then "floor". */
  function tossDrops(cur: Current, c: CellRef, dropped: FloorItem[]) {
    if (!dropped.length) return;
    const lying = new Set(cur.sim.floorItems().map((f) => f.item.uid));
    const still = dropped.filter((f) => lying.has(f.item.uid));
    if (!still.length) return;
    // They arc out of the piece's middle and land around it, towards the party.
    cur.live.addItems(still, { tossFrom: { x: c.x + 0.5, z: c.z + 0.5 } });
    events.emit("floor", { levelId: cur.level.id, turn, added: still, removed: [] });
  }

  /** A display name for furniture: its `name` prop, else its type. */
  const furnitureNameOf = (o: PlacedObject) => (typeof o.props.name === "string" && o.props.name.trim()) || String(o.props.type || "furniture");

  /**
   * Furniture `o` was just destroyed (`ev`: the sim's furniture event): "furnituredestroyed", then its
   * death effect (read after the event, so a handler's setDeathEffect counts), which keeps the intact
   * sprite and its cell blocked until finishFurnitureDeath; with none, the debris (or removal) and
   * drops at once and "furnitureremoved" with "none". Drops go out before the event (as before death
   * effects existed) when no effect was set before it; otherwise when the effect ends.
   */
  function destroyFurniture(cur: Current, o: PlacedObject, f: NonNullable<SimEvent["furniture"]>, sourceId: string | undefined, text: string, damageType: DamageType) {
    const at = { levelId: cur.level.id, turn };
    cur.sealed?.delete(f.id);
    const c = furnitureCell(cur, o);
    const name = furnitureNameOf(o);
    // A piece destroyed and forgotten in the same step has nothing left to draw or animate.
    const forgotten = !cur.sim.furnitureState(f.id);
    const early = forgotten || !effectiveDeath(cur.level, f.id);
    // With no effect it is drawn destroyed (debris or gone) and its drops land before the event, as
    // before death effects existed; an effect added only by a handler of the event then doesn't play.
    if (early) {
      if (!forgotten) showFurniture(cur, o);
      tossDrops(cur, c, f.dropped);
    }
    // Held while the handlers run: a handler that leaves the level finishes it (interrupted) through
    // endDeaths, and a restart or restore drops it silently.
    (cur.dying ??= new Map()).set(f.id, { type: "none", x: c.x, z: c.z, name, furniture: { o, dropped: early ? [] : f.dropped, gone: early } });
    events.emit("furnituredestroyed", {
      ...at, id: f.id, name, x: c.x, z: c.z, ...(sourceId ? { sourceId } : {}), damageType,
      destroyedSprite: forgotten ? null : debrisOf(o), dropped: f.dropped, text,
    });
    minimapDirty = true; // sight past it changed
    if (destroyed) return;
    // A handler moved the game on (endDeaths has finished or dropped it) or cut it short already.
    const held = cur.dying?.get(f.id);
    if (current !== cur || held?.type !== "none") return;
    const effect = early ? null : effectiveDeath(cur.level, f.id);
    if (!effect) {
      // No effect after all (a handler cleared it): finishing draws it destroyed and lands the held drops.
      finishFurnitureDeath(cur, f.id, false);
      return;
    }
    cur.sim.holdFurniture(f.id);
    held.type = effect.type;
    cur.live.playDeath(f.id, effect, () => finishFurnitureDeath(cur, f.id, false), { keep: true });
  }

  /**
   * Destroyed furniture's death effect ended (or was cut short): its cell is free, its debris drawn
   * (or it is removed), its drops tossed out, and the host hears "furnitureremoved". The live level
   * is left alone once it is no longer current.
   */
  function finishFurnitureDeath(cur: Current, id: string, interrupted: boolean) {
    const d = cur.dying?.get(id);
    if (!d?.furniture) return;
    cur.dying!.delete(id);
    cur.sim.releaseFurniture(id);
    if (current === cur && !destroyed) {
      if (!d.furniture.gone) showFurniture(cur, d.furniture.o);
      tossDrops(cur, d, d.furniture.dropped);
    }
    minimapDirty = true;
    if (destroyed) return;
    events.emit("furnitureremoved", { levelId: cur.level.id, turn, id, name: d.name, x: d.x, z: d.z, effect: d.type, interrupted });
  }

  /** Simulator rolls become "skillcheck" events (`turn` is already this action's turn when the sim runs). */
  const onCheckFor = (levelId: string) => (c: SkillCheck) => events.emit("skillcheck", { levelId, turn, ...c });

  function emitEncounter(state: SessionEvents["encounter"]["state"], joined: string[] = [], left: string[] = []) {
    events.emit("encounter", { levelId: current?.level.id ?? "", turn, state, order: encounter.order(), joined, left });
  }

  /** Stop a fight outright (level change, teleport, restart, death). */
  function endCombat(reason: CombatOverReason) {
    if (!encounter.active && !combat) return;
    const left = encounter.order().filter((e) => e.kind === "monster").map((e) => e.id);
    encounter.end();
    combat = false;
    syncMode();
    emitEncounter("end", [], left);
    logCombatOver(reason, null, left.map((id) => overMonster(id, false)));
    // After the other reasons a level loads, which tells it once.
    if (reason === "death" && current) syncMusic(current);
  }

  /** Name and fate of a monster for a "combat_over" line. */
  function overMonster(id: string, died: boolean): CombatOverMonster {
    const e = current ? monsterEntity(current, id) : null;
    return { id, name: e?.kind === "monster" ? e.name : "monster", died };
  }

  function logCombatOver(reason: CombatOverReason, monster: CombatOverMonster | null, monsters: CombatOverMonster[]) {
    events.emit("log", { kind: "combat_over", text: "Combat over", levelId: current?.level.id ?? null, data: { turn, reason, monster, monsters } });
  }

  /** After a turn: start, update or end the fight from the simulator's engaged monsters. */
  function syncEncounter(cur: Current, openingStrike: boolean) {
    if (current !== cur || dead || destroyed) return;
    const list: InitiativeEntity[] = [{ kind: "party", id: "party" }];
    for (const id of cur.sim.engaged()) {
      const e = monsterEntity(cur, id);
      if (e) list.push(e);
    }
    const change = encounter.update(list);
    if (change.started) {
      combat = true;
      syncMode();
      emitEncounter("start");
      const order = encounter.order();
      const ahead = encounter.ahead();
      events.emit("log", {
        kind: "combat_initiative",
        text: `Combat! (initiative: ${order.map((e) => `${e.kind === "party" ? "you" : e.name} ${e.score}`).join(", ")})`,
        levelId: cur.level.id,
        data: { turn, order, ahead: [...ahead] },
      });
      syncMusic(cur);
      // Monsters that beat the party strike first: the party loses a turn (traps tick too).
      if (openingStrike && ahead.length) endTurn(cur, cur.partyPush?.to ?? playerCell(cur), null, [], null, ahead);
    } else if (change.ended) {
      combat = false;
      syncMode();
      emitEncounter("end", [], change.left);
      syncMusic(cur);
      const gone = change.left.map((id) => overMonster(id, !!cur.sim.monsterState(id)?.dead));
      // A kill that ends the fight counts as the cause, even if another monster gave up that same turn.
      const cause = gone.find((m) => m.died) ?? gone[0] ?? null;
      logCombatOver(cause?.died ? "monsterdeath" : "resolved", cause, gone);
      // A checkpoint approached during the fight is saved now, if the party is still in range.
      checkCheckpoints(cur);
    } else if (change.joined.length || change.left.length) emitEncounter("update", change.joined, change.left);
  }

  // ── Melee ────────────────────────────────────────────────────────────────────

  /** Turn the party on the spot (animated, not a game turn) to face `f`. */
  async function faceTowards(cur: Current, f: Facing) {
    const { game } = cur.live;
    const d = (f - yawToFacing(game.player.facing) + 4) % 4;
    const turns = d === 1 ? [-Math.PI / 2] : d === 3 ? [Math.PI / 2] : d === 2 ? [-Math.PI / 2, -Math.PI / 2] : [];
    for (const angle of turns) {
      await game.turns.commit(game.player.rotate(angle));
      if (current !== cur || destroyed) return;
    }
  }

  /** A monster as log lines name it: its Name, else "the <type>". */
  const theMonster = (o: PlacedObject) => (typeof o.props.name === "string" && o.props.name.trim() ? monsterNameOf(o) : `the ${monsterNameOf(o)}`);

  /**
   * The party didn't get into `cell` because `o` stands there: the `blocked` event, and its log line
   * when `line` (otherwise the caller has logged one). Nothing for a cell showing an illusory wall as solid.
   */
  function reportBlocked(cur: Current, o: PlacedObject, cell: CellRef, how: { text: string; line: boolean; pushable?: boolean }): void {
    const hidden = cur.level.objects.some((w) => w.kind === "trap" && w.trapType === "illusoryWall" && w.x === cell.x && w.z === cell.z
      && illusionLook(w, cur.sim.stateOf(w.id)) === "wall");
    if (hidden) return;
    if (how.line) log("blocked", how.text);
    events.emit("blocked", { levelId: cur.level.id, turn, id: o.id, name: blockerName(o), kind: blockedBy(o), x: cell.x, z: cell.z, pushable: !!how.pushable, text: how.text });
  }

  /** The facing from the party's cell toward an orthogonal neighbour, or undefined for any other cell. */
  function facingToward(cur: Current, cell: CellRef): Facing | undefined {
    const p = playerCell(cur);
    const f = FACING_STEP.findIndex((s) => p.x + s.x === cell.x && p.z + s.z === cell.z);
    return f < 0 ? undefined : (f as Facing);
  }

  /**
   * The party attacks the monster on `cell` (an orthogonal neighbour), as one game turn: it turns
   * to face it first (a rotate, not a turn), then the simulator resolves the swing before the
   * monsters act. False when the rotate left the session unable to act (paused, dead, left).
   */
  async function attackAt(cur: Current, cell: CellRef): Promise<boolean> {
    const f = facingToward(cur, cell);
    if (f !== undefined && f !== yawToFacing(cur.live.game.player.facing)) {
      await faceTowards(cur, f);
      if (current !== cur || destroyed || !canAct()) return false;
    }
    endTurn(cur, playerCell(cur), null, [], cell);
    return true;
  }

  type LoadResult = "ok" | "missing" | "cancelled";
  /** The newest load, for one that sent the party on as it arrived (see loadLevel). */
  let newestLoad: Promise<LoadResult> | null = null;

  /** Build a level; "missing" leaves the current level running, "cancelled" means a newer load won. */
  function load(to: Location, reason: TravelReason): Promise<LoadResult> {
    return (newestLoad = loadLevel(to, reason));
  }

  async function loadLevel(to: Location, reason: TravelReason): Promise<LoadResult> {
    const base = opts.levels(to.levelId);
    if (!base) return "missing";
    // Any load closes a talk, a rebuild too (the level objects are replaced).
    closeTalk(reason === "restart" ? "restart" : "level");
    // The host's depth for a new level is checked before the current level is torn down, so a bad value leaves it running.
    const depth = sims.has(base.id) ? 1 : depthFor(base.id);
    const seq = ++loadSeq;
    const from = current?.level.id ?? null;
    // Leaving (a rebuild keeps resting; a restart or restore has ended the rest already).
    if (reason !== "rebuild") interruptRest("levelchange");
    // Leaving (or restarting) ends a fight; rebuilding the same level doesn't.
    if (reason !== "rebuild") endCombat(reason === "restart" ? "restart" : reason === "checkpoint" ? "checkpoint" : "levelchange");
    // Sightings and doors since the last turn survive (a restart or restore has replaced them already).
    if (current && reason !== "restart" && reason !== "checkpoint") {
      trackFog(current);
      rememberDoors(current);
    }
    // Arriving counts as approaching every checkpoint in range (a rebuild keeps them; a restore sets them).
    if (reason !== "rebuild" && reason !== "checkpoint") { inside = new Set(); due = null; }
    // A rebuild while a falling block's push-aside move is pending: the move (and the piece) carry over.
    const carriedPushes = reason === "rebuild" && current?.level.id === base.id && current.sealPushes?.size ? current.sealPushes : undefined;
    const carriedRolls = reason === "rebuild" && current?.level.id === base.id && current.rollPushes?.length ? current.rollPushes : undefined;
    const carriedParty = carriedPushes || carriedRolls ? current?.partyPush : undefined;
    // Death effects still playing end here: interrupted when leaving or rebuilding, silently when
    // a restart or restore replaces the world.
    if (current) endDeaths(current, reason === "restart" || reason === "checkpoint");
    // A party death effect still playing ends with its live level (the next one starts hidden).
    if (partyDeath === "playing") finishPartyDeath(partyDeathType, true);
    // Under water on the level left: up again (a rebuild keeps it, and is checked once built).
    if (current && reason !== "rebuild") setUnderFluid(current.level.id, null);
    current?.live.destroy();
    current = null;
    syncMode();

    let sim = sims.get(base.id);
    if (!sim) sims.set(base.id, (sim = createSimulator(base, rng, opts.items ?? [], { coins: coinLook, depth, furnitureAt: (id) => moved.get(base.id)?.get(id), placeFurniture: placeFurnitureOn(base.id), onCheck: onCheckFor(base.id), holdsCellOnDeath: holdsCellFor(base), startToken: startTokens.get, partyResists: () => gearNow().resists })));
    // Ambush copies (rest points) are monsters of the level from here on (the host's level is never mutated).
    const level: Level = { ...base, objects: [...base.objects, ...sim.spawned()] };
    let pos = moved.get(level.id);
    if (!pos) moved.set(level.id, (pos = new Map()));

    let live: LiveLevel;
    const builtCheck = paletteCheck;
    try {
      // Pixel ratio 1: the game really renders at its native resolution before scaling.
      live = await createLiveLevel({
        container: opts.container, level: asLeft(level, sim, { positions: pos, withoutPieces: new Set(carriedPushes?.keys()) }), atlas: opts.atlas, tiles: opts.tiles,
        mode: "preview", player: to, showHidden, graphics: opts.graphics, doors: doorsByLevel.get(level.id),
        renderSize: opts.renderSize, pixelRatio: 1, canvas: opts.canvas, paletteCheck: checkPaletteFor(paletteCheck, paletteOf(level)),
        ...(partySprite ? { partySprite } : {}),
        sky: level.skyId ? opts.skies?.(level.skyId) : undefined,
        onClick: (info, e) => clicked(info, e),
        onUnderwater: (type) => { if (seq === loadSeq && !destroyed && current) setUnderFluid(level.id, type); },
      });
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      if (seq === loadSeq && !destroyed) events.emit("error", { error });
      throw error;
    }
    if (seq !== loadSeq || destroyed) {
      live.destroy();
      return "cancelled";
    }
    const cur: Current = {
      level, live, sim, pos, lastPos: { x: to.x, z: to.z }, fx: createTrapFx(live.renderer, paletteOf(level)), blades: createBladeAnimator(), gasShown: new Set(),
      ...(carriedPushes ? { sealPushes: carriedPushes } : {}),
      ...(carriedRolls ? { rollPushes: carriedRolls } : {}),
      ...(carriedParty ? { partyPush: carriedParty } : {}),
    };
    current = cur;
    live.setFrozen(paused);
    syncPartyLook(); // a new live level starts on the normal look: show the one for the HP now
    if (dead && partyDeath === "gone") live.hidePartySprite(); // still dead: the party sprite stays gone
    if (paletteCheck !== builtCheck) live.setPaletteCheck(checkPaletteFor(paletteCheck, paletteOf(level))); // changed while it was building
    if (rainOverride !== null) live.setRainDrawn(rainOverride);
    if (topsOverride !== null) live.setTopsDrawn(topsOn()); // the host's setTopsVisible beats graphics.drawTops
    if (bumpOverride !== null) live.setBumpAmount(bumpOverride); // the host's setBumpAmount beats graphics.bumpAmount
    if (cornerOverride !== null) live.setCornerShading(cornerOverride); // and its setCornerShading graphics.cornerShading
    if (underwaterOverride.amount !== null) { const u = underwaterNow(); live.setUnderwaterView(u.amount, u.sway); }
    if (mipmapOverride !== null) live.setMipmaps(mipmapOverride); // and its setMipmaps graphics.mipmaps
    if (pitchOverride !== null) live.setCameraPitch(pitchOverride); // the view stays where it was left
    if (level.objects.some(givesLight)) refreshLights(cur);
    live.addItems(sim.floorItems());
    // Effect stacks the host set on this level (a revisit, rebuild or checkpoint restore).
    for (const [target, stack] of effectsByLevel.get(level.id) ?? []) live.setObjectEffects(liveEffectId(level, target), stack);
    for (const [target, t] of tintsByLevel.get(level.id) ?? []) live.setObjectTint(liveEffectId(level, target), t);
    wire(cur);
    trackFog(cur);
    minimapDirty = true;
    // Hidden traps already seen stay seen, and blades broken earlier keep their broken look (revisit, rebuild).
    for (const o of level.objects) {
      if (o.kind !== "trap") continue;
      if (sim.stateOf(o.id)?.revealed) cur.live.revealObject(o.id);
      if (isBladeTrap(o) && sim.stateOf(o.id)?.broken) showBrokenBlade(cur, o.id);
    }
    // An illusory wall or barrier under the party (a revisit or restore after it was re-hidden on
    // the party's cell) stays open until the party leaves, as showIllusion does mid-play.
    for (const o of level.objects) {
      if (o.kind === "trap" && o.trapType === "illusoryWall" && o.x === to.x && o.z === to.z
        && illusionLook(o, sim.stateOf(o.id)) !== "open") showIllusion(cur, o);
      // A serrated disc still mid-cycle (a checkpoint saved while it spun) picks its animation back
      // up, so it isn't drawn recessed while it strikes, and counts as swinging for disarm.
      const spin = o.kind === "trap" && o.trapType === "serratedDisc" && !sim.stateOf(o.id)?.broken ? sim.discSpin(o.id) : undefined;
      if (spin) {
        let shown = cur.blades.fire(o.id, spin.firedTurn, spin.spinTurns);
        for (const c of cur.blades.tick(turn)) if (c.id === o.id) shown = c;
        if (cur.blades.swinging(o.id) || shown.frame !== 0) showBladeFrame(cur, o.id, shown.frame, shown.flipped, shown.spinning);
      }
    }
    syncSnapped(cur); // spent tripwires stay gone on a revisit or rebuild (a restart clears the sim)
    syncPlateTints(cur); // a plate held on a revisit, rebuild or checkpoint restore shows its pressed tint
    // asLeft built the level with every standing piece: record them (a revisit, rebuild or checkpoint restore).
    cur.sealed = new Set(standingPieces(cur).map((o) => o.id));
    // Starting water, the first time the level is shown (before the sea, which covers it).
    if (!startWaterSet.has(level.id)) {
      startWaterSet.add(level.id);
      if (level.cells.water.some((v) => v > 0)) fluidWorldFor(cur).fill(level.cells.water);
    }
    // Fluid restored from a checkpoint: the level's world from now on, on the terrain as built now.
    const pending = pendingFluid.get(level.id);
    if (pending) {
      pendingFluid.delete(level.id);
      fluidWorldFor(cur).load(pending);
    }
    // A sea that is on is at its full height when the level is first shown; one seen here before stays where it was.
    // A tide went on while the party was away (not on a teleport within the level).
    const tideWentOn = from !== level.id && reason !== "rebuild" && reason !== "checkpoint" && !!tideNow(cur);
    const arrivalSea = seaSeen.has(level.id) && !tideWentOn ? null : seaTarget(cur);
    if (arrivalSea) {
      seaSeen.add(level.id);
      const w = fluidWorldFor(cur);
      w.restFill();
      w.setSea(arrivalSea, true);
    }
    // Fluid already on this level (a revisit, rebuild or restore): shown at once, on the terrain as built now.
    const fluidWorld = fluidByLevel.get(level.id);
    if (fluidWorld) {
      const t = fluidTerrain(cur);
      fluidWorld.setSolid(t.solid, t.elevation);
      fluidWorld.takeSeaShift(); // arriving fires no fluidchange
      showFluid(cur, fluidWorld, true, 0);
    }
    if (!fluidByLevel.has(level.id)) setUnderFluid(level.id, null); // rebuilt dry: nothing will report it
    // Gas restored from a checkpoint: clouds of gas traps no longer on the level, and gas on cells now solid, are dropped.
    const pg = pendingGas.get(level.id);
    if (pg) {
      pendingGas.delete(level.id);
      const w = createGasWorld({ width: level.width, height: level.height, solid: fluidTerrain(cur).solid });
      w.load(pg, (id) => level.objects.some((o) => o.id === id && o.kind === "trap" && o.trapType === "gas"));
      gasByLevel.set(level.id, w);
    }
    // Gas already on this level (a revisit, rebuild or restore): shown at once.
    const gw = gasByLevel.get(level.id);
    if (gw) {
      gw.setSolid(fluidTerrain(cur).solid);
      showGas(cur, gw);
    }
    followTide(cur, false); // first, so that a "levelchange" handler reads the tide's token as it is now
    if (current !== cur) return loadSeq !== seq && newestLoad ? newestLoad : "ok";
    log("info", `— ${level.name} —`);
    if (reason === "restart" || reason === "checkpoint") musicRestarted = true;
    events.emit("levelchange", { from, to: level.id, name: level.name, reason, x: to.x, z: to.z, facing: to.facing, turn, palette: [...paletteOf(level)] });
    // Arriving catches the level's token triggers up with changes made while the party was away.
    if (current === cur && fireTokenTriggers()) {
      // One of them sent the party elsewhere: this is done when that level is up.
      if (current !== cur) return loadSeq !== seq && newestLoad ? newestLoad : "ok";
      if (!busy) void flushSealPushes(cur);
    }
    // Back on a level where monsters were still fighting: the fight resumes (no opening strike).
    syncEncounter(cur, false);
    syncMusic(cur);
    // Arriving (start, stairs, teleport, restart) spots what's in front; rebuilding the same level doesn't roll.
    // A checkpoint restore replays the saved timeline, so it doesn't roll either.
    if (reason !== "rebuild" && reason !== "checkpoint") look(cur);
    if (reason !== "rebuild" && current === cur) checkCheckpoints(cur);
    if ((carriedPushes || carriedRolls) && !busy) void flushSealPushes(cur); // busy: the running task flushes it
    return "ok";
  }

  function travel(dest: Destination) {
    const target = opts.levels(dest.d.levelId);
    if (!target) { log("info", `${dest.why}: destination level is missing`); return; }
    const facing = dest.facing ?? (current ? yawToFacing(current.live.game.player.facing) : 0);
    log("info", `${dest.why} → ${target.name}`);
    load({ levelId: dest.d.levelId, x: dest.d.x, z: dest.d.z, facing }, dest.reason).catch(() => { /* reported via "error" */ });
  }

  const holds = (defId: string) => (opts.hasItem ? opts.hasItem(defId) : pack.holds(defId));
  const itemName = (defId: string) => {
    const d = itemById.get(defId);
    return d ? itemDisplayName({ baseName: d.name, article: d.article }) : defId;
  };

  /** A locked door the party bumped or used: open it if they carry one of its keys. */
  function tryKey(cur: Current, doorId: string): boolean {
    const o = cur.level.objects.find((k) => k.id === doorId);
    const key = o ? matchingKey(o, holds) : null;
    if (key) {
      applyDoor(cur, doorId, "open", "party");
      log("info", `Unlocked with ${itemName(key)}`);
      return true;
    }
    const req = o ? tokenUnlocks(o, tokens.get) : null;
    if (!req) return false;
    applyDoor(cur, doorId, "open", "party");
    log("info", `Unlocked with tokens (${req})`);
    return true;
  }

  const doorName = (o: PlacedObject | undefined) => (o ? objectLabel(o) : "Door");

  /** The party can't open this locked door. */
  function sayLocked(cur: Current, door: { id: string; x: number; z: number }) {
    const text = "It's locked";
    log("info", text);
    events.emit("doorlocked", { levelId: cur.level.id, turn, id: door.id, name: doorName(cur.level.objects.find((k) => k.id === door.id)), x: door.x, z: door.z, text });
  }

  /** Doors live in atomic-core; open() is a no-op while locked, so unlock first. Reports what changed ("door"). */
  function applyDoor(cur: Current, id: string, op: DoorOp, by: SessionEvents["door"]["by"]) {
    const doors = cur.live.game.dungeon.doors;
    const d = doors.get(id);
    if (!d) return;
    const { open: wasOpen, locked: wasLocked } = d;
    if ((op === "open" || op === "toggle") && d.locked) doors.unlock(id);
    if (op === "open") doors.open(id);
    else if (op === "toggle") doors.toggle(id);
    else if (op === "close") doors.close(id);
    else if (op === "lock") doors.lock(id);
    else doors.unlock(id);
    const now = doors.get(id);
    if (!now) return;
    const { open, locked, x, z } = now;
    const change = open !== wasOpen ? (open ? "open" : "close") : locked !== wasLocked ? (locked ? "lock" : "unlock") : null;
    if (change) events.emit("door", { levelId: cur.level.id, turn, id, name: doorName(cur.level.objects.find((k) => k.id === id)), x, z, change, open, locked, by, text: "" });
  }

  const playerCell = (cur: Current): CellRef => ({ x: cur.live.game.player.x, z: cur.live.game.player.z });
  const facingStep = (cur: Current): CellRef => FACING_STEP[yawToFacing(cur.live.game.player.facing)];

  /** Can the party reach an item: in their own cell, or the faced cell (unless a closed door is in the way)? */
  function reachable(cur: Current, f: { x: number; z: number }): boolean {
    const p = playerCell(cur);
    const cx = Math.floor(f.x), cz = Math.floor(f.z);
    if (cx === p.x && cz === p.z) return true;
    const d = facingStep(cur);
    if (cx !== p.x + d.x || cz !== p.z + d.z) return false;
    const door = cur.live.game.dungeon.doors.at(cx, cz);
    return !door || door.open;
  }

  /**
   * A click in the view (`e` absent: a left click). Items on the floor report "itemclick" (the host
   * decides whether to pick them up); the faced cell interacts like the interact action but never
   * picks up; paused, a click on anything selects it for "inspect". A click on a trap the party can
   * disarm right now (`canDisarmNow`) disarms it, when nothing else usable claims the click.
   */
  /**
   * What a click at `info` means right now, judged without side effects (shared by `clicked` and
   * `hoverAt`): the cell it counts as, the wall triggers in play and the `resolveClick` outcome.
   */
  function judgeClick(cur: Current, info: { cx: number; cz: number; entityId?: string }, primary: boolean) {
    const id = info.entityId;
    const item = id !== undefined && id.startsWith(ITEM_ID_PREFIX);
    // Where it landed. Furniture that was pushed (or a monster that moved) isn't where its billboard says.
    let cell: CellRef = { x: Math.floor(info.cx), z: Math.floor(info.cz) };
    if (id !== undefined && !item) {
      const o = cur.level.objects.find((k) => k.id === id);
      // A monster's billboard lags mid-glide: the simulator knows where it really stands.
      const ms = o?.kind === "monster" ? cur.sim.monsterState(id) : undefined;
      // So does an NPC's.
      const ns = o?.kind === "npc" ? cur.sim.npcState(id) : undefined;
      if (ms) cell = { x: ms.x, z: ms.z };
      else if (ns) cell = { x: ns.x, z: ns.z };
      else if (o) cell = cur.pos.get(id) ?? { x: o.x, z: o.z };
      else if (isSealPieceId(id) && cur.pos.has(id)) cell = cur.pos.get(id)!; // a pushed falling-block piece
    }
    const player = playerCell(cur);
    const facing = facingStep(cur);
    // A click on a wall with a lever or button on it is judged from that button's open cell, not the solid wall cell.
    // Only the triggers the party is on the open side of count; of those, the ones in range and in view are used.
    const wallOpen = wallTriggerAt(cur.level.objects, cur.level.links, cell).filter((o) => onOpenSide(o, player));
    const blocked = sightBlocked(cur);
    // Destroyed furniture (debris or gone) has nothing to use.
    const usable = cur.level.objects.filter((o) => !cur.sim.furnitureState(o.id)?.destroyed);
    const at = (o: PlacedObject) => cur.pos.get(o.id) ?? { x: o.x, z: o.z };
    // No billboard hit: a sign or furniture drawn on the clicked wall, floor or ceiling counts as clicked
    // (a wall one from its open side), judged from its own cell like a billboard hit. Levers on the
    // same wall keep the click.
    let surface = id === undefined && !wallOpen.length
      ? clickedDecoration(usable, { cell }, player, {
        at,
        usable: (o) => {
          const c = at(o);
          const near = (c.x === player.x && c.z === player.z) || (c.x === player.x + facing.x && c.z === player.z + facing.z);
          return near || withinSight(player, c, clickRange, blocked);
        },
      })
      : undefined;
    // A surface decoration (a rug, a ceiling lamp, a wall painting) only claims the click when it does
    // something: a sign that would read, or furniture click damage would hit (paused, any one inspects).
    // Otherwise the click stays a plain click on the surface (a wall or bare floor), as before.
    if (surface) {
      const s0 = surface;
      const reads = isSign(s0) && signClickReads(s0, { reads: cur.sim.signState(s0.id)?.reads, destroyed: cur.sim.furnitureState(s0.id)?.destroyed });
      const smashable = clickDamage > 0 && !paused && isDestructible(s0);
      if (!reads && !smashable && !paused) surface = undefined;
    }
    const onWall = !!surface && displayOf(surface) === "wall";
    if (surface) cell = at(surface);
    const isFar = !(cell.x === player.x && cell.z === player.z) && !(cell.x === player.x + facing.x && cell.z === player.z + facing.z);
    const wallUsable = isFar && !paused ? wallOpen.filter((o) => withinSight(player, { x: o.x, z: o.z }, clickRange, blocked)) : [];
    // With none usable the click falls back to the plain wall (seen = ignored, else out of reach).
    const wallFallback = isFar && wallOpen.length > 0 && wallUsable.length === 0;
    const inRange = !isFar || paused ? false : wallUsable.length ? true : withinSight(player, cell, clickRange, blocked);
    // The trap this click would disarm: the clicked trap billboard, or (no billboard, e.g. a line
    // tripwire) the traps covering the clicked cell; the first one the party can disarm right now.
    const clickedTrap = id !== undefined && !item ? cur.level.objects.find((k) => k.id === id) : undefined;
    // (A click on a wall sign is not a click on the floor in front of it.)
    const trapsHere = onWall ? [] : id === undefined
      ? cur.level.objects.filter((o) => o.kind === "trap" && footprintCells(o).some((c) => c.x === cell.x && c.z === cell.z))
      : clickedTrap?.kind === "trap" ? [clickedTrap] : [];
    // Only a click on the party's own cell or an orthogonal neighbour disarms, so a far cell of a long
    // tripwire or area trap is judged as a far click, not a disarm.
    const nearCell = reachCells(player).some((c) => c.x === cell.x && c.z === cell.z);
    const disarmTarget = paused || !nearCell ? undefined : disarmCandidates(trapsHere, player, yawToFacing(cur.live.game.player.facing)).find((o) => canDisarm(cur, o));
    // Click damage: standing destructible falling-block pieces (never in level.objects) are clickable too.
    const pieces = clickDamage > 0 && !paused ? standingPieces(cur).filter(isDestructible) : [];
    const kind = resolveClick({
      paused, player, facing, cell,
      entity: id === undefined && !surface ? "none" : item ? "item" : "other", primary,
      monsterAt: !!cur.sim.monsterAt(cell),
      doorAt: !!cur.live.game.dungeon.doors.at(cell.x, cell.z),
      occupied: !wallFallback && clickUses(pieces.length ? [...usable, ...pieces] : usable, cur.level.links, at, cell, player, isFar),
      inRange,
      disarmAt: !!disarmTarget,
      // Only a click on the NPC itself (its billboard, or the bare floor it stands on) talks: a lever,
      // sign, door or monster the click hit on that cell keeps the click.
      npcAt: clickedTrap?.kind === "npc" || (id === undefined && !surface && wallOpen.length === 0 && !!cur.sim.npcAt(cell)),
    });
    // Click damage: the furniture this click would smash. The clicked billboard or surface decoration
    // wins; a click on the bare cell takes its first standing destructible billboard.
    let smash: string | undefined;
    if (clickDamage > 0 && kind === "interact") {
      const objs = pieces.length ? [...usable, ...pieces] : usable;
      const hitId = id ?? surface?.id;
      // A bare-cell click only smashes when nothing else there (loot, a door, an interact trigger) would use it.
      const bare = (k: PlacedObject) => isDestructible(k) && displayOf(k) === "billboard" && at(k).x === cell.x && at(k).z === cell.z;
      const othersUse = () => !!cur.live.game.dungeon.doors.at(cell.x, cell.z) || clickUses(objs.filter((k) => !bare(k)), cur.level.links, at, cell, player, isFar);
      const clicked = hitId !== undefined ? objs.find((k) => k.id === hitId) : othersUse() ? undefined : objs.find(bare);
      smash = smashTarget(kind, clicked, clicked ? cur.sim.furnitureState(clicked.id) : undefined, clickDamage);
    }
    // A surface decoration counts as the object clicked (inspect, hover, clickAt's result).
    return { id: id ?? surface?.id, surfaceHit: id === undefined && surface !== undefined, item, cell, isFar, wallOpen, wallUsable, kind, disarmTarget, smash };
  }

  /** Set by `clicked()`: did the last click land on an object, item or wall trigger? Read by `clickAt`. */
  let clickHit = false;
  function clicked(info: { cx: number; cz: number; entityId?: string }, e?: Pick<MouseEvent, "button" | "type">) {
    const cur = current;
    if (!cur || dead || destroyed) return;
    const primary = !e || (e.type !== "contextmenu" && e.button === 0);
    const { id, surfaceHit, item, cell, isFar, wallOpen, wallUsable, kind, disarmTarget, smash } = judgeClick(cur, info, primary);
    clickHit = id !== undefined || wallOpen.length > 0 || kind === "disarm";
    // While a talk is open, only inspecting does anything.
    if (talk && kind !== "inspect") return;
    // Talking to an NPC (it gets the party up from a rest: openTalk interrupts with "talk").
    if (kind === "talk") {
      const npcId = cur.sim.npcAt(cell);
      if (npcId && !busy) openTalk(cur, npcId, "click");
      return;
    }
    // Mid-action the party's cell and facing are stale: only items and inspect act right away.
    if (busy && (kind === "attack" || kind === "too-far" || kind === "out-of-reach" || kind === "disarm")) return;
    // A click gets the party up from a rest (an interact click only gets up).
    if (rest && kind !== "inspect" && kind !== "ignore") {
      if (!leaveRest() || kind === "interact") return;
    }
    switch (kind) {
      case "inspect":
        events.emit("inspect", { levelId: cur.level.id, turn, reason: "click", ...(item ? { uid: id!.slice(ITEM_ID_PREFIX.length) } : { id: id! }) });
        return;
      case "disarm":
        // Like disarm(id): dropped, not queued, while another action resolves. A failed roll just logs.
        if (disarmTarget) void disarmTrap(disarmTarget.id);
        return;
      case "attack":
        // A monster beside the party (peaceful ones too: a deliberate click): turn to it and attack, one turn.
        if (canTask()) void runTask(cur, async () => { await flushingPushes.get(cur); return current === cur && canAct() ? attackAt(cur, cell) : false; }, (ok) => ok);
        return;
      case "too-far": log("info", "Too far to attack"); return;
      case "out-of-reach": log("info", "Out of reach"); return;
      case "interact": {
        // Click damage: the click hits the furniture instead (a result that isn't ok, e.g. a piece gone, does nothing).
        if (smash !== undefined) {
          if (canTask()) void applyDamage(smash, clickDamage).catch(() => undefined);
          return;
        }
        // Dropped, not queued, while another action resolves (or the session can't act).
        // A surface decoration in the party's own cell is used there (not the faced cell). Any other
        // own-cell click is a plain interact (underfoot loot and signs, levers whose open cell this is).
        const own = surfaceHit && cell.x === playerCell(cur).x && cell.z === playerCell(cur).z;
        if (canTask()) void run(cur, "interact", isFar ? { click: true, target: cell, wallIds: wallUsable.map((o) => o.id) } : own ? { click: true, target: cell } : { click: true });
        return;
      }
      case "item": break;
      default: return;
    }
    const uid = id!.slice(ITEM_ID_PREFIX.length);
    const f = floorOf(cur).find((k) => k.item.uid === uid);
    if (!f) return;
    const inReach = reachable(cur, f);
    events.emit("itemclick", { levelId: cur.level.id, turn, ...f, uid, reachable: inReach });
    // A reachable item goes straight into the pack: no turn passes (unlike interact), so it isn't a
    // task and works mid-animation too. A handler may already have taken it (then nothing happens).
    // Not while an action is resolving: reach would be judged mid-move and the events would land mid-turn.
    if (inReach && current === cur && !paused && !busy && !dead && !destroyed) takeFromFloor(cur, [uid]);
  }

  /** Report a pack change against the listing from before it (nothing changed: no event, except on restart). */
  function emitInventory(reason: SessionEvents["inventory"]["reason"], before: readonly InventoryEntry[]) {
    const items = pack.entries();
    const diff = diffInventory(before, items);
    if (reason !== "restart" && reason !== "checkpoint" && !diff.added.length && !diff.removed.length && !diff.changed.length) return;
    events.emit("inventory", { levelId: current?.level.id ?? "", turn, items, ...diff, reason });
  }

  /**
   * Move floor items (by uid, in that order) into the pack, as far as they fit: the "pickup" for
   * interact, clicks and pickUp(). A coin pile only partly taken stays on the floor, smaller, under
   * the same uid. Logs what was taken and "Your pack is full" for anything left. Returns what went
   * in (coins with the gp taken).
   */
  function takeFromFloor(cur: Current, uids: readonly string[]): ItemFound[] {
    const onFloor = new Map(floorOf(cur).map((f) => [f.item.uid, f]));
    const before = pack.entries();
    const taken: ItemFound[] = [];
    const gone: string[] = [];
    const reduced: FloorItem[] = [];
    let full = false;
    for (const uid of new Set(uids)) {
      const f = onFloor.get(uid);
      if (!f) continue;
      if (!pack.canFit(f.item)) { full = true; continue; }
      const { noSprite: _noSprite, ...item } = f.item; // the placed Item's "no sprite" stays on the floor
      const r = pack.add(item);
      if (r.leftover > 0) {
        const rest = cur.sim.setFloorAmount(uid, r.leftover);
        if (rest) reduced.push(rest);
        const gp = gpOf(f.item) - r.leftover;
        taken.push({ ...item, ...coinFields(gp, coinLook) });
        full = true;
      } else {
        cur.sim.pickUp([uid]);
        taken.push({ ...item });
      }
      gone.push(uid);
    }
    if (gone.length) {
      cur.live.removeItems(gone);
      if (reduced.length) cur.live.addItems(reduced);
      // A picked-up item loses its effect stack; a coin pile only partly taken keeps it.
      const kept = new Set(reduced.map((f) => f.item.uid));
      const fx = effectsByLevel.get(cur.level.id);
      for (const uid of gone) {
        const key = ITEM_ID_PREFIX + uid;
        const stack = fx?.get(key);
        if (stack) {
          if (kept.has(uid)) cur.live.setObjectEffects(key, stack);
          else fx!.delete(key);
        }
        // The same for its tint.
        const tint = tintsByLevel.get(cur.level.id)?.get(key);
        if (tint) {
          if (kept.has(uid)) cur.live.setObjectTint(key, tint);
          else tintsByLevel.get(cur.level.id)!.delete(key);
        }
      }
      events.emit("floor", { levelId: cur.level.id, turn, added: reduced, removed: gone });
    }
    if (taken.length) log("info", `Picked up ${taken.map((i) => i.name).join(", ")}`);
    if (full) log("info", "Your pack is full");
    emitInventory("pickup", before);
    return taken;
  }

  /** A use or drop passes a turn like a wait. */
  async function passTurn(cur: Current) {
    const { game } = cur.live;
    await flushSealPushes(cur); // the turn sees the party where a shove put it
    if (current !== cur || destroyed) return;
    await game.turns.commit(game.player.wait());
    if (current !== cur || destroyed) return;
    endTurn(cur, playerCell(cur), null, []);
  }

  /** Can a turn-passing pack task (use, drop) start now? */
  const canTask = () => !!current && !paused && !busy && canAct();

  const requireUid = (uid: unknown, method: string): string => {
    if (typeof uid !== "string" || !uid) throw new Error(`Roguelike: ${method}(uid) needs an item uid string (got ${String(uid)})`);
    return uid;
  };

  /** The trap objects the party may try to disarm now, best target first. */
  function disarmTargets(cur: Current): PlacedObject[] {
    const { player } = cur.live.game;
    const here = { x: player.x, z: player.z };
    const facing = yawToFacing(player.facing);
    return disarmCandidates(cur.level.objects, here, facing).filter((o) => canDisarmNow(o, cur.sim.stateOf(o.id), { player: here, facing, swinging: cur.blades.swinging(o.id) }));
  }

  /** The shared disarm predicate (blocks and reach) for the party's current cell and facing. */
  const canDisarm = (cur: Current, o: PlacedObject): boolean =>
    canDisarmNow(o, cur.sim.stateOf(o.id), { player: playerCell(cur), facing: yawToFacing(cur.live.game.player.facing), swinging: cur.blades.swinging(o.id) });

  const blockOf = (cur: Current, o: PlacedObject): DisarmBlock | null => {
    const ts = cur.sim.stateOf(o.id);
    return disarmBlock(o, ts, cur.blades.swinging(o.id));
  };

  function disarmable(): DisarmableTrap[] {
    const cur = current;
    if (!cur || paused || !canAct()) return [];
    return disarmTargets(cur).map((o) => ({ id: o.id, trapType: o.trapType ?? "", label: objectLabel(o), x: o.x, z: o.z }));
  }

  async function disarmTrap(idIn?: string, optsIn?: DisarmOptions): Promise<DisarmResult> {
    if (idIn !== undefined && (typeof idIn !== "string" || !idIn))
      throw new Error(`Roguelike: disarm(id) needs a trap id string, or nothing for the faced trap (got ${String(idIn)})`);
    if (optsIn !== undefined && (optsIn === null || typeof optsIn !== "object" || Array.isArray(optsIn)))
      throw new Error("Roguelike: disarm(id, opts) needs opts to be an object like { result: true }");
    const result = optsIn?.result;
    if (result !== undefined && typeof result !== "boolean")
      throw new Error(`Roguelike: disarm(id, { result }) needs result to be true or false (got ${String(result)})`);
    const cur = current;
    if (!cur || paused || !canTask()) return { ok: false, reason: "busy" };
    const { player } = cur.live.game;
    const here = { x: player.x, z: player.z };
    const facing = yawToFacing(player.facing);
    let target: PlacedObject | undefined;
    if (idIn === undefined) {
      target = disarmTargets(cur)[0];
      if (!target) return { ok: false, reason: "notDisarmable" };
    } else {
      target = cur.level.objects.find((k) => k.id === idIn && k.kind === "trap");
      if (!target) throw new Error(`Roguelike: disarm(id) found no trap "${idIn}" on this level`);
      const block = blockOf(cur, target);
      if (block) return { ok: false, reason: block, id: target.id };
      if (!disarmReach(target, here, facing)) return { ok: false, reason: "outOfReach", id: target.id };
    }
    const o = target;
    if (!leaveRest()) return { ok: false, reason: "busy", id: o.id };
    return runTask(cur, async (): Promise<DisarmResult> => {
      const r = cur.sim.disarm(o.id, turn, here, { ...(result !== undefined ? { result } : {}), swinging: cur.blades.swinging(o.id) });
      if (r.outcome === "refused") return { ok: false, reason: r.block ?? "notDisarmable", id: o.id };
      const success = r.outcome === "success";
      const triggered = r.outcome === "setoff";
      const text = r.events[0]?.text ?? "";
      settle(cur, r.events, null);
      syncEncounter(cur, false);
      events.emit("trapdisarmed", { levelId: cur.level.id, turn, id: o.id, trapType: o.trapType ?? "", name: objectLabel(o), x: o.x, z: o.z, success, triggered, text });
      if (!dead && current === cur && !destroyed) await passTurn(cur);
      return success ? { ok: true, id: o.id, text } : { ok: false, reason: "failed", triggered, id: o.id, text };
    }, (res) => res.ok || res.reason === "failed");
  }

  /** The host's hit on standing destructible furniture: its events, "furniturehit" last. `line` replaces the log line. */
  function hitFurniture(cur: Current, o: PlacedObject, n: number, type: DamageType, line?: string) {
    const before = cur.sim.furnitureState(o.id)?.hp ?? 0;
    const evs = withText(cur.sim.damageFurniture(o.id, n, turn, playerCell(cur), type), (e) => e.furniture?.id === o.id, line);
    const hit = evs.find((e) => e.furniture?.id === o.id);
    settle(cur, evs, null);
    syncEncounter(cur, false);
    const fs = cur.sim.furnitureState(o.id);
    const hp = fs?.hp ?? 0, maxHp = fs?.maxHp ?? 0, wasDestroyed = !!hit?.furniture?.destroyed;
    const text = hit?.text ?? "";
    const c = furnitureCell(cur, o);
    const name = (typeof o.props.name === "string" && o.props.name.trim()) || String(o.props.type || "furniture");
    const amount = hit?.furniture?.amount ?? n;
    events.emit("furniturehit", {
      levelId: cur.level.id, turn, id: o.id, name, x: c.x, z: c.z, amount, damageType: type, hp, maxHp, destroyed: wasDestroyed,
      stage: fs ? furnitureStage(o.props, fs) : "destroyed", text,
    });
    return { amount, lost: Math.min(before, amount), hp, maxHp, dead: wasDestroyed, text };
  }

  /** `evs` with the host's own line on the hit it dealt. */
  function withText(evs: SimEvent[], isHit: (e: SimEvent) => boolean, line: string | undefined): SimEvent[] {
    if (line === undefined) return evs;
    return evs.map((e) => (isHit(e) ? { ...e, text: e.resisted ? `${line} (resisted)` : line } : e));
  }

  /** Check the target and amount of dealDamage() or heal(), and what kind of target it is; or why it is none now. */
  function hostTarget(method: "dealDamage" | "heal", idIn: unknown, amountIn: unknown):
    { cur: Current; n: number; o: PlacedObject | null } | { refused: "dead" | "destroyed" | "dormant" | "loading" } {
    if (typeof idIn !== "string" || !idIn)
      throw new Error(`Roguelike: ${method}(target, amount) needs "party" or an object's id (got ${String(idIn)})`);
    if (typeof amountIn !== "number" || !Number.isFinite(amountIn) || Math.round(amountIn) < 1)
      throw new Error(`Roguelike: ${method}(target, amount) needs an amount of 1 or more (got ${String(amountIn)})`);
    const cur = current;
    if (!cur || destroyed) return { refused: "loading" };
    const n = Math.round(amountIn);
    if (idIn === PARTY_ID) return dead || party.state().down ? { refused: "dead" } : { cur, n, o: null };
    const o = pieceOf(cur, idIn);
    if (!o && isForgottenPiece(cur, idIn)) return { refused: "destroyed" };
    if (o?.kind === "decoration") {
      if (!isDestructible(o)) throw new Error(`Roguelike: ${method}(target) furniture "${idIn}" isn't destructible (tick Destructible)`);
      if (cur.sim.furnitureState(o.id)?.destroyed) return { refused: "destroyed" };
    } else {
      const ms = o?.kind === "monster" ? cur.sim.monsterState(o.id) : undefined;
      if (!ms) throw new Error(`Roguelike: ${method}(target) found no monster or furniture "${idIn}" on this level`);
      if (ms.dead) return { refused: "dead" };
      if (ms.dormant) return { refused: "dormant" };
    }
    return dead ? { refused: "dead" } : { cur, n, o: o! };
  }

  function hostOptions<T extends { text?: string }>(method: string, optsIn: T | undefined): Partial<T> {
    if (optsIn !== undefined && (optsIn === null || typeof optsIn !== "object" || Array.isArray(optsIn)))
      throw new Error(`Roguelike: ${method}(target, amount, opts) needs opts to be an object`);
    if (optsIn?.text !== undefined && typeof optsIn.text !== "string") throw new Error(`Roguelike: ${method} text must be a string`);
    return optsIn ?? {};
  }

  function dealDamage(target: string, amountIn: number, optsIn?: DealDamageOptions): DealDamageResult {
    const { type = "magic", text: line, provoke = true } = hostOptions("dealDamage", optsIn);
    if (!isDamageType(type)) throw new Error(`Roguelike: dealDamage type must be a damage type (${DAMAGE_TYPES.join(", ")}; got "${String(type)}")`);
    if (typeof provoke !== "boolean") throw new Error("Roguelike: dealDamage provoke must be true or false");
    const t = hostTarget("dealDamage", target, amountIn);
    if ("refused" in t) return { ok: false, reason: t.refused, target };
    const { cur, n, o } = t;
    let done: Omit<Extract<DealDamageResult, { ok: true }>, "ok" | "target">;
    if (o === null) {
      const { amount, resisted } = resistHit({ amount: n, type }, gearNow().resists);
      const { hp, maxHp } = party.state();
      const text = `${line ?? `You take ${amount} ${type} damage`}${resisted ? " (resisted)" : ""}`;
      const lost = Math.min(hp, amount);
      done = { amount, lost, hp: hp - lost, maxHp, dead: lost >= hp, ...(resisted ? { resisted } : {}), text };
      settle(cur, [{ kind: "damage", turn, amount, damageType: type, text, ...(resisted ? { resisted } : {}) }], null);
    } else if (o.kind === "monster") {
      const isHit = (e: SimEvent) => e.kind === "monster" && e.monster?.id === o.id;
      const evs = withText(cur.sim.damageMonster(o.id, n, turn, playerCell(cur), type, provoke), isHit, line);
      const hit = evs.find(isHit)!;
      const { amount, lost = amount, hp, dead: killed } = hit.monster!;
      done = { amount, lost, hp, maxHp: cur.sim.monsterState(o.id)!.maxHp, dead: killed, ...(hit.resisted ? { resisted: hit.resisted } : {}), text: hit.text };
      settle(cur, evs, null);
      if (current === cur && !destroyed) syncEncounter(cur, false);
    } else done = hitFurniture(cur, o, n, type, line);
    // What a death channel or a link set off may have moved the party, as after fire().
    if (!busy && current === cur && !destroyed) void flushSealPushes(cur);
    return { ok: true, target, ...done };
  }

  function heal(target: string, amountIn: number, optsIn?: HealOptions): HealResult {
    const { text = "" } = hostOptions("heal", optsIn);
    const t = hostTarget("heal", target, amountIn);
    if ("refused" in t) return { ok: false, reason: t.refused, target };
    const { cur, n, o } = t;
    const state = o === null ? party.state() : o.kind === "monster" ? cur.sim.monsterState(o.id)! : cur.sim.furnitureState(o.id)!;
    if (state.hp >= state.maxHp) return { ok: false, reason: "unhurt", target };
    const healed = Math.min(n, state.maxHp - state.hp);
    const done = { healed, hp: state.hp + healed, maxHp: state.maxHp };
    if (o === null) party.heal(n);
    else {
      cur.sim.heal(o.id, n);
      if (o.kind === "decoration") showFurniture(cur, o);
    }
    floatNumber(cur, o === null ? PARTY_SPRITE_ID : o.id, "heal", healed);
    if (text) log("info", text);
    events.emit("heal", { levelId: cur.level.id, turn, id: target, ...done, text });
    return { ok: true, target, ...done };
  }

  async function applyDamage(idIn: string, amountIn: number, typeIn?: DamageType): Promise<ApplyDamageResult> {
    if (typeof idIn !== "string" || !idIn)
      throw new Error(`Roguelike: applyDamage(id, amount) needs a furniture id string (got ${String(idIn)})`);
    if (typeof amountIn !== "number" || !Number.isFinite(amountIn) || Math.round(amountIn) < 1)
      throw new Error(`Roguelike: applyDamage(id, amount) needs an amount of 1 or more (got ${String(amountIn)})`);
    if (typeIn !== undefined && !isDamageType(typeIn))
      throw new Error(`Roguelike: applyDamage(id, amount, type) needs a damage type (${DAMAGE_TYPES.join(", ")}; got "${String(typeIn)}")`);
    const n = Math.round(amountIn);
    const type = typeIn ?? gearNow().damageType;
    const cur = current;
    if (!cur) return { ok: false, reason: "busy" };
    const o = pieceOf(cur, idIn);
    // A falling block's piece that is no longer there (forgotten: gone with no debris, cleared, or
    // removed by a debugger) reads as destroyed: no turn passes. Ids it never dropped still throw.
    if (!o && isForgottenPiece(cur, idIn)) return { ok: false, reason: "destroyed", id: idIn };
    if (!o || o.kind !== "decoration") throw new Error(`Roguelike: applyDamage(id) found no furniture "${idIn}" on this level`);
    if (!isDestructible(o)) throw new Error(`Roguelike: applyDamage(id) furniture "${idIn}" isn't destructible (tick Destructible)`);
    if (paused || !canTask()) return { ok: false, reason: "busy" };
    if (cur.sim.furnitureState(o.id)?.destroyed) return { ok: false, reason: "destroyed", id: o.id };
    if (!leaveRest()) return { ok: false, reason: "busy" };
    return runTask(cur, async (): Promise<ApplyDamageResult> => {
      const { hp, maxHp, dead: wasDestroyed, text } = hitFurniture(cur, o, n, type);
      if (!dead && current === cur && !destroyed) await passTurn(cur);
      return { ok: true, id: o.id, hp, maxHp, destroyed: wasDestroyed, text };
    }, (r) => r.ok);
  }

  async function useFromPack(uidIn: string): Promise<UseResult> {
    const uid = requireUid(uidIn, "useItem");
    const e = pack.get(uid);
    if (!e) return { ok: false, reason: "missing" };
    const cur = current;
    if (!cur || !canTask()) return { ok: false, reason: "busy" };
    const slot = equipSlotOf(e.kind, e.defId === null ? undefined : itemById.get(e.defId)?.gear);
    if (slot) return toggleGear(cur, e, slot);
    const effect = itemUseEffect(e, itemUseOf(e, itemById), party.state());
    if (!effect.ok) return effect;
    if (!leaveRest()) return { ok: false, reason: "busy" };
    return runTask(cur, async (): Promise<UseResult> => {
      const gained = effect.heal ? party.heal(effect.heal) : 0;
      if (gained > 0) floatNumber(cur, PARTY_SPRITE_ID, "heal", gained);
      checkDeath();
      const before = pack.entries();
      const emptyDef = effect.empty === undefined ? undefined : itemById.get(effect.empty);
      // The used-up bottle stays in the same slot; no catalogue item for it (or a coin entry) = nothing is left.
      const swapped = emptyDef ? pack.replace(uid, itemFromDef(emptyDef, `${uid}_empty`, rng, depthFor(cur.level.id))) : null;
      if (!swapped) pack.remove(uid);
      log("info", effect.text);
      emitInventory("use", before);
      const found = effect.detectMagic ? runDetectMagic(cur, DETECT_MAGIC_RADIUS, uid).found : undefined;
      if (!dead && current === cur && !destroyed) await passTurn(cur);
      return { ok: true, text: effect.text, ...(found ? { found } : {}) };
    }, () => true);
  }

  /** Mark `uid` as the item in use in its slot, taking off the one there. */
  function equipOnly(uid: string, slot: "weapon" | "worn"): void {
    for (const k of pack.entries()) {
      if (k.equipped && k.defId !== null && equipSlotOf(k.kind, itemById.get(k.defId)?.gear) === slot) pack.setEquipped(k.uid, false);
    }
    pack.setEquipped(uid, true);
  }

  /** Put a weapon or worn item in use (taking off the one in its slot), or take it off. Passes a turn. */
  function toggleGear(cur: Current, e: InventoryEntry, slot: "weapon" | "worn"): Promise<UseResult> {
    if (!leaveRest()) return Promise.resolve({ ok: false, reason: "busy" });
    return runTask(cur, async (): Promise<UseResult> => {
      const before = pack.entries();
      const on = !e.equipped;
      if (on) equipOnly(e.uid, slot);
      else pack.setEquipped(e.uid, false);
      const verb = slot === "weapon" ? (on ? "wield" : "put away") : on ? "put on" : "take off";
      const text = `You ${verb} the ${e.baseName ?? e.name}.`;
      log("info", text);
      emitInventory("equip", before);
      if (!dead && current === cur && !destroyed) await passTurn(cur);
      return { ok: true, text, equipped: on };
    }, () => true);
  }

  /**
   * Detect magic from the party's cell (see detectMagic()): every cell within `radius` in line of
   * sight is reached. Applies the finds, logs "You sense no magic nearby." when there are none and
   * fires "magicdetected" (`itemUid`: used from that pack item). Passes no turn.
   */
  function runDetectMagic(cur: Current, radius: number, itemUid?: string): { found: MagicFound[]; text: string } {
    const p = playerCell(cur);
    const w = cur.level.width;
    const reach = new Set<number>();
    visibleWithin(p, radius, sightBlocked(cur), (x, z) => {
      if (x >= 0 && z >= 0 && x < w && z < cur.level.height) reach.add(z * w + x);
    });
    const evs = cur.sim.detectMagic((x, z) => reach.has(z * w + x), turn, p);
    const found: MagicFound[] = [];
    for (const ev of evs) {
      const id = ev.illusion?.id ?? ev.detected?.id;
      const o = id === undefined ? undefined : cur.level.objects.find((k) => k.id === id);
      if (!o) continue;
      const kind: MagicFound["kind"] = ev.illusion ? "wall" : ev.disarmed ? "illusion" : "trap";
      found.push({ id: o.id, kind, trapType: o.trapType ?? "", name: objectLabel(o), x: o.x, z: o.z });
    }
    apply(cur, evs);
    minimapDirty = true;
    let text = evs[evs.length - 1]?.text ?? NO_MAGIC_TEXT;
    if (!found.length) {
      text = NO_MAGIC_TEXT;
      log("info", text);
    }
    events.emit("magicdetected", { levelId: cur.level.id, turn, found, text, source: itemUid === undefined ? "method" : "item", ...(itemUid === undefined ? {} : { itemUid }) });
    return { found, text };
  }

  async function detectMagic(optsIn?: DetectMagicOptions): Promise<DetectMagicResult> {
    if (optsIn !== undefined && (optsIn === null || typeof optsIn !== "object" || Array.isArray(optsIn)))
      throw new Error("Roguelike: detectMagic(opts) needs opts to be an object like { radius: 4 }");
    const r = optsIn?.radius;
    if (r !== undefined && (typeof r !== "number" || !Number.isInteger(r) || r < 0 || r > MAX_DETECT_MAGIC_RADIUS))
      throw new Error(`Roguelike: detectMagic({ radius }) needs a whole number 0-${MAX_DETECT_MAGIC_RADIUS} (got ${String(r)})`);
    const radius = r ?? DETECT_MAGIC_RADIUS;
    const cur = current;
    if (!cur || paused || !canTask()) return { ok: false, reason: "busy" };
    if (!leaveRest()) return { ok: false, reason: "busy" };
    return runTask(cur, async (): Promise<DetectMagicResult> => {
      const { found, text } = runDetectMagic(cur, radius);
      if (!dead && current === cur && !destroyed) await passTurn(cur);
      return { ok: true, found, text };
    }, () => true);
  }

  async function throwFromPack(uidIn: string): Promise<ThrowResult> {
    const uid = requireUid(uidIn, "throwItem");
    const e = pack.get(uid);
    if (!e) return { ok: false, reason: "missing" };
    const effect = itemThrowEffect(e, itemThrownOf(e, itemById));
    if (!effect.ok) return effect;
    const cur = current;
    if (!cur || !canTask()) return { ok: false, reason: "busy" };
    const p = playerCell(cur);
    const dir = facingStep(cur);
    const cell = { x: p.x + dir.x, z: p.z + dir.z };
    const target = cur.sim.monsterAt(cell);
    if (!target) return { ok: false, reason: "noTarget" };
    if (effect.effect === "charm" && cur.sim.monsterState(target)?.charmed) return { ok: false, reason: "alreadyCharmed" };
    if (!leaveRest()) return { ok: false, reason: "busy" };
    return runTask(cur, async (): Promise<ThrowResult> => {
      const before = pack.entries();
      pack.remove(uid);
      const item = bareItem(e);
      log("info", effect.text);
      emitInventory("throw", before);
      const evs = cur.sim.throwAt(target, effect.effect, turn, p);
      const hit = effect.effect === "poison" ? evs.find((ev) => ev.monster?.id === target)?.monster : undefined;
      settle(cur, evs, null);
      // The empty bottle lands in the monster's cell, on the half towards the party (dead or alive).
      const emptyId = itemUseOf(e, itemById)?.empty;
      const emptyDef = emptyId === undefined ? undefined : itemById.get(emptyId);
      let empty: FloorItem | null = null;
      const from = { x: p.x + 0.5, z: p.z + 0.5 };
      if (current === cur && !destroyed) {
        if (emptyDef) {
          const bottle = itemFromDef(emptyDef, `${uid}_empty`, rng, depthFor(cur.level.id));
          empty = cur.sim.dropItems([bottle], cell, { x: -dir.x, z: -dir.z })[0] ?? null;
          if (empty) {
            cur.live.addItems([empty], { tossFrom: from });
            events.emit("floor", { levelId: cur.level.id, turn, added: [empty], removed: [] });
          }
        } else {
          // Nothing is left: the potion's own arc is shown, then it's gone (cosmetic only, never in the sim).
          const ghost = `${uid}_thrown`;
          cur.live.addItems([{ item: { ...item, uid: ghost }, x: cell.x + 0.5 - dir.x * 0.25, z: cell.z + 0.5 - dir.z * 0.25 }], { tossFrom: from });
          setTimeout(() => { if (current === cur && !destroyed) cur.live.removeItems([ghost]); }, TOSS_MS);
        }
        syncEncounter(cur, false);
      }
      events.emit("potionthrown", {
        levelId: cur.level.id, turn, uid, item, target, effect: effect.effect, x: cell.x, z: cell.z,
        ...(hit ? { amount: hit.amount, hp: hit.hp, dead: hit.dead } : {}), empty, text: effect.text,
      });
      if (!dead && current === cur && !destroyed) await passTurn(cur);
      return { ok: true, text: effect.text, target, effect: effect.effect, empty };
    }, () => true);
  }

  /** The cells within `range` of `from` in sight of it, without walls, closed doors and what else blocks sight. */
  function openCellsWithin(cur: Current, from: CellRef, range: number): CellRef[] {
    const blocked = sightBlocked(cur);
    const cells = new Map<number, CellRef>();
    visibleWithin(from, range, blocked, (x, z) => { if (!blocked(x, z)) cells.set(z * cur.level.width + x, { x, z }); });
    return [...cells.values()];
  }

  function requireCell(cell: unknown, method: string): CellRef {
    const c = cell as Partial<CellRef> | null;
    if (!c || typeof c !== "object" || !Number.isInteger(c.x) || !Number.isInteger(c.z)) throw new Error(`Roguelike: ${method} needs a cell like { x: 3, z: 5 }`);
    return { x: c.x!, z: c.z! };
  }

  function spellCells(uidIn: string, atIn?: CellRef): CellRef[] {
    const e = pack.get(requireUid(uidIn, "spellCells"));
    const at = atIn === undefined ? undefined : requireCell(atIn, "spellCells at");
    const spell = e && itemSpellOf(e, itemById);
    if (!current || !spell || !spellNeedsTarget(spell.effect)) return [];
    const reach = openCellsWithin(current, playerCell(current), spellRange(spell));
    if (!at) return reach;
    return reach.some((c) => c.x === at.x && c.z === at.z) ? openCellsWithin(current, at, spell.radius ?? 0) : [];
  }

  /** The monsters a spell could go at now, the one it picks by itself first (see spellTargets()). */
  function spellTargetsOf(cur: Current, spell: ItemSpell): SpellTarget[] {
    if (!spellNeedsTarget(spell.effect)) return [];
    const p = playerCell(cur);
    const w = cur.level.width;
    const reach = new Set(openCellsWithin(cur, p, spellRange(spell)).map((c) => c.z * w + c.x));
    const list: { t: SpellTarget; rank: number; far: number }[] = [];
    for (const o of cur.level.objects) {
      const ms = o.kind === "monster" ? cur.sim.monsterState(o.id) : undefined;
      if (!ms || ms.dead || ms.dormant || !reach.has(ms.z * w + ms.x)) continue;
      list.push({
        t: { id: o.id, name: monsterNameOf(o), x: ms.x, z: ms.z, hostile: ms.hostile },
        rank: ms.engaged ? 0 : ms.hostile ? 1 : ms.charmed ? 3 : 2,
        far: Math.hypot(ms.x - p.x, ms.z - p.z),
      });
    }
    return list.sort((a, b) => a.rank - b.rank || a.far - b.far).map((k) => k.t);
  }

  function spellTargets(uidIn: string): SpellTarget[] {
    const e = pack.get(requireUid(uidIn, "spellTargets"));
    const spell = e && itemSpellOf(e, itemById);
    return current && spell ? spellTargetsOf(current, spell) : [];
  }

  async function castFromPack(uidIn: string, optsIn?: { target?: string; at?: CellRef }): Promise<CastResult> {
    const uid = requireUid(uidIn, "castItem");
    if (optsIn !== undefined && (optsIn === null || typeof optsIn !== "object" || Array.isArray(optsIn)))
      throw new Error('Roguelike: castItem(uid, opts) needs opts to be an object like { target: "monster id" }');
    const want = optsIn?.target;
    if (want !== undefined && (typeof want !== "string" || !want)) throw new Error("Roguelike: castItem target must be a monster's id");
    const at = optsIn?.at === undefined ? undefined : requireCell(optsIn.at, "castItem at");
    if (at && want !== undefined) throw new Error("Roguelike: castItem takes a target or a cell to cast at, not both");
    const e = pack.get(uid);
    if (!e) return { ok: false, reason: "missing" };
    const spell = itemSpellOf(e, itemById);
    if (!spell) return { ok: false, reason: "notCastable" };
    const charges = chargesLeft(e, spell) - 1;
    if (charges < 0) return { ok: false, reason: "noCharges" };
    const cur = current;
    if (!cur || paused || !canTask()) return { ok: false, reason: "busy" };
    const p = playerCell(cur);
    let target: SpellTarget | undefined;
    if (spellNeedsTarget(spell.effect)) {
      const list = spellTargetsOf(cur, spell);
      const charmed = (id: string) => !!cur.sim.monsterState(id)?.charmed;
      if (want !== undefined) target = list.find((t) => t.id === want);
      else if (at) {
        if (!spellCells(uid, at).length) return { ok: false, reason: "noTarget" };
        target = list.find((t) => t.x === at.x && t.z === at.z);
      }
      else if (spell.effect === "charm") target = list.find((t) => !charmed(t.id)) ?? list[0];
      else {
        // Never at a peaceful one by itself, unless the party faces it.
        const dir = facingStep(cur);
        target = list.find((t) => t.hostile) ?? list.find((t) => t.x === p.x + dir.x && t.z === p.z + dir.z);
      }
      if (!target && !at) return { ok: false, reason: "noTarget" };
      if (target && spell.effect === "charm" && charmed(target.id)) return { ok: false, reason: "alreadyCharmed" };
    }
    if (spell.effect === "heal") {
      const { hp, maxHp } = party.state();
      if (hp >= maxHp) return { ok: false, reason: "unhurt" };
    }
    if (!leaveRest()) return { ok: false, reason: "busy" };
    return runTask(cur, async (): Promise<CastResult> => {
      const before = pack.entries();
      const item = bareItem(e);
      if (charges > 0 || e.kind !== "consumable") pack.setCharges(uid, charges);
      else {
        const emptyId = itemUseOf(e, itemById)?.empty;
        const emptyDef = emptyId === undefined ? undefined : itemById.get(emptyId);
        if (!emptyDef || !pack.replace(uid, itemFromDef(emptyDef, `${uid}_empty`, rng, depthFor(cur.level.id)))) pack.remove(uid);
      }
      const text = castText(spell, e.baseName ?? e.name);
      log("info", text);
      emitInventory("cast", before);
      const done: SpellResult = { effect: spell.effect, text, charges };
      const centre = !spellNeedsTarget(spell.effect) ? undefined : (target ?? at);
      if (centre) {
        const cells: CellRef[] = [];
        visibleWithin(centre, spell.radius ?? 0, sightBlocked(cur), (x, z) => { cells.push({ x, z }); });
        const evs = cur.sim.castAt(target?.id ?? { x: centre.x, z: centre.z }, spell, cells, turn, p);
        if (target) done.target = target.id;
        done.hits = evs.flatMap((ev): SpellHit[] => {
          if (ev.monster && ev.sourceId === ev.monster.id) return [{ id: ev.monster.id, amount: ev.monster.amount, hp: ev.monster.hp, dead: ev.monster.dead }];
          return ev.charm ? [{ id: ev.charm.id, amount: 0, hp: cur.sim.monsterState(ev.charm.id)?.hp ?? 0, dead: false }] : [];
        });
        settle(cur, evs, null);
        syncEncounter(cur, false);
      } else if (spell.effect === "heal") {
        done.healed = party.heal(Math.max(1, rollDice(spellDice(spell), rng)));
        if (done.healed > 0) floatNumber(cur, PARTY_SPRITE_ID, "heal", done.healed);
      } else done.found = runDetectMagic(cur, spell.radius ?? DETECT_MAGIC_RADIUS, uid).found;
      events.emit("spellcast", { levelId: cur.level.id, turn, uid, item, name: spell.name ?? "", x: centre?.x ?? p.x, z: centre?.z ?? p.z, ...done });
      if (!dead && current === cur && !destroyed) await passTurn(cur);
      return { ok: true, ...done };
    }, () => true);
  }

  function giveItem(itemId: string, optsIn?: { equip?: boolean }): InventoryEntry | null {
    const def = typeof itemId === "string" ? itemById.get(itemId) : undefined;
    if (!def) throw new Error(`Roguelike: giveItem(id) found no item "${String(itemId)}" in the catalogue`);
    const cur = current;
    if (!cur || destroyed) throw new Error("Roguelike: no level loaded");
    // The turn keeps uids apart from those of an earlier session's checkpoint, the count within the turn.
    const taken = new Set([...pack.entries().map((k) => k.uid), ...floorOf(cur).map((f) => f.item.uid)]);
    let uid: string;
    do uid = `given_${turn}_${++givenSeq}`; while (taken.has(uid));
    const before = pack.entries();
    const added = pack.add(itemFromDef(def, uid, rng, depthFor(cur.level.id))).added[0];
    if (!added) return null;
    const slot = equipSlotOf(def.kind, def.gear);
    if (optsIn?.equip === true && slot) equipOnly(uid, slot);
    emitInventory("give", before);
    return pack.get(uid) ?? null;
  }

  function checkAmount(amount: unknown, method: string): void {
    if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 1)
      throw new Error(`Roguelike: ${method} amount must be a whole number of at least 1 (got ${String(amount)})`);
  }

  function giveCoins(amount: number): number {
    checkAmount(amount, "giveCoins");
    if (!current || destroyed) throw new Error("Roguelike: no level loaded");
    const before = pack.entries();
    const { leftover } = pack.add({ uid: "", defId: null, ...coinFields(amount, coinLook), slots: 1 });
    emitInventory("give", before);
    return amount - leftover;
  }

  function takeItem(uidIn: string, amount?: number): ItemFound | null {
    const uid = requireUid(uidIn, "takeItem");
    if (amount !== undefined) checkAmount(amount, "takeItem");
    const e = pack.get(uid);
    if (!e || destroyed) return null;
    if (e.kind === "coins" && amount !== undefined && amount > gpOf(e)) return null;
    const before = pack.entries();
    let taken: ItemFound;
    if (e.kind === "coins") taken = pack.takeCoins(uid, amount)!.pile;
    else {
      pack.remove(uid);
      taken = bareItem(e);
    }
    emitInventory("take", before);
    return taken;
  }

  function setCharges(uidIn: string, chargesIn?: number): InventoryEntry | null {
    const uid = requireUid(uidIn, "setCharges");
    if (chargesIn !== undefined && (!Number.isInteger(chargesIn) || chargesIn < 0 || chargesIn > MAX_SPELL_CHARGES))
      throw new Error(`Roguelike: setCharges charges must be a whole number 0-${MAX_SPELL_CHARGES} (got ${String(chargesIn)})`);
    const e = pack.get(uid);
    const spell = e && itemSpellOf(e, itemById);
    if (!spell || destroyed) return null;
    const before = pack.entries();
    const after = pack.setCharges(uid, chargesIn ?? fullCharges(spell));
    emitInventory("charges", before);
    return after;
  }

  async function dropFromPack(uidIn: string, amount?: number): Promise<DropResult> {
    const uid = requireUid(uidIn, "dropItem");
    if (amount !== undefined) checkAmount(amount, "dropItem");
    const e = pack.get(uid);
    if (!e) return "missing";
    if (e.kind === "key") return "key";
    const cur = current;
    if (!cur || !canTask()) return "busy";
    if (!leaveRest()) return "busy";
    return runTask(cur, async (): Promise<DropResult> => {
      const before = pack.entries();
      let pile: ItemFound;
      if (e.kind === "coins") pile = pack.takeCoins(uid, amount)!.pile;
      else {
        pack.remove(uid);
        pile = bareItem(e);
      }
      const p = playerCell(cur);
      const placed = cur.sim.dropItems([pile], p, facingStep(cur));
      cur.live.addItems(placed, { tossFrom: { x: p.x + 0.5, z: p.z + 0.5 } });
      log("info", `You drop ${pile.name}`);
      events.emit("floor", { levelId: cur.level.id, turn, added: placed, removed: [] });
      emitInventory("drop", before);
      await passTurn(cur);
      return "ok";
    }, () => true);
  }

  /** How long a pressed wall button shows its pressed sprite. */
  const BUTTON_PRESS_MS = 400;

  /** A lever shows its on/off sprite; a wall button its pressed sprite, briefly. */
  function showTriggerLook(cur: Current, id: string) {
    const o = cur.level.objects.find((k) => k.id === id);
    if (o?.trapType === "lever") cur.live.setObjectSprite(id, spriteForObject(o, !!cur.sim.stateOf(id)?.on));
    else if (o?.trapType === "wallButton") {
      cur.live.setObjectSprite(id, spriteForObject(o, true));
      setTimeout(() => { if (current === cur && !destroyed) cur.live.setObjectSprite(id, spriteForObject(o, false)); }, BUTTON_PRESS_MS);
    }
  }

  /**
   * Show a blade trap's animation frame (0 recessed, 1 one-third out, 2 fully out). `flipped` draws
   * the frame's baked horizontal mirror (`<name>~flipX`), used for the retracting 1/3 frame; a
   * sprite with no mirror in the atlas is drawn unflipped.
   */
  function showBladeFrame(cur: Current, id: string, frame: 0 | 1 | 2, flipped = false, spinning?: boolean) {
    const o = cur.level.objects.find((k) => k.id === id);
    if (!o || cur.sim.stateOf(id)?.broken) return;
    // The serrated disc has one out look (half way, spinning or stopped); the spin is real-time sprite turning.
    const disc = o.trapType === "serratedDisc";
    cur.live.spinObject(id, false);
    const look = spriteForObject(o, undefined, disc && frame ? 2 : frame);
    const tile = look === null ? null : bladeTile(o, look); // null: this frame is set to "no sprite"
    const mirrored = (tile ?? "") + FLIP_SUFFIX;
    // A sliding blade (disc, spikes) isn't mirrored on the way back: it glides along its Slide
    // direction, keeping its extended look until it's back in, then draws nothing (its untriggered
    // look is the slot decal on the surface it came out of).
    if (slidesOut(o.trapType)) {
      if (frame === 0) cur.live.slideObject(id, 0, BLANK_SPRITE);
      else {
        cur.live.setObjectSprite(id, tile);
        cur.live.slideObject(id, disc ? DISC_OUT : slideOut(frame));
        if (disc && spinning) cur.live.spinObject(id, true);
      }
      return;
    }
    // Back at rest the axe draws nothing: its untriggered look is the slot decal on its anchor.
    if (frame === 0) { cur.live.setObjectSprite(id, BLANK_SPRITE); return; }
    cur.live.setObjectSprite(id, tile !== null && flipped && opts.atlas.packed.getByName(mirrored) ? mirrored : tile);
  }

  /** A blade's sprite turned by its Rotate setting (spike traps), when the atlas has that copy. */
  function bladeTile(o: PlacedObject, tile: string): string {
    return rotatedSprite(tile, spriteRotationOf(o), (n) => !!opts.atlas.packed.getByName(n));
  }

  /**
   * A broken blade: stop its swing and show the broken sprite. Blank: a sliding blade shows its
   * extended look (it's jammed partway out), the axe nothing (just its slot decal).
   */
  function showBrokenBlade(cur: Current, id: string) {
    const o = cur.level.objects.find((k) => k.id === id);
    if (!o) return;
    cur.blades.cancel(id);
    cur.live.spinObject(id, false);
    const named = (typeof o.props.brokenSprite === "string" && o.props.brokenSprite !== "") || o.props.brokenSprite === null;
    const tile = named ? spriteForObject(o, undefined, undefined, { broken: true }) : slidesOut(o.trapType) ? spriteForObject(o, undefined, 2) : BLANK_SPRITE;
    cur.live.setObjectSprite(id, tile === null || tile === BLANK_SPRITE ? tile : bladeTile(o, tile));
    // A broken disc stays jammed a third of the way out, where it can be seen.
    if (slidesOut(o.trapType)) cur.live.slideObject(id, JAMMED_OUT);
  }

  /** A hidden trap was seen (spotted or set off): draw it and report it. Its log line comes with its event. */
  function onDetected(cur: Current, d: NonNullable<SimEvent["detected"]>) {
    cur.live.revealObject(d.id);
    minimapDirty = true;
    const o = cur.level.objects.find((k) => k.id === d.id);
    events.emit("trapdetected", { levelId: cur.level.id, turn, ...d, name: o ? objectLabel(o) : d.trapType });
  }

  /**
   * Detection: the party entered a cell or turned in place. Rolls for the hidden traps now in
   * front of it (see Simulator.look). Not called for waits, interacts or rebuilds.
   */
  function look(cur: Current) {
    const { player } = cur.live.game;
    const evs = cur.sim.look({ turn, player: { x: player.x, z: player.z }, facing: yawToFacing(player.facing) });
    if (evs.length) apply(cur, evs);
  }

  /** Apply simulator events to the world and report them; returns where a teleport wants to go. */
  function apply(cur: Current, evs: SimEvent[]): Destination | null {
    const at = { levelId: cur.level.id, turn };
    let dest: Destination | null = null;
    for (const ev of evs) {
      // Monster footsteps and engagement would drown the log; hosts get "monstermove"/"monsterengage" instead.
      // Rolling furniture is logged only when it comes to rest ("furnituremove" has every cell).
      if (ev.kind !== "move" && ev.kind !== "engage" && !(ev.roll && !ev.roll.stopped)) log(ev.kind, ev.text);
      events.emit("sim", { ...at, event: ev });
      if (ev.detected) onDetected(cur, ev.detected);
      if (ev.move) {
        const { id, from, to } = ev.move;
        cur.live.moveBlocker(id, from, to.x, to.z);
        events.emit(cur.sim.npcState(id) ? "npcmove" : "monstermove", { ...at, id, x: to.x, z: to.z, fromX: from.x, fromZ: from.z });
      }
      if (ev.roll) {
        const { id, from, to, energy, stopped, push } = ev.roll;
        if (!stopped) {
          cur.live.rollObject(id, to.x, to.z);
          minimapDirty = true;
          if (push) { (cur.rollPushes ??= []).push(id); pushParty(cur, push); }
        }
        const piece = sealPieceFor(cur.level, id);
        events.emit("furnituremove", {
          ...at, id, name: piece ? furnitureNameOf(piece) : "furniture", sourceId: ev.sourceId ?? "", x: to.x, z: to.z, fromX: from.x, fromZ: from.z,
          cause: "roll", energy, stopped: stopped ?? null, text: ev.text,
        });
      }
      if (ev.kind === "alert" && ev.sourceId) {
        const ms = cur.sim.monsterState(ev.sourceId);
        events.emit("monsteralert", { ...at, id: ev.sourceId, x: ms?.x ?? 0, z: ms?.z ?? 0, text: ev.text });
      }
      if (ev.engage) events.emit("monsterengage", { ...at, id: ev.engage.id, engaged: ev.engage.engaged, text: ev.text });
      if (ev.released) {
        const r = ev.released;
        const o = cur.level.objects.find((k) => k.id === r.id);
        if (o) {
          // Absent: drawn and blocking from now on. Inert: re-added as placed, so its idle sway comes back.
          cur.live.addObject({ ...o, x: r.x, z: r.z });
          minimapDirty = true;
          events.emit("monsterreleased", {
            ...at, id: r.id, name: monsterNameOf(o), x: r.x, z: r.z, ...(ev.sourceId ? { sourceId: ev.sourceId } : {}), from: r.from, text: ev.text,
          });
        }
      }
      if (ev.combat) events.emit("combat", { ...at, ...ev.combat, text: ev.text });
      // Floating numbers, one per swing: a miss is its own "combat" event (shown here); a hit also
      // carries `combat` but arrives as a "monster" or "damage" event, which show the amount below.
      if (ev.kind === "combat" && ev.combat && !ev.combat.hit) floatNumber(cur, ev.combat.by === "party" ? ev.combat.target : PARTY_SPRITE_ID, "miss");
      // Every monster attack swing gets a lunge-and-back, hit or miss (section 8); a party swing
      // doesn't (ev.combat.by === "party" on those). This is session-internal, no new runtime API,
      // the same way trapFx is driven off sim events; it also announces the swing with "monsterattack".
      if (ev.combat?.by === "monster") {
        monsterSwings++;
        const attacker = ev.combat.attacker;
        const played = ev.combat.ranged ? cur.live.lungeAttack(attacker, undefined, { still: true }) : cur.live.lungeAttack(attacker);
        const ms = cur.sim.monsterState(attacker);
        events.emit("monsterattack", { ...at, id: attacker, x: ms?.x ?? 0, z: ms?.z ?? 0, attackSprite: played ?? null, text: ev.text });
      }
      if (ev.cast) {
        const { id, healed } = ev.cast;
        const ms = cur.sim.monsterState(id);
        if (ev.cast.phase === "cast") cur.live.lungeAttack(id, undefined, { still: true });
        if (healed) floatNumber(cur, id, "heal", healed);
        events.emit("monstercast", { ...at, ...ev.cast, x: ms?.x ?? 0, z: ms?.z ?? 0, text: ev.text });
      }
      if (ev.door) applyDoor(cur, ev.door.id, ev.door.op, "link");
      if (ev.fxStop) cur.fx.stop(ev.fxStop);
      // A blade going off starts its three-frame animation this turn (the axe's hit or miss
      // follows a turn later, on its fully extended frame, and mustn't restart the swing).
      if (ev.bladeSwing) {
        const o = cur.level.objects.find((k) => k.id === ev.bladeSwing!.id);
        if (o && isBladeTrap(o)) {
          // A hidden blade is seen once it swings (and stays seen).
          cur.live.revealObject(o.id);
          const spinTurns = o.trapType === "serratedDisc" ? ev.bladeSwing.spinTurns : undefined;
          const first = cur.blades.fire(o.id, turn, spinTurns);
          showBladeFrame(cur, o.id, first.frame, first.flipped, first.spinning);
        }
      }
      if (ev.broken) {
        cur.live.revealObject(ev.broken.id); // it came out and jammed: no longer hidden
        showBrokenBlade(cur, ev.broken.id);
      }
      if (ev.fx) cur.fx.play(ev.fx, ev.sourceId, turn);
      if (ev.seal?.active && ev.seal.push) {
        // The party is moved aside first; the piece appears once that move finishes (see flushSealPushes).
        (cur.sealPushes ??= new Map()).set(ev.seal.id, ev.seal.push);
        pushParty(cur, ev.seal.push);
      }
      if (ev.seal?.cleared) {
        // Pieces the sim forgot as this one dropped (debris under it, or gone ones): off the level for good.
        for (const id of ev.seal.cleared) {
          // A destroyed piece still playing its death effect: it ends now (drops out, reported interrupted).
          if (cur.dying?.has(id)) {
            cur.live.cancelDeath(id);
            finishFurnitureDeath(cur, id, true);
          }
          cur.live.removeObject(id);
          cur.sealed?.delete(id);
          cur.pos.delete(id); // (also the checkpoint's `moved` for this level)
        }
        minimapDirty = true;
      }
      if (ev.illusion) {
        const o = cur.level.objects.find((k) => k.id === ev.illusion!.id);
        if (o) showIllusion(cur, o);
      }
      if (ev.light) {
        refreshLights(cur);
        const o = cur.level.objects.find((k) => k.id === ev.light!.id);
        if (o && isPlacedLight(o)) cur.live.setObjectSprite(o.id, spriteForObject(o, ev.light.on));
        if (o) events.emit("light", { ...at, id: o.id, name: lightName(o), ...furnitureCell(cur, o), on: ev.light.on, by: ev.light.by, text: ev.text });
      }
      if (ev.gas && ev.sourceId) puffGas(cur, ev.gas, ev.sourceId);
      if (ev.kind === "token" && ev.token) tokens.apply(ev.token.key, ev.token.op, ev.token.value, ev.sourceId);
      if (ev.kind === "broadcast") {
        events.emit("broadcast", { ...at, channel: ev.channel ?? "", message: ev.message, sound: ev.sound, sourceId: ev.sourceId, text: ev.text });
        if (ev.sound && opts.playSound) {
          const sound = ev.sound;
          void Promise.resolve(opts.playSound(sound)).then((ok) => { if (ok === false) log("info", `Sound "${sound}" couldn't be played`); });
        }
      }
      if (ev.ending && ev.sourceId && !dead) events.emit("ending", { ...at, id: ev.sourceId, ...ev.ending, text: ev.text });
      if (ev.kind === "message") events.emit("message", { ...at, text: ev.text, sourceId: ev.sourceId });
      if (ev.kind === "trigger" && ev.sourceId) showTriggerLook(cur, ev.sourceId);
      if (ev.loot) {
        events.emit("loot", { ...at, ...ev.loot, sourceId: ev.sourceId, text: ev.text });
        const o = cur.level.objects.find((k) => k.id === ev.loot!.id);
        if (o && ev.loot.firstOpen) cur.live.setObjectSprite(o.id, spriteForObject(o, true));
        if (o && ev.loot.spilled.length) {
          // They arc out of the container's middle and land in front of it.
          cur.live.addItems(ev.loot.spilled, { tossFrom: { x: o.x + 0.5, z: o.z + 0.5 } });
          events.emit("floor", { ...at, added: ev.loot.spilled, removed: [] });
        }
      }
      if (ev.furniture) {
        const f = ev.furniture;
        // Before the piece is redrawn as debris or removed: a destroyed one still shows its number.
        floatNumber(cur, f.id, f.amount > 0 ? "damage" : "zero", f.amount);
        // A piece destroyed and then forgotten within the same step (its block dropped again) is still
        // reported: drops and furnituredestroyed go out, and the fall's seal.cleared takes it off.
        const o = pieceOf(cur, f.id) ?? (f.destroyed && isForgottenPiece(cur, f.id) ? sealPieceFor(cur.level, f.id) : undefined);
        // A monster smashing furniture in its way lunges at it (no "monsterattack": that's for blows at the party).
        if (o && ev.sourceId && cur.sim.monsterState(ev.sourceId)) cur.live.lungeAttack(ev.sourceId, furnitureCell(cur, o));
        if (o) {
          if (f.destroyed && givesLight(o)) refreshLights(cur); // it goes out
          // Placed furniture and falling blocks' pieces alike: a hit redraws its HP look; destroyed,
          // the event, then its death effect or debris (or gone) and drops (see destroyFurniture).
          if (f.destroyed) destroyFurniture(cur, o, f, ev.sourceId, ev.text, ev.damageType ?? "magic");
          else showFurniture(cur, o);
        }
      }
      if (ev.monster) {
        const died = ev.monster.dropped ? cur.sim.monsterState(ev.monster.id) : undefined;
        if (died) tossDrops(cur, died, ev.monster.dropped!);
        events.emit("monster", { ...at, ...ev.monster, damageType: ev.damageType, sourceId: ev.sourceId, text: ev.text, ...(ev.resisted ? { resisted: ev.resisted } : {}) });
        // Before the death starts: an instant death removes the placement the number floats over.
        // The HP it actually lost, like the party's number (a save-or-die or an overkill shows what it had left).
        const lostHp = ev.monster.lost ?? ev.monster.amount;
        floatNumber(cur, ev.monster.id, lostHp > 0 ? "damage" : "zero", lostHp);
        if (ev.monster.dead) startDeath(cur, ev.monster.id);
      }
      if (ev.kind === "damage") {
        // The whole amount comes off the one pool (all of it on a failed save-or-die).
        const hit = party.damage(ev.amount ?? 0, { lethal: !!ev.lethal });
        const lost = hit.amount;
        events.emit("damage", {
          ...at, amount: ev.amount ?? 0, damageType: ev.damageType ?? "magic", lethal: !!ev.lethal,
          lost, hp: hit.hp, maxHp: hit.maxHp, sourceId: ev.sourceId, text: ev.text,
          ...(ev.resisted ? { resisted: ev.resisted } : {}),
        });
        // The party sprite blinks when it actually lost HP (not if a "damage" handler moved the game on).
        if (current === cur && lost > 0) cur.live.flashParty();
        // One number for the party: the HP actually lost (0 when it lost none).
        floatNumber(cur, PARTY_SPRITE_ID, lost > 0 ? "damage" : "zero", lost);
        checkDeath(ev.sourceId);
        // A pit: after its damage (and log line) the party drops to the level below, if it survived
        // and the cell there is open. A teleport this turn wins; facing is kept.
        if (ev.fall && !dead && !dest) {
          const { x, z } = cur.live.game.player;
          const levels = levelOrder.map((id) => opts.levels(id)).filter((l): l is Level => !!l);
          const t = fallTarget(levels, cur.level.id, { x, z });
          if (t) dest = { d: { levelId: t.level.id, x: t.x, z: t.z }, why: "You fall through the floor", reason: "fall" };
        }
      }
      if (ev.kind === "teleport" && ev.destination) dest = { d: ev.destination, why: "Teleported", reason: "teleport", facing: ev.facing };
    }
    syncSnapped(cur);
    syncPlateTints(cur);
    syncSealed(cur);
    return dest;
  }

  /**
   * Draw an illusory wall's look (traps/illusion's illusionLook, from its simulator state) on the
   * live level, from live object positions. A monster on the cell keeps it blocked; with the party on
   * it a solid wall or barrier blocks only once the party leaves (syncParty).
   */
  function showIllusion(cur: Current, o: PlacedObject) {
    const look = illusionLook(o, cur.sim.stateOf(o.id));
    const p = playerCell(cur);
    const party = p.x === o.x && p.z === o.z;
    const occupant = party ? "party" : cur.sim.occupantAt({ x: o.x, z: o.z }) ? "monster" : undefined;
    (cur.pendingWalls ??= new Set())[party && look !== "open" ? "add" : "delete"](o.id);
    cur.live.setIllusion(o.x, o.z, look, asLeft(cur.level, cur.sim, { positions: cur.pos }), occupant);
  }

  /**
   * A level object by id, or a piece a falling block has dropped (`<blockId>~seal<n>`, never in
   * level.objects; standing or destroyed, not removed), built at its block's cell.
   */
  function pieceOf(cur: Current, id: string): PlacedObject | undefined {
    const o = cur.level.objects.find((k) => k.id === id);
    if (o || !isSealPieceId(id) || !cur.sim.furnitureState(id)) return o;
    return sealPieceFor(cur.level, id);
  }

  /** A piece id its block has dropped (at or below its count) that the sim has forgotten (no state any more). */
  function isForgottenPiece(cur: Current, id: string): boolean {
    const block = isSealPieceId(id) ? sealPieceBlock(cur.level, id) : undefined;
    return !!block && sealPieceIndex(id)! <= (cur.sim.stateOf(block.id)?.pieces ?? 0) && !cur.sim.furnitureState(id);
  }

  /** The pieces falling blocks have dropped that are standing (not destroyed), less the newest of a block whose push-aside move is pending. */
  function standingPieces(cur: Current): PlacedObject[] {
    const withheld = cur.sealPushes ? new Set(cur.sealPushes.keys()) : undefined;
    return droppedPieces(cur.level, cur.sim, withheld).filter((o) => !cur.sim.furnitureState(o.id)?.destroyed);
  }

  /**
   * Falling blocks' furniture pieces on the live level, kept in step with the sim after every change
   * (events, debugger patches): a standing piece is added when it drops (at its live position), and
   * one the sim no longer has (removed by a debugger) is taken off. A destroyed piece is left to
   * showFurniture (debris or gone), as for placed furniture. A block's newest piece waits while the
   * party's push-aside move is pending.
   */
  function syncSealed(cur: Current) {
    const applied = (cur.sealed ??= new Set());
    const want = new Map(standingPieces(cur).map((o) => [o.id, o]));
    for (const [id, piece] of want) {
      if (applied.has(id)) continue;
      applied.add(id);
      const at = cur.pos.get(id);
      cur.live.addObject({ ...piece, ...(at ? { x: at.x, z: at.z } : {}) }); // a copy: asLeft caches piece objects
      minimapDirty = true;
    }
    for (const id of [...applied]) {
      if (want.has(id)) continue;
      applied.delete(id);
      if (!cur.sim.furnitureState(id)) cur.live.removeObject(id); // removed (a destroyed one is showFurniture's)
      minimapDirty = true;
    }
  }

  /** Note a shove of the party. Several in one turn (two boulders, a block and a boulder) become one move. */
  function pushParty(cur: Current, to: CellRef) {
    cur.partyPush = { from: cur.partyPush?.from ?? playerCell(cur), to: { ...to } };
  }

  /**
   * Move the party aside for anything that rolled into it or any block that just landed on it, then
   * show the block's piece. It goes straight to the last cell it was shoved to: the ones between may
   * already hold a boulder. Repeats while a turn that ran meanwhile adds more.
   */
  function flushSealPushes(cur: Current): Promise<void> {
    const running = flushingPushes.get(cur);
    if (running) return running;
    if (!cur.sealPushes?.size && !cur.rollPushes?.length) return Promise.resolve();
    let over = false; // it may finish before it returns, when there is no move to wait for
    const run = runPushes(cur, () => { over = true; flushingPushes.delete(cur); });
    if (!over) flushingPushes.set(cur, run);
    return run;
  }

  async function runPushes(cur: Current, onOver: () => void) {
    const waiting = () => !!cur.sealPushes?.size || !!cur.rollPushes?.length;
    // Each entry stays on cur until its move is done, so a rebuild meanwhile carries it over.
    try {
      while (waiting()) {
        if (current !== cur) return;
        if (dead || destroyed) { // the party is dead: just show the pieces
          cur.sealPushes = cur.rollPushes = cur.partyPush = undefined;
          break;
        }
        const push = cur.partyPush;
        const seals = [...(cur.sealPushes?.keys() ?? [])], rolls = [...(cur.rollPushes ?? [])];
        const p = playerCell(cur);
        // Elsewhere already (teleported, moved): it stays there.
        if (push && p.x === push.from.x && p.z === push.from.z && (push.to.x !== p.x || push.to.z !== p.z)) {
          const { game } = cur.live;
          await game.turns.commit(game.player.move(push.to.x - p.x, push.to.z - p.z));
          if (current !== cur || destroyed) return; // rebuilt or left meanwhile: the new one takes it from here
          // Something took that cell since (a monster, a door): any other open cell, rather than inside the boulder.
          const inside = () => {
            const q = playerCell(cur);
            return rolls.some((id) => { const at = cur.pos.get(id); return at?.x === q.x && at.z === q.z && cur.sim.furnitureState(id)?.destroyed === false; });
          };
          const dx = Math.sign(push.to.x - p.x), dz = Math.sign(push.to.z - p.z);
          for (const s of [{ x: -dx, z: -dz }, ...FACING_STEP]) {
            if (!inside()) break;
            if (Math.abs(s.x) + Math.abs(s.z) !== 1) continue;
            if (cur.level.objects.some((o) => o.kind === "stairs" && o.x === p.x + s.x && o.z === p.z + s.z)) continue;
            await game.turns.commit(game.player.move(s.x, s.z));
            if (current !== cur || destroyed) return;
          }
          cur.lastPos = playerCell(cur); // not a step: nothing re-triggers
          syncParty(cur);
          syncMusic(cur);
        }
        if (cur.partyPush === push) cur.partyPush = undefined;
        else if (cur.partyPush) cur.partyPush.from = playerCell(cur); // shoved again meanwhile: on from here
        cur.rollPushes = cur.rollPushes?.slice(rolls.length);
        // The piece took the party's cell, and the live level never blocks the party's own: block it now.
        for (const id of new Set(rolls)) if (cur.sim.furnitureState(id)?.destroyed === false) cur.live.setObjectBlocking(id, true);
        for (const id of seals) {
          cur.sealPushes?.delete(id);
          // The move failed (something took the cell): the piece doesn't spawn on top of the party.
          const q = playerCell(cur), b = cur.level.objects.find((k) => k.id === id);
          if (b && q.x === b.x && q.z === b.z) { cur.sim.patchState(id, { sealed: false }); cur.play = undefined; }
        }
        trackFog(cur);
      }
      if (!cur.sealPushes?.size) cur.sealPushes = undefined;
      if (!cur.rollPushes?.length) cur.rollPushes = undefined;
    } finally {
      onOver();
    }
    syncSealed(cur);
  }

  /**
   * Pressure plates show their up or pressed tint (props.tintUp / tintDown) from the sim's `held`
   * flag, not from events (a leave nobody listens to emits none). Only a changed plate is told to the
   * live level; the build starts every plate on its up tint. Plates with neither colour are skipped.
   */
  function syncPlateTints(cur: Current) {
    if (current !== cur) return;
    for (const o of cur.level.objects) {
      if (o.kind !== "trap" || o.trapType !== "pressurePlate") continue;
      if (!plateTintOf(o, false) && !plateTintOf(o, true)) continue;
      const held = !!cur.sim.stateOf(o.id)?.held;
      const last = cur.plateHeld?.get(o.id) ?? false;
      if (held === last) continue;
      (cur.plateHeld ??= new Map()).set(o.id, held);
      cur.live.setObjectStateTint(liveEffectId(cur.level, o.id), plateTintOf(o, held));
    }
  }

  /** Snapped tripwires (spent, or at their Max activations) are not drawn: kept in step with the sim after every change. */
  function syncSnapped(cur: Current) {
    for (const o of cur.level.objects) if (isTripwire(o)) cur.live.setSnapped(o.id, isSnapped(o, cur.sim.stateOf(o.id)));
    syncParty(cur);
  }

  /** Tripwires are drawn only near the party: tell the live level where it stands (after every move, arrival and restore). */
  function syncParty(cur: Current) {
    const { player } = cur.live.game;
    cur.live.setPartyCell(player.x, player.z);
    for (const id of [...(cur.pendingWalls ?? [])]) {
      const w = cur.level.objects.find((k) => k.id === id);
      if (!w || (w.x === player.x && w.z === player.z)) continue;
      showIllusion(cur, w);
    }
  }

  /** Apply events, then follow stairs (if the player moved) or a teleport — unless they died. */
  function settle(cur: Current, evs: SimEvent[], prev: CellRef | null) {
    let dest = apply(cur, evs);
    if (dead || current !== cur) return;
    const { player } = cur.live.game;
    if (!dest && prev && (player.x !== prev.x || player.z !== prev.z)) {
      const stairs = cur.level.objects.find((o) => o.kind === "stairs" && o.x === player.x && o.z === player.z);
      const d = stairs?.props.destination as LevelCellValue | null | undefined;
      if (stairs && d) dest = { d, why: `Took the stairs ${stairs.props.direction ?? "down"}`, reason: "stairs" };
      else if (stairs) log("info", "Stairs lead nowhere yet (set a destination)");
    }
    if (dest) travel(dest);
  }

  const canAct = () => !!current && (!paused || stepping) && !dead && !destroyed && current.live.game.player.alive && !talk;
  const isTurning = (a: Action) => a === "turnLeft" || a === "turnRight";

  /** Host input: an action name must be one of ACTIONS (the removed combat-menu ones fail loudly). */
  function requireAction(action: unknown): asserts action is Action {
    if (typeof action !== "string" || !(ACTIONS as readonly string[]).includes(action))
      throw new Error(`Roguelike: unknown action "${String(action)}" (the actions are ${ACTIONS.join(", ")})`);
  }

  function act(action: Action): Promise<boolean> {
    requireAction(action);
    if (paused || !canAct()) return Promise.resolve(false);
    // Any press gets the party up from a rest; an interact only gets up.
    if (rest) {
      if (!leaveRest()) return Promise.resolve(false);
      if (action === "interact") return Promise.resolve(true);
    }
    if (busy) {
      return new Promise((resolve) => queue.push({ action, resolve })?.resolve(false));
    }
    return run(current!, action);
  }

  /** Run one action at a time; afterwards, the queued press (if any) gets its go. */
  function run(cur: Current, action: Action, opts: { click?: boolean; target?: CellRef; wallIds?: string[] } = {}): Promise<boolean> {
    // A shove still being played goes first, so the turn starts from the party's new cell.
    const shove = flushingPushes.get(cur);
    return runTask(cur, async () => { if (shove) await shove; return perform(cur, action, opts); }, (ok) => ok && !isTurning(action));
  }

  /**
   * Run one busy task (an action, a use or a drop): `busy` while it runs; afterwards a real turn
   * (`turned`) resets the idle clock, a paused session reports "settled", and the queued press runs.
   */
  async function runTask<T>(cur: Current, fn: () => Promise<T>, turned: (r: T) => boolean): Promise<T> {
    busy = true;
    let passed = false;
    try {
      const r = await fn();
      if (current) await flushSealPushes(current);
      passed = turned(r);
      return r;
    } finally {
      busy = false;
      // A real turn ends the idle tick: the next idle turn is a full tick away.
      if (passed) clock.reset();
      // Paused (or stepping): the pause is now complete, so debuggers can refresh.
      if (paused && !destroyed) events.emit("inspect", { levelId: current?.level.id ?? cur.level.id, turn, reason: "settled" });
      // The action has settled: a checkpoint it approached can be saved now. A failed capture is
      // logged, never allowed to jam the queue.
      try { tryCheckpoint(); } catch (e) { console.warn("Roguelike: checkpoint capture failed:", e); }
      const waiters = idleWaiters;
      idleWaiters = [];
      // A restore or respawn is waiting: it goes next, and queued input is dropped (a restore
      // clears the queue anyway), so a held key can't keep putting it off.
      if (waiters.length) clearQueue();
      for (const wake of waiters) wake();
      drain();
    }
  }

  /** One action while paused, staying paused. */
  function step(action: Action = "wait"): Promise<boolean> {
    requireAction(action);
    if (!paused) return act(action);
    const cur = current;
    if (!cur || busy || dead || destroyed) return Promise.resolve(false);
    // A paused step of a wait advances a rest; anything else gets up (an interact only gets up).
    if (rest && action !== "wait") {
      if (!leaveRest()) return Promise.resolve(false);
      if (action === "interact") return Promise.resolve(true);
    }
    stepping = true;
    return run(cur, action).finally(() => { stepping = false; });
  }

  function setPaused(on: boolean) {
    if (paused === on) return;
    paused = on;
    if (on) lookIn?.release();
    syncMode();
    current?.live.setFrozen(on);
    // The party death effect is on the frozen clock: a call waiting on it would hang, so it ends now.
    if (on && partyDeathWaiters.length) interruptPartyDeath();
    // Otherwise the safety timer stops with the effect, and starts over on resume.
    if (partyDeath === "playing") {
      if (on) { if (partyDeathTimer !== null) { clearTimeout(partyDeathTimer); partyDeathTimer = null; } }
      else armPartyDeathSafety();
    }
    events.emit("pause", { paused: on, turn, busy });
  }

  /** Player start ids (the party sprite's target): the start level's and every listed level's. */
  let startIds: Set<string> | null = null;
  function isPartyTarget(level: Level, id: string): boolean {
    if (level.objects.some((o) => o.id === id && o.kind === "playerStart")) return true;
    if (!startIds) {
      startIds = new Set();
      for (const lid of new Set([opts.start.levelId, ...levelOrder])) {
        for (const o of opts.levels(lid)?.objects ?? []) if (o.kind === "playerStart") startIds.add(o.id);
      }
    }
    return startIds.has(id);
  }
  /** The live level's placement id for an effects target (the party sprite for a player start id). */
  const liveEffectId = (level: Level, target: string) => (isPartyTarget(level, target) ? PARTY_SPRITE_ID : target);
  /** A target's authored stack on the current level, or null for an unknown target. */
  function authoredEffects(cur: Current, target: string): SpriteEffect[] | null {
    if (isPartyTarget(cur.level, target)) return partySprite?.effects ?? [];
    if (target.startsWith(ITEM_ID_PREFIX)) {
      const uid = target.slice(ITEM_ID_PREFIX.length);
      const f = floorOf(cur).find((k) => k.item.uid === uid);
      return f ? placedItemEffects(cur.level.objects, uid, f.x, f.z) : null;
    }
    const o = cur.level.objects.find((k) => k.id === target);
    return o && hasEffects(o) ? effectsOf(o) : null;
  }
  /** Can setTint tint this target now: the party start, a floor item that exists, or any object here but a door, logic gate or illusory wall. */
  function tintTargetKnown(cur: Current, target: string): boolean {
    if (isPartyTarget(cur.level, target)) return true;
    if (target.startsWith(ITEM_ID_PREFIX)) return authoredEffects(cur, target) !== null;
    const o = cur.level.objects.find((k) => k.id === target);
    return !!o && tintable(o);
  }
  /**
   * The current level and a target's stack drawn now (runtime, else authored), or null after a
   * warning (no level, unknown target). Throws for a target that isn't a string.
   */
  function effectsTarget(method: string, target: unknown): { cur: Current; stack: SpriteEffect[] } | null {
    if (typeof target !== "string" || !target) throw new Error(`Roguelike: ${method}(target) needs an object id, "item:<uid>" or the player start id (got ${String(target)})`);
    const cur = current;
    if (!cur || destroyed) { console.warn(`Roguelike: ${method}: no level loaded`); return null; }
    const authored = authoredEffects(cur, target);
    if (authored === null) { console.warn(`Roguelike: ${method}: no billboard "${target}" on this level`); return null; }
    return { cur, stack: effectsByLevel.get(cur.level.id)?.get(target) ?? authored };
  }
  /** Store a runtime stack (null = back to the authored one) and show it. */
  function writeEffects(cur: Current, target: string, stack: SpriteEffect[] | null) {
    let fx = effectsByLevel.get(cur.level.id);
    if (stack === null) fx?.delete(target);
    else {
      if (!fx) effectsByLevel.set(cur.level.id, (fx = new Map()));
      fx.set(target, stack);
    }
    cur.live.setObjectEffects(liveEffectId(cur.level, target), stack);
  }
  const requireFxId = (method: string, fxId: unknown): string => {
    if (typeof fxId !== "string" || !fxId) throw new Error(`Roguelike: ${method}(target, fxId) needs an effect id string like "fx1" (got ${String(fxId)})`);
    return fxId;
  };
  /** Apply `change` to entry `fxId` of a target's stack; false (with a warning) when it has no such entry. */
  function changeEffect(method: string, target: unknown, fxIdIn: unknown, change: (stack: SpriteEffect[], fxId: string) => SpriteEffect[]): boolean {
    const fxId = requireFxId(method, fxIdIn);
    const t = effectsTarget(method, target);
    if (!t) return false;
    if (!t.stack.some((e) => e.id === fxId)) { console.warn(`Roguelike: ${method}: "${target as string}" has no effect "${fxId}"`); return false; }
    writeEffects(t.cur, target as string, change(t.stack, fxId));
    return true;
  }

  function requireLevel(): Current {
    if (!current || destroyed) throw new Error("Roguelike: no level loaded");
    return current;
  }

  /** A debug patch changed something visible that needs the level rebuilt (e.g. a monster revived). */
  function scheduleRebuild() {
    if (rebuildTimer !== null) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => {
      rebuildTimer = null;
      const at = here();
      if (at && !destroyed) load(at, "rebuild").catch(() => { /* reported via "error" */ });
    }, 50);
  }

  function patchMonster(id: string, patch: MonsterPatch): MonsterState {
    const cur = requireLevel();
    const prev = cur.sim.monsterState(id);
    if (!prev) throw new Error(`No monster "${id}" on this level`);
    const b = { ...prev };
    const after = cur.sim.patchMonster(id, patch);
    const kill = after.dead && !b.dead;
    if (!after.dead && b.dead) {
      // A revive mid-death: the animation stops (reported as interrupted) before the rebuild brings it back.
      if (cur.dying?.has(id)) {
        cur.live.cancelDeath(id);
        finishDeath(cur, id, true);
      }
      scheduleRebuild();
    }
    else if (!after.dead && (after.x !== b.x || after.z !== b.z) && !(after.dormant && dormantOf(cur.level.objects.find((k) => k.id === id)!) === "absent"))
      cur.live.moveBlocker(id, { x: b.x, z: b.z }, after.x, after.z);
    const at = { levelId: cur.level.id, turn };
    if (after.hp !== b.hp || after.dead !== b.dead) {
      const o = cur.level.objects.find((k) => k.id === id);
      const name = o ? monsterNameOf(o) : "monster";
      events.emit("monster", {
        ...at, id, amount: Math.max(0, b.hp - after.hp), hp: after.hp, dead: after.dead,
        text: `${name}: ${after.dead ? "slain" : `HP set to ${after.hp}/${after.maxHp}`} (debug)`,
      });
    }
    // After the "monster" event, so a handler's setDeathEffect picks this kill's death.
    if (kill) startDeath(cur, id);
    if (after.dead !== b.dead || after.hostile !== b.hostile || after.engaged !== b.engaged) syncEncounter(cur, false);
    minimapDirty = true;
    events.emit("inspect", { ...at, reason: "patch", id });
    return after;
  }

  function removeNpc(id: string): boolean {
    const cur = requireLevel();
    if (!cur.level.objects.some((o) => o.id === id && o.kind === "npc")) throw new Error(`No NPC "${id}" on this level`);
    if (!cur.sim.removeNpc(id)) return false;
    cur.live.removeObject(id);
    minimapDirty = true;
    if (talk?.view.npcId === id) closeTalk("host");
    return true;
  }

  function patchObject(id: string, patch: ObjectPatch) {
    const cur = requireLevel();
    cur.play = undefined; // a piece removed or repaired: walkability and pushes see it at once
    const o = pieceOf(cur, id);
    if (!o) throw new Error(`No object "${id}" on this level`);
    if (o.trapType === "door") {
      const doors = cur.live.game.dungeon.doors;
      const d = doors.get(id);
      if (!d) throw new Error(`Door "${id}" isn't built (is it between two walls?)`);
      for (const [k, v] of Object.entries(patch)) {
        if (k !== "open" && k !== "locked") throw new Error(`Can't set "${k}" on a door (only open and locked)`);
        if (typeof v !== "boolean") throw new Error(`${k} must be true or false`);
      }
      if (patch.open !== undefined && patch.open !== d.open) applyDoor(cur, id, patch.open ? "open" : "close", "host");
      if (patch.locked !== undefined && patch.locked !== doors.get(id)?.locked) applyDoor(cur, id, patch.locked ? "lock" : "unlock", "host");
    } else if (o.kind === "decoration") {
      if (!isDestructible(o)) throw new Error(`"${id}" isn't destructible furniture (only Destructible decorations have state)`);
      const before = cur.sim.furnitureState(id)!;
      const after = cur.sim.patchState(id, patch) as FurnitureState;
      // A repair mid-death: the animation stops (reported as interrupted, its drops out) before the redraw.
      if (!after.destroyed && cur.dying?.has(id)) {
        cur.live.cancelDeath(id);
        finishFurnitureDeath(cur, id, true);
      }
      if (after.destroyed) cur.sealed?.delete(id); // a falling block's piece: showFurniture has it now
      if (before.destroyed && !after.destroyed) scheduleRebuild(); // back in play: redraw it from the design
      else if (!after.destroyed || !before.destroyed) showFurniture(cur, o); // silent: no drops, links or event
      if (givesLight(o)) refreshLights(cur);
    } else {
      const before = o.kind === "loot" ? { ...cur.sim.lootState(id) } : { ...cur.sim.stateOf(id) };
      if (o.trapType === "fallingBlock" && patch.sealed === true) {
        const p = playerCell(cur);
        if (p.x === o.x && p.z === o.z) throw new Error("Can't put the block's piece in place while the party stands on it");
      }
      const newest = o.trapType === "fallingBlock" && patch.sealed === false ? sealPieceId(id, cur.sim.stateOf(id)?.pieces ?? 0) : undefined;
      cur.sim.patchState(id, patch);
      if (o.trapType === "fallingBlock" && patch.sealed !== undefined) {
        cur.sealPushes?.delete(id);
        if (!cur.sealPushes?.size && !cur.rollPushes?.length) cur.partyPush = undefined;
      }
      // A removed piece is forgotten: it no longer stands anywhere (one still playing its death effect ends now).
      if (newest !== undefined && !cur.sim.furnitureState(newest)) {
        if (cur.dying?.has(newest)) {
          cur.live.cancelDeath(newest);
          finishFurnitureDeath(cur, newest, true);
          cur.live.removeObject(newest);
        }
        cur.pos.delete(newest);
      }
      if (o.trapType === "lever" && patch.on !== undefined) cur.live.setObjectSprite(id, spriteForObject(o, patch.on));
      if (isPlacedLight(o) && patch.on !== undefined) {
        cur.live.setObjectSprite(id, spriteForObject(o, patch.on));
        refreshLights(cur);
      }
      // enabled true re-hides it as a solid wall, false opens it: redraw when its look changed.
      if (o.trapType === "illusoryWall" && patch.enabled !== undefined && illusionLook(o, before as { enabled?: boolean; illusionRevealed?: boolean }) !== illusionLook(o, cur.sim.stateOf(id)))
        showIllusion(cur, o);
      if (o.kind === "loot" && patch.opened !== undefined) cur.live.setObjectSprite(id, spriteForObject(o, patch.opened));
      if (isBladeTrap(o) && patch.broken !== undefined) {
        if (patch.broken) showBrokenBlade(cur, id);
        else {
          cur.blades.cancel(id);
          cur.live.spinObject(id, false);
          cur.live.setObjectSprite(id, BLANK_SPRITE);
          if (slidesOut(o.trapType)) cur.live.slideObject(id, 0);
        }
      }
    }
    syncSnapped(cur); // a patched spent / activations count snaps or un-snaps a tripwire
    syncPlateTints(cur);
    syncSealed(cur);
    minimapDirty = true;
    events.emit("inspect", { levelId: cur.level.id, turn, reason: "patch", id });
  }

  function inspect(): SessionSnapshot {
    const st = getState();
    const cur = current;
    if (!cur) return { ...st, monsters: [], traps: [], loot: [], furniture: [], floor: [], engaged: [], channels: [] };
    const order = encounter.order();
    const monsters: MonsterSnapshot[] = [];
    const traps: TrapSnapshot[] = [];
    const loot: LootSnapshot[] = [];
    const furniture: FurnitureSnapshot[] = [];
    const channels = new Set<string>();
    // Falling blocks' standing pieces join the furniture (indestructible ones too: object.props.destructible tells).
    const pieces = droppedPieces(cur.level, cur.sim).filter((o) => !cur.sim.furnitureState(o.id)?.destroyed);
    for (const o of [...cur.level.objects, ...pieces]) {
      const fs = isDestructible(o) || isSealPieceId(o.id) ? cur.sim.furnitureState(o.id) : undefined;
      if (fs) {
        const name = (typeof o.props.name === "string" && o.props.name.trim()) || String(o.props.type || "furniture");
        furniture.push({ id: o.id, name, object: structuredClone(o), state: { ...fs } });
      }
      if (o.kind === "monster") {
        const ms = cur.sim.monsterState(o.id);
        if (!ms) continue;
        const ini = order.find((e) => e.id === o.id);
        monsters.push({ id: o.id, name: monsterNameOf(o), object: structuredClone(o), state: { ...ms }, ...(ini ? { initiative: { ...ini } } : {}) });
        for (const k of ["alertChannel", "deathChannel"]) {
          const c = typeof o.props[k] === "string" ? (o.props[k] as string).trim() : "";
          if (c) channels.add(c);
        }
      } else if (o.kind === "trap") {
        const ts = cur.sim.stateOf(o.id);
        if (!ts) continue;
        const d = o.trapType === "door" ? cur.live.game.dungeon.doors.get(o.id) : undefined;
        const gs = cur.sim.gateState(o.id);
        const gate: GateSnapshot | undefined = gs && {
          op: gs.op,
          inputs: gs.inputs.map((i) => {
            const src = cur.level.objects.find((k) => k.id === i.from);
            const name = !src ? i.from : src.kind === "trap" ? objectLabel(src) : (typeof src.props.name === "string" && src.props.name.trim()) || String(src.props.type || src.kind);
            return { from: i.from, name, on: i.on, ...(i.until !== undefined ? { until: i.until } : {}) };
          }),
        };
        traps.push({
          id: o.id, trapType: o.trapType ?? "", name: objectLabel(o), object: structuredClone(o), state: { ...ts },
          ...(d ? { door: { open: !!d.open, locked: !!d.locked } } : {}),
          ...(gate ? { gate } : {}),
        });
        if (o.trapType === "broadcast" || o.trapType === "receiver" || o.trapType === "alarm") {
          const c = channelOf(o);
          if (c) channels.add(c);
        }
      } else if (isSign(o)) {
        channels.add(SIGN_CHANNEL);
      } else if (o.kind === "loot") {
        const ls = cur.sim.lootState(o.id);
        if (!ls) continue;
        const name = (typeof o.props.name === "string" && o.props.name.trim()) || String(o.props.type || "chest");
        loot.push({ id: o.id, name, object: structuredClone(o), state: { ...ls } });
      }
    }
    return {
      ...st, monsters, traps, loot, furniture,
      floor: floorOf(cur).map((f) => ({ ...f, reachable: reachable(cur, f) })),
      engaged: cur.sim.engaged(),
      channels: [...channels].sort(),
    };
  }

  function drain() {
    const next = queue.take();
    if (!next) return;
    if (!canAct()) { next.resolve(false); return; }
    run(current!, next.action).then(next.resolve, (e) => {
      console.error("Roguelike: queued action failed", e);
      next.resolve(false);
    });
  }

  async function perform(cur: Current, action: Action, how: { click?: boolean; target?: CellRef; wallIds?: string[] } = {}): Promise<boolean> {
    if (current !== cur || !canAct()) return false;
    // Any press but a wait gets the party up (queued presses come straight here, not through act());
    // an interact only gets up.
    if (rest && action !== "wait") {
      if (!leaveRest() || action === "interact") return false;
    }
    /** A rest turn (an idle tick or a wait while resting): restStep runs after it. */
    const resting = action === "wait" ? rest : null;
    const hpBefore = party.state().hp;
    const swingsBefore = monsterSwings;
    /** The rest point this interact uses (beginRest runs after its turn). */
    let restAt: PlacedObject | undefined;
    const { game } = cur.live;
    const { level, pos } = cur;

    /** Can pushed furniture slide into this cell? (walls, blockers, closed doors) */
    const isWalkable = (x: number, z: number) => {
      const flags = game.dungeon.outputs!.textures.colliderFlags.image.data as Uint8Array;
      if (!isWalkableCell(flags[z * level.width + x])) return false;
      const door = game.dungeon.doors.at(x, z);
      return !door || door.open;
    };

    const yaw = game.player.facing;
    const fx = Math.round(-Math.sin(yaw));
    const fz = Math.round(-Math.cos(yaw));
    const sx = Math.round(Math.cos(yaw));
    const sz = Math.round(-Math.sin(yaw));
    const prev = { x: game.player.x, z: game.player.z };
    let interact: CellRef | null = null;
    const movers: Mover[] = [];
    /** Set by move(): walking into a hostile monster attacks it instead (this cell). */
    let bump: CellRef | null = null;
    /** Set by move(): walking into an NPC talks to it (no turn). */
    let talkedTo: string | null = null;
    /** Set by move(): what stands in the target cell, reported if the party doesn't get in. */
    let inWay = null as { o: PlacedObject; cell: CellRef } | null;
    /** Is the floor of `target` too far up or down to walk to (Level.maxStep)? Reports it; no turn is spent. */
    const ledgeStops = (target: CellRef): boolean => {
      const steep = tooSteep(level, prev, target);
      if (!steep) return false;
      const text = steep === "up" ? "It's too high to climb" : "It's too far down";
      log("blocked", text);
      events.emit("blocked", { levelId: level.id, turn, id: "", name: "ledge", kind: "ledge", x: target.x, z: target.z, pushable: false, text });
      return true;
    };
    /**
     * Walking into a living monster: a hostile one is attacked (bump), a charmed one swaps places,
     * any other is in the way (no turn). A dormant one or a dying corpse blocks and is reported. Moving into
     * pushable furniture shoves it ahead; if it can't go, neither can the player.
     */
    const move = (dx: number, dz: number) => {
      const target = { x: prev.x + dx, z: prev.z + dz };
      // The simulator's live cells: a monster mid-glide is where it really stands, not where its billboard is.
      const occupant = cur.sim.occupantAt(target);
      if (occupant) {
        const obj = level.objects.find((k) => k.id === occupant) ?? cur.sim.spawned().find((k) => k.id === occupant);
        // An NPC: walking into it talks (in a fight it is just in the way).
        if (cur.sim.npcState(occupant)) {
          if (combat) {
            const n = level.objects.find((k) => k.id === occupant);
            log("info", `${n ? npcName(n) : "NPC"} is in the way`);
            if (obj) reportBlocked(cur, obj, target, { text: blockedText(obj), line: false });
            return undefined;
          }
          talkedTo = occupant;
          return undefined;
        }
        const ms = cur.sim.monsterState(occupant);
        // A dormant (inert) monster or a dying corpse holds its cell.
        if (!ms || cur.sim.monsterAt(target) !== occupant) {
          if (obj) reportBlocked(cur, obj, target, { text: blockedText(obj), line: true });
          return undefined;
        }
        if (!ms.charmed) {
          if (ms.hostile) { bump = target; return undefined; }
          const o = level.objects.find((k) => k.id === occupant);
          const name = o ? theMonster(o) : "the monster";
          log("info", `${name.replace(/^./, (c) => c.toUpperCase())} is in the way`);
          if (obj) reportBlocked(cur, obj, target, { text: blockedText(obj), line: false });
          return undefined;
        }
        if (ledgeStops(target)) return undefined;
        const evs = cur.sim.swapWithParty(occupant, prev, turn);
        // Monster moves aren't logged ("monstermove" instead), but a swap is the party's own move.
        const line = evs.find((ev) => ev.move?.id === occupant)?.text;
        if (line) log("info", line);
        settle(cur, evs, null);
        if (current !== cur || dead || destroyed) return undefined;
        return game.player.move(dx, dz);
      }
      // Walking into a shown blocking illusory wall: the bump dispels it (when revealed by touch). The move is spent.
      if (target.x >= 0 && target.z >= 0 && target.x < level.width && target.z < level.height) {
        const flags = game.dungeon.outputs!.textures.colliderFlags.image.data as Uint8Array;
        if (!isWalkableCell(flags[target.z * level.width + target.x])) {
          const evs = cur.sim.bump(target, turn);
          if (evs.length) {
            settle(cur, evs, null);
            minimapDirty = true;
            return game.player.wait(); // the bump spends the turn; the party stays put
          }
        }
      }
      const inBounds = target.x >= 0 && target.z >= 0 && target.x < level.width && target.z < level.height;
      const shut = game.dungeon.doors.at(target.x, target.z);
      if (inBounds && !level.cells.solid[target.z * level.width + target.x] && !(shut && !shut.open)) {
        // Dropped pieces include a destroyed one still playing its death effect (it holds its cell).
        const withheld = cur.sealPushes ? new Set(cur.sealPushes.keys()) : undefined;
        const standing = { ...cur.level, objects: [...cur.level.objects, ...droppedPieces(cur.level, cur.sim, withheld)] };
        const destroyedAndGone = furnitureGone(cur);
        const o = standingAt(standing, pos, target.x, target.z, (id) => destroyedAndGone(id) && !cur.dying?.has(id));
        if (o) inWay = { o, cell: target };
      }
      if (isWalkable(target.x, target.z) && ledgeStops(target)) return undefined;
      const r = planPush(playLevel(cur), pos, prev, { x: dx, z: dz }, isWalkable, furnitureGone(cur));
      if (r.kind === "blocked") {
        const name = String(r.object.props.name || r.object.props.type || "furniture").trim();
        log("info", `The ${name} won't budge`);
        reportBlocked(cur, r.object, target, { text: `The ${name} won't budge`, line: false, pushable: true });
        return undefined;
      }
      if (r.kind === "push" && cur.sim.rolling(r.plan.id)) {
        const o = playLevel(cur).objects.find((k) => k.id === r.plan.id);
        const text = `The ${o ? furnitureNameOf(o) : "furniture"} is rolling`;
        log("info", text);
        if (o) reportBlocked(cur, o, target, { text, line: false, pushable: true });
        return undefined;
      }
      if (r.kind === "push") {
        cur.live.moveObject(r.plan.id, r.plan.to.x, r.plan.to.z);
        pos.set(r.plan.id, r.plan.to);
        if (cur.level.objects.some((o) => o.id === r.plan.id && givesLight(o))) refreshLights(cur);
        movers.push({ id: r.plan.id, at: r.plan.to, prev: r.plan.from });
      }
      return game.player.move(dx, dz);
    };

    let a;
    switch (action) {
      case "moveForward": a = move(fx, fz); break;
      case "moveBackward": a = move(-fx, -fz); break;
      case "strafeLeft": a = move(-sx, -sz); break;
      case "strafeRight": a = move(sx, sz); break;
      case "turnLeft": a = game.player.rotate(Math.PI / 2); break;
      case "turnRight": a = game.player.rotate(-Math.PI / 2); break;
      case "interact": {
        // A click on a far cell uses it from here: the party keeps its place and facing.
        const faced = how.target ?? { x: prev.x + fx, z: prev.z + fz };
        // Interacting with an NPC talks to it (no turn). A click already chose between the NPC and what
        // else is on its cell (resolveClick's "talk"), so a click that reaches here uses the other thing.
        const npcHere = how.click ? undefined : cur.sim.npcAt(faced);
        if (npcHere) return openTalk(cur, npcHere, "interact");
        // Interacting with a monster attacks it (a peaceful one too: it's on purpose). One turn.
        if (cur.sim.monsterAt(faced)) return attackAt(cur, faced);
        // Items in reach come first: picking them up is this turn's action (no door or loot opens).
        // Only when something fits: a full pack falls through to the door or loot, so it can't jam interact.
        // A click uses what's faced and never picks up (the items can be clicked one by one).
        const inReach = how.click ? [] : floorOf(cur).filter((f) => reachable(cur, f) && pack.canFit(f.item));
        if (inReach.length) {
          takeFromFloor(cur, inReach.map((f) => f.item.uid));
          a = game.player.wait();
          break;
        }
        interact = faced;
        const door = game.dungeon.doors.at(interact.x, interact.z);
        // A rest point: the faced one (a wall one from its cell, a far one the host judged), else one
        // underfoot when nothing else is faced. A door in the way is just a door, unless the rest
        // point is mounted on that wall.
        const at = (o: PlacedObject) => pos.get(o.id) ?? { x: o.x, z: o.z };
        const remote = !!how.target && !(faced.x === prev.x && faced.z === prev.z) && !(faced.x === prev.x + fx && faced.z === prev.z + fz);
        const faceBusy = !!door || clickUses(level.objects.filter((o) => !isRestPoint(o) && !cur.sim.furnitureState(o.id)?.destroyed), level.links, at, faced, prev, remote);
        restAt = restPointToUse({ level, target: faced, player: prev, remote, ...(how.wallIds ? { wallIds: how.wallIds } : {}), faceBusy });
        if (restAt && door && !(effectiveDisplay(level, restAt) === "wall" && faced.x === mountWallCell(restAt).x && faced.z === mountWallCell(restAt).z)) restAt = undefined;
        if (restAt) { a = game.player.wait(); break; }
        if (door?.locked) { if (!tryKey(cur, door.id)) sayLocked(cur, door); }
        else if (door) applyDoor(cur, door.id, "toggle", "party");
        a = game.player.wait();
        break;
      }
      case "wait": a = game.player.wait(); break;
      default: return false;
    }
    if (talkedTo) return openTalk(cur, talkedTo, "bump");
    // A bump: turn to face the monster (a strafe or backstep), then attack it. The party stays put.
    if (bump) return attackAt(cur, bump);
    if (!a) return false;
    await game.turns.commit(a);
    if (current !== cur || destroyed) return true;
    // Turning in place isn't a turn for trap purposes.
    if (isTurning(action)) {
      look(cur);
      return true;
    }
    if (inWay && game.player.x === prev.x && game.player.z === prev.z) {
      reportBlocked(cur, inWay.o, inWay.cell, { text: blockedText(inWay.o), line: true });
      if (current !== cur || dead || destroyed) return true; // a handler moved the game on, or ended it
    }
    if (action === "moveForward" && game.player.x === prev.x && game.player.z === prev.z) {
      const door = game.dungeon.doors.at(prev.x + fx, prev.z + fz);
      if (door?.locked && !tryKey(cur, door.id)) sayLocked(cur, door);
    }
    endTurn(cur, { x: game.player.x, z: game.player.z }, interact, movers, null, undefined, !!how.target, how.wallIds);
    // Entering a cell (after the turn, so a trap on it still fires first) spots what's now in front.
    if (current === cur && !destroyed && !dead && (game.player.x !== prev.x || game.player.z !== prev.z)) look(cur);
    if (restAt) {
      beginRest(cur, restAt, hpBefore, swingsBefore);
      // In first person the party settles looking the way the rest point faces; a camera pulled back keeps its view.
      const { cameraOffsetX: x, cameraOffsetY: y, cameraOffsetZ: z } = opts.graphics;
      if (rest && current === cur && !destroyed && !partySpriteVisible({ x, y, z })) await faceTowards(cur, restAt.facing ?? 0);
    } else if (resting && resting === rest) restStep(cur);
    return true;
  }

  /** Resolves once no action is running (at once when idle). */
  async function waitIdle(): Promise<void> {
    while (busy) await new Promise<void>((resolve) => idleWaiters.push(resolve));
  }

  /** Host fluid calls: the current level, or a readable Error. */
  function requireFluidLevel(sig: string): Current {
    if (!current || destroyed) throw new Error(`Roguelike: ${sig}: no level loaded`);
    return current;
  }
  function requireFluidCell(cur: Current, sig: string, x: unknown, z: unknown): asserts x is number {
    if (!Number.isInteger(x) || !Number.isInteger(z) || (x as number) < 0 || (z as number) < 0 || (x as number) >= cur.level.width || (z as number) >= cur.level.height)
      throw new Error(`Roguelike: ${sig} needs a cell on the level, whole numbers within 0..${cur.level.width - 1} and 0..${cur.level.height - 1} (got ${String(x)}, ${String(z)})`);
  }
  function fluidRadius(sig: string, r: unknown): number {
    if (r === undefined) return 0;
    if (!Number.isInteger(r) || (r as number) < 0 || (r as number) > 8) throw new Error(`Roguelike: ${sig} needs radius to be a whole number from 0 to 8 (got ${String(r)})`);
    return r as number;
  }

  async function restoreCheckpoint(input?: CheckpointState): Promise<void> {
    if (destroyed) throw new Error("Roguelike: the session has been destroyed");
    const raw: unknown = input === undefined ? lastCheckpoint : input;
    if (raw === null || raw === undefined) throw new Error("Roguelike: no checkpoint to restore");
    // A restore mid-action would swap sims under it (a "death" handler runs inside the killing
    // action), so validate now (a bad state throws with nothing changed), wait, then go again.
    if (busy) {
      parseCheckpointState(raw, { levels: opts.levels, packSize: pack.size, isPartyTarget });
      await waitIdle();
      // The checkpoint the caller saw, even if the action that was running saved a newer one.
      return restoreCheckpoint(raw as CheckpointState);
    }
    // The party sprite's death effect finishes first (a bad state still throws now).
    if (partyDeath === "playing") {
      parseCheckpointState(raw, { levels: opts.levels, packSize: pack.size, isPartyTarget });
      await waitPartyDeath();
      return restoreCheckpoint(raw as CheckpointState);
    }
    // Validate everything, and build every simulator, before touching the running game.
    const parsed = parseCheckpointState(raw, { levels: opts.levels, packSize: pack.size, isPartyTarget });
    const { state } = parsed;
    const nextSims = new Map<string, Simulator>();
    for (const [levelId, l] of parsed.levels) {
      nextSims.set(levelId, createSimulator(l.level, rng, opts.items ?? [], { coins: coinLook, depth: depthFor(levelId), from: l.sim, furnitureAt: (id) => moved.get(levelId)?.get(id), placeFurniture: placeFurnitureOn(levelId), ignoreIds, onCheck: onCheckFor(levelId), holdsCellOnDeath: holdsCellFor(l.level), startToken: startTokens.get, partyResists: () => gearNow().resists }));
    }

    const packBefore = pack.entries();
    pitchOverride = null; // the game rewinds, so the view starts over (before the events, so handlers can tilt it)
    interruptRest("reset");
    closeTalk("checkpoint");
    endCombat("checkpoint");
    clearQueue();
    sims.clear();
    restUses.clear(); // an older checkpoint without rest point uses restores with none spent
    moved.clear();
    doorsByLevel.clear();
    seaHostByLevel.clear();
    seaSeen.clear();
    startWaterSet.clear();
    fluidByLevel.clear(); // saved fluid comes back as each level is built (pendingFluid); a version 2 save restores dry
    pendingFluid.clear();
    gasByLevel.clear(); // likewise gas (pendingGas); a save before version 5 restores with none
    pendingGas.clear();
    exploredByLevel.clear();
    seenMonstersByLevel.clear();
    paletteByLevel.clear(); // levels the checkpoint has no palette for go back to their exported one
    effectsByLevel.clear(); // an older checkpoint without effect stacks restores with none
    tintsByLevel.clear(); // likewise without tints
    deathByLevel.clear(); // and without death effect overrides
    for (const [levelId, l] of parsed.levels) {
      if (l.tints?.size) tintsByLevel.set(levelId, new Map(l.tints));
      if (l.deathEffects?.size) deathByLevel.set(levelId, new Map(l.deathEffects));
      if (l.effects?.size) effectsByLevel.set(levelId, new Map(l.effects));
      sims.set(levelId, nextSims.get(levelId)!);
      moved.set(levelId, l.moved);
      doorsByLevel.set(levelId, l.doors);
      if (l.palette) paletteByLevel.set(levelId, l.palette);
      if (l.explored) exploredByLevel.set(levelId, l.explored);
      if (l.fluid) pendingFluid.set(levelId, l.fluid);
      if (l.fluid?.seaSeen) seaSeen.add(levelId);
      startWaterSet.add(levelId); // its water is as saved, or gone
      if (l.fluid?.seaHost !== undefined) seaHostByLevel.set(levelId, l.fluid.seaHost);
      if (l.gas) pendingGas.set(levelId, l.gas);
      if (l.rests?.size) restUses.set(levelId, new Map(l.rests));
      seenMonstersByLevel.set(levelId, l.seen);
    }
    pack.restore(state.pack);
    for (const uid of staleEquipped(pack.entries(), itemById)) pack.setEquipped(uid, false);
    party.restore(state.party);
    const tokensBefore = new Map(Object.entries(tokens.all()));
    tokens.restore(state.tokens);
    turn = state.turn;
    // Hosts following "tokenchange" see every key the restore changed (no quest broadcasts: nothing was earned).
    const tokensAfter = new Map(Object.entries(tokens.all()));
    for (const key of new Set([...tokensBefore.keys(), ...tokensAfter.keys()])) {
      const prev = tokensBefore.get(key), value = tokensAfter.get(key);
      if (prev !== value) events.emit("tokenchange", { key, value, prev, op: value === undefined ? "clear" : "set", sourceId: "checkpoint", levelId: state.at.levelId, turn });
    }
    if (stateRng && state.rng !== null) stateRng.setState(state.rng);
    inside = new Set(state.inside);
    due = null;
    checkDeath();
    minimapDirty = true;
    // A stored save handed in becomes the one a later death goes back to.
    lastCheckpoint = state;
    const r = await load(state.at, "checkpoint");
    if (r === "missing") throw new Error(`Roguelike: level "${state.at.levelId}" doesn't exist`);
    emitInventory("checkpoint", packBefore);
  }

  function restart(): Promise<void> {
    // The party sprite's death effect plays out first; restarts asked for meanwhile share one rebuild.
    if (partyDeath === "playing" && !paused) {
      restartingAfterDeath ??= waitPartyDeath().then(restartNow).finally(() => { restartingAfterDeath = null; });
      return restartingAfterDeath;
    }
    if (restartingAfterDeath) return restartingAfterDeath;
    return waitPartyDeath().then(restartNow);
  }

  async function restartNow(): Promise<void> {
    pitchOverride = null; // back to Camera pitch (before the events, so handlers can tilt it)
    closeTalk("restart");
    interruptRest("reset");
    restUses.clear();
    sims.clear(); // also drops loot leftovers and dropped piles (placed items come back)
    doorsByLevel.clear();
    fluidByLevel.clear();
    pendingFluid.clear();
    seaHostByLevel.clear();
    seaSeen.clear();
    startWaterSet.clear();
    gasByLevel.clear();
    pendingGas.clear();
    paletteByLevel.clear();
    effectsByLevel.clear();
    tintsByLevel.clear();
    deathByLevel.clear();
    lastCheckpoint = null;
    inside = new Set();
    due = null;
    exploredByLevel.clear();
    seenMonstersByLevel.clear();
    minimapDirty = true;
    const packBefore = pack.entries();
    pack.clear();
    moved.clear();
    turn = 0;
    party.reset();
    tokens.reset();
    checkDeath();
    const r = await load(opts.start, "restart");
    if (r === "missing") throw new Error(`Start level "${opts.start.levelId}" doesn't exist`);
    // Always, so hosts reset their slots (even when the pack was already empty).
    emitInventory("restart", packBefore);
  }

  async function respawnOnce(): Promise<RespawnResult> {
    if (destroyed) throw new Error("Roguelike: the session has been destroyed");
    // Let the running action (the one that killed the party) finish first, so restart() never
    // swaps state under it and the choice sees any checkpoint it saved.
    await waitIdle();
    if (destroyed) throw new Error("Roguelike: the session has been destroyed");
    if (lastCheckpoint !== null) { await restoreCheckpoint(); return "checkpoint"; }
    await restart();
    return "restart";
  }

  const ready = load(opts.start, "start").then((r) => {
    if (r === "missing") {
      const error = new Error(`Start level "${opts.start.levelId}" doesn't exist`);
      events.emit("error", { error });
      throw error;
    }
  });

  const here = (): Location | null => {
    if (!current) return null;
    const p = current.live.game.player;
    return { levelId: current.level.id, x: p.x, z: p.z, facing: yawToFacing(p.facing) };
  };

  /** The party's stats (a copy): hp and maxHp first, then every other stat. */
  function getStats(): Record<string, number> {
    const p = party.state();
    return { hp: p.hp, maxHp: p.maxHp, ...p.stats };
  }

  function getState(): SessionState {
    const at = here();
    return {
      levelId: current?.level.id ?? null,
      levelName: current?.level.name ?? null,
      x: at?.x ?? opts.start.x,
      z: at?.z ?? opts.start.z,
      facing: at?.facing ?? opts.start.facing,
      hp: party.state().hp, maxHp: party.state().maxHp, stats: getStats(), tokens: tokens.all(), turn, dead, paused, mode,
      realtime: mode === "realtime" || (mode === "auto" && !combat),
      combat, talking: talk !== null, initiative: encounter.order(), tickMs, clickRange,
      loading: !current,
      busy,
      inventory: pack.entries(),
    };
  }

  return {
    on: events.on,
    once: events.once,
    off: events.off,
    ready,
    act,
    pause() { setPaused(true); },
    resume() { setPaused(false); },
    step,
    answerTalk,
    continueTalk,
    endTalk,
    endRest() {
      if (!rest) return false;
      interruptRest("input");
      return true;
    },
    getTalk,
    inspect,
    patchMonster,
    patchObject,
    removeNpc,
    async rebuild() {
      if (rebuildTimer !== null) { clearTimeout(rebuildTimer); rebuildTimer = null; }
      const at = here();
      if (at) await load(at, "rebuild");
    },
    restart,
    getLastCheckpoint: () => (lastCheckpoint ? structuredClone(lastCheckpoint) : null),
    restoreCheckpoint,
    respawn() {
      // A second call while one is in flight (waiting for the death effect, say) shares its result.
      if (respawning) return respawning;
      const p = respawnOnce().finally(() => { if (respawning === p) respawning = null; });
      respawning = p;
      return p;
    },
    async teleport(levelId, x, z, facing) {
      const f = facing ?? here()?.facing ?? 0;
      const r = await load({ levelId, x, z, facing: f }, "host");
      if (r === "missing") throw new Error(`Level "${levelId}" doesn't exist`);
    },
    send(channel) {
      const cur = current;
      if (!cur || dead) return;
      settle(cur, cur.sim.broadcast(channel, turn, playerCell(cur)), null);
      if (!busy) void flushSealPushes(cur);
      syncEncounter(cur, false);
    },
    fire(objectId) {
      const cur = current;
      if (!cur || dead) return;
      settle(cur, cur.sim.fire(objectId, turn, playerCell(cur)), null);
      if (!busy) void flushSealPushes(cur);
      syncEncounter(cur, false);
    },
    pickUp(uids) {
      const cur = current;
      if (!cur || destroyed || !Array.isArray(uids)) return [];
      if (!leaveRest()) return [];
      return takeFromFloor(cur, uids.filter((u): u is string => typeof u === "string"));
    },
    dropItems(items) {
      if (!Array.isArray(items) || !items.length) throw new Error("Roguelike: nothing to drop");
      if (items.some((i) => !i || typeof i !== "object" || typeof i.uid !== "string" || typeof i.name !== "string"))
        throw new Error("Roguelike: dropItems needs ItemFound objects (with a uid and a name)");
      const cur = current;
      if (!cur || destroyed) throw new Error("Roguelike: no level loaded");
      if (!leaveRest()) return [];
      const p = playerCell(cur);
      const before = pack.entries();
      // Anything dropped from the pack leaves it (by uid); drop the item itself, not its slot fields.
      // A coin slot gives up only the gp the host's entry carries (never the whole slot for a smaller pile).
      const dropped = items.map((i) => {
        const held = pack.entries().find((e) => e.uid === i.uid);
        if (held?.kind === "coins") return pack.takeCoins(i.uid, gpOf(i))!.pile;
        pack.remove(i.uid);
        // The host's look fields are cleaned like setTint / setEffects (bad values dropped).
        return withCleanLook(bareItem(i as Partial<InventoryEntry> & ItemFound));
      });
      const placed = cur.sim.dropItems(dropped, p, facingStep(cur));
      // Tossed down from just in front of the camera.
      cur.live.addItems(placed, { tossFrom: { x: p.x + 0.5, z: p.z + 0.5 } });
      log("info", `You drop ${items.map((i) => i.name).join(", ")}`);
      events.emit("floor", { levelId: cur.level.id, turn, added: placed, removed: [] });
      emitInventory("drop", before);
      return placed;
    },
    inventory: () => pack.entries(),
    freeSlots: () => pack.freeSlots(),
    canFit(item) {
      if (typeof item === "string") {
        const f = (current ? floorOf(current) : []).find((k) => k.item.uid === item);
        return !!f && pack.canFit(f.item);
      }
      if (!item || typeof item !== "object" || typeof item.kind !== "string")
        throw new Error("Roguelike: canFit needs a floor item uid or an ItemFound");
      return pack.canFit(item);
    },
    disarm: disarmTrap,
    applyDamage,
    dealDamage,
    heal,
    disarmable,
    detectMagic,
    useItem: useFromPack,
    throwItem: throwFromPack,
    castItem: castFromPack,
    spellTargets,
    spellCells,
    giveItem,
    giveCoins,
    takeItem,
    setCharges,
    dropItem: dropFromPack,
    floorItems(fOpts) {
      const cur = current;
      if (!cur) return [];
      const all = floorOf(cur).map((f) => ({ ...f, reachable: reachable(cur, f) }));
      return fOpts?.reachable ? all.filter((f) => f.reachable) : all;
    },
    setHp(...args: unknown[]) {
      if (typeof args[0] === "string" || args.length > 1) throw new Error("Roguelike: setHp(character, n) was removed: the party has one HP pool (use setHp(n))");
      party.setStat("hp", args[0] as number);
      checkDeath();
    },
    setStat(...args: unknown[]) {
      if (args.length > 2) throw new Error("Roguelike: setStat(character, stat, value) was removed: the party has one set of stats (use setStat(stat, value))");
      party.setStat(args[0] as string, args[1] as number);
      checkDeath();
    },
    getStats,
    getDamageType: () => gearNow().damageType,
    getGear: gearNow,
    getToken: (key) => tokens.get(key),
    getTokens: () => tokens.all(),
    setToken(key, value) {
      tokens.set(key, value);
      if (paused && current) events.emit("inspect", { levelId: current.level.id, turn, reason: "patch" });
    },
    setMode(m) {
      if (!PLAY_MODES.includes(m)) throw new Error(`Roguelike: unknown play mode "${String(m)}"`);
      mode = m;
      syncMode();
    },
    getMode: () => mode,
    setRealtime(on) { mode = on ? "realtime" : "turnBased"; syncMode(); },
    setTickMs(ms) { tickMs = clampTickMs(ms); syncMode(); },
    setClickRange(n) { clickRange = checkedClickRange(n); },
    setClickDamage(amount) {
      // null, or anything that rounds to 0 (0, 0.4), turns it off; negatives and non-numbers throw.
      if (amount === null || (typeof amount === "number" && Number.isFinite(amount) && amount >= 0 && Math.round(amount) === 0)) { clickDamage = 0; return; }
      if (typeof amount !== "number" || !Number.isFinite(amount) || Math.round(amount) < 1)
        throw new Error(`Roguelike: setClickDamage(amount) needs a number of 1 or more, or null to turn it off (got ${String(amount)})`);
      clickDamage = Math.round(amount);
    },
    async setShowHidden(show) {
      if (show === showHidden) return;
      showHidden = show;
      const at = here();
      if (at) await load(at, "rebuild");
    },
    soundSource(id) {
      const cur = current;
      const o = cur && (pieceOf(cur, id) ?? cur.sim.spawned().find((s) => s.id === id));
      if (!cur || !o) return null;
      const monster = cur.sim.monsterState(id);
      const npc = cur.sim.npcState(id);
      const { x, z } = monster ?? npc ?? furnitureCell(cur, o);
      const sounds = normaliseObjectSounds(o.props.sounds);
      const live = !(
        monster?.dead || (monster?.dormant && dormantOf(o) === "absent") || (o.kind === "npc" && !npc) ||
        cur.sim.furnitureState(id)?.destroyed || (givesLight(o) && !cur.sim.lightOn(id))
      );
      return { x, z, ...(o.trapType ? { trapType: o.trapType } : {}), ...(sounds ? { sounds } : {}), live };
    },
    soundObjects() {
      if (!current) return [];
      return [...current.level.objects, ...current.sim.spawned()].filter((o) => normaliseObjectSounds(o.props.sounds)?.ambient).map((o) => o.id);
    },
    setPaletteCheck(check) {
      paletteCheck = check;
      if (current) current.live.setPaletteCheck(checkPaletteFor(check, paletteOf(current.level)));
    },
    setTopsVisible(on) {
      if (typeof on !== "boolean") throw new Error(`Roguelike: setTopsVisible(on) needs true or false (got ${on === null ? "null" : typeof on})`);
      topsOverride = on;
      if (current && !destroyed) current.live.setTopsDrawn(on);
    },
    setRain(on) {
      if (on !== null && typeof on !== "boolean") throw new Error(`Roguelike: setRain(on) needs true, false or null (got ${typeof on})`);
      rainOverride = on;
      if (current && !destroyed) current.live.setRainDrawn(on);
    },
    setBumpAmount(amount) {
      if (typeof amount !== "number" || !Number.isFinite(amount)) {
        throw new Error(`Roguelike: setBumpAmount(amount) needs a finite number (got ${amount === null ? "null" : typeof amount})`);
      }
      bumpOverride = clampBumpAmount(amount);
      if (current && !destroyed) current.live.setBumpAmount(bumpOverride);
    },
    getBumpAmount() {
      return bumpNow();
    },
    setCornerShading(amount) {
      if (typeof amount !== "number" || !Number.isFinite(amount)) {
        throw new Error(`Roguelike: setCornerShading(amount) needs a finite number (got ${amount === null ? "null" : typeof amount})`);
      }
      cornerOverride = clampCornerShading(amount);
      if (current && !destroyed) current.live.setCornerShading(cornerOverride);
    },
    getCornerShading() {
      return cornerNow();
    },
    setMipmaps(on) {
      if (typeof on !== "boolean") {
        throw new Error(`Roguelike: setMipmaps(on) needs true or false (got ${on === null ? "null" : typeof on})`);
      }
      mipmapOverride = on;
      if (current && !destroyed) current.live.setMipmaps(on);
    },
    getMipmaps() {
      return mipmapsNow();
    },
    setCameraPitch(degrees) {
      if (typeof degrees !== "number" || !Number.isFinite(degrees)) {
        throw new Error(`Roguelike: setCameraPitch(degrees) needs a finite number (got ${degrees === null ? "null" : typeof degrees})`);
      }
      setPitch(degrees);
    },
    getCameraPitch() {
      return pitchNow();
    },
    setUnderwater(amount, uopts) {
      const sig = "setUnderwater(amount, { sway? }?)";
      if (typeof amount !== "number" || !Number.isFinite(amount)) throw new Error(`Roguelike: ${sig} needs amount to be a finite number (got ${amount === null ? "null" : typeof amount})`);
      if (uopts !== undefined && (uopts === null || typeof uopts !== "object" || Array.isArray(uopts))) throw new Error(`Roguelike: ${sig} needs its options to be an object (got ${String(uopts)})`);
      const sway = uopts?.sway;
      if (sway !== undefined && typeof sway !== "boolean") throw new Error(`Roguelike: ${sig} needs sway to be true or false (got ${sway === null ? "null" : typeof sway})`);
      underwaterOverride = { amount: clampUnderwater(amount), sway: sway ?? underwaterOverride.sway };
      const u = underwaterNow();
      if (current && !destroyed) current.live.setUnderwaterView(u.amount, u.sway);
    },
    getUnderwater() {
      return { ...underwaterNow(), under: underFluid };
    },
    getPalette() {
      return current && !destroyed ? [...paletteOf(current.level)] : [];
    },
    setPalette(colours) {
      const palette = validatePalette(colours);
      const cur = current;
      if (!cur || destroyed) throw new Error("Roguelike: no level loaded");
      paletteByLevel.set(cur.level.id, palette);
      if (paletteCheck?.palette === "level") cur.live.setPaletteCheck(checkPaletteFor(paletteCheck, palette));
      cur.fx.setPalette(palette);
    },
    addFluid(x, z, type, amount = 1, fopts) {
      const sig = "addFluid(x, z, type, amount?, { radius?, drowns? }?)";
      const cur = requireFluidLevel(sig);
      requireFluidCell(cur, sig, x, z);
      if (typeof type !== "string" || !fluidTypes.some((t) => t.id === type))
        throw new Error(`Roguelike: ${sig} needs type to be one of this game's fluid ids (${fluidTypes.map((t) => t.id).join(", ")}) (got ${String(type)})`);
      if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0 || amount > 100)
        throw new Error(`Roguelike: ${sig} needs amount to be a number of floor steps above 0 and at most 100 (got ${String(amount)})`);
      if (fopts !== undefined && (fopts === null || typeof fopts !== "object" || Array.isArray(fopts))) throw new Error(`Roguelike: ${sig} needs its options to be an object (got ${String(fopts)})`);
      const radius = fluidRadius(sig, fopts?.radius);
      const drowns = fopts?.drowns;
      if (drowns !== undefined && (typeof drowns !== "string" || (drowns.trim() !== "" && !isValidDice(drowns.trim()))))
        throw new Error(`Roguelike: ${sig} needs drowns to be dice like "2d4" or "" (got ${String(drowns)})`);
      const w = fluidWorldFor(cur);
      const t = fluidTerrain(cur);
      const solidChanged = w.setSolid(t.solid, t.elevation);
      if (radius === 0 && w.field.isSolid[z * cur.level.width + x]) throw new Error(`Roguelike: ${sig}: cell (${x}, ${z}) is solid (a wall or closed door)`);
      const n = w.add(x, z, type, amount, radius, drowns?.trim());
      if (n || solidChanged) showFluid(cur, w, solidChanged, Math.min(tickMs, 350));
      if (n) emitFluidChange(cur, "host");
      return n;
    },
    setDrowning(type, dice) {
      const sig = "setDrowning(type, dice)";
      const cur = requireFluidLevel(sig);
      if (typeof type !== "string" || !fluidTypes.some((t) => t.id === type))
        throw new Error(`Roguelike: ${sig} needs type to be one of this game's fluid ids (${fluidTypes.map((t) => t.id).join(", ")}) (got ${String(type)})`);
      if (typeof dice !== "string" || (dice.trim() !== "" && !isValidDice(dice.trim())))
        throw new Error(`Roguelike: ${sig} needs dice like "2d4" or "" (got ${String(dice)})`);
      fluidWorldFor(cur).setDrowns(type, dice.trim());
    },
    removeFluid(x, z, radius) {
      const sig = "removeFluid(x?, z?, radius?)";
      const cur = requireFluidLevel(sig);
      const all = x === undefined && z === undefined;
      if (!all) requireFluidCell(cur, sig, x, z);
      const r = fluidRadius(sig, radius);
      const w = fluidByLevel.get(cur.level.id);
      if (!w) return 0;
      const n = all ? w.remove() : w.remove(x, z, r);
      if (n) {
        poursByWorld.delete(w);
        showFluid(cur, w, false, Math.min(tickMs, 350));
        emitFluidChange(cur, "host");
      }
      return n;
    },
    setSea(sea) {
      const sig = "setSea({ height, type?, levelsPerTurn?, drowns? } | null)";
      const cur = requireFluidLevel(sig);
      const target = sea === null ? null : hostSea(sig, sea, fluidTypes);
      seaHostByLevel.set(cur.level.id, target);
      seaSeen.add(cur.level.id);
      if (!target || target.levelsPerTurn > 0) return; // it starts moving at the next turn
      const w = fluidWorldFor(cur);
      const before = w.sea;
      const t = fluidTerrain(cur);
      const solidChanged = w.setSolid(t.solid, t.elevation);
      w.restFill();
      const moved = w.setSea(target, false);
      if (moved || solidChanged) showFluid(cur, w, solidChanged, Math.min(tickMs, 350));
      if (!moved) return;
      emitFluidChange(cur, "host");
      if (current === cur) emitSeaChange(cur, before);
    },
    resetSea() {
      seaHostByLevel.delete(requireFluidLevel("resetSea()").level.id);
    },
    getSea() {
      const cur = requireFluidLevel("getSea()");
      const now = fluidByLevel.get(cur.level.id)?.sea;
      if (!now) return null;
      const target = seaTarget(cur);
      return {
        type: now.type, height: now.surface / FLUID_LEVELS_PER_STEP, target: target ? target.surface / FLUID_LEVELS_PER_STEP : null,
        levelsPerTurn: now.levelsPerTurn, sourceId: now.sourceId, host: seaHostByLevel.has(cur.level.id),
      };
    },
    getTide() {
      const tide = tideNow(requireFluidLevel("getTide()"));
      return tide ? { phase: tide.phase, part: tide.part, turnsLeft: tide.turnsLeft, sourceId: tide.sourceId } : null;
    },
    getFluidAt(x, z) {
      const cur = requireFluidLevel("getFluidAt(x, z)");
      requireFluidCell(cur, "getFluidAt(x, z)", x, z);
      return fluidAt(cur, x, z);
    },
    setLight(id, on) {
      if (typeof id !== "string" || !id) throw new Error(`Roguelike: setLight(id, on) needs a light's id (got ${String(id)})`);
      if (typeof on !== "boolean") throw new Error(`Roguelike: setLight(id, on) needs on to be true or false (got ${String(on)})`);
      const cur = current;
      if (!cur || destroyed) { console.warn("Roguelike: setLight: no level loaded"); return false; }
      if (!standingLights(cur).some((o) => o.id === id)) { console.warn(`Roguelike: setLight: no light "${id}" on this level (a placed Light, or standing furniture that gives light)`); return false; }
      const evs = cur.sim.setLight(id, on, turn);
      if (evs.length) apply(cur, evs);
      return true;
    },
    getLights() {
      const cur = current;
      if (!cur || destroyed) return [];
      return standingLights(cur).map((o) => ({ id: o.id, name: lightName(o), ...furnitureCell(cur, o), on: !!cur.sim.lightOn(o.id), ...lightOf(o)! }));
    },
    setTint(objectId, colour, strength) {
      if (typeof objectId !== "string" || !objectId) throw new Error(`Roguelike: setTint(objectId, colour, strength?) needs an object id, "item:<uid>" or the player start id (got ${String(objectId)})`);
      if (colour !== null && typeof colour !== "string") throw new Error(`Roguelike: setTint(objectId, colour, strength?) needs colour to be a "#rrggbb" string or null (got ${String(colour)})`);
      if (strength !== undefined && (typeof strength !== "number" || Number.isNaN(strength))) throw new Error(`Roguelike: setTint(objectId, colour, strength?) needs strength to be a number (got ${String(strength)})`);
      const cur = current;
      if (!cur || destroyed) { console.warn("Roguelike: setTint: no level loaded"); return false; }
      if (!tintTargetKnown(cur, objectId)) { console.warn(`Roguelike: setTint: no tintable object "${objectId}" on this level`); return false; }
      if (colour !== null && !isTintHex(colour)) { console.warn(`Roguelike: setTint: "${colour}" is not a #rrggbb colour`); return false; }
      let map = tintsByLevel.get(cur.level.id);
      if (colour === null) {
        map?.delete(objectId);
        cur.live.setObjectTint(liveEffectId(cur.level, objectId), null);
        return true;
      }
      if (!map) tintsByLevel.set(cur.level.id, (map = new Map()));
      const next: RuntimeTint = { tint: colour.toLowerCase(), strength: strength === undefined ? (map.get(objectId)?.strength ?? 1) : clampTintStrength(strength) };
      map.set(objectId, next);
      cur.live.setObjectTint(liveEffectId(cur.level, objectId), next);
      return true;
    },
    getEffects(target) {
      const t = effectsTarget("getEffects", target);
      return t ? structuredClone(t.stack) : null;
    },
    showFloatingText(target, text, colour) {
      if (typeof target !== "string" || !target) throw new Error(`Roguelike: showFloatingText(target, text, colour?) needs an object id, "item:<uid>" or the player start id (got ${String(target)})`);
      if (typeof text !== "string" || !text) throw new Error(`Roguelike: showFloatingText(target, text, colour?) needs text to be a non-empty string (got ${typeof text === "string" ? "an empty string" : typeof text})`);
      const hex = colour === undefined ? floatColours.neutral : normaliseHex(colour);
      if (!hex) throw new Error(`Roguelike: showFloatingText(target, text, colour?) needs colour to be a "#rrggbb" string (got ${String(colour)})`);
      const cur = current;
      if (!cur || destroyed) { console.warn("Roguelike: showFloatingText: no level loaded"); return false; }
      if (authoredEffects(cur, target) === null) { console.warn(`Roguelike: showFloatingText: no billboard "${target}" on this level`); return false; }
      // Ignores the project's "Floating numbers" setting: the host asked for this one.
      return cur.live.showFloatingText(liveEffectId(cur.level, target), text, hex) === true;
    },
    setEffects(target, stack) {
      if (stack !== null && !Array.isArray(stack)) throw new Error(`Roguelike: setEffects(target, stack) needs an array of effects or null (got ${typeof stack})`);
      const t = effectsTarget("setEffects", target);
      if (!t) return false;
      if (stack === null) { writeEffects(t.cur, target, null); return true; }
      const clean = normaliseEffects(stack);
      if (clean.length < stack.length) console.warn(`Roguelike: setEffects: ${stack.length - clean.length} entr${stack.length - clean.length === 1 ? "y" : "ies"} dropped (unknown type, not an object, or past ${MAX_EFFECTS})`);
      writeEffects(t.cur, target, clean);
      return true;
    },
    addEffect(target, effect, index) {
      if (!effect || typeof effect !== "object" || Array.isArray(effect)) throw new Error("Roguelike: addEffect(target, effect) needs an effect object like { type: \"outline\" }");
      if (index !== undefined && typeof index !== "number") throw new Error(`Roguelike: addEffect(target, effect, index) needs index to be a number (got ${typeof index})`);
      const t = effectsTarget("addEffect", target);
      if (!t) return null;
      if (!isEffectType(effect.type)) { console.warn(`Roguelike: addEffect: unknown effect type "${String(effect.type)}"`); return null; }
      if (t.stack.length >= MAX_EFFECTS) { console.warn(`Roguelike: addEffect: "${target}" already has ${MAX_EFFECTS} effects`); return null; }
      const id = isValidEffectId(effect.id) && !t.stack.some((e) => e.id === effect.id) ? effect.id : nextEffectId(t.stack);
      const entry = normaliseEffects([{ ...effect, id }])[0]!;
      const at = index === undefined || !Number.isFinite(index) ? t.stack.length : Math.min(t.stack.length, Math.max(0, Math.trunc(index)));
      const next = t.stack.slice();
      next.splice(at, 0, entry);
      writeEffects(t.cur, target, next);
      return id;
    },
    removeEffect(target, fxId) {
      return changeEffect("removeEffect", target, fxId, (st, id) => removeEffectFrom(st, id));
    },
    moveEffect(target, fxId, toIndex) {
      if (typeof toIndex !== "number" || Number.isNaN(toIndex)) throw new Error(`Roguelike: moveEffect(target, fxId, toIndex) needs toIndex to be a number (got ${String(toIndex)})`);
      return changeEffect("moveEffect", target, fxId, (st, id) => moveEffectTo(st, id, toIndex));
    },
    setEffectEnabled(target, fxId, enabled) {
      if (typeof enabled !== "boolean") throw new Error(`Roguelike: setEffectEnabled(target, fxId, enabled) needs enabled to be true or false (got ${String(enabled)})`);
      return changeEffect("setEffectEnabled", target, fxId, (st, id) => setEffectEnabledIn(st, id, enabled));
    },
    patchEffect(target, fxId, params) {
      if (!params || typeof params !== "object" || Array.isArray(params)) throw new Error("Roguelike: patchEffect(target, fxId, params) needs params to be an object like { amount: 0.5 }");
      return changeEffect("patchEffect", target, fxId, (st, id) => patchEffectParams(st, id, params));
    },
    setDeathEffect(monsterId, effect) {
      const cur = current;
      if (typeof monsterId !== "string" || !monsterId) { console.warn(`Roguelike: setDeathEffect(id, effect) needs a monster or furniture id (got ${String(monsterId)})`); return false; }
      if (!cur || destroyed) { console.warn("Roguelike: setDeathEffect: no level loaded"); return false; }
      const sub = deathSubject(cur.level, monsterId);
      // A piece id counts once its block has dropped it (and while the simulator still has it).
      if (!sub || (sub.kind === "piece" && !cur.sim.furnitureState(monsterId))) {
        console.warn(`Roguelike: setDeathEffect: no monster or destructible furniture "${monsterId}" on this level`);
        return false;
      }
      let value: DeathEffect | "none" | null;
      if (effect === null) value = null;
      else if (!effect || typeof effect !== "object" || Array.isArray(effect)) { console.warn("Roguelike: setDeathEffect: effect must be an object like { type: \"slice\" }, or null"); return false; }
      else if (effect.type === "none") value = "none";
      else {
        value = normaliseDeathEffect(effect);
        if (!value) { console.warn(`Roguelike: setDeathEffect: unknown death effect type "${String((effect as { type?: unknown }).type)}"`); return false; }
      }
      let map = deathByLevel.get(cur.level.id);
      if (value === null) { map?.delete(monsterId); return true; }
      if (!map) deathByLevel.set(cur.level.id, (map = new Map()));
      map.set(monsterId, value);
      return true;
    },
    getDeathEffect(monsterId) {
      const cur = current;
      if (typeof monsterId !== "string" || !monsterId || !cur || destroyed) return null;
      const e = effectiveDeath(cur.level, monsterId);
      return e ? structuredClone(e) : null;
    },
    getCanvas() { return current?.live.renderer.canvas ?? null; },
    clickAt(clientX, clientY) {
      if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) throw new Error("Roguelike: clickAt needs finite client coordinates (clientX, clientY)");
      const cur = current;
      if (!cur || dead || destroyed) return false;
      const outer = clickHit; // a listener may click again from inside this click: keep the outer's result
      clickHit = false;
      cur.live.dispatchClick(clientX, clientY);
      const hit = clickHit;
      clickHit = outer;
      return hit;
    },
    hoverAt(clientX, clientY) {
      if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) throw new Error("Roguelike: hoverAt needs finite client coordinates (clientX, clientY)");
      const cur = current;
      if (!cur || dead || destroyed) return null;
      const info = cur.live.dispatchHover(clientX, clientY);
      if (!info) return null;
      const j = judgeClick(cur, info, true);
      if (j.item) {
        const uid = j.id!.slice(ITEM_ID_PREFIX.length);
        const f = floorOf(cur).find((k) => k.item.uid === uid);
        if (!f) return null;
        return { kind: "item", uid, item: f.item, x: f.x, z: f.z, reachable: !paused && reachable(cur, f) };
      }
      let o: PlacedObject | undefined;
      // Falling-block pieces aren't in level.objects: pieceOf finds them too.
      if (j.id !== undefined) o = cur.level.objects.find((k) => k.id === j.id) ?? pieceOf(cur, j.id);
      else o = j.wallUsable[0] ?? j.wallOpen[0] ?? j.disarmTarget;
      if (!o) return null;
      // Mid-action only items act right away; "interact" waits for a free turn. A disarm click waits too.
      const disarming = j.kind === "disarm" && !!j.disarmTarget && j.disarmTarget.id === o.id && !busy && canAct();
      const ok = (j.kind === "interact" && canTask()) || disarming || (o.kind === "npc" && j.kind === "talk");
      const door = o.kind === "trap" ? cur.live.game.dungeon.doors.get(o.id) : undefined;
      const locked = !!door?.locked;
      const ns = o.kind === "npc" ? cur.sim.npcState(o.id) : undefined;
      const npcCanTalk = ns ? !combat && !talk && pickLine(normaliseDialogue(o.props.dialogue), new Set(ns.seen), (k) => tokens.get(k)) !== null : undefined;
      return describeHover({
        o, x: ns ? ns.x : j.id !== undefined ? j.cell.x : o.x, z: ns ? ns.z : j.id !== undefined ? j.cell.z : o.z,
        reachable: ok, party: playerCell(cur),
        trap: o.kind === "trap" ? cur.sim.stateOf(o.id) : undefined,
        disarmable: disarming, swinging: cur.blades.swinging(o.id),
        signReads: cur.sim.signState(o.id)?.reads,
        furniture: cur.sim.furnitureState(o.id),
        ...(clickDamage > 0 ? { smashable: ok && j.smash === o.id } : {}),
        monsterHp: cur.sim.monsterState(o.id)?.hp,
        monsterDormant: o.kind === "monster" && cur.sim.monsterState(o.id)?.dormant ? dormantOf(o) : null,
        monsterCharmed: o.kind === "monster" ? cur.sim.monsterState(o.id)?.charmed : undefined,
        monsterPoisoned: o.kind === "monster" ? cur.sim.monsterState(o.id)?.poisoned : undefined,
        loot: cur.sim.lootState(o.id),
        door: door ? { open: !!door.open, locked } : undefined,
        canUnlock: locked && (matchingKey(o, holds) !== null || tokenUnlocks(o, tokens.get) !== null),
        ...(npcCanTalk !== undefined ? { npcCanTalk } : {}),
      });
    },
    cellAt(clientX, clientY) {
      if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) throw new Error("Roguelike: cellAt needs finite client coordinates (clientX, clientY)");
      const cur = current;
      if (!cur || dead || destroyed) return null;
      const info = cur.live.dispatchHover(clientX, clientY);
      if (!info) return null;
      const id = info.entityId;
      if (id === undefined || id.startsWith(ITEM_ID_PREFIX)) return { x: Math.floor(info.cx), z: Math.floor(info.cz) };
      return { ...judgeClick(cur, info, true).cell, id };
    },
    markCells(cells) {
      if (!Array.isArray(cells)) throw new Error("Roguelike: markCells needs a list of cells like { x: 3, z: 5, colour: \"#ff8800\" }");
      const marks = new Map<string, Map<string, { x: number; z: number; color: string; opacity: number }>>();
      const cur = current;
      const seen = new Map<string, { x: number; z: number; color: string; opacity: number }>();
      for (const c of cells as readonly CellMark[]) {
        const { x, z } = requireCell(c, "markCells");
        const color = normaliseHex(c.colour);
        if (!color) throw new Error(`Roguelike: markCells colours are "#rrggbb" (got ${String(c.colour)})`);
        const opacity = c.opacity ?? 0.45;
        if (typeof opacity !== "number" || !Number.isFinite(opacity)) throw new Error("Roguelike: markCells opacity must be a number");
        seen.set(`${x},${z}`, { x, z, color, opacity: Math.max(0, Math.min(1, opacity)) });
      }
      if (!cur || destroyed) return;
      // The live level draws one opacity per layer.
      for (const [key, c] of seen) {
        if (c.x < 0 || c.z < 0 || c.x >= cur.level.width || c.z >= cur.level.height) continue;
        const layer = `marks:${c.opacity}`;
        if (!marks.has(layer)) marks.set(layer, new Map());
        marks.get(layer)!.set(key, c);
      }
      for (const layer of cur.marks ?? []) if (!marks.has(layer)) cur.live.setOverlay(layer, [], cur.level, true);
      for (const [layer, list] of marks) cur.live.setOverlay(layer, [...list.values()], cur.level, true);
      cur.marks = [...marks.keys()];
    },
    getDungeon() { return current?.live.game.dungeon ?? null; },
    getRoomGraph(levelId) {
      if (levelId !== undefined && typeof levelId !== "string") throw new Error("Roguelike: getRoomGraph(levelId) needs a level id string");
      if (destroyed) return null;
      const level = levelId === undefined ? current?.level : opts.levels(levelId);
      return level ? roomGraphView(level) : null;
    },
    getMinimap(colors) {
      if (colors !== undefined) {
        const next = resolveMinimapColors(minimapColors.hex, colors);
        if (Object.keys(next.hex).some((k) => next.hex[k as keyof MinimapColors] !== minimapColors.hex[k as keyof MinimapColors])) {
          minimapColors = next;
          minimapDirty = true;
        }
      }
      const cur = current;
      if (destroyed || !cur) return null;
      if (!minimap) {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = MINIMAP_SIZE;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Roguelike: getMinimap could not get a 2D context for its canvas");
        minimap = { canvas, ctx, image: ctx.createImageData(MINIMAP_SIZE, MINIMAP_SIZE) };
      }
      if (minimapDirty) {
        trackFog(cur);
        renderMinimap(minimapInput(cur), minimapColors.rgba, minimap.image.data);
        // putImageData replaces the canvas pixels outright (transparent cells included); the host's
        // drawImage of the canvas is what blends.
        minimap.ctx.putImageData(minimap.image, 0, 0);
        minimapDirty = false;
      }
      return minimap.canvas;
    },
    getState,
    destroy() {
      if (destroyed) return;
      closeTalk("level");
      destroyed = true;
      lookIn?.destroy();
      rest = null;
      if (rebuildTimer !== null) clearTimeout(rebuildTimer);
      rebuildTimer = null;
      if (partyDeathTimer !== null) { clearTimeout(partyDeathTimer); partyDeathTimer = null; }
      current?.live.cancelPartyDeath();
      const waiters = partyDeathWaiters;
      partyDeathWaiters = [];
      for (const w of waiters) w.reject(new Error("Roguelike: the session has been destroyed"));
      clock.stop();
      clearQueue();
      current?.live.destroy();
      current = null;
      exploredByLevel.clear();
      seenMonstersByLevel.clear();
      events.clear();
    },
  };
}
