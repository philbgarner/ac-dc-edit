// Public TypeScript contract for the standalone game runtime (dist-runtime/Roguelike-runtime.js).
// A subset of the exports of src/runtime/index.ts (all of them: DOCUMENTATION.md section 11); keep what is
// here in sync with them. Host projects copy this file next to
// the built runtime.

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

export type Side = 'left' | 'right'

/** One entry in the party's pack. Even slots are left, odd slots are right. */
export interface InventoryEntry extends ItemFound {
  /** 0..size-1. */
  slot: number
  side: Side
  /** Math.floor(slot / 2): the row within its side, top first. */
  row: number
  /** True while it is wielded or worn; absent otherwise. */
  equipped?: true
}

/** The runtime's `inventory` load option. */
export interface InventoryOptions {
  /** Slots on each side, a whole number 1..32. Default 8 (16 slots). */
  slotsPerSide?: number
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
  | 'pickup' | 'use' | 'drop' | 'throw' | 'restart' | 'checkpoint' | 'equip' | 'cast' | 'give'

/** A player action for `Game.act`. */
export type Action =
  | 'moveForward' | 'moveBackward' | 'strafeLeft' | 'strafeRight'
  | 'turnLeft' | 'turnRight' | 'interact' | 'wait'

/** What kind of thing is in the party's way. */
export type BlockedBy = 'furniture' | 'chest' | 'monster' | 'npc'

/**
 * The party tried to move into a cell something is standing in, and stayed put. Fires on every
 * attempt; not for walls, doors, attacks or talks.
 */
export interface BlockedEvent {
  levelId: string
  /** The turn count before any turn the bump spends. */
  turn: number
  /** The object in the way (or a falling block's piece). */
  id: string
  name: string
  kind: BlockedBy
  /** The cell it holds. */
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
  pause(): void
  resume(): void
  restart(): Promise<void>
  destroy(): void
  getState(): {
    hp: number
    maxHp: number
    dead: boolean
    levelName: string | null
    /** hp and maxHp first, then the party's stats (ac, attackBonus, damageDice, damageDie, damageBonus, ...). */
    stats: Record<string, number>
    /** The pack (copies, sorted by slot). */
    inventory: InventoryEntry[]
  }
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
  /** Drop a pack item in front of the player, passing a turn. Keys can't be dropped. */
  dropItem(uid: string, amount?: number): Promise<DropResult>
  /** The items on the current level's floor (all, or only `reachable` ones), oldest first. */
  floorItems(opts?: { reachable?: boolean }): (FloorItem & { reachable: boolean })[]

  /** Set any party stat: "hp", "maxHp", a melee stat or a host-defined name. */
  setStat(stat: string, value: number): void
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

export interface GameEvents {
  hp: { hp: number; maxHp: number }
  stat: { stat: string; value: number; prev: number | undefined }
  levelchange: { name: string }
  log: { kind: string; text: string }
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
  /** The current level's fluid changed; `party`: the fluid on the party's cell. */
  fluidchange: { levelId: string; turn: number; reason: FluidChangeReason; wetCells: number; party: FluidAt | null }
  /** The current level's sea moved, changed, appeared or went (`height` null: the last of it has gone). */
  seachange: { levelId: string; turn: number; type: string; height: number | null; target: number | null; sourceId: string }
  /** The camera went below a flowing fluid's surface, or came up again. */
  underwater: { levelId: string; turn: number; under: boolean; type: string }
  partyremoved: object
  error: { error: unknown }
}

export interface LoadOptions {
  canvas: HTMLCanvasElement
  sound?: boolean
  texturePack?: { image: string; json: string; height?: string }
  /** Folder or URL (ending in "/") of the sky images, for a game loaded from JSON. Default: the page's own folder. */
  skyBase?: string
  /** The game's own items, added to the export's catalogue; one with the id of an item there takes its place. */
  items?: ItemDef[]
  /** Overrides of the export's graphics settings, e.g. `{ cornerShading: 0.5, mipmaps: true }`. */
  graphics?: { bumpAmount?: number; cornerShading?: number; mipmaps?: boolean; underwater?: number; underwaterSway?: boolean }
  on?: { [K in keyof GameEvents]?: (event: GameEvents[K]) => void }
}

/**
 * `source`: an "Export for game" zip (its textures load with it) or the game JSON on its own (pass `texturePack`
 * for its textures), as a URL, a Blob or File, or bytes; or the parsed game JSON.
 */
export function load(source: string | Blob | ArrayBuffer | Uint8Array | object, options: LoadOptions): Promise<Game>
