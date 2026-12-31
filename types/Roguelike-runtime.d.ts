// Public TypeScript contract for the standalone game runtime (dist-runtime/Roguelike-runtime.js).
// Every method, event and load option of the game; the constants and helpers index.ts also exports are in
// DOCUMENTATION.md section 11.7. src/runtime/contract.test.ts fails to compile when this falls behind the source.
// Host projects copy this file next to the built runtime.

export type ItemKind = 'treasure' | 'consumable' | 'key' | 'junk'

/** What using a catalogue item does (consumables). */
export interface ItemUse {
  /** HP points added to the party's pool when used (integer 1-99), capped at maxHp. */
  heal?: number
  /** Catalogue id of the item left in the pack slot when used up (an empty bottle). */
  empty?: string
  /** The log line when used; blank = "You use the <name>.". */
  text?: string
  /** Using it detects magic (radius 4). */
  detectMagic?: boolean
}

/** What throwing a catalogue item at the faced monster does. */
export interface ItemThrown {
  effect: 'poison' | 'charm'
  /** The log line when thrown; blank = "You throw the <name>.". */
  text?: string
}

export type SpriteEffectType = 'outline' | 'flicker' | 'wobble' | 'glow' | 'dissolve'

/** One entry of a sprite effect stack. */
export interface SpriteEffect {
  id: string
  type: SpriteEffectType
  enabled: boolean
  params: Record<string, number | string | boolean>
}

export type DamageType =
  | 'slashing' | 'piercing' | 'bludgeoning' | 'fire' | 'cold' | 'acid' | 'lightning' | 'poison' | 'magic' | 'drowning'

/**
 * What an item does for the party as gear. "weapon" (wielded) and "worn" work while equipped, one of each at a
 * time; "carried" works from the pack. Ignored on consumables.
 */
export interface ItemGear {
  slot: 'weapon' | 'worn' | 'carried'
  /** Weapons only: the dice a melee hit rolls while wielded ("1d8"). Absent = the party's own. */
  damage?: string
  /** Weapons only: the type of the party's melee damage while wielded. Absent = the party's own. */
  damageType?: DamageType
  /** Damage of this type to the party is halved. */
  resist?: DamageType
  /** Added to the party's to-hit roll (-9..9, never 0). */
  attackBonus?: number
  /** Added to the party's melee damage (-9..9, never 0). */
  damageBonus?: number
  /** How much better the party's AC is (-9..9, never 0); positive lowers the descending AC. */
  acBonus?: number
}

/** What all the gear in use adds up to (Game.getGear). */
export interface GearTotals {
  /** The wielded weapon's dice, in place of the party's own; absent when it has none. */
  damage?: string
  /** The type of the party's melee damage now. */
  damageType: DamageType
  /** The damage types halved for the party, each once. */
  resists: DamageType[]
  attackBonus: number
  damageBonus: number
  /** Positive = better (taken off the descending AC). */
  acBonus: number
}

/**
 * The magic in an item, cast with Game.castItem. Each casting takes a charge: with none left a consumable is
 * used up, and any other item stays, spent.
 */
export interface ItemSpell {
  /** "damage", "poison" and "charm" go at a monster in sight and always hit; "heal" and "detectMagic" work on the party. */
  effect: 'damage' | 'poison' | 'charm' | 'heal' | 'detectMagic'
  /** The spell's own name ("fire bolt"). */
  name?: string
  /** What damage, poison and heal roll. Absent = 1d6 (poison 1d4). */
  dice?: string
  /** Damage only. Absent = magic. */
  damageType?: DamageType
  /** How far away the target can be, in cells (1-12). Absent = 6. */
  range?: number
  /** Other hostile monsters this close to the target are hit too (0-4, absent = 0); Detect magic: its reach (0-12, absent = 4). */
  radius?: number
  /** Castings a new item holds (1-99). Absent = 1. */
  charges?: number
  /** The log line when cast; blank = "You cast <spell> from the <item>.". */
  text?: string
}

/** A catalogue item (Project.items). Loot containers reference these by id and roll each into an ItemFound. */
export interface ItemDef {
  id: string
  name: string
  /** Atlas sprite name; "" = the host falls back by kind. */
  sprite: string
  kind: ItemKind
  /** Player-facing value hint, 0 (junk) .. 5 (priceless). */
  valueTier: 0 | 1 | 2 | 3 | 4 | 5
  /** Inventory slots, integer 1..4 (2 = bulky). */
  slots: number
  /** Exact gp value (hidden from the player); absent = derived from the tier at roll time. */
  value?: number
  notes?: string
  /** What using it does (consumables only); absent = it can't be used. */
  use?: ItemUse
  /** What throwing it at the faced monster does; absent = it can't be thrown. */
  thrown?: ItemThrown
  /** What it does as gear; absent = nothing. */
  gear?: ItemGear
  /** The magic in it; absent = none. */
  spell?: ItemSpell
  /** Rolls a quality when an instance spawns; deeper levels roll better ones. */
  variableQuality?: boolean
  /** Absent = automatic "a"/"an"; "" = no article; anything else is used as written. */
  article?: string
  /** Sprite tint (lowercase #rrggbb), copied onto each instance. */
  tint?: string
  /** Tint strength in (0, 1]; only with tint. */
  tintStrength?: number
  /** Sprite effect stack, copied onto each instance. */
  effects?: SpriteEffect[]
}

/** One rolled item instance: a catalogue item, coins, gems or an ad-hoc text item. */
export interface ItemFound {
  /** Unique per instance for the session. */
  uid: string
  /** Catalogue id, or null for coins, gems and ad-hoc items. */
  defId: string | null
  /** Full display name: article, quality word and quality symbols included. Coins: "50 gp". */
  name: string
  /** The name without its article or quality. Absent on coins. */
  baseName?: string
  article?: string
  quality?: string
  qualityWord?: string
  qualitySymbol?: string
  sprite: string
  kind: string
  valueTier: number
  /** Exact gp value (hidden from the player). */
  value: number
  slots: number
  /** Coins only: the gp amount. */
  amount?: number
  noSprite?: boolean
  tint?: string
  tintStrength?: number
  effects?: SpriteEffect[]
  /** Items with a spell: the castings left in this one (0 = spent). */
  charges?: number
}

/** An item lying on a level's floor; x/z are continuous cell units. */
export interface FloorItem {
  item: ItemFound
  x: number
  z: number
  /** The container or destroyed furniture it came out of (absent for dropped items). */
  sourceId?: string
}

/** One entry in the party's pack. */
export interface InventoryEntry extends ItemFound {
  /** 0..size-1. */
  slot: number
  /** True while it is wielded or worn; absent otherwise. */
  equipped?: true
}

/** The runtime's `inventory` load option. */
export interface InventoryOptions {
  /** How many slots, a whole number 1..64. Default 16. */
  slots?: number
  /** Most gp one coin slot holds, a whole number of at least 1. Default 1000. */
  coinSlotMax?: number
}

export interface MagicFound {
  id: string
  kind: 'wall' | 'trap' | 'illusion'
  trapType: string
  name: string
  x: number
  z: number
}

/**
 * useItem()'s result. `found`: what a Detect magic item revealed; absent on other items. `equipped`: weapons
 * and worn items only, true = now in use, false = taken off.
 */
export type UseResult =
  | { ok: true; text: string; found?: MagicFound[]; equipped?: boolean }
  | { ok: false; reason: 'missing' | 'notUsable' | 'unhurt' | 'busy' }

export type ThrowResult =
  | { ok: true; text: string; target: string; effect: ItemThrown['effect']; empty: FloorItem | null }
  | { ok: false; reason: 'missing' | 'notThrowable' | 'noTarget' | 'alreadyCharmed' | 'busy' }

/** dropItem()'s result. "key": keys can't be dropped. "busy": paused, busy, dead or loading. */
export type DropResult = 'ok' | 'missing' | 'key' | 'busy'

/** A monster a spell hit (a charm: amount 0). */
export interface SpellHit { id: string; amount: number; hp: number; dead: boolean }

/** A monster castItem() could aim at now. */
export interface SpellTarget { id: string; name: string; x: number; z: number; hostile: boolean }

/** A cell coloured by Game.markCells(): `colour` "#rrggbb", `opacity` 0-1 (default 0.45). */
export interface CellMark { x: number; z: number; colour: string; opacity?: number }

/** What a casting did; only the fields of its effect are there. */
export interface SpellResult {
  effect: ItemSpell['effect']
  text: string
  /** Castings left in the item. */
  charges: number
  target?: string
  /** Every monster hit, the target first. */
  hits?: SpellHit[]
  /** HP the party got back. */
  healed?: number
  found?: MagicFound[]
}

/** castItem()'s result. Refusals pass no turn and use no charge. */
export type CastResult =
  | ({ ok: true } & SpellResult)
  | { ok: false; reason: 'missing' | 'notCastable' | 'noCharges' | 'noTarget' | 'alreadyCharmed' | 'unhurt' | 'busy' }

export type InventoryReason =
  | 'pickup' | 'use' | 'drop' | 'throw' | 'restart' | 'checkpoint' | 'equip' | 'cast' | 'give' | 'take' | 'charges'

/** A player action for `Game.act`. */
export type Action =
  | 'moveForward' | 'moveBackward' | 'strafeLeft' | 'strafeRight'
  | 'turnLeft' | 'turnRight' | 'interact' | 'wait'

/** What kind of thing is in the party's way. */
/** 'ledge': nothing stands there, the floor is further up or down than the level lets the party walk. */
export type BlockedBy = 'furniture' | 'chest' | 'monster' | 'npc' | 'ledge'

/**
 * The party tried to move into a cell something is standing in, or whose floor is
 * too far up or down (kind 'ledge'), and stayed put. Fires on every
 * attempt; not for walls, doors, attacks or talks.
 */
export interface BlockedEvent {
  levelId: string
  /** The turn count before any turn the bump spends. */
  turn: number
  /** The object in the way (or a falling block's piece); '' for a ledge. */
  id: string
  name: string
  kind: BlockedBy
  /** The cell it holds (for a ledge, the cell the party tried to enter). */
  x: number
  z: number
  /** True for a pushable that couldn't be shoved. */
  pushable: boolean
  /** The log line for it, e.g. "The table is in the way". */
  text: string
}

export interface Game {
  /**
   * Perform a player action; resolves true if it happened (false while paused, dead or loading).
   * One action can wait while another resolves: a newer one replaces it, and the replaced one
   * resolves false. Throws on an unknown name.
   */
  act(action: Action): Promise<boolean>
  /** Subscribe to an event; returns the unsubscribe function. */
  on<K extends keyof GameEvents>(type: K, handler: (event: GameEvents[K]) => void): () => void
  /** The same, for the next one only. */
  once<K extends keyof GameEvents>(type: K, handler: (event: GameEvents[K]) => void): () => void
  off<K extends keyof GameEvents>(type: K, handler: (event: GameEvents[K]) => void): void
  /** Resolves once the start level is playable. */
  readonly ready: Promise<void>
  /** The loaded export. */
  readonly bundle: object
  pause(): void
  resume(): void
  restart(): Promise<void>
  destroy(): void
  getState(): GameState
  /** While paused: one action (default "wait"), then paused again. False when it didn't happen. */
  step(action?: Action): Promise<boolean>
  /** Put the party on a cell of any level. */
  teleport(levelId: string, x: number, z: number, facing?: Facing): Promise<void>
  /** Send a channel: every Receiver on it fires. */
  send(channel: string): void
  /** Set off a trap or trigger on the current level. */
  fire(objectId: string): void

  /** The last saved game, as JSON you can store, or null. The `checkpoint` event says when there is a new one. */
  getLastCheckpoint(): CheckpointState | null
  /** Go back to a saved game (default: the last one). Rejects, with nothing changed, when it doesn't fit this game. */
  restoreCheckpoint(state?: CheckpointState): Promise<void>
  /** Back to the last checkpoint, or a restart when there is none. */
  respawn(): Promise<'checkpoint' | 'restart'>

  setMode(mode: PlayMode): void
  getMode(): PlayMode
  /** Legacy: true = "realtime", false = "turnBased". */
  setRealtime(on: boolean): void
  setTickMs(ms: number): void
  /** How far away a click can use things, 1..12 cells. */
  setClickRange(cells: number): void
  /** Clicks damage destructible furniture by this much; null = they don't. */
  setClickDamage(amount: number | null): void
  getCanvas(): HTMLCanvasElement | null

  /** Everything on the current level with its state now (copies). */
  inspect(): GameSnapshot
  /** Debugging: change a monster's state. Throws a readable Error. */
  patchMonster(id: string, patch: MonsterPatch): MonsterState
  /** Debugging: change the state of a trap, door, container or destructible furniture. Throws a readable Error. */
  patchObject(id: string, patch: ObjectPatch): void
  /** Debugging: draw hidden traps. */
  setShowHidden(show: boolean): Promise<void>
  /**
   * Take an NPC off the current level for good: not drawn, its cell free, nobody to talk to. Saved in checkpoints;
   * restart() brings it back. False when it is gone already; throws on any other id.
   */
  removeNpc(id: string): boolean
  /** Build the current level again, keeping its state. */
  rebuild(): Promise<void>

  /** Do what a click at these page (client) coordinates would. */
  clickAt(clientX: number, clientY: number): boolean
  /** What is under the pointer; leaves out what the party can't see. */
  hoverAt(clientX: number, clientY: number): HoverTarget | null

  /** Take a choice of the open talk. False when there is none. */
  answerTalk(index: number): boolean
  /** Go on from a line with no choices, after its last page: to the line that follows (`continues`), else the talk ends. False when it has choices. */
  continueTalk(): boolean
  endTalk(): boolean
  /** Get the party up from a rest, without a `restinterrupt` event. False when it isn't resting. */
  endRest(): boolean
  getTalk(): TalkView | null
  /**
   * Where to load a sound from, by its name in the editor (a `talk` event's `voice`, a broadcast's `sound`): the file in the
   * export zip, as a blob: URL that lasts until destroy(), else the name under `sfxBase`.
   */
  soundUrl(name: string): string
  /** The volume of the sound effects or the music, 0..1 (clamped). */
  setVolume(channel: AudioChannel, volume: number): void
  /** Silence all the game's sound, or let it be heard again. The volumes are kept. */
  setMuted(on: boolean): void
  /**
   * Play a sound at the effects volume, for your own menus: its name in the editor, a file under `sfxBase`, or a URL. False
   * when it couldn't be played: also before the page's first click or key, and with `sound: false`.
   */
  playSfx(name: string): Promise<boolean>

  /** The traps the party could try to disarm now. */
  disarmable(): DisarmableTrap[]
  /** Try to disarm a trap (default: the first in reach); passes a turn. `result`: the host's own roll. */
  disarm(objectId?: string, opts?: { result?: boolean }): Promise<DisarmResult>
  /** Damage destructible furniture; passes a turn. */
  applyDamage(id: string, amount: number, type?: DamageType): Promise<ApplyDamageResult>
  /**
   * Hurt "party", a monster or destructible furniture at once, as a trap's hit does: resistance, drops, death channel and
   * links count. No turn passes; works in event handlers and while paused. Throws on an unknown id or a bad amount.
   */
  dealDamage(target: string, amount: number, opts?: DealDamageOptions): DealDamageResult
  /** Give "party", a monster or destructible furniture HP back, at most to its maximum; never revives. No turn passes. */
  heal(target: string, amount: number, opts?: { text?: string }): HealResult
  /** Reveal the magic within `radius` (0..12, default 4) in sight; passes a turn. */
  detectMagic(opts?: { radius?: number }): Promise<DetectMagicResult>

  getToken(key: string): TokenValue | undefined
  getTokens(): Record<string, TokenValue>
  /** Set a quest token; undefined deletes it. */
  setToken(key: string, value: TokenValue | undefined): void

  /** The renderer's (atomic-core's) handle of the current level. */
  getDungeon(): object | null
  /** A level's rooms and how they connect (default: the current level). */
  getRoomGraph(levelId?: string): RoomGraph | null
  /** The map of the explored level, one pixel per cell; the same canvas each time. Null while a level loads. */
  getMinimap(colors?: Partial<MinimapColors>): HTMLCanvasElement | null
  getPalette(): string[]
  /** The current level's colours: 1..255 of "#rrggbb". */
  setPalette(colours: string[]): void
  /** Draw the tops of walls, for a camera above the ceiling. */
  setTopsVisible(on: boolean): void
  /** Rain over open sky cells: on, off, or `null` for what each level says. */
  setRain(on: boolean | null): void
  setBumpAmount(amount: number): void
  getBumpAmount(): number
  readonly items: readonly ItemDef[]

  /** Pick items up off the current level's floor into the pack, by uid. Does not check reach; no turn passes. */
  pickUp(uids: string[]): ItemFound[]
  /** Drop items on the floor in front of the player. No turn passes; works while paused. */
  dropItems(items: ItemFound[]): FloorItem[]
  /** The pack: every entry (copies) with its slot, side and row, sorted by slot. */
  inventory(): InventoryEntry[]
  /** How many slots are empty. */
  freeSlots(): number
  /** Would the pack take this item (a floor item's uid on the current level, or an ItemFound)? */
  canFit(item: string | ItemFound): boolean
  /**
   * Use a pack item (consumable with Heal or Detect magic), or wield, put on or take off gear (a weapon or worn
   * item); passes a turn.
   */
  useItem(uid: string): Promise<UseResult>
  /** Throw a pack potion (an item with Thrown set) at the monster in the faced cell; passes a turn. */
  throwItem(uid: string): Promise<ThrowResult>
  /**
   * Cast the spell of a pack item (a staff, a scroll), taking a charge and passing a turn. At a monster: `target`,
   * else the first of spellTargets(). It needn't be wielded. `at`: at a cell instead (one of spellCells()): the
   * monster on it, if any, else the floor, hitting the hostile monsters within the spell's radius.
   */
  castItem(uid: string, opts?: { target?: string; at?: { x: number; z: number } }): Promise<CastResult>
  /** The monsters castItem(uid) could aim at now, the one it picks by itself first. */
  spellTargets(uid: string): SpellTarget[]
  /** The cells castItem(uid, { at }) could aim at now; with `at`, those the spell would reach from there ([] = can't aim there). */
  spellCells(uid: string, at?: { x: number; z: number }): { x: number; z: number }[]
  /**
   * The cell under page (client) coordinates, also a bare floor or wall; `id`: the object whose sprite is there. Works
   * while paused. Null outside the game.
   */
  cellAt(clientX: number, clientY: number): { x: number; z: number; id?: string } | null
  /** Colour the floor of these cells in the 3D view until the next call ([] clears) or level load. */
  markCells(cells: readonly CellMark[]): void
  /** Put a new catalogue item in the pack, wielded or worn with `equip`. Null when the pack is full. No turn passes, nothing is logged. */
  giveItem(itemId: string, opts?: { equip?: boolean }): InventoryEntry | null
  /** Put coins in the pack; returns how many went in (less when the coin slots are full). No turn passes, nothing is logged. */
  giveCoins(amount: number): number
  /**
   * Take a pack item away for good, or `amount` gp of a coin slot (default: all). Null, with nothing taken, for an unknown
   * uid or more gp than the slot holds. No turn passes, nothing is logged.
   */
  takeItem(uid: string, amount?: number): ItemFound | null
  /**
   * Set the charges of a pack item with a spell (0..99); without `charges`, fill it. Null for an unknown uid or an item
   * with no spell. No turn passes, nothing is logged.
   */
  setCharges(uid: string, charges?: number): InventoryEntry | null
  /** Drop a pack item in front of the player, passing a turn. Keys can't be dropped. */
  dropItem(uid: string, amount?: number): Promise<DropResult>
  /** The items on the current level's floor (all, or only `reachable` ones), oldest first. */
  floorItems(opts?: { reachable?: boolean }): (FloorItem & { reachable: boolean })[]

  /** Set any party stat: "hp", "maxHp", a melee stat or a host-defined name. */
  setStat(stat: string, value: number): void
  setHp(hp: number): void
  /** The party's stats (a copy): { hp, maxHp, ...stats }. */
  getStats(): Record<string, number>
  /** The type of the party's melee damage now: the wielded weapon's, else the party's own. */
  getDamageType(): DamageType
  /** What the party's gear does now (a copy). getStats() stays without it. */
  getGear(): GearTotals

  /** How dark the corners get where walls meet: 0 = off, 1 = black in the corner. Clamped to 0..1; throws unless finite. */
  setCornerShading(amount: number): void
  /** The corner shading in effect (0..1). */
  getCornerShading(): number
  /** Smaller, blended textures on distant walls, floors, ceilings and doors: less shimmer, a softer look. Throws unless a boolean. */
  setMipmaps(on: boolean): void
  /** Whether mipmaps are on. */
  getMipmaps(): boolean
  /**
   * Tilt the first-person view: degrees, positive = down, clamped to graphics.lookUpLimit and lookDownLimit (widened
   * to include graphics.cameraPitch). No turn passes. Kept across level changes and rebuilds; restart() and
   * checkpoint restores go back to Camera pitch; not saved. Throws unless `degrees` is a finite number.
   */
  setCameraPitch(degrees: number): void
  /** The view's pitch in degrees, positive = down. */
  getCameraPitch(): number
  /** The underwater view: strength 0..1 (0 = off) and whether it sways. Overrides the graphics settings. */
  setUnderwater(amount: number, opts?: { sway?: boolean }): void
  /** The underwater view in effect, and the fluid the camera is below now (its type id, or null). */
  getUnderwater(): { amount: number; sway: boolean; under: string | null }

  /** Light furniture that gives light on the current level, or put it out. False (with a warning) for anything else; no turn passes. */
  setLight(id: string, on: boolean): boolean
  /** The current level's lights (copies), lit or not, without destroyed ones. */
  getLights(): LightInfo[]

  /**
   * Put a sea on the current level in place of its Sea objects, or null to hold the sea off. It starts moving on the
   * next turn; with `levelsPerTurn` 0 it is drawn at once. Throws for a bad value or no level loaded.
   */
  setSea(sea: SeaInput | null): void
  /** Hand the current level's sea back to its Sea objects, from the next turn. */
  resetSea(): void
  /** The current level's sea, or null when there is none now. */
  getSea(): SeaInfo | null
  /** The tide of the current level's sea, or null: no sea with a tide is on, or setSea is in charge. */
  getTide(): TideInfo | null
  /** Pour fluid on a cell: `amount` in levels (7 = one floor step). Returns how much went in. */
  addFluid(x: number, z: number, type: string, amount?: number, opts?: { radius?: number; drowns?: string }): number
  /**
   * Set the drowning dice of a fluid type on the current level, such as `"2d4"`, or `""` so that it doesn't drown. A
   * Water source that pours it sets them again, and a sea has its own. Call it on every `levelchange`.
   */
  setDrowning(type: string, dice: string): void
  /** Dry the cells within `radius` of a cell, or the whole level. Returns how many. */
  removeFluid(x?: number, z?: number, radius?: number): number
  getFluidAt(x: number, z: number): FluidAt | null

  /**
   * Sprite effects. `target`: an object's id, "item:<uid>" for a floor item, or the player start's id for the party.
   * An unknown one gives null or false, with a warning.
   */
  getEffects(target: string): SpriteEffect[] | null
  /** Null puts the authored ones back. */
  setEffects(target: string, stack: SpriteEffectInput[] | null): boolean
  /** The new entry's id. */
  addEffect(target: string, effect: SpriteEffectInput, index?: number): string | null
  removeEffect(target: string, fxId: string): boolean
  moveEffect(target: string, fxId: string, toIndex: number): boolean
  setEffectEnabled(target: string, fxId: string, enabled: boolean): boolean
  patchEffect(target: string, fxId: string, params: Record<string, unknown>): boolean
  /** Tint an object's sprite; null puts its own tint back. */
  setTint(objectId: string, colour: string | null, strength?: number): boolean
  /** Text that rises from an object's sprite. */
  showFloatingText(target: string, text: string, colour?: string): boolean
  /** How a monster or furniture goes; null puts the authored effect back. */
  setDeathEffect(id: string, effect: DeathEffectInput | null): boolean
  getDeathEffect(id: string): DeathEffect | null
}

/** 0 = north (-z), 1 = east (+x), 2 = south (+z), 3 = west (-x). */
export type Facing = 0 | 1 | 2 | 3

/** "auto": realtime while exploring, turn-based in combat. */
export type PlayMode = 'auto' | 'realtime' | 'turnBased'

export interface GameState {
  levelId: string | null
  levelName: string | null
  x: number
  z: number
  facing: Facing
  hp: number
  maxHp: number
  /** hp and maxHp first, then the party's stats (ac, attackBonus, damageDice, damageDie, damageBonus, ...). */
  stats: Record<string, number>
  tokens: Record<string, TokenValue>
  turn: number
  dead: boolean
  paused: boolean
  mode: PlayMode
  /** Turns pass by themselves right now. */
  realtime: boolean
  combat: boolean
  /** A talk is open: actions are refused. */
  talking: boolean
  /** First to act first; empty outside combat. */
  initiative: InitiativeEntry[]
  tickMs: number
  clickRange: number
  /** A level is being built. */
  loading: boolean
  /** The pack (copies, sorted by slot). */
  inventory: InventoryEntry[]
  /** An action is still resolving. */
  busy: boolean
}

export interface InitiativeEntry { id: string; kind: 'party' | 'monster'; name: string; roll: number; score: number }

/** An object as placed in the editor. */
export interface PlacedObject {
  id: string
  kind: string
  x: number
  z: number
  facing?: Facing
  trapType?: string
  props: Record<string, unknown>
}

export interface MonsterState {
  hp: number
  maxHp: number
  dead: boolean
  x: number
  z: number
  behaviour: 'static' | 'guard' | 'chase' | 'wander'
  hostile: boolean
  /** Has seen the party at least once. */
  alerted: boolean
  /** In the fight. */
  engaged: boolean
  /** Waits for a link. */
  dormant: boolean
  /** Turns of poison left. */
  poisoned: number
  charmed: boolean
  /** It has begun a spell, which lands on its next action. */
  casting?: true
  /** It is running from the party. */
  fleeing?: true
}

export type MonsterPatch = Partial<Pick<MonsterState, 'hp' | 'maxHp' | 'dead' | 'x' | 'z' | 'hostile' | 'alerted' | 'engaged' | 'poisoned' | 'charmed'>>

/** A trap's state; which fields mean something goes by its type. */
export interface TrapState {
  enabled: boolean
  spent: boolean
  /** A lever, plate or gate is on. */
  on: boolean
  /** A sea, source or drain is on. */
  open: boolean
  broken: boolean
  disarmed: boolean
  /** The party has seen it. */
  revealed: boolean
}

export interface ObjectPatch {
  enabled?: boolean
  spent?: boolean
  activations?: number
  on?: boolean
  open?: boolean
  position?: number
  armedAt?: number
  broken?: boolean
  disarmed?: boolean
  sealed?: boolean
  locked?: boolean
  opened?: boolean
  hp?: number
  destroyed?: boolean
}

interface Snapshot<State> { id: string; name: string; object: PlacedObject; state: State }

/** getState() and everything on the current level. */
export interface GameSnapshot extends GameState {
  monsters: (Snapshot<MonsterState> & { initiative?: InitiativeEntry })[]
  traps: (Snapshot<TrapState> & { trapType: string; door?: { open: boolean; locked: boolean } })[]
  loot: Snapshot<{ locked: boolean; opened: boolean }>[]
  /** Destructible furniture only. */
  furniture: Snapshot<{ hp: number; maxHp: number; destroyed: boolean }>[]
  floor: (FloorItem & { reachable: boolean })[]
  /** The ids of the monsters in the fight. */
  engaged: string[]
  /** Every broadcast channel on the level. */
  channels: string[]
}

/** A saved game. Store it as JSON and give it back whole: what is in `levels` can change between versions. */
export interface CheckpointState {
  version: number
  checkpoint: { id: string; levelId: string; name: string }
  at: { levelId: string; x: number; z: number; facing: Facing }
  turn: number
  rng: number | null
  party: { hp: number; maxHp: number; stats: Record<string, number> }
  pack: { entries: InventoryEntry[]; coinSeq: number }
  tokens: Record<string, TokenValue>
  inside: string[]
  levels: Record<string, object>
}

export interface HoverItem { kind: 'item'; uid: string; item: ItemFound; x: number; z: number; reachable: boolean }

/** What every object under the pointer has. `reachable`: a click now would act on it. */
interface HoverBase { kind: 'object'; id: string; objectKind: string; x: number; z: number; reachable: boolean; name: string }

/** Furniture and signs that can break: `hp` and the rest are there only when Destructible is on. */
interface HoverFurniture { destructible: boolean; hp?: number; maxHp?: number; stage?: FurnitureStage; smashable?: boolean }

interface HoverTrapFields { trapType: string; armed: boolean; disarmed: boolean; disarmable: boolean; disarmChance?: number; block?: DisarmBlock }

/** An object under the pointer; `what` says which. */
export type HoverObject = HoverBase & (
  | ({ what: 'sign'; text: string; read: boolean; canRead: boolean } & HoverFurniture)
  | { what: 'door'; open: boolean; locked: boolean; canUnlock: boolean; keyItemIds?: string[]; keyTokens?: string }
  | { what: 'lever'; on: boolean }
  | { what: 'button' }
  | ({ what: 'tripwire' } & HoverTrapFields)
  | ({ what: 'trap' } & HoverTrapFields)
  | { what: 'monster'; hp: number; dormant: boolean; charmed: boolean; poisoned: number }
  | { what: 'npc'; canTalk: boolean }
  | { what: 'stairs' }
  | { what: 'loot'; type: string; opened: boolean }
  | ({ what: 'decoration'; type: string; destroyed: boolean } & HoverFurniture)
)

export type HoverTarget = HoverItem | HoverObject

export type TalkVia = 'click' | 'interact' | 'bump' | 'jump'

/** The open line of an NPC. */
export interface TalkView {
  npcId: string
  name: string
  lineId: string
  pages: string[]
  choices: { index: number; label: string }[]
  /** The recording of the line, for you to play: give it to soundUrl(). */
  voice?: string
  /** Another line follows this one, which has no choices: call continueTalk() after its last page. */
  continues: boolean
  x: number
  z: number
  via: TalkVia
}

export type TalkEndReason = 'host' | 'choice' | 'level' | 'restart' | 'death' | 'checkpoint'

export interface DisarmableTrap { id: string; trapType: string; label: string; x: number; z: number }

export interface DisarmResult {
  ok: boolean
  reason?: 'notVisible' | 'outOfReach' | 'notDisarmable' | 'alreadyDisarmed' | 'failed' | 'busy'
  /** The failure set it off. */
  triggered?: boolean
  id?: string
  text?: string
}

export interface DealDamageOptions {
  /** Default "magic". */
  type?: DamageType
  /** The log line, instead of the runtime's own. */
  text?: string
  /** A monster turns on the party, as after an attack (default). False: it takes it as from a trap. */
  provoke?: boolean
}

/** `amount`: after resistance; `lost`: the HP it cost; `dead`: it killed or destroyed the target. */
export type DealDamageResult =
  | { ok: true; target: string; amount: number; lost: number; hp: number; maxHp: number; dead: boolean; resisted?: number; text: string }
  | { ok: false; reason: 'dead' | 'destroyed' | 'dormant' | 'loading'; target: string }

export type HealResult =
  | { ok: true; target: string; healed: number; hp: number; maxHp: number }
  | { ok: false; reason: 'unhurt' | 'dead' | 'destroyed' | 'dormant' | 'loading'; target: string }

export type ApplyDamageResult =
  | { ok: true; id: string; hp: number; maxHp: number; destroyed: boolean; text: string }
  | { ok: false; reason: 'busy' | 'destroyed'; id?: string }

export type DetectMagicResult = { ok: true; found: MagicFound[]; text: string } | { ok: false; reason: 'busy' }

export type TokenValue = string | number | boolean
export type TokenOp = 'set' | 'clear' | 'increment' | 'decrement'

/** A quest token changed; `value` undefined: it was deleted. */
export interface TokenChange { key: string; value: TokenValue | undefined; prev: TokenValue | undefined; op: TokenOp; sourceId?: string }

export interface RoomGraph {
  rooms: { id: number; kind: 'room' | 'corridor'; name: string; rect: { x: number; z: number; w: number; h: number }; connections: number[] }[]
  startRoomId: number
  endRoomId: number
}

/** CSS hex colours. */
export type MinimapColors = Record<
  | 'floor' | 'floorDim' | 'wall' | 'wallDim' | 'doorOpen' | 'doorClosed' | 'doorLocked' | 'stairs' | 'chest' | 'sign'
  | 'item' | 'monster' | 'monsterFriendly' | 'monsterRemembered' | 'party', string>

/** A sprite effect to set; what is left out gets its default. */
export interface SpriteEffectInput { type: SpriteEffectType; id?: string; enabled?: boolean; params?: Record<string, unknown> }

export interface DeathEffect { type: DeathEffectType; durationMs: number; params: Record<string, number | string | boolean> }
export interface DeathEffectInput { type: DeathEffectType | 'none'; durationMs?: number; params?: Record<string, unknown> }
export type DeathEffectType = 'dissolve' | 'slice' | 'sink' | 'flash' | 'burn' | 'shatter' | 'squash'

/** Where the tide is. */
export type TidePhase = 'low' | 'rising' | 'high' | 'falling'

export interface TideInfo {
  phase: TidePhase
  /** 0 at low water, 1 at high water. */
  part: number
  /** Turns until the next phase. */
  turnsLeft: number
  /** The Sea object's id. */
  sourceId: string
}

/** What setSea takes. `height`: the surface's floor height in floor steps (-100..100, rounded to sevenths). */
export interface SeaInput {
  height: number
  /** A fluid that flows; default "water". */
  type?: string
  /** How fast the surface moves (0..70, 7 = one floor step, 0 = at once); default 7. */
  levelsPerTurn?: number
  /** Drowning dice once the water is over the camera; default "1d6", "" = doesn't drown. */
  drowns?: string
}

/** The current level's sea. Heights are floor heights in floor steps. */
export interface SeaInfo {
  type: string
  height: number
  /** Where the surface is heading; null while the sea is going away. */
  target: number | null
  levelsPerTurn: number
  /** The Sea object's id, or "fluid" for the host's. */
  sourceId: string
  /** Whether setSea is in charge on this level. */
  host: boolean
}

/** Fluid on a cell: its type id, depth in floor steps, and drawn level (7 per floor step). */
export interface FluidAt { type: string; depth: number; level: number }

/** Why a `fluidchange` fired. */
export type FluidChangeReason = 'sea' | 'flood' | 'drain' | 'flow' | 'host'

/** Furniture that gives light; `x`/`z`: where it stands now. */
export interface LightInfo {
  id: string
  name: string
  x: number
  z: number
  on: boolean
  colour: string
  brightness: number
  radius: number
}

/** Why rolling furniture came to rest. */
export type RollStop = 'energy' | 'wall' | 'door' | 'furniture' | 'creature' | 'pit' | 'stairs'

/**
 * A falling block's dropped furniture (`id`, from block `sourceId`) rolled one cell, `fromX`/`fromZ` to
 * `x`/`z` (`stopped` null), or came to rest (`stopped` says why; both cells are where it rests).
 */
export interface FurnitureMoveEvent {
  levelId: string
  turn: number
  id: string
  name: string
  sourceId: string
  x: number
  z: number
  fromX: number
  fromZ: number
  cause: 'roll'
  /** Roll energy left. */
  energy: number
  stopped: RollStop | null
  text: string
}

/** Where and when an event happened. */
export interface At { levelId: string; turn: number }

/** A melee attack roll. Ids are "party" or a monster's. */
export interface CombatRoll {
  by: 'party' | 'monster'
  attacker: string
  target: string
  roll: number
  bonus: number
  needed: number
  hit: boolean
  amount: number
  /** A monster's shot from afar; absent for a blow. */
  ranged?: true
}

export interface GameEvents {
  hp: { hp: number; maxHp: number; prev: number }
  stat: { stat: string; value: number; prev: number | undefined }
  /** A level is ready, also the first one. */
  levelchange: {
    from: string | null
    to: string
    name: string
    reason: 'start' | 'stairs' | 'teleport' | 'restart' | 'host' | 'rebuild' | 'checkpoint' | 'fall'
    x: number
    z: number
    facing: Facing
    turn: number
    palette: string[]
  }
  /** A turn passed. */
  turn: At & { x: number; z: number; facing: Facing }
  log: { kind: string; text: string; levelId: string | null }
  /** A Broadcast or Alarm went off, a sign was read (channel "sign") or a quest token changed (channel "quest"). `message`: the designer's text. */
  broadcast: At & { channel: string; message?: string; sound?: string; sourceId?: string; text: string; token?: TokenChange }
  /** The party reached an Ending: show it. `name` tells endings apart, `message` is its closing text ("" = none). */
  ending: At & { id: string; name: string; message: string; text: string }
  /** A Voice trap says something. */
  message: At & { text: string; sourceId?: string }
  tokenchange: At & TokenChange
  /** The game was saved: getLastCheckpoint() has it. */
  checkpoint: At & { id: string; name: string; x: number; z: number }
  /** The party's HP reached 0. */
  death: At & { sourceId?: string }
  pause: { paused: boolean; turn: number; busy: boolean }
  /** Something changed outside a turn: draw anew what comes from inspect(). */
  inspect: At & { reason: 'patch' | 'settled' | 'click'; id?: string; uid?: string }
  /** Every event of the simulator, with more fields by its kind (DOCUMENTATION.md section 11.6c). */
  sim: At & { event: { kind: string; turn: number; text: string; sourceId?: string } }

  /** An NPC talk opened, or a choice led to another line. No turn passes while it is open. */
  talk: At & TalkView
  talkchoice: At & {
    npcId: string
    lineId: string
    index: number
    label: string
    token: { key: string; op: TokenOp; value: TokenValue | null } | null
    /** The id of the line it jumps to or the branch it goes through; null = the talk ends. */
    goto: string | null
  }
  /** A choice with an Action was taken ("buy", "sell" or one of your own). The talk has closed, or its next line is open. */
  talkaction: At & { action: string; npcId: string; name: string; lineId: string; index: number; label: string }
  talkend: At & { npcId: string; lineId: string; reason: TalkEndReason }
  npcmove: At & { id: string; x: number; z: number; fromX: number; fromZ: number }

  trapdetected: At & { id: string; trapType: string; name: string; x: number; z: number; how: 'passive' | 'trigger' | 'magic' }
  magicdetected: At & { found: MagicFound[]; text: string; source: 'method' | 'item'; itemUid?: string }
  trapdisarmed: At & { id: string; trapType: string; name: string; x: number; z: number; success: boolean; triggered: boolean; text: string }
  /** A roll that passes or fails. Go by `success`, not by the numbers. */
  skillcheck: At & {
    check: 'disarm' | 'detect' | 'save' | 'attack' | 'ambush'
    success: boolean
    actor: 'party' | 'monster' | 'trap'
    dice: 'd2' | 'd6' | 'd20'
    direction: 'under' | 'over'
    target: number
    roll?: number
    bonus?: number
    sourceId?: string
    targetId?: string
    x: number
    z: number
    text: string
  }

  combat: At & CombatRoll & { text: string }
  monstermove: At & { id: string; x: number; z: number; fromX: number; fromZ: number }
  /** A monster saw the party for the first time. */
  monsteralert: At & { id: string; x: number; z: number; text: string }
  monsterattack: At & { id: string; x: number; z: number; attackSprite: string | null; text: string }
  /**
   * A monster's spell. "begin": the warning, one action before it lands. "cast": it landed; a damage spell's `damage`
   * event follows, a healing one has `healed`. "lost": the party was out of its sight or range.
   */
  monstercast: At & {
    id: string
    phase: 'begin' | 'cast' | 'lost'
    spell: string
    itemId: string
    effect: 'damage' | 'heal'
    healed?: number
    x: number
    z: number
    text: string
  }
  /** A monster joined or left the fight. */
  monsterengage: At & { id: string; engaged: boolean; text: string }
  /** A link let a dormant monster out. */
  monsterreleased: At & { id: string; name: string; x: number; z: number; sourceId?: string; from: 'absent' | 'inert'; text: string }
  /** A slain monster's sprite is gone. */
  monsterremoved: At & { id: string; name: string; x: number; z: number; effect: DeathEffectType | 'none'; interrupted: boolean }
  /** A fight started, changed or ended. */
  encounter: At & { state: 'start' | 'update' | 'end'; order: InitiativeEntry[]; joined: string[]; left: string[] }

  furnituredestroyed: At & {
    id: string
    name: string
    x: number
    z: number
    sourceId?: string
    damageType: DamageType
    destroyedSprite: string | null
    dropped: FloorItem[]
    text: string
  }
  /** Destroyed furniture is out of the way. */
  furnitureremoved: At & { id: string; name: string; x: number; z: number; effect: DeathEffectType | 'none'; interrupted: boolean }
  /** heal() gave `id` ("party", a monster or furniture) HP. Potions, rests and spells don't fire it. `text`: its log line, "" for none. */
  heal: At & { id: string; healed: number; hp: number; maxHp: number; text: string }
  /** applyDamage(), dealDamage() or a click hit furniture. */
  furniturehit: At & {
    id: string
    name: string
    x: number
    z: number
    amount: number
    damageType: DamageType
    hp: number
    maxHp: number
    destroyed: boolean
    stage: 'normal' | 'damaged' | 'lowHp' | 'destroyed'
    text: string
  }

  /**
   * The player's input is about to end a rest. Call `cancel()` in the handler, not later, to keep the party resting: the
   * input is dropped (a method answers false, "busy" or an empty list). To ask the player first, cancel, and call
   * endRest() on a yes. `by`: "talk" for a click on an NPC.
   */
  restinterrupt: At & {
    id: string
    name: string
    x: number
    z: number
    done: number
    turns: number
    total: number
    usesLeft: number | null
    by: 'input' | 'talk'
    cancel(): void
  }
  /** Resting at a rest point. */
  rest: At & {
    id: string
    name: string
    x: number
    z: number
    phase: 'start' | 'turn' | 'end' | 'refused'
    done: number
    turns: number
    healed: number
    total: number
    usesLeft: number | null
    /** Why it ended or was refused. */
    reason?:
      | 'complete' | 'input' | 'attacked' | 'damaged' | 'combat' | 'ambush' | 'death' | 'levelchange' | 'reset' | 'talk'
      | 'used'
    monsters?: { id: string; templateId: string; name: string; x: number; z: number }[]
  }
  /** A container was opened: `spilled` is on the floor in front of it. */
  loot: At & {
    id: string
    entries: ItemFound[]
    spilled: FloorItem[]
    opened: boolean
    firstOpen: boolean
    sourceId?: string
    text: string
  }
  potionthrown: At & {
    uid: string
    item: ItemFound
    target: string
    effect: 'poison' | 'charm'
    x: number
    z: number
    amount?: number
    hp?: number
    dead?: boolean
    empty: FloorItem | null
    text: string
  }
  /** The party ended a turn under water; its `damage` event follows. */
  drowning: At & { x: number; z: number; type: string; depth: number; level: number; amount: number; sourceId: string }
  blocked: BlockedEvent
  damage: {
    levelId: string
    turn: number
    amount: number
    damageType: DamageType
    lethal: boolean
    lost: number
    hp: number
    maxHp: number
    sourceId?: string
    text: string
    /** How much the party's gear resistance took off `amount` (already applied); absent when nothing. */
    resisted?: number
  }
  monster: {
    levelId: string
    turn: number
    id: string
    amount: number
    damageType?: DamageType
    /** The HP it actually lost, capped at what it had. */
    lost?: number
    hp: number
    dead: boolean
    /** What it dropped as it died, after their `floor` event; absent when nothing. */
    dropped?: FloorItem[]
    sourceId?: string
    text: string
    /** How much the monster's resistance took off `amount` (already applied); absent when nothing. */
    resisted?: number
  }
  itemclick: { levelId: string; turn: number; uid: string; item: ItemFound; x: number; z: number; sourceId?: string; reachable: boolean }
  floor: { levelId: string; turn: number; added: FloorItem[]; removed: string[] }
  inventory: {
    levelId: string
    turn: number
    items: InventoryEntry[]
    added: InventoryEntry[]
    removed: InventoryEntry[]
    changed: InventoryEntry[]
    reason: InventoryReason
  }
  /** castItem() cast a spell; `item` as it was before, `x`/`z` the target's cell or the party's. */
  spellcast: SpellResult & { levelId: string; turn: number; uid: string; item: ItemFound; name: string; x: number; z: number }
  furnituremove: FurnitureMoveEvent
  /** Furniture that gives light was lit or put out, by a link or by setLight ("host"). */
  light: { levelId: string; turn: number; id: string; name: string; x: number; z: number; on: boolean; by: "link" | "host"; text: string }
  door: DoorEvent
  doorlocked: DoorLockedEvent
  /** The current level's fluid changed; `party`: the fluid on the party's cell. */
  fluidchange: { levelId: string; turn: number; reason: FluidChangeReason; wetCells: number; party: FluidAt | null }
  /** The current level's sea moved, changed, appeared or went (`height` null: the last of it has gone). */
  seachange: { levelId: string; turn: number; type: string; height: number | null; target: number | null; sourceId: string }
  /** The tide turned. */
  tidechange: At & { phase: TidePhase; sourceId: string }
  /** The camera went below a flowing fluid's surface, or came up again. */
  underwater: { levelId: string; turn: number; under: boolean; type: string }
  /** What music to play: on every level, then only when something in it changes. */
  music: MusicEvent
  /** The party is dead and its death effect is over. */
  partyremoved: At & { effect: DeathEffectType | 'none'; interrupted: boolean }
  error: { error: Error }
}

/** The music for where the party is. load() plays it, unless `music` is false. */
export type MusicEvent = At & {
  /** The level's piece (an id in the export's `music.cues`); null: Silence, or no default. */
  cue: string | null
  /** The piece's name; "" with no piece. */
  name: string
  /** What plays of the piece: the ids of its stems and compositions; null: all of it, as it was made. */
  stems: string[] | null
  /** The music area on top: the last one entered that the piece knows. With no piece, the last one entered. */
  area: string | null
  /** Every music area the party is in or whose condition holds, the last one entered first. */
  areas: string[]
  /** A fight is on. Its music is added to the areas' layers, or plays over them. */
  battle: boolean
  /** The game went back (a restart or a checkpoint). */
  restarted: boolean
}

/** What setVolume() changes. */
export type AudioChannel = 'effects' | 'music'

/**
 * A door changed; `open` and `locked` are its state now. One event per change: a locked door opened with a key is one
 * "open", and locking an open door is a "close" with `locked`. `by`: the party (its hands, a key or tokens), a link, or
 * "host" (patchObject). `text` is "".
 */
export type DoorEvent = At & { id: string; name: string; x: number; z: number; change: 'open' | 'close' | 'lock' | 'unlock'; open: boolean; locked: boolean; by: 'party' | 'link' | 'host'; text: string }
/** The party tried a locked door and has nothing that opens it. `text`: the log line. */
export type DoorLockedEvent = At & { id: string; name: string; x: number; z: number; text: string }

export interface LoadOptions {
  /** Render into this canvas, or have one added to `container`. One of the two is needed. */
  canvas?: HTMLCanvasElement
  container?: HTMLElement
  /** Default "integer", or "none" with a `canvas`. */
  scale?: 'integer' | 'fit' | 'none'
  /** Effects: the game's sound effects and broadcast sounds. false turns them off for the whole game. Default true. */
  sound?: boolean
  /** Effects: the volume to begin with, 0..1; setVolume() changes it. Default 1. */
  volume?: number
  /** Play the levels' music. false = play your own by the "music" event. Default true. */
  music?: boolean
  /** The music's volume to begin with, 0..1; setVolume() changes it. Default 1. */
  musicVolume?: number
  /** Where sound names are looked up. Default "sfx/". */
  sfxBase?: string
  /** Keys per action, as KeyboardEvent.code; false = call act() yourself (and no look keys; the drag stays). */
  keys?: Partial<Record<Action, string[]>> | false
  /** While paused, keys do nothing ("ignore", the default) or run one step() each. */
  pausedKeys?: 'ignore' | 'step'
  /** Default: the export's. */
  mode?: PlayMode
  /** Legacy: true = mode "realtime", false = "turnBased". */
  realtime?: boolean
  tickMs?: number
  clickRange?: number
  /** Who acts first in a fight. */
  initiative?: {
    dice?: string
    score?: (
      entity:
        | { kind: 'party'; id: 'party' }
        | { kind: 'monster'; id: string; name: string; hitDice: number; props: Record<string, unknown> },
      roll: number,
    ) => number
    ties?: 'party' | 'monster' | 'reroll'
    joiners?: 'roll' | 'last'
  }
  /** The party; default: the export's player start. */
  hp?: number
  maxHp?: number
  stats?: Record<string, number>
  damageType?: DamageType
  /** The starting quest tokens. Default: the player start's. */
  tokens?: Record<string, TokenValue>
  /** Does the party carry this key? Default: the pack has one. */
  hasItem?: (itemId: string) => boolean
  inventory?: InventoryOptions
  /** Checking art: colours that aren't in the palette are drawn magenta. */
  paletteCheck?: boolean | string[]
  /** 0..16. */
  paletteTolerance?: number
  texturePack?: { image: string; json: string; height?: string }
  /** Folder or URL (ending in "/") of the sky images, for a game loaded from JSON. Default: the page's own folder. */
  skyBase?: string
  /** The game's own items, added to the export's catalogue; one with the id of an item there takes its place. */
  items?: ItemDef[]
  /** Overrides of the export's graphics settings, e.g. `{ cornerShading: 0.5, mipmaps: true }`. */
  graphics?: GraphicsSettings
  on?: { [K in keyof GameEvents]?: (event: GameEvents[K]) => void }
}

/** Distances are in cells. */
export interface GraphicsSettings {
  fogNear?: number
  fogFar?: number
  /** Degrees; positive looks down. */
  cameraPitch?: number
  wallLightOffset?: number
  cameraMotion?: 'linear' | 'exponential'
  cameraMoveMs?: number
  cameraTurnMs?: number
  cameraOffsetX?: number
  cameraOffsetY?: number
  cameraOffsetZ?: number
  drawTops?: boolean
  bumpAmount?: number
  cornerShading?: number
  mipmaps?: boolean
  underwater?: number
  underwaterSway?: boolean
  /** The built-in look up/down input (Page Up/Down, Home, right-button drag). Absent = on. */
  lookControls?: boolean
  /** How far up the view can tilt, degrees 0..90. Absent = 45. Widened to include cameraPitch. */
  lookUpLimit?: number
  /** How far down the view can tilt, degrees 0..90. Absent = 60. Widened to include cameraPitch. */
  lookDownLimit?: number
}

/**
 * `source`: an "Export for game" zip (its textures load with it) or the game JSON on its own (pass `texturePack`
 * for its textures), as a URL, a Blob or File, or bytes; or the parsed game JSON.
 */
export function load(source: string | Blob | ArrayBuffer | Uint8Array | object, options: LoadOptions): Promise<Game>
