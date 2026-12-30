/**
 * Data-driven catalogue of every placeable trap, trigger and object type.
 * The Inspector builds its forms from `params`, and the simulator reads the
 * same keys, so adding a new trap type normally only needs an entry here
 * (plus an effect handler in simulate.ts if it does something new).
 */

import type { Level, PlacedObject, TriggerEvent } from "../model/types";
import { SLIDING_TYPES } from "./bladeAnim";
import { isGate } from "./gates";
import { DEFAULT_LINE_COLOR, DEFAULT_LINE_WIDTH, MAX_LINE_WIDTH, MIN_LINE_WIDTH, tripwireDrawMode } from "../engine/tripwire";
import { parseTokenValue, type TokenOp, type TokenValue } from "../runtime/tokens";
import { ANY_FLUID } from "../model/fluids";
import { TIDE_PHASES } from "../runtime/tide";
import { DEFAULT_LIGHT, MAX_LIGHT_BRIGHTNESS, MAX_LIGHT_RADIUS, MIN_LIGHT_BRIGHTNESS } from "../model/lights";
import { emptyDialogueFlow } from "../model/dialogue";
import { DAMAGE_TYPES, DEFAULT_MELEE_DAMAGE_TYPE, damageTypeOf, isDamageType, PICKABLE_DAMAGE_TYPES, type DamageType } from "../model/damage";
import { formatDice, parseDice, type Dice } from "./dice";
import { DEFAULT_ROLL_SPEED, MAX_ROLL_ENERGY, MAX_ROLL_SPEED, ROLL_DIRECTIONS } from "./rollConfig";
import { DEFAULT_CAST_EVERY, DEFAULT_SHOT_RANGE, DEFAULT_SHOT_TYPE, MAX_CAST_EVERY, MAX_SHOT_RANGE, MIN_SHOT_RANGE, shotDiceOf } from "./monsterMind";
import { DEFAULT_CLOUD_SIZE, DEFAULT_FADE_TURNS, MAX_CLOUD_SIZE, MAX_FADE_TURNS } from "./gas";

/**
 * "item": one catalogue item id ("" = none). "itemList": several (duplicates allowed). "fluid": a
 * fluid type id from the project's fluid types (src/model/fluids.ts; an unknown id plays as water).
 * "musicArea": the name of a music area ("" = none).
 * "damageTypes": a list of damage types (stored as string[], shown as tick boxes).
 */
export type ParamType = "dice" | "enum" | "int" | "bool" | "text" | "levelCell" | "sprite" | "itemList" | "item" | "tokenMap" | "color" | "furniture" | "float" | "fluid" | "room" | "dialogue" | "damageTypes" | "sound" | "musicArea";

export interface ParamSchema {
  key: string;
  label: string;
  type: ParamType;
  default: unknown;
  options?: readonly string[];
  min?: number;
  max?: number;
  /** "float" params: the number input's step (default 0.01). */
  step?: number;
  help?: string;
  /** Sprite params only: don't offer "(none)" (the door's wall textures). Default: every sprite param can be set to none (`null`). */
  noNone?: boolean;
  /** "color" params only: may be unset (stored as ""), shown with a "None" cell in the picker. */
  optional?: boolean;
  /** "fluid" params only: offer "Any fluid" (value `ANY_FLUID`, "any") as the first option. */
  anyOption?: boolean;
  /** "dice" params only: an empty string is a valid value (e.g. a rest point's blank Heal = full). */
  allowBlank?: boolean;
  /** "dice" (allowBlank) and "item" params only: what an empty value reads as (default "full" and "(coins)"). */
  blankLabel?: string;
  /** The field is greyed out (its value ignored) unless this holds for the object. */
  enabledWhen?: (o: Pick<PlacedObject, "props" | "trapType">) => boolean;
}

export type TrapCategory = "trigger" | "effect" | "both";
/** cell: one cell. area: a painted cell set. edge: two cells (tripwire). wall: a cell + wall face. */
export type Footprint = "cell" | "area" | "edge" | "wall";

/**
 * Where a trap's effect lands (who it can hurt), computed by targetCells() in
 * target.ts. cell: its own cell. footprint: every cell it covers (painted
 * areas). line: straight out from its wall, `range` cells or to a wall.
 * burst: open cells within `radius`, spreading round corners but not through walls.
 */
export type TargetShape = "cell" | "footprint" | "line" | "burst";

export interface TrapTypeDef {
  id: string;
  label: string;
  category: TrapCategory;
  footprint: Footprint;
  /** Where the effect lands; absent = it doesn't affect creatures (alarms, doors, ...). */
  target?: TargetShape;
  /** Short glyph drawn on the map overlay. */
  icon: string;
  params: ParamSchema[];
  description?: string;
  /** Kept so old projects load and run, but no longer offered in the palette. */
  deprecated?: boolean;
  /**
   * Triggers: the events its links can choose (besides "any"), see traps/linkEvents. Absent = its
   * links fire on "any" only (receivers, timers, glyphs, effects).
   */
  events?: readonly TriggerEvent[];
}

const shoots = (o: Pick<PlacedObject, "props">) => shotDiceOf(o.props) !== "";

// ── Shared parameter groups ────────────────────────────────────────────────────

export { DAMAGE_TYPES };

/** Old School Essentials saving throw categories. */
export const SAVE_TYPES = ["none", "death", "wands", "paralysis", "breath", "spells", "petrify"] as const;

export const TRIGGER_WHO = ["player", "monster", "furniture", "any"] as const;
/** The pressure plate's "Triggered by": the shared list plus "water" (only drawn fluid sets it off). */
export const PLATE_WHO = [...TRIGGER_WHO, "water"] as const;
const isWaterPlate = (o: Pick<PlacedObject, "props" | "trapType">) => o.props.who === "water";
export const REARM_MODES = ["once", "reset", "always"] as const;
/** The quest token setter's operations. */
export const TOKEN_OPS: readonly TokenOp[] = ["set", "clear", "increment", "decrement"];

const damage = (dice = "1d6", type: DamageType = "piercing"): ParamSchema[] => [
  { key: "damage", label: "Damage", type: "dice", default: dice },
  { key: "damageType", label: "Damage type", type: "enum", options: PICKABLE_DAMAGE_TYPES, default: type },
];

const save = (vs: (typeof SAVE_TYPES)[number] = "breath", onSave: "negate" | "half" = "half"): ParamSchema[] => [
  { key: "saveVs", label: "Save vs", type: "enum", options: SAVE_TYPES, default: vs },
  { key: "onSave", label: "On save", type: "enum", options: ["negate", "half"], default: onSave },
  { key: "saveTarget", label: "Save target (d20 ≥)", type: "int", min: 2, max: 20, default: 12 },
];

const rearm = (mode: (typeof REARM_MODES)[number] = "once"): ParamSchema[] => [
  { key: "rearm", label: "Re-arm", type: "enum", options: REARM_MODES, default: mode },
  { key: "rearmTurns", label: "Re-arm after (turns)", type: "int", min: 1, max: 999, default: 10, help: "Used when re-arm is 'reset'" },
];

/**
 * Disarming (see traps/disarm.ts): the chance in 6 of a successful attempt (0 = can't be disarmed)
 * and whether a failed attempt sets the trap off. Only placed on traps the party can disarm.
 */
export const DEFAULT_DISARM_CHANCE = 2;
const disarmParams = (chance = DEFAULT_DISARM_CHANCE): ParamSchema[] => [
  { key: "disarmChance", label: "Disarm chance (in 6)", type: "int", min: 0, max: 6, default: chance, help: "0 = can't be disarmed" },
  { key: "disarmSetsOff", label: "Sets off on failed disarm", type: "bool", default: false },
];

const hidden = (dc = 2): ParamSchema[] => [
  { key: "hidden", label: "Hidden", type: "bool", default: true },
  { key: "detectChance", label: "Detect chance (in 6)", type: "int", min: 0, max: 6, default: dc },
];

/** Where an animated axe blade is mounted. */
export const BLADE_ANCHORS = ["ceiling", "floor"] as const;

/**
 * Where a sliding blade (serrated disc, spike trap) comes out from. wall: sideways out of a wall,
 * along its Slide direction. floor: rises out of the floor and sinks back. ceiling: drops out of
 * the ceiling and goes back up (and hangs from the ceiling, like a ceiling-anchored axe).
 */
export const SLIDE_ANCHORS = ["wall", "floor", "ceiling"] as const;
export type SlideAnchor = (typeof SLIDE_ANCHORS)[number];

/**
 * Compass direction a wall-anchored sliding blade moves to come out: north = it hides in the wall
 * to the south and moves north to extend.
 */
export const SLIDE_DIRECTIONS = ["north", "south", "east", "west"] as const;
export type SlideDirection = (typeof SLIDE_DIRECTIONS)[number];

/** A sliding blade's Anchor when unset: spikes come up from the floor, the disc out of a wall. */
const defaultSlideAnchor = (trapType: string | undefined): SlideAnchor => (trapType === "spikes" ? "floor" : "wall");

const slideAnchorParam = (trapType: string): ParamSchema => ({
  key: "anchor", label: "Anchor", type: "enum", options: SLIDE_ANCHORS, default: defaultSlideAnchor(trapType),
  help: "wall = slides sideways out of a wall (Slide direction); floor = rises and sinks back; ceiling = drops and goes back up",
});

const slideDirectionParam: ParamSchema = {
  key: "slideDirection", label: "Slide direction", type: "enum", options: SLIDE_DIRECTIONS, default: "north",
  help: "Wall anchor only: the way it moves to come out (north = hidden in the wall to the south, moving north)",
  enabledWhen: (o) => slideAnchorOf(o) === "wall",
};

/** `props.anchor` of a sliding blade; anything else (including absent) is its type's default. */
export function slideAnchorOf(o: Pick<PlacedObject, "props" | "trapType">): SlideAnchor {
  const v = o.props.anchor;
  return typeof v === "string" && (SLIDE_ANCHORS as readonly string[]).includes(v) ? (v as SlideAnchor) : defaultSlideAnchor(o.trapType);
}

/** Turns a sprite clockwise (Rotate, and a blade's slot rotation). "0" = as drawn. */
export const SPRITE_ROTATE_OPTIONS = ["0", "90", "180", "270"] as const;

/** Rotate: shared by every object with "Display as" (and the spike trap's own entry). */
export const rotateParam: ParamSchema = {
  key: "rotate", label: "Rotate", type: "enum", options: SPRITE_ROTATE_OPTIONS, default: "0",
  help: "Turns the sprite clockwise by this many degrees on whatever surface it is drawn on (e.g. 90 to point spikes drawn upward out of a west wall)",
};

/** `props.rotate` in degrees (0, 90, 180 or 270); anything else is 0. */
export function spriteRotationOf(o: Pick<PlacedObject, "props">): 0 | 90 | 180 | 270 {
  const v = Number(o.props.rotate);
  return v === 90 || v === 180 || v === 270 ? v : 0;
}

/** `props.rotate` in clockwise quarter turns (0-3). */
export function spriteQuarterTurnsOf(o: Pick<PlacedObject, "props">): 0 | 1 | 2 | 3 {
  return (spriteRotationOf(o) / 90) as 0 | 1 | 2 | 3;
}

/** Quarter turns for a blade's slot sprite (its untriggered look, painted on its anchor surface). */
const slotRotateParam = (deg: "0" | "90"): ParamSchema => ({
  key: "slotRotate", label: "Sprite (untriggered) rotation", type: "enum", options: SPRITE_ROTATE_OPTIONS, default: deg,
  help: "Turns the untriggered sprite on its surface, on top of Facing (e.g. to line a ceiling slot up with the axe's swing)",
});

/** `props.slotRotate` in quarter turns (0-3); anything else is the type's default (the axe's slot is turned 90°). */
export function slotQuarterTurnsOf(o: Pick<PlacedObject, "props" | "trapType">): number {
  const v = Number(o.props.slotRotate ?? (o.trapType === "axeBlade" ? 90 : 0));
  return v === 90 ? 1 : v === 180 ? 2 : v === 270 ? 3 : 0;
}

/** `props.slideDirection`; anything else (including absent) is "north". */
export function slideDirectionOf(o: PlacedObject): SlideDirection {
  const v = o.props.slideDirection;
  return typeof v === "string" && (SLIDE_DIRECTIONS as readonly string[]).includes(v) ? (v as SlideDirection) : "north";
}

/** The two extra frames of a blade's three-frame animation (the Sprite is the recessed one). */
// The art's names describe the picture, not the frame: axe_left is swung out to one side (1/3, on
// the way down), axe_mid hangs straight down through the cell (fully extended, where it strikes).
export const AXE_MID_SPRITE = "tiles/light0/axe_left";
export const AXE_EXTENDED_SPRITE = "tiles/light0/axe_mid";
/** The axe's frame defaults before they were found to be the wrong way round (migrated on load). */
export const OLD_AXE_FRAME_DEFAULTS = { midSprite: "tiles/light0/axe_mid", extendedSprite: "tiles/light0/axe_left" } as const;

/** The disc has no 1/3-extended sprite (`withMid` false): it shows its extended sprite while sliding. */
const bladeSprites = (mid = "", extended = "", withMid = true): ParamSchema[] => [
  ...(withMid ? [{ key: "midSprite", label: "Sprite (1/3 extended)", type: "sprite", default: mid, help: `Shown on the turn it fires and again as it retracts (blank = ${mid ? "the default art" : "placeholder"})` } satisfies ParamSchema] : []),
  { key: "extendedSprite", label: "Sprite (extended)", type: "sprite", default: extended, help: withMid
    ? `Shown the turn after it fires (blank = ${extended ? "the default art" : "placeholder"})`
    : "Shown the whole time it's out, sliding (blank = placeholder)" },
  { key: "brokenSprite", label: "Sprite (broken)", type: "sprite", default: "", help: "Shown once a trap destroyer has broken it (blank = the extended look for spikes and discs, which jam partway out; nothing for the axe)" },
];

const hasTide = (o: Pick<PlacedObject, "props" | "trapType">) => o.props.tide === true;
const enabled: ParamSchema = { key: "startsEnabled", label: "Starts enabled", type: "bool", default: true };

/**
 * Detect magic (traps/detectMagic): spots the trap while it is hidden, and sees through an Illusory
 * monster. On every trap type but the illusory wall, whose Revealed by already covers detect magic.
 */
const magicalParam = (on: boolean): ParamSchema => ({
  key: "magical", label: "Magical", type: "bool", default: on,
  help: "Detect magic spots it when hidden (and sees through an Illusory monster). No effect on a type that can't be hidden",
});

/** The trap types whose Magical setting defaults on (the migration and tests read this). */
export const MAGICAL_DEFAULT_TYPES: ReadonlySet<string> = new Set(["glyph", "teleport", "flash", "illusionMonster"]);

/** A type's params with Magical added before Starts enabled (at the end when it has none). Not the illusory wall. */
function withMagical(t: TrapTypeDef): TrapTypeDef {
  if (t.id === "illusoryWall" || t.id === "light" || isGate({ kind: "trap", trapType: t.id })) return t;
  const magical = magicalParam(MAGICAL_DEFAULT_TYPES.has(t.id));
  const at = t.params.findIndex((p) => p.key === "startsEnabled");
  const params = at < 0 ? [...t.params, magical] : [...t.params.slice(0, at), magical, ...t.params.slice(at)];
  return { ...t, params };
}

/** Line targets: how far the effect reaches from the trap's wall. */
const range = (cells: number): ParamSchema => ({ key: "range", label: "Range (cells)", type: "int", min: 1, max: 32, default: cells, help: "Cells reached straight out from the wall (stops at walls)" });
/** Burst targets: how far the effect spreads from the trap's cell. */
const radius = (cells: number): ParamSchema => ({ key: "radius", label: "Radius (cells)", type: "int", min: 0, max: 10, default: cells, help: "Spreads through open cells, not walls; 0 = its own cell only" });

/**
 * How an object is drawn. billboard: an upright sprite facing the camera.
 * floor / ceiling: the sprite laid over the surface of its cells (every
 * footprint cell). wall: over the wall behind it, opposite its Facing. Surface sprites
 * cover the whole face like a brush texture layer; transparent pixels show through.
 */
export const DISPLAYS = ["billboard", "floor", "wall", "ceiling"] as const;
export type Display = (typeof DISPLAYS)[number];

const displayParam = (d: Display): ParamSchema => ({
  key: "display", label: "Display as", type: "enum", options: DISPLAYS, default: d,
  help: "billboard = upright sprite; floor / ceiling = laid over its cells; wall = over the wall behind it, opposite its Facing",
});

/** Particle drift directions ("default" = the effect's natural motion, e.g. flames rise). */
export const FX_DIRECTIONS = ["default", "up", "down", "north", "east", "south", "west"] as const;

/** Particle effect tuning. Effects that fly at a target (darts, projectiles) only get speed. */
const particles = (direction = true): ParamSchema[] => [
  ...(direction
    ? [{ key: "fxDirection", label: "Particle direction", type: "enum" as const, options: FX_DIRECTIONS, default: "default", help: "Which way the particles drift; 'default' keeps the effect's natural motion" }]
    : []),
  { key: "fxSpeed", label: "Particle speed (%)", type: "int", min: 0, max: 500, default: 100, help: "100 = normal; 0 = particles hang in place" },
];

/** A trigger's shared params. Which event fires which link is on each link (Link.event, see traps/linkEvents). */
const trigger = (who: (typeof TRIGGER_WHO)[number] = "player"): ParamSchema[] => [
  { key: "who", label: "Triggered by", type: "enum", options: TRIGGER_WHO, default: who, help: "'furniture' = only pushed furniture; 'any' = the player or pushed furniture" },
  { key: "delay", label: "Delay (turns)", type: "int", min: 0, max: 999, default: 0 },
  { key: "maxActivations", label: "Max activations (0 = ∞)", type: "int", min: 0, max: 999, default: 0 },
];

// ── Furniture (decorations) ────────────────────────────────────────────────────
// Defined before the trap types: a falling block's Dropped furniture reuses them.

export const DECORATION_TYPES = [
  "table", "chair", "bed", "chest", "coffin", "sarcophagus", "barrel", "crate", "bookshelf",
  "statue", "pillar", "torch", "altar", "urn", "bones", "rubble", "sign", "custom",
] as const;

export const SIGN_READ_ON = ["interact", "adjacent", "both"] as const;
export type SignReadOn = (typeof SIGN_READ_ON)[number];

const signOnly = (o: Pick<PlacedObject, "props" | "trapType">) => o.props.type === "sign";
const destructibleOnly = (o: Pick<PlacedObject, "props" | "trapType">) => o.props.destructible === true;

/**
 * Idle shuffle + sprite-flip params (section 8): a billboard holds, hops sideways on screen a
 * few times, flips to face the way it's moving, then hops back. Shared by monsters (on by
 * default) and decorations (opt-in: existing decorations must not start moving).
 */
const swayParams = (defaultSway: boolean): ParamSchema[] => [
  { key: "sway", label: "Idle sway", type: "bool", default: defaultSway, help: "Shuffles sideways on screen while idle, facing the way it moves (decorations: off while Fixed facing is on)" },
  { key: "swayHops", label: "Sway hops", type: "int", min: 1, max: 20, default: 4, help: "Hops one way before it turns around and shuffles back" },
  { key: "artFacing", label: "Art faces", type: "enum", options: ["auto", "left", "right"], default: "auto", help: "'auto' flips the sprite to face the way it moves, reading which way the art looks from the atlas tile's 'facing' attribute (else 'right'); 'left' or 'right' pins the art as drawn, so it never flips" },
];

/**
 * Billboard tint (model/tint): a multiply colour and its strength. The colour defaults to unset ("",
 * the picker's None) and never to white: placing an object stores every param, and a stored white
 * would be recoloured by the palette pass whenever white changed. Applies whatever the Display as
 * setting is (billboard or a wall, floor or ceiling decal). Shown on every kind and trap type except doors,
 * logic gates and the illusory wall. Pressure plates have no general tint: they get plateTintParams.
 */
export const TINT_HELP = "Multiplies the sprite's colours (white = no change, black stays black), so use light art for tinted variants";
function tintParams(): ParamSchema[] {
  return [
    { key: "tint", label: "Tint", type: "color", optional: true, default: "", help: TINT_HELP },
    { key: "tintStrength", label: "Tint strength", type: "float", min: 0, max: 1, step: 0.05, default: 1, help: "0 = untinted, 1 = the full multiply, between = a mix" },
  ];
}

/** A pressure plate's two state tints (model/tint plateTintOf): shown while it is up and while it is held down. */
function plateTintParams(): ParamSchema[] {
  return [
    { key: "tintUp", label: "Tint when up", type: "color", optional: true, default: "", help: TINT_HELP },
    { key: "tintUpStrength", label: "Tint when up strength", type: "float", min: 0, max: 1, step: 0.05, default: 1, help: "0 = untinted, 1 = the full multiply, between = a mix" },
    { key: "tintDown", label: "Tint when pressed", type: "color", optional: true, default: "", help: `${TINT_HELP}. Shown while the plate is held down; a spent (re-arm once), disarmed or disabled plate is never held, so it stays on the up tint` },
    { key: "tintDownStrength", label: "Tint when pressed strength", type: "float", min: 0, max: 1, step: 0.05, default: 1, help: "0 = untinted, 1 = the full multiply, between = a mix" },
  ];
}

/** How a light shines: a placed Light, and furniture that gives light. */
function lightParams(): ParamSchema[] {
  return [
    { key: "lightColour", label: "Light colour", type: "color", default: DEFAULT_LIGHT.colour },
    { key: "lightBrightness", label: "Brightness", type: "float", min: MIN_LIGHT_BRIGHTNESS, max: MAX_LIGHT_BRIGHTNESS, step: 0.1, default: DEFAULT_LIGHT.brightness },
    { key: "lightRadius", label: "Radius (cells)", type: "float", min: 1, max: MAX_LIGHT_RADIUS, step: 0.5, default: DEFAULT_LIGHT.radius },
    { key: "lightStartsOn", label: "Starts lit", type: "bool", default: true, help: "Unticked: it is out until a link or the game lights it" },
  ];
}

/** A placed decoration's params (OBJECT_PARAMS.decoration). */
const lightOnly = (o: Pick<PlacedObject, "props">) => o.props.light === true;

const DECORATION_PARAMS: ParamSchema[] = [
  displayParam("billboard"),
  rotateParam,
  { key: "fixedFacing", label: "Fixed facing", type: "bool", default: false, help: "Stays a flat panel at its Facing instead of turning to face the viewer: seen face-on from the Facing side and from behind, edge-on from the sides. Use the offsets to push it to a cell edge", enabledWhen: (o) => (typeof o.props.display === "string" ? o.props.display : "billboard") === "billboard" },
  { key: "type", label: "Type", type: "enum", options: DECORATION_TYPES, default: "table" },
  { key: "sprite", label: "Sprite (atlas name)", type: "sprite", default: "" },
  { key: "blocksMove", label: "Blocks movement", type: "bool", default: true, help: "Unticked: the player pushes it along, or walks over it when Can be pushed is off" },
  { key: "pushable", label: "Can be pushed", type: "bool", default: true, help: "Only matters with Blocks movement off. Ticked: walking into it pushes it along. Unticked: the player and monsters walk over it (a rug, a wall hanging)", enabledWhen: (o) => o.props.blocksMove === false },
  { key: "blocksVision", label: "Blocks vision", type: "bool", default: false, help: "Sight stops here, both ways: monsters can't see the party through it and the party can't see past it. Works with or without Blocks movement. First-person view and lighting are unchanged" },
  { key: "trapDestroyer", label: "Trap destroyer", type: "bool", default: false, help: "Very heavy and dense (e.g. a stone boulder): pushed into a blade trap's cell, it breaks the blade for good" },
  { key: "destructible", label: "Destructible", type: "bool", default: false, help: "Traps and other damage can break it" },
  { key: "hp", label: "HP", type: "int", min: 1, max: 999, default: 1, help: "Damage it takes before it breaks (only while Destructible is on)", enabledWhen: destructibleOnly },
  { key: "damagedSprite", label: "Damaged sprite", type: "sprite", default: "", help: "Shown once hurt but not yet destroyed (blank = normal sprite)", enabledWhen: destructibleOnly },
  { key: "lowHpSprite", label: "Low HP sprite", type: "sprite", default: "", help: "Shown once HP is at or below the threshold; replaces the damaged sprite (blank = none). A 1 HP piece never shows it", enabledWhen: destructibleOnly },
  { key: "lowHpThreshold", label: "Low HP threshold", type: "float", min: 0.01, max: 0.99, step: 0.05, default: 0.5, help: "Fraction of max HP at or below which the low HP sprite shows", enabledWhen: destructibleOnly },
  { key: "destroyedSprite", label: "Destroyed sprite", type: "sprite", default: "", help: "Shown once destroyed (blank = it disappears)", enabledWhen: destructibleOnly },
  { key: "dropItemIds", label: "Drops", type: "itemList", default: [], help: "Catalogue items it drops when destroyed", enabledWhen: destructibleOnly },
  { key: "readOn", label: "Read on", type: "enum", options: SIGN_READ_ON, default: "interact", help: "Sign only. Interact: press interact while facing it. Adjacent: step next to it. Both.", enabledWhen: signOnly },
  { key: "repeat", label: "Repeats", type: "bool", default: true, help: "Sign only. Fires every time it is read; unticked, only the first read fires", enabledWhen: signOnly },
  { key: "maxReads", label: "Max reads", type: "int", min: 0, max: 99, default: 0, help: "Sign only. Stops after this many reads. 0 = no limit", enabledWhen: signOnly },
  { key: "light", label: "Gives light", type: "bool", default: false, help: "Lights the cells around it in the first-person view. Walls and closed doors block it. Shows only when the level's Ambient light is below 100%" },
  ...lightParams().map((p) => ({ ...p, enabledWhen: lightOnly })),
  ...tintParams(),
  ...swayParams(false),
  { key: "notes", label: "Notes", type: "text", default: "", help: "For a Sign this is the text broadcast when it is read; otherwise a designer comment" },
];

/** Decoration params a falling block's dropped furniture doesn't have (it can't be a sign). */
const SIGN_ONLY_KEYS: ReadonlySet<string> = new Set(["readOn", "repeat", "maxReads"]);
/** Decoration params dropped furniture doesn't have either: it can't give light. */
const LIGHT_KEYS: ReadonlySet<string> = new Set(["light", "lightColour", "lightBrightness", "lightRadius", "lightStartsOn"]);

/**
 * A falling block's Dropped furniture (its `furniture` prop, see traps/sealPiece): a Name, then a
 * placed decoration's fields without the sign-only and light ones, and Type without "sign".
 */
export const DROPPED_FURNITURE_PARAMS: ParamSchema[] = [
  { key: "name", label: "Name", type: "text", default: "Fallen block", help: "Shown in the log and the furnituredestroyed event" },
  ...DECORATION_PARAMS.filter((p) => !SIGN_ONLY_KEYS.has(p.key) && !LIGHT_KEYS.has(p.key)).map((p) =>
    p.key === "type" ? { ...p, options: DECORATION_TYPES.filter((t) => t !== "sign"), help: "Only picks the placeholder look when Sprite is blank" } : p),
];

/** A new falling block's Dropped furniture: a blocking, indestructible "Fallen block" drawn with the trap's own sprite. */
export const DEFAULT_DROPPED_FURNITURE: Readonly<Record<string, unknown>> = Object.freeze({
  ...defaultProps(DROPPED_FURNITURE_PARAMS),
  name: "Fallen block", type: "rubble", sprite: "", blocksMove: true, destructible: false,
});

/** A falling block that leaves furniture behind, and one whose furniture rolls off (see traps/roll). */
const hasDrop = (o: Pick<PlacedObject, "props">) => typeof o.props.furniture === "object" && o.props.furniture !== null;
const rolls = (o: Pick<PlacedObject, "props">) => hasDrop(o) && typeof o.props.rollEnergy === "number" && o.props.rollEnergy > 0;

/** A falling block's roll settings. */
const rollParams: ParamSchema[] = [
  { key: "rollEnergy", label: "Roll energy", type: "int", min: 0, max: MAX_ROLL_ENERGY, default: 0, enabledWhen: hasDrop,
    help: "0 = it stays where it lands. Otherwise the dropped furniture rolls off: each cell costs 1, +2 per floor step up, -1 per step down, +1 in shallow fluid, +3 in a full cell" },
  { key: "rollDirection", label: "Roll direction", type: "enum", options: ROLL_DIRECTIONS, default: "north", enabledWhen: rolls },
  { key: "rollSpeed", label: "Roll speed (cells per turn)", type: "int", min: 1, max: MAX_ROLL_SPEED, default: DEFAULT_ROLL_SPEED, enabledWhen: rolls },
  { key: "rollDamage", label: "Roll damage", type: "dice", default: "", allowBlank: true, enabledWhen: rolls, help: "What it does to whoever it rolls into; blank = the same as Damage" },
];

// ── Trap / trigger types ───────────────────────────────────────────────────────

/** A logic gate's only settings (traps/gates): no sprite, Hidden, Enabled or re-arm. */
const gateParams: ParamSchema[] = [
  { key: "delay", label: "Delay (turns)", type: "int", min: 0, max: 999, default: 0, help: "Turns before its links fire after it changes" },
  { key: "pulseTurns", label: "Pulse turns", type: "int", min: 0, max: 999, default: 1, help: "How long a momentary input (button, tripwire, timer, receiver, effect...) counts as on after it fires. 0 = stays on for good" },
];

/** A rest point's turn time (milliseconds per rest turn): its default and its longest. */
export const REST_TURN_MS_DEFAULT = 500;
export const REST_TURN_MS_MAX = 60_000;

/** The largest checkpoint Range (cells). */
export const CHECKPOINT_MAX_RANGE = 12;

const TRAP_DEFS: TrapTypeDef[] = [
  // Triggers
  { id: "pressurePlate", label: "Pressure plate", category: "trigger", footprint: "cell", icon: "▣", events: ["enter", "leave"],
    description: "Fires its enter link when stepped on and its leave link when stepped off. Set Triggered by to water and it ignores creatures and furniture: it fires enter when the drawn fluid on its cell rises to Water level (7 = one floor step) and leave when it falls below.",
    params: [
      ...trigger("any").map((p) => (p.key === "who" ? { ...p, options: PLATE_WHO, help: "'furniture' = only pushed furniture; 'any' = the player or pushed furniture; 'water' = only fluid on its cell (not the party, monsters or furniture)" } : p)),
      { key: "waterLevel", label: "Water level", type: "int", min: 1, max: 28, default: 7, help: "Triggered by water: fires at this drawn fluid level or deeper. 7 = one floor step", enabledWhen: isWaterPlate },
      { key: "waterFluid", label: "Fluid", type: "fluid", default: ANY_FLUID, anyOption: true, help: "Triggered by water: which fluid sets it off (static ones such as sand count). A fluid type that was deleted never fires it", enabledWhen: isWaterPlate },
      ...rearm("always"), ...hidden(2), ...disarmParams(), enabled] },
  { id: "tripwire", label: "Tripwire", category: "trigger", footprint: "edge", icon: "╌", events: ["enter"],
    params: [...trigger(), ...rearm("once"), ...hidden(2), ...disarmParams(), enabled] },
  { id: "wallButton", label: "Wall button", category: "trigger", footprint: "wall", icon: "•", events: ["interact"],
    params: [{ key: "pressedSprite", label: "Pressed sprite", type: "sprite", default: "", help: "Shown for a moment when pressed (blank = placeholder)" },
      ...trigger(), ...rearm("always"), ...hidden(1), enabled] },
  { id: "lever", label: "Lever", category: "trigger", footprint: "wall", icon: "⊥", events: ["on", "off"],
    description: "Interacting flips the lever: a flip to on is its on event, a flip to off its off event. Links choose on, off or any.",
    params: [{ key: "onSprite", label: "On sprite", type: "sprite", default: "", help: "Shown while the lever is on; the Sprite above is the off look (blank = placeholder)" },
      ...trigger(), { key: "startsOn", label: "Starts on", type: "bool", default: false }, ...rearm("always"),
      { key: "hidden", label: "Hidden", type: "bool", default: false }, enabled] },
  { id: "areaTrigger", label: "Area / room trigger", category: "trigger", footprint: "area", icon: "▢", events: ["enter", "leave"],
    description: "OSE room trap: fires when the area is entered (and, for leave links, left).",
    params: [
      ...trigger(),
      { key: "music", label: "Music", type: "musicArea", default: "", help: "The music area this is, in the level's piece. It plays while the party stands in it, also when the trigger is used up, disarmed or set off by monsters only" },
      ...rearm("once"), ...hidden(2), ...disarmParams(), enabled] },
  { id: "treasureTamper", label: "Treasure tamper", category: "trigger", footprint: "cell", icon: "$", events: ["tamper"],
    description: "OSE treasure trap: fires when the container on this cell is opened or disturbed.",
    params: [
      { key: "container", label: "Container", type: "enum", options: ["chest", "coffin", "sarcophagus", "urn", "altar", "pile"], default: "chest" },
      ...trigger(), ...rearm("once"), ...hidden(1), ...disarmParams(), enabled] },
  { id: "receiver", label: "Receiver", category: "trigger", footprint: "cell", icon: "◎",
    description: "Fires when a Broadcast on its channel goes off — anywhere on this level, no link needed.",
    params: [
      { key: "channel", label: "Channel", type: "text", default: "signal" },
      { key: "delay", label: "Delay (turns)", type: "int", min: 0, max: 999, default: 0 },
      { key: "maxActivations", label: "Max activations (0 = ∞)", type: "int", min: 0, max: 999, default: 0 },
      ...rearm("always"), { key: "hidden", label: "Hidden", type: "bool", default: true }, enabled] },
  // Quest token triggers (traps/tokenTrigger): the session checks them after token changes; stepping on one does nothing.
  { id: "tokenTrigger", label: "Quest token trigger", category: "trigger", footprint: "cell", icon: "⚐", events: ["on", "off"],
    description: "Goes off when a quest token changes. With a Condition it works like a plate: on when the condition becomes true, off when it stops.",
    params: [
      { key: "key", label: "Token", type: "text", default: "quest", help: "Token to watch for any change. Ignored when Condition is filled in" },
      { key: "condition", label: "Condition", type: "text", default: "", help: "Blank = any change of the token. Else e.g. red_key, stage=2, gems>=3 (any one met), as on doors" },
      { key: "delay", label: "Delay (turns)", type: "int", min: 0, max: 999, default: 0 },
      { key: "maxActivations", label: "Max activations (0 = ∞)", type: "int", min: 0, max: 999, default: 0 },
      ...rearm("always"), { key: "hidden", label: "Hidden", type: "bool", default: true }, enabled] },
  { id: "timer", label: "Timer", category: "both", footprint: "cell", icon: "⧗",
    description: "Waits Delay turns, then fires its links. With Repeat, it rests Cooldown turns and then counts its Delay again (one cycle = Cooldown + Delay). Starts enabled: running from level load (no link needed). Untick Starts enabled to make it wait until a link activates or enables it. Chain timers for sequences.",
    params: [
      { key: "delay", label: "Delay (turns)", type: "int", min: 1, max: 999, default: 3, help: "Turns to wait before it fires" },
      { key: "cooldown", label: "Cooldown (turns)", type: "int", min: 0, max: 999, default: 0, help: "With Repeat: turns to rest after firing before the Delay starts counting again" },
      { key: "repeat", label: "Repeat", type: "bool", default: false },
      { key: "hidden", label: "Hidden", type: "bool", default: true },
      { ...enabled, help: "Timer: running from level load; untick to wait for a link" }] },
  // Logic gates (traps/gates): no sprite, never drawn; their cell doesn't matter.
  { id: "gateAnd", label: "AND gate", category: "trigger", footprint: "cell", icon: "&", events: ["on", "off"],
    description: "On while all of its inputs are on. Link triggers into it (each source is one input); its own links fire on (turned true) and off (turned false).",
    params: gateParams },
  { id: "gateOr", label: "OR gate", category: "trigger", footprint: "cell", icon: "+", events: ["on", "off"],
    description: "On while any of its inputs is on. Link triggers into it (each source is one input); its own links fire on (turned true) and off (turned false).",
    params: gateParams },
  { id: "gateNot", label: "NOT gate", category: "trigger", footprint: "cell", icon: "¬", events: ["on", "off"],
    description: "On while none of its inputs is on (several inputs: NOR). Link triggers into it (each source is one input); its own links fire on (turned true) and off (turned false).",
    params: gateParams },
  { id: "checkpoint", label: "Checkpoint", category: "trigger", footprint: "cell", icon: "✚",
    description: "Saves the game when the party comes within range in sight (every approach). Hosts restore it after a death.",
    params: [
      { key: "name", label: "Name", type: "text", default: "", help: "Shown in the log, the event and the editor's Preview menu; blank = Checkpoint" },
      { key: "range", label: "Range (cells)", type: "int", min: 0, max: CHECKPOINT_MAX_RANGE, default: 2, help: "Square around it, in line of sight; 0 = standing on it" },
    ] },
  { id: "restPoint", label: "Rest point", category: "trigger", footprint: "cell", icon: "☼",
    description: "Interact or click to rest over several turns. Link dormant monsters to it: an ambush spawns a copy of each near the party.",
    params: [
      { key: "name", label: "Name", type: "text", default: "", help: "Shown in the log and events; blank = Rest point" },
      // No cap: a missing max would fall back to the number field's own.
      { key: "turns", label: "Turns", type: "int", min: 1, max: Number.MAX_SAFE_INTEGER, default: 6 },
      { key: "turnMs", label: "Turn time (ms)", type: "int", min: 0, max: REST_TURN_MS_MAX, default: REST_TURN_MS_DEFAULT, help: "How long each rest turn takes, in every play mode; 0 = the Gameplay panel's Tick" },
      { key: "heal", label: "Heal", type: "dice", default: "", allowBlank: true, help: "HP healed over the whole rest; blank = full" },
      { key: "uses", label: "Uses (0 = unlimited)", type: "int", min: 0, max: 99, default: 0 },
      { key: "ambushChance", label: "Ambush chance (in 6, per turn)", type: "int", min: 0, max: 6, default: 1 },
    ] },
  { id: "glyph", label: "Magical glyph", category: "both", footprint: "cell", icon: "✶", target: "burst",
    params: [radius(1),
      { key: "glyph", label: "Glyph", type: "enum", options: ["fireball", "sleep", "paralysis", "lightning", "fear", "teleport"], default: "fireball" },
      { key: "mode", label: "Mode", type: "enum", options: ["onStep", "alwaysActive"], default: "onStep" },
      ...damage("3d6", "fire"), ...save("spells", "half"), ...rearm("once"), ...hidden(1), ...disarmParams(), enabled, ...particles()] },

  // Effects
  { id: "darts", label: "Dart trap", category: "effect", footprint: "wall", icon: "➶", target: "line",
    params: [range(4), { key: "count", label: "Darts", type: "dice", default: "1d6" }, ...damage("1d4", "piercing"), ...save("none"), ...rearm("reset"), ...hidden(2), ...disarmParams(), enabled, ...particles(false)] },
  { id: "spikes", label: "Spike trap", category: "effect", footprint: "cell", icon: "▲", target: "cell",
    description: "Spikes that slide out of the floor, ceiling or a wall (Anchor) into this cell: 1/3 out, fully out, 1/3 out, back in, one move per turn, gliding between them. Strikes when fully out.",
    params: [{ key: "attackBonus", label: "Attack bonus", type: "int", min: -5, max: 20, default: 2 }, ...damage("2d6", "piercing"),
      ...bladeSprites("", "", false), ...rearm("reset"), ...hidden(2), ...disarmParams(), enabled] },
  { id: "gas", label: "Gas trap", category: "effect", footprint: "cell", icon: "☁", target: "cell",
    description: "Puffs a cloud of gas out of its cell when it goes off: Cloud size cells' worth that spreads over the next turns (through open doors; closed doors and walls stop it; pits and water don't matter) and fades away over Fades over turns. Each turn a creature ends in the cloud it saves or takes the Damage (sleep: falls asleep; mist: harmless). Monsters won't walk into gas. Since gas clouds: every gas trap spreads from its one cell (older area gas traps became one cell).",
    params: [
      { key: "gas", label: "Gas", type: "enum", options: ["poison", "sleep", "mist (harmless)", "acid"], default: "poison" },
      { key: "lethal", label: "Save or die", type: "bool", default: false },
      { key: "cloudSize", label: "Cloud size (cells)", type: "int", min: 1, max: MAX_CLOUD_SIZE, default: DEFAULT_CLOUD_SIZE, help: "How many cells' worth of gas it puffs out; the cloud thins as it spreads" },
      { key: "fadeTurns", label: "Fades over (turns)", type: "int", min: 1, max: MAX_FADE_TURNS, default: DEFAULT_FADE_TURNS, help: "Turns until the cloud is gone, counting the turn it goes off" },
      ...damage("2d6", "poison"), ...save("death", "negate"), ...rearm("once"), ...hidden(2), ...disarmParams(), enabled, ...particles()] },
  { id: "fallingBlock", label: "Falling block", category: "effect", footprint: "cell", icon: "■", target: "cell",
    params: [...damage("1d10", "bludgeoning"), ...save("petrify", "negate"), { key: "furniture", label: "Dropped furniture", type: "furniture", default: DEFAULT_DROPPED_FURNITURE, help: "Left in the cell after it falls (anyone there is shoved aside first). None = the block only deals damage. Every fall drops a new piece; one still on the cell is crushed" }, ...rollParams, ...rearm("reset"), ...hidden(2), ...disarmParams(), enabled, ...particles()] },
  { id: "pit", label: "Pit", category: "effect", footprint: "area", icon: "◘", target: "footprint",
    description: "Hurts whoever steps in (Damage per 10ft of Depth). The party then drops to the same cell on the level below if it is open there; otherwise it stays in the pit. Monsters and furniture never fall.",
    params: [{ key: "depth", label: "Depth (10ft)", type: "int", min: 1, max: 20, default: 1 },
      ...damage("1d6", "bludgeoning"), ...save("none"), ...rearm("always"), ...hidden(2), ...disarmParams(0), enabled] },
  { id: "slide", label: "Slide / trapdoor", category: "effect", footprint: "cell", icon: "↘", target: "cell",
    description: "Sends the victim to another level/cell.",
    params: [{ key: "destination", label: "Destination", type: "levelCell", default: null }, ...save("none"), ...rearm("always"), ...hidden(2), ...disarmParams(), enabled] },
  { id: "axeBlade", label: "Giant Axe Blade", category: "effect", footprint: "cell", icon: "Ϯ", target: "cell",
    description: "A three-frame animated blade: recessed until triggered, then 1/3 out, fully out, 1/3 out, recessed (one frame per turn).",
    params: [{ key: "attackBonus", label: "Attack bonus", type: "int", min: -5, max: 20, default: 2 }, ...damage("1d8", "slashing"),
      { key: "anchor", label: "Anchor", type: "enum", options: BLADE_ANCHORS, default: "ceiling", help: "ceiling = hangs from the ceiling; floor = rests on the floor" },
      ...bladeSprites(AXE_MID_SPRITE, AXE_EXTENDED_SPRITE), ...rearm("reset"), { key: "hidden", label: "Hidden", type: "bool", default: false },
      { key: "detectChance", label: "Detect chance (in 6)", type: "int", min: 0, max: 6, default: 2 }, ...disarmParams(), enabled] },
  { id: "serratedDisc", label: "Large Serrated Disc", category: "effect", footprint: "wall", icon: "✹", target: "cell",
    description: "A wall-mounted disc that slides out of its slot (Slide direction) half way into the open cell in front and spins for Spin turns, hurting whoever is in that cell (attack roll each turn); then it stops spinning (still half out) and the next turn slides back in.",
    params: [{ key: "attackBonus", label: "Attack bonus", type: "int", min: -5, max: 20, default: 2 }, ...damage("1d8", "slashing"),
      { key: "spinTurns", label: "Spin turns", type: "int", min: 1, max: 99, default: 1, help: "turns it spins (and can hurt) before it stops and retracts" },
      ...bladeSprites("", "", false), ...rearm("reset"), { key: "hidden", label: "Hidden", type: "bool", default: false },
      { key: "detectChance", label: "Detect chance (in 6)", type: "int", min: 0, max: 6, default: 2 }, ...disarmParams(), enabled] },
  { id: "flameWall", label: "Wall of flame", category: "effect", footprint: "area", icon: "♨", target: "footprint",
    params: [{ key: "duration", label: "Duration (turns, 0 = ∞)", type: "int", min: 0, max: 999, default: 5 }, ...damage("2d6", "fire"), ...save("breath", "half"), ...rearm("reset"), { key: "hidden", label: "Hidden", type: "bool", default: false }, enabled, ...particles()] },
  { id: "statueProjectile", label: "Statue projectile", category: "effect", footprint: "wall", icon: "♉", target: "line",
    description: "E.g. a dragon statue that breathes fire.",
    params: [range(8), { key: "projectile", label: "Projectile", type: "enum", options: ["fireball", "frost", "lightning", "acid spit", "arrow"], default: "fireball" }, ...damage("3d6", "fire"), ...save("breath", "half"), ...rearm("reset"), { key: "hidden", label: "Hidden", type: "bool", default: false }, enabled, ...particles(false)] },
  { id: "flash", label: "Flash of light", category: "effect", footprint: "cell", icon: "☼", target: "burst",
    params: [radius(2), { key: "blindTurns", label: "Blind (turns)", type: "dice", default: "1d8" }, ...save("spells", "negate"), ...rearm("once"), ...hidden(2), ...disarmParams(), enabled, ...particles()] },
  { id: "spray", label: "Spray", category: "effect", footprint: "cell", icon: "∴", target: "cell",
    description: "Smelly liquid: wandering monster chance doubled.",
    params: [{ key: "hours", label: "Duration (hours)", type: "dice", default: "1d6" }, ...rearm("once"), ...hidden(2), ...disarmParams(), enabled, ...particles()] },
  { id: "needle", label: "Sprung needle", category: "effect", footprint: "cell", icon: "†", target: "cell",
    params: [...damage("1", "poison"), { key: "lethal", label: "Save or die", type: "bool", default: true }, ...save("death", "negate"), ...rearm("once"), ...hidden(1), ...disarmParams(), enabled] },
  { id: "illusionMonster", label: "Illusory monster", category: "effect", footprint: "cell", icon: "?",
    params: [{ key: "monster", label: "Appears as", type: "text", default: "ogre" }, ...rearm("once"), { key: "hidden", label: "Hidden", type: "bool", default: true }, enabled] },
  { id: "alarm", label: "Alarm", category: "effect", footprint: "cell", icon: "♫",
    params: [{ key: "message", label: "Message", type: "text", default: "A bell rings out in the distance!" }, ...rearm("once"), { key: "hidden", label: "Hidden", type: "bool", default: true }, enabled] },
  { id: "ward", label: "Warding glyph", category: "effect", footprint: "area", icon: "Θ",
    description: "Monsters will not step onto it and cannot attack a party standing on it; the party can still attack out, and monsters stop counting as engaged, so the party can rest there. Charmed monsters and monsters with Ignores wards are not held back. A monster already on a glyph can step off. Always visible; links enable, disable or toggle it, and activate does nothing.",
    params: [{ ...enabled }] },
  { id: "fluidSource", label: "Water source", category: "effect", footprint: "cell", icon: "≋",
    description: "While open, adds fluid to its cell every turn (Levels per turn, 7 levels = one floor step), up to one floor step deep on that cell; flowing types then run downhill and level out, so a source in a closed room slowly floods it. Its fluid drowns the party at its Drowning damage. Open/close links (and activate/toggle) turn it on and off. With Run for (turns) above 0 it closes by itself after pouring on that many turns. Set Display as to billboard, wall or ceiling to see it pour from that height (fluids with foam only). Shown in the preview.",
    params: [
      { key: "fluid", label: "Fluid", type: "fluid", default: "water" },
      { key: "levelsPerTurn", label: "Levels per turn", type: "int", min: 1, max: 7, default: 1, help: "Water levels added to its cell each turn (7 = one floor step)" },
      { key: "runTurns", label: "Run for (turns)", type: "int", min: 0, max: 999, default: 0, help: "Closes the source after it has poured on this many turns (0 = never). A turn it adds nothing doesn't count; opening it again starts a fresh count" },
      { key: "drowns", label: "Drowning damage when full", type: "dice", default: "1d6", help: "Each turn the party ends on a full cell of this fluid (one floor step deep). The last source to pour a fluid on a level sets its drowning damage" },
      { key: "startsOpen", label: "Starts flowing", type: "bool", default: true },
      { key: "hidden", label: "Hidden", type: "bool", default: false }, enabled] },
  { id: "drain", label: "Drain", category: "effect", footprint: "cell", icon: "◎",
    description: "While open, keeps flowing fluid (water, acid...) in its own cell at or below a cap set by Display as (floor: the cell stays dry; billboard and wall: half the cell's floor-to-ceiling height; ceiling: the full height), removing only the excess, up to Levels per turn (7 levels = one floor step). It doesn't reach neighbouring cells: water that flows in is removed from there. Sand and mud aren't drained. Open/close links (and activate/toggle) open and close it.",
    params: [
      { key: "levelsPerTurn", label: "Levels per turn", type: "int", min: 1, max: 7, default: 7, help: "Water levels removed from its cell each turn (7 = one floor step)" },
      { key: "startsOpen", label: "Starts open", type: "bool", default: false }, { key: "hidden", label: "Hidden", type: "bool", default: false }, enabled] },
  { id: "sea", label: "Sea", category: "effect", footprint: "cell", icon: "≈",
    description: "While on, every open cell on the level whose floor is below Water height is under one flat sheet of water, closed-off rooms too; other fluid that runs into it is gone. Place it anywhere: its own cell doesn't matter. Open/close links (and activate/toggle) turn it on and off, and the surface then moves Levels per turn, so it can work as a tide; or turn on Tide, and it rises and falls by itself. With several seas on, the highest wins. It drowns the party only where the water is over the camera. Shown on the map as it is on the first turn, and in the preview.",
    params: [
      { key: "fluid", label: "Fluid", type: "fluid", default: "water", help: "Flowing fluids only; sand and mud play as water" },
      { key: "height", label: "Water height", type: "int", min: -10, max: 14, default: 0, help: "Floor height of the surface (with Tide: at high water). Floors below it are under water; one at this height is dry shore" },
      { key: "tide", label: "Tide", type: "bool", default: false, help: "The surface rises and falls by itself as turns pass, between Low water height and Water height. The turn count alone decides it, so every sea with the same times is in step" },
      { key: "lowHeight", label: "Low water height", type: "int", min: -10, max: 14, default: -2, help: "Floor height of the surface at low water", enabledWhen: hasTide },
      { key: "lowTurns", label: "Low water (turns)", type: "int", min: 1, max: 9999, default: 480, help: "While exploring, a turn passes about every tick (Gameplay settings)", enabledWhen: hasTide },
      { key: "risingTurns", label: "Rising (turns)", type: "int", min: 1, max: 9999, default: 240, enabledWhen: hasTide },
      { key: "highTurns", label: "High water (turns)", type: "int", min: 1, max: 9999, default: 240, enabledWhen: hasTide },
      { key: "fallingTurns", label: "Falling (turns)", type: "int", min: 1, max: 9999, default: 240, enabledWhen: hasTide },
      { key: "tideStart", label: "Tide starts", type: "enum", options: TIDE_PHASES, default: "low", help: "Where the tide is on the game's first turn", enabledWhen: hasTide },
      { key: "tideToken", label: "Tide token", type: "text", default: "tide", help: "Quest token that says where the tide is: low, rising, high or falling. A Quest token trigger with the condition tide=high goes on at high water; NPC talk can ask for it too. Blank = none", enabledWhen: hasTide },
      { key: "levelsPerTurn", label: "Levels per turn", type: "int", min: 0, max: 70, default: 7, help: "How fast the surface moves when it is switched or changed, and the fastest a tide can move it (7 = one floor step, 0 = at once)" },
      { key: "drowns", label: "Drowning damage", type: "dice", default: "1d6", help: "Each turn the party ends with the water over the camera" },
      { key: "startsOpen", label: "Starts on", type: "bool", default: true },
      { key: "hidden", label: "Hidden", type: "bool", default: true }, enabled] },
  { id: "light", label: "Light", category: "effect", footprint: "cell", icon: "✹",
    description: "Lights the cells around it in the first-person view; walls and closed doors block it. It shows only when the level's Ambient light is below 100%. Links from levers, plates and other triggers switch it: activate and toggle flip it, enable, open and unlock light it, disable, close and lock put it out.",
    params: [
      { key: "onSprite", label: "Sprite while lit", type: "sprite", default: "", help: "Shown while it is lit; the Sprite above is then the unlit look (blank = the Sprite above, lit or not)" },
      ...lightParams()] },
  { id: "illusoryWall", label: "Illusory wall", category: "effect", footprint: "cell", icon: "▒",
    description: "Dig the cell open and place this on it. Not revealed, it is drawn as a solid wall (its Wall texture) that hides what is behind it; with Blocks movement it also stops the party and monsters, without it it can be walked through. Starts revealed with Blocks movement makes a see-through barrier: nothing is drawn and sight passes, but nobody can enter. Revealed without Blocks movement is open floor. Revealing it always opens it fully. Revealed by touch: walking into it (or onto it) opens it and takes the turn. Detect magic or never: walking into it is like walking into rock. Links: enable re-hides it as a solid wall, disable opens it, toggle switches between the two.",
    params: [{ key: "startsRevealed", label: "Starts revealed", type: "bool", default: false, help: "On = see-through (a barrier with Blocks movement, open floor without)" }, { key: "blocksMovement", label: "Blocks movement", type: "bool", default: true }, { key: "dispelledBy", label: "Revealed by", type: "enum", options: ["touch", "detect magic", "never"], default: "touch" }, enabled] },
  { id: "teleport", label: "Teleporter", category: "effect", footprint: "cell", icon: "◇", target: "cell",
    params: [{ key: "destination", label: "Destination", type: "levelCell", default: null }, ...rearm("always"), { key: "hidden", label: "Hidden", type: "bool", default: false }, enabled] },
  { id: "broadcast", label: "Broadcast", category: "effect", footprint: "cell", icon: "◉",
    description: "Sends a named channel. Every Receiver on that channel fires. Message (optional) is shown to the player.",
    params: [
      { key: "channel", label: "Channel", type: "text", default: "signal" },
      { key: "message", label: "Message", type: "text", default: "" },
      { key: "sound", label: "Sound", type: "sound", default: "", help: "One of the project's sounds, a file in public/sfx/, or a URL; played when it fires" },
      ...rearm("always"), { key: "hidden", label: "Hidden", type: "bool", default: true }, enabled] },
  { id: "ending", label: "Ending", category: "effect", footprint: "cell", icon: "★",
    description: "Ends the game: tells the game which ending the party has reached, and the game shows it. Step on it, or link a trigger to it. For a boss, set the monster's Broadcast on death and link a Receiver on that channel to it. A level can have several. The Dungeon window checks that the party can get to it.",
    params: [
      { key: "name", label: "Name", type: "text", default: "", help: "Which ending this is, e.g. Escaped the tombs. Sent to the game" },
      { key: "message", label: "Closing text", type: "text", default: "", help: "Shown by the game with the ending" },
      ...rearm("always"), { key: "hidden", label: "Hidden", type: "bool", default: true }, enabled] },
  { id: "questToken", label: "Quest token setter", category: "effect", footprint: "cell", icon: "⚑",
    description: "Sets, clears, increments or decrements a token on the player's quest token dictionary when it fires. Link a trigger to it, or step on it to set a flag. Keys, counters and flags all work this way.",
    params: [
      { key: "op", label: "Operation", type: "enum", options: TOKEN_OPS, default: "set" },
      { key: "key", label: "Token", type: "text", default: "quest", help: "Token name, e.g. red_key" },
      { key: "value", label: "Value", type: "text", default: "true", help: "set: true/false, a number or text. increment/decrement: the amount (default 1)", enabledWhen: (o) => o.props.op !== "clear" },
      ...rearm("always"), { key: "hidden", label: "Hidden", type: "bool", default: true }, enabled] },
  { id: "voice", label: "Voice / message", category: "effect", footprint: "cell", icon: "❝",
    description: "Talking statue, moaning walls, etc.",
    params: [{ key: "message", label: "Message", type: "text", default: "Turn back, mortal..." }, ...rearm("always"), { key: "hidden", label: "Hidden", type: "bool", default: true }, enabled] },
  { id: "door", label: "Door", category: "effect", footprint: "cell", icon: "▯",
    description: "A sliding door between two opposite walls. Walk into it to open; locked doors need a link, one of its keys or a met quest token requirement. Links: open/close/toggle move it; lock/unlock (or enable/disable) lock and unlock it.",
    params: [
      { key: "frame", label: "Frame", type: "sprite", default: "tiles/light0/arch_stone_brick", noNone: true },
      { key: "pane", label: "Pane", type: "sprite", default: "tiles/light0/locked_steel_door", noNone: true },
      { key: "lockedPane", label: "Pane while locked", type: "sprite", default: "", help: "Empty = same as pane", noNone: true },
      { key: "openPane", label: "Pane while open", type: "sprite", default: "", help: "(none) or empty = the pane slides open" },
      { key: "slide", label: "Slides", type: "enum", options: ["vertical", "horizontal"], default: "vertical" },
      { key: "startsLocked", label: "Starts locked", type: "bool", default: false },
      { key: "startsOpen", label: "Starts open", type: "bool", default: false },
      { key: "keyItemIds", label: "Opened by keys", type: "itemList", default: [], help: "Carrying any of these items unlocks it when you walk into it or use it" },
      { key: "keyTokens", label: "Opened by tokens", type: "text", default: "", help: "Comma list: red_key, stage=2, gems>=3. Any one met unlocks it when you walk into it or use it" },
    ] },
  { id: "doorLock", label: "Door lock", category: "effect", footprint: "cell", icon: "⚿", deprecated: true,
    description: "Legacy — use Door's 'Starts locked'. open/close (or unlock/lock) links open/close the door on this cell.",
    params: [{ key: "startsLocked", label: "Starts locked", type: "bool", default: true }, { key: "hidden", label: "Hidden", type: "bool", default: false }, enabled] },
  { id: "rotatingPuzzle", label: "Rotating piece (WIP)", category: "effect", footprint: "cell", icon: "⟳",
    description: "Placeholder for rotating floors, rails, walls and statues.",
    params: [
      { key: "piece", label: "Piece", type: "enum", options: ["floor", "rail", "wall", "statue"], default: "statue" },
      { key: "positions", label: "Positions", type: "int", min: 2, max: 8, default: 4 },
      { key: "solution", label: "Solved at position", type: "int", min: 0, max: 7, default: 0 },
      { key: "hidden", label: "Hidden", type: "bool", default: false }, enabled] },
];

/** Any trap or trigger can be drawn with its own atlas sprite (doors have their own frame and pane). */
const spriteParam: ParamSchema = { key: "sprite", label: "Sprite (atlas name)", type: "sprite", default: "", help: "Blank = the placeholder icon; none = nothing drawn in play (the editor keeps a marker)" };

/** A tripwire's line look; only used (the fields are enabled) when it has no sprite. */
const lineParams: ParamSchema[] = [
  { key: "lineColor", label: "Line colour", type: "color", default: DEFAULT_LINE_COLOR, help: "The wire's colour (#rrggbb), used when there is no sprite", enabledWhen: (o) => tripwireDrawMode(o) === "line" },
  { key: "lineWidth", label: "Line width (px)", type: "int", min: MIN_LINE_WIDTH, max: MAX_LINE_WIDTH, default: DEFAULT_LINE_WIDTH, help: "Thickness in pixels at 64 px per cell, used when there is no sprite", enabledWhen: (o) => tripwireDrawMode(o) === "line" },
];

/** The animated blade traps (frames advance one per turn once triggered). */
export const BLADE_TYPES: ReadonlySet<string> = new Set(["axeBlade", ...SLIDING_TYPES]);

/** Is this object an animated blade trap? */
export function isBladeTrap(o: Pick<PlacedObject, "kind" | "trapType">): boolean {
  return o.kind === "trap" && !!o.trapType && BLADE_TYPES.has(o.trapType);
}

/** Traps that stand in the room rather than lying on a surface (a checkpoint is a shrine). */
const BILLBOARD_TRAPS = new Set(["checkpoint", "restPoint", "light", "rotatingPuzzle", "illusionMonster", ...BLADE_TYPES]);

/**
 * Trap types that no longer exist. Old files holding one load without it and without its links
 * (`dropRemovedTraps` in model/serialize.ts). "releaseMonster" only logged text: a dormant monster
 * released by a link replaces it. "flood" (Flood / sand fill) filled an area with fluid; use a Water source ("fluidSource").
 */
export const REMOVED_TRAP_TYPES: ReadonlySet<string> = new Set(["releaseMonster", "flood"]);

/**
 * Most traps draw on the floor, wall-mounted ones on their wall. Billboard traps are checked first so
 * the serrated disc (a wall footprint) stays a sprite pinned to its wall rather than a flat decal.
 */
const trapDisplay = (t: TrapTypeDef): Display => (BILLBOARD_TRAPS.has(t.id) ? "billboard" : t.footprint === "wall" ? "wall" : "floor");

/** A warding glyph's default look: a built-in ASCII Θ on the floor with a pale blue tint. */
export const WARD_SPRITE = "ascii/233";
export const WARD_TINT = "#9fd0ff";

/** Blades call their base sprite "untriggered"; the other frames are separate params. */
const spriteParamFor = (t: TrapTypeDef): ParamSchema =>
  t.id === "ward" ? { ...spriteParam, default: WARD_SPRITE }
  // Only its light, unless it is given a lamp or a torch to show.
  : t.id === "light" ? { ...spriteParam, default: null, help: "A lamp, torch... None = only its light, with nothing drawn in play (the editor keeps a marker); blank = the placeholder icon" }
  : BLADE_TYPES.has(t.id) ? { ...spriteParam, label: "Sprite (untriggered)", help: "Painted on the surface it comes out of (its Anchor: ceiling, floor or wall), e.g. a slot or hole; blank = nothing (the editor shows a marker)" } : spriteParam;

/** Trap types with no billboard: doors, logic gates and the illusory wall (no tint params). */
const noTint = (t: TrapTypeDef) => t.id === "door" || t.id === "illusoryWall" || isGate({ kind: "trap", trapType: t.id });

export const TRAP_TYPES: TrapTypeDef[] = TRAP_DEFS.map(withMagical).map((t) => {
  const r = buildTrapType(t);
  if (t.id === "pressurePlate") return { ...r, params: [...r.params, ...plateTintParams()] };
  if (t.id === "ward") return { ...r, params: [...r.params, ...tintParams().map((p) => (p.key === "tint" ? { ...p, default: WARD_TINT } : p))] };
  return noTint(t) ? r : { ...r, params: [...r.params, ...tintParams()] };
});

function buildTrapType(t: TrapTypeDef): TrapTypeDef {
  return (
  // Doors keep their own params; logic gates have no sprite (never drawn).
  t.id === "door" || isGate({ kind: "trap", trapType: t.id }) ? t
    // The axe always stands upright (its Anchor places it): it sits in an open cell, so a wall decal
    // would usually have no solid face to draw on and the swing would never show.
    : t.id === "axeBlade" ? { ...t, params: [spriteParamFor(t), slotRotateParam("90"), ...t.params] }
    // Sliding blades' Anchor and Slide direction sit first, next to the inspector's Facing.
    : SLIDING_TYPES.has(t.id) ? { ...t, params: [slideAnchorParam(t.id), slideDirectionParam, ...(t.id === "spikes" ? [rotateParam] : []), spriteParamFor(t), slotRotateParam("0"), displayParam(trapDisplay(t)), ...t.params] }
    // The tripwire is a pinned sprite or line, never a sprite on a surface: no Display as, no Rotate.
    // The illusory wall's sprite is the texture on its faces: no Display as, no Rotate.
    : t.id === "illusoryWall" ? { ...t, params: [{ key: "sprite", label: "Wall texture (atlas name)", type: "sprite", default: "", noNone: true, help: "Drawn on the wall's faces. Blank = the level's default wall texture" }, ...t.params] }
    : t.id === "tripwire" ? { ...t, params: [{ ...spriteParam, help: "Drawn in every cell the wire covers. Blank or none = a line instead" }, ...lineParams, ...t.params] }
    // A checkpoint shown on a wall falls back to a billboard when that wall is open.
    // A drain's Display as sets its cap (how high water can rise in its cell).
    : t.id === "drain" ? { ...t, params: [spriteParamFor(t), { ...displayParam(trapDisplay(t)), help: "Sets how high water can rise in this cell: floor = stays dry, billboard or wall = half the cell's height, ceiling = full height" }, rotateParam, ...t.params] }
    // A Water source's Display as sets the height its stream pours from (runtime/fluidPours).
    : t.id === "fluidSource" ? { ...t, params: [spriteParamFor(t), { ...displayParam(trapDisplay(t)), help: "Sets the height its water pours from: floor = no stream, billboard or wall = half the cell's height, ceiling = full height. A wall source pours down that wall" }, rotateParam, ...t.params] }
    : t.id === "checkpoint" || t.id === "restPoint" ? { ...t, params: [spriteParamFor(t), { ...displayParam(trapDisplay(t)), help: `${displayParam(trapDisplay(t)).help}; with no solid wall there it is drawn as a billboard` }, rotateParam, ...t.params] }
    : { ...t, params: [spriteParamFor(t), displayParam(trapDisplay(t)), rotateParam, ...t.params] }
  );
}

const TRAP_BY_ID = new Map(TRAP_TYPES.map((t) => [t.id, t]));

export function getTrapType(id: string | undefined): TrapTypeDef | undefined {
  return id ? TRAP_BY_ID.get(id) : undefined;
}

/** What a trap's damage is: its Damage type, else its type's default (else piercing). */
export function trapDamageType(o: Pick<PlacedObject, "props" | "trapType">): DamageType {
  const d = getTrapType(o.trapType)?.params.find((p) => p.key === "damageType")?.default;
  return damageTypeOf(o.props.damageType, damageTypeOf(d, "piercing"));
}

/** Trap type → variant param → value → the damage it deals. Variants that do no damage are left out. */
const VARIANT_DAMAGE: ReadonlyMap<string, { key: string; types: ReadonlyMap<unknown, DamageType> }> = new Map([
  ["gas", { key: "gas", types: new Map<unknown, DamageType>([["poison", "poison"], ["acid", "acid"]]) }],
  ["statueProjectile", { key: "projectile", types: new Map<unknown, DamageType>([["fireball", "fire"], ["frost", "cold"], ["lightning", "lightning"], ["acid spit", "acid"], ["arrow", "piercing"]]) }],
  ["glyph", { key: "glyph", types: new Map<unknown, DamageType>([["fireball", "fire"], ["lightning", "lightning"]]) }],
]);

/** The damage type a trap's variant deals, or null: not a variant param, or one that does no damage. */
export function variantDamageType(trapType: string | undefined, key: string, value: unknown): DamageType | null {
  const v = VARIANT_DAMAGE.get(trapType ?? "");
  return (v && v.key === key ? v.types.get(value) : undefined) ?? null;
}

/** The props to write when a param is edited: the value, plus the matching damageType when it is a damaging variant. */
export function paramEdit(trapType: string | undefined, key: string, value: unknown): Record<string, unknown> {
  const t = variantDamageType(trapType, key, value);
  return t ? { [key]: value, damageType: t } : { [key]: value };
}

/** The changed props a debugger row saves or reverts: its own, plus damageType on a trap's variant row (paramEdit set both). */
export function paramRowKeys(trapType: string | undefined, key: string, changed: readonly string[]): string[] {
  return VARIANT_DAMAGE.get(trapType ?? "")?.key === key && changed.includes("damageType") ? [key, "damageType"] : [key];
}

/** An enum's options. A damage type the picker doesn't offer (a saved "drowning" or unknown word) comes first, so it shows as it is. */
export function enumOptions(p: ParamSchema, value: unknown): { value: string; label: string }[] {
  const options = (p.options ?? []).map((o) => ({ value: o, label: o }));
  if (p.key !== "damageType" || value === undefined || options.some((o) => o.value === String(value))) return options;
  return [{ value: String(value), label: isDamageType(value) ? value : `${String(value)} (unknown, plays as ${String(p.default)})` }, ...options];
}

export function isTriggerType(def: TrapTypeDef | undefined): boolean {
  return !!def && (def.category === "trigger" || def.category === "both");
}

/** Is this object a checkpoint (saves the game on approach; session-side, never simulated or linked)? */
export function isCheckpoint(o: Pick<PlacedObject, "kind" | "trapType">): boolean {
  return o.kind === "trap" && o.trapType === "checkpoint";
}

/** Is this object a rest point (rest over several turns; session-side, never simulated; its links name ambush templates)? */
export function isRestPoint(o: Pick<PlacedObject, "kind" | "trapType">): boolean {
  return o.kind === "trap" && o.trapType === "restPoint";
}

/** A rest point's display name: its Name, or "Rest point" when blank. */
export function restPointName(o: Pick<PlacedObject, "props">): string {
  const n = o.props.name;
  return typeof n === "string" && n.trim() !== "" ? n.trim() : "Rest point";
}

/** A checkpoint or a rest point: session-side (never simulated), and a wall one falls back to a billboard with no solid wall. */
export function isShrine(o: Pick<PlacedObject, "kind" | "trapType">): boolean {
  return isCheckpoint(o) || isRestPoint(o);
}

/** A checkpoint's display name: its Name, or "Checkpoint" when blank. */
export function checkpointName(o: Pick<PlacedObject, "props">): string {
  const n = o.props.name;
  return typeof n === "string" && n.trim() !== "" ? n.trim() : "Checkpoint";
}

/** A checkpoint's Range in cells (0..CHECKPOINT_MAX_RANGE; missing or bad = the default 2). */
export function checkpointRange(o: Pick<PlacedObject, "props">): number {
  const r = o.props.range;
  return typeof r === "number" && Number.isFinite(r) ? Math.max(0, Math.min(CHECKPOINT_MAX_RANGE, Math.floor(r))) : 2;
}

// ── Non-trap object kinds ──────────────────────────────────────────────────────

/** "boss" plays like any other: the game can treat it as one (a boss bar), by the object's `props.type`. */
export const MONSTER_TYPES = ["rat", "snake", "goblin", "skeleton", "zombie", "orc", "spider", "ogre", "boss", "custom"] as const;
/** The types that name a creature: what the prompt features may choose from. */
export const CREATURE_TYPES: readonly string[] = MONSTER_TYPES.filter((t) => t !== "boss" && t !== "custom");
/** How a monster acts each turn (see the simulator's monster phase). Missing = "static" (older projects). */
export const MONSTER_BEHAVIOURS = ["static", "guard", "chase", "wander"] as const;
export type MonsterBehaviour = (typeof MONSTER_BEHAVIOURS)[number];
/** A monster's `dormant` prop: "no" = awake from the start; otherwise it waits for a link to release it. */
export const DORMANCIES = ["no", "absent", "inert"] as const;
export type Dormancy = (typeof DORMANCIES)[number];

/** `props.dormant`; anything other than "absent" or "inert" (including absent, for older saves) is "no". */
export function dormantOf(o: Pick<PlacedObject, "props">): Dormancy {
  const v = o.props.dormant;
  return v === "absent" || v === "inert" ? v : "no";
}

/** Reserved broadcast channel a Sign's Note is sent on when read (it also fires Receivers on it). */
export const SIGN_CHANNEL = "sign";
/** Reserved broadcast channel: the runtime sends every quest token change on it (host only; it fires no Receivers). */
export const QUEST_CHANNEL = "quest";

/** Is this object a Sign (furniture of type "sign")? */
export const isSign = (o: Pick<PlacedObject, "kind" | "props">) => o.kind === "decoration" && o.props.type === "sign";

/** What counts as reading a sign; missing or invalid = "interact". */
export function signReadOn(o: Pick<PlacedObject, "props">): SignReadOn {
  const v = o.props.readOn;
  return (SIGN_READ_ON as readonly unknown[]).includes(v) ? (v as SignReadOn) : "interact";
}

/** Is this furniture opted in to taking damage (decoration with Destructible on)? */
export const isDestructible = (o: Pick<PlacedObject, "kind" | "props">) => o.kind === "decoration" && o.props.destructible === true;

export const LOOT_TYPES = ["chest", "coffer", "sack", "urn", "coin pile", "sarcophagus", "custom"] as const;

/** The player's starting HP when the project's player start doesn't set one. */
export const DEFAULT_PLAYER_HP = 20;

/** The party's armour class when the player start doesn't set one (OSE descending; 9 = unarmoured). */
export const DEFAULT_PARTY_AC = 9;
/** The party's attack bonus when the player start doesn't set one. */
export const DEFAULT_PARTY_ATTACK_BONUS = 0;
/** The party's melee damage dice when the player start doesn't set them (or they don't parse). */
export const DEFAULT_PARTY_DAMAGE = "1d6";

/** The party's fighting stats from a player start's props (partyStatsOf). */
export interface PartyStats {
  /** Starting and max HP of the one pool, 1..9999. */
  hp: number;
  /** Descending armour class, -10..10. */
  ac: number;
  /** Added to the d20 to hit, -10..20. */
  attackBonus: number;
  /** The damage dice as text ("1d6", "2d4+1"); a flat number n is written as 1d1+(n-1). */
  damage: string;
  /** The same dice as data: count >= 1, sides >= 1. */
  dice: Dice;
  /** The type of the party's melee damage. */
  damageType: DamageType;
}

/**
 * The party's stats from player start props (or an export's playerStart): HP, AC, attack bonus and
 * damage dice, each rounded and clamped to its param's range, with the default for anything missing
 * or bad. The damage text is parsed (never evaluated); unparseable text gives 1d6.
 */
export function partyStatsOf(props: Readonly<Record<string, unknown>> | null | undefined): PartyStats {
  const int = (v: unknown, lo: number, hi: number, d: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d;
  const own = (k: string) => (props && Object.prototype.hasOwnProperty.call(props, k) ? props[k] : undefined);
  const raw = own("damage");
  const damageType = damageTypeOf(own("damageType"), DEFAULT_MELEE_DAMAGE_TYPE);
  let dice = (typeof raw === "string" && raw.length <= 40 ? parseDice(raw) : null) ?? parseDice(DEFAULT_PARTY_DAMAGE)!;
  // A flat amount ("3") becomes the same fixed roll as dice: 1d1+2.
  if (dice.count < 1 || dice.sides < 1) dice = { count: 1, sides: 1, modifier: Math.max(1, dice.modifier) - 1 };
  return {
    // Below 1 isn't a pool (as startingHp always read it): the default.
    hp: typeof own("hp") === "number" && (own("hp") as number) >= 1 ? int(own("hp"), 1, 9999, DEFAULT_PLAYER_HP) : DEFAULT_PLAYER_HP,
    ac: int(own("ac"), -10, 10, DEFAULT_PARTY_AC),
    attackBonus: int(own("attackBonus"), -10, 20, DEFAULT_PARTY_ATTACK_BONUS),
    damage: formatDice(dice),
    dice,
    damageType,
  };
}

/** The party's stats in preview: the project's (first) player start's, else the defaults. */
export function startingPartyStats(levels: readonly Level[]): PartyStats {
  for (const l of levels) {
    const ps = l.objects.find((o) => o.kind === "playerStart");
    if (ps) return partyStatsOf(ps.props);
  }
  return partyStatsOf(null);
}

/** The party's starting (and max) HP in preview: the project's player start's HP, else DEFAULT_PLAYER_HP. */
export function startingHp(levels: readonly Level[]): number {
  return startingPartyStats(levels).hp;
}

/** A quest token setter's key (trimmed), op and parsed value; null when the key is blank or it isn't one. */
export function questTokenOf(o: Pick<PlacedObject, "kind" | "trapType" | "props">): { key: string; op: TokenOp; value: TokenValue } | null {
  if (o.kind !== "trap" || o.trapType !== "questToken") return null;
  const key = typeof o.props.key === "string" ? o.props.key.trim() : "";
  if (!key) return null;
  const op = TOKEN_OPS.find((k) => k === o.props.op) ?? "set";
  const v = o.props.value;
  const value = typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)) ? v : parseTokenValue(typeof v === "string" ? v : "true");
  return { key, op, value };
}

/** A placed Item with no catalogue item is a pile of coins. */
const coinsOnly = (o: Pick<PlacedObject, "props">) => typeof o.props.itemId !== "string" || o.props.itemId === "";

/** How an NPC moves: never, within Leash cells of its placed cell, or inside its Room. */
export const NPC_MOVEMENTS = ["stay", "tether", "room"] as const;
export type NpcMovement = (typeof NPC_MOVEMENTS)[number];
export const NPC_MAX_LEASH = 20;
export const isNpc = (o: Pick<PlacedObject, "kind">) => o.kind === "npc";
const finiteNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** `props.movement` if valid, else "tether". */
export function npcMovementOf(o: Pick<PlacedObject, "props">): NpcMovement {
  const v = o.props.movement;
  return typeof v === "string" && (NPC_MOVEMENTS as readonly string[]).includes(v) ? (v as NpcMovement) : "tether";
}
/** `props.leash` floored, clamped 0..NPC_MAX_LEASH; missing or non-finite = 3. */
export function npcLeashOf(o: Pick<PlacedObject, "props">): number {
  const v = o.props.leash;
  return finiteNum(v) ? Math.max(0, Math.min(NPC_MAX_LEASH, Math.floor(v))) : 3;
}
/** `props.room` when an integer 1..255, else 0. */
export function npcRoomOf(o: Pick<PlacedObject, "props">): number {
  const v = o.props.room;
  return Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 255 ? (v as number) : 0;
}
/** `props.speed` floored, clamped 1..10; missing or non-finite = 2. */
export function npcSpeedOf(o: Pick<PlacedObject, "props">): number {
  const v = o.props.speed;
  return finiteNum(v) ? Math.max(1, Math.min(10, Math.floor(v))) : 2;
}
/** Turns from one step of a monster to its next (`props.speed`, at least 1). */
export function monsterMoveEvery(o: Pick<PlacedObject, "props">): number {
  const v = o.props.speed;
  return finiteNum(v) ? Math.max(1, v) : 1;
}
/** Turns from one attack of a monster to its next (`props.attackEvery`). Missing = as often as it moves, as before there was one. */
export function monsterAttackEvery(o: Pick<PlacedObject, "props">): number {
  const v = o.props.attackEvery;
  return finiteNum(v) ? Math.max(1, v) : monsterMoveEvery(o);
}
/** Trimmed `props.name`, else "NPC". */
export function npcName(o: Pick<PlacedObject, "props">): string {
  const n = o.props.name;
  return typeof n === "string" && n.trim() ? n.trim() : "NPC";
}

export const OBJECT_PARAMS: Record<"playerStart" | "stairs" | "decoration" | "monster" | "npc" | "loot" | "item", ParamSchema[]> = {
  playerStart: [
    { key: "hp", label: "HP", type: "int", min: 1, max: 9999, default: DEFAULT_PLAYER_HP, help: "The party's starting and max HP (one pool for the whole party)" },
    { key: "ac", label: "AC", type: "int", min: -10, max: 10, default: DEFAULT_PARTY_AC, help: "The party's armour class: lower is better (OSE descending; 9 = unarmoured)" },
    { key: "attackBonus", label: "Attack bonus", type: "int", min: -10, max: 20, default: DEFAULT_PARTY_ATTACK_BONUS, help: "Added to the party's d20 when it attacks a monster" },
    { key: "damage", label: "Damage", type: "dice", default: DEFAULT_PARTY_DAMAGE, help: "The party's melee damage dice per hit (at least 1)" },
    { key: "damageType", label: "Damage type", type: "enum", options: PICKABLE_DAMAGE_TYPES, default: DEFAULT_MELEE_DAMAGE_TYPE, help: "The type of the party's melee damage" },
    { key: "tokens", label: "Starting tokens", type: "tokenMap", default: {}, help: "Quest tokens the player starts with (preview, and the runtime's default for the tokens load option)" },
    { key: "sprite", label: "Sprite (atlas name)", type: "sprite", default: "", help: "The party's sprite: replaces the editor marker, and in play it follows the party, shown only when the camera offset pulls the view back or aside (blank = none)" },
    { key: "hurtSprite", label: "Hurt sprite", type: "sprite", default: "", help: "Shown while the party's HP is at or below the hurt threshold of its max HP (blank = normal sprite)" },
    { key: "hurtThreshold", label: "Hurt threshold", type: "float", min: 0.01, max: 0.99, step: 0.05, default: 0.5, help: "Fraction of the party's max HP at or below which the hurt sprite shows" },
    { key: "deadSprite", label: "Dead sprite", type: "sprite", default: "", help: "Shown once the party's HP is 0 (blank = keep the look from just before death)" },
    ...tintParams(),
  ],
  stairs: [
    displayParam("billboard"),
    rotateParam,
    { key: "direction", label: "Direction", type: "enum", options: ["down", "up"], default: "down" },
    { key: "destination", label: "Leads to", type: "levelCell", default: null },
    { key: "sprite", label: "Sprite (atlas name)", type: "sprite", default: "" },
    ...tintParams(),
  ],
  decoration: DECORATION_PARAMS,
  monster: [
    displayParam("billboard"),
    rotateParam,
    { key: "type", label: "Type", type: "enum", options: MONSTER_TYPES, default: "goblin", help: "'boss' tells the game this is a boss, e.g. to show a boss bar in the fight. It changes nothing else" },
    { key: "sprite", label: "Sprite (atlas name)", type: "sprite", default: "" },
    { key: "attackSprite", label: "Attack sprite (atlas name)", type: "sprite", default: "", help: "Empty = small lunge with the normal sprite" },
    { key: "hitDice", label: "Hit dice", type: "dice", default: "1d8" },
    { key: "armourClass", label: "AC", type: "int", min: -10, max: 10, default: 7 },
    { key: "damageResists", label: "Resists", type: "damageTypes", options: PICKABLE_DAMAGE_TYPES, default: [], help: "A hit of a ticked damage type does half damage (rounded down, at least 1). A failed save-or-die still kills" },
    { key: "damage", label: "Attack damage", type: "dice", default: "1d4" },
    { key: "damageType", label: "Damage type", type: "enum", options: PICKABLE_DAMAGE_TYPES, default: DEFAULT_MELEE_DAMAGE_TYPE, help: "The type of its melee damage" },
    { key: "smashesFurniture", label: "Smashes furniture", type: "bool", default: false, help: "Breaks destructible furniture that blocks its way (a hit of its Attack damage per turn, no to-hit roll) instead of going round it" },
    { key: "ignoresWards", label: "Ignores wards", type: "bool", default: false, help: "Walks onto warding glyphs and attacks a party standing on one" },
    { key: "rangedDamage", label: "Ranged damage", type: "dice", default: "", allowBlank: true, blankLabel: "none", help: "Dice of its shot at a party it sees and isn't beside, e.g. 1d4 (rolls to hit like a blow). Blank = it doesn't shoot" },
    { key: "rangedDamageType", label: "Ranged damage type", type: "enum", options: PICKABLE_DAMAGE_TYPES, default: DEFAULT_SHOT_TYPE, enabledWhen: shoots },
    { key: "rangedRange", label: "Ranged range", type: "int", min: MIN_SHOT_RANGE, max: MAX_SHOT_RANGE, default: DEFAULT_SHOT_RANGE, help: "Cells it can shoot (never beyond its Sight range). A fight starts from this far too", enabledWhen: shoots },
    { key: "keepsDistance", label: "Keeps its distance", type: "bool", default: false, help: "Steps back when the party gets within 2 steps, but never twice running" },
    { key: "castItemId", label: "Casts", type: "item", default: "", blankLabel: "(nothing)", help: "An item whose spell it knows: Damage at the party, or Heal on itself below half its HP. It warns one action before. It needs no charges and doesn't drop the item (see Drops)" },
    { key: "castEvery", label: "Casts every (turns)", type: "int", min: 1, max: MAX_CAST_EVERY, default: DEFAULT_CAST_EVERY, help: "Turns from one spell to the start of the next", enabledWhen: (o) => !!o.props.castItemId },
    { key: "fleesBelow", label: "Flees below (% HP)", type: "int", min: 0, max: 100, default: 0, help: "Runs from the party below this share of its HP (0 = never). Cornered, it fights. It loses every third step. Guards don't flee" },
    { key: "hostile", label: "Hostile", type: "bool", default: true },
    { key: "dormant", label: "Dormant", type: "enum", options: DORMANCIES, default: "no", help: "Waits until a link reaches it (e.g. from a destructible egg). absent: not there at all (not drawn, doesn't block). inert: drawn and blocks its cell, but can't act, be hurt or be fought. Once released it behaves as set below" },
    { key: "behaviour", label: "Behaviour", type: "enum", options: MONSTER_BEHAVIOURS, default: "chase", help: "static: never acts · guard: attacks when you're next to it · chase: hunts you once it sees you · wander: roams until it sees you" },
    { key: "sightRange", label: "Sight range", type: "int", min: 0, max: 20, default: 6, help: "Cells it can see you from (walls and closed doors block sight)" },
    { key: "speed", label: "Moves every (turns)", type: "int", min: 1, max: 10, default: 1, help: "Turns from one step to the next: 1 = keeps pace with a walking party; 2+ for slow monsters" },
    { key: "attackEvery", label: "Attacks every (turns)", type: "int", min: 1, max: 10, default: 1, help: "Turns from one attack to the next (blows, shots, smashing furniture, and each half of a spell: beginning it and landing it). 1 = every turn; 2+ leaves the party time to respond. It never moves and attacks in the same turn" },
    { key: "leash", label: "Leash (cells)", type: "int", min: 0, max: 50, default: 8, help: "Gives up and walks home beyond this far from its start (0 = never)" },
    { key: "engageRange", label: "Engage range", type: "int", min: 0, max: 20, default: 1, help: "Starts combat (turn-based in Auto mode) when it can see you this close, inside its leash territory. 1 = when it reaches you (melee); more for ranged monsters; 0 = never starts a fight (but still joins one when attacked)" },
    { key: "alertChannel", label: "Broadcast on sighting", type: "text", default: "", help: "Channel sent the first time it spots you (e.g. a boss sting)" },
    { key: "deathChannel", label: "Broadcast on death", type: "text", default: "", help: "Channel sent when it dies" },
    { key: "dropItemIds", label: "Drops", type: "itemList", default: [], help: "Catalogue items it drops when it dies" },
    ...tintParams(),
    ...swayParams(true),
    { key: "notes", label: "Notes", type: "text", default: "" },
  ],
  npc: [
    displayParam("billboard"),
    rotateParam,
    { key: "sprite", label: "Sprite (atlas name)", type: "sprite", default: "" },
    { key: "movement", label: "Movement", type: "enum", options: NPC_MOVEMENTS, default: "tether", help: "stay: never moves · tether: ambles within Leash cells of where it is placed · room: ambles inside the chosen room" },
    { key: "leash", label: "Leash (cells)", type: "int", min: 0, max: NPC_MAX_LEASH, default: 3, help: "Tether: how far from its placed cell it may wander (0 = stays put). Also used when its room has no cells", enabledWhen: (o) => npcMovementOf(o) !== "stay" },
    { key: "room", label: "Room", type: "room", default: 0, help: "Room only: it never steps outside this room's cells", enabledWhen: (o) => npcMovementOf(o) === "room" },
    { key: "speed", label: "Moves every (turns)", type: "int", min: 1, max: 10, default: 2, help: "How often it may take a step (it often just stands)" },
    { key: "dialogue", label: "Dialogue", type: "dialogue", default: emptyDialogueFlow(), help: "What it says when talked to: Edit dialogue… opens the flow chart" },
    ...tintParams(),
    ...swayParams(true),
    { key: "notes", label: "Notes", type: "text", default: "" },
  ],
  loot: [
    displayParam("billboard"),
    rotateParam,
    { key: "type", label: "Type", type: "enum", options: LOOT_TYPES, default: "chest" },
    { key: "sprite", label: "Sprite (atlas name)", type: "sprite", default: "" },
    { key: "openedSprite", label: "Opened sprite", type: "sprite", default: "", help: "Shown once it's been looted (blank = placeholder)" },
    { key: "gold", label: "Gold (gp)", type: "dice", default: "3d6", help: "Rolled when opened, e.g. 3d6, 2d100+50, or 0 for none" },
    { key: "gems", label: "Gems", type: "dice", default: "0", help: "How many gems; each is worth 10–1000gp (OSE gem table)" },
    { key: "itemIds", label: "Items", type: "itemList", default: [], help: "Item definitions from the Items panel; each is a separate carried item" },
    { key: "items", label: "Extra items (text)", type: "text", default: "", help: "Free names; unknown names become tier 1, 1-slot treasure" },
    { key: "blocksMove", label: "Blocks movement", type: "bool", default: true, help: "Unticked: walk onto it (e.g. a pile of coins) and interact where you stand" },
    { key: "startsLocked", label: "Locked", type: "bool", default: false, help: "Won't open until a link unlocks it (activate / open / enable / toggle)" },
    ...tintParams(),
    { key: "notes", label: "Notes", type: "text", default: "" },
  ],
  item: [
    { key: "itemId", label: "Item", type: "item", default: "", help: "Catalogue item. Blank = a pile of coins" },
    { key: "gold", label: "Gold (gp)", type: "int", min: 1, max: 100000, default: 10, help: "Coins only: gp in the pile", enabledWhen: coinsOnly },
    { key: "sprite", label: "Sprite (atlas name)", type: "sprite", default: "", help: "Blank = the item's own sprite" },
    ...tintParams(),
    { key: "notes", label: "Notes", type: "text", default: "" },
  ],
};

/**
 * A death effect (`props.deathEffect`, see src/model/deathEffects.ts) has its own editor
 * (DeathEffectEditor), not a ParamSchema row; this is its help line in the Inspector.
 */
export const DEATH_EFFECT_HELP = "Plays when it is slain or destroyed; it still blocks its cell until it finishes";

export function paramsFor(kind: string, trapType?: string): ParamSchema[] {
  if (kind === "trap") return getTrapType(trapType)?.params ?? [];
  return OBJECT_PARAMS[kind as keyof typeof OBJECT_PARAMS] ?? [];
}

export function defaultProps(params: ParamSchema[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const p of params) out[p.key] = structuredClone(p.default);
  return out;
}

/** Destination value stored by "levelCell" params. */
export interface LevelCellValue {
  levelId: string;
  x: number;
  z: number;
}

/** How an object is drawn: its `display` prop, else its type's default (doors and player starts: billboard). */
export function displayOf(o: PlacedObject): Display {
  // The axe ignores any saved "display" (older saves could set one): it is always a billboard.
  // The tripwire likewise: a saved "display" (older saves defaulted it to floor) is ignored.
  if (o.kind === "trap" && (o.trapType === "axeBlade" || o.trapType === "tripwire")) return "billboard";
  // The illusory wall has no Display as: its editor marker lies on the floor (older saves' "display" is ignored).
  if (o.kind === "trap" && o.trapType === "illusoryWall") return "floor";
  // Logic gates have no Display as: their editor marker lies on the floor, like a timer's (never drawn in play).
  if (isGate(o)) return "floor";
  const v = o.props.display;
  if (typeof v === "string" && (DISPLAYS as readonly string[]).includes(v)) return v as Display;
  const d = paramsFor(o.kind, o.trapType).find((p) => p.key === "display")?.default;
  return typeof d === "string" ? (d as Display) : "billboard";
}

/**
 * Idle sway (section 8). `props.sway` with the type's default when absent — older saves predate
 * the prop, so it's optional: monsters default to swaying, decorations don't.
 */
export function swayEnabled(o: PlacedObject): boolean {
  if (o.kind === "decoration" && o.props.fixedFacing === true) return false;
  const v = o.props.sway;
  return typeof v === "boolean" ? v : o.kind === "monster" || o.kind === "npc";
}

/** `props.swayHops`, with the registry default (4) when absent or not a positive number. */
export function swayHopsOf(o: PlacedObject): number {
  const v = o.props.swayHops;
  return typeof v === "number" && v > 0 ? Math.floor(v) : 4;
}

export type ArtFacingOverride = "auto" | "left" | "right";

/** `props.artFacing`; anything else (including absent, for older saves) is "auto". */
export function artFacingOf(o: PlacedObject): ArtFacingOverride {
  const v = o.props.artFacing;
  return v === "left" || v === "right" ? v : "auto";
}

/** Can this placed object be tinted (setTint)? Everything but doors, logic gates and the illusory wall. */
export function tintable(o: Pick<PlacedObject, "kind" | "trapType">): boolean {
  return !(o.kind === "trap" && (o.trapType === "door" || o.trapType === "illusoryWall" || isGate(o)));
}
