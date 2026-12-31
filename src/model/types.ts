import type { CoinLook } from "./coins";
import type { RainSettings } from "./rain";
import type { DamageType } from "./damage";
import type { RotationChoice } from "./cellRotation";
import type { FluidLook, FluidTypeDef } from "./fluids";
import type { ProjectSfx } from "./sfx";
import type { MusicPick, ProjectMusic } from "./music";
import type { SkyDef } from "./sky";
import type { SoundDef } from "./sound";
import type { SpriteEffect } from "./spriteEffects";

/** 4: item use effects. 5: the item-atlas catalogue replaces every non-atlas item (see migrateToAtlasItems). 13: per-cell texture rotation layers (floorRot, wallRot, ceilRot; absent = 0). The topTile / topRot layers, LevelDefaultTextures.topTile and GraphicsSettings.drawTops are optional additions with no version bump (absent = None / 0 / on). GraphicsSettings.bumpAmount is optional (absent = 1), no version bump. Level.graph is optional with no version bump (absent = not generated). 15: open sky cells (ceilH -128), skies, Level.skyId and skyWalls (all optional; an older build would draw a sky cell as a very tall shaft). */
export const PROJECT_VERSION = 15;

/** Version of the single-level export file (src/model/levelFile.ts). 8: per-cell texture rotation layers (absent = 0). 9: open sky cells, the level's sky and skyWalls (absent = none). */
export const LEVEL_FILE_VERSION = 9;

/**
 * Per-cell layers, stored as flat row-major typed arrays (index = z * width + x).
 * Heights are signed step counts that map directly onto atomic-core's
 * SetCellOptions.floorHeightOffset / ceilingHeightOffset.
 */
export interface CellLayers {
  /** 1 = solid rock/wall, 0 = open floor. */
  solid: Uint8Array;
  /** Room id (0 = no room). Matches atomic-core's R8 regionId texture, so 1–255. */
  roomId: Uint8Array;
  floorH: Int8Array;
  ceilH: Int8Array;
  /** 1-based index into Project.tiles (a texture stack); 0 = level default. Wall textures live on solid cells. */
  floorTile: Uint8Array;
  wallTile: Uint8Array;
  ceilTile: Uint8Array;
  /** Clockwise quarter turns 0–3 of the cell's texture (see src/model/cellRotation.ts). wallRot lives on solid cells like wallTile and turns every side of the wall. */
  floorRot: Uint8Array;
  wallRot: Uint8Array;
  ceilRot: Uint8Array;
  /**
   * The cell's top texture (the cap seen from above, on a solid cell's wall top or an open cell's
   * ceiling outside): 0 = inherit (the level default), 255 = None (TOP_NONE in src/model/cellTops.ts),
   * 1..254 = a Project.tiles stack. Absent in older saves = 0.
   */
  topTile: Uint8Array;
  /** Clockwise quarter turns 0–3 of the top texture (seen from above). */
  topRot: Uint8Array;
  /**
   * Water standing on the open cell when the game starts, in drawn levels over its floor (7 = one floor
   * step; 0 = dry; at most MAX_START_WATER in src/model/fluids.ts). It flows from the first turn on.
   * Absent in older saves = 0.
   */
  water: Uint8Array;
  /**
   * How high the solid cell's top sits: 0 = automatic (the highest ceiling beside it), else 128 + a
   * height in the steps of `ceilH` (+ lower, - higher), so 128 = the base ceiling (topHeightAt in
   * src/model/cellTops.ts). Open cells hold 0. Absent in older saves = 0.
   */
  topH: Uint8Array;
}

export const LAYER_KEYS = ["solid", "roomId", "floorH", "ceilH", "floorTile", "wallTile", "ceilTile", "floorRot", "wallRot", "ceilRot", "topTile", "topRot", "water", "topH"] as const;
export type LayerKey = (typeof LAYER_KEYS)[number];

export const ROOM_TYPES = [
  "none", "hall", "corridor", "bedroom", "workshop", "storage", "kitchen",
  "library", "shrine", "crypt", "treasury", "prison", "cave",
] as const;
export type RoomType = (typeof ROOM_TYPES)[number];

export interface Room {
  id: number;
  name: string;
  type: RoomType;
  color: string;
  /** Optional flavour text (a sentence or two for the player or the host). */
  description?: string;
  /** The music area this room stands for, by its name in the level's piece. Absent = none. */
  music?: string;
}

/** One node of a generated level's room graph (Level.graph). Ids are editor room ids (1–255). */
export interface RoomGraphNode {
  id: number;
  /** "corridor" only for the shared Passage room; every generated room is "room". */
  kind: "room" | "corridor";
  /** Bounding box in cells (x east, z south), as generated. */
  rect: { x: number; z: number; w: number; h: number };
  /** Room ids this node connects to: a room lists the rooms atomic-core joined it to; the Passage lists every room its cells touch. Sorted ascending, unique, never its own id. */
  connections: number[];
}

/** Snapshot of atomic-core's room graph, taken when the level was generated. Hand edits don't change it; deleting a room prunes it. */
export interface LevelGraph {
  generator: "bsp" | "cellular";
  /** The seed atomic-core used (its `outputs.seed`). */
  seed: number;
  /** The knob values the level was generated with (everything but generator and seed). */
  options: Record<string, number | boolean>;
  rooms: RoomGraphNode[];
  /** Room id of the generator's start room, 0 = none (pruned). */
  startRoomId: number;
  /** Room id of the generator's end room, 0 = none (pruned). */
  endRoomId: number;
}

/** 0 = north (-z), 1 = east (+x), 2 = south (+z), 3 = west (-x). */
export type Facing = 0 | 1 | 2 | 3;

export type ObjectKind = "playerStart" | "stairs" | "decoration" | "monster" | "npc" | "loot" | "trap" | "item";

export interface CellRef {
  x: number;
  z: number;
}

export interface PlacedObject {
  id: string;
  kind: ObjectKind;
  x: number;
  z: number;
  facing?: Facing;
  /** Sub-cell placement in cell units (+x east, +z south), same as atomic-core ObjectPlacement. */
  offsetX?: number;
  offsetZ?: number;
  /** Visual height offset in cell units (+ = up). */
  offsetY?: number;
  yaw?: number;
  /** Sprite scale, 0.1 to 4 (billboards only); absent = 1. */
  scale?: number;
  /** Registry id for kind === "trap" (see src/traps/registry.ts). */
  trapType?: string;
  /** Extra cells for "area" footprints (the object's own cell is always included). */
  area?: CellRef[];
  /** End node for "edge" (tripwire) and "area" footprints; the object's cell is the start node. */
  to?: CellRef;
  /**
   * Kind/type specific parameters. Values are plain JSON. Any object that can be drawn as a
   * billboard (and the player start, for the party sprite) may also carry `props.effects`: an
   * ordered `SpriteEffect[]` stack (see src/model/spriteEffects.ts), cleaned on load. A monster
   * may carry `props.deathEffect`: one `DeathEffect` (type, durationMs, params; see
   * src/model/deathEffects.ts) its sprite plays when it is slain; absent = removed at once. The
   * player start may carry one too: its party sprite plays it when the party is down. So may a
   * Destructible decoration drawn as a billboard: it plays when the piece is destroyed, before its
   * destroyed sprite appears (load cleaning drops it from any other object; see canHaveDeathEffect).
   * `props.sounds`: the object's own sounds, an `ObjectSounds` (see src/model/sfx.ts), cleaned on load.
   */
  props: Record<string, unknown>;
}

export type { SpriteEffect, SpriteEffectType } from "./spriteEffects";
export type { FluidBandDef, FluidLook, FluidTypeDef } from "./fluids";
export type { DeathEffect, DeathEffectType } from "./deathEffects";

export const LINK_ACTIONS = ["activate", "toggle", "enable", "disable", "open", "close", "lock", "unlock"] as const;
export type LinkAction = (typeof LINK_ACTIONS)[number];

/**
 * Which of its source's events a link fires on (see src/traps/linkEvents.ts). "any" = every event
 * the source has; the others name one: a plate's enter/leave, a lever's on/off, a button's
 * interact, a treasure tamper's tamper.
 */
export const LINK_EVENTS = ["any", "enter", "leave", "interact", "tamper", "on", "off"] as const;
export type LinkEvent = (typeof LINK_EVENTS)[number];
/** An event a trigger can report (a LinkEvent other than "any"). */
export type TriggerEvent = Exclude<LinkEvent, "any">;

export interface Link {
  id: string;
  from: string;
  to: string;
  action: LinkAction;
  /**
   * The source event this link fires on. The editor always writes it ("any" included); it is absent
   * only on links saved before per-link events, which the load migration fills in
   * (migrateLinkEvents in src/model/serialize.ts). The simulator reads absent as "any".
   */
  event?: LinkEvent;
}

export interface Level {
  id: string;
  name: string;
  width: number;
  height: number;
  cells: CellLayers;
  rooms: Record<number, Room>;
  objects: PlacedObject[];
  links: Link[];
  /** Depth for item quality rolls, an integer 1..99; absent = the level's 1-based position in the project. */
  depth?: number;
  /** This level's default floor/wall/ceiling textures (atlas sprite names), shown by cells with tile index 0. Absent/unset = the texture pack's role. */
  defaultTextures?: LevelDefaultTextures;
  /**
   * First-person renderer background colour (what shows past the draw distance): a hex colour,
   * normally one of the level's palette colours; absent = `#000000`.
   */
  background?: string;
  /** Brightness of the level without lights in the first-person view, 0..1 (see src/model/lights.ts). Absent = 1, fully lit. */
  ambientLight?: number;
  /**
   * This level's colour palette: 1..255 lowercase `#rrggbb`, unique, in the user's order.
   * Absent = `PALETTE` (VGA 16). Read it with `levelPalette(level)`.
   */
  palette?: string[];
  /**
   * This level's overrides of fluid looks, by fluid type id (see src/model/fluids.ts): only the look
   * fields (bands, shadeColour, shadeOpacity, frameMs); an overriding `bands` replaces the whole list.
   * Flows and damage stay project-wide. Absent = the project's looks. Cleaned on load.
   */
  fluidLooks?: Record<string, Partial<FluidLook>>;
  /** The generator's room graph, for levels made with "+ Level → Generate" (see src/model/roomGraph.ts). Absent on hand-made levels. Cleaned on load. */
  graph?: LevelGraph;
  /** The sky shown where cells have no ceiling (ceilH = SKY_CEIL): an id in Project.skies. Absent or unknown = the background colour. */
  skyId?: string;
  /** Extra wall rows (1..4) above the ceiling line around sky cells. Absent = none. */
  skyWalls?: number;
  /** Don't draw the walls at the edge of the map (they still block). Absent = drawn. */
  hideOuterWalls?: true;
  /** Rain over the open sky cells (see src/model/rain.ts). Absent = none. Cleaned on load. */
  rain?: RainSettings;
  /**
   * The largest floor height difference (in floor steps, up or down) the party, monsters and NPCs can walk
   * across, 0..128; furniture can't be pushed up more than it (see src/model/maxStep.ts). Absent = no limit. Cleaned on load.
   */
  maxStep?: number;
  /** The piece of music it plays: an id in Project.music, null = Silence, absent = the project's default. Cleaned on load. */
  music?: string | null;
  /** What plays of that piece, for a level that doesn't want all of it. Absent = as it was made. Cleaned on load. */
  musicPick?: MusicPick;
}

export interface LevelDefaultTextures {
  wallTile?: string;
  floorTile?: string;
  ceilTile?: string;
  /** The level's default top texture: absent = inherit (the pack's Top role), `null` = None, a string = an atlas name. */
  topTile?: string | null;
}

export interface ToggleValue<T> {
  enabled: boolean;
  value: T;
}

export type BrushMode = "dig" | "wall" | "floor";
export type BrushShape = "square" | "circle";

/**
 * A reusable painting brush. Only opted-in attributes are written, the same
 * "toggle per attribute" idea as ac-dc-edit's TilePreset.
 */
export interface Brush {
  id: string;
  name: string;
  mode: BrushMode;
  size: number;
  shape: BrushShape;
  /** value 0 = assign the null room. Disabled = leave room ids untouched. */
  room: ToggleValue<number>;
  floorH: ToggleValue<number>;
  ceilH: ToggleValue<number>;
  /**
   * Texture overrides: atlas sprite names layered over the level default,
   * bottom first, up to MAX_TEXTURE_LAYERS ([] = back to the level default).
   * Wall textures go on the touched solid cells, or for dig/floor brushes on
   * the solid cells bordering them.
   */
  floorTile: ToggleValue<string[]>;
  wallTile: ToggleValue<string[]>;
  ceilTile: ToggleValue<string[]>;
  /**
   * Texture rotation (clockwise quarter turns, or "random" for a random turn per painted cell).
   * Floor and ceiling go on open cells next to their textures; the wall rotation goes where the
   * wall texture goes. Absent = disabled (older saved brushes).
   */
  floorRot?: ToggleValue<RotationChoice>;
  wallRot?: ToggleValue<RotationChoice>;
  ceilRot?: ToggleValue<RotationChoice>;
  /**
   * Top texture (the cap seen from above), written on every touched cell, solid or open, in every
   * mode: a stack bottom first, `[]` = back to the level default, `null` = None (no cap). Absent =
   * disabled (older saved brushes).
   */
  topTile?: ToggleValue<string[] | null>;
  /** Top texture rotation; goes with the top texture onto every touched cell. Absent = disabled. */
  topRot?: ToggleValue<RotationChoice>;
  /** Starting water in drawn levels (see CellLayers.water; 0 = dry), written on open cells by dig and floor brushes. Absent = disabled. */
  water?: ToggleValue<number>;
  /** Height of the rock's top in the steps of `ceilH`, or null = automatic (see CellLayers.topH); written by wall brushes. Absent = disabled. */
  topH?: ToggleValue<number | null>;
}

export interface ProjectMeta {
  title: string;
  author: string;
  description: string;
}

/**
 * First-person rendering. Distances are in cells; atomic-core spreads its
 * palette light bands (light0–light3 texture variants) evenly from fogNear to
 * fogFar, and everything beyond fogFar is dark.
 */
export interface GraphicsSettings {
  fogNear: number;
  fogFar: number;
  /** First-person camera pitch in degrees; positive looks down (keeps the ceiling from feeling too close). */
  cameraPitch: number;
  /** Cells added to the light distance of wall faces, so walls fall off slightly before the floor in front of them (stops a corridor-end wall lighting brighter than its neighbours). */
  wallLightOffset: number;
  /** The built-in look up/down input in play (Page Up/Down, Home, right-button drag). Absent = on. */
  lookControls?: boolean;
  /** How far the player can look up, in degrees 0..90. Absent = 45. Widened to include cameraPitch. */
  lookUpLimit?: number;
  /** How far the player can look down, in degrees 0..90. Absent = 60. Widened to include cameraPitch. */
  lookDownLimit?: number;
  /** First-person camera motion: fixed-duration linear tween (exact stop) or per-frame ease-out. Optional for old saves; defaults to linear. */
  cameraMotion?: "linear" | "exponential";
  /** Linear camera: ms for a one-tile move (constant speed). */
  cameraMoveMs?: number;
  /** Linear camera: ms for a 90 degree turn (constant angular speed). */
  cameraTurnMs?: number;
  /** First-person camera offset in cells from the default eye, in the camera's frame: right. Missing = 0; clamped to -10..10. */
  cameraOffsetX?: number;
  /** Camera offset up, in cells (the eye stays 0.1..10 cells high). Missing = 0. */
  cameraOffsetY?: number;
  /** Camera offset back, in cells; clamped to -10..10. Missing = 0. */
  cameraOffsetZ?: number;
  /** Draw the cell tops (caps seen from above) in play. They only show with a camera above the ceiling. Absent = on. */
  drawTops?: boolean;
  /** Project bump amount 0..2 multiplying every tile's bump. Absent = 1. 0 = off. */
  bumpAmount?: number;
  /** Corner shading ("AO" in the Graphics panel) 0..1: how dark inner corners get in first person. Absent = 0 (off). */
  cornerShading?: number;
  /** Smaller, blended copies of wall, floor, ceiling and door textures at distance in first person: less shimmer, softer look. Absent = off. */
  mipmaps?: boolean;
  /** Strength 0..1 of the underwater view (tint, murk, sway) while the camera is below a flowing fluid's surface. Absent = 1; 0 = off. */
  underwater?: number;
  /** The underwater view's slow sway. Absent = on. */
  underwaterSway?: boolean;
}

/**
 * How time passes. "auto": realtime while exploring, turn-based while in combat. "realtime": an
 * idle turn every tickMs, always. "turnBased": a turn only when the player acts.
 */
export type PlayMode = "auto" | "realtime" | "turnBased";

/** How play advances, in the preview and the exported game. */
export interface GameplaySettings {
  /** Absent in older saves: derive it with effectiveMode() (src/model/ops.ts). */
  mode?: PlayMode;
  /**
   * Legacy: realtime on/off, from before `mode`. Kept in sync with `mode` (true unless turn-based)
   * so older runtimes still play newer exports sensibly.
   */
  realtime: boolean;
  /** Realtime tick length in milliseconds (minimum 16). */
  tickMs: number;
  /**
   * Click range in cells (1..12, Chebyshev): a click on a door, furniture, chest, sign or floor
   * interact trigger this close and in view uses it from where the party stands. Absent = 3.
   */
  clickRange?: number;
  /**
   * Floating damage and healing numbers above monsters, furniture and the party sprite. Absent =
   * on; only `false` is ever written (turns the automatic numbers off; a host's showFloatingText
   * still draws).
   */
  floatingNumbers?: boolean;
  /** Colour of damage numbers, "#rrggbb" lowercase. Absent = #ff5555. Project-wide: palette edits don't change it. */
  floatingDamageColour?: string;
  /** Colour of healing numbers. Absent = #55ff55. */
  floatingHealColour?: string;
  /** Colour of neutral numbers (zero damage, "Miss", host text without a colour). Absent = #aaaaaa. */
  floatingNeutralColour?: string;
}

export type ItemKind = "treasure" | "consumable" | "key" | "junk";

/**
 * What using a catalogue item does (consumables). Room for later effects (a token, a channel):
 * add optional fields here.
 */
export interface ItemUse {
  /** HP points added to the party's pool when it's used (an integer 1..99), capped at maxHp. */
  heal?: number;
  /** Catalogue id of the item left in the pack slot when it's used up (an empty bottle). Absent = nothing is left. */
  empty?: string;
  /** The log line when it's used; blank = "You use the <name>.". */
  text?: string;
  /** Using it detects magic (as the runtime's detectMagic(), radius 4). Absent or false = no. */
  detectMagic?: boolean;
}

/**
 * What throwing a catalogue item at the faced monster does (the runtime's throwItem). `effect`:
 * "poison" (1d4 on impact, then poisoned for 3 of its turns) or "charm" (it follows the party for
 * good, never attacks; any party attack breaks it).
 */
export interface ItemThrown {
  effect: "poison" | "charm";
  /** The log line when it's thrown; blank = "You throw the <name>.". */
  text?: string;
}

/**
 * What an item does for the party as gear. `slot`: "weapon" (wielded) and "worn" work while equipped, one of
 * each at a time; "carried" works from the pack. Ignored on consumables.
 */
export interface ItemGear {
  slot: "weapon" | "worn" | "carried";
  /** Weapons only: the dice a melee hit rolls while wielded ("1d8", "2d4+1"), in place of the party's own. Absent = the party's own. */
  damage?: string;
  /** Weapons only: the type of the party's melee damage while wielded. Absent = the party's own. */
  damageType?: DamageType;
  /** Damage of this type to the party is halved. */
  resist?: DamageType;
  /** Added to the party's to-hit roll (-9..9, never 0). */
  attackBonus?: number;
  /** Added to the party's melee damage (-9..9, never 0). */
  damageBonus?: number;
  /** How much better the party's AC is (-9..9, never 0); positive lowers the descending AC. */
  acBonus?: number;
}

/**
 * The magic in an item, cast with the runtime's castItem (a staff, a wand, a scroll). Any kind of item can
 * hold one, gear too. Each casting takes a charge: with none left a consumable is used up (leaving its
 * `use.empty`), and any other item stays, spent.
 */
export interface ItemSpell {
  /**
   * "damage", "poison" (damage, then poisoned as by a thrown bottle) and "charm" go at a monster in sight and
   * always hit; "heal" and "detectMagic" work on the party and what is around it.
   */
  effect: "damage" | "poison" | "charm" | "heal" | "detectMagic";
  /** The spell's own name ("fire bolt"). */
  name?: string;
  /** What damage, poison and heal roll. Absent = 1d6 (poison 1d4). */
  dice?: string;
  /** Damage only. Absent = magic. */
  damageType?: DamageType;
  /** How far away the target can be, in cells (1..12). Absent = 6. */
  range?: number;
  /** Other hostile monsters within this many cells of the target are hit too (0..4, absent = 0); Detect magic: how far it reaches (0..12, absent = 4). */
  radius?: number;
  /** How many castings a new item holds (1..99). Absent = 1. */
  charges?: number;
  /** The log line when it's cast; blank = "You cast <spell> from the <item>.". */
  text?: string;
}

/**
 * A catalogue item (Project.items). Loot containers reference these by id via
 * their `itemIds` param (string[]); the simulator rolls each into an ItemFound.
 */
export interface ItemDef {
  id: string;
  name: string;
  /** Atlas sprite name; "" = the host falls back by kind. */
  sprite: string;
  kind: ItemKind;
  /** Player-facing value hint, 0 (junk) .. 5 (priceless). */
  valueTier: 0 | 1 | 2 | 3 | 4 | 5;
  /** Inventory slots, integer 1..4 (2 = bulky). */
  slots: number;
  /** Exact gp value (hidden from the player); absent = derived from the tier at roll time. */
  value?: number;
  notes?: string;
  /** What using it does (consumables only); absent = it can't be used. */
  use?: ItemUse;
  /** What throwing it at the faced monster does; absent = it can't be thrown. `use.empty` is what lands on the floor afterwards. */
  thrown?: ItemThrown;
  /** What it does as gear; absent = nothing. */
  gear?: ItemGear;
  /** The magic in it; absent = none. */
  spell?: ItemSpell;
  /** Rolls a quality (src/model/quality.ts) when an instance spawns; deeper levels roll better ones. */
  variableQuality?: boolean;
  /** Absent = automatic "a"/"an"; "" = no article; anything else is used as written ("some", "a pair of"). */
  article?: string;
  /** Sprite tint (lowercase `#rrggbb`), copied onto each instance. Absent = untinted. */
  tint?: string;
  /** Tint strength in (0, 1]; absent = 1. Only with `tint`. */
  tintStrength?: number;
  /** Sprite effect stack (outline, flicker, wobble, glow, dissolve), copied onto each instance. Absent = none. */
  effects?: SpriteEffect[];
}

export interface Project {
  version: number;
  meta: ProjectMeta;
  graphics: GraphicsSettings;
  gameplay: GameplaySettings;
  levels: Level[];
  brushes: Brush[];
  /**
   * Texture stacks the per-cell floorTile/wallTile/ceilTile layers index into
   * (index - 1). Each stack is atomic-core overlay tile names, bottom first.
   */
  tiles: string[][];
  /** Item catalogue (added in project v3; older files load as []). */
  items: ItemDef[];
  startLevelId: string;
  /**
   * Fluid types (the Water source's Fluid): the built-ins (water, sand, mud, acid) with the
   * project's edits, then custom types, at most 15 (see src/model/fluids.ts). Absent = the built-in
   * table. Read it with effectiveFluids(project). Cleaned on load.
   */
  fluids?: FluidTypeDef[];
  /** The sprites coin piles draw, by amount (see src/model/coins.ts). Absent = the item sheet's (DEFAULT_COIN_LOOK). Cleaned on load. */
  coins?: CoinLook;
  /**
   * Skyboxes the levels can show (Level.skyId), at most 16 (see src/model/sky.ts). Replaced as a whole
   * on every change, never mutated: the autosave writes the images only when the array is a new one.
   */
  skies?: SkyDef[];
  /** The recordings the levels can play, at most 512 (see src/model/sound.ts). Replaced as a whole on every change, like the skies. */
  sounds?: SoundDef[];
  /** What the game's events sound like, by event id (see src/model/sfx.ts). Absent = silent. Cleaned on load. Not part of undo. */
  sfx?: ProjectSfx;
  /** The pieces of music and the default one (see src/model/music.ts). Absent = none. Cleaned on load. Not part of undo. */
  music?: ProjectMusic;
  /**
   * The texture pack the project is made with. The pack itself is stored apart, in the browser. The name
   * finds it again where it has another id (exported and imported on another machine). Absent = not known.
   */
  texturePack?: TexturePackRef;
}

export interface TexturePackRef {
  id: string;
  name: string;
}
