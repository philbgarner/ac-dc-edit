/**
 * Turn-based trap/trigger simulator used by the first-person preview.
 * Pure (no DOM/atomic-core), deterministic given an Rng, and unit-tested.
 *
 * Model: triggers fire on player events; firing an object runs its effect
 * (if any) and then fires its outgoing links (after the trigger's delay).
 * Effects land on the trap's target cells (target.ts), hurting the player
 * and any monsters there; monsters roll HP from their hit dice. After the
 * player's turn, monsters act (see monsterPhase): they spot, chase, wander,
 * fight in melee and set off triggers meant for monsters.
 * Link actions can activate, toggle, enable/disable, open/close or lock/unlock targets,
 * so chains like plate → timer → darts → alarm fall out naturally.
 */
import { FLEE_STUMBLE, HEAL_BELOW, mindOf, reachOfMind, TOO_CLOSE, type MonsterMind } from "./monsterMind";
import type { CellRef, Facing, ItemDef, ItemSpell, Level, Link, PlacedObject, TriggerEvent } from "../model/types";
import { coinSprite, type CoinLook } from "../model/coins";
import { adHocItem, coinSlots, coinTier, deriveValue, gemTier, itemIdsOf, itemLookOf, placedItemGold, withCleanLook } from "../model/items";
import type { SpriteEffect } from "../model/spriteEffects";
import { articleFor, itemDisplayName, qualityValue, rollQuality, valueTierOf, type QualityId } from "../model/quality";
import { displayOf, dormantOf, getTrapType, isBladeTrap, isDestructible, isNpc, monsterAttackEvery, monsterMoveEvery, isShrine, isSign, npcLeashOf, npcMovementOf, npcName, npcRoomOf, npcSpeedOf, isTriggerType, MONSTER_BEHAVIOURS, questTokenOf, SIGN_CHANNEL, signReadOn, trapDamageType, type LevelCellValue, type MonsterBehaviour, type TrapTypeDef } from "./registry";
import type { TokenOp, TokenValue } from "../runtime/tokens";
import { parseDice, rollDice, rollDie, type Rng } from "./dice";
import { FACING_STEP, footprintCells, mountWallCell, onOpenSide, targetCells } from "./target";
import { detectChanceOf, detectRollOf, facedBy, isSpottable, isVisibleToParty, spotText } from "./detect";
import { overCheck, underCheck, type SkillCheck } from "./skillcheck";
import { disarmBlock, disarmChanceOf, disarmSetsOffOf, disarmText, type DisarmBlock } from "./disarm";
import { MAX_ROLL_ENERGY, rollCost, rollSettings, rollSides, stopsRoll, type Roll, type RollStop } from "./roll";
import { tooSteep } from "../model/maxStep";
import { sunkenPitCells } from "../model/pitFall";
import { pickPushCell } from "./sealPush";
import { droppedFurnitureOf, leavesDebris, sealBlockIdOf, sealPieceId, sealPieceIndex, sealPieceOf } from "./sealPiece";
import { scatter, unitStep, type FloorPoint } from "./scatter";
import { illusionBlocks, illusionLook, type IllusionLook } from "./illusion";
import { magicTargets, seeThroughText } from "./detectMagic";
import { fullCharges, spellDamageType, spellDice, spellNeedsTarget } from "../model/spells";
import { ANY_FLUID } from "../model/fluids";
import { givesLight, isPlacedLight, lightSwitch, startsLit } from "../model/lights";
import { DEFAULT_MELEE_DAMAGE_TYPE, damageTypeList, damageTypeOf, type DamageType, type Hit } from "../model/damage";
import { resistHit } from "../model/gear";
import { decode, encode } from "../runtime/snapshotCodec";
import { countedEvent, isTriggerEvent, legacyEvents, linkListens, linkListensTo, objectEvents, pairOf } from "./linkEvents";
import { hasTokenCondition, initialTokenSeen, isTokenTrigger, readTokenTrigger } from "./tokenTrigger";
import { gateInputs, gateOp, gateOrder, gateValue, inputKind, isGate, type GateOp } from "./gates";
import { spawnId, spawnOf, spawnTemplateOf } from "./spawn";
import { npcAllowed, npcStepOptions, pickNpcStep, type NpcBounds } from "./npcMove";
import { ignoresWards, isWard, isWardedCell, wardExitDistance, wardHolds, wardShields } from "./ward";
import { cloudSizeOf, fadeTurnsOf, GAS_THRESHOLD, gasMayEnter, gasVariant, type GasAt, type GasVariant } from "./gas";

export { FACING_STEP, footprintCells, targetCells, isVisibleToParty };

/** What a door should do. Door state itself lives in atomic-core (the preview applies these). */
export type DoorOp = "open" | "close" | "toggle" | "lock" | "unlock";

export type SimEventKind =
  | "trigger" | "effect" | "damage" | "monster" | "loot" | "message" | "teleport" | "state" | "broadcast"
  /** A quest token setter fired: the session applies `token` to its dictionary. */
  | "token"
  /** An Ending fired (`ending`). */
  | "ending"
  /** A melee attack roll that missed (hits are "monster" or "damage" events carrying `combat`). */
  | "combat"
  /** A monster stepped to a neighbouring cell (`move`). */
  | "move"
  /** A monster spotted the party for the first time. */
  | "alert"
  /** A monster joined (`engage.engaged` true) or left (false) the fight. Only on a change. */
  | "engage"
  /** A monster began a spell, cast it or lost it (`cast`). The damage is its own "damage" event. */
  | "cast"
  /** Destructible furniture took damage (`furniture`); on its last hit it is destroyed and drops its items. */
  | "furniture"
  /** A falling block's dropped furniture rolled one cell, or came to rest (`roll`). */
  | "roll";

/** One melee attack roll, party ↔ monster. Ids are "party" or a monster object id. */
export interface CombatRoll {
  /** "party": the party swung at a monster. "monster": a monster attacked the party. */
  by: "party" | "monster";
  attacker: string;
  target: string;
  /** The natural d20. */
  roll: number;
  /** Added to the roll (the party's attackBonus; 0 for monsters). */
  bonus: number;
  /** roll + bonus needed to hit (natural 20 always hits, natural 1 always misses). */
  needed: number;
  hit: boolean;
  /** Damage dealt (0 on a miss). */
  amount: number;
  /** A monster's shot from afar; absent for a blow. */
  ranged?: true;
}

/** A monster's spell. "begin": it lands on the monster's next action, unless the party is out of its sight or range then ("lost"). */
export interface MonsterCast {
  id: string;
  phase: "begin" | "cast" | "lost";
  /** The spell's name, else its item's. */
  spell: string;
  itemId: string;
  effect: "damage" | "heal";
  /** The HP a cast healing spell gave it. */
  healed?: number;
}

/** What the simulator needs to know about the party to fight (the session fills it from its stats). */
export interface Combatant {
  /** Descending armour class (OSE: 9 unarmoured). */
  ac: number;
  attackBonus: number;
  /** Damage dice, e.g. "1d6". */
  damage: string;
  /** The type of its melee damage; absent = slashing. */
  damageType?: DamageType;
  /** At 0 HP: it can't attack, and monsters don't attack it. */
  down?: boolean;
}

/** The party's id in combat rolls and skill checks. */
export const PARTY_ID = "party";

/** The default party, for callers that don't pass one: unarmoured, +0, 1d6. */
const DEFAULT_PARTY: Combatant = { ac: 9, attackBonus: 0, damage: "1d6", down: false };

/**
 * A visual effect for the host to draw (particles in the preview/runtime; see
 * src/runtime/trapFx.ts). `turns` absent = a one-shot burst, `0` = runs until
 * an event with `fxStop` for the same source, `n` = runs for n turns.
 */
export interface TrapFx {
  /** e.g. "gasPuff:poison", "gasCloud:acid", "flameWall", "projectile:fireball", "glyph:sleep", "darts". */
  preset: string;
  cells: CellRef[];
  /** Wall-mounted traps: the way the trap faces (it is mounted on the opposite wall, where the effect starts). */
  facing?: Facing;
  /** Projectiles: where they fly from and to. */
  from?: CellRef;
  to?: CellRef;
  turns?: number;
  /** Particle drift direction (one of FX_DIRECTIONS); absent = the effect's natural motion. */
  direction?: string;
  /** Particle speed multiplier; absent = 1. */
  speed?: number;
  /** gasCloud: each cell's gas mass, parallel to cells. */
  density?: number[];
}

export interface SimEvent {
  kind: SimEventKind;
  turn: number;
  text: string;
  sourceId?: string;
  /**
   * Set on a "trigger" event from a pressure plate, tripwire, wall button, lever, area trigger or
   * treasure tamper: which of its events went off (enter, leave, interact, tamper, on, off). Not set
   * for timers, receivers or glyphs.
   */
  event?: TriggerEvent;
  amount?: number;
  /** Set on every "damage", "monster" and "furniture" event. */
  damageType?: DamageType;
  /** On a "damage" or "monster" event: how much resistance (the party's gear, or the monster's own) took off the hit; absent when nothing. */
  resisted?: number;
  /** Set when a failed save means instant death (OSE "save or die"). */
  lethal?: boolean;
  /**
   * Set on a pit's "damage" event to the party: the party fell in and drops to the level below
   * after the damage, if the same cell on the next level (project order) is open (the session
   * decides). Never set on monster or furniture hits, nor when a save negated the damage (the
   * party caught the edge).
   */
  fall?: Record<string, never>;
  destination?: LevelCellValue;
  /** Broadcasts: the channel sent. */
  channel?: string;
  /** Broadcasts: the optional message (unadorned, unlike `text`). */
  message?: string;
  /** Ending events: the ending's own Name ("" = none) and Closing text ("" = none). */
  ending?: { name: string; message: string };
  /** Broadcasts: sound to play (file name in public/sfx/, or a URL). */
  sound?: string;
  /** Token events: which quest token to change, how, and the amount/value (the session owns the dictionary). */
  token?: { key: string; op: TokenOp; value: TokenValue };
  /** Teleports: the direction the player faces on arrival (unset = keep facing). */
  facing?: Facing;
  /** Set on state events that move or (un)lock a door object. */
  door?: { id: string; op: DoorOp };
  /**
   * Set when an illusory wall's look changes: `look` is what it shows now (see traps/illusion), and
   * `active` is true while it still stands (`look !== "open"`).
   */
  illusion?: { id: string; active: boolean; look: IllusionLook };
  /**
   * Set (on a "state" event) when a falling block's furniture piece spawns in its cell (`active`).
   * `push`: when it lands with the party on the cell, the adjacent open cell it must be moved to first
   * (the host shows the piece once that move is done). `cleared`: pieces this fall made the
   * simulator forget (debris under the new piece, and the block's own pieces that are gone with no
   * debris), present only when there are some: the host takes them off the level.
   */
  seal?: { id: string; active: boolean; push?: { x: number; z: number }; piece: string; cleared?: string[] };
  /** Set (on a "state" event) when a light (a placed Light, or furniture that gives light) went on or out: a link did it, or the host (setLight). */
  light?: { id: string; on: boolean; by: "link" | "host" };
  /** Set (on a "state" event) when a trap destroyer broke this blade trap for good. */
  broken?: { id: string };
  /** Set (on a "state" event) when the party disarmed this trap (Simulator.disarm). */
  disarmed?: { id: string };
  /**
   * Set (on an "effect" event) on the turn a blade trap goes off. The axe and spikes start their
   * three-frame swing now, and the axe's attack lands a turn later, on its fully extended frame. The
   * serrated disc (`spinTurns` set) slides half out and spins: it strikes on each of the next
   * `spinTurns` turns, stops half out for one turn, then retracts.
   */
  bladeSwing?: { id: string; spinTurns?: number };
  /** Set on a gas trap's release event: the puff the session adds to the level's gas (its cell, size in cells' worth, fade turns, gas type). */
  gas?: { x: number; z: number; size: number; fadeTurns: number; variant: GasVariant };
  /** Set on the first event of an effect as it goes off, once per firing; not on what it does on later turns. */
  fired?: true;
  /** A visual effect to start (attached to the first event an effect emits). */
  fx?: TrapFx;
  /** Stop the lingering effect started by this source id (e.g. a wall of flame dying down). */
  fxStop?: string;
  /**
   * Set when the party sees a hidden trap: "passive" (a Simulator.look roll succeeded, on a "message"
   * event), "trigger" (the trap was set off, on the first event its effect emits) or "magic"
   * (Simulator.detectMagic spotted a magical trap or saw through an Illusory monster, on a "state" event).
   */
  detected?: { id: string; trapType: string; x: number; z: number; how: "passive" | "trigger" | "magic" };
  /** Monster events: who was hurt, by how much, HP left and whether it died. */
  /** `amount` is the damage dealt (a failed save-or-die reports max HP); `lost`, the HP it actually lost (capped at what it had). */
  /** `dropped`: what it dropped on the floor, on the event that killed it, only when there was something. */
  monster?: { id: string; amount: number; lost?: number; hp: number; dead: boolean; dropped?: FloorItem[] };
  /** Loot events: what the container holds as the player opens it (gems are gp values). */
  loot?: LootFound;
  /** Melee: the attack roll behind this event (a "monster" hit, a "damage" hit or a "combat" miss). */
  combat?: CombatRoll;
  /** Move events: a monster stepped from one cell to the next. */
  move?: { id: string; from: CellRef; to: CellRef };
  /**
   * Roll events: dropped piece `id` rolled one cell (`from` to `to`, with the energy left), or came to
   * rest: `stopped` says why, and `from` and `to` are both the cell it rests on. `push`: the cell the
   * party was shoved to as the piece rolled into its cell (the host moves it there).
   */
  roll?: { id: string; from: CellRef; to: CellRef; energy: number; stopped?: RollStop; push?: CellRef };
  /** Set on a "cast" event. */
  cast?: MonsterCast;
  /** Engage events: a monster started (true) or stopped (false) fighting the party. */
  engage?: { id: string; engaged: boolean };
  /**
   * Furniture events: the destructible decoration hit, the damage it took (no saves), HP left,
   * whether this hit destroyed it, and (on destruction) the items it dropped onto the floor.
   */
  furniture?: { id: string; amount: number; hp: number; maxHp: number; destroyed: boolean; dropped: FloorItem[] };
  /**
   * Set (on a "state" event, `sourceId` = the link's source) when a link released a dormant monster:
   * the cell it now stands on and how it waited (`from`). An "absent" monster appears there (its
   * placed cell, else the nearest free cell within 3); an "inert" one wakes in place.
   */
  released?: { id: string; x: number; z: number; from: "absent" | "inert" };
  /** Set (on an "effect" event) when a thrown philter of love charmed this monster (Simulator.throwAt). */
  charm?: { id: string };
  /**
   * Set when a monster's poison changes: on the "effect" event when a thrown poison takes hold
   * (`turns` = 3), and on each "monster" event of a poison tick (`turns` = the turns left after it).
   */
  poison?: { id: string; turns: number };
}

export interface LootFound {
  id: string;
  /** Legacy: gold rolled on the first open only (0 on later opens). `entries` is the source of truth. */
  gold: number;
  /** Legacy: gem gp values rolled on the first open only (empty later). */
  gems: number[];
  /** Legacy: names of every rolled non-coin, non-gem entry on the first open only (empty later). */
  items: string[];
  /** What spilled out this time (copies): coins, then gems, then `itemIds`, then legacy text items. Empty on later opens. */
  entries: ItemFound[];
  /** Where each spilled entry landed on the floor (same order as `entries`). */
  spilled: FloorItem[];
  /** Always true on loot events (the container is open). */
  opened: boolean;
  /** True the first time this container is opened; later opens find it empty. */
  firstOpen: boolean;
}

/** One rolled item instance. `kind` is an ItemDef kind, or "coins" for the gold pile. */
export interface ItemFound {
  /** Unique per instance for the session (container id + counter); generated once at open time. */
  uid: string;
  /** Catalogue id, or null for coins, gems and ad-hoc text items. */
  defId: string | null;
  /** The full display name: article, quality word and the name in its quality symbols ("a masterful ☼ceramic vase☼"). Coins: "50 gp". */
  name: string;
  /** The name with no article or quality ("ceramic vase"). Absent on coins. */
  baseName?: string;
  /** The article `name` starts with ("a", "an", "" for none, or the item's custom one). Absent on coins. */
  article?: string;
  /** Variable-quality items only: the rolled quality ("ordinary" … "masterful"). */
  quality?: QualityId;
  /** Variable-quality items only: the quality's word ("" when ordinary). */
  qualityWord?: string;
  /** Variable-quality items only: the symbol wrapped around the name ("" when ordinary). */
  qualitySymbol?: string;
  sprite: string;
  kind: string;
  valueTier: number;
  /** Exact gp value (hidden from the player; show valueTier instead). */
  value: number;
  slots: number;
  /** Coins: the gp amount. */
  amount?: number;
  /**
   * True on a placed Item whose own sprite is set to "none": it lies on the floor (and can be picked
   * up) but is not drawn. `sprite` still holds the catalogue or coin sprite, for the inventory icon.
   * Hosts that draw floor items themselves must skip these.
   */
  noSprite?: boolean;
  /** Items with a spell: the castings left in this one (0 = spent). */
  charges?: number;
  /** Sprite tint (lowercase `#rrggbb`) copied from the catalogue item; absent = none. */
  tint?: string;
  /** Tint strength in (0, 1); absent = 1. */
  tintStrength?: number;
  /** Sprite effect stack copied from the catalogue item; absent = none. */
  effects?: SpriteEffect[];
}

/** A loot container's runtime state. Opening it spills everything onto the floor, so it holds nothing. */
export interface LootState {
  locked: boolean;
  opened: boolean;
}

/**
 * A destructible decoration's damage state (HP from its `hp` prop, default 1). Destroyed: it no
 * longer blocks movement or sight.
 */
export interface FurnitureState {
  hp: number;
  maxHp: number;
  destroyed: boolean;
}

/**
 * An item lying on the floor. `x`/`z` are continuous cell units: cell i spans [i, i+1) and its
 * centre is i + 0.5, so the item is in cell (Math.floor(x), Math.floor(z)).
 */
export interface FloorItem {
  item: ItemFound;
  x: number;
  z: number;
  /** The container (or destroyed furniture) it spilled out of (absent for dropped items). */
  sourceId?: string;
}

/** A coin pile's ItemFound fields for `gp` (name, value, tier, sprite, amount). `coins`: the project's coin sprites (default the item sheet's). */
export function coinFields(gp: number, coins?: CoinLook): Pick<ItemFound, "name" | "kind" | "valueTier" | "value" | "sprite" | "amount"> {
  return { name: `${gp} gp`, kind: "coins", valueTier: coinTier(gp), value: gp, sprite: coinSprite(gp, coins), amount: gp };
}

/**
 * A new instance of catalogue item `d`. Its base value is derived with `rng` (deriveValue); a
 * variable-quality item then rolls its quality at `depth` (one more draw) and takes the rolled
 * value, value tier and name. Other items draw nothing extra.
 */
export function itemFromDef(d: ItemDef, uid: string, rng: Rng, depth = 1): ItemFound {
  const base = deriveValue(d, rng);
  const extra = { ...(d.spell ? { charges: fullCharges(d.spell) } : {}), ...itemLookOf(d) };
  if (!d.variableQuality) {
    const parts = { baseName: d.name, article: d.article };
    return { uid, defId: d.id, name: itemDisplayName(parts), baseName: d.name, article: articleFor(parts), sprite: d.sprite, kind: d.kind, valueTier: d.valueTier, value: base, slots: d.slots, ...extra };
  }
  const q = rollQuality(depth, rng);
  const value = qualityValue(base, q);
  const parts = { baseName: d.name, article: d.article, quality: q.id };
  return {
    uid, defId: d.id, name: itemDisplayName(parts), baseName: d.name, article: articleFor(parts),
    quality: q.id, qualityWord: q.word, qualitySymbol: q.symbol,
    sprite: d.sprite, kind: d.kind, valueTier: valueTierOf(value), value, slots: d.slots, ...extra,
  };
}

/**
 * The level's placed Item objects as floor items, oldest (placement order) first: uid
 * `placed_<objectId>`, at the cell centre. A catalogue item uses its own `sprite` prop or the
 * def's sprite (value derived with `rng`, as loot rolls are); a blank `itemId` is a coin pile of
 * `gold` gp with the coin sprite for that amount. Items whose catalogue entry is gone are skipped.
 */
export function placedFloorItems(level: Level, itemById: ReadonlyMap<string, ItemDef>, rng: Rng, depth = 1, coins?: CoinLook): FloorItem[] {
  const out: FloorItem[] = [];
  for (const o of level.objects) {
    if (o.kind !== "item") continue;
    const own = typeof o.props.sprite === "string" ? o.props.sprite : "";
    const id = typeof o.props.itemId === "string" ? o.props.itemId : "";
    let item: ItemFound;
    const noSprite = o.props.sprite === null;
    if (id) {
      const d = itemById.get(id);
      if (!d) continue;
      item = itemFromDef(d, `placed_${o.id}`, rng, depth);
      if (own) item.sprite = own;
    } else {
      const gold = placedItemGold(o.props);
      item = { uid: `placed_${o.id}`, defId: null, ...coinFields(gold, coins), slots: 1, ...(own ? { sprite: own } : {}) };
    }
    if (noSprite) item.noSprite = true;
    out.push({ item, x: o.x + 0.5, z: o.z + 0.5, sourceId: o.id });
  }
  return out;
}

/** A rolled gem's base name ("a gem"). */
export const GEM_NAME = "gem";

/** OSE gem values: d20 1–4 10gp, 5–9 50gp, 10–15 100gp, 16–19 500gp, 20 1000gp. */
export function gemValue(d20: number): number {
  return d20 <= 4 ? 10 : d20 <= 9 ? 50 : d20 <= 15 ? 100 : d20 <= 19 ? 500 : 1000;
}

/** A monster's runtime state: hit points (rolled from its hit dice when the simulator is created) and where it is. */
export interface MonsterState {
  hp: number;
  maxHp: number;
  dead: boolean;
  /** Where it stands now (starts at its placed cell). */
  x: number;
  z: number;
  behaviour: MonsterBehaviour;
  /** Will attack and hunt the party (the `hostile` param, or provoked by being attacked). */
  hostile: boolean;
  /** Has spotted the party at least once. */
  alerted: boolean;
  /**
   * In a fight with the party (starts combat in the session). Set when a hostile monster that
   * sees the party is within its `engageRange` and its territory, or when the party attacks it;
   * cleared when it dies, gives up (walks home), loses track of the party or the party leaves
   * its territory. Static monsters never engage.
   */
  engaged: boolean;
  /**
   * Waiting to be released by a link (the `dormant` param is "absent" or "inert"). While dormant it
   * never acts, can't be hurt, targeted, engaged or seen; an "absent" one also isn't there at all
   * (doesn't block and isn't drawn). A link into it clears this (SimEvent `released`). Not patchable.
   */
  dormant: boolean;
  /** Turns of poison left (a thrown bottle of poison): 1 damage at the start of each of its turns. A new throw resets it to 3, never stacked. */
  poisoned: number;
  /**
   * Charmed (a thrown philter of love): never hostile, never attacks or engages, follows the party
   * (ignoring its leash and behaviour) and swaps places with it when walked into. Permanent; any
   * party attack (TurnInput.attack: a bump, click or interact) breaks it. Cleared on death.
   */
  charmed: boolean;
  /** It has begun a spell, which lands on its next action. Absent = no. */
  casting?: true;
  /** It is running from the party (its `fleesBelow`). Absent = no. */
  fleeing?: true;
}

/** Turns a thrown poison lasts. */
export const POISON_TURNS = 3;

export interface TurnInput {
  turn: number;
  player: CellRef;
  /** Player cell before this turn's move (same as `player` if they didn't move). */
  prev: CellRef;
  /** Set on turns where the player pressed interact: the cell they acted on (usually the faced cell). */
  interact?: CellRef | null;
  /** The interact was a click on a far cell (Click range): nothing underfoot is used or set off. A wall lever or button fires when `interact` is its mount wall cell and the party is on its open side. */
  interactRemote?: boolean;
  /** With `interactRemote`: only these wall levers/buttons (by id) may fire; the host judged their range, sight and open side. Omitted: any mounted on the interact cell. */
  interactWallIds?: readonly string[];
  /** Objects moved this turn (pushed furniture); they fire enter/leave on triggers set to who = "any". */
  movers?: { id: string; at: CellRef; prev: CellRef }[];
  /**
   * Set on turns where the party attacks (a bump, a click or an interact on a monster): the cell it
   * swings at. Resolved before anything else this turn, so a monster it kills never hits back. An
   * empty cell, or a dormant or dead monster, is ignored.
   */
  attack?: CellRef | null;
  /**
   * Can a monster step into this cell? The host's view of walls, closed doors and blocking objects
   * (other monsters and the player are checked by the simulator). Default: in bounds and not solid.
   */
  walkable?: (x: number, z: number) => boolean;
  /** Does this cell block sight (walls, closed doors)? Default: solid rock. */
  opaque?: (x: number, z: number) => boolean;
  /** The party's fighting stats. Default: unarmoured (AC 9), +0 to hit, 1d6 damage. */
  party?: Combatant;
  /** Monster ids in initiative order: these act first, in this order, then the rest in placement order. */
  order?: readonly string[];
  /** When set, only these monsters act this step (e.g. an opening strike). */
  only?: readonly string[];
  /**
   * Trap destroyers: the name of the trap-destroyer furniture currently on this cell (live
   * position, so pushed furniture counts), or undefined. Default: none anywhere.
   */
  destroyerAt?: (x: number, z: number) => string | undefined;
  /** The level's gas now (the session's gas world); monsters won't step into it. Default: no gas. */
  gasAt?: GasAt;
  /** Was there a closed door on this cell when the step began? It stops rolling furniture. Default: none anywhere. */
  doorShut?: (x: number, z: number) => boolean;
  /** The drawn fluid level on this cell (0 = dry); it slows rolling furniture. Default: dry everywhere. */
  fluidLevelAt?: (x: number, z: number) => number;
}

/** A trap or trigger's runtime state (see Simulator.stateOf). */
export interface ObjState {
  enabled: boolean;
  activations: number;
  spent: boolean;
  armedAt: number;
  /** Levers: on/off. Drains/doors: open. Rotating pieces: position. */
  on: boolean;
  open: boolean;
  position: number;
  /** Wall of flame: turn it started burning, and the turn it dies down (0 = not burning). */
  burnStart: number;
  burnUntil: number;
  /** Timers: the turn the running countdown fires on (absent when it isn't counting down). */
  pendingAt?: number;
  /** Blade traps: broken by a trap destroyer. Permanent: it never fires again. */
  broken: boolean;
  /**
   * A hidden trap the party has seen, for good: spotted by Simulator.look, set off, or (blades) swung
   * or jammed on a trap destroyer. Read-only: not in TrapStatePatch. Always false for traps that aren't hidden.
   */
  revealed: boolean;
  /**
   * Disarmed by the party (Simulator.disarm), for good: it never fires again, even from an
   * enable/toggle link. Also sets `spent` and clears `enabled`. A debugger may clear it (TrapStatePatch).
   */
  disarmed: boolean;
  /**
   * A falling block with Dropped furniture: its newest piece (`<id>~seal<n>` with n = `pieces`, see
   * traps/sealPiece) is standing. Destroying that piece clears it; re-arm and links don't. A
   * debugger may set it (a fresh piece drops, when the newest isn't standing) or clear it (the
   * newest piece goes, silently) with TrapStatePatch; the host re-syncs the cell.
   */
  sealed: boolean;
  /**
   * A falling block with Dropped furniture: how many pieces it has dropped (each fall drops one; the
   * newest is `<id>~seal<pieces>`). Read-only: not in TrapStatePatch. 0 for everything else.
   */
  pieces: number;
  /** Water sources with Run for (turns): turns poured since it last opened. Read-only: not in TrapStatePatch. 0 for everything else. */
  poured: number;
  /**
   * Illusory walls: shown see-through (Starts revealed) rather than as a solid wall while enabled;
   * see traps/illusion's illusionLook. Starts from Starts revealed; an enable link (or a debugger's
   * `enabled: true`) clears it, and so does revealing the wall (which also disables it: open floor).
   * Read-only: not in TrapStatePatch. Always false for everything else.
   */
  illusionRevealed: boolean;
  /**
   * Pressure plates / area triggers: their enter went off and nobody has left since (a leave link
   * may fire). Quest token triggers with a condition: their on went off and the condition still holds.
   * Read-only: not in TrapStatePatch. Always false for everything else.
   */
  held: boolean;
  /**
   * Pressure plates set to who "water": fluid at or above the plate's level is on its cell now
   * (see Simulator.fluidPlates). Read-only: not in TrapStatePatch. Always false for everything else;
   * older snapshots without it restore as false.
   */
  wet: boolean;
  /**
   * Quest token triggers: what it last saw (the encoded token value, or "1"/"0" for a condition; see
   * Simulator.checkTokens). Read-only: not in TrapStatePatch. Always "" for everything else; older
   * snapshots without it start from the starting tokens.
   */
  tokenSeen: string;
}

/** What the fluid on a cell is now (the drawn level, whole levels) for Simulator.fluidPlates; null = no visible fluid. */
export type FluidLevelAt = (x: number, z: number) => { type: string; level: number } | null;

/** A copy of a trap's runtime state, as debuggers see it. */
export type TrapState = ObjState;

/** The monster state fields a debugger may change (Simulator.patchMonster). */
export type MonsterPatch = Partial<Pick<MonsterState, "hp" | "maxHp" | "dead" | "x" | "z" | "hostile" | "alerted" | "engaged" | "poisoned" | "charmed">>;

/** The trap state fields a debugger may change (Simulator.patchState on a trap). */
export type TrapStatePatch = Partial<Pick<ObjState, "enabled" | "spent" | "activations" | "on" | "open" | "position" | "armedAt" | "broken" | "disarmed" | "sealed">>;

/** The loot state fields a debugger may change (Simulator.patchState on a loot container). */
export type LootStatePatch = Partial<LootState>;

/**
 * The furniture state fields a debugger may change (Simulator.patchState on a decoration). hp is
 * clamped to 0..maxHp; hp 0 or destroyed true destroys it silently (no drops, links or event);
 * destroyed false revives it with at least 1 HP.
 */
export type FurnitureStatePatch = Partial<Pick<FurnitureState, "hp" | "destroyed">>;

const TRAP_PATCH_BOOLS = ["enabled", "spent", "on", "open", "broken", "disarmed", "sealed"] as const;
const TRAP_PATCH_INTS = ["activations", "position", "armedAt"] as const;
const MONSTER_PATCH_KEYS = ["hp", "maxHp", "dead", "x", "z", "hostile", "alerted", "engaged", "poisoned", "charmed"] as const;

/** Who an effect lands on. */
type Victims = { player: boolean; monsters: PlacedObject[]; furniture: PlacedObject[] };

interface Pending {
  at: number;
  /** "strike": an axe blade's attack, resolved on its fully extended frame (the turn after it fires). */
  kind: "links" | "timer" | "strike";
  id: string;
  /** "strike" of a serrated disc: which spin turn this is (1 = the first; absent = 1, as in older saves). */
  n?: number;
  /**
   * "links" of a trigger: the event that went off (only links listening to it fire). Absent on
   * effects, timers and receivers (all links fire) and in older saves (the source's main event).
   */
  event?: TriggerEvent;
  /** "links" of a quest token trigger into logic gates (see PendingGates). */
  gates?: PendingGates;
}

/**
 * How a quest token trigger's firing reaches logic gates, when not as its event says. "pulse": as a
 * momentary input (it was set off while its condition isn't met). "only": the gates' inputs alone
 * change, no other link fires (a repeat the loop guard stopped).
 */
type PendingGates = "pulse" | "only";

/** A trigger's per-link events (see traps/linkEvents), worked out once per level. */
interface TriggerInfo {
  /** The events it offers (its type's, then per-object legacy ones). */
  events: readonly TriggerEvent[];
  /** The event that counts (fire once, max activations, reveal). */
  counted: TriggerEvent;
  /** enter/leave or on/off, else null. */
  pair: readonly [TriggerEvent, TriggerEvent] | null;
  /** Per-object legacy events (each counted on its own). */
  extras: ReadonlySet<TriggerEvent>;
}

/**
 * A logic gate's input memory (SimState.gates; its output is ObjState.on). A Map keyed by source id,
 * so a snapshot keeps it whole.
 */
export interface GateState {
  /** Source id → the last turn the input counts as on (Infinity = on until a release, or for good; -1 = off). */
  inputs: Map<string, number>;
  /** Needs evaluating at the next settle. */
  dirty: boolean;
  /** Turn of its last output change (-1 = never), for the once-per-turn rule. */
  changedAt: number;
}

/** What Simulator.gateState returns. */
export interface GateView {
  op: GateOp;
  inputs: { from: string; on: boolean; until?: number }[];
}

/** A sign's runtime state (see Simulator.signState). */
export interface SignState {
  /** How many times it has been read (reads blocked by Repeats / Max reads don't count). */
  reads: number;
}

/** What Simulator.disarm did. */
export interface DisarmOutcome {
  outcome: "success" | "fail" | "setoff" | "refused";
  /** Why it was refused (outcome "refused" only). */
  block?: DisarmBlock;
  events: SimEvent[];
  /** The Disarm chance (in 6) the attempt was made against. */
  chance: number;
  /** The d6 rolled (absent when the host supplied the result, or the attempt was refused). */
  rolled?: number;
}

export interface Simulator {
  step(input: TurnInput): SimEvent[];
  /**
   * Detection: the party just entered `player` (a move, or arriving on the level) or turned in
   * place to `facing`. Rolls 1d6 on the simulator's rng for each hidden, unseen, unspent, unbroken
   * trap whose footprint covers the faced cell (or the faced wall, for wall traps), in placement
   * order; a roll <= its Detect chance reveals it (`revealed`) and returns a "state" event with
   * `detected` (how "passive"). Chance 0 never spots and 6 always does, with no rng used. Every
   * call is a fresh roll. Changes nothing else; `turn` is only stamped on the events.
   */
  look(input: { turn: number; player: CellRef; facing: Facing }): SimEvent[];
  /** A sign's read count, or undefined if `id` isn't a sign on this level. A copy. */
  signState(id: string): Readonly<SignState> | undefined;
  /** Read-only view of an object's runtime state (for the debug overlay / tests). */
  stateOf(id: string): Readonly<ObjState> | undefined;
  /**
   * A logic gate's operation and inputs (one per source linked into it, in link order): whether each
   * counts as on now, and `until` (the last turn it counts) for a momentary input that hasn't run out
   * and isn't latched. Its output is `stateOf(id).on`. undefined if `id` isn't a gate on this level.
   */
  gateState(id: string): GateView | undefined;
  /** A monster's hit points and position, or undefined if `id` isn't a monster on this level. */
  monsterState(id: string): Readonly<MonsterState> | undefined;
  /** The id of the living, released (not dormant) monster standing on a cell, if any. */
  monsterAt(cell: CellRef): string | undefined;
  /**
   * The id of the monster holding a cell (it blocks movement there), if any: like monsterAt, but an
   * inert dormant monster counts too (an absent one doesn't), and so does a held corpse (holdCell).
   * With no monster there, the NPC standing on it (NPCs block cells but are never targets).
   */
  occupantAt(cell: CellRef): string | undefined;
  /** An NPC's position and the lines it has played (copies), or undefined if `id` isn't an NPC on this level, or one that is gone. */
  npcState(id: string): Readonly<{ x: number; z: number; seen: readonly string[] }> | undefined;
  /** The id of the NPC standing on `cell`, if any. */
  npcAt(cell: CellRef): string | undefined;
  /** NPC `id` is gone from now on (kept in snapshots): it stands nowhere and holds no cell. False for an unknown one or one already gone. No event, no rng. */
  removeNpc(id: string): boolean;
  /** Remember that NPC `id` played line `lineId` (for `once` lines). No event, no rng; unknown ids are ignored. */
  markLineSeen(id: string, lineId: string): void;
  /** A dead monster's corpse holds its cell from now on (see SimulatorOptions.holdsCellOnDeath); a no-op for a living or unknown one. No event, no rng. */
  holdCell(id: string): void;
  /** A held corpse stops holding its cell. No event, no rng. */
  releaseCell(id: string): void;
  /**
   * Destroyed furniture keeps blocking its cell (the session's death effect still playing on the
   * intact sprite) until `releaseFurniture(id)`: monster pathing and steps, a falling-block piece's
   * blocking and released monsters' placement treat it as standing. Everything else (links, signs,
   * trap destroyers, smashing, plates, sight) still sees it destroyed. A no-op unless the piece is
   * destroyed and blocks movement. Never in snapshot(): a restored game has the cell free. No event,
   * no rng, never throws.
   */
  holdFurniture(id: string): void;
  /** Held destroyed furniture stops blocking its cell. No event, no rng, never throws. */
  releaseFurniture(id: string): void;
  /** Ids of the living monsters engaged with the party, in placement order. */
  engaged(): string[];
  /**
   * Every ambush copy spawned on this level (dead ones too), in spawn order: monsters with ids
   * `<templateId>~spawn<n>` (see traps/spawn) that aren't in the level's objects.
   */
  spawned(): PlacedObject[];
  /**
   * Spawn a fresh copy of the placed monster `templateId` (a rest point's ambush) near `party`: a
   * free cell (as for a released monster) at path distance 2-3, else 4-6, else 1, picked on the rng.
   * The copy is awake, hostile and chasing, with fresh HP rolled from the template's hit dice, and
   * heads for `party`. Returns it, or undefined (no rng used) when no cell is free. Emits no event.
   * Throws if `templateId` isn't a placed monster.
   */
  spawnMonster(templateId: string, party: CellRef, turn: number): PlacedObject | undefined;
  /** A loot container's state, or undefined if `id` isn't loot on this level. */
  lootState(id: string): Readonly<LootState> | undefined;
  /**
   * A destructible decoration's damage state, or a piece a falling block has dropped (`<blockId>~seal<n>`,
   * destructible or not); undefined for anything else, and for a piece the simulator has forgotten
   * (removed by a debugger, or gone with no debris: see pieceIds). A copy.
   */
  furnitureState(id: string): Readonly<FurnitureState> | undefined;
  /** Is this falling block's piece rolling (dropped with Roll energy, not yet at rest, not destroyed)? It can't be pushed while it does. */
  rolling(id: string): boolean;
  /**
   * The ids of falling block `blockId`'s pieces that still have state (standing, or destroyed and
   * left as debris), in drop order. A piece removed by a debugger is forgotten at once; one destroyed
   * with no debris, and debris on the block's cell, when a block next drops a piece there. `[]` for
   * anything that isn't a falling block with Dropped furniture. A copy.
   */
  pieceIds(blockId: string): string[];
  /** Everything lying on this level's floor (copies), oldest first. */
  floorItems(): FloorItem[];
  /** Pick items up off the floor by uid; returns the ones found (unknown uids are ignored). */
  pickUp(uids: readonly string[]): ItemFound[];
  /** Put items down in the half of cell `at` towards `dir` (a unit step, e.g. the player's facing). */
  dropItems(items: readonly ItemFound[], at: CellRef, dir: CellRef): FloorItem[];
  /**
   * Change how many gp a coin pile on the floor holds (a partial pickup leaves the rest), keeping
   * its uid and position; its name, value, tier and (unless it has its own sprite) sprite follow.
   * Returns the updated copy, or undefined for an unknown uid, a non-coin item or an amount below 1.
   */
  setFloorAmount(uid: string, amount: number): FloorItem | undefined;
  /**
   * The party tries to disarm trap `id` (see traps/disarm.ts for the rules; throws on an unknown id).
   * Re-checks that it is visible and disarmable (`outcome` "refused", `block` says why, nothing
   * changes, no rng used). Otherwise rolls 1d6 on the simulator's rng: <= the Disarm chance
   * succeeds (6 always does); `opts.result` replaces the roll (no rng used) but not a chance of 0.
   * "success": disarmed, disabled and spent for good, one "state" event with `disarmed`, no links
   * fire. "fail": "You fail to disarm it."; the trap stays armed. "setoff": a failure on a trap with
   * "Sets off on failed disarm": it fires as `fire` would (its events follow the fail line).
   * `swinging`: a blade trap is mid-swing, so it can't be disarmed. `player`: where the party stands.
   */
  disarm(id: string, turn: number, player: CellRef, opts?: { result?: boolean; swinging?: boolean }): DisarmOutcome;
  /**
   * The host deals `amount` damage (a whole number of 1 or more, already validated) to destructible
   * furniture `id`: a placed decoration or a falling block's piece. No roll, no save. At 0 HP it is
   * destroyed as a trap would destroy it (drops, links; delayed links due now land too). The
   * `furniture` event has no sourceId. Throws unless `id` is destructible furniture on this level;
   * returns no events if it is already destroyed. `player`: where the party stands. `type`: the hit's damage
   * type (default slashing).
   */
  damageFurniture(id: string, amount: number, turn: number, player: CellRef, type?: DamageType): SimEvent[];
  /**
   * The host deals `amount` damage (a whole number of 1 or more, already validated) to monster `id`: no roll, no save,
   * its resistance counts. A kill is like any other (drops, deathChannel). `provoke`: it turns on the party, as after a
   * party attack; else it takes it as from a trap. The `monster` event has no sourceId. Throws unless `id` is a living,
   * released monster on this level. `player`: where the party stands.
   */
  damageMonster(id: string, amount: number, turn: number, player: CellRef, type: DamageType, provoke: boolean): SimEvent[];
  /**
   * The host heals monster or destructible furniture `id` by up to `amount` HP. Returns what it gained, with its HP
   * after; undefined for anything else, the dead and the destroyed. No event.
   */
  heal(id: string, amount: number): { healed: number; hp: number; maxHp: number } | undefined;
  /** Is the light `id` (a placed Light, or furniture that gives light) lit? False once destroyed; undefined if it isn't a light. */
  lightOn(id: string): boolean | undefined;
  /** The host lights `id` or puts it out. No events if nothing changes (already so, destroyed, or not a light). `turn` is only stamped on the event. */
  setLight(id: string, on: boolean, turn: number): SimEvent[];
  /**
   * The party walked into `cell` and was stopped: a blocking (Blocks movement) Illusory Wall there
   * that still stands (a solid wall or a see-through barrier) and is "Revealed by touch" opens fully
   * (events carry `illusion: { active: false, look: "open" }`). Anything else (detect magic, never,
   * a non-blocking or open wall) does nothing and returns no events.
   */
  bump(cell: CellRef, turn: number): SimEvent[];
  /**
   * The party detects magic (see traps/detectMagic): `inReach(x, z)` says which cells it reaches
   * (the host's line-of-sight pass), `player` is where it stands. In placement order, per kind:
   * illusory walls Revealed by detect magic open fully (as bump(): `illusion` with look "open");
   * hidden magical traps are spotted with no roll (Detect chance ignored; a "state" event with
   * `detected` how "magic" and their spot text; they stay armed); magical Illusory monsters are
   * spotted and disarmed for good (disabled, spent, one "state" event with `detected` how "magic"
   * and `disarmed`). No rng used, no links fire. Nothing in reach: no events.
   */
  detectMagic(inReach: (x: number, z: number) => boolean, turn: number, player: CellRef): SimEvent[];
  /**
   * Manually fire an object (e.g. from a debug click). `player` = where the player is now (for who
   * gets hurt). A logic gate can't be fired: it follows its inputs (only a "message" event).
   */
  fire(id: string, turn: number, player?: CellRef): SimEvent[];
  /** Fire every Receiver on a channel, as if a Broadcast went off (e.g. sent by the host game). */
  broadcast(channel: string, turn: number, player?: CellRef): SimEvent[];
  /**
   * Water pressure plates (who "water"): each fires its enter event when the fluid on its cell
   * (`levelAt`, a drawn level and a type id) rises to its Water level or deeper (of its Fluid type,
   * or any), and its leave event when it falls below. Run once a turn after the fluid has stepped.
   * Pure: the session supplies `levelAt`. `player` as for `fire`.
   */
  fluidPlates(turn: number, levelAt: FluidLevelAt, player?: CellRef): SimEvent[];
  /**
   * Quest token triggers: each whose token (or condition) reads differently from what it last saw goes
   * off (with a condition: on or off). What it saw is recorded even when it can't fire. `fired` bounds
   * one chain of changes: pass the same set while re-checking after settling the returned events, and a
   * trigger that would repeat an event only logs "token loop, stopped". Changes nothing and returns []
   * when nothing differs. `player` as for `fire`; `surroundings`: the level's walkability and trap
   * destroyers now, as in TurnInput (a check on arrival comes before the level's first step here).
   */
  checkTokens(turn: number, getToken: (key: string) => TokenValue | undefined, fired: Set<string>, player?: CellRef, surroundings?: Pick<TurnInput, "walkable" | "destroyerAt">): SimEvent[];
  /**
   * These water sources added fluid this turn. Counts one turn for each that has Run for (turns)
   * above 0 and is open; on the last one it closes (a "state" event, "stops flowing"). Fires no links.
   */
  sourcesPoured(turn: number, ids: readonly string[], player?: CellRef): SimEvent[];
  /**
   * Gas clouds hurt whoever ends the turn in them: for each gas trap (level order), the party, active
   * monsters and destructible furniture on cells where `gasAt` names that trap with density ≥ GAS_THRESHOLD
   * are gassed once (save per victim; one damage roll). Run once a turn after the session's gas step.
   * Pure: the session supplies `gasAt`. `player` as for `fire`.
   */
  gasExposure(turn: number, gasAt: GasAt, player?: CellRef): SimEvent[];
  /**
   * Debugger: change a monster's runtime state. Validated first (nothing changes on a throw):
   * hp is clamped to 0..maxHp, hp 0 (or dead) kills it and a kill clears engaged, reviving one at
   * 0 HP gives it full HP, x/z must be an open in-bounds cell with no other living monster.
   * Returns a copy of the new state. Throws (with a message to show) on a bad id or value.
   */
  patchMonster(id: string, patch: MonsterPatch): MonsterState;
  /**
   * The party throws a potion at active monster `id` (alive, not dormant; throws otherwise). The
   * throw always hits: no to-hit roll. "poison": 1d4 damage (sim rng),
   * then, if it lives, poisoned for 3 of its turns (reset, not stacked); an uncharmed monster is
   * provoked and (unless static) engaged as by a party attack, a charmed one stays charmed. "charm":
   * charmed, not hostile, disengaged. `player`: where the party stands.
   */
  throwAt(id: string, effect: "poison" | "charm", turn: number, player?: CellRef): SimEvent[];
  /**
   * The party's spell lands on active monster `id` (alive, not dormant; throws otherwise) and on the hostile
   * ones standing on `burst` cells. It always hits. "damage" and "poison" roll the dice once for all of them;
   * poison then poisons as throwAt does; "charm" charms. Whoever is hurt is provoked and (unless static)
   * engaged as by a party attack. `player`: where the party stands, and the bolt starts. A cell in place of the id:
   * the spell lands there, and only those on `burst` cells are hit, if any.
   */
  castAt(at: string | CellRef, spell: Pick<ItemSpell, "effect" | "dice" | "damageType">, burst: readonly CellRef[], turn: number, player: CellRef): SimEvent[];
  /**
   * The party walks into charmed monster `id`: it moves to `partyCell` (the party's cell; a "move"
   * event) and triggers set to who = monster or any go off under it, as for a pushed monster. Throws
   * unless it is active and charmed.
   */
  swapWithParty(id: string, partyCell: CellRef, turn: number): SimEvent[];
  /**
   * Debugger: change a trap's (TrapStatePatch), a loot container's (LootStatePatch) or a
   * decoration's (FurnitureStatePatch) runtime state. Validated first; returns a copy of the new
   * state (a trap's `hit` set as an array). Throws on an unknown id, a key that doesn't apply, or a
   * bad value. Destroying furniture here is silent: no drops, links or events.
   */
  patchState(id: string, patch: TrapStatePatch | LootStatePatch | FurnitureStatePatch): TrapState | LootState | FurnitureState;
  /**
   * Everything this simulator has changed (its SimState) as plain JSON data: Maps, Sets and
   * Infinity are tagged (see runtime/snapshotCodec). Pass it back as `SimulatorOptions.from`.
   */
  snapshot(): unknown;
  /**
   * A serrated disc mid-cycle (strikes still pending): the turn it fired and its spin turns, so a
   * rebuilt level (checkpoint restore, revisit) can pick its animation back up. Undefined otherwise.
   */
  discSpin(id: string): { firedTurn: number; spinTurns: number } | undefined;
}

const MAX_CHAIN_DEPTH = 32;

// ── Restoring a snapshot ───────────────────────────────────────────────────────

type ValueKind = "null" | "number" | "string" | "boolean" | "array" | "map" | "set" | "bytes" | "object" | "other";

function kindOf(v: unknown): ValueKind {
  if (v === null) return "null";
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return typeof v as ValueKind;
  if (Array.isArray(v)) return "array";
  if (v instanceof Map) return "map";
  if (v instanceof Set) return "set";
  if (v instanceof Uint8Array) return "bytes";
  return typeof v === "object" ? "object" : "other";
}

const isRecord = (v: unknown): v is Record<string, unknown> => kindOf(v) === "object";

/**
 * Check that `got` has the same type as `fresh` (null may stand where `fresh` is null or an object,
 * e.g. a remembered cell) and merge plain objects field by field: fields the snapshot lacks keep
 * their fresh value (a state field added since), extra plain fields (optional ones such as a timer's
 * `pendingAt`) are kept. Sets must hold strings or numbers.
 */
function mergeValue(fresh: unknown, got: unknown, where: () => string): unknown {
  const fk = kindOf(fresh), gk = kindOf(got);
  if (fk === "null" ? gk !== "null" && gk !== "object" : gk !== fk && !(gk === "null" && fk === "object")) {
    throw new Error(`Roguelike: checkpoint data has the wrong type at ${where()} (expected ${fk}, got ${gk})`);
  }
  if (gk === "set" && ![...(got as Set<unknown>)].every((x) => typeof x === "string" || typeof x === "number")) {
    throw new Error(`Roguelike: checkpoint data has a bad set at ${where()}`);
  }
  if (fk !== "object" || gk !== "object") return got;
  const f = fresh as Record<string, unknown>, g = got as Record<string, unknown>;
  const out: Record<string, unknown> = { ...f };
  for (const k of Object.keys(g)) {
    if (Object.prototype.hasOwnProperty.call(f, k)) out[k] = mergeValue(f[k], g[k], () => `${where()}.${k}`);
    else {
      const k2 = kindOf(g[k]);
      if (k2 !== "number" && k2 !== "string" && k2 !== "boolean" && k2 !== "null") throw new Error(`Roguelike: checkpoint data has an unexpected field at ${where()}.${k}`);
      out[k] = g[k];
    }
  }
  return out;
}

const PENDING_KINDS: readonly string[] = ["links", "timer", "strike"];

/** MonsterState fields of removed mechanics an older snapshot may still hold; restore drops them. */
const LEGACY_MONSTER_KEYS: readonly string[] = ["bleeding", "staggered", "aggro", "aggroRound", "aggroDmg", "rivalDmg"];
/**
 * ObjState fields an older snapshot may still hold; restore drops them: the removed lingering gas's,
 * and the `ward`/`gas` markers restore once used to forget a deleted ward or gas trap.
 */
const LEGACY_STATE_KEYS: readonly string[] = ["lingerStart", "lingerUntil", "hit", "ward", "gas"];

/**
 * The SimState a snapshot describes, merged over a freshly built one (`fresh`) and validated. Saved
 * data for an object the level no longer has (its state, pending entries and gate inputs) is
 * forgotten; only a value of the wrong type, or a non-string id, throws a readable Error. `fresh`
 * itself isn't changed, so the caller only applies the result when everything checked out.
 */
function restoredState(fresh: SimState, raw: unknown, level: Level, isPiece: (id: string) => boolean, ignoreIds?: ReadonlySet<string>): SimState {
  const decoded = decode(raw);
  const levelName = level.name || level.id;
  if (!isRecord(decoded)) throw new Error(`Roguelike: checkpoint data for level "${levelName}" isn't a simulator snapshot`);
  const unknownObject = (id: unknown) => new Error(`Roguelike: checkpoint data doesn't match level "${levelName}" (unknown object ${String(id)})`);
  const at = (k: string) => () => `level "${levelName}" ${k}`;
  const next: Record<string, unknown> = { ...fresh };
  for (const key of Object.keys(fresh) as (keyof SimState)[]) {
    if (!Object.prototype.hasOwnProperty.call(decoded, key)) continue;
    const f = fresh[key] as unknown, g = decoded[key];
    if (f instanceof Map) {
      if (!(g instanceof Map)) throw new Error(`Roguelike: checkpoint data has the wrong type at ${at(key)()} (expected map)`);
      const merged = new Map(f);
      for (const [id, v0] of g) {
        let v: unknown = v0;
        if (typeof id !== "string") throw unknownObject(id);
        // An object a load migration removed (a dropped trap type): its saved state is skipped.
        if (ignoreIds?.has(id)) continue;
        // Every Map in SimState is keyed by object id: an entry whose id a fresh build doesn't have
        // (an object deleted since the save, or no longer of that kind) is forgotten, so a checkpoint
        // keeps loading after the level is edited. A falling block's dropped piece (none exist on a
        // fresh level) is the exception: merged over a blank state; the caller forgets the ones its
        // block no longer has.
        if (!f.has(id)) {
          if (key === "furniture" && isPiece(id)) merged.set(id, mergeValue({ hp: 1, maxHp: 1, destroyed: false }, v, at(`${key} ${id}`)));
          continue;
        }
        // A snapshot from before numbered falling-block pieces: a piece in place is piece 1.
        if (key === "state" && isRecord(v) && !Object.prototype.hasOwnProperty.call(v, "pieces")) v = { ...v, pieces: v.sealed === true ? 1 : 0 };
        // A snapshot from before gas clouds: the lingering gas fields (its `hit` is a Set mergeValue would reject) are dropped.
        if (key === "state" && isRecord(v) && LEGACY_STATE_KEYS.some((k) => Object.prototype.hasOwnProperty.call(v, k))) {
          v = Object.fromEntries(Object.entries(v).filter(([k]) => !LEGACY_STATE_KEYS.includes(k)));
        }
        merged.set(id, mergeValue(f.get(id), v, at(`${key} ${id}`)));
      }
      next[key] = merged;
    } else {
      next[key] = mergeValue(f, g, at(key));
    }
  }
  const S = next as unknown as SimState;
  // Only ever true: anything else reads as "it is there".
  for (const n of S.npcs.values()) if (n.gone !== true) delete n.gone;
  const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  const cellOk = (c: unknown) => isRecord(c) && Number.isInteger(c.x) && Number.isInteger(c.z);
  for (const [i, p] of (S.pending as unknown[]).entries()) {
    if (!isRecord(p) || !finite(p.at) || typeof p.kind !== "string" || !PENDING_KINDS.includes(p.kind) || typeof p.id !== "string"
      || (p.n !== undefined && !(Number.isInteger(p.n) && (p.n as number) >= 1))
      || (p.event !== undefined && !isTriggerEvent(p.event))) {
      throw new Error(`Roguelike: checkpoint data has a bad pending entry at level "${levelName}" pending[${i}]`);
    }
  }
  // Pending entries (delayed links, timers, strikes) of an object forgotten above go with it.
  S.pending = S.pending.filter((p) => !ignoreIds?.has(p.id) && (S.state.has(p.id) || S.signStates.has(p.id)));
  for (const [i, r] of (S.rolls as unknown[]).entries()) {
    if (!isRecord(r) || typeof r.id !== "string" || typeof r.blockId !== "string" || !Number.isInteger(r.dir) || (r.dir as number) < 0 || (r.dir as number) > 3
      || !finite(r.energy) || !finite(r.at)) {
      throw new Error(`Roguelike: checkpoint data has a bad roll at level "${levelName}" rolls[${i}]`);
    }
  }
  for (const [i, f] of (S.floor as unknown[]).entries()) {
    if (!isRecord(f) || !finite(f.x) || !finite(f.z) || !isRecord(f.item) || typeof f.item.uid !== "string" || typeof f.item.name !== "string"
      || (f.sourceId !== undefined && typeof f.sourceId !== "string")) {
      throw new Error(`Roguelike: checkpoint data has a bad floor item at level "${levelName}" floor[${i}]`);
    }
    f.item = withCleanLook(f.item as unknown as ItemFound); // a hand-edited look is cleaned; an old save has none
  }
  if (S.lastPlayer !== null && !cellOk(S.lastPlayer)) throw new Error(`Roguelike: checkpoint data has a bad player cell at level "${levelName}"`);
  // Fields older snapshots carry for mechanics that are gone (bleed, stagger, aggro): dropped.
  for (const m of S.monsters.values()) for (const k of LEGACY_MONSTER_KEYS) delete (m as unknown as Record<string, unknown>)[k];
  for (const [id, m] of S.monsters) {
    if (!Number.isInteger(m.x) || !Number.isInteger(m.z) || m.x < 0 || m.z < 0 || m.x >= level.width || m.z >= level.height) {
      throw new Error(`Roguelike: checkpoint data puts monster ${id} outside level "${levelName}"`);
    }
    if (!(MONSTER_BEHAVIOURS as readonly string[]).includes(m.behaviour)) throw new Error(`Roguelike: checkpoint data has a bad behaviour for monster ${id}`);
    if (typeof m.dormant !== "boolean") throw new Error(`Roguelike: checkpoint data has a bad dormant flag for monster ${id}`);
    if (typeof m.charmed !== "boolean") throw new Error(`Roguelike: checkpoint data has a bad charmed flag for monster ${id}`);
    // Only ever true: anything else reads as "no".
    if (m.casting !== true) delete m.casting;
    if (m.fleeing !== true) delete m.fleeing;
    if (!Number.isInteger(m.poisoned) || m.poisoned < 0) throw new Error(`Roguelike: checkpoint data has a bad poison count for monster ${id}`);
  }
  for (const [id, b] of S.brains) {
    if (!cellOk(b.home) || (b.lastSeen !== null && !cellOk(b.lastSeen))) throw new Error(`Roguelike: checkpoint data has a bad cell for monster ${id}`);
    if (b.castReady !== undefined && !finite(b.castReady)) delete b.castReady;
    if (b.fled !== undefined && !finite(b.fled)) delete b.fled;
    if (typeof b.steppedBack !== "boolean") delete b.steppedBack;
  }
  const wholeHp = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0;
  for (const [id, st] of S.state) {
    if (!wholeHp(st.pieces)) throw new Error(`Roguelike: checkpoint data has a bad piece count for trap ${id} on level "${levelName}"`);
  }
  for (const [id, f] of S.furniture) {
    if (!wholeHp(f.hp) || !wholeHp(f.maxHp) || typeof f.destroyed !== "boolean" || (f.removed !== undefined && f.removed !== true)) {
      throw new Error(`Roguelike: checkpoint data has a bad state for furniture ${id} on level "${levelName}"`);
    }
  }
  for (const [id, g] of S.gates) {
    if (!(g.inputs instanceof Map) || ![...g.inputs].every(([k, v]) => typeof k === "string" && typeof v === "number" && !Number.isNaN(v))
      || typeof g.dirty !== "boolean" || typeof g.changedAt !== "number" || !Number.isFinite(g.changedAt)) {
      throw new Error(`Roguelike: checkpoint data has a bad state for gate ${id} on level "${levelName}"`);
    }
    // An input from a source deleted since the save is pruned; the gate re-evaluates on the next step.
    for (const src of [...g.inputs.keys()]) {
      if (level.objects.some((o) => o.id === src) || isPiece(src)) continue;
      g.inputs.delete(src);
      g.dirty = true;
    }
  }
  return S;
}

const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const str = (v: unknown, d: string) => (typeof v === "string" && v !== "" ? v : d);
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);

/** Broadcast/receiver channel name (trimmed; matched exactly). */
export const channelOf = (o: PlacedObject) => (typeof o.props.channel === "string" ? o.props.channel.trim() : "");

export function objectLabel(o: PlacedObject): string {
  if (o.kind === "npc") return npcName(o);
  const name = o.props.name;
  if (typeof name === "string" && name.trim()) return name.trim();
  return getTrapType(o.trapType)?.label ?? o.kind;
}

const has = (cells: CellRef[], c: CellRef | null | undefined) => !!c && cells.some((k) => k.x === c.x && k.z === c.z);

/** An NPC's runtime state (see Simulator.npcState). */
export interface NpcState {
  x: number;
  z: number;
  nextAct: number;
  seen: Set<string>;
  /** Taken off the level (Simulator.removeNpc). Absent = it is there, as in older snapshots. */
  gone?: true;
}

/** Per-monster AI memory: where it started, where it last saw the party, when it may next move and attack. */
export interface MonsterBrain {
  home: CellRef;
  lastSeen: CellRef | null;
  returning: boolean;
  /** The turn it may take its next step. */
  nextMove: number;
  /** The turn it may next hit, shoot, smash or work on a spell. */
  nextAttack: number;
  /** The turn it may begin its next spell. Absent = now. */
  castReady?: number;
  /** Its last step was a step back: when it may next step, it doesn't step back again. */
  steppedBack?: boolean;
  /** Steps it has fled since it last stumbled. */
  fled?: number;
}

/**
 * Everything a simulator changes as it runs, in one record (see Simulator.snapshot). Maps are keyed
 * by object id. Static level data (objects, links, item catalogue) and the rng are not part of it.
 */
export interface SimState {
  /** Every trap and trigger's state (checkpoints and rest points excluded). */
  state: Map<string, ObjState>;
  /** Counter for ambush copies' ids (`<templateId>~spawn<n>`), so they stay unique after a restore. Older snapshots lack it (0). */
  spawnSeq: number;
  /** NPCs: where each stands, when it may next step, and the dialogue lines it has played. Older snapshots lack it (placed cells, nothing seen). */
  npcs: Map<string, NpcState>;
  lootStates: Map<string, LootState>;
  /** Counter for spilled loot uids (`loot_<id>_<n>`), so they stay unique after a restore. */
  lootSeq: number;
  /** Items lying on this level's floor, oldest first. */
  floor: FloorItem[];
  signStates: Map<string, SignState>;
  /** Scheduled link firings, timer ends and blade strikes. */
  pending: Pending[];
  /** The first step() has run (timers started, always-active glyphs armed). */
  booted: boolean;
  turn: number;
  /** Player cell at the last step() (or fire/broadcast), for who gets hurt and aiming projectiles. */
  lastPlayer: CellRef | null;
  monsters: Map<string, MonsterState>;
  brains: Map<string, MonsterBrain>;
  /**
   * Every destructible decoration's damage state (see FurnitureState), and every piece a falling
   * block has dropped that the simulator hasn't forgotten (see Simulator.pieceIds). Missing from
   * older snapshots: they restore fresh. `removed` (a piece taken away by a debugger) is only in
   * older snapshots: such entries are dropped on restore.
   */
  furniture: Map<string, FurnitureState & { removed?: true }>;
  /**
   * Every logic gate's inputs (see GateState). Missing from older snapshots: gates restore fresh
   * (seeded from their sources) and fire on the next step if they are true.
   */
  gates: Map<string, GateState>;
  /** Whether each piece of furniture that gives light is lit. Missing from older snapshots: lit as authored. */
  lights: Map<string, { on: boolean }>;
  /** Falling blocks' pieces still rolling, oldest landing first. Older snapshots lack it: nothing rolling. */
  rolls: Roll[];
}

export interface SimulatorOptions {
  /** The level's depth for item quality rolls (default 1). */
  depth?: number;
  /** The sprites coin piles draw, by amount (Project.coins; default the item sheet's). */
  coins?: CoinLook;
  /**
   * A Simulator.snapshot() (after a JSON round trip is fine) to start from instead of a fresh level.
   * Validated: an object id the level doesn't have, or a value of the wrong type, throws (nothing is
   * built); an object on the level that the snapshot lacks keeps its fresh state. Uses no rng.
   */
  from?: unknown;
  /**
   * Where a decoration stands now, if it has been pushed since the level loaded (undefined = its
   * placed cell). Destructible furniture is damaged where it stands.
   */
  furnitureAt?: (id: string) => CellRef | undefined;
  /**
   * The simulator moved furniture (a rolling piece) to `cell`: record it, so `furnitureAt` answers with
   * it at once. Called in the middle of a step. Default: the simulator remembers it itself (not in snapshot()).
   */
  placeFurniture?: (id: string, cell: CellRef) => void;
  /**
   * With `from`: object ids whose saved state, pending firings and hit sets are skipped. Restore
   * forgets an id the level no longer has anyway, so this only matters for an id that is still on
   * the level (e.g. one a load migration replaced).
   */
  ignoreIds?: ReadonlySet<string>;
  /**
   * Called at the moment of every pass/fail roll (disarm, passive spotting that succeeds, saves,
   * to-hit) with the check, before the events of the same action are returned.
   * Default: nothing. Uses no rng and must not throw.
   */
  onCheck?: (c: SkillCheck) => void;
  /**
   * Asked when a monster dies (any cause): true = its corpse keeps holding its cell (the session's
   * death effect still playing) until `releaseCell(id)`. A held corpse blocks like a living monster
   * for pathing, steps, pushes, dropped items and released monsters, but stays dead (it can't be
   * targeted, hurt, fought, engaged or seen). Holds are never in snapshot(): a restored game has the
   * cell free. Default: nothing held. Must not throw or use rng.
   */
  holdsCellOnDeath?: (monsterId: string) => boolean;
  /**
   * The session's starting tokens: what a quest token trigger on a never-visited level compares with.
   * Default: none set.
   */
  startToken?: (key: string) => TokenValue | undefined;
  /**
   * The damage types halved for the party now (its gear), asked at every hit on it. Default: none. Must
   * not throw or use rng.
   */
  partyResists?: () => readonly DamageType[];
}

/** A decoration's starting (and max) HP: its `hp` prop rounded and clamped to 1..999, default 1. */
export function furnitureMaxHp(o: Pick<PlacedObject, "props">): number {
  return Math.min(999, Math.max(1, Math.round(num(o.props.hp, 1))));
}

export function createSimulator(level: Level, rng: Rng, itemDefs: readonly ItemDef[] = [], opts: SimulatorOptions = {}): Simulator {
  const depth = opts.depth ?? 1;
  const itemById = new Map(itemDefs.map((d) => [d.id, d]));
  const itemByName = new Map<string, ItemDef>();
  for (const d of itemDefs) if (!itemByName.has(d.name.trim().toLowerCase())) itemByName.set(d.name.trim().toLowerCase(), d);
  // Checkpoints and rest points are session-side: no state, never triggered, and their links (a rest
  // point's ambush templates) release nothing.
  const traps = level.objects.filter((o) => o.kind === "trap" && getTrapType(o.trapType) && !isShrine(o));
  const byId = new Map(traps.map((o) => [o.id, o]));
  const loots = level.objects.filter((o) => o.kind === "loot");
  const lootById = new Map(loots.map((o) => [o.id, o]));
  const placedDecorations = level.objects.filter((o) => o.kind === "decoration");
  /**
   * Falling blocks with Dropped furniture, by id. Each fall drops a new piece: a synthetic decoration
   * (`<blockId>~seal<n>`, never in level.objects, see traps/sealPiece) whose state is in S.furniture.
   */
  const furnitureBlocks = new Map(traps.filter((o) => droppedFurnitureOf(o)).map((o) => [o.id, o]));
  /** Piece objects built so far (they never change: the block's props are fixed for this simulator). */
  const pieceCache = new Map<string, PlacedObject>();
  const pieceObject = (block: PlacedObject, n: number): PlacedObject => {
    const id = sealPieceId(block.id, n);
    let p = pieceCache.get(id);
    if (!p) pieceCache.set(id, (p = sealPieceOf(block, n)!));
    return p;
  };
  /** Is this the id of a piece some falling block with Dropped furniture could drop? */
  const isPieceId = (id: string) => { const b = sealBlockIdOf(id); return b !== undefined && furnitureBlocks.has(b); };
  /**
   * Per falling block with Dropped furniture: its pieces that have an S.furniture entry, in index
   * order (cached piece objects, so the hot loops build no ids). Derived from S, never saved: kept in
   * step by dropPiece, forgetPieces and patchState, rebuilt after build and restore.
   */
  const livePieces = new Map<string, PlacedObject[]>();
  function rebuildLivePieces() {
    livePieces.clear();
    for (const id of furnitureBlocks.keys()) livePieces.set(id, []);
    // From the entries themselves (not 1..pieces), so a block that has dropped many costs nothing here.
    for (const id of S.furniture.keys()) {
      const blockId = sealBlockIdOf(id);
      const block = blockId === undefined ? undefined : furnitureBlocks.get(blockId);
      if (block && !placedDecorations.some((o) => o.id === id)) livePieces.get(block.id)!.push(pieceObject(block, sealPieceIndex(id)!));
    }
    for (const list of livePieces.values()) list.sort((a, b) => sealPieceIndex(a.id)! - sealPieceIndex(b.id)!);
  }
  /** Forget piece `id` (of block `blockId`): its state, its live-list entry and its cached object. */
  function forgetPiece(blockId: string, id: string) {
    S.furniture.delete(id);
    pieceCache.delete(id);
    const list = livePieces.get(blockId);
    const i = list ? list.findIndex((p) => p.id === id) : -1;
    if (i >= 0) list!.splice(i, 1);
  }
  /** Is piece `id` rolling (and not destroyed)? */
  function rolling(id: string): boolean {
    const fs = S.furniture.get(id);
    return !!fs && !fs.destroyed && S.rolls.some((r) => r.id === id);
  }
  /** Every piece the falling blocks have dropped that is still on the level: standing, or destroyed (debris). Not forgotten ones. */
  function droppedPieces(): PlacedObject[] {
    const out: PlacedObject[] = [];
    for (const list of livePieces.values()) for (const p of list) if (S.furniture.has(p.id)) out.push(p);
    return out;
  }
  /** Placed decorations plus the dropped pieces. */
  function allDecorations(): PlacedObject[] {
    return furnitureBlocks.size ? [...placedDecorations, ...droppedPieces()] : placedDecorations;
  }
  /**
   * The whole mutable state, in one record so a checkpoint can save and restore it (snapshot() and
   * the `from` option) with no per-field code: anything added here or to ObjState is covered.
   */
  const S: SimState = {
    state: new Map(),
    spawnSeq: 0,
    lootStates: new Map(loots.map((o) => [o.id, { locked: bool(o.props.startsLocked, false), opened: false }])),
    lootSeq: 0,
    floor: [],
    signStates: new Map(),
    pending: [],
    booted: false,
    turn: 0,
    lastPlayer: null,
    monsters: new Map(),
    brains: new Map(),
    npcs: new Map(),
    // Destructible decorations (a restore forgets entries for ones deleted or no longer destructible);
    // falling blocks' pieces are added as they drop.
    furniture: new Map(placedDecorations.filter(isDestructible).map((o) => { const hp = furnitureMaxHp(o); return [o.id, { hp, maxHp: hp, destroyed: false }]; })),
    // Seeded from their sources on the first step (see seedGate).
    lights: new Map(placedDecorations.filter(givesLight).map((o) => [o.id, { on: startsLit(o) }])),
    gates: new Map(traps.filter(isGate).map((o) => [o.id, { inputs: new Map(), dirty: false, changedAt: -1 }])),
    rolls: [],
  };
  /** Build-time rolls (monster HP, placed items) use none when restoring, so the session's rng doesn't move. */
  const buildRng: Rng = opts.from !== undefined ? () => 0 : rng;
  const copyFloor = (f: FloorItem): FloorItem => ({ ...f, item: { ...f.item } });
  /** Items already lying in a cell (so new ones land clear of them). */
  const lyingIn = (cell: CellRef): FloorPoint[] => S.floor.filter((f) => Math.floor(f.x) === cell.x && Math.floor(f.z) === cell.z);
  function putDown(items: readonly ItemFound[], cell: CellRef, dir: CellRef, sourceId?: string): FloorItem[] {
    const at = scatter(items.length, { cell, dir }, rng, lyingIn(cell));
    // `noSprite` belongs to a placed Item only: once moved (taken and dropped, or spilled) it's drawn again.
    const placed = items.map((item, i): FloorItem => {
      const { noSprite: _noSprite, ...rest } = item;
      return { item: rest, x: at[i].x, z: at[i].z, ...(sourceId ? { sourceId } : {}) };
    });
    S.floor.push(...placed);
    return placed.map(copyFloor);
  }
  // Items placed in the editor lie where they were put (one per object, at the cell centre).
  S.floor.push(...placedFloorItems(level, itemById, buildRng, depth, opts.coins));
  const signs = level.objects.filter(isSign);
  for (const o of signs) S.signStates.set(o.id, { reads: 0 });
  const decorationById = new Map(placedDecorations.map((o) => [o.id, o] as const));
  /**
   * Whether a light is lit: a placed Light's own trap state, or that of furniture that gives light now (made on demand,
   * since the preview's debugger can tick it mid-game). undefined for anything else.
   */
  const lightState = (id: string): { on: boolean } | undefined => {
    const placed = byId.get(id);
    if (placed) return isPlacedLight(placed) ? S.state.get(id) : undefined;
    const o = decorationById.get(id);
    if (!o || !givesLight(o)) return undefined;
    let light = S.lights.get(id);
    if (!light) S.lights.set(id, light = { on: startsLit(o) });
    return light;
  };
  const linksFrom = new Map<string, Link[]>();
  for (const l of level.links) {
    // Links fire from traps/triggers, signs and destructible furniture (when destroyed) into traps,
    // into loot (to lock/unlock it) or into monsters (any action releases a dormant one). Of furniture,
    // only a light reacts to links.
    // A destructible piece's links (`<blockId>~seal<n>`) fire like any furniture's.
    const piece = isPieceId(l.from) ? pieceObject(furnitureBlocks.get(sealBlockIdOf(l.from)!)!, sealPieceIndex(l.from)!) : undefined;
    const fromOk = byId.has(l.from) || S.signStates.has(l.from) || placedDecorations.some((o) => o.id === l.from && isDestructible(o)) || (!!piece && isDestructible(piece));
    if (!fromOk || !(byId.has(l.to) || lootById.has(l.to) || decorationById.has(l.to) || level.objects.some((o) => o.id === l.to && o.kind === "monster"))) continue;
    const arr = linksFrom.get(l.from) ?? [];
    arr.push(l);
    linksFrom.set(l.from, arr);
  }
  /**
   * Per-link events of the trigger types that have them (plates, tripwires, buttons, levers, area
   * triggers, treasure tamper; see traps/linkEvents). Static: they depend only on the level's links.
   */
  const trigInfo = new Map<string, TriggerInfo>();
  // Logic gates, in topological order (traps/gates), and each one's input sources (valid link sources only).
  const gateList = gateOrder(level).filter((o) => byId.has(o.id));
  const gateIds: ReadonlySet<string> = new Set(gateList.map((o) => o.id));
  const isGateId = (id: string) => gateIds.has(id);
  const gateIns = new Map(gateList.map((o) => [o.id, gateInputs(level, o.id).filter((from) => linksFrom.get(from)?.some((l) => l.to === o.id))]));
  // Links into gates hear every event: they offer no legacy events of their own.
  const eventLinks = level.links.filter((l) => !isGateId(l.to));
  for (const o of traps) {
    // Gates aren't triggers with events: their inputs settle them (settleGates), nothing sets them off.
    if (isGateId(o.id)) continue;
    const counted = countedEvent(o, level.links, isGateId);
    if (counted === undefined) continue;
    trigInfo.set(o.id, { events: objectEvents(o, eventLinks), counted, pair: pairOf(o), extras: new Set(legacyEvents(o, eventLinks)) });
  }

  for (const o of traps) {
    S.state.set(o.id, {
      enabled: bool(o.props.startsEnabled, true),
      activations: 0,
      spent: false,
      armedAt: 0,
      broken: false,
      revealed: false,
      disarmed: false,
      sealed: false,
      pieces: 0,
      poured: 0,
      illusionRevealed: o.trapType === "illusoryWall" && bool(o.props.startsRevealed, false),
      held: false,
      wet: false,
      tokenSeen: initialTokenSeen(o, opts.startToken ?? (() => undefined)),
      on: isPlacedLight(o) ? startsLit(o) : bool(o.props.startsOn, false),
      open: bool(o.props.startsOpen, false) || !bool(o.props.startsLocked, true),
      position: 0,
      burnStart: 0,
      burnUntil: 0,
    });
  }

  let events: SimEvent[] = [];
  /** Monsters that have dropped their items (see dropItemsOf). */
  const droppedBy = new Set<string>();
  /** Chain depth of the effect being resolved (activation or pending strike), for links a destroyed piece fires. */
  let effectDepth = 0;
  /** Latest trap-destroyer lookup from step(). */
  let destroyerAt: (x: number, z: number) => string | undefined = () => undefined;
  /** The input of the step in progress (effects read the host's walkability and the party's previous cell). */
  let curInput: TurnInput | undefined;
  /** The host's walkability from the latest step (fire, broadcast and disarm effects have no input of their own). */
  let hostWalkable: TurnInput["walkable"];
  /** Cells promised to the party by a sealing block's push-aside; no monster may take them this step. */
  let reserved: CellRef[] = [];

  /** Monsters on this level, in placement order (the order they act in), then ambush copies in spawn order. */
  const monsterObjs = level.objects.filter((o) => o.kind === "monster");
  /** The placed monsters (ambush templates are looked up here: a copy is never a template). */
  const placedMonsters = new Map(monsterObjs.map((m) => [m.id, m]));
  /** Ambush copies, in spawn order (also in monsterObjs). */
  const spawns: PlacedObject[] = [];
  for (const m of monsterObjs) {
    const hp = Math.max(1, rollDice(str(m.props.hitDice, "1d8"), buildRng));
    const b = str(m.props.behaviour, "static");
    const behaviour = ((MONSTER_BEHAVIOURS as readonly string[]).includes(b) ? b : "static") as MonsterBehaviour;
    S.monsters.set(m.id, { hp, maxHp: hp, dead: false, x: m.x, z: m.z, behaviour, hostile: bool(m.props.hostile, true), alerted: false, engaged: false, dormant: dormantOf(m) !== "no", poisoned: 0, charmed: false });
    S.brains.set(m.id, { home: { x: m.x, z: m.z }, lastSeen: null, returning: false, nextMove: 0, nextAttack: 0 });
  }
  /** NPCs on this level, in placement order (the order they step in). */
  const npcObjs = level.objects.filter(isNpc);
  for (const o of npcObjs) S.npcs.set(o.id, { x: o.x, z: o.z, nextAct: 0, seen: new Set() });
  /** The unseeded gate entries, to spot gates a restored snapshot has no state for. */
  const freshGates = new Map(S.gates);
  if (opts.from !== undefined) {
    // Ambush copies in the snapshot: rebuilt from their template (the saved state is merged over a
    // blank one below); a copy whose template is gone is dropped (restore forgets its unknown id).
    const saved = decode(opts.from);
    const savedMonsters = isRecord(saved) ? saved.monsters : undefined;
    if (savedMonsters instanceof Map) {
      for (const [id, v] of savedMonsters) {
        if (typeof id !== "string" || S.monsters.has(id)) continue;
        const templateId = spawnTemplateOf(id);
        if (templateId === undefined) continue;
        const template = placedMonsters.get(templateId);
        if (!template) continue;
        const cell = isRecord(v) && Number.isInteger(v.x) && Number.isInteger(v.z) ? { x: v.x as number, z: v.z as number } : { x: template.x, z: template.z };
        const o = spawnOf(template, id, cell);
        monsterObjs.push(o);
        spawns.push(o);
        S.monsters.set(id, { hp: 1, maxHp: 1, dead: false, x: cell.x, z: cell.z, behaviour: "chase", hostile: true, alerted: false, engaged: false, dormant: false, poisoned: 0, charmed: false });
        S.brains.set(id, { home: { ...cell }, lastSeen: null, returning: false, nextMove: 0, nextAttack: 0 });
      }
    }
    Object.assign(S, restoredState(S, opts.from, level, isPieceId, opts.ignoreIds));
    // Pieces past their block's count (or of a block that no longer drops furniture) are forgotten.
    for (const id of [...S.furniture.keys()]) {
      const blockId = sealBlockIdOf(id);
      if (blockId === undefined || placedDecorations.some((o) => o.id === id)) continue;
      const st = S.state.get(blockId);
      if (!furnitureBlocks.has(blockId) || !st || sealPieceIndex(id)! > st.pieces) S.furniture.delete(id);
    }
    for (const [id, st] of S.state) if (st.sealed && !furnitureBlocks.has(id)) st.sealed = false;
    // A piece in place with no saved state (a snapshot from before furniture state): it stands fresh.
    for (const [id, block] of furnitureBlocks) {
      const st = S.state.get(id);
      if (!st?.sealed || !st.pieces || S.furniture.has(sealPieceId(id, st.pieces))) continue;
      const hp = furnitureMaxHp(pieceObject(block, st.pieces));
      S.furniture.set(sealPieceId(id, st.pieces), { hp, maxHp: hp, destroyed: false });
    }
    // Pieces a debugger removed (older snapshots kept them, flagged) and pieces gone with no debris are
    // forgotten, so an old bloated snapshot is compacted from here on. Debris stays (it clears at its
    // block's next drop).
    for (const [id, fs] of [...S.furniture]) {
      const blockId = sealBlockIdOf(id);
      const block = blockId === undefined || placedDecorations.some((o) => o.id === id) ? undefined : furnitureBlocks.get(blockId);
      if (!block) continue;
      if (fs.removed || (fs.destroyed && !leavesDebris(pieceObject(block, sealPieceIndex(id)!).props))) S.furniture.delete(id);
    }
    // A roll goes with its block or its piece.
    S.rolls = S.rolls.filter((r) => furnitureBlocks.has(r.blockId) && sealBlockIdOf(r.id) === r.blockId && rolling(r.id));
  }
  rebuildLivePieces();
  // A gate a booted snapshot has no state for (an older snapshot, or a gate added since): seeded from
  // its sources now, so it fires on the next step if it is true.
  if (opts.from !== undefined && S.booted) {
    for (const o of gateList) if (S.gates.get(o.id) === freshGates.get(o.id)) S.gates.set(o.id, seedGate(o));
  }
  if (opts.from !== undefined) {
    // HP edited since the save: the current prop is the max, and HP left is clamped to it.
    for (const o of allDecorations()) {
      const fs = S.furniture.get(o.id);
      if (!fs) continue;
      fs.maxHp = furnitureMaxHp(o);
      fs.hp = fs.destroyed ? 0 : Math.max(1, Math.min(fs.maxHp, fs.hp));
    }
  }
  const monsterName = (m: PlacedObject) =>
    (typeof m.props.name === "string" && m.props.name.trim()) || str(m.props.type, "monster");
  const theName = (m: PlacedObject) => (typeof m.props.name === "string" && m.props.name.trim() ? monsterName(m) : `the ${monsterName(m)}`);
  const capital = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
  /** Where a monster stands now. */
  const posOf = (m: PlacedObject): CellRef => {
    const s = S.monsters.get(m.id)!;
    return { x: s.x, z: s.z };
  };
  const monsterById = new Map(monsterObjs.map((m) => [m.id, m]));
  /** Alive and not dormant: it acts, and can be hurt, fought, targeted, engaged and seen. */
  const active = (ms: MonsterState) => !ms.dead && !ms.dormant;
  /**
   * Dead monsters whose corpse still holds its cell (SimulatorOptions.holdsCellOnDeath) until
   * releaseCell. Outside S on purpose: never snapshotted, so a restore has the cell free.
   */
  const held = new Set<string>();
  /**
   * Destroyed furniture still holding its cell (holdFurniture: its death effect is playing) until
   * releaseFurniture. Movement and placement only; never snapshotted, like `held`.
   */
  const heldFurniture = new Set<string>();
  /** Alive (or a held corpse) and holding its cell: blocks movement (an inert dormant monster does; an absent one isn't there). */
  const occupies = (m: PlacedObject, ms: MonsterState) => (!ms.dead || held.has(m.id)) && !(ms.dormant && dormantOf(m) === "absent");
  /** The NPC standing on cell `c`, if any. */
  const npcOn = (c: CellRef) => npcObjs.find((o) => { const s = S.npcs.get(o.id)!; return !s.gone && s.x === c.x && s.z === c.z; });
  /**
   * The monster holding cell `c` (blocking: pathing, pushes), else the NPC standing there, if any.
   * Only blocking uses this: NPCs are never targets (monsterAt, activeMonsterAt and the victim searches skip them).
   */
  const occupantAt = (c: CellRef) => monsterObjs.find((m) => {
    const s = S.monsters.get(m.id)!;
    return occupies(m, s) && s.x === c.x && s.z === c.z;
  }) ?? npcOn(c);
  /** The active monster on cell `c` (one that can be targeted and hit), if any. */
  const activeMonsterAt = (c: CellRef) => monsterObjs.find((m) => {
    const s = S.monsters.get(m.id)!;
    return active(s) && s.x === c.x && s.z === c.z;
  });

  /** Is the player somewhere the trap's effect lands? */
  const playerInReach = (o: PlacedObject) => has(targetCells(level, o), S.lastPlayer);
  /** Active monsters standing where the trap's effect lands (dormant ones can't be hurt). */
  const monstersInReach = (o: PlacedObject) => {
    const cells = targetCells(level, o);
    return monsterObjs.filter((m) => active(S.monsters.get(m.id)!) && has(cells, posOf(m)));
  };

  /** Set when a hidden trap goes off: rides on the next event emitted (see activate). */
  let pendingDetect: SimEvent["detected"];
  const emit = (e: Omit<SimEvent, "turn">) => {
    const detected = pendingDetect;
    pendingDetect = undefined;
    events.push({ ...e, turn: S.turn, ...(detected ? { detected } : {}) });
  };

  /** Report a skill check to the host (see SimulatorOptions.onCheck). */
  const check = (c: SkillCheck) => opts.onCheck?.(c);

  /** A trap's saving throw: the party's by default, a monster's when `victim` is given. */
  function saved(o: PlacedObject, victim?: PlacedObject): boolean | null {
    const vs = str(o.props.saveVs, "none");
    if (vs === "none") return null;
    const target = num(o.props.saveTarget, 12);
    const roll = rollDie(20, rng);
    check(overCheck({
      check: "save", actor: victim ? "monster" : "party", dice: "d20", target, roll, success: roll >= target, sourceId: o.id,
      ...(victim ? { targetId: victim.id } : {}), x: o.x, z: o.z,
      label: `Save vs ${vs}`, pass: "saved", fail: "failed",
    }));
    return roll >= target;
  }

  /** Apply a save to raw damage: the amount taken, a log note, and whether a save-or-die failed. */
  function resolve(o: PlacedObject, raw: number, victim?: PlacedObject): { amount: number; note: string; dies: boolean; negated?: boolean } {
    const s = saved(o, victim);
    if (s === true) {
      if (str(o.props.onSave, "half") === "negate") return { amount: 0, note: " (saved: no effect)", dies: false, negated: true };
      return { amount: Math.floor(raw / 2), note: " (saved: half)", dies: false };
    }
    return { amount: raw, note: s === false ? " (failed save)" : "", dies: s === false && bool(o.props.lethal, false) };
  }

  /** Where rolled pieces stand, for a host that gave no `placeFurniture`. */
  const rolledTo = new Map<string, CellRef>();
  /** Where a decoration stands now (pushed or rolled furniture at its live cell). */
  const furniturePos = (o: PlacedObject): CellRef => opts.furnitureAt?.(o.id) ?? rolledTo.get(o.id) ?? { x: o.x, z: o.z };
  const placeFurniture = (id: string, c: CellRef) => {
    if (opts.placeFurniture) opts.placeFurniture(id, { ...c });
    else rolledTo.set(id, { ...c });
  };
  /** Is this decoration in play (not destroyed)? (Forgotten falling-block pieces aren't decorations any more.) */
  const pieceLive = (f: PlacedObject) => {
    const fs = S.furniture.get(f.id);
    return !fs || !fs.destroyed;
  };
  /** A falling block's piece was destroyed: when it is the block's newest, the block no longer has one in place. */
  const clearPiece = (id: string) => {
    const blockId = isPieceId(id) ? sealBlockIdOf(id)! : undefined;
    const st = blockId === undefined ? undefined : S.state.get(blockId);
    if (st && sealPieceIndex(id) === st.pieces) st.sealed = false;
  };
  /** Drop falling block `o`'s next piece (full HP) in its cell: it becomes the newest, standing piece. */
  const dropPiece = (o: PlacedObject, st: ObjState): PlacedObject => {
    st.pieces += 1;
    const piece = pieceObject(o, st.pieces);
    const hp = furnitureMaxHp(piece);
    S.furniture.set(piece.id, { hp, maxHp: hp, destroyed: false });
    livePieces.get(o.id)!.push(piece);
    st.sealed = true;
    return piece;
  };
  /**
   * Before falling block `block` drops a fresh piece: forget (delete the state of) its own pieces that
   * are destroyed with no debris, and any block's debris lying on its cell (the new piece covers it).
   * Debris pushed elsewhere and standing pieces stay, and so do pieces in `keep` (destroyed by this
   * fall's own damage: never forgotten at the moment they are destroyed). Returns the forgotten ids,
   * in block then drop order.
   */
  function forgetPieces(block: PlacedObject, keep: ReadonlySet<string>): string[] {
    const cleared: string[] = [];
    for (const [blockId, list] of livePieces) {
      const own = blockId === block.id;
      let w = 0;
      for (const p of list) {
        const fs = S.furniture.get(p.id);
        if (!fs) continue; // (never: the list holds pieces with state)
        const debris = leavesDebris(p.props);
        if (fs.destroyed && !keep.has(p.id) && (debris ? same(furniturePos(p), block) : own)) {
          S.furniture.delete(p.id);
          heldFurniture.delete(p.id); // forgotten: it holds nothing any more
          pieceCache.delete(p.id);
          cleared.push(p.id);
        } else list[w++] = p;
      }
      list.length = w;
    }
    return cleared;
  }
  /** Destructible, not-yet-destroyed furniture standing on one of `cells`. */
  const liveFurnitureIn = (cells: CellRef[]) =>
    allDecorations().filter((f) => isDestructible(f) && pieceLive(f) && has(cells, furniturePos(f)));
  const victimsInReach = (o: PlacedObject): Victims =>
    ({ player: playerInReach(o), monsters: monstersInReach(o), furniture: liveFurnitureIn(targetCells(level, o)) });

  /**
   * Damage everyone where the trap's effect lands (or just `who`) — the player
   * and any monsters, each saving separately against one damage roll, and any
   * destructible furniture, which takes the raw roll.
   */
  /** `fall`: a pit's fall marker, set on the party's damage event only (see SimEvent.fall). */
  function hurt(o: PlacedObject, label: string, raw: number, detail = "", who: Victims = victimsInReach(o), fall?: SimEvent["fall"]) {
    const player = who.player;
    const victims = who.monsters;
    if (!player && !victims.length && !who.furniture.length) {
      emit({ kind: "effect", sourceId: o.id, text: `${label}${detail}: goes off — nobody in reach` });
      return;
    }
    const type = trapDamageType(o);
    if (player) hurtPlayer(o, label, { amount: raw, type }, detail, fall);
    for (const m of victims) hurtMonster(o, m, label, { amount: raw, type }, detail);
    for (const f of who.furniture) hurtFurniture(o, f, label, { amount: raw, type }, detail);
  }

  /** Every hit on the party the simulator deals. The session takes the HP off (its "damage" handling). */
  function dealToParty(hit: Hit, describe: (amount: number) => Omit<SimEvent, "turn" | "kind" | "amount" | "damageType" | "resisted">): void {
    const { amount, resisted } = resistHit(hit, opts.partyResists?.() ?? []);
    const info = describe(amount);
    emit({ kind: "damage", ...info, ...(resisted ? { text: `${info.text} (resisted)`, resisted } : {}), amount, damageType: hit.type });
  }

  /**
   * Every HP loss a monster takes in play (not patchMonster). A type in its `damageResists` is halved.
   * `lethal` = a failed save-or-die: all its HP, never resisted. Sets hp and dead; the caller handles the death.
   */
  function dealToMonster(m: PlacedObject, hit: Hit, describe: (amount: number) => Omit<SimEvent, "turn" | "kind" | "monster" | "damageType" | "resisted">, lethal = false): void {
    const ms = S.monsters.get(m.id)!;
    const { amount, resisted } = lethal ? { amount: ms.maxHp, resisted: 0 } : resistHit(hit, damageTypeList(m.props.damageResists));
    const before = ms.hp;
    ms.hp = lethal ? 0 : Math.max(0, ms.hp - amount);
    ms.dead = ms.hp <= 0;
    const info = describe(amount); // after the HP change: the texts read ms.hp
    emit({ kind: "monster", ...info, ...(resisted ? { text: `${info.text} (resisted)`, resisted } : {}), damageType: hit.type, monster: { id: m.id, amount, lost: before - ms.hp, hp: ms.hp, dead: ms.dead } });
  }

  /**
   * Destructible furniture takes the hit's amount (no save). At 0 HP it is destroyed: it drops its
   * catalogue items into its cell (scattered towards the party), then its links fire.
   * `o` dealt it (a trap, or a smashing monster); null = the host (applyDamage): no sourceId, and
   * the text has no label ("The crate takes 3 damage (2/5 HP)").
   */
  function hurtFurniture(o: PlacedObject | null, f: PlacedObject, label: string, hit: Hit, detail: string) {
    const depth = effectDepth;
    const fs = S.furniture.get(f.id)!;
    if (fs.destroyed) return;
    const amount = Math.max(0, Math.round(hit.amount)); // resistance would go here
    fs.hp = Math.max(0, fs.hp - amount);
    const what = o ? `${label}${detail}: the ${furnitureName(f)}` : `The ${furnitureName(f)}`;
    if (fs.hp <= 0) {
      destroyFurniture(o, f, `${what} takes ${amount} damage — it is destroyed!`, { amount, type: hit.type }, depth);
      return;
    }
    emit({
      kind: "furniture", ...(o ? { sourceId: o.id } : {}), damageType: hit.type, furniture: { id: f.id, amount, hp: fs.hp, maxHp: fs.maxHp, destroyed: false, dropped: [] },
      text: `${what} takes ${amount} damage (${fs.hp}/${fs.maxHp} HP)`,
    });
  }

  const furnitureName = (f: PlacedObject) => (typeof f.props.name === "string" && f.props.name.trim()) || str(f.props.type, "furniture");

  /**
   * Destroy a piece of furniture (`source` dealt the blow; null = the host): it drops its catalogue items into its
   * cell (scattered towards the party), the `furniture` event goes out with `text`, then its links
   * fire one step further down the chain (`depth`), so MAX_CHAIN_DEPTH still bounds it.
   */
  function destroyFurniture(source: PlacedObject | null, f: PlacedObject, text: string, hit: Hit, depth: number) {
    const fs = S.furniture.get(f.id)!;
    fs.hp = 0;
    fs.destroyed = true;
    const cell = furniturePos(f);
    const entries = rollItemIds(f.props.dropItemIds, () => `loot_${f.id}_${++S.lootSeq}`);
    const dropped = entries.length ? putDown(entries, cell, unitStep(cell, S.lastPlayer ?? cell), f.id) : [];
    clearPiece(f.id);
    emit({ kind: "furniture", ...(source ? { sourceId: source.id } : {}), damageType: hit.type, furniture: { id: f.id, amount: hit.amount, hp: 0, maxHp: fs.maxHp, destroyed: true, dropped }, text });
    propagate(f.id, depth + 1);
  }

  function hurtMonster(o: PlacedObject, m: PlacedObject, label: string, hit: Hit, detail: string) {
    const ms = S.monsters.get(m.id)!;
    const { amount, note, dies } = resolve(o, hit.amount, m);
    const name = monsterName(m);
    dealToMonster(m, { amount, type: hit.type }, (dealt) => {
      const what = dies ? `save failed vs ${o.props.saveVs}` : `${dealt} ${hit.type} damage${note}`;
      return {
        sourceId: o.id,
        text: `${label}${detail}: ${name} takes ${what}${ms.dead ? " — it dies!" : ` (${ms.hp}/${ms.maxHp} HP)`}`.replace("  ", " "),
      };
    }, dies);
    if (ms.dead) monsterDied(m);
  }

  // ── Monsters: combat and AI ──────────────────────────────────────────────────

  const inBounds = (x: number, z: number) => x >= 0 && z >= 0 && x < level.width && z < level.height;
  const solidAt = (x: number, z: number) => !inBounds(x, z) || !!level.cells.solid[z * level.width + x];
  /** A falling block's live, blocking piece stands here (at its live position): nothing may be moved onto it. */
  const sealedAt = (x: number, z: number) => {
    // No allocation: monsters' pathfinding asks this for every cell it explores. Only the pieces with
    // state are visited (livePieces holds their cached objects), so it doesn't slow down with every fall.
    for (const list of livePieces.values()) {
      for (const f of list) {
        const fs = S.furniture.get(f.id);
        if (!fs || (fs.destroyed && !heldFurniture.has(f.id))) continue; // a held one (death effect playing) still blocks
        if (f.props.blocksMove === false) continue;
        const c = furniturePos(f);
        if (c.x === x && c.z === z) return true;
      }
    }
    return false;
  };
  const blockedAt = (x: number, z: number) => solidAt(x, z) || sealedAt(x, z);
  /** Placed decorations a monster could smash: destructible and blocking (fixed for this simulator). */
  const smashableDecorations = placedDecorations.filter((o) => isDestructible(o) && o.props.blocksMove !== false);
  /**
   * The standing (not destroyed), destructible, blocking furniture at live cell `c`, if any: a placed
   * decoration or a falling block's piece. No allocation beyond sealedAt's: pathfinding asks it per cell.
   */
  const smashableAt = (c: CellRef): PlacedObject | undefined => {
    for (const f of smashableDecorations) {
      if (!pieceLive(f)) continue;
      const p = furniturePos(f);
      if (p.x === c.x && p.z === c.z) return f;
    }
    for (const list of livePieces.values()) {
      for (const f of list) {
        const fs = S.furniture.get(f.id);
        if (!fs || fs.destroyed) continue;
        if (f.props.blocksMove === false || !isDestructible(f)) continue;
        const p = furniturePos(f);
        if (p.x === c.x && p.z === c.z) return f;
      }
    }
    return undefined;
  };
  const manhattan = (a: CellRef, b: CellRef) => Math.abs(a.x - b.x) + Math.abs(a.z - b.z);
  const chebyshev = (a: CellRef, b: CellRef) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
  const same = (a: CellRef, b: CellRef) => a.x === b.x && a.z === b.z;
  /** N, E, S, W: a fixed order keeps paths deterministic. */
  const STEPS: readonly CellRef[] = [{ x: 0, z: -1 }, { x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }];

  /** The level's gas as of the latest step or gasExposure (the session's gas world); monsters avoid it. */
  let gasAt: GasAt | undefined;
  const gasDensity = (c: CellRef) => gasAt?.(c.x, c.z)?.density ?? 0;
  /** Warding glyphs: cells monsters avoid, and a party standing on one can't be attacked (traps/ward). */
  const wardObjs = traps.filter(isWard);
  const warded = (c: CellRef) => wardObjs.length > 0 && isWardedCell(wardObjs, (id) => S.state.get(id)!.enabled, c);
  const partyWarded = () => !!S.lastPlayer && warded(S.lastPlayer);
  /** This monster can neither attack the party nor count as engaged with it. */
  const shielded = (m: PlacedObject) => wardShields(partyWarded(), ignoresWards(m));
  /**
   * Is there a reason for this monster to avoid cell `c`? Walls, occupants, the party and reserved cells
   * stay in each caller. `from` is the monster's cell for a voluntary step; leave it out when placing a
   * monster (spawn, release, shove).
   */
  function monsterMayStep(m: PlacedObject, c: CellRef, from?: CellRef): boolean {
    // One rule per line; more avoid rules go here, each returning false.
    if (wardForbids(m, c, from)) return false;
    // Gas: never into a cloud gassier than where it stands (no exceptions: charmed and ignores-wards monsters avoid it too).
    if (!gasMayEnter(from ? gasDensity(from) : 0, gasDensity(c))) return false;
    return true;
  }
  /** A ward holds this monster back from `c`; from a warded cell it may only move strictly closer to the way out. */
  function wardForbids(m: PlacedObject, c: CellRef, from?: CellRef): boolean {
    if (!warded(c)) return false;
    if (!wardHolds({ charmed: S.monsters.get(m.id)?.charmed === true, ignoresWards: ignoresWards(m) })) return false;
    if (!from || !warded(from)) return true;
    const open = (k: CellRef) => inBounds(k.x, k.z) && !solidAt(k.x, k.z) && !blockedAt(k.x, k.z);
    return !(wardExitDistance(c, warded, open) < wardExitDistance(from, warded, open));
  }

  /** Hit dice count ("2d8+1" → 2; a flat HP number counts as 1 HD), for the monster's attack roll. */
  const hitDiceOf = (m: PlacedObject) => {
    const d = parseDice(str(m.props.hitDice, "1d8"));
    return Math.max(1, d && d.count > 0 ? d.count : 1);
  };
  /** OSE monster attack table, simplified: 1 HD hits AC 0 on 19, each extra HD one better, never better than 10. */
  const thac0 = (m: PlacedObject) => Math.max(10, 20 - hitDiceOf(m));
  const hits = (roll: number, bonus: number, needed: number) => roll !== 1 && (roll === 20 || roll + bonus >= needed);

  /** Send a monster's alert/death channel, as a Broadcast trap would. */
  function monsterBroadcast(m: PlacedObject, key: "alertChannel" | "deathChannel") {
    const channel = str(m.props[key], "").trim();
    if (!channel) return;
    emit({ kind: "broadcast", sourceId: m.id, channel, text: `${capital(monsterName(m))}: broadcasts "${channel}"` });
    receive(channel, 1);
  }

  /**
   * A slain monster's `dropItemIds` fall into its cell, scattered towards the party, and go on the "monster" event
   * that killed it (just emitted). Once per monster: one that a debugger revives has nothing left.
   */
  function dropItemsOf(m: PlacedObject) {
    if (droppedBy.has(m.id)) return;
    droppedBy.add(m.id);
    const entries = rollItemIds(m.props.dropItemIds, () => `loot_${m.id}_${++S.lootSeq}`);
    if (!entries.length) return;
    const cell = posOf(m);
    const dropped = putDown(entries, cell, unitStep(cell, S.lastPlayer ?? cell), m.id);
    for (let i = events.length - 1; i >= 0; i--) {
      const hit = events[i].monster;
      if (hit?.id !== m.id || !hit.dead) continue;
      events[i] = { ...events[i], monster: { ...hit, dropped } };
      break;
    }
  }

  /** It drops the spell it began and stops running. */
  function calm(m: PlacedObject, ms: MonsterState) {
    delete ms.casting;
    delete ms.fleeing;
    delete S.brains.get(m.id)!.fled;
  }

  function monsterDied(m: PlacedObject) {
    if (opts.holdsCellOnDeath?.(m.id)) held.add(m.id);
    const ms = S.monsters.get(m.id)!;
    ms.poisoned = 0;
    ms.charmed = false;
    calm(m, ms);
    S.brains.get(m.id)!.lastSeen = null;
    dropItemsOf(m);
    monsterBroadcast(m, "deathChannel");
  }

  /** Join or leave the fight; an "engage" event only on a change. */
  function setEngaged(m: PlacedObject, ms: MonsterState, engaged: boolean) {
    if (engaged && shielded(m)) engaged = false;
    if (ms.engaged === engaged) return;
    ms.engaged = engaged;
    const name = capital(theName(m));
    emit({ kind: "engage", sourceId: m.id, engage: { id: m.id, engaged }, text: engaged ? `${name} attacks!` : `${name} breaks off` });
  }

  /** Dead (or never-acting) monsters drop out of the fight, whatever killed them. */
  function sweepEngaged() {
    for (const m of monsterObjs) {
      const ms = S.monsters.get(m.id)!;
      if (ms.engaged && (!active(ms) || !ms.hostile || ms.behaviour === "static" || shielded(m))) setEngaged(m, ms, false);
    }
  }

  function spotted(m: PlacedObject, ms: MonsterState) {
    if (ms.alerted) return;
    ms.alerted = true;
    emit({ kind: "alert", sourceId: m.id, text: `${capital(theName(m))} spots you!` });
    monsterBroadcast(m, "alertChannel");
  }

  /** Attacking anything makes it fight back (static scenery monsters stay put), and breaks a charm. */
  function provoke(m: PlacedObject, ms: MonsterState) {
    ms.hostile = true;
    ms.charmed = false;
    if (S.lastPlayer) S.brains.get(m.id)!.lastSeen = { ...S.lastPlayer };
  }

  /** After a party attack: a living monster has spotted the party and is in the fight; a dead one drops out. */
  function afterPartyHit(m: PlacedObject, ms: MonsterState) {
    if (ms.dead) { monsterDied(m); return; }
    spotted(m, ms);
    if (ms.behaviour !== "static") setEngaged(m, ms, true);
  }

  const hpNote = (ms: MonsterState) => (ms.dead ? " — it dies!" : ` (${ms.hp}/${ms.maxHp} HP)`);

  /** After a hit with poison (a thrown bottle, a spell): the living are poisoned and, unless charmed, fight back. */
  function poisonMonster(m: PlacedObject, ms: MonsterState) {
    if (ms.dead) { monsterDied(m); return; }
    const fresh = ms.poisoned <= 0;
    ms.poisoned = POISON_TURNS;
    emit({ kind: "effect", sourceId: m.id, poison: { id: m.id, turns: POISON_TURNS }, text: `${capital(theName(m))} ${fresh ? "is poisoned!" : "is poisoned afresh!"}` });
    // Attacking anything makes it fight back, but only a party attack (bump, click, interact) breaks a charm.
    if (ms.charmed) return;
    provoke(m, ms);
    afterPartyHit(m, ms);
  }

  /** Charmed for good (a thrown philter, a spell): peaceful, out of the fight, following the party. */
  function charmMonster(m: PlacedObject, ms: MonsterState, fx: TrapFx) {
    const brain = S.brains.get(m.id)!;
    ms.charmed = true;
    ms.hostile = false;
    calm(m, ms);
    brain.lastSeen = null;
    brain.returning = false;
    setEngaged(m, ms, false);
    emit({ kind: "effect", sourceId: m.id, charm: { id: m.id }, fx, text: `${capital(theName(m))} falls in love with you!` });
  }

  /**
   * The party's attack (TurnInput.attack): one swing at the monster on `cell`. d20 + attackBonus
   * against 19 − the monster's AC (natural 20 always hits, natural 1 always misses); a hit deals the
   * party's damage dice, at least 1. Rolls the d20, then the damage on a hit only. Nothing happens
   * for an empty cell, a dormant or dead monster, or a downed party.
   */
  function resolvePartyAttack(cell: CellRef, input: TurnInput) {
    const target = activeMonsterAt(cell);
    if (!target) return;
    const attacker = input.party ?? DEFAULT_PARTY;
    if (attacker.down) return;
    const ms = S.monsters.get(target.id)!;
    provoke(target, ms);
    const roll = rollDie(20, rng);
    const bonus = attacker.attackBonus;
    const needed = 19 - num(target.props.armourClass, 7);
    const hit = hits(roll, bonus, needed);
    const label = `You attack ${theName(target)}`;
    check(overCheck({
      check: "attack", actor: "party", dice: "d20", target: needed, roll, bonus, success: hit, sourceId: PARTY_ID, targetId: target.id,
      x: S.lastPlayer?.x ?? ms.x, z: S.lastPlayer?.z ?? ms.z, label, pass: "hit", fail: "miss",
    }));
    const sign = bonus ? `${bonus > 0 ? "+" : ""}${bonus}` : "";
    const rollText = `${roll}${sign} vs ${needed}`;
    const base = { by: "party" as const, attacker: PARTY_ID, target: target.id, roll, bonus, needed };
    if (!hit) {
      emit({ kind: "combat", sourceId: target.id, combat: { ...base, hit: false, amount: 0 }, text: `You miss ${theName(target)} (${rollText})` });
      afterPartyHit(target, ms);
      return;
    }
    const amount = Math.max(1, rollDice(attacker.damage, rng));
    dealToMonster(target, { amount, type: attacker.damageType ?? DEFAULT_MELEE_DAMAGE_TYPE }, (dealt) => ({
      sourceId: target.id, combat: { ...base, hit: true, amount: dealt }, fx: { preset: "hit", cells: [posOf(target)] },
      text: `You hit ${theName(target)} for ${dealt} (${rollText})${hpNote(ms)}`,
    }));
    afterPartyHit(target, ms);
  }

  /** A monster attacks the party: d20 against its THAC0 − the party's AC. `shot`: from afar, with its ranged damage. */
  function monsterAttack(m: PlacedObject, party: Combatant, shot?: { damage: string; type: DamageType; player: CellRef }) {
    if (party.down) return;
    const roll = rollDie(20, rng);
    const needed = thac0(m) - party.ac;
    const name = capital(theName(m));
    const base = { by: "monster" as const, attacker: m.id, target: PARTY_ID, roll, bonus: 0, needed, ...(shot ? { ranged: true as const } : {}) };
    const verb = shot ? "shoots at" : "attacks";
    const hit = hits(roll, 0, needed);
    const at = posOf(m);
    check(overCheck({
      check: "attack", actor: "monster", dice: "d20", target: needed, roll, bonus: 0, success: hit, sourceId: m.id, targetId: PARTY_ID,
      x: at.x, z: at.z, label: `${name} ${verb} you`, pass: "hit", fail: "miss",
    }));
    const type = shot?.type ?? damageTypeOf(m.props.damageType, DEFAULT_MELEE_DAMAGE_TYPE);
    const fx = shot ? { fx: { preset: `shot:${type}`, cells: [shot.player], from: at, to: { ...shot.player } } } : {};
    if (!hit) {
      emit({ kind: "combat", sourceId: m.id, ...fx, combat: { ...base, hit: false, amount: 0 }, text: `${name} ${verb} you — misses (${roll} vs ${needed})` });
      return;
    }
    const amount = Math.max(1, rollDice(shot?.damage ?? str(m.props.damage, "1d4"), rng));
    dealToParty({ amount, type }, (dealt) => ({
      sourceId: m.id, ...fx, combat: { ...base, hit: true, amount: dealt },
      text: `${name} ${shot ? "shoots" : "hits"} you for ${dealt} (${roll} vs ${needed})`,
    }));
  }

  /** Its spell lands on the party, or heals it. */
  function monsterCasts(m: PlacedObject, cast: NonNullable<MonsterMind["cast"]>, player: CellRef) {
    const ms = S.monsters.get(m.id)!;
    const at = posOf(m);
    const amount = Math.max(1, rollDice(spellDice(cast.spell), rng));
    const name = capital(theName(m));
    const info = { id: m.id, phase: "cast" as const, spell: cast.name, itemId: cast.itemId };
    if (cast.spell.effect === "heal") {
      const healed = Math.min(amount, ms.maxHp - ms.hp);
      ms.hp += healed;
      emit({ kind: "cast", sourceId: m.id, cast: { ...info, effect: "heal", healed }, fx: { preset: "charm", cells: [at] }, text: `${name} casts ${cast.name} and heals ${healed}${hpNote(ms)}` });
      return;
    }
    const type = spellDamageType(cast.spell);
    emit({ kind: "cast", sourceId: m.id, cast: { ...info, effect: "damage" }, fx: { preset: `spell:${type}`, cells: [{ ...player }], from: at, to: { ...player } }, text: `${name} casts ${cast.name}!` });
    dealToParty({ amount, type }, (dealt) => ({ sourceId: m.id, text: `${capital(cast.name)} hits you for ${dealt}` }));
  }

  /** The neighbouring cell that takes it farthest from the party on foot, or null when none does (cornered). */
  function stepAway(here: CellRef, player: CellRef, free: (c: CellRef) => boolean): CellRef | null {
    const key = (c: CellRef) => c.z * level.width + c.x;
    const dist = new Map<number, number>([[key(player), 0]]);
    const queue: CellRef[] = [player];
    for (let i = 0; i < queue.length && dist.size < 2048; i++) {
      const c = queue[i]!;
      for (const s of STEPS) {
        const n = { x: c.x + s.x, z: c.z + s.z };
        if (!inBounds(n.x, n.z) || dist.has(key(n)) || !(same(n, here) || free(n)) || tooSteep(level, c, n)) continue;
        dist.set(key(n), dist.get(key(c))! + 1);
        queue.push(n);
      }
    }
    let best: CellRef | null = null;
    // Nowhere the party can walk to it from: any step that puts more floor between them.
    let far = dist.get(key(here)) ?? manhattan(here, player);
    for (const s of STEPS) {
      const n = { x: here.x + s.x, z: here.z + s.z };
      if (!inBounds(n.x, n.z) || !free(n) || tooSteep(level, here, n)) continue;
      const d = dist.get(key(n)) ?? manhattan(n, player);
      if (d > far) { far = d; best = n; }
    }
    return best;
  }

  /** Bresenham line of sight: nothing opaque strictly between the two cells. */
  function lineOfSight(a: CellRef, b: CellRef, opaque: (x: number, z: number) => boolean) {
    let x = a.x, z = a.z;
    const dx = Math.abs(b.x - a.x), dz = Math.abs(b.z - a.z);
    const sx = a.x < b.x ? 1 : -1, sz = a.z < b.z ? 1 : -1;
    let err = dx - dz;
    for (;;) {
      if (x === b.x && z === b.z) return true;
      if (!(x === a.x && z === a.z) && opaque(x, z)) return false;
      const e2 = 2 * err;
      if (e2 > -dz) { err -= dz; x += sx; }
      if (e2 < dx) { err += dx; z += sz; }
    }
  }

  /**
   * The first step from `from` toward `goal` (breadth-first, fixed neighbour order). The goal itself
   * may be blocked (it's usually the player's cell). If it can't be reached, heads for the reachable
   * cell nearest to it (e.g. waits at a closed door). It never crosses a floor step over the level's
   * limit (Level.maxStep), not even onto the goal. Null = already as close as it can get.
   */
  function stepToward(from: CellRef, goal: CellRef, free: (c: CellRef) => boolean): CellRef | null {
    if (same(from, goal)) return null;
    const key = (c: CellRef) => c.z * level.width + c.x;
    const parent = new Map<number, CellRef | null>([[key(from), null]]);
    const queue: CellRef[] = [from];
    const MAX_NODES = 2048;
    /** The first step on the way to `c` (c must have been reached). */
    const firstStep = (c: CellRef) => {
      let step = c;
      for (let back = parent.get(key(c)) ?? null; back && !same(back, from); back = parent.get(key(back)) ?? null) step = back;
      return step;
    };
    let best = from;
    for (let i = 0; i < queue.length && parent.size < MAX_NODES; i++) {
      const c = queue[i]!;
      if (manhattan(c, goal) < manhattan(best, goal)) best = c;
      for (const s of STEPS) {
        const n = { x: c.x + s.x, z: c.z + s.z };
        if (parent.has(key(n)) || !inBounds(n.x, n.z) || tooSteep(level, c, n)) continue;
        if (same(n, goal)) {
          if (same(c, from)) return free(goal) ? goal : null;
          parent.set(key(n), c);
          return firstStep(n);
        }
        if (!free(n)) continue;
        parent.set(key(n), c);
        queue.push(n);
      }
    }
    return same(best, from) ? null : firstStep(best);
  }

  type MonsterMover = { id: string; at: CellRef; prev: CellRef };

  /** Monsters in the order they act this step: `order` first (initiative), then the rest in placement order. */
  function actingOrder(input: TurnInput): PlacedObject[] {
    const byIdM = new Map(monsterObjs.map((m) => [m.id, m]));
    const first: PlacedObject[] = [];
    for (const id of input.order ?? []) {
      const m = byIdM.get(id);
      if (m && !first.includes(m)) first.push(m);
    }
    const all = [...first, ...monsterObjs.filter((m) => !first.includes(m))];
    if (!input.only) return all;
    const only = new Set(input.only);
    return all.filter((m) => only.has(m.id));
  }

  /** Set by monsterPhase when a monster smashed furniture (its links may have queued effects for this turn). */
  let smashed = false;
  /** Every living, non-static monster whose turn it is acts once: attack, chase, wander, head home or smash furniture in its way. */
  /** Room id of a cell (0 out of bounds), and how many open cells each room has (an NPC in a room with none uses its tether). */
  const roomAt = (x: number, z: number) => (inBounds(x, z) ? level.cells.roomId[z * level.width + x] : 0);
  const roomCells = new Map<number, number>();
  for (let i = 0; i < level.width * level.height; i++) {
    const r = level.cells.roomId[i];
    if (!r || level.cells.solid[i]) continue;
    roomCells.set(r, (roomCells.get(r) ?? 0) + 1);
  }

  /**
   * NPCs amble: each, when its speed allows, may step to a free allowed neighbour or stand still (one
   * roll; a "stay" NPC rolls nothing). Their moves set nothing off.
   */
  function npcPhase(input: TurnInput): void {
    const walkable = input.walkable ?? ((x: number, z: number) => !solidAt(x, z));
    for (const o of npcObjs) {
      const st = S.npcs.get(o.id)!;
      if (st.gone || S.turn < st.nextAct) continue;
      st.nextAct = S.turn + npcSpeedOf(o);
      const bounds: NpcBounds = { movement: npcMovementOf(o), home: { x: o.x, z: o.z }, leash: npcLeashOf(o), room: npcRoomOf(o) };
      if (bounds.movement === "stay") continue;
      const roomExists = (roomCells.get(bounds.room) ?? 0) > 0;
      const free = (c: CellRef) =>
        !blockedAt(c.x, c.z) && walkable(c.x, c.z) && !same(c, input.player) && !reserved.some((r) => same(r, c)) && !occupantAt(c);
      const here = { x: st.x, z: st.z };
      const to = pickNpcStep(npcStepOptions(here, (c) => free(c) && !tooSteep(level, here, c), (c) => npcAllowed(bounds, c, roomAt, roomExists)), (n) => rollDie(n, rng));
      if (!to) continue;
      st.x = to.x;
      st.z = to.z;
      emit({ kind: "move", sourceId: o.id, move: { id: o.id, from: here, to: { ...to } }, text: `${npcName(o)} moves` });
    }
  }

  function monsterPhase(input: TurnInput): MonsterMover[] {
    smashed = false;
    const player = input.player;
    const party = input.party ?? DEFAULT_PARTY;
    const walkable = input.walkable ?? ((x: number, z: number) => !solidAt(x, z));
    const opaque = input.opaque ?? solidAt;
    const movers: MonsterMover[] = [];
    for (const m of actingOrder(input)) {
      const ms = S.monsters.get(m.id)!;
      const brain = S.brains.get(m.id)!;
      // Poison: 1 damage at the start of its turn while turns are left.
      if (active(ms) && ms.poisoned > 0) {
        ms.poisoned--;
        dealToMonster(m, { amount: 1, type: "poison" }, (dealt) => ({
          sourceId: m.id, poison: { id: m.id, turns: ms.poisoned },
          fx: { preset: "poison", cells: [posOf(m)] }, text: `${capital(theName(m))} suffers the poison for ${dealt}${hpNote(ms)}`,
        }));
        if (ms.dead) { monsterDied(m); continue; }
      }
      // Dormant monsters never act (or smash) until a link releases them.
      if (!active(ms) || ms.behaviour === "static") continue;
      // Steps and attacks each have their own wait, but it does at most one of them a turn.
      const mayMove = S.turn >= brain.nextMove;
      const mayAttack = S.turn >= brain.nextAttack;
      if (!mayMove && !mayAttack) continue;
      const spendMove = () => { brain.nextMove = S.turn + monsterMoveEvery(m); };
      const spendAttack = () => { brain.nextAttack = S.turn + monsterAttackEvery(m); };
      // Charmed: it follows the party (whatever its behaviour, ignoring sight, leash and home), never
      // attacks or engages, and stops beside them. No furniture smashing.
      if (ms.charmed) {
        const here = posOf(m);
        if (!mayMove || manhattan(here, player) <= 1) continue;
        spendMove();
        const to = stepToward(here, player, (c: CellRef) =>
          !blockedAt(c.x, c.z) && walkable(c.x, c.z) && !same(c, player) && !reserved.some((r) => same(r, c)) && !occupantAt(c) && monsterMayStep(m, c, here));
        if (!to) continue;
        ms.x = to.x;
        ms.z = to.z;
        movers.push({ id: m.id, at: to, prev: here });
        emit({ kind: "move", sourceId: m.id, move: { id: m.id, from: here, to: { ...to } }, text: `${capital(theName(m))} follows you` });
        continue;
      }
      const range = Math.max(0, num(m.props.sightRange, 6));
      const mind = mindOf(m, itemById);
      const ownEngage = Math.min(20, Math.max(0, num(m.props.engageRange, 1)));
      // One that hurts from afar starts the fight from there (0 = it still never starts one).
      const engageRange = mind && ownEngage > 0 ? Math.max(ownEngage, reachOfMind(mind)) : ownEngage;
      const leash = Math.max(0, num(m.props.leash, 8));
      const withinLeash = (c: CellRef) => leash === 0 || chebyshev(c, brain.home) <= leash;
      // A leashed monster only hunts a party in (or right at the edge of) its territory, so it
      // doesn't yo-yo at the boundary while they watch from outside. Guards never leave home.
      const inTerritory = ms.behaviour === "guard" || leash === 0 || chebyshev(player, brain.home) <= leash + 1;
      const canSee = (at: CellRef) =>
        ms.hostile && (manhattan(at, player) === 1 || (chebyshev(at, player) <= range && lineOfSight(at, player, opaque)));
      /**
       * Engaged = in the fight. Starts when it sees the party within its engage range (and territory);
       * carries on while it's hunting them (or they're beside it), ends when it gives up or loses them.
       */
      const updateEngaged = (at: CellRef, sees: boolean) => {
        if (!ms.hostile) return setEngaged(m, ms, false);
        const adjacent = manhattan(at, player) === 1;
        const starts = engageRange > 0 && sees && inTerritory && !brain.returning && chebyshev(at, player) <= engageRange;
        const hunting = ms.behaviour === "guard" ? sees : !!brain.lastSeen && inTerritory;
        const stays = ms.engaged && !brain.returning && (adjacent || hunting);
        setEngaged(m, ms, starts || stays);
      };
      const here = posOf(m);
      const adjacent = manhattan(here, player) === 1;
      const sees = canSee(here);
      if (sees) spotted(m, ms);
      const free = (c: CellRef) =>
        !blockedAt(c.x, c.z) && walkable(c.x, c.z) && !same(c, player) && !reserved.some((r) => same(r, c)) && !occupantAt(c) && monsterMayStep(m, c, here);
      const moveTo = (to: CellRef, text: string) => {
        ms.x = to.x;
        ms.z = to.z;
        movers.push({ id: m.id, at: to, prev: here });
        emit({ kind: "move", sourceId: m.id, move: { id: m.id, from: here, to: { ...to } }, text: `${capital(theName(m))} ${text}` });
        // Judged where it ends up, so a monster that steps up to the party engages this turn.
        updateEngaged(to, canSee(to));
      };
      /**
       * What it does besides walking up and hitting (see monsterMind). Returns "acted" when that was its turn, "hold"
       * when it runs and has nowhere to go (it fights beside the party, else stays put), else undefined.
       */
      const extraAction = (mind: MonsterMind): "acted" | "hold" | undefined => {
        const { cast, shot } = mind;
        const wasBack = brain.steppedBack === true;
        if (mayMove) delete brain.steppedBack;
        // Walking home it ignores a party that isn't beside it, as it does when it can only hit.
        const minds = sees && (adjacent || (!brain.returning && inTerritory && withinLeash(here)));
        const atRange = minds && !shielded(m) && !party.down;
        const near = (range: number) => chebyshev(here, player) <= range;
        /** Mind the party and join the fight. False: joining took its action, so nothing flies before the fight is on. */
        const ready = () => {
          const was = ms.engaged;
          brain.lastSeen = { ...player };
          brain.returning = false;
          updateEngaged(here, sees);
          return was || !ms.engaged;
        };
        // It stands still while it casts.
        if (ms.casting && cast && !mayAttack) return "acted";
        if (ms.casting) {
          delete ms.casting;
          if (cast) {
            spendAttack();
            brain.castReady = S.turn + cast.every;
            const lands = cast.spell.effect === "heal" || (atRange && near(cast.range));
            if (lands) monsterCasts(m, cast, player);
            else emit({ kind: "cast", sourceId: m.id, cast: { id: m.id, phase: "lost", spell: cast.name, itemId: cast.itemId, effect: "damage" }, text: `${capital(theName(m))} loses you: ${cast.name} comes to nothing` });
            if (minds) brain.lastSeen = { ...player };
            updateEngaged(here, sees);
            return "acted";
          }
        }
        let hold = false;
        if (mind.fleesBelow > 0 && ms.behaviour !== "guard" && ms.hp * 100 < ms.maxHp * mind.fleesBelow && ms.alerted) {
          if (!ms.fleeing) emit({ kind: "effect", sourceId: m.id, text: `${capital(theName(m))} turns to run!` });
          ms.fleeing = true;
          hold = true;
          brain.returning = false;
          brain.lastSeen = sees ? { ...player } : null;
          if (sees && mayMove) {
            spendMove();
            const fled = (brain.fled ?? 0) + 1;
            const to = fled < FLEE_STUMBLE ? stepAway(here, player, (c) => free(c) && (withinLeash(c) || !withinLeash(here))) : null;
            brain.fled = fled < FLEE_STUMBLE ? fled : 0;
            if (to) {
              moveTo(to, "flees");
              return "acted";
            }
          }
        } else if (ms.fleeing) {
          delete ms.fleeing;
          delete brain.fled;
        }
        if (cast && mayAttack && S.turn >= (brain.castReady ?? 0)) {
          const wants = cast.spell.effect === "heal" ? (sees || ms.engaged) && ms.hp < ms.maxHp * HEAL_BELOW : atRange && near(cast.range);
          if (wants) {
            if (atRange && !ready()) return "acted";
            spendAttack();
            ms.casting = true;
            emit({ kind: "cast", sourceId: m.id, cast: { id: m.id, phase: "begin", spell: cast.name, itemId: cast.itemId, effect: cast.spell.effect === "heal" ? "heal" : "damage" }, text: `${capital(theName(m))} begins to cast ${cast.name}!` });
            return "acted";
          }
        }
        if (atRange && !adjacent) {
          if (mind.keepsDistance && mayMove && !wasBack && !hold && ms.behaviour !== "guard" && manhattan(here, player) <= TOO_CLOSE) {
            const to = stepAway(here, player, (c) => free(c) && withinLeash(c));
            if (to) {
              brain.lastSeen = { ...player };
              brain.steppedBack = true;
              spendMove();
              moveTo(to, "steps back");
              return "acted";
            }
          }
          if (shot && near(shot.range)) {
            // Between shots it stands its ground rather than walk up.
            if (ready() && mayAttack) {
              spendAttack();
              monsterAttack(m, party, { ...shot, player });
            }
            return "acted";
          }
        }
        return hold ? "hold" : undefined;
      };
      const extra = mind && ms.hostile ? extraAction(mind) : undefined;
      if (extra === "acted") continue;
      if (extra === "hold" && !adjacent) {
        updateEngaged(here, sees);
        continue;
      }
      if (ms.hostile && adjacent) {
        brain.lastSeen = { ...player };
        brain.returning = false;
        updateEngaged(here, sees);
        // A party standing on a warding glyph can't be attacked: the monster waits beside them, as it does between blows.
        if (mayAttack && !shielded(m)) {
          spendAttack();
          monsterAttack(m, party);
        }
        continue;
      }
      if (ms.behaviour === "guard") {
        updateEngaged(here, sees);
        continue;
      }

      if (sees && !brain.returning && inTerritory) brain.lastSeen = { ...player };
      // Too far from home: give up the hunt and walk back (ignoring the party until it gets there).
      if (brain.lastSeen && !withinLeash(here)) { brain.lastSeen = null; brain.returning = true; }
      if (brain.returning && same(here, brain.home)) brain.returning = false;
      // A home it can't step onto (warded, or up or down a ledge): next to it counts as home.
      if (brain.returning && manhattan(here, brain.home) <= 1 && (!monsterMayStep(m, brain.home) || tooSteep(level, here, brain.home))) brain.returning = false;
      if (brain.lastSeen && same(here, brain.lastSeen) && !sees) brain.lastSeen = null;

      // Smashes furniture: on the way to a goal (not wandering), destructible blocking furniture counts as a way through.
      const smashes = bool(m.props.smashesFurniture, false);
      const toGoal = smashes
        ? (c: CellRef) => free(c) || (!solidAt(c.x, c.z) && !same(c, player) && !occupantAt(c) && !reserved.some((r) => same(r, c)) && !!smashableAt(c) && monsterMayStep(m, c, here))
        : free;
      // Not its turn to step. One that smashes looks for furniture in its way all the same: that is an attack.
      if (!mayMove && !(smashes && (brain.lastSeen || brain.returning || ms.behaviour === "chase"))) {
        updateEngaged(here, sees);
        continue;
      }
      let to: CellRef | null = null;
      if (brain.lastSeen) to = stepToward(here, brain.lastSeen, toGoal);
      else if (brain.returning || (ms.behaviour === "chase" && !same(here, brain.home))) to = stepToward(here, brain.home, toGoal);
      else if (ms.behaviour === "wander") {
        const options = STEPS.map((s) => ({ x: here.x + s.x, z: here.z + s.z })).filter((c) => free(c) && !tooSteep(level, here, c) && withinLeash(c));
        // Standing still is one of the choices, so wanderers amble rather than pace.
        const pick = rollDie(options.length + 1, rng) - 1;
        to = options[pick] ?? null;
      }
      // Stuck short of where it last saw the party, and can't see them now: lose interest.
      if (!to && brain.lastSeen && !sees) brain.lastSeen = null;
      const piece = to && smashes ? smashableAt(to) : undefined;
      // A turn it could have stepped in counts, also if it stood still.
      if (mayMove && !piece) spendMove();
      if (!to || (!piece && !mayMove)) {
        updateEngaged(here, sees);
        continue;
      }
      // The step is onto furniture in the way: it smashes it (its Attack damage, no to-hit roll) and stays put.
      if (piece) {
        if (!mayAttack) {
          updateEngaged(here, sees);
          continue;
        }
        spendAttack();
        smashed = true;
        hurtFurniture(m, piece, capital(theName(m)), { amount: Math.max(1, rollDice(str(m.props.damage, "1d4"), rng)), type: damageTypeOf(m.props.damageType, DEFAULT_MELEE_DAMAGE_TYPE) }, " smashes it");
        updateEngaged(here, sees);
        continue;
      }
      moveTo(to, "moves");
    }
    return movers;
  }

  /**
   * Triggers set to who = "monster" or "any" react to monsters walking on or off them: per-link
   * event triggers get enter / leave (leave first, see eventsOf), glyphs go off on enter.
   */
  function fireMonsterTriggers(movers: readonly MonsterMover[]) {
    for (const o of traps) {
      const def = getTrapType(o.trapType)!;
      if (!isTriggerType(def) || def.id === "receiver" || def.id === "timer" || isGateId(o.id) || isTokenTrigger(o)) continue;
      const whoDefault = def.params.find((p) => p.key === "who")?.default;
      const who = str(o.props.who, typeof whoDefault === "string" ? whoDefault : "player");
      if (who !== "monster" && who !== "any") continue;
      const cells = footprintCells(o);
      const entered = () => movers.some((m) => has(cells, m.at) && !has(cells, m.prev));
      const left = () => movers.some((m) => !has(cells, m.at) && has(cells, m.prev));
      const info = trigInfo.get(o.id);
      if (!info) {
        if (entered()) activate(o.id, 0);
        continue;
      }
      if (info.events.includes("leave") && left()) fireEvent(o, "leave", 0);
      if (info.events.includes("enter") && entered()) fireEvent(o, "enter", 0);
    }
  }

  function hurtPlayer(o: PlacedObject, label: string, hit: Hit, detail: string, fall?: SimEvent["fall"]) {
    const { amount, note, dies, negated } = resolve(o, hit.amount);
    if (dies) {
      dealToParty({ amount: 0, type: hit.type }, () => ({ sourceId: o.id, lethal: true, text: `${label}${detail}: save failed vs ${o.props.saveVs} — DEATH` }));
      return;
    }
    dealToParty({ amount, type: hit.type }, (dealt) => ({
      sourceId: o.id, text: `${label}${detail}: ${dealt} ${hit.type} damage${note}`.replace("  ", " "),
      ...(fall && !negated ? { fall } : {}),
    }));
  }

  const DOOR_TEXT: Record<DoorOp, string> = { open: "opens", close: "closes", toggle: "swings", lock: "locks", unlock: "unlocks" };

  function doorCmd(door: PlacedObject, op: DoorOp) {
    emit({ kind: "state", sourceId: door.id, text: `${objectLabel(door)}: ${DOOR_TEXT[op]}`, door: { id: door.id, op } });
  }

  /**
   * Reveal an illusory wall: it always opens fully (open floor, walkable, see-through), even a
   * see-through barrier, and stays open until a link re-enables it (as a solid wall).
   */
  function reveal(o: PlacedObject, st: ObjState) {
    st.enabled = false;
    st.illusionRevealed = false;
    emit({ kind: "effect", sourceId: o.id, text: `${objectLabel(o)}: the wall shimmers — it's an illusion!`, illusion: { id: o.id, active: false, look: "open" } });
  }

  /** A legacy Door lock drives the Door object on its cell. */
  function bridgeLock(lock: PlacedObject, st: ObjState) {
    const door = traps.find((k) => k.trapType === "door" && k.x === lock.x && k.z === lock.z);
    if (door) doorCmd(door, st.open ? "unlock" : "lock");
  }

  /** The visual effect a trap shows when it goes off, with its particle settings. */
  function fxFor(o: PlacedObject, def: TrapTypeDef): TrapFx | null {
    const fx = baseFx(o, def);
    if (!fx) return null;
    const direction = str(o.props.fxDirection, "default");
    const speed = num(o.props.fxSpeed, 100);
    if (direction !== "default") fx.direction = direction;
    if (speed !== 100) fx.speed = Math.max(0, speed) / 100;
    return fx;
  }

  function baseFx(o: PlacedObject, def: TrapTypeDef): TrapFx | null {
    const p = o.props;
    const cells = footprintCells(o);
    const here = [{ x: o.x, z: o.z }];
    switch (def.id) {
      case "gas": return { preset: `gasPuff:${gasVariant(p.gas)}`, cells: here };
      case "spray": return { preset: "spray", cells: here };
      case "flameWall": return { preset: "flameWall", cells, turns: 0 };
      case "flash": return { preset: "flash", cells: targetCells(level, o) };
      case "fallingBlock": return { preset: "dust", cells: here };
      case "glyph": return { preset: `glyph:${str(p.glyph, "fireball")}`, cells: targetCells(level, o) };
      case "darts": {
        // Across the trap's cell and down its line to the far end.
        const line = targetCells(level, o);
        return { preset: "darts", cells: here, facing: o.facing ?? 0, to: line[line.length - 1] ?? here[0] };
      }
      case "statueProjectile": {
        const f = o.facing ?? 0;
        const kind = str(p.projectile, "fireball").split(" ")[0]!; // "acid spit" → "acid"
        // Fly out of the statue's wall along its line of fire: to the player if they're in it, else to the far wall.
        const line = targetCells(level, o);
        const to = S.lastPlayer && has(line, S.lastPlayer) ? S.lastPlayer : (line[line.length - 1] ?? { x: o.x, z: o.z });
        return { preset: `projectile:${kind}`, cells: here, facing: f, from: here[0], to };
      }
      default: return null;
    }
  }

  function runEffect(o: PlacedObject, def: TrapTypeDef, st: ObjState) {
    const start = events.length;
    runEffectInner(o, def, st);
    const fx = fxFor(o, def);
    const ev = events.slice(start).find((e) => e.sourceId === o.id);
    if (ev) ev.fired = true;
    if (fx && ev) ev.fx = fx;
  }

  /** Put out a burning wall of flame. */
  function douse(o: PlacedObject, st: ObjState, why: string) {
    if (!st.burnUntil) return;
    st.burnUntil = 0;
    emit({ kind: "effect", sourceId: o.id, text: `${objectLabel(o)}: ${why}`, fxStop: o.id });
  }

  /** A gas trap's cloud reaching `who` at the end of a turn (gasExposure): mist is harmless, sleep is the party's save. */
  function gassed(o: PlacedObject, label: string, who: Victims) {
    const variant = gasVariant(o.props.gas);
    if (variant === "mist") return;
    if (variant === "sleep") {
      // Only the player can fall asleep (monsters aren't put to sleep yet).
      if (!who.player) return;
      const s = saved(o);
      emit({ kind: "effect", sourceId: o.id, text: `${label} — the sleep gas${s ? " (saved)" : " — you fall asleep"}` });
      return;
    }
    hurt(o, label, rollDice(str(o.props.damage, "2d6"), rng), ` — in the ${variant} gas`, who);
  }

  /**
   * A falling block lands: damage and saves first, then (with Dropped furniture) occupants are pushed
   * aside and a new furniture piece drops in the cell. A piece still standing on the cell from an
   * earlier fall is destroyed first (drops, links, `furniture` event); pieces pushed away stay.
   */
  function sealFall(o: PlacedObject, label: string, st: ObjState) {
    const first = events.length;
    hurt(o, label, rollDice(str(o.props.damage, "1d10"), rng));
    if (!furnitureBlocks.has(o.id)) return;
    const cell = { x: o.x, z: o.z };
    const input = curInput;
    const walkable = input?.walkable ?? hostWalkable ?? ((x: number, z: number) => !solidAt(x, z));
    const partyHere = !!S.lastPlayer && same(S.lastPlayer, cell);
    const partyDead = events.slice(first).some((e) => e.kind === "damage" && e.lethal);
    // Only the living are shoved clear: a held corpse (a death effect still playing) is left to fade.
    const monsters = monsterObjs.filter((m) => { const ms = S.monsters.get(m.id)!; return !ms.dead && occupies(m, ms) && ms.x === cell.x && ms.z === cell.z; });
    // Whoever is under it is shoved out of the way the piece will roll, when another cell is open.
    const rs = rollSettings(o);
    const avoid = rs ? { x: o.x + FACING_STEP[rs.dir].x, z: o.z + FACING_STEP[rs.dir].z } : undefined;
    const taken: CellRef[] = [];
    const open = (c: CellRef) =>
      inBounds(c.x, c.z) && !blockedAt(c.x, c.z) && walkable(c.x, c.z) && !same(c, cell) && !(S.lastPlayer && same(c, S.lastPlayer)) && !occupantAt(c) && !taken.some((t) => same(t, c));
    const moves: { m: PlacedObject; to: CellRef }[] = [];
    let party: CellRef | null = null;
    let stuck = false;
    if (partyHere && !partyDead) {
      party = pickPushCell({ from: cell, prev: input?.prev, avoid, open });
      if (party) taken.push(party); else stuck = true;
    }
    for (const m of monsters) {
      // A monster is shoved onto a warding glyph only when there is no other cell.
      const to = pickPushCell({ from: cell, avoid, open: (c) => open(c) && monsterMayStep(m, c) }) ?? pickPushCell({ from: cell, avoid, open });
      if (to) { taken.push(to); moves.push({ m, to }); } else stuck = true;
    }
    const npcMoves: { o: PlacedObject; to: CellRef }[] = [];
    for (const n of npcObjs) {
      const ns = S.npcs.get(n.id)!;
      if (ns.gone || ns.x !== cell.x || ns.z !== cell.z) continue;
      const to = pickPushCell({ from: cell, avoid, open });
      if (to) { taken.push(to); npcMoves.push({ o: n, to }); } else stuck = true;
    }
    if (stuck) {
      emit({ kind: "state", sourceId: o.id, text: `${label}: the block lands, but there is nowhere to go and the passage can't seal` });
      return;
    }
    // Forget what nobody can see any more before the crush: a piece crushed now keeps its state through
    // this fall's events (the host still shows its debris or takes it off) and is cleared at the next drop.
    // (Pieces destroyed anywhere earlier in this step, by the fall's own damage or by whatever set it
    // off, e.g. a destroyed piece's link re-firing its block, count as crushed: never forgotten in the
    // step they were destroyed, so the host still sees their state.)
    const justDestroyed = new Set(events.flatMap((e) => (e.furniture?.destroyed ? [e.furniture.id] : [])));
    const cleared = forgetPieces(o, justDestroyed);
    // Any piece (this block's or another's) still standing on the cell is crushed; pushed-away ones stay.
    for (const f of droppedPieces()) {
      if (pieceLive(f) && same(furniturePos(f), cell)) destroyFurniture(o, f, `${label}: the ${furnitureName(f)} is crushed by the falling block`, { amount: 0, type: trapDamageType(o) }, effectDepth);
    }
    for (const { m, to } of moves) {
      const ms = S.monsters.get(m.id)!;
      ms.x = to.x;
      ms.z = to.z;
      emit({ kind: "move", sourceId: m.id, move: { id: m.id, from: { ...cell }, to: { ...to } }, text: `${capital(theName(m))} is shoved clear of the block` });
    }
    for (const { o: n, to } of npcMoves) {
      const ns = S.npcs.get(n.id)!;
      ns.x = to.x;
      ns.z = to.z;
      emit({ kind: "move", sourceId: n.id, move: { id: n.id, from: { ...cell }, to: { ...to } }, text: `${npcName(n)} is shoved clear of the block` });
    }
    if (party) {
      // It stands there from now on: a boulder rolling later this step finds it there.
      S.lastPlayer = { ...party };
      reserved.push({ ...party });
    }
    const piece = dropPiece(o, st);
    if (rs) S.rolls.push({ id: piece.id, blockId: o.id, dir: rs.dir, energy: rs.energy, at: S.turn + 1 });
    const text = piece.props.blocksMove === false ? `${label}: the block lands, leaving the ${furnitureName(piece)}` : `${label}: the block lands and blocks the passage`;
    emit({ kind: "state", sourceId: o.id, text, seal: { id: o.id, active: true, ...(party ? { push: party } : {}), piece: piece.id, ...(cleared.length ? { cleared } : {}) } });
  }

  function runEffectInner(o: PlacedObject, def: TrapTypeDef, st: ObjState) {
    const label = objectLabel(o);
    const p = o.props;
    switch (def.id) {
      case "darts": {
        const n = rollDice(str(p.count, "1"), rng);
        let total = 0;
        for (let i = 0; i < n; i++) total += rollDice(str(p.damage, "1d4"), rng);
        hurt(o, label, total, ` — ${n} dart${n === 1 ? "" : "s"}`);
        break;
      }
      case "pit": {
        const depth = Math.max(1, num(p.depth, 1));
        let total = 0;
        for (let i = 0; i < depth; i++) total += rollDice(str(p.damage, "1d6"), rng);
        // Only the party falls through (the session checks the cell below); monsters and furniture just take the damage.
        hurt(o, label, total, ` — fell ${depth * 10}ft`, victimsInReach(o), {});
        break;
      }
      case "axeBlade":
      case "spikes":
        // The swing (or slide) starts now; the blade only reaches its target cell when fully extended (next turn).
        st.revealed = true;
        emit({ kind: "effect", sourceId: o.id, text: `${label}: ${o.trapType === "spikes" ? "spikes thrust out!" : "swings!"}`, bladeSwing: { id: o.id } });
        S.pending.push({ at: S.turn + 1, kind: "strike", id: o.id });
        break;
      case "serratedDisc": {
        // Slides out half way and spins for Spin turns, striking whoever is in its cell on each of
        // them; then stops, and the turn after retracts. A re-trigger mid-cycle restarts it.
        const spin = discSpinTurns(o);
        st.revealed = true;
        S.pending = S.pending.filter((q) => !(q.kind === "strike" && q.id === o.id));
        emit({ kind: "effect", sourceId: o.id, text: `${label}: slides out and starts spinning!`, bladeSwing: { id: o.id, spinTurns: spin } });
        for (let i = 1; i <= spin; i++) S.pending.push({ at: S.turn + i, kind: "strike", id: o.id, n: i });
        break;
      }
      case "gas": {
        // The puff the session adds to the level's gas; the cloud hurts at the end of the turn (gasExposure).
        const variant = gasVariant(p.gas);
        const what = variant === "mist" ? "a harmless mist" : `a cloud of ${variant} gas`;
        emit({
          kind: "effect", sourceId: o.id, text: `${label}: ${what} billows out`,
          gas: { x: o.x, z: o.z, size: cloudSizeOf(p.cloudSize), fadeTurns: fadeTurnsOf(p.fadeTurns), variant },
        });
        break;
      }
      case "flash": {
        if (!playerInReach(o)) { emit({ kind: "effect", sourceId: o.id, text: `${label}: a blinding flash` }); break; }
        const s = saved(o);
        emit({ kind: "effect", sourceId: o.id, text: s ? `${label}: you shield your eyes (saved)` : `${label}: blinded for ${rollDice(str(p.blindTurns, "1d8"), rng)} turns` });
        break;
      }
      case "flameWall": {
        hurt(o, label, rollDice(str(p.damage, "2d6"), rng), " — flames erupt");
        const duration = Math.max(0, num(p.duration, 5));
        st.burnStart = S.turn;
        st.burnUntil = duration > 0 ? S.turn + duration : Infinity;
        break;
      }
      case "spray":
        if (!playerInReach(o)) { emit({ kind: "effect", sourceId: o.id, text: `${label}: sprays a foul-smelling liquid` }); break; }
        emit({ kind: "effect", sourceId: o.id, text: `${label}: you're drenched — wandering monster chance doubled for ${rollDice(str(p.hours, "1d6"), rng)} hours` });
        break;
      case "illusionMonster":
        emit({ kind: "effect", sourceId: o.id, text: `${label}: a ${str(p.monster, "monster")} appears! (illusion)` });
        break;
      case "alarm":
      case "broadcast": {
        const channel = channelOf(o);
        const msg = str(p.message, "");
        const sound = str(p.sound, "").trim();
        emit({
          kind: "broadcast", sourceId: o.id, channel, text: msg ? `${label}: "${msg}"` : `${label}: broadcasts "${channel}"`,
          ...(msg ? { message: msg } : {}),
          ...(sound ? { sound } : {}),
        });
        break;
      }
      case "ending": {
        const name = str(p.name, "").trim();
        emit({ kind: "ending", sourceId: o.id, ending: { name, message: str(p.message, "").trim() }, text: name ? `The end: ${name}` : "The end" });
        break;
      }
      case "questToken": {
        const q = questTokenOf(o);
        if (!q) { emit({ kind: "effect", sourceId: o.id, text: `${label}: no token key set` }); break; }
        const amount = typeof q.value === "number" ? q.value : 1;
        const text =
          q.op === "clear" ? `${label}: clears ${q.key}`
          : q.op === "increment" ? `${label}: ${q.key} + ${amount}`
          : q.op === "decrement" ? `${label}: ${q.key} \u2212 ${amount}`
          : `${label}: ${q.key} = ${String(q.value)}`;
        emit({ kind: "token", sourceId: o.id, token: q, text });
        break;
      }
      case "voice":
        emit({ kind: "message", sourceId: o.id, text: `${label}: "${str(p.message, "...")}"` });
        break;
      case "slide":
      case "teleport": {
        const dest = p.destination as LevelCellValue | null | undefined;
        if (def.id === "slide" && saved(o)) { emit({ kind: "effect", sourceId: o.id, text: `${label}: you leap clear (saved)` }); break; }
        if (!dest) { emit({ kind: "effect", sourceId: o.id, text: `${label}: activates (no destination set)` }); break; }
        emit({
          kind: "teleport", sourceId: o.id, destination: dest, text: `${label}: you are whisked away!`,
          ...(def.id === "teleport" ? { facing: o.facing ?? 0 } : {}),
        });
        break;
      }
      case "fallingBlock":
        sealFall(o, label, st);
        break;
      case "drain":
      case "fluidSource":
      case "sea":
      case "doorLock":
        st.open = !st.open;
        if (st.open) st.poured = 0; // a fresh Run for (turns) count
        stateMsg(o, st);
        if (def.id === "doorLock") bridgeLock(o, st);
        break;
      case "door":
        doorCmd(o, "toggle");
        break;
      case "illusoryWall":
        reveal(o, st);
        break;
      case "rotatingPuzzle": {
        const positions = Math.max(2, num(p.positions, 4));
        st.position = (st.position + 1) % positions;
        const solved = st.position === num(p.solution, 0);
        emit({ kind: "state", sourceId: o.id, text: `${label}: rotates to position ${st.position}${solved ? " — click! (solved)" : ""}` });
        break;
      }
      case "glyph": {
        const glyph = str(p.glyph, "fireball");
        if (glyph === "fireball" || glyph === "lightning") hurt(o, label, rollDice(str(p.damage, "3d6"), rng), ` — ${glyph}`);
        else if (!playerInReach(o)) emit({ kind: "effect", sourceId: o.id, text: `${label}: the ${glyph} glyph flares` });
        else {
          const s = saved(o);
          emit({ kind: "effect", sourceId: o.id, text: `${label}: ${glyph} glyph${s ? " (saved)" : " takes hold!"}` });
        }
        break;
      }
      default:
        if (p.damage !== undefined) hurt(o, label, rollDice(str(p.damage, "1d6"), rng));
        else emit({ kind: "effect", sourceId: o.id, text: `${label}: activates` });
    }
  }

  function stateMsg(o: PlacedObject, st: ObjState) {
    const label = objectLabel(o);
    const text =
      o.trapType === "doorLock" ? `${label}: door ${st.open ? "unlocked" : "locked"}`
      : o.trapType === "drain" ? `${label}: drain ${st.open ? "opened" : "closed"}`
      : o.trapType === "fluidSource" ? `${label}: ${st.open ? "starts flowing" : "stops flowing"}`
      : o.trapType === "sea" ? `${label}: ${st.open ? "the water rises" : "the water recedes"}`
      : `${label}: ${st.open ? "opened" : "closed"}`;
    emit({ kind: "state", sourceId: o.id, text });
  }

  /** A Timer's Delay (turns before it fires). Saves from before Delay/Cooldown named it `turns`. */
  const timerDelay = (o: PlacedObject) => Math.max(1, num(o.props.delay ?? o.props.turns, 3));
  /** A repeating Timer's rest after firing, before its Delay counts again. */
  const timerCooldown = (o: PlacedObject) => Math.max(0, num(o.props.cooldown, 0));

  /** (Re)start a Timer's countdown, dropping any countdown already running so it never fires twice. */
  function startTimer(o: PlacedObject, st: ObjState, from = S.turn) {
    const t = timerDelay(o);
    S.pending = S.pending.filter((p) => !(p.kind === "timer" && p.id === o.id));
    S.pending.push({ at: from + t, kind: "timer", id: o.id });
    st.pendingAt = from + t;
    emit({ kind: "trigger", sourceId: o.id, text: `${objectLabel(o)}: started (${t} turns)` });
  }

  /**
   * The level starts running: timers that start enabled begin their countdown on turn `from` (the
   * first step), and gates read their sources (any already true fires on at the next settle).
   */
  function boot(from: number) {
    if (S.booted) return;
    S.booted = true;
    for (const o of traps) {
      const st = S.state.get(o.id)!;
      if (o.trapType === "timer" && st.enabled && st.pendingAt === undefined) startTimer(o, st, from);
    }
    for (const o of gateList) S.gates.set(o.id, seedGate(o));
  }

  /** Stop a Timer's running countdown. */
  function cancelTimer(id: string) {
    S.pending = S.pending.filter((p) => !(p.kind === "timer" && p.id === id));
    const st = S.state.get(id);
    if (st) delete st.pendingAt;
  }

  /**
   * Fire an object (see activateInner); a hidden trap setting off is always reported, even if its
   * effect said nothing. A trigger with per-link events goes off on its counted event (a lever flips:
   * on or off); a release can't be set off this way.
   */
  function activate(id: string, depth: number) {
    const o = byId.get(id);
    const info = trigInfo.get(id);
    const st = S.state.get(id);
    if (o && st && isPlacedLight(o)) { switchLight(id, !st.on, "link"); return; }
    if (o && info && st) fireTrigger(o, o.trapType === "lever" ? (st.on ? "off" : "on") : info.counted, depth);
    else activateInner(id, depth);
    flushDetect();
  }

  /** One event of a trigger with per-link events (see fireTrigger), then report a pending reveal. */
  function fireEvent(o: PlacedObject, ev: TriggerEvent, depth: number) {
    fireTrigger(o, ev, depth);
    flushDetect();
  }

  /**
   * One event `ev` of a plate, tripwire, button, lever, area trigger, treasure tamper or quest token
   * trigger with a condition:
   * - The counted event (or a per-object legacy event): activateInner's checks, count, reveal and
   *   re-arm; a lever flips; a plate's enter (a token trigger's on) holds it. Links listening to `ev` fire.
   * - A pair's second event (leave, off) when the first counts: the release. Fires only after its
   *   partner went off (the plate is held, the lever is on); only disarmed or broken stop it; never
   *   counted or revealed.
   * - Anything else no link listens to is ignored, except that a lever still flips (its look).
   * With no links at all, only the counted event goes off (it still counts and reveals).
   */
  function fireTrigger(o: PlacedObject, ev: TriggerEvent, depth: number) {
    const info = trigInfo.get(o.id);
    const st = S.state.get(o.id);
    if (!info || !st) return;
    const links = linksFrom.get(o.id) ?? [];
    const listened = links.some((l) => linkListensTo(l, ev, isGateId(l.to)));
    const lever = o.trapType === "lever";
    const wasHeld = st.held;
    if (ev === "leave" || (ev === "off" && isTokenTrigger(o))) st.held = false;
    const { pair, counted } = info;
    if (pair && ev === pair[1] && counted === pair[0]) {
      if (lever ? !st.on : !wasHeld) return;
      if (st.disarmed || st.broken) return;
      if (depth > MAX_CHAIN_DEPTH) {
        emit({ kind: "message", sourceId: o.id, text: `${objectLabel(o)}: chain too deep (loop?) — stopped` });
        return;
      }
      if (lever) st.on = false;
      if (listened || lever) emit({ kind: "trigger", sourceId: o.id, event: ev, text: `${objectLabel(o)} ${lever ? "(off)" : "(released)"}` });
      if (listened) fireLinks(o, depth, ev);
      return;
    }
    if ((ev === counted || info.extras.has(ev)) && (listened || (!links.length && ev === counted))) {
      activateInner(o.id, depth, ev);
      return;
    }
    // A lever flip no link listens to (e.g. on, with only off links): never blocked or counted.
    if (lever && (ev === "on" || ev === "off") && !st.disarmed && !st.broken) {
      st.on = ev === "on";
      emit({ kind: "trigger", sourceId: o.id, event: ev, text: `${objectLabel(o)} (${ev})` });
    }
  }

  /** Fire `o`'s links now, or after its Delay (a queued firing remembers its event and `gates`, see PendingGates). */
  function fireLinks(o: PlacedObject, depth: number, ev?: TriggerEvent, gates?: PendingGates) {
    const delay = Math.max(0, num(o.props.delay, 0));
    if (delay > 0) S.pending.push({ at: S.turn + delay, kind: "links", id: o.id, ...(ev ? { event: ev } : {}), ...(gates ? { gates } : {}) });
    else propagate(o.id, depth + 1, ev, gates);
  }

  /** Report a pending trigger reveal that no event has carried yet (before anything else can fire and overwrite it). */
  function flushDetect() {
    if (!pendingDetect) return;
    const d = pendingDetect;
    emit({ kind: "state", sourceId: d.id, text: spotText(byId.get(d.id)!) });
  }

  /** Not broken, disabled, spent, re-arming or at its Max activations. */
  function canGoOff(o: PlacedObject, st: ObjState): boolean {
    const max = num(o.props.maxActivations, 0);
    return !st.broken && st.enabled && !st.spent && S.turn >= st.armedAt && !(max > 0 && st.activations >= max);
  }

  /**
   * A token trigger's on or off that the loop guard stopped: what it stands for (`held`, its gates'
   * inputs) still follows the condition, without firing its other links or counting.
   */
  function followStopped(o: PlacedObject, st: ObjState, ev: "on" | "off") {
    if (st.disarmed || st.broken || (ev === "on" ? !canGoOff(o, st) : !st.held)) {
      if (ev === "off") st.held = false;
      return;
    }
    st.held = ev === "on";
    fireLinks(o, 0, ev, "only");
  }

  /**
   * Fire an object: check it's live, run its effect, then propagate its links. `ev`: the trigger
   * event going off (fireTrigger's counted path; only links listening to it fire); absent for
   * effects, timers, receivers and glyphs (all links fire).
   */
  function activateInner(id: string, depth: number, ev?: TriggerEvent) {
    const o = byId.get(id);
    const st = S.state.get(id);
    const def = getTrapType(o?.trapType);
    if (!o || !st || !def) return;
    if (isGateId(id)) return; // gates follow their inputs (settleGates)
    if (def.id === "ward") return; // a warding glyph has no effect to fire: only enable/disable/toggle reach it
    if (st.disarmed) return; // disarmed for good: not even an enable/toggle link revives it
    if (depth > MAX_CHAIN_DEPTH) {
      emit({ kind: "message", sourceId: id, text: `${objectLabel(o)}: chain too deep (loop?) — stopped` });
      return;
    }
    if (def.id === "timer") {
      // An activate link enables a waiting Timer and (re)starts its countdown.
      st.enabled = true;
      st.activations++;
      startTimer(o, st);
      return;
    }
    if (!canGoOff(o, st)) return;

    // A trap destroyer in the blade's target cell jams it: no swing, no damage, no links, for good.
    if (isBladeTrap(o)) {
      let name: string | undefined;
      for (const c of targetCells(level, o)) { name = destroyerAt(c.x, c.z); if (name !== undefined) break; }
      if (name !== undefined) {
        st.broken = true;
        st.revealed = true;
        st.enabled = false;
        st.spent = true;
        emit({ kind: "state", sourceId: id, text: `${objectLabel(o)}: the blade jams on the ${name} and breaks!`, broken: { id } });
        return;
      }
    }

    // Setting off a hidden trap reveals it (blades are revealed by their swing instead).
    if (isSpottable(o, st) && !isBladeTrap(o)) {
      st.revealed = true;
      pendingDetect = { id, trapType: o.trapType ?? "", x: o.x, z: o.z, how: "trigger" };
    }
    st.activations++;
    const mode = str(o.props.rearm, "always");
    if (mode === "once") st.spent = true;
    else if (mode === "reset") st.armedAt = S.turn + Math.max(1, num(o.props.rearmTurns, 10));

    // Set off by a link or the host while its condition isn't met, a token trigger is momentary: no off would follow.
    const unmet = hasTokenCondition(o) && st.tokenSeen !== "1";
    if (isTriggerType(def) && def.category === "trigger") {
      if (def.id === "lever") st.on = !st.on;
      // A plate's counted enter holds it until someone leaves (its leave links may fire then); a token trigger's on until its off.
      const pair = pairOf(o);
      if (ev !== undefined && pair && def.id !== "lever" && ev === pair[0] && !unmet) st.held = true;
      emit({ kind: "trigger", sourceId: id, ...(ev !== undefined ? { event: ev } : {}), text: `${objectLabel(o)}${def.id === "lever" ? ` (${st.on ? "on" : "off"})` : ""}` });
    } else {
      const outer = effectDepth;
      effectDepth = depth;
      try { runEffect(o, def, st); } finally { effectDepth = outer; }
      flushDetect(); // before links or broadcasts fire another hidden trap
      if (def.id === "rotatingPuzzle" && st.position !== num(o.props.solution, 0)) return;
      if (def.id === "broadcast") receive(channelOf(o), depth + 1);
    }

    fireLinks(o, depth, ev, unmet ? "pulse" : undefined);
  }

  function receive(channel: string, depth: number) {
    for (const r of traps) if (r.trapType === "receiver" && channelOf(r) === channel) activate(r.id, depth);
  }

  // ── Logic gates (traps/gates) ──

  /** A gate's Pulse turns: how long a momentary input counts as on (0 = for good). */
  const pulseTurnsOf = (o: PlacedObject) => Math.min(999, Math.max(0, Math.floor(num(o.props.pulseTurns, 1))));

  /** A link source by id: a trap, a sign, a placed decoration or a falling block's piece. */
  function sourceObject(id: string): PlacedObject | undefined {
    const t = byId.get(id);
    if (t) return t;
    const placed = level.objects.find((o) => o.id === id);
    if (placed) return placed;
    const blockId = sealBlockIdOf(id);
    const block = blockId === undefined ? undefined : furnitureBlocks.get(blockId);
    return block ? pieceObject(block, sealPieceIndex(id)!) : undefined;
  }

  /**
   * A gate's inputs read from its sources' current state, marked dirty: a lever or gate that is on,
   * a held plate, area trigger or token trigger with a condition, and destroyed furniture count
   * as on; momentary sources as off.
   */
  function seedGate(o: PlacedObject): GateState {
    const inputs = new Map<string, number>();
    for (const from of gateIns.get(o.id) ?? []) {
      const src = sourceObject(from);
      const st = S.state.get(from);
      let on: boolean;
      if (src?.kind === "trap" && (src.trapType === "lever" || isGate(src))) on = !!st?.on;
      else if (src?.kind === "trap" && (src.trapType === "pressurePlate" || src.trapType === "areaTrigger")) on = !!st?.held;
      else if (src && hasTokenCondition(src)) on = !!st?.held;
      else on = !!S.furniture.get(from)?.destroyed;
      inputs.set(from, on ? Infinity : -1);
    }
    return { inputs, dirty: true, changedAt: -1 };
  }

  /**
   * Source `srcId` fired event `ev` (undefined: all links fired) into gate `gateId`. Plates and area
   * triggers follow enter/leave, levers and gates on/off; destroyed furniture stays on; anything
   * else (or a level source's event outside its pair, or with `pulse`) is a pulse of the gate's Pulse turns.
   */
  function gateInput(gateId: string, srcId: string, ev: TriggerEvent | undefined, pulse = false) {
    const gate = byId.get(gateId);
    const g = S.gates.get(gateId);
    const src = sourceObject(srcId);
    if (!gate || !g || !src) return;
    let v: number | undefined;
    if (!pulse && inputKind(src) === "level") {
      if (src.kind === "decoration") v = Infinity;
      else {
        const pair: readonly [TriggerEvent, TriggerEvent] = src.trapType === "pressurePlate" || src.trapType === "areaTrigger" ? ["enter", "leave"] : ["on", "off"];
        if (ev === pair[0]) v = Infinity;
        else if (ev === pair[1]) v = -1;
      }
    }
    if (v === undefined) {
      const turns = pulseTurnsOf(gate);
      // A gate that already changed this turn settles again next turn: keep the pulse on through
      // that settle, or it would expire before the gate ever sees it.
      const until = turns === 0 ? Infinity : S.turn + turns - 1 + (g.changedAt === S.turn ? 1 : 0);
      // A pulse never shortens an input already on for longer (latched, or a longer pulse).
      v = Math.max(until, g.inputs.get(srcId) ?? -1);
    }
    g.inputs.set(srcId, v);
    g.dirty = true;
  }

  /**
   * Evaluate dirty gates in topological order, passing over them until nothing changes. A gate
   * changes its output at most once per turn: a further change stays dirty for the next turn's
   * settle. A change fires its links (on/off) as a new chain (depth 0), after its Delay. Nothing
   * settles before the first step (boot seeds the gates). Returns whether any gate changed.
   */
  function settleGates(): boolean {
    if (!S.booted || !gateList.length) return false;
    let any = false;
    for (let pass = 0; pass <= gateList.length; pass++) {
      let changed = false;
      for (const o of gateList) {
        const g = S.gates.get(o.id);
        const st = S.state.get(o.id);
        if (!g?.dirty || !st) continue;
        const ins = gateIns.get(o.id) ?? [];
        if (!ins.length) { g.dirty = false; continue; }
        const next = gateValue(gateOp(o)!, ins.map((id) => (g.inputs.get(id) ?? -1) >= S.turn));
        if (next === st.on) { g.dirty = false; continue; }
        if (g.changedAt === S.turn) continue;
        st.on = next;
        g.changedAt = S.turn;
        g.dirty = false;
        const ev: TriggerEvent = next ? "on" : "off";
        emit({ kind: "trigger", sourceId: o.id, event: ev, text: `${objectLabel(o)} (${ev})` });
        fireLinks(o, 0, ev);
        changed = any = true;
      }
      if (!changed) break;
    }
    return any;
  }

  /** At a step's start: momentary inputs that have just run out go off, and their gates re-evaluate. */
  function expirePulses() {
    for (const g of S.gates.values()) {
      for (const [id, v] of g.inputs) {
        if (v < 0 || !Number.isFinite(v) || v >= S.turn) continue;
        g.inputs.set(id, -1);
        g.dirty = true;
      }
    }
  }

  const lootName = (o: PlacedObject) =>
    (typeof o.props.name === "string" && o.props.name.trim()) || str(o.props.type, "chest").replace(/^./, (c) => c.toUpperCase());

  /** Links into loot: lock/close/disable lock it, toggle flips, anything else (open, enable, unlock, activate) unlocks. */
  /**
   * Can a released monster come out on cell `c`? In bounds, not rock or a standing falling-block
   * piece, not the party's cell, nothing holding it and no standing blocking decoration. The host's
   * walkability (doors, its colliders) counts too, except on a cell whose furniture the sim has
   * destroyed (the host only learns of that when it settles this step's events).
   */
  function releaseCellFree(c: CellRef): boolean {
    if (!releasePassable(c)) return false;
    const party = curInput?.player ?? S.lastPlayer;
    if ((party && same(party, c)) || (S.lastPlayer && same(S.lastPlayer, c))) return false;
    if (occupantAt(c) || reserved.some((r) => same(r, c))) return false;
    return !allDecorations().some((f) => f.props.blocksMove !== false && (pieceLive(f) || heldFurniture.has(f.id)) && same(furniturePos(f), c));
  }
  /** Terrain a released monster's search may cross (ignores who stands there). */
  function releasePassable(c: CellRef): boolean {
    if (!inBounds(c.x, c.z) || blockedAt(c.x, c.z)) return false;
    const walk = curInput?.walkable ?? hostWalkable;
    if (!walk || walk(c.x, c.z)) return true;
    return allDecorations().some((f) => !pieceLive(f) && !heldFurniture.has(f.id) && same(furniturePos(f), c));
  }

  /**
   * A link reached monster `m` (from `sourceId`): a dormant one is released. Inert: it wakes where
   * it stands. Absent: it appears on its placed cell if free, else the nearest free cell (breadth
   * first, N, E, S, W, within Chebyshev 3); with none it stirs and stays dormant (a later link
   * retries). Not dormant, or dead: nothing happens. It is not alerted: it spots the party on its own sight.
   */
  function releaseMonster(m: PlacedObject, sourceId: string) {
    const ms = S.monsters.get(m.id)!;
    if (!ms.dormant || ms.dead) return;
    const from = dormantOf(m) === "absent" ? "absent" : "inert";
    let cell: CellRef | null = { x: ms.x, z: ms.z };
    if (from === "absent") {
      const start = { x: m.x, z: m.z };
      cell = null;
      const seen = new Set([`${start.x},${start.z}`]);
      const queue: CellRef[] = [start];
      while (queue.length) {
        const c = queue.shift()!;
        // It never comes out on a warding glyph, but the search crosses them.
        if (releaseCellFree(c) && monsterMayStep(m, c)) { cell = c; break; }
        for (const s of STEPS) {
          const n = { x: c.x + s.x, z: c.z + s.z };
          const key = `${n.x},${n.z}`;
          if (seen.has(key) || chebyshev(n, start) > 3) continue;
          seen.add(key);
          if (releasePassable(n)) queue.push(n);
        }
      }
      if (!cell) {
        emit({ kind: "message", sourceId, text: `${capital(theName(m))} stirs but has no room to come out` });
        return;
      }
    }
    ms.dormant = false;
    ms.x = cell.x;
    ms.z = cell.z;
    const brain = S.brains.get(m.id)!;
    // Out somewhere else (its placed cell was taken): that is now home, so it doesn't walk back to it.
    brain.home = { ...cell };
    // Its first action is next turn, so it can't act (or attack) on the turn it appears.
    brain.nextMove = Math.max(brain.nextMove, S.turn + 1);
    brain.nextAttack = Math.max(brain.nextAttack, S.turn + 1);
    emit({ kind: "state", sourceId, text: `${capital(theName(m))} is released!`, released: { id: m.id, x: cell.x, z: cell.z, from } });
  }

  function lockLoot(o: PlacedObject, action: Link["action"]) {
    const ls = S.lootStates.get(o.id)!;
    const locked = action === "toggle" ? !ls.locked : action === "lock" || action === "close" || action === "disable";
    if (locked === ls.locked) return;
    ls.locked = locked;
    emit({ kind: "state", sourceId: o.id, text: `${lootName(o)}: ${locked ? "locks" : "unlocks"} with a click` });
  }

  /** One rolled item per catalogue id in an itemList prop value (unknown, deleted ids are skipped; the editor warns about them). */
  function rollItemIds(ids: unknown, uid: () => string): ItemFound[] {
    const out: ItemFound[] = [];
    for (const id of itemIdsOf({ itemIds: ids })) {
      const d = itemById.get(id);
      if (d) out.push(itemFromDef(d, uid(), rng, depth));
    }
    return out;
  }

  /** Roll a container's contents (once: on its first open). */
  function rollContents(o: PlacedObject) {
    const gold = Math.max(0, rollDice(str(o.props.gold, "0"), rng));
    const gems = Array.from({ length: Math.max(0, rollDice(str(o.props.gems, "0"), rng)) }, () => gemValue(rollDie(20, rng)));
    const uid = () => `loot_${o.id}_${++S.lootSeq}`;
    const entries: ItemFound[] = [];
    if (gold > 0)
      entries.push({ uid: uid(), defId: null, ...coinFields(gold, opts.coins), slots: coinSlots(gold) });
    for (const g of gems)
      entries.push({ uid: uid(), defId: null, name: itemDisplayName({ baseName: GEM_NAME }), baseName: GEM_NAME, article: articleFor({ baseName: GEM_NAME }), sprite: "", kind: "treasure", valueTier: gemTier(g), value: g, slots: 1 });
    const firstItem = entries.length;
    const fromDef = (d: ItemDef): ItemFound => itemFromDef(d, uid(), rng, depth);
    entries.push(...rollItemIds(o.props.itemIds, uid));
    for (const name of str(o.props.items, "").split(",").map((t) => t.trim()).filter(Boolean)) {
      const d = itemByName.get(name.toLowerCase());
      if (d) { entries.push(fromDef(d)); continue; }
      const a = adHocItem(name);
      entries.push({ uid: uid(), defId: null, name: itemDisplayName({ baseName: a.name }), baseName: a.name, article: articleFor({ baseName: a.name }), sprite: a.sprite, kind: a.kind, valueTier: a.valueTier, value: deriveValue(a, rng), slots: a.slots });
    }
    return { gold, gems, items: entries.slice(firstItem).map((e) => e.name), entries };
  }

  /** "5 gp, 2 gems (10 gp, 50 gp), a rusty key" for a list of entries. */
  function describe(entries: readonly ItemFound[]): string {
    const gems = entries.filter((e) => e.kind === "treasure" && e.defId === null && e.baseName === GEM_NAME);
    const others = entries.filter((e) => !gems.includes(e) && e.kind !== "coins").map((e) => e.name);
    return [
      ...entries.filter((e) => e.kind === "coins").map((e) => e.name),
      ...(gems.length ? [`${gems.length} gem${gems.length === 1 ? "" : "s"} (${gems.map((g) => `${g.value} gp`).join(", ")})`] : []),
      ...others,
    ].join(", ");
  }

  /**
   * The player opens a loot container: roll its contents (first open only) and spill them onto the
   * floor, in the half of the container's cell nearest the player. Walk-over loot under the player
   * spills into the half of the player's own cell they're facing (`faced` = the cell in front).
   */
  function openLoot(o: PlacedObject, player: CellRef, faced: CellRef) {
    const ls = S.lootStates.get(o.id)!;
    const name = lootName(o);
    if (ls.locked) { emit({ kind: "message", sourceId: o.id, text: `${name}: it's locked` }); return; }
    const firstOpen = !ls.opened;
    ls.opened = true;
    const roll = firstOpen ? rollContents(o) : { gold: 0, gems: [] as number[], items: [] as string[], entries: [] as ItemFound[] };
    const underfoot = o.x === player.x && o.z === player.z;
    const cell = { x: o.x, z: o.z };
    const spilled = roll.entries.length
      ? putDown(roll.entries, cell, underfoot ? unitStep(player, faced) : unitStep(cell, player), o.id)
      : [];
    const text = spilled.length
      ? `${name}: you find ${describe(roll.entries)}`
      : firstOpen ? `${name}: it's empty` : `${name}: empty`;
    emit({
      kind: "loot", sourceId: o.id,
      loot: {
        id: o.id, gold: roll.gold, gems: [...roll.gems], items: [...roll.items],
        entries: spilled.map((f) => ({ ...f.item })), spilled, opened: true, firstOpen,
      },
      text,
    });
  }

  /** Fire `fromId`'s links; with `ev`, only those listening to it (see traps/linkEvents' linkListens). */
  function propagate(fromId: string, depth: number, ev?: TriggerEvent, gates?: PendingGates) {
    for (const l of linksFrom.get(fromId) ?? []) {
      // A link into a gate is an input: it hears every event, and its action is ignored.
      if (isGateId(l.to)) { gateInput(l.to, l.from, ev, gates === "pulse"); continue; }
      if (gates === "only") continue;
      if (ev !== undefined && !linkListens(l, ev)) continue;
      const loot = lootById.get(l.to);
      if (loot) { lockLoot(loot, l.action); continue; }
      const mon = monsterById.get(l.to);
      if (mon) { releaseMonster(mon, l.from); continue; }
      const light = lightState(l.to);
      if (light) switchLight(l.to, lightSwitch(l.action, light.on), "link");
      if (light || decorationById.has(l.to)) continue; // other furniture ignores links
      const target = byId.get(l.to)!;
      const st = S.state.get(l.to)!;
      if (target.trapType === "door") {
        const op: Record<typeof l.action, DoorOp> = { activate: "toggle", toggle: "toggle", open: "open", close: "close", enable: "unlock", disable: "lock", lock: "lock", unlock: "unlock" };
        doorCmd(target, op[l.action]);
        continue;
      }
      // lock/unlock on a legacy doorLock drive its open state (open = unlocked); elsewhere they read as disable/enable.
      const action: Link["action"] = l.action === "lock" || l.action === "unlock"
        ? target.trapType === "doorLock" ? (l.action === "lock" ? "close" : "open") : (l.action === "lock" ? "disable" : "enable")
        : l.action;
      switch (action) {
        case "activate":
          activate(l.to, depth);
          break;
        case "toggle":
        case "enable":
        case "disable":
          if (st.broken || st.disarmed) break;
          if (target.trapType === "illusoryWall") {
            // Enable re-hides it as a solid wall (whatever Starts revealed says); disable opens it
            // fully, even a see-through barrier. Toggle re-hides an open wall and opens anything else.
            const on = action === "toggle" ? illusionLook(target, st) === "open" : action === "enable";
            st.enabled = on;
            if (on) st.illusionRevealed = false;
            const look = illusionLook(target, st);
            emit({ kind: "state", sourceId: l.to, text: `${objectLabel(target)}: ${on ? "a wall appears" : "the wall fades away"}`, illusion: { id: l.to, active: look !== "open", look } });
            break;
          }
          st.enabled = action === "toggle" ? !st.enabled : action === "enable";
          if (target.trapType === "timer") {
            if (st.enabled) { startTimer(target, st); break; }
            cancelTimer(l.to);
          }
          if (!st.enabled && target.trapType === "flameWall") douse(target, st, "the flames die out");
          emit({ kind: "state", sourceId: l.to, text: `${objectLabel(target)}: ${st.enabled ? "enabled" : "disabled"}` });
          break;
        case "open":
        case "close":
          if (action === "open" && !st.open) st.poured = 0; // closed → open: a fresh Run for (turns) count
          st.open = action === "open";
          stateMsg(target, st);
          if (target.trapType === "doorLock") bridgeLock(target, st);
          break;
      }
    }
  }

  /** Light a light or put it out; nothing when it is so already or the piece is destroyed. */
  function switchLight(id: string, on: boolean, by: "link" | "host") {
    const light = lightState(id);
    if (!light || light.on === on || S.furniture.get(id)?.destroyed) return;
    light.on = on;
    const placed = byId.get(id);
    const name = placed ? objectLabel(placed) : furnitureName(decorationById.get(id)!);
    emit({ kind: "state", sourceId: id, text: `${capital(name)}: ${on ? "lit" : "goes out"}`, light: { id, on, by } });
  }

  /**
   * Read a sign if this turn's input counts as reading it (its Read on setting) and Repeats / Max
   * reads allow it. Broadcasts the Note on the sign channel (Receivers listening on it fire too),
   * then fires the sign's links. Links ignore delay.
   */
  function readSign(o: PlacedObject, input: TurnInput) {
    const ss = S.signStates.get(o.id)!;
    if (S.furniture.get(o.id)?.destroyed) return; // a destroyed sign can't be read
    const cell = { x: o.x, z: o.z };
    const mode = signReadOn(o);
    const underfoot = !input.interactRemote && o.props.blocksMove === false && input.player.x === o.x && input.player.z === o.z;
    const near = (c: CellRef) => Math.abs(c.x - o.x) + Math.abs(c.z - o.z) <= 1;
    const byInteract = (mode === "interact" || mode === "both") && !!input.interact && (has([cell], input.interact) || underfoot);
    const byStep = (mode === "adjacent" || mode === "both") && near(input.player) && !near(input.prev);
    if (!byInteract && !byStep) return;
    if (!bool(o.props.repeat, true) && ss.reads >= 1) return;
    const max = Math.max(0, num(o.props.maxReads, 0));
    if (max > 0 && ss.reads >= max) return;
    ss.reads++;
    const label = typeof o.props.name === "string" && o.props.name.trim() ? o.props.name.trim() : "Sign";
    const note = typeof o.props.notes === "string" ? o.props.notes.trim() : "";
    if (note) {
      emit({ kind: "broadcast", sourceId: o.id, channel: SIGN_CHANNEL, message: note, text: `${label} reads: "${note}"` });
      receive(SIGN_CHANNEL, 1);
    } else emit({ kind: "message", sourceId: o.id, text: `${label}: (blank)` });
    propagate(o.id, 1);
  }

  /** A blade's attack on whoever is in its target cell now: d20 + Attack bonus, hits on 11+. */
  function bladeStrike(o: PlacedObject, label: string, n = 1) {
    // A disc spinning for several turns says nothing on the later ones when nobody is in contact.
    if (n > 1) {
      const v = victimsInReach(o);
      if (!v.player && !v.monsters.length && !v.furniture.length) return;
    }
    const natural = rollDie(20, rng);
    const bonus = num(o.props.attackBonus, 0);
    const roll = natural + bonus;
    check(overCheck({
      check: "attack", actor: "trap", dice: "d20", target: 11, roll: natural, bonus, success: roll >= 11, sourceId: o.id, x: o.x, z: o.z,
      label: label, pass: "hit", fail: "miss",
    }));
    if (roll >= 11) hurt(o, label, rollDice(str(o.props.damage, "1d8"), rng), ` — hits (${roll})`);
    else emit({ kind: "effect", sourceId: o.id, text: `${label}: ${o.trapType === "serratedDisc" ? "grinds past" : "swings"} and misses (${roll})` });
  }

  /** How many turns a serrated disc spins for (at least 1). */
  // Capped at the registry max (99): hand-edited levels skip the Inspector, and each spin turn queues a strike.
  const discSpinTurns = (o: PlacedObject) => Math.min(99, Math.max(1, Math.floor(num(o.props.spinTurns, 1))));

  function processPending(depth: number) {
    // Loop because firing can schedule zero-delay follow-ups in the same turn, and gates settle after
    // each round of due work (their zero-delay links may make more).
    for (let guard = 0; guard < 64; guard++) {
      const due = S.pending.filter((p) => p.at <= S.turn);
      if (!due.length) {
        if (!settleGates()) return;
        continue;
      }
      S.pending = S.pending.filter((p) => p.at > S.turn);
      for (const p of due) {
        // A firing queued before per-link events (no `event`) fires as its source's main event.
        if (p.kind === "links") propagate(p.id, depth, p.event ?? trigInfo.get(p.id)?.counted, p.gates);
        else if (p.kind === "strike") {
          const o = byId.get(p.id);
          const bst = S.state.get(p.id);
          if (o && !bst?.broken && !bst?.disarmed) {
            const outer = effectDepth;
            effectDepth = depth;
            try { bladeStrike(o, objectLabel(o), p.n); } finally { effectDepth = outer; }
          }
        } else {
          const o = byId.get(p.id)!;
          const st = S.state.get(p.id)!;
          delete st.pendingAt;
          if (!st.enabled) continue;
          emit({ kind: "trigger", sourceId: p.id, text: `${objectLabel(o)}: time's up!` });
          if (bool(o.props.repeat, false)) {
            // Rest for the Cooldown, then count the Delay again.
            const at = S.turn + timerCooldown(o) + timerDelay(o);
            S.pending.push({ at, kind: "timer", id: p.id });
            st.pendingAt = at;
          }
          propagate(p.id, depth);
        }
      }
    }
  }

  /**
   * The step's tests for one trigger, by who may set it off (monsters are checked after they move,
   * see monsterEvents; here "any" = the player or pushed furniture). null when nobody here can.
   */
  function inputTests(o: PlacedObject, def: TrapTypeDef, input: TurnInput): { enter: () => boolean; leave: () => boolean; interact: () => boolean } | null {
    const whoDefault = def.params.find((p) => p.key === "who")?.default;
    const who = str(o.props.who, typeof whoDefault === "string" ? whoDefault : "player");
    const byPlayer = who === "player" || who === "any";
    const byFurniture = who === "furniture" || who === "any";
    if (!byPlayer && !byFurniture) return null;
    const cells = footprintCells(o);
    const nowIn = byPlayer && has(cells, input.player);
    const wasIn = byPlayer && has(cells, input.prev);
    const movers = byFurniture ? (input.movers ?? []) : [];
    const moverIn = (m: { at: CellRef; prev: CellRef }) => has(cells, m.at);
    const moverWasIn = (m: { at: CellRef; prev: CellRef }) => has(cells, m.prev);
    return {
      enter: () => (nowIn && !wasIn) || movers.some((m) => moverIn(m) && !moverWasIn(m)),
      leave: () => (!nowIn && wasIn) || movers.some((m) => !moverIn(m) && moverWasIn(m)),
      interact: () => {
        // From a distance only what's in the clicked cell counts; a lever or button on a wall counts when the
        // clicked cell is its mount wall and the party is on its open side.
        if (input.interactRemote) {
          if (!byPlayer || !input.interact) return false;
          if (displayOf(o) === "wall") return has([mountWallCell(o)], input.interact) && onOpenSide(o, input.player) && (!input.interactWallIds || input.interactWallIds.includes(o.id));
          return has(cells, input.interact);
        }
        return byPlayer && !!input.interact && (has(cells, input.interact) || has(cells, input.player));
      },
    };
  }

  /** Triggers without per-link events (glyphs): set off by entering. Receivers only by broadcasts. */
  function triggered(o: PlacedObject, def: TrapTypeDef, input: TurnInput): boolean {
    if (def.id === "receiver") return false;
    return inputTests(o, def, input)?.enter() ?? false;
  }

  /**
   * The events a trigger with per-link events (`info`) has this step, among those it offers: leave
   * before enter (one occupant leaves and another arrives: it ends held), then interact / tamper.
   * A lever's interact is a flip: on, or off when it is on.
   */
  function eventsOf(o: PlacedObject, def: TrapTypeDef, info: TriggerInfo, input: TurnInput): TriggerEvent[] {
    const t = inputTests(o, def, input);
    if (!t) return [];
    const lever = o.trapType === "lever";
    const out: TriggerEvent[] = [];
    for (const ev of ["leave", "enter", "interact", "tamper"] as const) {
      if (!info.events.includes(ev)) continue;
      if (ev === "leave" || ev === "enter" ? t[ev]() : !lever && t.interact()) out.push(ev);
    }
    if (lever && t.interact()) out.push(S.state.get(o.id)?.on ? "off" : "on");
    return out;
  }

  /** Every trigger `input` sets off: the party's step or interact, and the furniture it moved (`movers`). */
  function fireTriggers(input: TurnInput): void {
    for (const o of traps) {
      const def = getTrapType(o.trapType)!;
      // Timers count down; gates follow their inputs and token triggers the tokens (stepping on their cell does nothing).
      if (!isTriggerType(def) || def.id === "timer" || isGateId(o.id) || isTokenTrigger(o)) continue;
      const info = trigInfo.get(o.id);
      if (info) for (const ev of eventsOf(o, def, info, input)) fireEvent(o, ev, 0);
      else if (triggered(o, def, input)) activate(o.id, 0);
    }
  }

  /**
   * Advance every rolling piece by its Roll speed: the roll phase, once per step, after the party and
   * before the monsters. The party stands on `S.lastPlayer`, which moves when a piece rolling into it
   * shoves it aside, or a block landing on it does.
   */
  function advanceRolls(input: TurnInput) {
    const partyAt = (): CellRef => S.lastPlayer ?? input.player;
    const walkable = input.walkable ?? ((x: number, z: number) => !solidAt(x, z));
    const drop = (roll: Roll) => { S.rolls = S.rolls.filter((r) => r !== roll); };
    for (const roll of [...S.rolls]) {
      if (roll.at > S.turn) continue;
      const block = furnitureBlocks.get(roll.blockId);
      const rs = block && rollSettings(block);
      if (!rs || !rolling(roll.id)) { drop(roll); continue; }
      const piece = pieceObject(block, sealPieceIndex(roll.id)!);
      const label = objectLabel(block), name = furnitureName(piece);
      const step = FACING_STEP[roll.dir];
      const ahead = (c: CellRef): CellRef => ({ x: c.x + step.x, z: c.z + step.z });
      const costTo = (at: CellRef, c: CellRef) => {
        const { floorH } = level.cells;
        return rollCost(floorH[at.z * level.width + at.x], floorH[c.z * level.width + c.x], input.fluidLevelAt?.(c.x, c.z) ?? 0);
      };
      const end = (why: RollStop) => {
        const at = furniturePos(piece);
        drop(roll);
        emit({ kind: "roll", sourceId: block.id, roll: { id: roll.id, from: { ...at }, to: { ...at }, energy: roll.energy, stopped: why }, text: `${label}: the ${name} comes to rest` });
      };
      let moved = 0;
      for (; moved < rs.speed; moved++) {
        const at = furniturePos(piece);
        const c = ahead(at);
        const onCell = (o: PlacedObject) => o.x === c.x && o.z === c.z;
        if (solidAt(c.x, c.z) || tooSteep(level, at, c) === "up") { end("wall"); break; } // it rolls down any ledge, but up none
        if (level.objects.some((o) => o.kind === "stairs" && onCell(o))) { end("stairs"); break; }
        if (traps.some((o) => o.trapType === "illusoryWall" && onCell(o) && illusionBlocks(o) && illusionLook(o, S.state.get(o.id)) !== "open")) { end("wall"); break; }
        // The host applies this step's door changes after it: at a door that is about to open or shut,
        // wait a turn and look again.
        const shut = !!input.doorShut?.(c.x, c.z);
        const doorHere = traps.find((o) => o.trapType === "door" && onCell(o));
        let willShut = shut;
        for (const e of events) {
          if (!doorHere || e.door?.id !== doorHere.id) continue;
          if (e.door.op === "open") willShut = false;
          else if (e.door.op === "close") willShut = true;
          else if (e.door.op === "toggle") willShut = !willShut;
        }
        if (willShut !== shut) break;
        if (shut) { end("door"); break; }
        const cost = costTo(at, c);
        if (cost > roll.energy) { end("energy"); break; }
        // What it can't hurt stops it.
        const standing = () => allDecorations().some((f) => f.id !== roll.id && stopsRoll(f) && pieceLive(f) && same(furniturePos(f), c));
        if (loots.some((o) => onCell(o) && o.props.blocksMove !== false)
          || allDecorations().some((f) => f.id !== roll.id && stopsRoll(f) && !isDestructible(f) && pieceLive(f) && same(furniturePos(f), c))) { end("furniture"); break; }
        const inWay = occupantAt(c);
        const ms = inWay && S.monsters.get(inWay.id);
        if (inWay && (!ms || (!ms.dead && !active(ms)))) { end("creature"); break; }
        // The hit: one roll for everyone there.
        const victims: Victims = {
          player: same(partyAt(), c),
          monsters: monsterObjs.filter((m) => active(S.monsters.get(m.id)!) && same(posOf(m), c)),
          furniture: liveFurnitureIn([c]).filter((f) => f.id !== roll.id),
        };
        const first = events.length;
        if (victims.player || victims.monsters.length || victims.furniture.length) hurt(block, label, rollDice(rs.damage, rng), ` — the ${name} rolls in`, victims);
        if (!rolling(roll.id)) { drop(roll); break; } // a death's or a break's link destroyed it
        if (standing()) { end("furniture"); break; }
        // Whoever is still standing there needs a side cell; one without stops it, and then nobody moves.
        const taken: CellRef[] = [];
        const open = (k: CellRef) =>
          inBounds(k.x, k.z) && !blockedAt(k.x, k.z) && walkable(k.x, k.z) && !occupantAt(k) && !same(k, partyAt())
          && !reserved.some((r) => same(r, k)) && !taken.some((t) => same(t, k));
        const sides = rollSides(roll.dir).map((s) => ({ x: c.x + s.x, z: c.z + s.z }));
        let stuck = false;
        let push: CellRef | undefined;
        if (same(partyAt(), c) && !events.slice(first).some((e) => e.kind === "damage" && e.lethal)) {
          push = [...sides.filter((s) => same(s, input.prev)), ...sides].find(open);
          if (push) taken.push(push); else stuck = true;
        }
        const shoves: { m: PlacedObject; to: CellRef }[] = [];
        for (const m of monsterObjs) {
          const s = S.monsters.get(m.id)!;
          if (s.dead || !occupies(m, s) || !same(posOf(m), c)) continue;
          const to = sides.find((k) => open(k) && monsterMayStep(m, k)) ?? sides.find(open);
          if (to) { taken.push(to); shoves.push({ m, to }); } else stuck = true;
        }
        if (stuck) { end("creature"); break; }
        for (const { m, to } of shoves) {
          const s = S.monsters.get(m.id)!;
          s.x = to.x;
          s.z = to.z;
          emit({ kind: "move", sourceId: m.id, move: { id: m.id, from: { ...c }, to: { ...to } }, text: `${capital(theName(m))} is shoved clear of the ${name}` });
        }
        if (push) {
          S.lastPlayer = { ...push };
          reserved.push({ ...push });
        }
        roll.energy = Math.min(MAX_ROLL_ENERGY, roll.energy - cost);
        placeFurniture(roll.id, c);
        emit({
          kind: "roll", sourceId: block.id, roll: { id: roll.id, from: { ...at }, to: { ...c }, energy: roll.energy, ...(push ? { push: { ...push } } : {}) },
          fx: { preset: "dust", cells: [{ ...c }] }, text: `${label}: the ${name} rolls on`,
        });
        // The party's shove isn't a step: only the piece sets triggers off here.
        fireTriggers({ turn: S.turn, player: partyAt(), prev: partyAt(), movers: [{ id: roll.id, at: c, prev: at }] });
        if (!rolling(roll.id)) { drop(roll); break; }
        if (has(sunkenPitCells(level, (id) => !!S.state.get(id)?.revealed), c)) { end("pit"); break; }
      }
      // It went its full distance: if it can't afford the next cell it rests now, not a turn later.
      if (moved === rs.speed && rolling(roll.id)) {
        const at = furniturePos(piece), c = ahead(at);
        if (!solidAt(c.x, c.z) && costTo(at, c) > roll.energy) end("energy");
      }
    }
  }

  return {
    snapshot() {
      return encode(S);
    },
    discSpin(id) {
      const o = byId.get(id);
      if (!o || o.trapType !== "serratedDisc") return undefined;
      let firedTurn: number | undefined;
      for (const q of S.pending) {
        if (q.kind !== "strike" || q.id !== id) continue;
        const t = q.at - (typeof q.n === "number" && Number.isInteger(q.n) && q.n >= 1 ? q.n : 1);
        if (firedTurn === undefined || t < firedTurn) firedTurn = t;
      }
      return firedTurn === undefined ? undefined : { firedTurn, spinTurns: discSpinTurns(o) };
    },
    look(input) {
      S.turn = input.turn;
      events = [];
      for (const o of traps) {
        const st = S.state.get(o.id)!;
        if (!isSpottable(o, st) || !facedBy(o, input.player, input.facing)) continue;
        const chance = detectChanceOf(o);
        const spot = detectRollOf(chance, rng);
        if (!spot.spotted) continue;
        // Only a real roll that succeeded: chance 6 rolls nothing, and a miss stays silent.
        if (spot.rolled !== null) {
          check(underCheck({
            check: "detect", actor: "party", dice: "d6", target: chance, roll: spot.rolled, success: true, sourceId: o.id, x: o.x, z: o.z,
            label: "Spot a trap", pass: "spotted", fail: "missed",
          }));
        }
        st.revealed = true;
        emit({ kind: "state", sourceId: o.id, text: spotText(o), detected: { id: o.id, trapType: o.trapType ?? "", x: o.x, z: o.z, how: "passive" } });
      }
      return events;
    },
    step(input) {
      S.turn = input.turn;
      events = [];
      gasAt = input.gasAt;
      S.lastPlayer = input.player;
      curInput = input;
      reserved = [];
      if (input.walkable) hostWalkable = input.walkable;
      destroyerAt = input.destroyerAt ?? (() => undefined);
      boot(S.turn);
      expirePulses();
      // The party's attack lands first, so a monster it kills never gets to hit back.
      if (input.attack) resolvePartyAttack(input.attack, input);
      // Interacting opens loot on the faced cell, or walk-over loot underfoot.
      if (input.interact) {
        const target = input.interact;
        const underfoot = (k: PlacedObject) => !input.interactRemote && k.props.blocksMove === false && k.x === input.player.x && k.z === input.player.z;
        const o = loots.find((k) => k.x === target.x && k.z === target.z) ?? loots.find(underfoot);
        if (o) openLoot(o, input.player, target);
      }
      for (const o of signs) readSign(o, input);
      fireTriggers(input);
      // "Revealed by touch" illusory walls dispel when walked into.
      for (const o of traps) {
        const st = S.state.get(o.id)!;
        if (o.trapType !== "illusoryWall" || illusionLook(o, st) === "open" || str(o.props.dispelledBy, "touch") !== "touch") continue;
        // A blocking wall (or barrier) is opened by bump(); this is the stepping-on reveal for
        // non-blocking walls (and a blocking one or a barrier the party got onto some other way).
        if (o.x === input.player.x && o.z === input.player.z && !has([o], input.prev)) reveal(o, st);
      }
      // Effects placed directly on a cell with no trigger linked to them fire when stepped on.
      const linkedTargets = new Set(level.links.map((l) => l.to));
      for (const o of traps) {
        const def = getTrapType(o.trapType)!;
        if (def.category !== "effect" || linkedTargets.has(o.id)) continue;
        if (["door", "drain", "fluidSource", "sea", "light", "doorLock", "illusoryWall", "rotatingPuzzle", "darts", "statueProjectile"].includes(def.id)) continue;
        const cells = footprintCells(o);
        if (has(cells, input.player) && !has(cells, input.prev)) activate(o.id, 0);
      }
      processPending(0);
      // Burning walls of flame hurt anyone standing in them, then die down.
      for (const o of traps) {
        const st = S.state.get(o.id)!;
        if (o.trapType !== "flameWall" || !st.burnUntil || st.burnStart === S.turn) continue;
        if (S.turn >= st.burnUntil) douse(o, st, "the flames die down");
        else if (playerInReach(o) || monstersInReach(o).length || liveFurnitureIn(targetCells(level, o)).length) hurt(o, objectLabel(o), rollDice(str(o.props.damage, "2d6"), rng), " — in the flames");
      }
      // Rolling furniture moves next, so the monsters act on where it left the party.
      let after = input;
      if (input.only === undefined && S.rolls.length) {
        advanceRolls(input);
        processPending(0);
        const party = S.lastPlayer ?? input.player;
        if (!same(party, input.player)) after = { ...input, player: party, prev: party };
      }
      // Then the monsters take their turn; any that walk onto monster triggers set them off.
      const monsterMovers = monsterPhase(after);
      if (monsterMovers.length || smashed) {
        fireMonsterTriggers(monsterMovers);
        processPending(0);
      }
      // NPCs amble after the monsters (not in combat sub-steps); they never set triggers off.
      if (input.only === undefined) npcPhase(after);
      sweepEngaged();
      curInput = undefined; // fire, broadcast and disarm effects must not read this step's previous cell
      return events;
    },
    stateOf(id) {
      return S.state.get(id);
    },
    gateState(id) {
      const o = byId.get(id);
      const g = S.gates.get(id);
      const op = gateOp(o);
      if (!o || !g || !op) return undefined;
      return {
        op,
        inputs: (gateIns.get(id) ?? []).map((from) => {
          const v = g.inputs.get(from) ?? -1;
          const on = v >= S.turn;
          return { from, on, ...(on && Number.isFinite(v) ? { until: v } : {}) };
        }),
      };
    },
    signState(id) {
      const ss = S.signStates.get(id);
      return ss && { ...ss };
    },
    monsterState(id) {
      return S.monsters.get(id);
    },
    monsterAt(cell) {
      return activeMonsterAt(cell)?.id;
    },
    occupantAt(cell) {
      return occupantAt(cell)?.id;
    },
    npcState(id) {
      const st = S.npcs.get(id);
      return st && !st.gone ? { x: st.x, z: st.z, seen: [...st.seen] } : undefined;
    },
    npcAt(cell) {
      return npcOn(cell)?.id;
    },
    removeNpc(id) {
      const st = S.npcs.get(id);
      if (!st || st.gone) return false;
      st.gone = true;
      return true;
    },
    markLineSeen(id, lineId) {
      S.npcs.get(id)?.seen.add(lineId);
    },
    holdCell(id) {
      const ms = S.monsters.get(id);
      if (!ms?.dead || held.has(id)) return;
      // A hold added after the kill step (a host's setDeathEffect in its "monster" handler) can't
      // take a cell something else has moved onto since: the corpse then plays without a hold.
      if (occupantAt({ x: ms.x, z: ms.z })) return;
      held.add(id);
    },
    releaseCell(id) {
      held.delete(id);
    },
    holdFurniture(id) {
      if (typeof id !== "string" || !S.furniture.get(id)?.destroyed) return;
      const f = allDecorations().find((o) => o.id === id);
      if (!f || f.props.blocksMove === false) return;
      // Taken after the step that destroyed it: a monster that moved onto the cell since keeps it.
      if (occupantAt(furniturePos(f))) return;
      heldFurniture.add(id);
    },
    releaseFurniture(id) {
      heldFurniture.delete(id);
    },
    engaged() {
      return monsterObjs.filter((m) => { const ms = S.monsters.get(m.id)!; return ms.engaged && active(ms) && !shielded(m); }).map((m) => m.id);
    },
    spawned() {
      return spawns.slice();
    },
    spawnMonster(templateId, party, turn) {
      const template = placedMonsters.get(templateId);
      if (!template) throw new Error(`Roguelike: can't spawn a copy of "${templateId}": it isn't a placed monster on this level`);
      S.turn = turn;
      // The copy-to-be, to judge cells it would avoid (a warding glyph): no state, so never charmed.
      const probe = spawnOf(template, spawnId(templateId, S.spawnSeq + 1), party);
      // Breadth first from the party (N, E, S, W) over passable terrain, up to path distance 6.
      const dist = new Map<string, number>([[`${party.x},${party.z}`, 0]]);
      const queue: CellRef[] = [{ x: party.x, z: party.z }];
      const byDist: CellRef[][] = [[], [], [], [], [], [], []];
      for (let q = 0; q < queue.length; q++) {
        const c = queue[q];
        const d = dist.get(`${c.x},${c.z}`)!;
        if (d > 0 && !same(c, party) && releaseCellFree(c) && monsterMayStep(probe, c)) byDist[d].push(c);
        if (d >= 6) continue;
        for (const [dx, dz] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) {
          const n = { x: c.x + dx, z: c.z + dz };
          const k = `${n.x},${n.z}`;
          if (dist.has(k) || !releasePassable(n)) continue;
          dist.set(k, d + 1);
          queue.push(n);
        }
      }
      let candidates = [...byDist[2], ...byDist[3]];
      if (!candidates.length) candidates = [...byDist[4], ...byDist[5], ...byDist[6]];
      if (!candidates.length) candidates = byDist[1];
      if (!candidates.length) return undefined;
      const cell = candidates[rollDie(candidates.length, rng) - 1];
      const id = spawnId(templateId, ++S.spawnSeq);
      const o = spawnOf(template, id, cell);
      const hp = Math.max(1, rollDice(str(o.props.hitDice, "1d8"), rng));
      S.monsters.set(id, { hp, maxHp: hp, dead: false, x: cell.x, z: cell.z, behaviour: "chase", hostile: true, alerted: false, engaged: false, dormant: false, poisoned: 0, charmed: false });
      S.brains.set(id, { home: { ...cell }, lastSeen: { x: party.x, z: party.z }, returning: false, nextMove: turn + 1, nextAttack: turn + 1 });
      monsterObjs.push(o);
      spawns.push(o);
      monsterById.set(id, o);
      return o;
    },
    lootState(id) {
      return S.lootStates.get(id);
    },
    furnitureState(id) {
      const fs = S.furniture.get(id);
      return fs ? { hp: fs.hp, maxHp: fs.maxHp, destroyed: fs.destroyed } : undefined;
    },
    rolling,
    pieceIds(blockId) {
      return (livePieces.get(blockId) ?? []).map((p) => p.id);
    },
    floorItems() {
      return S.floor.map(copyFloor);
    },
    pickUp(uids) {
      const want = new Set(uids);
      const taken = S.floor.filter((f) => want.has(f.item.uid));
      S.floor = S.floor.filter((f) => !want.has(f.item.uid));
      return taken.map((f) => ({ ...f.item }));
    },
    dropItems(items, at, dir) {
      return putDown(items, at, dir);
    },
    setFloorAmount(uid, amount) {
      const f = S.floor.find((k) => k.item.uid === uid);
      if (!f || f.item.kind !== "coins" || !Number.isFinite(amount) || amount < 1) return undefined;
      const gp = Math.round(amount);
      // A pile drawn with its own (non-coin-tier) sprite keeps it.
      const ownSprite = f.item.sprite !== "" && f.item.sprite !== coinSprite(f.item.amount ?? f.item.value, opts.coins);
      f.item = { ...f.item, ...coinFields(gp, opts.coins), ...(ownSprite ? { sprite: f.item.sprite } : {}) };
      return copyFloor(f);
    },
    disarm(id, t, player, dOpts) {
      const o = byId.get(id);
      const st = S.state.get(id);
      if (!o || !st) throw new Error(`No trap "${id}" on this level`);
      const chance = disarmChanceOf(o);
      const block = disarmBlock(o, st, dOpts?.swinging);
      if (block) return { outcome: "refused", block, events: [], chance };
      S.turn = t;
      S.lastPlayer = player;
      reserved = [];
      events = [];
      let rolled: number | undefined;
      let ok: boolean;
      if (typeof dOpts?.result === "boolean") ok = dOpts.result;
      else if (chance >= 6) ok = true;
      else {
        rolled = rollDie(6, rng);
        ok = rolled <= chance;
      }
      const label = objectLabel(o);
      check(underCheck({
        check: "disarm", actor: "party", dice: "d6", target: chance, ...(rolled !== undefined ? { roll: rolled } : {}), success: ok, sourceId: id, x: o.x, z: o.z,
        label: `Disarm ${label}`, pass: "disarmed", fail: "failed",
      }));
      if (ok) {
        st.disarmed = true;
        st.enabled = false;
        st.spent = true;
        emit({ kind: "state", sourceId: id, text: disarmText(label), disarmed: { id } });
        return { outcome: "success", events, chance, ...(rolled !== undefined ? { rolled } : {}) };
      }
      emit({ kind: "state", sourceId: id, text: "You fail to disarm it." });
      let outcome: DisarmOutcome["outcome"] = "fail";
      if (disarmSetsOffOf(o)) {
        outcome = "setoff";
        activate(id, 0);
        processPending(0);
        sweepEngaged();
      }
      return { outcome, events, chance, ...(rolled !== undefined ? { rolled } : {}) };
    },
    damageFurniture(id, amount, t, player, type = DEFAULT_MELEE_DAMAGE_TYPE) {
      const fs = S.furniture.get(id);
      const f = fs ? allDecorations().find((o) => o.id === id) : undefined;
      if (!fs || !f || !isDestructible(f)) throw new Error(`No destructible furniture "${id}" on this level`);
      S.turn = t;
      S.lastPlayer = player;
      reserved = [];
      events = [];
      if (fs.destroyed) return [];
      hurtFurniture(null, f, "", { amount, type }, "");
      processPending(0);
      sweepEngaged();
      return events;
    },
    damageMonster(id, amount, t, player, type, provoked) {
      const m = monsterById.get(id);
      const ms = S.monsters.get(id);
      if (!m || !ms) throw new Error(`No monster "${id}" on this level`);
      if (!active(ms)) throw new Error(`${capital(theName(m))} can't be hurt (${ms.dead ? "dead" : "dormant"})`);
      S.turn = t;
      S.lastPlayer = player;
      reserved = [];
      events = [];
      dealToMonster(m, { amount, type }, (dealt) => ({ text: `${capital(theName(m))} takes ${dealt} ${type} damage${hpNote(ms)}` }));
      if (provoked) {
        provoke(m, ms);
        afterPartyHit(m, ms);
      } else if (ms.dead) monsterDied(m);
      processPending(0);
      sweepEngaged();
      return events;
    },
    heal(id, amount) {
      const ms = S.monsters.get(id);
      const fs = S.furniture.get(id);
      const it = ms && !ms.dead ? ms : fs && !fs.destroyed ? fs : undefined;
      if (!it) return undefined;
      const before = it.hp;
      it.hp = Math.min(it.maxHp, before + amount);
      return { healed: it.hp - before, hp: it.hp, maxHp: it.maxHp };
    },
    lightOn(id) {
      const light = lightState(id);
      return light && light.on && !S.furniture.get(id)?.destroyed;
    },
    setLight(id, on, t) {
      S.turn = t;
      events = [];
      switchLight(id, on, "host");
      return events;
    },
    bump(cell, t) {
      S.turn = t;
      events = [];
      for (const o of traps) {
        const st = S.state.get(o.id)!;
        if (o.trapType !== "illusoryWall" || illusionLook(o, st) === "open" || !illusionBlocks(o)) continue;
        if (o.x !== cell.x || o.z !== cell.z || str(o.props.dispelledBy, "touch") !== "touch") continue;
        reveal(o, st);
      }
      return events;
    },
    detectMagic(inReach, t, player) {
      S.turn = t;
      S.lastPlayer = player;
      events = [];
      const found = magicTargets(traps, (id) => S.state.get(id), inReach);
      for (const o of found.walls) reveal(o, S.state.get(o.id)!);
      for (const o of found.traps) {
        S.state.get(o.id)!.revealed = true;
        emit({ kind: "state", sourceId: o.id, text: spotText(o), detected: { id: o.id, trapType: o.trapType ?? "", x: o.x, z: o.z, how: "magic" } });
      }
      for (const o of found.illusions) {
        const st = S.state.get(o.id)!;
        st.revealed = true;
        st.disarmed = true;
        st.enabled = false;
        st.spent = true;
        emit({
          kind: "state", sourceId: o.id, text: seeThroughText(o),
          detected: { id: o.id, trapType: o.trapType ?? "", x: o.x, z: o.z, how: "magic" }, disarmed: { id: o.id },
        });
      }
      return events;
    },
    fire(id, t, player) {
      S.turn = t;
      if (player) S.lastPlayer = player;
      reserved = [];
      events = [];
      const gate = isGateId(id) ? byId.get(id) : undefined;
      if (gate) {
        emit({ kind: "message", sourceId: id, text: `${objectLabel(gate)}: gates follow their inputs (can't be fired)` });
        return events;
      }
      activate(id, 0);
      processPending(0);
      sweepEngaged();
      return events;
    },
    broadcast(channel, t, player) {
      S.turn = t;
      if (player) S.lastPlayer = player;
      reserved = [];
      events = [];
      receive(channel.trim(), 0);
      processPending(0);
      sweepEngaged();
      return events;
    },
    fluidPlates(t, levelAt, player) {
      S.turn = t;
      if (player) S.lastPlayer = player;
      reserved = [];
      events = [];
      for (const o of traps) {
        if (o.trapType !== "pressurePlate" || str(o.props.who, "any") !== "water") continue;
        const st = S.state.get(o.id);
        if (!st) continue;
        const level = typeof o.props.waterLevel === "number" && Number.isFinite(o.props.waterLevel) ? o.props.waterLevel : 7;
        const wanted = str(o.props.waterFluid, ANY_FLUID);
        const here = levelAt(o.x, o.z);
        const wet = !!here && (wanted === ANY_FLUID || here.type === wanted) && here.level >= level;
        if (wet === st.wet) continue;
        // The state follows the water even while spent, disabled or broken, so a later re-enable doesn't fire for a stale rise.
        st.wet = wet;
        fireEvent(o, wet ? "enter" : "leave", 0);
      }
      processPending(0);
      sweepEngaged();
      return events;
    },
    checkTokens(t, getToken, fired, player, surroundings) {
      const changed: { o: PlacedObject; seen: string; event: "on" | "off" | undefined }[] = [];
      for (const o of traps) {
        const r = readTokenTrigger(o, getToken);
        if (r && r.seen !== S.state.get(o.id)!.tokenSeen) changed.push({ o, ...r });
      }
      // Nothing to do: touch no state (gates mustn't settle early).
      if (!changed.length) return [];
      S.turn = t;
      if (player) S.lastPlayer = player;
      if (surroundings?.walkable) hostWalkable = surroundings.walkable;
      if (surroundings?.destroyerAt) destroyerAt = surroundings.destroyerAt;
      reserved = [];
      events = [];
      // Arriving comes before the first step: what goes off now must find timers and gates running.
      // Timers still count from that step, the next turn.
      boot(t + 1);
      for (const { o, seen, event } of changed) {
        // Recorded even while spent, disabled or stopped, so a later re-enable doesn't fire for an old change.
        S.state.get(o.id)!.tokenSeen = seen;
        const key = `${o.id}:${event ?? "any"}`;
        if (fired.has(key)) {
          emit({ kind: "message", sourceId: o.id, text: `${objectLabel(o)}: token loop, stopped` });
          if (event) followStopped(o, S.state.get(o.id)!, event);
          continue;
        }
        fired.add(key);
        if (event) fireEvent(o, event, 0);
        else activate(o.id, 0);
      }
      processPending(0);
      sweepEngaged();
      return events;
    },
    sourcesPoured(t, ids, player) {
      S.turn = t;
      if (player) S.lastPlayer = player;
      reserved = [];
      events = [];
      for (const id of ids) {
        const o = byId.get(id);
        const st = S.state.get(id);
        if (!o || !st || o.trapType !== "fluidSource" || !st.open) continue;
        const limit = Math.floor(num(o.props.runTurns, 0));
        if (limit <= 0) continue;
        st.poured++;
        if (st.poured >= limit) {
          st.open = false;
          stateMsg(o, st);
        }
      }
      return events;
    },
    gasExposure(t, reading, player) {
      S.turn = t;
      if (player) S.lastPlayer = player;
      reserved = [];
      events = [];
      gasAt = reading;
      const owns = (o: PlacedObject, c: CellRef) => { const g = reading(c.x, c.z); return !!g && g.sourceId === o.id && g.density >= GAS_THRESHOLD; };
      // Whatever the trap's enabled, spent or disarmed state: a released cloud stays dangerous.
      for (const o of traps) {
        if (o.trapType !== "gas") continue;
        const variant = gasVariant(o.props.gas);
        const who: Victims = {
          player: !!S.lastPlayer && owns(o, S.lastPlayer),
          monsters: monsterObjs.filter((m) => active(S.monsters.get(m.id)!) && owns(o, posOf(m))),
          furniture: variant === "mist" || variant === "sleep" ? [] : allDecorations().filter((f) => isDestructible(f) && pieceLive(f) && owns(o, furniturePos(f))),
        };
        if (!who.player && !who.monsters.length && !who.furniture.length) continue;
        gassed(o, objectLabel(o), who);
      }
      processPending(0);
      sweepEngaged();
      return events;
    },
    patchMonster(id, patch) {
      const m = monsterObjs.find((k) => k.id === id);
      const ms = S.monsters.get(id);
      if (!m || !ms) throw new Error(`No monster "${id}" on this level`);
      for (const k of Object.keys(patch)) {
        if (!(MONSTER_PATCH_KEYS as readonly string[]).includes(k)) throw new Error(`Can't set "${k}" on a monster`);
      }
      const int = (k: "hp" | "maxHp" | "x" | "z") => {
        const v = patch[k];
        if (v === undefined) return undefined;
        if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${k} must be a number`);
        return Math.round(v);
      };
      const flag = (k: "dead" | "hostile" | "alerted" | "engaged") => {
        const v = patch[k];
        if (v !== undefined && typeof v !== "boolean") throw new Error(`${k} must be true or false`);
        return v;
      };
      const counter = (k: "poisoned") => {
        const v = patch[k];
        if (v === undefined) return undefined;
        if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 99) throw new Error(`${k} must be a whole number, 0–99`);
        return v;
      };
      const poisoned = counter("poisoned") ?? ms.poisoned;
      if (patch.charmed !== undefined && typeof patch.charmed !== "boolean") throw new Error("charmed must be true or false");
      const maxHp = int("maxHp") ?? ms.maxHp;
      if (maxHp < 1) throw new Error("maxHp must be at least 1");
      let hp = Math.max(0, Math.min(maxHp, int("hp") ?? ms.hp));
      const dead = flag("dead");
      if (dead === true) hp = 0;
      else if (dead === false && hp <= 0) hp = maxHp;
      const x = int("x") ?? ms.x;
      const z = int("z") ?? ms.z;
      if (x !== ms.x || z !== ms.z) {
        if (!inBounds(x, z)) throw new Error(`(${x}, ${z}) is off the map`);
        if (solidAt(x, z)) throw new Error(`(${x}, ${z}) is solid rock`);
        const other = occupantAt({ x, z });
        if (other && other.id !== id) throw new Error(`${capital(monsterName(other))} is already standing on (${x}, ${z})`);
      }
      const wantHostile = flag("hostile");
      const alerted = flag("alerted") ?? ms.alerted;
      const wantEngaged = flag("engaged");
      const nowDead = hp <= 0;
      if (patch.charmed === true && wantHostile === true) throw new Error("A charmed monster can't be hostile");
      if (patch.charmed === true && !nowDead && ms.dormant) throw new Error("A dormant monster can't be charmed until a link releases it");
      // Charming makes it peaceful; making it hostile (as an attack would) breaks a charm.
      const charmed = !nowDead && (patch.charmed ?? (wantHostile === true ? false : ms.charmed));
      const hostile = charmed ? false : (wantHostile ?? ms.hostile);
      if (wantEngaged === true && !nowDead) {
        if (charmed) throw new Error("A charmed monster never fights");
        if (ms.behaviour === "static") throw new Error("A static monster never fights");
        if (ms.dormant) throw new Error("A dormant monster can't fight until a link releases it");
        if (!hostile) throw new Error("Only a hostile monster can be engaged");
      }
      const wasDead = ms.dead;
      ms.maxHp = maxHp;
      ms.hp = hp;
      ms.dead = nowDead;
      ms.x = x;
      ms.z = z;
      ms.hostile = hostile;
      ms.alerted = alerted;
      ms.engaged = !nowDead && hostile && (wantEngaged ?? ms.engaged);
      ms.poisoned = nowDead ? 0 : poisoned;
      ms.charmed = charmed;
      // A revive ends any hold on its corpse; a debugger kill holds like any other death.
      if (!nowDead) held.delete(id);
      else if (!wasDead && opts.holdsCellOnDeath?.(id)) held.add(id);
      const brain = S.brains.get(id)!;
      if (nowDead && !wasDead) brain.lastSeen = null;
      if (!hostile) brain.lastSeen = null;
      if (nowDead || !hostile) calm(m, ms);
      if (charmed) brain.returning = false;
      return { ...ms };
    },
    throwAt(id, effect, t, player) {
      const m = monsterById.get(id);
      const ms = S.monsters.get(id);
      if (!m || !ms) throw new Error(`No monster "${id}" on this level`);
      if (!active(ms)) throw new Error(`${capital(theName(m))} can't be hit by a throw (${ms.dead ? "dead" : "dormant"})`);
      if (effect !== "poison" && effect !== "charm") throw new Error(`Unknown throw effect "${String(effect)}"`);
      S.turn = t;
      if (player) S.lastPlayer = player;
      reserved = [];
      events = [];
      if (effect === "poison") {
        // The impact: 1d4, no save.
        const amount = Math.max(1, rollDice("1d4", rng));
        dealToMonster(m, { amount, type: "poison" }, (dealt) => ({
          sourceId: m.id, fx: { preset: "poison", cells: [posOf(m)] },
          text: `${capital(theName(m))} is splashed with poison for ${dealt}${hpNote(ms)}`,
        }));
        poisonMonster(m, ms);
      } else charmMonster(m, ms, { preset: "charm", cells: [posOf(m)] });
      processPending(0);
      sweepEngaged();
      return events;
    },
    castAt(at, spell, burst, t, player) {
      const id = typeof at === "string" ? at : null;
      const m = id === null ? null : monsterById.get(id);
      const ms = id === null ? null : S.monsters.get(id);
      if (m === undefined || ms === undefined) throw new Error(`No monster "${id}" on this level`);
      if (m && ms && !active(ms)) throw new Error(`${capital(theName(m))} can't be hit by a spell (${ms.dead ? "dead" : "dormant"})`);
      if (!spellNeedsTarget(spell.effect)) throw new Error(`A "${spell.effect}" spell isn't cast at a monster`);
      S.turn = t;
      S.lastPlayer = player;
      reserved = [];
      events = [];
      const type = spellDamageType(spell);
      const to = typeof at === "string" ? posOf(m!) : { x: at.x, z: at.z };
      const others = monsterObjs.filter((k) => {
        const ks = S.monsters.get(k.id)!;
        return k.id !== id && active(ks) && ks.hostile && !ks.charmed && burst.some((c) => c.x === ks.x && c.z === ks.z);
      });
      // Only the first event draws the bolt; it bursts over every cell the spell reaches.
      const bolt: TrapFx = { preset: `spell:${spell.effect === "charm" ? "charm" : type}`, cells: burst.length ? [...burst] : [to], from: { ...player }, to };
      const amount = spell.effect === "charm" ? 0 : Math.max(1, rollDice(spellDice(spell), rng));
      const hit = m ? [m, ...others] : others;
      if (!hit.length) emit({ kind: "effect", text: "It hits nobody", fx: bolt });
      for (const k of hit) {
        const ks = S.monsters.get(k.id)!;
        const fx = k === hit[0] ? { fx: bolt } : {};
        if (spell.effect === "charm") {
          charmMonster(k, ks, k === hit[0] ? bolt : { preset: "charm", cells: [posOf(k)] });
          continue;
        }
        dealToMonster(k, { amount, type }, (dealt) => ({ sourceId: k.id, ...fx, text: `${capital(theName(k))} takes ${dealt} ${type} damage${hpNote(ks)}` }));
        if (spell.effect === "poison") poisonMonster(k, ks);
        else {
          provoke(k, ks);
          afterPartyHit(k, ks);
        }
      }
      processPending(0);
      sweepEngaged();
      return events;
    },
    swapWithParty(id, partyCell, t) {
      const m = monsterById.get(id);
      const ms = S.monsters.get(id);
      if (!m || !ms) throw new Error(`No monster "${id}" on this level`);
      if (!active(ms) || !ms.charmed) throw new Error(`${capital(theName(m))} isn't charmed: it won't swap places`);
      if (!Number.isInteger(partyCell.x) || !Number.isInteger(partyCell.z) || !inBounds(partyCell.x, partyCell.z)) throw new Error("The party's cell is off the map");
      S.turn = t;
      reserved = [];
      events = [];
      const from = posOf(m);
      const to = { x: partyCell.x, z: partyCell.z };
      ms.x = to.x;
      ms.z = to.z;
      // The party takes the monster's old cell.
      S.lastPlayer = { ...from };
      emit({ kind: "move", sourceId: m.id, move: { id: m.id, from, to: { ...to } }, text: `${capital(theName(m))} swaps places with you` });
      // Triggers meant for monsters go off under it, as if it had walked there.
      const movers: MonsterMover[] = [{ id: m.id, at: { ...to }, prev: from }];
      fireMonsterTriggers(movers);
      processPending(0);
      sweepEngaged();
      return events;
    },
    patchState(id, patch) {
      if (!isRecord(patch)) throw new Error("The patch must be an object");
      const keys = Object.keys(patch);
      if (allDecorations().some((o) => o.id === id && !isDestructible(o))) throw new Error(`"${id}" isn't destructible furniture`);
      // A forgotten piece has no entry: it is gone (as if it never dropped).
      const fs = S.furniture.get(id);
      if (fs) {
        const p = patch as FurnitureStatePatch;
        for (const k of keys) if (k !== "hp" && k !== "destroyed") throw new Error(`Can't set "${k}" on furniture`);
        if (p.hp !== undefined && (typeof p.hp !== "number" || !Number.isFinite(p.hp))) throw new Error("hp must be a number");
        if (p.destroyed !== undefined && typeof p.destroyed !== "boolean") throw new Error("destroyed must be true or false");
        let hp = p.hp === undefined ? fs.hp : Math.max(0, Math.min(fs.maxHp, Math.round(p.hp)));
        let destroyed = fs.destroyed;
        if (p.destroyed === true || (p.destroyed === undefined && hp <= 0)) { destroyed = true; hp = 0; }
        else if (p.destroyed === false || p.hp !== undefined) { destroyed = false; hp = Math.max(1, hp); }
        fs.hp = hp;
        fs.destroyed = destroyed;
        if (destroyed) clearPiece(id);
        else {
          // A repaired newest piece is standing again.
          const blockId = isPieceId(id) ? sealBlockIdOf(id)! : undefined;
          const bst = blockId === undefined ? undefined : S.state.get(blockId);
          if (bst && sealPieceIndex(id) === bst.pieces) bst.sealed = true;
        }
        return { hp: fs.hp, maxHp: fs.maxHp, destroyed: fs.destroyed };
      }
      const ls = S.lootStates.get(id);
      if (ls) {
        const p = patch as LootStatePatch;
        for (const k of keys) {
          if (k !== "locked" && k !== "opened") throw new Error(`Can't set "${k}" on loot`);
          if (typeof p[k] !== "boolean") throw new Error(`${k} must be true or false`);
        }
        Object.assign(ls, p);
        return { ...ls };
      }
      const o = byId.get(id);
      const st = S.state.get(id);
      if (!o || !st) throw new Error(`No trap, loot or furniture "${id}" on this level`);
      const p = patch as TrapStatePatch;
      // A gate's output is set silently (no links), as a lever's is; nothing else applies to it.
      if (isGateId(id)) for (const k of keys) if (k !== "on") throw new Error(`Can't set "${k}" on a gate (only on)`);
      if (p.broken !== undefined && !isBladeTrap(o)) throw new Error("Only blade traps can be broken");
      for (const k of keys) {
        if ((TRAP_PATCH_BOOLS as readonly string[]).includes(k)) {
          if (typeof p[k as (typeof TRAP_PATCH_BOOLS)[number]] !== "boolean") throw new Error(`${k} must be true or false`);
        } else if ((TRAP_PATCH_INTS as readonly string[]).includes(k)) {
          const v = p[k as (typeof TRAP_PATCH_INTS)[number]];
          if (typeof v !== "number" || !Number.isInteger(v) || v < 0) throw new Error(`${k} must be a whole number, 0 or more`);
        } else throw new Error(`Can't set "${k}" on a trap`);
      }
      if (p.position !== undefined && o.trapType === "rotatingPuzzle") {
        const positions = Math.max(2, num(o.props.positions, 4));
        if (p.position >= positions) throw new Error(`position must be 0–${positions - 1}`);
      }
      if (p.sealed === true && !furnitureBlocks.has(id)) throw new Error("Only a falling block with dropped furniture can have a piece in place");
      if (p.open === true && !st.open) st.poured = 0; // closed → open: a fresh Run for (turns) count
      Object.assign(st, p);
      if (p.sealed !== undefined && furnitureBlocks.has(id)) {
        const newest = st.pieces ? S.furniture.get(sealPieceId(id, st.pieces)) : undefined;
        const standing = !!newest && !newest.destroyed;
        // Putting a piece in place (when the newest isn't standing) drops a fresh one; clearing it removes
        // the newest silently, and it is forgotten at once (its id then reads as gone).
        if (p.sealed && !standing) dropPiece(o, st);
        if (!p.sealed && standing) {
          forgetPiece(id, sealPieceId(id, st.pieces));
        }
        st.sealed = p.sealed;
      }
      // As an enable link: enabling an illusory wall re-hides it as a solid wall.
      if (o.trapType === "illusoryWall" && p.enabled === true) st.illusionRevealed = false;
      return { ...st };
    },
  };
}
