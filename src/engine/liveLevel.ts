/**
 * Bridge from our editor document to a live atomic-core game + renderer.
 *
 * The document is the source of truth: we generate a throwaway BSP dungeon of
 * the right size, then overwrite its data textures from our cell layers (the
 * same restore-after-generate trick ac-dc-edit uses for imports) and rebuild
 * the renderer. Nothing is ever read back out of atomic-core.
 */
import * as THREE from "three";
import { buildColliderFlags, createDungeonRenderer, createGame, createVoxelFluidSurface, fluidLevel, registerBillboardEffect, spriteToUvRect, underwaterState, UNDERWATER_LENS, IS_BLOCKED, IS_LIGHT_PASSABLE, IS_WALKABLE } from "atomic-core";
import type { BspDungeonOutputs, CellLight, DoorRecord, DungeonOutputs, DungeonRenderer, FluidField, LayerHandle, LayerTarget, ObjectPlacement, SurfacePaintTarget, VoxelFluidSurfaceHandle, VoxelPour } from "atomic-core";
import type { Facing, GraphicsSettings, Level, PlacedObject } from "../model/types";
import { BLANK_SPRITE, FLIP_SUFFIX, swayTile, ITEM_BRUSHES, itemBrushesFor, rotatedSprite, spriteForItem, spriteForObject, TILE, TILE_VARIANT_PATTERN, type AtlasBundle, type SpriteRotation } from "./placeholderAtlas";
import type { FloorItem, ItemFound } from "../traps/simulate";
import { cleanItemLook } from "../model/items";
import { tossAt, TOSS_MS, TOSS_STAGGER_MS } from "../runtime/toss";
import { DEFAULT_BACKGROUND, PAL } from "../palette";
import { CELL_QUADS, KEEP_FACES, syncOuterWalls } from "./outerWalls";
import { pickCell } from "./pickCell";
import { createRain } from "./rain";
import { rainShown } from "../model/rain";
import { MAX_SKY_WALLS, SKY_CEIL } from "../model/sky";
import { buildSkyTexture, type SkyImages } from "./skyTexture";
import { DEFAULT_GRAPHICS, clampBumpAmount, clampCornerShading, tileLayers } from "../model/ops";
import { toAtomicRotation } from "../model/cellRotation";
import { capY, rockCapCells, topHeightAt, topStackAt } from "../model/cellTops";
import { type ArtFacingOverride, artFacingOf, slideAnchorOf, slotQuarterTurnsOf, spriteQuarterTurnsOf, spriteRotationOf, displayOf, isBladeTrap, isShrine, slideDirectionOf, swayEnabled, swayHopsOf } from "../traps/registry";
import { decalWall, effectiveDisplay, footprintCells } from "../traps/target";
import { blocksSightObject } from "../traps/furnitureSight";
import { illusionBlocks, illusionLook, illusionTexture, type IllusionLook } from "../traps/illusion";
import { ATTACK_TOTAL_MS, attackRushAt, LUNGE_DEFAULTS, lungeAt, rushPeak, screenRight, spriteFacing, swayAt, swayFlip } from "./idleSway";
import { createFreezableClock } from "./freezeClock";
import { resetFog } from "./fov";
import { slidesOut } from "../traps/bladeAnim";
import { isTripwire, LINE_PX_PER_CELL, tripwireDrawMode, tripwireDrawn, tripwireNear, tripwireStyle, wireSegment } from "./tripwire";
import type { ConcretePaletteCheck } from "./paletteCheck";
import { PIT_SINK_STEPS, sunkenPitCells } from "../model/pitFall";
import { cameraOffsetWorld, eyeFromOffset } from "../model/cameraOffset";
import { cameraFluidCell, clampUnderwater, UNDERWATER_MURK_CELLS, UNDERWATER_SWAY_PIXELS, underwaterLooks } from "../model/underwater";
import { isGate } from "../traps/gates";
import { PARTY_SPRITE_FLASH_MS, partySpriteTile, partySpriteVisible, type PartySpriteConfig, type PartySpriteState } from "../model/partySprite";
import { dissolveAmountAt, effectsOf, normaliseEffects, type SpriteEffect } from "../model/spriteEffects";
import { cleanTint, effectivePlateTint, mergeRuntimeTint, tintOf, type RuntimeTint, type Tint } from "../model/tint";
import { effectSeed, numberFadeEffect, registerRoguelikeEffects, setCoreDeathProgress, setNumberFadeAlpha, toCoreDeathEffect, toCoreEffects, type CoreBillboardEffect } from "./billboardEffects";
import { createStaggerQueue, FLOAT_RISE_CELLS, glyphSlots, layout, progressAt } from "./floatingText";
import { deathProgressAt, type DeathEffect } from "../model/deathEffects";
import { DEFAULT_FOAM_FADE_MS, FLUID_LEVELS_PER_STEP, type FluidLook, type FluidTypeDef } from "../model/fluids";
import { editorSea, sameFluid } from "./editorSea";
import { easeSea, lerpMasses, shownSea, toCoreVoxelLooks, type SeaSheet } from "./fluidLook";

export const TILE_SIZE = 3;
export const CEILING_HEIGHT = 3;
/** The ceiling height in cells (billboard offsets are in cells; CEILING_HEIGHT is in world units). */
export const CEILING_CELLS = CEILING_HEIGHT / TILE_SIZE;
/** One height step = TILE_SIZE * OFFSET_FACTOR world units. */
export const OFFSET_FACTOR = 1 / 6;
const STEP = TILE_SIZE * OFFSET_FACTOR;
/** The edit view's fog, in world units: too far away to show. */
const EDIT_FOG = { fogNear: 1000, fogFar: 2000 };
/** Matches atomic-core's default `moveAnimMs` (this repo doesn't override it): a glide's length. */
const GLIDE_MS = 130;
/** How long a sliding blade (the serrated disc) takes to glide from one frame's position to the next. */
export const SLIDE_MS = 300;

/** Deterministic small int from a string id (FNV-1a), for swayAt/lungeAt's `seed`. */
function hashId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export type GameInstance = ReturnType<typeof createGame>;

export type LiveMode = "edit" | "preview";

export interface LiveLevelOptions {
  container: HTMLElement;
  level: Level;
  atlas: AtlasBundle;
  /** The project's texture-stack table (Project.tiles). */
  tiles: string[][];
  mode: LiveMode;
  player?: { x: number; z: number; facing?: Facing };
  /** Preview only: draw hidden traps too. */
  showHidden?: boolean;
  /** Preview only: fog / light-band distances (Project.graphics). */
  graphics?: GraphicsSettings;
  /** Edit view's bump amount. Preview reads `graphics.bumpAmount`. */
  bumpAmount?: number;
  /** Preview only: the decoded images of the level's sky. Absent = the background colour shows. */
  sky?: SkyImages;
  /** Fixed drawing-buffer size; the host sizes the canvas with CSS. Default: follow the container. */
  renderSize?: { width: number; height: number };
  /** Drawing-buffer pixel ratio. Default: window.devicePixelRatio. */
  pixelRatio?: number;
  /** Render into this host-owned canvas (left in place on destroy) instead of creating one. */
  canvas?: HTMLCanvasElement;
  /**
   * Preview only: a click (or right-click) landed in the view. `cx`/`cz` is the cell hit (for a
   * billboard or door, the entity's own position, possibly fractional); `entityId` is its
   * placement id or door id, absent for floor, ceiling and walls.
   */
  onClick?: (info: { cx: number; cz: number; entityId?: string }, e: MouseEvent) => void;
  /**
   * Preview only: the eye is now below a flowing fluid's surface (its type id), or no longer (null).
   * Called on the first drawn frame with fluid and then on each change, whatever the view's strength.
   */
  onUnderwater?: (type: string | null) => void;
  /** Preview only: remembered door states by door id (a revisit, a rebuild or a checkpoint), applied over the level's. */
  doors?: DoorMemory;
  /**
   * Palette check (atomic-core's pass): final screen pixels off `palette` (within `tolerance`) draw
   * magenta. Editor overlays (cell markers, flat object markers) are drawn after it, unchecked.
   * Default: off.
   */
  paletteCheck?: ConcretePaletteCheck | null;
  /**
   * Preview only: the party sprite (authored on the player start). One camera-facing billboard at the
   * party's tweened position, drawn only when the graphics' camera offset pulls the eye far enough
   * from it (partySpriteVisible). Names the atlas lacks count as blank. Default: none.
   */
  partySprite?: PartySpriteConfig | null;
}

/** Placement id of the party sprite: a runtime-only placement, never in `level.objects`, never clickable. */
export const PARTY_SPRITE_ID = "party:sprite";

/**
 * The party sprite's cell and sub-cell offsets (cells, from the cell centre) for the camera's tweened
 * base position (world units, atomic-core's getCameraPosition: the party's moving cell centre).
 */
export function partyPose(cam: { x: number; z: number }, tileSize: number = TILE_SIZE): { x: number; z: number; offsetX: number; offsetZ: number } {
  const fx = cam.x / tileSize - 0.5;
  const fz = cam.z / tileSize - 0.5;
  const x = Math.round(fx);
  const z = Math.round(fz);
  return { x, z, offsetX: fx - x, offsetZ: fz - z };
}

/**
 * A hit flash `elapsed` ms after it began: true while the sprite is blanked (the first and last
 * third of PARTY_SPRITE_FLASH_MS), false in the middle third, null once it is over.
 */
export function partyFlashBlank(elapsed: number): boolean | null {
  if (!(elapsed >= 0) || elapsed >= PARTY_SPRITE_FLASH_MS) return null;
  return Math.floor(elapsed / (PARTY_SPRITE_FLASH_MS / 3)) !== 1;
}

/** The party sprite with only the names `has` knows: hurt / dead dropped when missing (blank), null when the normal one is. */
export function usablePartySprite(cfg: PartySpriteConfig | null | undefined, has: (name: string) => boolean): PartySpriteConfig | null {
  if (!cfg || typeof cfg.normal !== "string" || !cfg.normal || !has(cfg.normal)) return null;
  const ok = (n: unknown): n is string => typeof n === "string" && n !== "" && has(n);
  const effects = normaliseEffects(cfg.effects);
  const tint = cleanTint(cfg.tint, cfg.tintStrength);
  return { normal: cfg.normal, ...(tint ? { tint: tint.tint, tintStrength: tint.strength } : {}), ...(ok(cfg.hurt) ? { hurt: cfg.hurt } : {}), ...(ok(cfg.dead) ? { dead: cfg.dead } : {}), hurtThreshold: cfg.hurtThreshold, ...(effects.length ? { effects } : {}) };
}

/** A door's remembered state, by door id (see doorRecordsFor). */
export type DoorMemory = ReadonlyMap<string, { open: boolean; locked: boolean }>;

/** Placement id prefix for items lying on the floor (`item:<uid>`). */
export const ITEM_ID_PREFIX = "item:";

/**
 * Per-placement idle-sway state (section 8). One entry per swaying monster or sway-enabled
 * decoration, keyed by placement id, for as long as it's part of the current preview session.
 * `base` is the object's own authored offsetX/offsetZ, captured once: everything the sway loop,
 * the glide-facing hook and the attack lunge write is relative to it, never to each other.
 */
/** A sliding blade's glide: fractions of its full travel (`vec`) from `base`, its resting offsets. */
interface SlideEntry {
  from: number;
  to: number;
  start: number;
  /** Recessed offsets (x/z; y comes from restingOffsetY). */
  base: { x: number; z: number };
  vec: { x: number; y: number; z: number };
  /** Sprite to switch to once it's back in (slideObject's `thenTile`). */
  thenTile?: string;
}

interface SwayerEntry {
  /** Hash of the placement id: seeds swayAt/lungeAt so monsters don't shuffle in lockstep. */
  seed: number;
  /** false for a monster with `props.sway === false` (e.g. a statue); sway-tracked decorations are always on. */
  swayOn: boolean;
  hops: number;
  art: "left" | "right";
  /** The object's Art faces prop: anything but "auto" pins the sprite unmirrored (it never flips). */
  artOverride: ArtFacingOverride;
  base: { offsetX: number; offsetZ: number };
  /** Total ms the idle-sway clock has been frozen so far (while gliding or lunging), so resuming picks up mid-cycle. */
  frozen: number;
  /** Animation-clock timestamp a glide pause ends, or null when not gliding. */
  glideUntil: number | null;
  /** Facing to hold through the glide (screenRight dot product sign); null = leave facing as-is. */
  glideDir: 1 | -1 | null;
  /** Animation-clock timestamp the current lunge started, or null when not lunging. */
  lungeStart: number | null;
  /** Unit vector from the monster toward the player, captured when the lunge started. */
  lungeDir: { x: number; z: number };
  /** Animation-clock timestamp the current attack-sprite sequence started, or null. */
  attackStart: number | null;
  /** Peak rush distance (cells) of the current attack-sprite sequence. */
  attackPeak: number;
  /** Whether the billboard was mirrored when the attack began (restored when it ends). */
  attackFlipped: boolean;
  /** The placement this entry animates (live props: attackSprite, idle sprite), also for objects added mid-session. */
  obj: PlacedObject;
}

export interface LiveLevel {
  game: GameInstance;
  renderer: DungeonRenderer;
  /** Rewrite every cell (and its textures) from the level and rebuild geometry. */
  syncCells(level: Level, tiles: string[][]): void;
  syncObjects(level: Level): void;
  /**
   * Edit mode: "flat" (straight-down view) lays objects on the floor as decals,
   * since yaw-only billboards are edge-on from above; "upright" uses billboards.
   */
  setObjectStyle(style: "flat" | "upright", level: Level): void;
  /** Preview: move an object placement (pushed furniture); the renderer glides it there. */
  moveObject(id: string, x: number, z: number): boolean;
  /**
   * Preview: roll a dropped piece one cell on. Its blocked (and opaque) cell moves at once; its sprite
   * catches up cell by cell. False (nothing done) for an unknown or removed id, or in edit mode.
   */
  rollObject(id: string, x: number, z: number): boolean;
  /**
   * Preview: take an object out of play (a slain monster, furniture destroyed with no destroyed
   * sprite): hide it and free its cell for walking and sight, unless something else still blocks
   * it (a blocking illusory wall, another blocking object or a live monster).
   */
  removeObject(id: string): void;
  /**
   * Preview: does this object block its (live) cell? `false` frees the cell for walking and sight
   * unless something else still blocks it (a blocking illusory wall, another blocking
   * object or a live monster); `true` undoes an earlier `false` (it blocks again if its props as
   * built say it blocks). Used for destroyed furniture that stays drawn as debris. A piece the level
   * was built with as destroyed (props `destroyed: true`) can't be re-blocked: rebuild the level.
   */
  setObjectBlocking(id: string, blocks: boolean): void;
  /** Preview: move a cell-blocking object (a monster): it glides there and the blocked cell moves with it. */
  moveBlocker(id: string, from: { x: number; z: number }, x: number, z: number): boolean;
  /**
   * Preview: add a billboard object mid-session (it blocks its cell if its props say so). An id
   * taken out earlier with removeObject comes back: its old look and blocking override are dropped.
   */
  addObject(o: PlacedObject): void;
  /**
   * Preview: play a short lunge-and-back animation on a monster's billboard (section 8), for one
   * attack swing, hit or miss. A "pardon the interruption": idle sway for that placement is
   * suspended while it plays and resumes mid-cycle afterwards, not reset. A no-op for an id that
   * isn't a currently-tracked monster/decoration placement (not swaying, hidden, in edit mode).
   * A monster with a resolvable `attackSprite` prop plays a 400 ms sequence instead (attack frame,
   * rush toward the party and back, hold, then its idle look again), all on the freezable animation clock.
   * Returns the attack sprite it played, or null when it played the small lunge (or did nothing).
   * `toward` (a cell): lunge and rush at that cell's centre instead of the party (a monster smashing furniture).
   * `still`: show the attack frame where it stands (a shot, a spell); without an attack sprite nothing moves.
   */
  lungeAttack(id: string, toward?: { x: number; z: number }, opts?: { still?: boolean }): string | null;
  /**
   * Preview: lay items on the floor at their sub-cell positions. With `tossFrom` (continuous cell
   * units, like FloorItem x/z) they arc out from there to where they land, one after another.
   */
  addItems(items: readonly FloorItem[], opts?: { tossFrom?: { x: number; z: number } }): void;
  /** Preview: take items off the floor by uid. */
  removeItems(uids: readonly string[]): void;
  /**
   * Preview: redraw an object with another atlas sprite (e.g. a looted chest). `null` is "no sprite":
   * the object stays (it still moves and works) but draws nothing until a later call gives it a tile.
   */
  setObjectSprite(id: string, tile: string | null): void;
  /**
   * Preview: draw a `hidden: true` object from now on (a blade trap that has swung). Survives
   * syncObjects(); a new live level starts with nothing revealed, so callers re-apply it.
   */
  revealObject(id: string): void;
  /**
   * Preview: stop drawing a snapped tripwire (its sprites or its line), or draw it again (`false`).
   * Only the drawing changes: the tripwire stays in the level. A new live level starts with nothing
   * snapped, so callers re-apply it. Other objects are ignored.
   */
  setSnapped(id: string, snapped: boolean): void;
  /**
   * Preview: tell the level which cell the party is in. A tripwire (sprite or line) is drawn only
   * while the party is in or orthogonally next to a cell it covers; this redraws them when that
   * changes. Call it after every move, teleport, arrival and restore (not turns). Edit mode: no-op.
   */
  setPartyCell(x: number, z: number): void;
  /**
   * Preview: glide a sliding blade (the serrated disc) to `out` (0 recessed, 1 fully out), from
   * wherever it is now, over SLIDE_MS. Fully out is where it was placed; recessed is one travel
   * (slideVector) back inside its wall, floor or ceiling. Sliding to 0 with `thenTile` switches to
   * that sprite once it's back in (so it doesn't vanish mid-retract).
   */
  slideObject(id: string, out: number, thenTile?: string): void;
  /**
   * Preview: start (`on`) or stop a blade's spin, a continuous real-time animation that cycles the
   * sprite through its baked quarter-turn copies (a sprite without them just stays still). Stopping
   * restores the sprite it spun from. Set the sprite first, then start the spin.
   */
  spinObject(id: string, on: boolean): void;
  /**
   * Preview: show an illusory wall's look on a cell and rebuild: "wall" (solid, blocked per Blocks
   * movement), "barrier" (see-through, blocked: IS_BLOCKED | IS_LIGHT_PASSABLE) or "open".
   */
  setIllusion(x: number, z: number, look: IllusionLook, level: Level, occupant?: "monster" | "party"): void;
  /** Edit mode: grid cell under a client-space pointer position. */
  pick(clientX: number, clientY: number, level: Level): { x: number; z: number } | null;
  /**
   * Play mode: click at client (page) coordinates as if the player had, by dispatching a synthetic
   * `click` on the renderer canvas (for hosts with an overlay canvas). Runs `onClick` synchronously.
   * Does nothing outside the canvas, or when the level was built without `onClick`.
   */
  dispatchClick(clientX: number, clientY: number): void;
  /**
   * Play mode: what is under client (page) coordinates, found by dispatching a synthetic non-bubbling
   * `contextmenu` on the renderer canvas, which the click callback records instead of clicking. Read-only.
   * Null for a miss, outside the canvas, re-entered, or when the level was built without `onClick`.
   */
  dispatchHover(clientX: number, clientY: number): { cx: number; cz: number; entityId?: string } | null;
  /** Edit mode: in-world coloured cell markers (brush ghost, selection, room tint). */
  /** Colour cells' floors, replacing the layer `name`. `behind`: walls and sprites in front of a cell hide it. */
  setOverlay(name: string, cells: { x: number; z: number; color: string; opacity?: number }[], level: Level, behind?: boolean): void;
  /**
   * Preview: freeze (true) or unfreeze the visual-only animations (idle sway, attack lunges, glide
   * facing, item tosses); they pick up where they stopped. Also asks the renderer to pause, when
   * the atomic-core release has `setPaused` (until then its own particles keep drifting).
   */
  setFrozen(on: boolean): void;
  /** Turn the palette check on (palette and tolerance) or off (`null`); see LiveLevelOptions.paletteCheck. */
  setPaletteCheck(check: ConcretePaletteCheck | null): void;
  /**
   * Edit mode: show (true) or hide the open cells' top caps (the viewport's Tops toggle). Solid
   * cells always show theirs. A no-op in the preview. The renderer keeps it across rebuilds.
   */
  setTopsVisible(open: boolean): void;
  /**
   * Preview: draw (true) or hide every top cap, solid and open (Graphics "Draw tops in play", or the
   * runtime's setTopsVisible). A no-op in the edit view. The renderer keeps it across rebuilds.
   */
  setTopsDrawn(on: boolean): void;
  /** Preview: rain on, off, or as the level says (`null`); the runtime's setRain. A no-op in the edit view. */
  setRainDrawn(on: boolean | null): void;
  /** Bump amount for the texture pack's height maps, 0..2; the renderer clamps. Both modes. */
  setBumpAmount(amount: number): void;
  /** Preview: corner shading strength 0..1 (Graphics "AO"). A no-op in the edit view. */
  setCornerShading(amount: number): void;
  /** Preview: mipmaps on solid surfaces (Graphics "Mipmaps"). A no-op in the edit view. */
  setMipmaps(on: boolean): void;
  /** Preview: first-person pitch in degrees, positive = down. A no-op in the edit view. */
  setCameraPitch(degrees: number): void;
  /** Play mode: a right click at client coordinates, as a synthetic contextmenu on the canvas. Does nothing outside the canvas or without onClick. */
  dispatchRightClick(clientX: number, clientY: number): void;
  /** Preview: the underwater view's strength 0..1 (0 = off) and whether it sways. A no-op in the edit view. */
  setUnderwaterView(strength: number, sway: boolean): void;
  /** Preview: the lights shining now, over the level's ambient light. Replaces the last list; pushed or switched lights need a new call. A no-op in the edit view. */
  setLights(lights: readonly CellLight[]): void;
  /**
   * Preview: the party sprite's look (see LiveLevelOptions.partySprite). `before`: the look just
   * before death, which a dead party without a dead sprite keeps (default: the last non-dead look
   * set here). A no-op without a party sprite.
   */
  setPartyLook(state: PartySpriteState, before?: Exclude<PartySpriteState, "dead">): void;
  /**
   * Preview: blink the party sprite (a hit): blank, shown, blank over PARTY_SPRITE_FLASH_MS on the
   * freezable animation clock, then its look again. A no-op while it isn't drawn (no sprite, or
   * hidden by the camera offset).
   */
  flashParty(): void;
  /**
   * Replace a billboard's effect stack (`props.effects`) for a placement id: an object id (every
   * `#cell` copy of a tripwire), `item:<uid>` for a floor item, or PARTY_SPRITE_ID. `null` puts the
   * authored stack back. Kept across this level's rebuilds (tile swaps, re-adds, tripwire redraws);
   * a floor item's entry is dropped when it is picked up (removeItems).
   */
  setObjectEffects(id: string, stack: readonly SpriteEffect[] | null): void;
  /**
   * Set a tint for a placement id (the same ids as setObjectEffects): a billboard's, or a surface
   * decal's (an object id; the decal layers are redrawn). A tint overrides
   * the authored one (white or strength 0 un-tints it); `null` puts the authored tint back. Kept
   * across this level's rebuilds like effect stacks; a floor item's entry is dropped when it is picked up.
   */
  setObjectTint(id: string, tint: RuntimeTint | null): void;
  /**
   * Preview: a pressure plate's state tint (its up or pressed tint, from the session). It sits between
   * the authored tint and the runtime `setObjectTint`: runtime > state > authored. A plate builds on its
   * up tint; null means "no state colour" and shows the authored tint. Kept across rebuilds.
   */
  setObjectStateTint(id: string, tint: Tint | null): void;
  /**
   * Preview: play a slain monster's death effect (section 5, Death effects) on its billboard, on the
   * freezable animation clock. The entry goes on after its effect stack (and stays last when the
   * stack changes); its idle sway stops (a lunge under way finishes); clicks and hover go through
   * it; it keeps blocking its cell. At the end it is taken out of play (removeObject) and `onDone`
   * runs once. No placement (already removed), or edit mode: removed and `onDone` at once.
   * `opts.keep` (destroyed furniture): never removed here, at the end or at once; the effect comes
   * off and `onDone` draws the debris or removes the object.
   */
  playDeath(id: string, effect: DeathEffect, onDone: () => void, opts?: { keep?: boolean }): void;
  /** Preview: stop a death effect without removing the object or calling its `onDone`. */
  cancelDeath(id: string): void;
  /**
   * Preview: play a death effect on the party sprite, which shows the dead look first (a running hit
   * flash is dropped; setPartyLook is ignored while it plays). At the end the sprite stays hidden
   * (blank) and `onDone` runs once. Returns false at once, with no `onDone`, when no party sprite is
   * drawn (none authored, or hidden by the camera offset): the caller treats it as no effect.
   */
  playPartyDeath(effect: DeathEffect, onDone: () => void): boolean;
  /** Preview: stop the party's death effect without `onDone` and show the party look again (setPartyLook works again). */
  cancelPartyDeath(): void;
  /** Preview: draw the party sprite hidden (a rebuilt level while the party stays dead) until cancelPartyDeath. A no-op without a drawn party sprite. */
  hidePartySprite(): void;
  /**
   * Preview: float `text` (glyph sprites tinted `colour`, "#rrggbb") up from above the placement `id`
   * (an object id, `item:<uid>` or PARTY_SPRITE_ID), rising and fading on the freezable animation
   * clock; a second number on the same target starts a little after the first. The number is
   * click-through and only drawn, never part of the level. It follows its placement, and keeps its
   * last position when that is removed. Returns false, drawing nothing, when there is no placement
   * (the hidden party sprite, an unknown or removed id, edit mode) or no drawable character.
   */
  showFloatingText(id: string, text: string, colour: string): boolean;
  /**
   * Preview: draw a fluid field (the session's fluid world: water, sand...) as atomic-core's
   * voxel fluid surface: whole levels (FLUID_LEVELS_PER_STEP per floor step), flat tops with sharp
   * cliffs, top textures by level band cycling their flow frames, the shade colour mixed in, opaque,
   * lit like the shaded floor. Each call eases the drawn masses from what is shown now to the
   * field's over `easeMs`, so the columns tick up level by level; the easing and the flow frames run
   * on the freezable animation clock, so pausing freezes both. A newly wet cell rises from 0. `types` are the effective fluid
   * types (core id = index + 1) and `looks` the level's overrides. `solidChanged` (or a new field
   * object) rebuilds the surface mesh. `pours`: streams from Water sources (atomic-core setPours;
   * absent or null = none, so a stream drawn before fades). `sea`: the sea's surface (in levels) and the
   * cells it covers (null = none), eased as one flat sheet instead of cell by cell. Edit mode ignores it.
   */
  setFluid(field: FluidField, opts: { types: readonly FluidTypeDef[]; looks?: Record<string, Partial<FluidLook>>; solidChanged?: boolean; easeMs?: number; falls?: ArrayLike<number> | null; pours?: readonly VoxelPour[] | null; sea?: SeaSheet | null }): void;
  /**
   * Edit mode: draw the water and the sea `level` starts with (editorSea; none = nothing drawn) as setFluid's surface,
   * with its band frames animated, in the straight-down and the tilted view. Call it after any edit:
   * the surface is only rebuilt when it would look different. The preview ignores it (see setFluid).
   */
  syncSea(level: Level, types: readonly FluidTypeDef[]): void;
  destroy(): void;
}

/**
 * First-person renderer options from the project's graphics settings: palette
 * lighting (cells → world units; bands derive from fogNear/fogFar, occlusion
 * keeps light from leaking through walls) and the camera's downward pitch.
 * Shared by the preview and the game export.
 */
export function firstPersonView(g: GraphicsSettings = DEFAULT_GRAPHICS, itemBrushes: Record<string, string[]> = ITEM_BRUSHES, background: string = DEFAULT_BACKGROUND) {
  const near = Math.max(0, g.fogNear);
  const pitch = g.cameraPitch ?? DEFAULT_GRAPHICS.cameraPitch;
  const wallDistanceOffset = g.wallLightOffset ?? DEFAULT_GRAPHICS.wallLightOffset;
  return {
    cameraPitch: (-pitch * Math.PI) / 180,
    // World units in the camera's frame (x right, y up, z back); clamped here so a host override or a hand-edited file is safe.
    firstPersonOffset: cameraOffsetWorld({ x: g.cameraOffsetX, y: g.cameraOffsetY, z: g.cameraOffsetZ }, TILE_SIZE),
    cameraMotion: g.cameraMotion ?? DEFAULT_GRAPHICS.cameraMotion,
    cameraMoveMs: g.cameraMoveMs ?? DEFAULT_GRAPHICS.cameraMoveMs,
    cameraTurnMs: g.cameraTurnMs ?? DEFAULT_GRAPHICS.cameraTurnMs,
    lightingMode: "shaded" as const,
    fogNear: near * TILE_SIZE,
    fogFar: Math.max(near, g.fogFar) * TILE_SIZE,
    fogColor: background,
    // Tiles band by name (tiles/light<n>/…); the item sheet's band copies don't follow that pattern,
    // so they come as explicit brushes (floor items darken with distance too).
    paletteBands: { variantPattern: TILE_VARIANT_PATTERN, brushes: itemBrushes, occlusion: true, wallDistanceOffset },
  };
}

export const facingToYaw = (f: Facing = 0) => (-f * Math.PI) / 2;

/** Atomic-core yaw (radians) → nearest Facing. */
export function yawToFacing(yaw: number): Facing {
  const q = Math.round(-yaw / (Math.PI / 2));
  return (((q % 4) + 4) % 4) as Facing;
}

const clampByte = (v: number, lo: number) => Math.max(lo, Math.min(255, v));

/** Overwrite an atomic-core dungeon's data textures from our cell layers. */
export function writeLevelToOutputs(outputs: DungeonOutputs, level: Level): void {
  const { solid, roomId, floorH, ceilH } = level.cells;
  const n = level.width * level.height;
  const t = outputs.textures;
  const solidMask = new Uint8Array(n);
  for (let i = 0; i < n; i++) solidMask[i] = solid[i] ? 255 : 0;

  const data = (tex: THREE.DataTexture | undefined) => tex?.image.data as Uint8Array | undefined;
  const sd = data(t.solid)!;
  sd.set(solidMask);
  data(t.colliderFlags)!.set(buildColliderFlags(solidMask));
  const rd = data(t.regionId)!;
  const fd = data(t.floorHeightOffset);
  const cd = data(t.ceilingHeightOffset);
  const ft = data(t.floorType);
  const ct = data(t.ceilingType);
  const wt = data(t.wallType);
  const sp = data(t.skyPanelCount);
  const skyWalls = level.skyWalls ?? 0;
  const ov = [data(t.overlays), data(t.wallOverlays), data(t.ceilingOverlays)];
  for (let i = 0; i < n; i++) {
    const open = !solid[i];
    rd[i] = open ? roomId[i] : 0;
    // Floor 0 would be a pit, which isn't authored, so clamp to 1. Ceiling 0 is open sky: only SKY_CEIL gives it.
    if (fd) fd[i] = open ? clampByte(128 + floorH[i], 1) : 128;
    if (cd) cd[i] = !open ? 128 : ceilH[i] === SKY_CEIL ? 0 : clampByte(128 + ceilH[i], 1);
    // Extra wall rows around open sky (Level.skyWalls). A sky cell draws them on every side that isn't
    // sky, from the ceiling line up. A roofed cell with a lowered ceiling draws its own toward the sky
    // too, which closes the gap between that ceiling and the line; elsewhere they would only repeat the
    // sky cell's.
    if (sp) sp[i] = open && (ceilH[i] === SKY_CEIL || ceilH[i] > 0) ? skyWalls : 0;
    if (ft) ft[i] = open ? 1 : 0;
    if (ct) ct[i] = open ? 1 : 0;
    if (wt) wt[i] = open ? 0 : 1;
  }
  for (const o of ov) o?.fill(0);
  const bsp = outputs as BspDungeonOutputs;
  if (bsp.fullRegionIds) bsp.fullRegionIds.set(rd.subarray(0, bsp.fullRegionIds.length));
  replaceRooms(bsp, level);
  for (const tex of Object.values(t)) if (tex) tex.needsUpdate = true;
}

/**
 * Per-cell texture overrides as atomic-core surface paint ("x,z" → layers).
 * Each stack's tiles overlay the default wall/floor/ceiling tile in order
 * (bottom first); opaque pixels cover what's beneath, and all go through the
 * same light-level variant lookup. Names missing from the atlas are skipped,
 * so a removed texture falls back to whatever is under it. The level's own
 * default texture (Level.defaultTextures) sits under every stack, and alone
 * for unpainted cells, unless it's unset, missing from the atlas, or the same
 * as the pack's role (then it adds nothing).
 *
 * The same stacks drive the skirts: an open cell's ceiling stack is also its `ceilSkirtBase`
 * (the ceiling skirts of the steps it owns), and its wall stack is `wall` (the wall skirts above
 * short wall faces beside it). Floor skirts already follow the floor paint. Relies on atomic-core
 * 1.0.20 wiring: the ceiling-edge mesh reads slot 0 of the base override and overlays the rest in
 * order, like the ceiling face.
 *
 * Sky walls (Level.skyWalls): atomic-core draws them with the cell's `skyPanels` as the base texture
 * and its `wall` paint over it, so a sky cell and its open neighbours get the wall stack of the
 * walls beside them in both (see skyWallPaint).
 *
 * `opts.illusions` (the preview and the game export): each illusory wall's cell also gets its wall
 * texture (illusionTexture: its Sprite, else the level default) as wall paint, next to its
 * floor/ceiling paint (replacing the open cell's default-wall layer). It only shows while the wall
 * is drawn solid, so a look change needs no repaint. The edit view leaves it out.
 *
 * Cell rotation (the floorRot / wallRot / ceilRot layers, clockwise) becomes atomic-core's
 * `floorRotation` / `ceilRotation` on open cells and `wallRotation` on solid cells, in its
 * counter-clockwise steps (toAtomicRotation; needs atomic-core 1.0.21). Zero turns add no key, and
 * a cell whose only paint is a turn still gets an entry. Open cells never get `wallRotation`: their
 * wall stack only feeds skirts, which stay upright, so an illusory wall stays unturned too.
 *
 * Cell tops (the topTile / topRot layers): every cell, solid or open, whose top resolves (cell →
 * level default → pack role, topStackAt) to a stack gets it as `top` paint, with `topRotation`.
 * atomic-core draws a cap only where `top` is present (this editor never passes the renderer's own
 * `topTile` default), so a cell that resolves to None gets no `top` and no cap. The pack role is
 * `atlas.topTile`; without an atlas (tests) it is `opts.packTop`. Rock that was given a height (the
 * topH layer) also gets `topHeight`, with or without a top texture.
 */
export function surfacePaintFor(level: Level, tiles: string[][], atlas?: AtlasBundle, opts: { illusions?: boolean; packTop?: string } = {}): Map<string, SurfacePaintTarget> {
  const { solid, floorTile, wallTile, ceilTile, floorRot, wallRot, ceilRot, topRot } = level.cells;
  const packTop = atlas ? atlas.topTile : opts.packTop;
  const exists = atlas ? (n: string) => !!atlas.packed.getByName(n) : undefined;
  const out = new Map<string, SurfacePaintTarget>();
  const defaults = level.defaultTextures;
  const name = (v: number, key: "wallTile" | "floorTile" | "ceilTile") => {
    const stack = (tileLayers(tiles, v) ?? []).filter((n) => !atlas || atlas.packed.getByName(n));
    const d = defaults?.[key];
    const useDefault = typeof d === "string" && d !== "" && (!atlas || atlas.packed.getByName(d)) && !(stack.length === 0 && atlas && d === atlas[key]);
    // The renderer reads at most 4 layers per surface; the level default is the one to lose.
    const names = (useDefault ? [d, ...stack] : stack).slice(-4);
    return names.length ? names : undefined;
  };
  for (let i = 0; i < level.width * level.height; i++) {
    let paint: SurfacePaintTarget;
    const top = topStackAt(level, tiles, i, packTop, exists) ?? undefined;
    const topRotation = top ? toAtomicRotation(topRot?.[i] ?? 0) : 0;
    const topHeight = topHeightAt(level, i);
    if (solid[i]) paint = { wall: name(wallTile[i], "wallTile"), wallRotation: toAtomicRotation(wallRot[i]), top, topRotation };
    else {
      const ceilStack = name(ceilTile[i], "ceilTile");
      paint = {
        floor: name(floorTile[i], "floorTile"),
        ceil: ceilStack,
        wall: name(wallTile[i], "wallTile"),
        ceilSkirtBase: ceilStack,
        floorRotation: toAtomicRotation(floorRot[i]),
        ceilRotation: toAtomicRotation(ceilRot[i]),
        top,
        topRotation,
        ...(level.skyWalls ? skyWallPaint(level, i, (v) => name(v, "wallTile")) : {}),
      };
    }
    // Drops empty stacks and zero turns (atomic-core treats a turn key set to undefined as a change it doesn't redraw).
    const entries = Object.entries(paint).filter(([, v]) => v);
    // A height of 0 is the base ceiling, not "none".
    if (topHeight !== null) entries.push(["topHeight", topHeight]);
    if (!entries.length) continue;
    const x = i % level.width;
    out.set(`${x},${(i - x) / level.width}`, Object.fromEntries(entries));
  }
  if (opts.illusions) {
    const seen = new Set<string>();
    for (const o of level.objects) {
      if (!isIllusoryWall(o) || !inside(level, o.x, o.z) || solid[o.z * level.width + o.x]) continue;
      const key = `${o.x},${o.z}`;
      const cur = out.get(key);
      if (seen.has(key)) continue; // two walls on one cell: the first one's texture
      const tex = illusionTexture(o, level, atlas);
      // The renderer reads at most 4 layers: the single texture is enough.
      if (tex) {
        seen.add(key);
        out.set(key, { ...cur, wall: [tex] });
      }
    }
  }
  return out;
}

/**
 * The paint of an open cell's extra sky wall rows, or nothing when the cell neither is nor touches
 * open sky: the cell's own wall stack when it has one, else that of the first rock beside it with a
 * wall texture (N, E, S, W), else the level's default. With none of those, atomic-core uses the
 * pack's wall. `stackOf` gives a wallTile value's layers, bottom first, level default included.
 */
function skyWallPaint(level: Level, i: number, stackOf: (v: number) => string[] | undefined): Pick<SurfacePaintTarget, "skyPanels" | "wall"> {
  const { solid, ceilH, wallTile } = level.cells;
  const x = i % level.width, z = (i - x) / level.width;
  const beside = [[0, -1], [1, 0], [0, 1], [-1, 0]].map(([dx, dz]) => ({ x: x + dx, z: z + dz })).filter((c) => inside(level, c.x, c.z)).map((c) => c.z * level.width + c.x);
  if (![i, ...beside].some((j) => !solid[j] && ceilH[j] === SKY_CEIL)) return {};
  const from = [i, ...beside.filter((j) => solid[j])].find((j) => wallTile[j] > 0) ?? i;
  const wall = stackOf(wallTile[from]);
  return wall ? { wall, skyPanels: Array<string>(MAX_SKY_WALLS).fill(wall[0]) } : {};
}

const sameLayers = (a: readonly (string | null)[] = [], b: readonly (string | null)[] = []) => a.length === b.length && a.every((n, i) => n === b[i]);

/** Do two cells carry the same surface paint (floor, wall, ceiling, ceiling-skirt base, sky walls and top, and the four turns; absent turn = 0)? */
export function samePaint(a: SurfacePaintTarget, b: SurfacePaintTarget): boolean {
  return (
    sameLayers(a.floor, b.floor) &&
    sameLayers(a.wall, b.wall) &&
    sameLayers(a.ceil, b.ceil) &&
    sameLayers(a.ceilSkirtBase, b.ceilSkirtBase) &&
    sameLayers(a.top, b.top) &&
    sameLayers(a.skyPanels, b.skyPanels) &&
    (a.topRotation ?? 0) === (b.topRotation ?? 0) &&
    (a.topHeight ?? null) === (b.topHeight ?? null) &&
    (a.floorRotation ?? 0) === (b.floorRotation ?? 0) &&
    (a.wallRotation ?? 0) === (b.wallRotation ?? 0) &&
    (a.ceilRotation ?? 0) === (b.ceilRotation ?? 0)
  );
}

/** Bring the game's paint map in line with `want`, touching only changed cells. */
function applySurfacePaint(game: GameInstance, want: Map<string, SurfacePaintTarget>): void {
  const d = game.dungeon;
  for (const key of [...d.paintMap.keys()]) {
    if (want.has(key)) continue;
    const [x, z] = key.split(",").map(Number);
    d.unpaint(x, z);
  }
  for (const [key, p] of want) {
    const cur = d.paintMap.get(key);
    if (cur && samePaint(cur, p)) continue;
    const [x, z] = key.split(",").map(Number);
    if (cur) d.unpaint(x, z); // paint() merges, so clear stale surfaces first
    d.paint(x, z, p);
  }
}

/** Is this an illusory wall? */
const isIllusoryWall = (o: Level["objects"][number]): boolean => o.kind === "trap" && o.trapType === "illusoryWall";

/**
 * What an illusion's look does to its cell's movement, before other occupants: a blocking solid
 * wall is opaque, a see-through barrier blocks like furniture (light passes), anything else adds
 * nothing. With the party on the cell neither blocks yet (the party is never walled in; the session
 * blocks it once the party leaves).
 */
function illusionCellBlock(look: IllusionLook, blocks: boolean, occupant?: "monster" | "party"): CellBlock {
  if (occupant === "party") return "open";
  return look === "wall" && blocks ? "opaque" : look === "barrier" ? "object" : "open";
}

/**
 * Show an illusory wall's look on its cell (see traps/illusion): "wall" renders the open cell solid,
 * blocked when the wall blocks movement and walkable otherwise; "barrier" draws nothing but blocks
 * (IS_BLOCKED | IS_LIGHT_PASSABLE: sight and light pass); "open" is open floor. Blocking furniture or
 * loot on the cell, or a live monster on it, still blocks; with the party on the cell the illusion
 * itself does not block yet. `level` should carry live positions. Caller rebuilds.
 */
export function setIllusion(outputs: DungeonOutputs, level: Level, x: number, z: number, look: IllusionLook, occupant?: "monster" | "party"): void {
  if (x < 0 || z < 0 || x >= level.width || z >= level.height) return;
  const i = z * level.width + x;
  if (level.cells.solid[i]) return; // real rock, not an illusion
  const here = level.objects.filter((o) => o.x === x && o.z === z);
  const own = illusionCellBlock(look, here.some((o) => isIllusoryWall(o) && illusionBlocks(o)), occupant);
  // A live monster keeps its cell blocked, as does blocking furniture or loot (light passes, as applyPreviewRules sets it).
  const moveBlock: CellBlock = own === "opaque" ? "opaque"
    : own === "object" || occupant === "monster" || here.some((o) => o.kind !== "monster" && blocksCell(o)) ? "object" : "open";
  // Vision-blocking furniture on the cell takes the light away (the party's own cell stays open).
  const block = occupant === "party" ? moveBlock : withSight(moveBlock, here.some(blocksSightObject));
  (outputs.textures.solid.image.data as Uint8Array)[i] = look === "wall" ? 255 : 0;
  (outputs.textures.colliderFlags.image.data as Uint8Array)[i] = flagsOf(block);
  outputs.textures.solid.needsUpdate = true;
  outputs.textures.colliderFlags.needsUpdate = true;
}

/** Does this object block its cell in the preview (furniture and loot unless walk-over or destroyed, monsters and NPCs)? Sight is separate: see blocksSightObject. */
function blocksCell(o: Level["objects"][number]): boolean {
  if (o.props.destroyed === true) return false;
  return ((o.kind === "decoration" || o.kind === "loot") && o.props.blocksMove !== false) || o.kind === "monster" || o.kind === "npc";
}

/** An illusory wall on open floor: its look from its props (see illusionLook); undefined for anything else. */
function shownIllusionLook(o: Level["objects"][number], level: Level, i: number): IllusionLook | undefined {
  return isIllusoryWall(o) && !level.cells.solid[i] ? illusionLook(o) : undefined;
}

/**
 * What keeps an open cell blocked: nothing, a blocking object (furniture, loot, a monster: light still
 * passes, as applyPreviewRules sets it), a blocking illusory wall (opaque) or vision-blocking
 * furniture that doesn't block movement ("sight": walkable, but sight and light stop there).
 */
export type CellBlock = "open" | "object" | "opaque" | "sight";

/** The collider flags of a cell blocked this way. */
const flagsOf = (block: CellBlock): number =>
  block === "opaque" ? IS_BLOCKED : block === "object" ? IS_BLOCKED | IS_LIGHT_PASSABLE : block === "sight" ? IS_WALKABLE : IS_WALKABLE | IS_LIGHT_PASSABLE;

/** A cell's block once vision-blocking furniture stands on it: blocked and opaque when it was blocked at all, else walkable but opaque. */
const withSight = (block: CellBlock, sight: boolean): CellBlock => (!sight ? block : block === "open" ? "sight" : "opaque");

/**
 * Set an open cell's collider flags from what blocks it (`CellBlock`): open floor
 * (IS_WALKABLE | IS_LIGHT_PASSABLE), blocked by an object (IS_BLOCKED | IS_LIGHT_PASSABLE, as
 * applyPreviewRules and moveBlocker leave it) or opaque (IS_BLOCKED). Real rock is left alone.
 */
export function setCellBlocked(outputs: DungeonOutputs, level: Level, x: number, z: number, block: CellBlock): void {
  if (x < 0 || z < 0 || x >= level.width || z >= level.height) return;
  const i = z * level.width + x;
  if (level.cells.solid[i]) return;
  (outputs.textures.colliderFlags.image.data as Uint8Array)[i] = flagsOf(block);
  outputs.textures.colliderFlags.needsUpdate = true;
}

/**
 * Draw these open cells' floors PIT_SINK_STEPS lower than authored (the sunken floor of a visible
 * pit, see sunkenPitCells): atomic-core's first-person camera eases to the floor height of the
 * party's cell, so it dips into the pit. Purely visual; the caller rebuilds the renderer.
 */
export function sinkPitFloors(outputs: DungeonOutputs, level: Level, cells: readonly { x: number; z: number }[]): void {
  const fd = outputs.textures.floorHeightOffset?.image.data as Uint8Array | undefined;
  if (!fd || !cells.length) return;
  for (const c of cells) {
    if (c.x < 0 || c.z < 0 || c.x >= level.width || c.z >= level.height) continue;
    const i = c.z * level.width + c.x;
    if (level.cells.solid[i]) continue;
    fd[i] = clampByte(128 + level.cells.floorH[i] - PIT_SINK_STEPS, 1);
  }
  outputs.textures.floorHeightOffset!.needsUpdate = true;
}

/**
 * Gameplay-only cell tweaks for the preview: blocking furniture/monsters can't be walked through,
 * and illusory walls show their look (from their props, see illusionLook): a wall renders solid
 * (blocked when it blocks movement), a see-through barrier blocks but lets light and sight through,
 * and open floor is left alone.
 */
export function applyPreviewRules(outputs: DungeonOutputs, level: Level): void {
  const solid = outputs.textures.solid.image.data as Uint8Array;
  const flags = outputs.textures.colliderFlags.image.data as Uint8Array;
  for (const o of level.objects) {
    if (o.x < 0 || o.z < 0 || o.x >= level.width || o.z >= level.height) continue;
    const i = o.z * level.width + o.x;
    if (blocksCell(o)) {
      flags[i] = (flags[i] & ~IS_WALKABLE) | IS_BLOCKED;
    } else {
      const look = shownIllusionLook(o, level, i);
      if (look === "wall") {
        solid[i] = 255;
        // Opaque whatever came first: blocking furniture earlier in the list leaves IS_LIGHT_PASSABLE set.
        if (illusionBlocks(o)) flags[i] = IS_BLOCKED;
        else if (!(flags[i] & IS_BLOCKED)) flags[i] = IS_WALKABLE | IS_LIGHT_PASSABLE;
      } else if (look === "barrier" && !(flags[i] & IS_BLOCKED)) flags[i] = IS_BLOCKED | IS_LIGHT_PASSABLE;
    }
  }
  // Vision-blocking furniture last, so no illusion above hands light back: opaque, walkable unless it also blocks movement.
  for (const o of level.objects) {
    if (!blocksSightObject(o) || o.x < 0 || o.z < 0 || o.x >= level.width || o.z >= level.height) continue;
    const i = o.z * level.width + o.x;
    if (!level.cells.solid[i]) flags[i] &= ~IS_LIGHT_PASSABLE;
  }
  outputs.textures.solid.needsUpdate = true;
  outputs.textures.colliderFlags.needsUpdate = true;
}

type RoomMap = BspDungeonOutputs["rooms"];
type RoomEntry = RoomMap extends Map<number, infer R> ? R : never;

/** Swap the generated BSP room table for one derived from our painted room ids. */
function replaceRooms(bsp: BspDungeonOutputs, level: Level): void {
  if (!(bsp.rooms instanceof Map)) return;
  const bounds = new Map<number, { x0: number; z0: number; x1: number; z1: number }>();
  const { roomId, solid } = level.cells;
  for (let i = 0; i < roomId.length; i++) {
    const id = roomId[i];
    if (!id || solid[i]) continue;
    const x = i % level.width, z = (i - x) / level.width;
    const b = bounds.get(id);
    if (!b) bounds.set(id, { x0: x, z0: z, x1: x, z1: z });
    else { b.x0 = Math.min(b.x0, x); b.z0 = Math.min(b.z0, z); b.x1 = Math.max(b.x1, x); b.z1 = Math.max(b.z1, z); }
  }
  const rooms: RoomMap = new Map();
  for (const [id, b] of bounds) {
    const type = level.rooms[id]?.type === "corridor" ? "corridor" : "room";
    rooms.set(id, { id, type, rect: { x: b.x0, y: b.z0, w: b.x1 - b.x0 + 1, h: b.z1 - b.z0 + 1 }, connections: [] } as RoomEntry);
  }
  // A generated level's graph (Level.graph) gives the painted rooms their connections, filtered to
  // painted rooms; graph nodes with no painted cells stay out (the map stays paint-derived).
  const graph = level.graph;
  if (graph) {
    for (const node of graph.rooms) {
      const entry = rooms.get(node.id);
      if (entry) entry.connections = node.connections.filter((id) => rooms.has(id));
    }
  }
  // startRoomId/endRoomId must be valid keys; fall back to a whole-map pseudo room.
  if (rooms.size === 0) rooms.set(0, { id: 0, type: "room", rect: { x: 0, y: 0, w: level.width, h: level.height }, connections: [] } as RoomEntry);
  const first = rooms.keys().next().value as number;
  const mut = bsp as { rooms: RoomMap; startRoomId: number; endRoomId: number };
  mut.rooms = rooms;
  mut.startRoomId = graph && rooms.has(graph.startRoomId) ? graph.startRoomId : first;
  mut.endRoomId = graph && rooms.has(graph.endRoomId) ? graph.endRoomId : first;
}

/**
 * generate() computes atomic-core's minimap fog (explored/visible) over its throwaway BSP layout,
 * before writeLevelToOutputs replaces it, so cells of that layout start out "explored". Recompute it
 * from the player's start over the real cells, with atomic's own opacity (its collider flags), so the
 * fog is right before the first move. atomic only refreshes it after a player action.
 */
function resetAtomicFog(game: { player: { x: number; z: number } }, level: Level): void {
  const internal = (game as { _internal?: { minimapState?: { explored?: unknown; visible?: unknown } | null; colliderFlagsData?: unknown } })._internal;
  const st = internal?.minimapState;
  const flags = internal?.colliderFlagsData;
  const n = level.width * level.height;
  if (!st || !(st.explored instanceof Uint8Array) || !(st.visible instanceof Uint8Array) || st.explored.length !== n || st.visible.length !== n) return;
  const lit = flags instanceof Uint8Array || flags instanceof Uint8ClampedArray ? flags : null;
  const opaque = lit
    ? (x: number, z: number) => ((lit[z * level.width + x] ?? 0) & IS_LIGHT_PASSABLE) === 0
    : (x: number, z: number) => !!level.cells.solid[z * level.width + x];
  resetFog({ explored: st.explored, visible: st.visible }, level.width, level.height, game.player.x, game.player.z, opaque);
}

export function floorY(level: Level, x: number, z: number): number {
  const i = z * level.width + x;
  return level.cells.solid[i] ? CEILING_HEIGHT : level.cells.floorH[i] * STEP;
}

export const isDoor = (o: PlacedObject) => o.kind === "trap" && o.trapType === "door";

const DEFAULT_DOOR_FRAME = "tiles/light0/arch_stone_brick";
const DEFAULT_DOOR_PANE = "tiles/light0/locked_steel_door";

/**
 * Door orientation in atomic-core's convention: yaw 0 puts the frames on the
 * north/south faces (a passage running north–south between east/west walls),
 * yaw π/2 the other way. `valid` is false unless exactly one opposite pair of
 * neighbours is solid; the yaw then falls back to the object's facing.
 */
export function doorYaw(level: Level, o: PlacedObject): { yaw: number; valid: boolean } {
  const solidAt = (x: number, z: number) => !inside(level, x, z) || !!level.cells.solid[z * level.width + x];
  const ew = solidAt(o.x - 1, o.z) && solidAt(o.x + 1, o.z);
  const ns = solidAt(o.x, o.z - 1) && solidAt(o.x, o.z + 1);
  if (ew !== ns) return { yaw: ew ? 0 : Math.PI / 2, valid: true };
  return { yaw: (o.facing ?? 0) % 2 ? Math.PI / 2 : 0, valid: false };
}

/** Does this door prop bag name an open-state sprite? (`""` and `null` both mean none: the pane slides.) */
export function doorHasOpenSprite(props: Record<string, unknown>): boolean {
  return typeof props.openPane === "string" && props.openPane !== "";
}

/**
 * The pane sprite a door shows: `lockedPane` (falling back to the pane) while locked, else the
 * `openPane` sprite while open, else the pane. Locked wins over open.
 */
export function doorPaneTile(props: Record<string, unknown>, open: boolean, locked: boolean): string {
  const str = (v: unknown, d: string) => (typeof v === "string" && v ? v : d);
  const pane = str(props.pane, DEFAULT_DOOR_PANE);
  if (locked) return str(props.lockedPane, pane);
  if (open && doorHasOpenSprite(props)) return props.openPane as string;
  return pane;
}

/** Did an open-sprite door's open/locked state change since `prev`? (The per-frame watcher's check.) */
export function doorStateChanged(prev: { open: boolean; locked: boolean }, cur: { open?: boolean; locked?: boolean }): boolean {
  return prev.open !== !!cur.open || prev.locked !== !!cur.locked;
}

/**
 * atomic-core door records for every door object standing on an open cell. `memory` overrides the
 * level's open/locked for the door ids it has (unknown ids are ignored); locked wins over open.
 */
export function doorRecordsFor(level: Level, memory?: DoorMemory): DoorRecord[] {
  const str = (v: unknown, d: string) => (typeof v === "string" && v ? v : d);
  const legacyLock = (o: PlacedObject) =>
    level.objects.some((k) => k.kind === "trap" && k.trapType === "doorLock" && k.x === o.x && k.z === o.z && k.props.startsLocked !== false);
  const out: DoorRecord[] = [];
  for (const o of level.objects) {
    if (!isDoor(o) || !inside(level, o.x, o.z)) continue;
    const i = o.z * level.width + o.x;
    if (level.cells.solid[i]) continue;
    const remembered = memory?.get(o.id);
    const locked = remembered ? remembered.locked : o.props.startsLocked === true || legacyLock(o);
    const open = remembered ? remembered.open : o.props.startsOpen === true;
    const pane = str(o.props.pane, DEFAULT_DOOR_PANE);
    const shownOpen = open && !locked;
    const openSprite = doorHasOpenSprite(o.props);
    out.push({
      id: o.id,
      x: o.x,
      z: o.z,
      yaw: doorYaw(level, o).yaw,
      keyId: -1,
      roomId: level.cells.roomId[i],
      locked,
      open: shownOpen,
      visual: {
        frameTile: str(o.props.frame, DEFAULT_DOOR_FRAME),
        // With an open sprite the pane never slides: the texture swap is the whole animation.
        paneTile: openSprite ? doorPaneTile(o.props, shownOpen, false) : pane,
        paneTileLocked: str(o.props.lockedPane, pane),
        axis: o.props.slide === "horizontal" ? "horizontal" : "vertical",
        ...(openSprite ? { slideDistance: 0, duration: 0 } : {}),
      },
    });
  }
  return out;
}

/** The raycast of a billboard pick that clicks go through (the party sprite, a dying monster). */
const NO_RAYCAST = () => {};

/**
 * Make every billboard's invisible click target two-sided (TODO(atomic-core >= next release): drop
 * once atomic-core builds its billboard pickMesh with side: DoubleSide). The pick plane turns with
 * the sprite, so a camera-facing billboard is unaffected; a pinned one (forcedYaw: Fixed facing
 * furniture, the axe, a tripwire) becomes clickable from behind too. Door picks are left to
 * syncDoorPicks (their open/closed raycast rule).
 */
export function syncBillboardPicks(scene: THREE.Object3D, noPick?: (id: string) => boolean): void {
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.visible) return;
    const entity = (mesh.userData as { entity?: { id?: unknown } }).entity;
    if (!entity) return;
    // The party sprite stands between the camera and everything ahead: clicks go straight through it.
    // So do `noPick` ids (a slain monster playing its death effect): the click lands on what's behind.
    if (entity.id === PARTY_SPRITE_ID || (noPick && typeof entity.id === "string" && noPick(entity.id))) { mesh.raycast = NO_RAYCAST; return; }
    // Pickable again (its death was cancelled): back to the mesh's own raycast.
    if (mesh.raycast === NO_RAYCAST) delete (mesh as { raycast?: unknown }).raycast;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (m.side !== THREE.DoubleSide) {
        m.side = THREE.DoubleSide;
        m.needsUpdate = true;
      }
    }
  });
}

/**
 * Point every billboard at this level's own atlas texture (TODO(atomic-core >= next release): drop
 * once createBillboard makes its texture per atlas). atomic-core keeps one billboard texture for the
 * whole page, made from the first atlas it saw, so after a texture-pack edit rebuilt the atlas the
 * billboards read the new layout's positions from the old picture. Safe to call repeatedly.
 */
export function syncBillboardAtlas(scene: THREE.Object3D, texture: THREE.Texture): void {
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const u = (m as THREE.ShaderMaterial).uniforms;
      // Only billboards have uUvX; walls and floors get their texture from their own renderer.
      if (u?.uAtlas && u.uUvX) u.uAtlas.value = texture;
    }
  });
}

/**
 * Take the floor paint off doors and surface sprites (TODO(atomic-core >= next release): drop once
 * makeAtlasMaterial leaves the overlay blank). atomic-core starts every atlas material with the floor's
 * overlay, and only gives the level's own surfaces their real one. A door or decal keeps it, so with a
 * default floor texture or painted floors that floor was drawn over the door or sprite. Those materials
 * also never get the level's size: that is how they are told apart. Safe to call repeatedly.
 */
export function syncDetachedOverlays(scene: THREE.Object3D, blank: THREE.Texture): void {
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const u = (m as THREE.ShaderMaterial).uniforms;
      if (!u?.uOverlayLookup || !u.uDungeonSize) continue;
      const size = u.uDungeonSize.value as THREE.Vector2;
      if (size.x === 1 && size.y === 1) u.uOverlayLookup.value = blank;
    }
  });
}

/**
 * Make each door's invisible pick plane two-sided and click-through while the door is open.
 * atomic-core's plane is a FrontSide material, so three culls rays from its back and the click lands
 * on the floor or wall behind the door. Matches pick meshes by door id (`userData.entity.id`);
 * billboards and other meshes are untouched. Safe to call repeatedly.
 * TODO(atomic-core >= next release): drop the DoubleSide half once pickMesh is two-sided upstream.
 */
export function syncDoorPicks(scene: THREE.Object3D, doors: readonly { id: string; open?: boolean }[]): void {
  if (!doors.length) return;
  const byId = new Map<string, boolean>();
  for (const d of doors) byId.set(d.id, !!d.open);
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const id = (mesh.userData as { entity?: { id?: unknown } }).entity?.id;
    if (typeof id !== "string" || !byId.has(id)) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (m.side !== THREE.DoubleSide) {
        m.side = THREE.DoubleSide;
        m.needsUpdate = true;
      }
    }
    // Open doors are click-through; closed (and locked) ones are pickable.
    mesh.raycast = byId.get(id) ? () => {} : THREE.Mesh.prototype.raycast;
  });
}

/** Replace the game's doors with the level's (open/locked from `memory` where it has them) and rebuild their meshes. */
function syncDoors(game: GameInstance, renderer: DungeonRenderer, level: Level, mode: LiveMode, memory?: DoorMemory): void {
  const doors = game.dungeon.doors;
  for (const d of doors.list) doors.remove(d.id);
  // The edit view always shows doors closed.
  for (const d of doorRecordsFor(level, memory)) doors.add(mode === "edit" ? { ...d, open: false } : d);
  renderer.setDoors([]); // meshes are cached by id, so force a rebuild
  renderer.setDoors(doors.list);
  syncDoorPicks(renderer.scene, doors.list);
}

/** Is an object drawn at all? (Doors have their own renderer; the preview hides the start and hidden traps.) */
/** The level with these objects' `hidden` cleared, so they're drawn (a copy; the rest is shared). */
export function revealHidden(level: Level, ids: ReadonlySet<string>): Level {
  if (!ids.size || !level.objects.some((o) => ids.has(o.id) && o.props.hidden === true)) return level;
  return { ...level, objects: level.objects.map((o) => (ids.has(o.id) && o.props.hidden === true ? { ...o, props: { ...o.props, hidden: false } } : o)) };
}

/** The default sprite scale: 1 for every object (saved billboard traps keep an explicit 0.6, see legacyTrapScale). */
export const defaultScale = (_o: PlacedObject): number => 1;

/** An object's sprite scale: its own `scale` (clamped to 0.1..4, so a hand-edited file cannot give a zero or huge sprite) or the default. */
export function scaleOf(o: PlacedObject): number {
  // Monsters always draw at 100%: their art is authored at its real size (a saved scale is ignored).
  if (o.kind === "monster") return 1;
  const v = o.scale ?? defaultScale(o);
  return Math.min(4, Math.max(0.1, Number.isFinite(v) ? v : 1));
}

/** Whether an object's Scale applies (and the Inspector shows it): a billboard sprite, or a wall checkpoint (it falls back to a billboard when its mount edge is open); not a door, the player start or a monster. */
export const hasScale = (o: PlacedObject): boolean =>
  o.kind !== "playerStart" && o.kind !== "monster" && !isDoor(o) && (displayOf(o) === "billboard" || (isShrine(o) && displayOf(o) === "wall"));

function isShown(o: PlacedObject, mode: LiveMode, showHidden: boolean): boolean {
  if (isDoor(o)) return false;
  if (mode === "edit") return true;
  // Logic gates have no sprite: never drawn in play (the preview or the runtime), even with Show hidden.
  if (isGate(o)) return false;
  // Placed Items become floor items when the level loads: the simulator owns them (addItems).
  if (o.kind === "playerStart" || o.kind === "item") return false;
  // An illusory wall's Sprite is its wall texture (surface paint), never an object sprite.
  if (isIllusoryWall(o)) return false;
  if (o.kind === "trap") return showHidden || o.props.hidden !== true;
  return true;
}

/**
 * A placement whose sprite keeps a fixed world angle instead of turning to face the camera.
 * atomic-core's billboard update reads `forcedYaw` off the placement ("facades with a fixed
 * angle"); its ObjectPlacement type doesn't declare it yet, hence this extension.
 */
export type PinnedPlacement = FxPlacement & { forcedYaw?: number };

/**
 * A placement with a sprite effect stack: `effects` in atomic-core's shape (read every frame by the
 * billboard; ignored by cores older than the billboard effects API) and the stack it came from in
 * `meta.fx` (the dissolve driver reads `play` / `durationMs` there).
 */
export type FxPlacement = ObjectPlacement & { effects?: CoreBillboardEffect[]; tint?: string; tintStrength?: number };

/**
 * Put a tint on a placement (atomic-core reads `tint` and `tintStrength` off it every frame, so a
 * change shows without a rebuild; cores older than the billboard tint API ignore them), or take it
 * off for null. The keys stay off an untinted placement.
 */
export function setPlacementTint(p: ObjectPlacement, t: Tint | null): void {
  const q = p as FxPlacement;
  if (t) {
    q.tint = t.tint;
    q.tintStrength = t.strength;
  } else {
    delete q.tint;
    delete q.tintStrength;
  }
}

/** The model stack a placement carries (`meta.fx`), or undefined. */
export function placementFx(p: ObjectPlacement): SpriteEffect[] | undefined {
  const fx = (p.meta as { fx?: unknown } | undefined)?.fx;
  return Array.isArray(fx) && fx.length ? (fx as SpriteEffect[]) : undefined;
}

/**
 * Put `stack` on a placement (both shapes), or take it off when empty. The core shape gets a
 * per-placement flicker seed from `seedId` (the object id, so tripwire cells flicker together).
 */
export function setPlacementFx(p: ObjectPlacement, stack: readonly SpriteEffect[], seedId = p.id ?? ""): void {
  const q = p as FxPlacement;
  const meta = { ...(q.meta ?? {}) } as Record<string, unknown>;
  if (stack.length) {
    q.effects = toCoreEffects(stack, { seed: effectSeed(seedId) });
    meta.fx = stack.slice();
  } else {
    delete q.effects;
    delete meta.fx;
  }
  q.meta = meta;
}

/** A slain monster's death animation in progress (see createDeathDriver). */
interface DeathEntry {
  effect: DeathEffect;
  /** animClock time it started. */
  start: number;
  onDone: () => void;
  /** The core entry appended to the placement's effects; the driver writes its progress here. */
  core: CoreBillboardEffect;
  /** Finished but kept (DeathDriver `keep`): its effect stays on the placement at progress 1 until cancel. */
  done?: boolean;
  /** play's `stay`: at the end the entry comes off and the object stays in play (no `remove`). */
  stay?: boolean;
}

/**
 * Preview: the death animations of slain monsters (section 8), on the freezable animation clock.
 * Each one appends its core entry after the placement's effect stack and drives its progress `t`;
 * at the end the placement is taken out of play (`remove`, which also frees its cell) and `onDone`
 * runs once. Pure bookkeeping over the placements it is given, so it is testable without WebGL.
 */
export interface DeathDriver {
  /**
   * Start `id`'s death. Calls `onDone` at once (and returns false) when it has no placement; a
   * second call for an id already dying is ignored. `stay` (destroyed furniture): at the end the
   * entry comes off the placement and the object is not removed (`onDone` redraws it as debris or removes it).
   */
  play(id: string, effect: DeathEffect, onDone: () => void, stay?: boolean): boolean;
  /** Stop `id`'s death without `remove` or `onDone`; its entry comes off the placement. */
  cancel(id: string): void;
  has(id: string): boolean;
  /** Put `id`'s death entry back last on a placement whose stack was just (re)written (setPlacementFx). */
  decorate(p: ObjectPlacement, id: string): void;
  /** One frame: write each death's progress; finish the ones that reached 1 (remove, then onDone). */
  step(now: number): void;
  /** Forget every death (no callbacks). */
  clear(): void;
  readonly size: number;
}

export function createDeathDriver(deps: {
  now: () => number;
  /** The placements drawn for an id (a monster has one). */
  placementsOf: (id: string) => ObjectPlacement[];
  /** Take the object out of play (LiveLevel.removeObject). */
  remove: (id: string) => void;
  /**
   * An id whose finished death stays (entry and effect kept at progress 1, until `cancel`) instead
   * of being dropped: `remove` and `onDone` still run once. The party sprite uses it, so a revive can
   * take the effect off again. Default: none (a monster's death always ends removed).
   */
  keep?: (id: string) => boolean;
}): DeathDriver {
  const deaths = new Map<string, DeathEntry>();
  /** Take `d`'s entry off `id`'s placements. */
  const strip = (id: string, d: DeathEntry) => {
    for (const p of deps.placementsOf(id)) {
      const q = p as FxPlacement;
      if (!q.effects?.includes(d.core)) continue;
      const rest = q.effects.filter((e) => e !== d.core);
      if (rest.length) q.effects = rest;
      else delete q.effects;
    }
  };
  const append = (p: ObjectPlacement, core: CoreBillboardEffect) => {
    const q = p as FxPlacement;
    q.effects = [...(q.effects ?? []).filter((e) => e !== core), core];
  };
  return {
    play(id, effect, onDone, stay) {
      if (deaths.has(id)) return true;
      const ps = deps.placementsOf(id);
      if (!ps.length) { onDone(); return false; }
      const spriteW = ps[0]!.spriteMap?.frameSize?.w ?? BILLBOARD_FRAME_PX;
      const core = toCoreDeathEffect(effect, 0, spriteW);
      deaths.set(id, { effect, start: deps.now(), onDone, core, ...(stay ? { stay: true } : {}) });
      for (const p of ps) append(p, core);
      return true;
    },
    cancel(id) {
      const d = deaths.get(id);
      if (!d) return;
      deaths.delete(id);
      strip(id, d);
    },
    has: (id) => deaths.has(id),
    decorate(p, id) {
      const d = deaths.get(id);
      if (d) append(p, d.core);
    },
    step(now) {
      const done: [string, DeathEntry][] = [];
      for (const [id, d] of deaths) {
        if (d.done) continue;
        const t = deathProgressAt(d.effect, now - d.start);
        setCoreDeathProgress(d.core, t);
        if (t >= 1) done.push([id, d]);
      }
      // Callbacks run after the loop, so onDone can start or cancel others safely.
      for (const [id, d] of done) {
        if (deaths.get(id) !== d) continue;
        if (d.stay) {
          // Destroyed furniture: the effect comes off and the object stays; onDone redraws it.
          deaths.delete(id);
          strip(id, d);
          d.onDone();
          continue;
        }
        if (deps.keep?.(id)) d.done = true;
        else deaths.delete(id);
        deps.remove(id);
        d.onDone();
      }
    },
    clear: () => deaths.clear(),
    get size() { return deaths.size; },
  };
}

/** Runtime-only placement id prefix of a floating number's glyphs (`fnum:<n>#<i>`): never an object or item id. */
export const FLOATING_ID_PREFIX = "fnum:";
/** How big a floating number's glyphs are drawn (the glyph sprites are 64x64 px frames, one cell wide and tall at scale 1). */
export const FLOAT_GLYPH_SCALE = 0.3;
/** The gap (cells) between the top of what a number floats over and its glyphs' feet. */
export const FLOAT_GAP_CELLS = 0.05;
/** How far (cells) a number's glyphs are nudged towards the camera, so they draw in front of the sprite they float over. */
export const FLOAT_NUDGE_CELLS = 0.15;
/** The room kept below the ceiling (cells), and the least a number always rises even when the ceiling is low. */
export const FLOAT_CEILING_MARGIN = 0.03;
export const FLOAT_MIN_RISE_CELLS = 0.25;

/** Where a floating number's anchor was last seen: its cell, offsets and top (cells above the floor). */
interface AnchorPose {
  x: number;
  z: number;
  offsetX: number;
  offsetZ: number;
  top: number;
}

/** One floating number: its glyph placements (created at once, added to the scene at their start). */
interface FloatingEntry {
  anchorId: string;
  /** animClock time it starts rising (later than its call when queued behind another on the same target). */
  start: number;
  parts: { p: ObjectPlacement; fade: CoreBillboardEffect; dx: number; baseY: number }[];
  /** The glyphs' height (cells). */
  height: number;
  added: boolean;
  last: AnchorPose;
}

/**
 * Preview: the floating damage and healing numbers. Each number is one
 * placement per glyph (`ascii/NNN` sprites, tinted, with the internal "numberFade" effect), runtime
 * only: pushed onto the scene by `add`, never part of the level's objects, never an object id. They
 * rise and fade on the freezable animation clock, so a pause freezes them mid-air. A number follows
 * its anchor's placement while that exists; once it is gone (a slain monster removed at the end of
 * its death effect) it keeps the last position captured and finishes there. Pure bookkeeping over
 * the placements it is given, so it is testable without WebGL.
 */
export interface FloatingTextDriver {
  /**
   * Show `text` above the placement `anchorId` in `colour` ("#rrggbb"). False (nothing drawn) when
   * the anchor has no placement, or the text has no drawable character.
   */
  show(anchorId: string, text: string, colour: string): boolean;
  /** One frame: start the numbers whose time has come, move and fade the rest, finish the done ones. */
  step(now: number): void;
  /** Is this placement id one of the numbers' glyphs (click-through)? */
  isNumber(id: string): boolean;
  /** Forget every number and the stagger queue (no callbacks; the scene is torn down by the caller). */
  clear(): void;
  /** Numbers shown or waiting. */
  readonly size: number;
}

export function createFloatingTextDriver(deps: {
  now: () => number;
  /** The anchor's placement, or undefined when it has none (any more). */
  anchorOf: (id: string) => ObjectPlacement | undefined;
  /** How high the anchor's top is above the floor (cells); null = keep the last value (a blank frame). */
  topOf: (p: ObjectPlacement) => number | null;
  /** A glyph's frame size (px) and the offsetY that puts its frame bottom on the floor; null when the atlas has no such glyph. */
  glyph: (name: string) => { frameSize: { w: number; h: number }; baseOffsetY: number } | null;
  /** The unit vector pointing to the screen's right, on the ground. */
  right: () => { x: number; z: number };
  /** The ceiling's height above the floor (cells): a number never rises through it (it is drawn lower, over the sprite, instead). */
  ceiling: number;
  /** Put placements into the scene / take them out. */
  add: (ps: ObjectPlacement[]) => void;
  remove: (ps: ObjectPlacement[]) => void;
}): FloatingTextDriver {
  const entries: FloatingEntry[] = [];
  const queue = createStaggerQueue();
  let seq = 0;
  const poseOf = (a: ObjectPlacement, prevTop: number): AnchorPose => ({
    x: a.x, z: a.z, offsetX: a.offsetX ?? 0, offsetZ: a.offsetZ ?? 0, top: deps.topOf(a) ?? prevTop,
  });
  return {
    show(anchorId, text, colour) {
      const anchor = deps.anchorOf(anchorId);
      if (!anchor) return false;
      const slots = glyphSlots(text);
      const glyphs = slots.map((n) => (n === null ? null : deps.glyph(n)));
      const drawn = slots.filter((n, i) => n !== null && glyphs[i]).length;
      if (!drawn) return false;
      // Spaces take an advance of a digit's width (the first glyph's), so words keep their gaps.
      const firstW = glyphs.find((g) => g)!.frameSize.w;
      const advance = (firstW / BILLBOARD_FRAME_PX) * FLOAT_GLYPH_SCALE;
      const dxs = layout(slots.length, advance);
      const id = seq++;
      const tint = cleanTint(colour, 1);
      const parts: FloatingEntry["parts"] = [];
      slots.forEach((name, i) => {
        const g = glyphs[i];
        if (name === null || !g) return;
        const fade = numberFadeEffect(0);
        const p = {
          id: `${FLOATING_ID_PREFIX}${id}#${parts.length}`, type: "floatingText", x: anchor.x, z: anchor.z, scale: FLOAT_GLYPH_SCALE,
          offsetX: 0, offsetZ: 0, offsetY: g.baseOffsetY,
          meta: { kind: "floatingText", offsetY: 0, anchor: "floor" },
          spriteMap: { frameSize: g.frameSize, layers: [{ tile: name }] },
          effects: [fade],
        } as unknown as ObjectPlacement;
        setPlacementTint(p, tint);
        parts.push({ p, fade, dx: dxs[i]!, baseY: g.baseOffsetY });
      });
      const now = deps.now();
      const height = Math.max(...glyphs.map((g) => (g ? (g.frameSize.h / BILLBOARD_FRAME_PX) * FLOAT_GLYPH_SCALE : 0)));
      entries.push({ anchorId, start: queue.schedule(anchorId, now), parts, height, added: false, last: poseOf(anchor, 0) });
      return true;
    },
    step(now) {
      if (!entries.length) return;
      const right = deps.right();
      const toAdd: ObjectPlacement[] = [];
      const toRemove: ObjectPlacement[] = [];
      const live: FloatingEntry[] = [];
      for (const e of entries) {
        const a = deps.anchorOf(e.anchorId);
        if (a) e.last = poseOf(a, e.last.top);
        const elapsed = now - e.start;
        if (elapsed < 0) { live.push(e); continue; }
        const prog = progressAt(elapsed);
        if (prog.done) {
          if (e.added) for (const part of e.parts) toRemove.push(part.p);
          continue;
        }
        live.push(e);
        if (!e.added) {
          e.added = true;
          for (const part of e.parts) toAdd.push(part.p);
        }
        for (const part of e.parts) {
          const p = part.p;
          p.x = e.last.x;
          p.z = e.last.z;
          // Towards the camera (right turned a quarter) so the glyphs draw in front of the sprite.
          p.offsetX = e.last.offsetX + right.x * part.dx - right.z * FLOAT_NUDGE_CELLS;
          p.offsetZ = e.last.offsetZ + right.z * part.dx + right.x * FLOAT_NUDGE_CELLS;
          // The feet go from just above the sprite's top by up to FLOAT_RISE_CELLS, but the glyphs' tops stay under the
          // ceiling: a tall sprite leaves no room above it, so the number rises through its upper body instead.
          const maxFoot = Math.max(0, deps.ceiling - e.height - FLOAT_CEILING_MARGIN);
          const from = Math.max(0, Math.min(e.last.top + FLOAT_GAP_CELLS, maxFoot - FLOAT_MIN_RISE_CELLS));
          const span = Math.min(FLOAT_RISE_CELLS, Math.max(0, maxFoot - from));
          p.offsetY = part.baseY + from + span * (prog.rise / FLOAT_RISE_CELLS);
          setNumberFadeAlpha(part.fade, prog.alpha);
        }
      }
      entries.splice(0, entries.length, ...live);
      if (toRemove.length) deps.remove(toRemove);
      if (toAdd.length) deps.add(toAdd);
    },
    isNumber: (id) => id.startsWith(FLOATING_ID_PREFIX),
    clear() {
      entries.length = 0;
      queue.clear();
    },
    get size() { return entries.length; },
  };
}

/**
 * The stack a placed Item's floor item shows: its object's stack while it lies on its placed cell
 * (uid `placed_<objectId>`), like its scale; nothing once picked up and dropped, or for other items.
 */
export function placedItemEffects(objects: readonly PlacedObject[], uid: string, fx: number, fz: number): SpriteEffect[] {
  if (!uid.startsWith("placed_")) return [];
  const id = uid.slice(7);
  const o = objects.find((k) => k.id === id);
  return o && Math.floor(fx) === o.x && Math.floor(fz) === o.z ? effectsOf(o) : [];
}

/** The tint a placed Item's floor item shows: placedItemEffects' rule, for the object's tint. */
export function placedItemTint(objects: readonly PlacedObject[], uid: string, fx: number, fz: number): Tint | null {
  if (!uid.startsWith("placed_")) return null;
  const id = uid.slice(7);
  const o = objects.find((k) => k.id === id);
  return o && Math.floor(fx) === o.x && Math.floor(fz) === o.z ? tintOf(o) : null;
}

/**
 * A floor item's authored look, one resolver: a placed Item's own tint replaces the item's (colour and
 * strength together) and its non-empty stack replaces the item's whole stack, both only while it lies
 * on its placed cell; otherwise (or for what the object leaves unset) the item instance's look.
 * A runtime override (setTint / setEffects) is applied by the caller on top.
 */
export function itemLook(
  objects: readonly PlacedObject[], item: Pick<ItemFound, "uid" | "tint" | "tintStrength" | "effects"> | undefined, uid: string, fx: number, fz: number,
): { tint: Tint | null; effects: SpriteEffect[] } {
  const ownTint = placedItemTint(objects, uid, fx, fz);
  const ownFx = placedItemEffects(objects, uid, fx, fz);
  const own = item ? cleanItemLook(item) : {};
  return {
    tint: ownTint ?? cleanTint(own.tint, own.tintStrength),
    effects: ownFx.length ? ownFx : own.effects ?? [],
  };
}

/**
 * Edit mode, upright: how a billboard looks (sprite, scale, offsets, angle, effect stack, tint). A change
 * re-creates it.
 */
export function uprightSignature(p: PinnedPlacement): string {
  return JSON.stringify([p.spriteMap, p.scale, p.offsetX, p.offsetZ, p.offsetY, p.yaw, p.forcedYaw, p.effects, p.tint, p.tintStrength]);
}

/** Give a placement a new layer tile (and resting offset), keeping everything else (effects included). */
export function retilePlacement(p: ObjectPlacement, tile: string, frameSize: { w: number; h: number }, offsetY: number | undefined): void {
  p.spriteMap = { frameSize, layers: [{ tile }] };
  p.offsetY = offsetY;
}

/**
 * The fixed angle (radians) an object's upright sprite keeps, or undefined to face the camera.
 * The axe blade is a flat blade swinging along its facing axis: it faces anyone looking along its
 * facing (either way, sprites are double-sided) and is edge-on from 90° off. A tripwire's sprite
 * is pinned the same way, in every cell of its span. A billboard decoration with `fixedFacing` is
 * a panel facing anyone looking along its Facing (either way, sprites are double-sided).
 */
export function pinnedYaw(o: PlacedObject): number | undefined {
  if (o.kind === "decoration" && o.props.fixedFacing === true && displayOf(o) === "billboard") return facingToYaw(o.facing ?? 0);
  return o.kind === "trap" && (o.trapType === "axeBlade" || o.trapType === "tripwire") ? facingToYaw(o.facing ?? 0) : undefined;
}

/**
 * Billboards for the objects displayed as billboards (the rest are surface decals, see decalFaces).
 * With an atlas, each sprite's lowest opaque pixel rests on the floor (groundOffsetY) and the object's
 * own offsetY raises or lowers it from there; `meta.offsetY` keeps the object's own value.
 */
export function objectsToPlacements(level: Level, mode: LiveMode, showHidden = false, atlas?: GroundAtlas): PinnedPlacement[] {
  const visible = (o: PlacedObject) => isShown(o, mode, showHidden) && effectiveDisplay(level, o) === "billboard";
  return level.objects.filter(visible).flatMap((o) => {
    // A tripwire without a sprite is a line (createTripwireLines), not a billboard.
    if (isTripwire(o) && tripwireDrawMode(o) === "line") return [];
    // A sliding blade's untriggered look is a decal on its slot (see slotFace), so in the editor its
    // billboard shows the extended look, where it was placed. A spike trap's Rotate picks the
    // atlas's baked rotated copy (when it has one).
    // A blade at rest draws nothing in play: its untriggered look is the slot decal (slotFace). The
    // editor shows the blade fully extended, next to that decal.
    // A no-sprite look (null, play only) keeps its placement so it still moves and can be given a
    // look later (setObjectSprite), but draws the transparent BLANK_SPRITE frame.
    const look = isBladeTrap(o) ? (mode === "edit" ? spriteForObject(o, undefined, 2, { editor: true }) : BLANK_SPRITE) : spriteForObject(o, undefined, undefined, { editor: mode === "edit" });
    const tile = look === null ? BLANK_SPRITE : rotatedSprite(look, spriteRotationOf(o), (n) => !!atlas?.packed.getByName(n));
    const scale = scaleOf(o);
    const own = o.offsetY ?? 0;
    const anchor = anchorOf(o);
    const forcedYaw = pinnedYaw(o);
    // In play a sliding blade (the disc) rests recessed: one full travel back into its wall, floor
    // or ceiling from where it was placed, which is where it is when fully out.
    const recess = mode === "preview" && isBladeTrap(o) && slidesOut(o.trapType) ? slideVector(o) : undefined;
    const ox = o.offsetX;
    const oz = o.offsetZ;
    const placement: PinnedPlacement = {
      ...(forcedYaw !== undefined ? { forcedYaw } : {}),
      id: o.id,
      x: o.x,
      z: o.z,
      type: o.kind,
      offsetX: recess ? (ox ?? 0) - recess.x : ox,
      offsetZ: recess ? (oz ?? 0) - recess.z : oz,
      offsetY: atlas ? anchoredOffsetY(atlas, tile, scale, anchor) + own - (recess?.y ?? 0) : recess ? own - recess.y : o.offsetY,
      yaw: o.yaw,
      scale,
      meta: { kind: o.kind, trapType: o.trapType, offsetY: own, anchor, ...(recess ? { recess } : {}) },
      spriteMap: { frameSize: atlas?.spriteSize(tile) ?? { w: TILE, h: TILE }, layers: [{ tile }] },
    };
    // The effect stack (props.effects), only when it has entries.
    const fx = effectsOf(o);
    if (fx.length) setPlacementFx(placement, fx, o.id);
    // The tint (props.tint / tintStrength), only when it changes something; it is applied before the effects.
    setPlacementTint(placement, isPressurePlate(o) ? effectivePlateTint(o, false) : tintOf(o));
    // A tripwire's sprite repeats in every cell its span covers, each with its own placement id
    // (and the same effect stack).
    if (isTripwire(o)) return footprintCells(o).map((c, i) => ({ ...placement, id: `${o.id}${TRIPWIRE_CELL_SEP}${i}`, x: c.x, z: c.z }));
    return [placement];
  });
}

/** Between a tripwire's object id and the cell index in its per-cell placement ids. */
export const TRIPWIRE_CELL_SEP = "#cell";

/** The level without these objects (a copy; the rest is shared): snapped tripwires are not drawn. */
export function withoutObjects(level: Level, ids: ReadonlySet<string>): Level {
  if (!ids.size || !level.objects.some((o) => ids.has(o.id))) return level;
  return { ...level, objects: level.objects.filter((o) => !ids.has(o.id)) };
}

/**
 * How far a sliding blade (the disc) moves from recessed to fully out (cells; y up). Fully out is
 * where it was placed; recessed is this far back, inside its wall, floor or ceiling.
 * Floor anchor: up. Ceiling anchor: down. Wall anchor: its compass Slide direction (north = -z).
 * It travels its own size (one cell at scale 1), so it comes all the way out of a slot it fills.
 */
export function slideVector(o: PlacedObject): { x: number; y: number; z: number } {
  const travel = o.scale ?? 1;
  switch (slideAnchorOf(o)) {
    case "floor": return { x: 0, y: travel, z: 0 };
    case "ceiling": return { x: 0, y: -travel, z: 0 };
  }
  switch (slideDirectionOf(o)) {
    case "north": return { x: 0, y: 0, z: -travel };
    case "south": return { x: 0, y: 0, z: travel };
    case "east": return { x: travel, y: 0, z: 0 };
    case "west": return { x: -travel, y: 0, z: 0 };
  }
}

/** How a billboard sits vertically: hanging from the ceiling, on the floor, or centred on the wall height. */
type VerticalAnchor = "ceiling" | "floor" | "middle";

/**
 * Does this billboard hang from the ceiling, rest on the floor, or sit halfway up? The axe hangs
 * unless anchored to the floor; a sliding blade follows its Anchor, and a wall-anchored one is
 * centred on the wall's height so it lines up with its slot decal (painted mid-wall).
 */
function anchorOf(o: PlacedObject): VerticalAnchor {
  if (o.kind !== "trap") return "floor";
  if (o.trapType === "axeBlade") return o.props.anchor === "floor" ? "floor" : "ceiling";
  if (slidesOut(o.trapType)) {
    const a = slideAnchorOf(o);
    return a === "wall" ? "middle" : a;
  }
  return "floor";
}

/** Reads a placement's `meta.anchor` back (anything unknown rests on the floor). */
const verticalAnchor = (v: unknown): VerticalAnchor => (v === "ceiling" || v === "middle" ? v : "floor");

const anchoredOffsetY = (atlas: GroundAtlas, tile: string, scale: number, anchor: VerticalAnchor) =>
  anchor === "ceiling" ? ceilingOffsetY(atlas, tile, scale) : anchor === "middle" ? middleOffsetY(atlas, tile, scale) : groundOffsetY(atlas, tile, scale);

/** atomic-core sizes object billboards against this frame height: a sprite this tall is one cell tall. */
export const BILLBOARD_FRAME_PX = 64;

/** What groundOffsetY needs from the atlas. */
export type GroundAtlas = Pick<AtlasBundle, "packed" | "spriteSize">;
/** Transparent bottom rows per sprite, per packed atlas (reading pixels back is slow; sprites don't change). */
const paddingCache = new WeakMap<object, Map<string, number>>();

/** Rows of fully transparent pixels at the bottom of a sprite, as a fraction of its height (0 if unknown). */
const bottomPadding = (atlas: GroundAtlas, tile: string): number => cachedPadding(atlas, tile, false);
/** Same at the top. */
const topPadding = (atlas: GroundAtlas, tile: string): number => cachedPadding(atlas, tile, true);

function cachedPadding(atlas: GroundAtlas, tile: string, top: boolean): number {
  let cache = paddingCache.get(atlas.packed);
  if (!cache) paddingCache.set(atlas.packed, (cache = new Map()));
  const key = (top ? "top:" : "bottom:") + tile;
  let pad = cache.get(key);
  if (pad === undefined) cache.set(key, (pad = measurePadding(atlas, tile, top)));
  return pad;
}

function measurePadding(atlas: GroundAtlas, tile: string, fromTop: boolean): number {
  const sp = atlas.packed.getByName(tile);
  const tex = atlas.packed.texture as HTMLCanvasElement | OffscreenCanvas;
  const ctx = (tex as HTMLCanvasElement).getContext?.("2d") as CanvasRenderingContext2D | null | undefined;
  if (!sp || !ctx) return 0;
  const sx = Math.floor(sp.uvX * tex.width), sy = Math.floor(sp.uvY * tex.height);
  const w = Math.max(1, Math.ceil((sp.uvX + sp.uvW) * tex.width) - sx);
  const h = Math.max(1, Math.ceil((sp.uvY + sp.uvH) * tex.height) - sy);
  let data: Uint8ClampedArray;
  try { data = ctx.getImageData(sx, sy, w, h).data; } catch { return 0; }
  for (let i = 0; i < h; i++) {
    const row = fromTop ? i : h - 1 - i;
    for (let x = 0; x < w; x++) if (data[(row * w + x) * 4 + 3] > 0) return i / h;
  }
  return 0;
}

/**
 * The placement offsetY (cells) that rests a billboard's lowest opaque pixel on the floor.
 * atomic-core puts the billboard's group (1 - pivot.y + offsetY) cells above the floor; the sprite
 * is (h/64) * scale cells tall and grows upwards from a bottom edge (h/64)/2 cells below the group,
 * whatever the scale. So only a 64 px sprite with pivot 0.5 stands on the floor by itself; smaller
 * sprites float. Solving for an opaque bottom of 0 gives
 * offsetY = pivot.y - 1 + (h/64) * (1/2 - padding * scale), padding = transparent rows / h.
 */
export function groundOffsetY(atlas: GroundAtlas, tile: string, scale = 1): number {
  const pivotY = atlas.packed.getByName(tile)?.pivot?.y ?? 0;
  const cellsTall = atlas.spriteSize(tile).h / BILLBOARD_FRAME_PX;
  return pivotY - 1 + cellsTall * (0.5 - bottomPadding(atlas, tile) * scale);
}

/**
 * The placement offsetY (cells) that hangs a billboard's topmost opaque pixel from the ceiling.
 * Same geometry as groundOffsetY: the group is (1 - pivot.y + offsetY) cells above the floor, the
 * sprite's bottom edge is c/2 below it (c = h/64) and it grows up c * scale, so the opaque top is at
 * 1 - pivot.y + offsetY - c/2 + c * scale * (1 - padding). Setting that to the ceiling (CEILING_CELLS) gives
 * offsetY = CEILING_CELLS - 1 + pivot.y + c/2 - c * scale * (1 - topPadding).
 */
export function ceilingOffsetY(atlas: GroundAtlas, tile: string, scale = 1): number {
  const pivotY = atlas.packed.getByName(tile)?.pivot?.y ?? 0;
  const cellsTall = atlas.spriteSize(tile).h / BILLBOARD_FRAME_PX;
  return CEILING_CELLS - 1 + pivotY + cellsTall * (0.5 - scale * (1 - topPadding(atlas, tile)));
}

/**
 * The placement offsetY (cells) that centres a billboard's frame halfway up the wall, where a wall
 * decal's centre is. Same geometry as groundOffsetY: the frame's bottom edge is at
 * 1 - pivot.y + offsetY - c/2 and it is c * scale tall, so its centre sits at CEILING_CELLS / 2 when
 * offsetY = CEILING_CELLS / 2 - 1 + pivot.y + c/2 - c * scale / 2. The whole frame is centred (not
 * its opaque pixels), so art drawn centred in its frame lines up with a slot drawn centred in its own.
 */
export function middleOffsetY(atlas: GroundAtlas, tile: string, scale = 1): number {
  const pivotY = atlas.packed.getByName(tile)?.pivot?.y ?? 0;
  const cellsTall = atlas.spriteSize(tile).h / BILLBOARD_FRAME_PX;
  return CEILING_CELLS / 2 - 1 + pivotY + (cellsTall / 2) * (1 - scale);
}

/** A sprite on one floor, ceiling or wall face; `rotation` is atomic-core's 90° UV steps. */
export interface DecalFace {
  tile: string;
  rotation: number;
  /** `#rrggbb` multiply colour and its strength (0..1); both absent when untinted. */
  tint?: string;
  tintStrength?: number;
}

const isPressurePlate = (o: Pick<PlacedObject, "kind" | "trapType">): boolean => o.kind === "trap" && o.trapType === "pressurePlate";

/**
 * The tint a placed object has before any runtime setTint: a plate's state tint (null = the authored
 * one; no entry = its up look), else the authored tint.
 */
export function baseTint(o: PlacedObject, stateTints: ReadonlyMap<string, Tint | null>): Tint | null {
  if (!isPressurePlate(o)) return tintOf(o);
  return stateTints.has(o.id) ? (stateTints.get(o.id) ?? tintOf(o)) : effectivePlateTint(o, false);
}

/** The DecalFace tint keys for a tint (none for null), so an untinted face has no tint keys. */
export function faceTint(t: Tint | null): Pick<DecalFace, "tint" | "tintStrength"> {
  return t ? { tint: t.tint, tintStrength: t.strength } : {};
}

/**
 * Surface-displayed objects by face, bottom of each stack first. Floor and
 * ceiling keys are "x,z" (every footprint cell); wall keys are "x,z,dir" for
 * the open cell and the wall it is mounted on (opposite its facing), matching atomic-core's
 * addLayer() wall faces.
 */
export interface DecalFaces {
  floor: Map<string, DecalFace[]>;
  ceil: Map<string, DecalFace[]>;
  wall: Map<string, DecalFace[]>;
}

const WALL_DIRS = ["north", "east", "south", "west"] as const;

/**
 * atomic-core's UV rotation index (0-3, counter-clockwise quarter turns as seen on the face) for a
 * surface decal. `deg` is the object's Rotate setting, clockwise. A wall face is already upright
 * on every wall (each has its own yaw), and `facing` there only picks the wall (its opposite), so a wall decal
 * uses Rotate alone. Floor and ceiling decals are also turned by `facing` (a real in-plane
 * direction there); Rotate adds on top. A floor and a ceiling are both seen from their front side,
 * so one direction serves all three. This and toAtomicRotation (cell texture turns,
 * src/model/cellRotation.ts) are the only places the clockwise/counter-clockwise conversion lives.
 */
export function surfaceRotation(surface: "floor" | "ceil" | "wall", facing: number, deg: 0 | 90 | 180 | 270): number {
  const ccw = (4 - deg / 90) % 4;
  return surface === "wall" ? ccw : ((((facing % 4) + 4) % 4) + ccw) % 4;
}

/**
 * Where surface-displayed objects are drawn. `looks` overrides an object's sprite (e.g. a flipped
 * lever); `tints` holds runtime tints by object id, which win over the authored tint (and may un-tint).
 */
export function decalFaces(level: Level, mode: LiveMode, showHidden = false, looks: ReadonlyMap<string, string | null> = new Map(), tints: ReadonlyMap<string, RuntimeTint> = new Map(), stateTints: ReadonlyMap<string, Tint | null> = new Map()): DecalFaces {
  const out: DecalFaces = { floor: new Map(), ceil: new Map(), wall: new Map() };
  const push = (map: Map<string, DecalFace[]>, key: string, face: DecalFace) => {
    const list = map.get(key);
    if (list) list.push(face);
    else map.set(key, [face]);
  };
  // A sky cell has no ceiling to paint on.
  const pushCeil = (x: number, z: number, face: DecalFace) => {
    if (level.cells.ceilH[z * level.width + x] !== SKY_CEIL) push(out.ceil, `${x},${z}`, face);
  };
  for (const o of level.objects) {
    const display = effectiveDisplay(level, o);
    if (!isShown(o, mode, showHidden)) continue;
    const tint = faceTint(mergeRuntimeTint(baseTint(o, stateTints), tints.get(o.id)));
    if (display === "billboard") {
      // A sliding blade's untriggered look (e.g. a hole or slot) is painted on the surface it comes
      // out of, so it shows while the blade is tucked away (never `looks`: those are its frames).
      const slot = slotFace(o);
      const tile = slot && spriteForObject(o, undefined, undefined, { editor: mode === "edit" });
      if (slot && tile && tile !== BLANK_SPRITE && !(slot.surface === "ceil" && level.cells.ceilH[o.z * level.width + o.x] === SKY_CEIL)) push(out[slot.surface], slot.key, { tile, rotation: (decalWall(o) + slotQuarterTurnsOf(o)) % 4, ...tint });
      continue;
    }
    const tile = looks.has(o.id) ? looks.get(o.id) : spriteForObject(o, undefined, undefined, { editor: mode === "edit" });
    if (!tile) continue; // no sprite: draws nothing
    const face: DecalFace = { tile, rotation: surfaceRotation(display === "wall" ? "wall" : display === "floor" ? "floor" : "ceil", o.facing ?? 0, spriteRotationOf(o)), ...tint };
    if (display === "wall") push(out.wall, `${o.x},${o.z},${WALL_DIRS[decalWall(o)]}`, face);
    else for (const c of footprintCells(o)) {
      if (display === "floor") push(out.floor, `${c.x},${c.z}`, face);
      else pushCeil(c.x, c.z, face);
    }
  }
  return out;
}

/**
 * Where a blade trap's slot is (the surface it comes out of, painted with its untriggered sprite):
 * the axe's ceiling or floor (its Anchor); a sliding blade's floor or ceiling, else the wall of its
 * cell it hides behind (opposite its Slide direction). Undefined for anything that isn't a blade.
 */
export function slotFace(o: PlacedObject): { surface: keyof DecalFaces; key: string } | undefined {
  if (!isBladeTrap(o)) return undefined;
  if (!slidesOut(o.trapType)) return { surface: anchorOf(o) === "floor" ? "floor" : "ceil", key: `${o.x},${o.z}` };
  const anchor = slideAnchorOf(o);
  if (anchor !== "wall") return { surface: anchor === "floor" ? "floor" : "ceil", key: `${o.x},${o.z}` };
  const OPPOSITE = { north: "south", south: "north", east: "west", west: "east" } as const;
  return { surface: "wall", key: `${o.x},${o.z},${OPPOSITE[slideDirectionOf(o)]}` };
}

/** Most surface sprites stacked on one face. */
const MAX_DECAL_STACK = 4;

/**
 * Draws DecalFaces as atomic-core addLayer() layers (one per surface and
 * stack depth). Materials are made once and reused, since the renderer keeps
 * every atlas material it creates.
 */
function createDecalLayers(renderer: DungeonRenderer) {
  const materials = new Map<string, THREE.ShaderMaterial>();
  let handles: LayerHandle[] = [];
  const targets: [LayerTarget, keyof DecalFaces, (x: number, z: number, dir?: string) => string][] = [
    ["floor", "floor", (x, z) => `${x},${z}`],
    ["ceil", "ceil", (x, z) => `${x},${z}`],
    ["wall", "wall", (x, z, dir) => `${x},${z},${dir}`],
  ];
  return {
    set(faces: DecalFaces | null) {
      for (const h of handles) h.remove();
      handles = [];
      if (!faces) return;
      for (const [target, k, keyOf] of targets) {
        const map = faces[k];
        const depth = Math.min(MAX_DECAL_STACK, Math.max(0, ...[...map.values()].map((v) => v.length)));
        for (let i = 0; i < depth; i++) {
          const id = `${target}:${i}`;
          const material = materials.get(id) ?? renderer.createAtlasMaterial();
          if (!material) return;
          material.userData[KEEP_FACES] = true; // a lever stays when the outer wall behind it is hidden
          materials.set(id, material);
          handles.push(renderer.addLayer({
            target, material,
            filter: (x, z, dir) => {
              // Later objects are the top of the stack: when more than MAX_DECAL_STACK overlap, keep the last ones.
              const list = map.get(keyOf(x, z, dir));
              const f = list?.[Math.max(0, list.length - MAX_DECAL_STACK) + i];
              return f ? { tile: f.tile, rotation: f.rotation, ...(f.tint ? { tint: f.tint, ...(f.tintStrength !== undefined ? { tintStrength: f.tintStrength } : {}) } : {}) } : null;
            },
          }));
        }
      }
    },
  };
}

/**
 * Floor decals for objects in the straight-down editor view, textured from the
 * same packed atlas the billboards use (so the project's art shows up here too).
 */
function createFlatMarkers(scene: THREE.Scene, atlas: AtlasBundle) {
  const base = new THREE.CanvasTexture(atlas.packed.texture as HTMLCanvasElement);
  base.magFilter = THREE.NearestFilter;
  base.minFilter = THREE.NearestFilter;
  base.colorSpace = THREE.SRGBColorSpace;
  const geo = new THREE.PlaneGeometry(TILE_SIZE, TILE_SIZE).rotateX(-Math.PI / 2);
  const materials = new Map<string, THREE.MeshBasicMaterial>();
  const group = new THREE.Group();
  scene.add(group);

  /** One material per sprite and tint; the quad's colour is lerp(white, tint, strength), a multiply of the texture. */
  function materialFor(name: string, tint: Tint | null): THREE.MeshBasicMaterial {
    const sprite = atlas.packed.getByName(name) ?? atlas.packed.getByName("SB_DECOR")!;
    const key = tint ? `${sprite.name}|${tint.tint}|${tint.strength}` : sprite.name;
    let mat = materials.get(key);
    if (!mat) {
      const uv = spriteToUvRect(sprite);
      const tex = base.clone();
      tex.offset.set(uv.x, uv.y);
      tex.repeat.set(uv.w, uv.h);
      tex.needsUpdate = true;
      mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.5, fog: false, depthWrite: false });
      if (tint) mat.color.set("#ffffff").lerp(new THREE.Color(tint.tint), tint.strength);
      materials.set(key, mat);
    }
    return mat;
  }

  return {
    group,
    sync(level: Level, tints: ReadonlyMap<string, RuntimeTint> = new Map()) {
      group.clear();
      for (const o of level.objects) {
        if (!inside(level, o.x, o.z)) continue;
        const mesh = new THREE.Mesh(geo, materialFor(spriteForObject(o, undefined, undefined, { editor: true }) ?? BLANK_SPRITE, mergeRuntimeTint(tintOf(o), tints.get(o.id))));
        const scale = Math.min(1, scaleOf(o));
        mesh.scale.setScalar(scale);
        // Furniture/monsters sit above traps so stacked cells stay readable.
        const lift = o.kind === "trap" ? 0.03 : 0.05;
        mesh.position.set(
          (o.x + 0.5 + (o.offsetX ?? 0)) * TILE_SIZE,
          floorY(level, o.x, o.z) + lift,
          (o.z + 0.5 + (o.offsetZ ?? 0)) * TILE_SIZE,
        );
        // Rotate turns clockwise as seen from above (three.js's +y rotation is counter-clockwise from above).
        mesh.rotation.y = -spriteQuarterTurnsOf(o) * (Math.PI / 2);
        mesh.renderOrder = 500;
        group.add(mesh);
      }
    },
    dispose() {
      scene.remove(group);
      group.clear();
      for (const m of materials.values()) { m.map?.dispose(); m.dispose(); }
      base.dispose();
      geo.dispose();
    },
  };
}

/**
 * Tripwires without a sprite: one thin wire each, edge to edge at ankle height. A small box (not a
 * THREE.Line, whose width WebGL ignores) so it reads from any camera angle; a `tripwireStyle` colour
 * and width (pixels at LINE_PX_PER_CELL per cell).
 */
function createTripwireLines(scene: THREE.Scene) {
  const group = new THREE.Group();
  scene.add(group);
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const materials = new Map<string, THREE.MeshBasicMaterial>();
  const materialFor = (color: string) => {
    let m = materials.get(color);
    if (!m) materials.set(color, (m = new THREE.MeshBasicMaterial({ color, fog: false, toneMapped: false })));
    return m;
  };
  return {
    group,
    /** Rebuild the wires for `level` (objects already revealed); `snapped` ones are skipped in play. */
    set(level: Level, mode: LiveMode, showHidden: boolean, snapped: ReadonlySet<string>, near: ReadonlySet<string>) {
      group.clear();
      for (const o of level.objects) {
        if (!isTripwire(o) || tripwireDrawMode(o) !== "line" || !inside(level, o.x, o.z)) continue;
        if (!tripwireDrawn(o, { mode, showHidden, snapped: snapped.has(o.id), near: near.has(o.id) })) continue;
        const seg = wireSegment(o, TILE_SIZE, floorY(level, o.x, o.z));
        if (!seg) continue;
        const { color, width } = tripwireStyle(o);
        const w = (width / LINE_PX_PER_CELL) * TILE_SIZE;
        const dx = seg.bx - seg.ax, dz = seg.bz - seg.az;
        const mesh = new THREE.Mesh(geo, materialFor(color));
        mesh.scale.set(Math.hypot(dx, dz), w, w);
        mesh.position.set((seg.ax + seg.bx) / 2, seg.y, (seg.az + seg.bz) / 2);
        mesh.rotation.y = Math.atan2(-dz, dx); // three.js's +x turns to (cos, 0, -sin) about +y
        group.add(mesh);
      }
    },
    dispose() {
      scene.remove(group);
      group.clear();
      for (const m of materials.values()) m.dispose();
      geo.dispose();
    },
  };
}

/**
 * Dark "rock" lid over solid cells so the top-down view reads as a block map. Only on solid cells
 * whose top resolves to None (rockCapCells): the others show their top texture (atomic-core's cap)
 * instead. Each lid sits at the cell's cap height (capY), so it lines up with textured caps.
 */
function createRockCaps(scene: THREE.Scene, atlas: AtlasBundle) {
  const tex = (() => {
    const c = document.createElement("canvas");
    c.width = c.height = 16;
    const g = c.getContext("2d")!;
    g.fillStyle = PAL.uiBg;
    g.fillRect(0, 0, 16, 16);
    g.fillStyle = PAL.uiPanel;
    g.fillRect(0, 0, 16, 1);
    g.fillRect(0, 0, 1, 16);
    const t = new THREE.CanvasTexture(c);
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const geo = new THREE.PlaneGeometry(TILE_SIZE, TILE_SIZE).rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ map: tex, fog: false });
  let mesh: THREE.InstancedMesh | null = null;
  const m = new THREE.Matrix4();
  return {
    sync(level: Level, tiles: string[][]) {
      if (mesh) { scene.remove(mesh); mesh.dispose(); }
      const cells = rockCapCells(level, tiles, atlas.topTile, (n) => !!atlas.packed.getByName(n));
      mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, cells.length));
      mesh.count = cells.length;
      mesh.userData[CELL_QUADS] = true;
      let k = 0;
      for (const { x, z, y } of cells) {
        m.makeTranslation((x + 0.5) * TILE_SIZE, y + 0.001, (z + 0.5) * TILE_SIZE);
        mesh.setMatrixAt(k++, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false;
      scene.add(mesh);
    },
    dispose() {
      if (mesh) { scene.remove(mesh); mesh.dispose(); }
      geo.dispose(); mat.dispose(); tex.dispose();
    },
  };
}

function createOverlays(scene: THREE.Scene) {
  const geo = new THREE.PlaneGeometry(TILE_SIZE * 0.96, TILE_SIZE * 0.96).rotateX(-Math.PI / 2);
  const layers = new Map<string, THREE.InstancedMesh>();
  const m = new THREE.Matrix4();
  const color = new THREE.Color();
  let order = 10;
  const orders = new Map<string, number>();
  return {
    set(name: string, cells: { x: number; z: number; color: string; opacity?: number }[], level: Level, behind = false) {
      const prev = layers.get(name);
      if (prev) { scene.remove(prev); prev.dispose(); (prev.material as THREE.Material).dispose(); layers.delete(name); }
      if (!cells.length) return;
      const opacity = cells[0].opacity ?? 0.45;
      const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity, depthWrite: false, depthTest: behind, fog: false });
      // Seen from low down, the floor itself would flicker through.
      if (behind) Object.assign(mat, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      const mesh = new THREE.InstancedMesh(geo, mat, cells.length);
      cells.forEach((c, i) => {
        const y = (inside(level, c.x, c.z) ? floorY(level, c.x, c.z) : 0) + 0.02;
        m.makeTranslation((c.x + 0.5) * TILE_SIZE, y, (c.z + 0.5) * TILE_SIZE);
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, color.set(c.color));
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      if (!orders.has(name)) orders.set(name, order++);
      mesh.renderOrder = 1000 + orders.get(name)!;
      mesh.frustumCulled = false;
      layers.set(name, mesh);
      scene.add(mesh);
    },
    dispose() {
      for (const mesh of layers.values()) { scene.remove(mesh); mesh.dispose(); (mesh.material as THREE.Material).dispose(); }
      layers.clear();
      geo.dispose();
    },
  };
}

const inside = (level: Level, x: number, z: number) => x >= 0 && z >= 0 && x < level.width && z < level.height;

export async function createLiveLevel(opts: LiveLevelOptions): Promise<LiveLevel> {
  registerRoguelikeEffects(registerBillboardEffect);
  const { container, level, atlas, mode } = opts;
  // Preview objects are registered as game placements so dungeon.moveObject()
  // (pushed furniture) can find them; billboard() is only offered in onPlace.
  const placements = mode === "preview" ? objectsToPlacements(level, mode, opts.showHidden, atlas) : [];
  // BSP needs some room to work with; the generated layout is overwritten anyway.
  const game = createGame(container, {
    dungeon: {
      width: level.width, height: level.height, seed: 1,
      onPlace: ({ place }) => {
        // billboard() spreads its options into the placement, so forcedYaw (fixed-angle sprites,
        // see PinnedPlacement) and the effect stack get through even though the pinned core's option
        // type doesn't list them yet.
        for (const { x, z, type, spriteMap, id, offsetX, offsetZ, offsetY, yaw, scale, meta, forcedYaw, effects, tint, tintStrength } of placements)
          place.billboard(x, z, type, spriteMap!, { id, offsetX, offsetZ, offsetY, yaw, scale, meta, ...(forcedYaw !== undefined ? { forcedYaw } : {}), ...(effects ? { effects } : {}), ...(tint ? { tint, ...(tintStrength !== undefined ? { tintStrength } : {}) } : {}) } as Parameters<typeof place.billboard>[4]);
      },
    },
    player: {
      x: opts.player?.x ?? Math.floor(level.width / 2),
      z: opts.player?.z ?? Math.floor(level.height / 2),
      facing: facingToYaw(opts.player?.facing ?? 0),
      hp: 20, maxHp: 20, attack: 2, defense: 1, speed: 5,
    },
  });
  await game.generate();
  writeLevelToOutputs(game.dungeon.outputs!, level);
  if (mode === "preview") {
    applyPreviewRules(game.dungeon.outputs!, level);
    // Visible pits start sunk; hidden ones sink when revealed (revealObject). Edit mode shows the authored floor.
    sinkPitFloors(game.dungeon.outputs!, level, sunkenPitCells(level, () => false));
  }
  resetAtomicFog(game, level);
  applySurfacePaint(game, surfacePaintFor(level, opts.tiles, atlas, { illusions: mode === "preview" }));

  // Set only while dispatchHover runs; the renderer's click callback writes what it found here instead of clicking.
  let hoverProbe: { info: { cx: number; cz: number; entityId?: string } | null } | null = null;
  /** Is a client (page) point over the game canvas? atomic-core's pick has no bounds check of its own. */
  const onCanvas = (clientX: number, clientY: number) => {
    const r = renderer.canvas.getBoundingClientRect();
    return clientX >= r.left && clientX < r.right && clientY >= r.top && clientY < r.bottom;
  };
  /**
   * Time base of every visual-only animation here (and of the billboard effect clock), so
   * setFrozen() can stop them all. Made before the renderer, whose frames may read it.
   */
  const animClock = createFreezableClock();
  /** Late-bound: the LiveLevel's own removeObject (the death driver ends a death with it). */
  let removeObjectNow: (id: string) => void = () => {};
  /** Preview: slain monsters playing their death effect (playDeath), by placement id. */
  const deaths = createDeathDriver({
    now: () => animClock.now(),
    placementsOf: (id) => (game.dungeon.objects as ObjectPlacement[]).filter((p) => p.id === id),
    // The party sprite has no object to remove: it is hidden (and its finished effect kept for cancelPartyDeath).
    remove: (id) => { if (id === PARTY_SPRITE_ID) hideParty(); else removeObjectNow(id); },
    keep: (id) => id === PARTY_SPRITE_ID,
  });
  /**
   * Preview: floating damage / healing numbers (showFloatingText). Declared before the renderer
   * because the click-through test needs it from the first rebuild; its deps are only called later.
   */
  const floating = createFloatingTextDriver({
    now: () => animClock.now(),
    anchorOf: (id) => (id === PARTY_SPRITE_ID ? partyPlacement ?? undefined : removed.has(id) ? undefined : (game.dungeon.objects as ObjectPlacement[]).find((p) => p.id === id)),
    topOf: (p) => {
      const tile = p.spriteMap?.layers?.[0]?.tile;
      if (typeof tile !== "string" || !tile || tile === BLANK_SPRITE) return null;
      const pivotY = atlas.packed.getByName(tile)?.pivot?.y ?? 0;
      const c = (atlas.spriteSize(tile)?.h ?? TILE) / BILLBOARD_FRAME_PX;
      // The opaque top: the group is (1 - pivot.y + offsetY) cells up, the frame's bottom edge c/2 below it, and it grows up c * scale.
      return 1 - pivotY + (p.offsetY ?? 0) - c / 2 + c * (p.scale ?? 1) * (1 - topPadding(atlas, tile));
    },
    glyph: (name) => {
      if (!atlas.packed.getByName(name)) return null;
      const frameSize = atlas.spriteSize(name) ?? { w: TILE, h: TILE };
      // The frame's bottom edge on the floor: group = 1 - pivot.y + offsetY, bottom = group - c/2 (whatever the scale).
      return { frameSize, baseOffsetY: (atlas.packed.getByName(name)?.pivot?.y ?? 0) - 1 + frameSize.h / BILLBOARD_FRAME_PX / 2 };
    },
    right: () => screenRight(game.player.facing),
    ceiling: CEILING_CELLS,
    add: (ps) => {
      (game.dungeon.objects as ObjectPlacement[]).push(...ps);
      renderer.setObjects(game.dungeon.objects.filter((o) => !(o.id && removed.has(o.id))));
    },
    remove: (ps) => {
      const gone = new Set(ps);
      const list = game.dungeon.objects as ObjectPlacement[];
      list.splice(0, list.length, ...list.filter((o) => !gone.has(o)));
      renderer.setObjects(list.filter((o) => !(o.id && removed.has(o.id))));
    },
  });
  const renderer = createDungeonRenderer(container, game, {
    effectClock: () => animClock.now(),
    packedAtlas: atlas.packed,
    tileNameResolver: atlas.resolver,
    wallTile: atlas.wallTile,
    floorTile: atlas.floorTile,
    ceilTile: atlas.ceilTile,
    // No `topTile` default: surfacePaintFor resolves every cell's top (None included) into `top` paint.
    // Edit: solid caps always (they replace the rock lid), open caps behind the Tops toggle
    // (setTopsVisible). Preview: both, unless Graphics "Draw tops in play" is off (setTopsDrawn).
    topVisibility: mode === "edit" ? { solid: true, open: false } : { solid: opts.graphics?.drawTops !== false, open: opts.graphics?.drawTops !== false },
    // The rock lids stand at the same heights as caps, so they need the sides between them too.
    allTopSides: mode === "edit",
    tileSize: TILE_SIZE,
    ceilingHeight: CEILING_HEIGHT,
    offsetFactor: OFFSET_FACTOR,
    // Palette-safe lighting: tiles swap to pre-drawn light-level variants.
    lightingMode: "shaded", //"paletteBands",
    renderSize: opts.renderSize,
    pixelRatio: opts.pixelRatio,
    canvas: opts.canvas,
    paletteCheck: opts.paletteCheck ? { palette: [...opts.paletteCheck.palette], tolerance: opts.paletteCheck.tolerance } : null,
    // Bump lighting from the texture pack's heights (null = no normal mapping, the unchanged shader).
    // No bumpLightRise: atomic-core's default of half a tile above the camera is the raised torch.
    normalAtlas: atlas.normals,
    // The extra walls around open sky are lit like the wall below them (atomic-core's default is 1.3).
    outsideLight: { brightness: 1 },
    bumpAmount: clampBumpAmount(opts.bumpAmount ?? opts.graphics?.bumpAmount ?? 1),
    mipmaps: mode === "preview" && opts.graphics?.mipmaps === true, // authoring shows the true texels
    ...(mode === "edit"
      ? {
          cameraMode: "topDown" as const, topDownHeight: 40, ...EDIT_FOG, lerpFactor: 0.35,
          // One band covering the whole map: every cell shows its brightest art.
          // Keep it level-sized — atomic-core scans a (2r+1)² square around each light.
          paletteBands: { variantPattern: TILE_VARIANT_PATTERN, brushes: itemBrushesFor(atlas), bands: [level.width + level.height] },
        }
      : {
          cameraMode: "firstPerson" as const, ...firstPersonView(opts.graphics, itemBrushesFor(atlas), opts.level.background),
          // Only real inner corners darken. A strength of 0 still builds the corner data, for setCornerShading.
          ambientOcclusionMode: "corners" as const, ambientOcclusion: clampCornerShading(opts.graphics?.cornerShading),
          // While dispatchHover probes, the pick is only recorded: nothing is clicked.
          ...(opts.onClick
            ? {
                onCellClick: (e: MouseEvent, info: { cx: number; cz: number; entityId?: string }) => {
                  const hit = { cx: info.cx, cz: info.cz, entityId: info.entityId };
                  if (hoverProbe) { hoverProbe.info = hit; return; }
                  opts.onClick!(hit, e);
                },
              }
            : {}),
        }),
  });
  // The sky shows wherever nothing is drawn: past open-sky cells. atomic-core doesn't own a texture it is given.
  const skyTexture = mode === "preview" && opts.sky ? buildSkyTexture(opts.sky, level.background ?? DEFAULT_BACKGROUND) : null;
  if (skyTexture) void renderer.setSkybox({ faces: skyTexture });
  // Billboard click targets are one-sided in atomic-core. A camera-facing billboard always shows its
  // front, but a pinned one (Fixed facing furniture, the axe, a tripwire) seen from behind lets the
  // click straight through to the cell beyond ("Out of reach"). Make them two-sided after every rebuild.
  const setObjects = renderer.setObjects.bind(renderer);
  // A dying monster's billboard is click-through (its death effect plays on; clicks land on its cell).
  const noPick = (id: string) => deaths.has(id) || floating.isNumber(id);
  // Billboards draw from this level's atlas, not from the first one the page loaded (see syncBillboardAtlas).
  const billboardAtlas = new THREE.Texture(atlas.packed.texture as HTMLCanvasElement);
  billboardAtlas.magFilter = THREE.NearestFilter;
  billboardAtlas.minFilter = THREE.NearestFilter;
  billboardAtlas.needsUpdate = true;
  const syncBillboards = () => {
    syncBillboardPicks(renderer.scene, noPick);
    syncBillboardAtlas(renderer.scene, billboardAtlas);
  };
  renderer.setObjects = (objects) => { setObjects(objects); syncBillboards(); };
  // Doors and surface sprites are drawn without the floor's paint (see syncDetachedOverlays).
  const noOverlay = new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType);
  noOverlay.needsUpdate = true;
  const setDoors = renderer.setDoors.bind(renderer);
  renderer.setDoors = (doors) => { setDoors(doors); syncDetachedOverlays(renderer.scene, noOverlay); };
  const addLayer = renderer.addLayer.bind(renderer);
  renderer.addLayer = (spec) => {
    const handle = addLayer(spec);
    syncDetachedOverlays(renderer.scene, noOverlay);
    return handle;
  };
  // The renderer only snaps its camera into place (and builds geometry) on a
  // 'turn' event, and generate()'s own turn fired before it existed — replay one.
  await game.events.emit("turn", { turn: 0 });
  const setLights = (lights: readonly CellLight[]) => {
    if (mode === "preview") renderer.setCellLighting({ ambient: level.ambientLight ?? 1, lights: [...lights] });
  };
  setLights([]); // the ambient light applies from the first frame
  renderer.rebuild();
  syncBillboards();

  const caps = mode === "edit" ? createRockCaps(renderer.scene, atlas) : null;
  caps?.sync(level, opts.tiles);
  // Editing markers go in overlayScene, drawn after the palette check (never checked); the rock
  // caps are the edit view's look for solid cells, so they stay in the checked scene.
  const flat = mode === "edit" ? createFlatMarkers(renderer.overlayScene, atlas) : null;
  let objectStyle: "flat" | "upright" = mode === "edit" ? "flat" : "upright";
  /** Preview: objects taken out of play (slain monsters, vanished destroyed furniture). */
  const removed = new Set<string>();
  /** Preview: objects that no longer block their cell (setObjectBlocking false: destroyed furniture left as debris). */
  const unblocked = new Set<string>();
  /** Preview: objects added mid-session (addObject), so cell recomputes can see them. */
  const addedObjects = new Map<string, PlacedObject>();
  /**
   * Preview: cell index → how the illusion shown there blocks it: a blocking solid wall is
   * "opaque", a see-through barrier "object" (light passes); absent = it adds nothing.
   */
  const shownIllusions = new Map<number, CellBlock>();
  if (mode === "preview") {
    for (const o of level.objects) {
      if (o.x < 0 || o.z < 0 || o.x >= level.width || o.z >= level.height) continue;
      const i = o.z * level.width + o.x;
      const look = shownIllusionLook(o, level, i);
      const block = look && illusionCellBlock(look, illusionBlocks(o));
      if (block && block !== "open" && shownIllusions.get(i) !== "opaque") shownIllusions.set(i, block);
    }
  }
  /** Idle sway (section 8): per-placement animation state (see SwayerEntry), keyed by placement id. */
  const sway = new Map<string, SwayerEntry>();
  /** Running blade slides (the serrated disc), by placement id. */
  const slides = new Map<string, SlideEntry>();
  /**
   * Rolling furniture whose sprite is still behind: the cells it has yet to glide through, by placement
   * id. The last one is where the piece really is (see liveCellOf); `next`: the animClock time of the next glide.
   */
  const rolling = new Map<string, { cells: { x: number; z: number }[]; next: number }>();
  /** Spinning blades by placement id: the sprite they spin from, when the spin began and the pose last drawn. */
  const spins = new Map<string, { tile: string; base: string; turn: number; start: number; pose: number }>();
  const SPIN_POSES: readonly SpriteRotation[] = [0, 90, 180, 270];
  const SPIN_STEP_MS = 90;

  /**
   * Turn each spinning blade to the pose its clock calls for. Poses turn the plain sprite by the
   * blade's own Rotate plus the spin step. Changed poses share one billboard rebuild per frame.
   */
  function stepSpins(now: number) {
    const changed: [ObjectPlacement, string][] = [];
    for (const [id, s] of spins) {
      const p = game.dungeon.objects.find((o) => o.id === id) as ObjectPlacement | undefined;
      if (!p || removed.has(id)) { spins.delete(id); continue; }
      const pose = Math.floor((now - s.start) / SPIN_STEP_MS) % SPIN_POSES.length;
      if (pose === s.pose) continue;
      s.pose = pose;
      const rot = ((s.turn + SPIN_POSES[pose]) % 360) as SpriteRotation;
      changed.push([p, pose === 0 ? s.tile : rotatedSprite(s.base, rot, (n) => !!atlas.packed.getByName(n))]);
    }
    if (changed.length) swapBillboardTiles(changed);
  }

  /** Add or refresh one placement's sway/lunge bookkeeping (monsters, NPCs, or sway-enabled decorations). */
  function upsertSwayer(o: PlacedObject) {
    if (mode !== "preview") return;
    if (o.kind !== "monster" && o.kind !== "npc" && !(o.kind === "decoration" && swayEnabled(o))) return;
    const artOverride = artFacingOf(o);
    const art = spriteFacing(atlas.spriteAttributes(spriteForObject(o, undefined, undefined, { editor: true }) ?? BLANK_SPRITE), artOverride);
    const base = { offsetX: o.offsetX ?? 0, offsetZ: o.offsetZ ?? 0 };
    const hops = swayHopsOf(o);
    // A dying monster stands still (a lunge already under way still finishes).
    const swayOn = deaths.has(o.id) ? false : o.kind === "monster" || o.kind === "npc" ? swayEnabled(o) : true;
    const e = sway.get(o.id);
    if (e) {
      const unpin = e.artOverride === "auto" && artOverride !== "auto";
      e.swayOn = swayOn; e.hops = hops; e.art = art; e.artOverride = artOverride; e.base = base; e.obj = o;
      if (unpin) setFlip(o.id, false); // a fixed Art faces shows the art as drawn, at once
    }
    else sway.set(o.id, { seed: hashId(o.id), swayOn, hops, art, artOverride, base, frozen: 0, glideUntil: null, glideDir: null, lungeStart: null, lungeDir: { x: 0, z: 0 }, attackStart: null, attackPeak: 0, attackFlipped: false, obj: o });
  }

  /** Rebuild sway bookkeeping from the document's objects; drop entries for placements that are gone. */
  function refreshSwayers(lv: Level) {
    if (mode !== "preview") { sway.clear(); return; }
    for (const o of lv.objects) {
      if (!isShown(o, mode, opts.showHidden ?? false) || effectiveDisplay(lv, o) !== "billboard" || removed.has(o.id)) continue;
      upsertSwayer(o);
    }
    // Runtime-only spawns (addObject, e.g. a released monster) aren't in lv.objects; only drop an
    // entry once its placement is actually gone (removeObject, or never existed any more).
    const live = new Set(game.dungeon.objects.map((p) => p.id).filter((id): id is string => !!id));
    for (const id of [...sway.keys()]) if (!live.has(id) || removed.has(id)) sway.delete(id);
  }

  /** Drop a billboard and re-add it with a different layer tile (atomic-core caches billboards by id). */
  function swapBillboardTile(p: ObjectPlacement, tile: string) {
    swapBillboardTiles([[p, tile]]);
  }

  /** swapBillboardTile for several placements with a single rebuild. */
  function swapBillboardTiles(swaps: readonly [ObjectPlacement, string][]) {
    const visible = () => game.dungeon.objects.filter((o) => !(o.id && removed.has(o.id)));
    const swapped = new Set(swaps.map(([p]) => p));
    renderer.setObjects(visible().filter((o) => !swapped.has(o as ObjectPlacement)));
    // Same placement objects: the effect stack survives hit flashes, hurt / dead looks, damage stages.
    for (const [p, tile] of swaps) retilePlacement(p, tile, atlas.spriteSize(tile) ?? { w: TILE, h: TILE }, restingOffsetY(p, tile));
    renderer.setObjects(visible());
    // A sliding blade changes frame mid-glide: keep it where the glide has it.
    for (const [p] of swaps) if (p.id && slides.has(p.id)) applySlide(p, slides.get(p.id)!, animClock.now());
  }

  /**
   * `tile` turned by the object's Rotate setting, for a billboard look set after it was placed
   * (opened loot, a lever's other state, a revealed trap). Blank frames and names that already
   * carry a rotation or mirror (a blade's frames are turned by the session) pass through.
   */
  function turnedLook(id: string, tile: string): string {
    if (tile === BLANK_SPRITE || tile.includes("~rot") || tile.endsWith(FLIP_SUFFIX)) return tile;
    const o = shownLevel.objects.find((k) => k.id === id);
    return o ? rotatedSprite(tile, spriteRotationOf(o), (n) => !!atlas.packed.getByName(n)) : tile;
  }

  /**
   * The offsetY that anchors a billboard showing `tile` (floor or ceiling) plus its own offsetY;
   * a sliding blade's is its recessed one (`meta.recess`, see objectsToPlacements).
   */
  function restingOffsetY(p: ObjectPlacement, tile: string): number {
    const own = typeof p.meta?.offsetY === "number" ? p.meta.offsetY : 0;
    const recess = (p.meta?.recess as { y: number } | undefined)?.y ?? 0;
    return anchoredOffsetY(atlas, tile, p.scale ?? 1, verticalAnchor(p.meta?.anchor)) + own - recess;
  }

  /** How far out (0..1) a slide is at `now`, eased in and out. */
  const slideAt = (s: SlideEntry, now: number): number => {
    const u = Math.min(1, Math.max(0, (now - s.start) / SLIDE_MS));
    return s.from + (s.to - s.from) * u * u * (3 - 2 * u);
  };

  /** Put a sliding placement where its glide has it at `now`. */
  function applySlide(p: ObjectPlacement, s: SlideEntry, now: number) {
    const f = slideAt(s, now);
    const tile = p.spriteMap?.layers?.[0]?.tile;
    p.offsetX = s.base.x + s.vec.x * f;
    p.offsetZ = s.base.z + s.vec.z * f;
    if (typeof tile === "string") p.offsetY = restingOffsetY(p, tile) + s.vec.y * f;
  }

  /**
   * Advance every running slide. Recessed ones that have arrived are dropped, switching to their
   * `thenTile` (the recessed look) now that they're out of sight.
   */
  function stepSlides(now: number) {
    for (const [id, s] of slides) {
      const p = game.dungeon.objects.find((o) => o.id === id) as ObjectPlacement | undefined;
      if (p) applySlide(p, s, now);
      if (s.to !== 0 || now - s.start < SLIDE_MS) continue;
      slides.delete(id);
      if (s.thenTile !== undefined) {
        looks.set(id, s.thenTile);
        if (p) swapBillboardTile(p, s.thenTile);
      }
    }
  }

  /** Glide each rolling sprite on to its next cell. A queue plays out in about two glides, however long it is. */
  function stepRolls(now: number) {
    for (const [id, r] of rolling) {
      if (now < r.next) continue;
      const c = r.cells.shift();
      if (c) game.dungeon.moveObject(id, c.x, c.z);
      if (r.cells.length) r.next = now + Math.min(GLIDE_MS, (2 * GLIDE_MS) / (r.cells.length + 1));
      else rolling.delete(id);
    }
  }

  /**
   * Flip (or unflip) a billboard placement's sprite horizontally: idle-sway facing and the
   * glide-facing hook both go through this (a lunge leaves flipX as idle sway left it, per the
   * plan's Open Questions).
   *
   * SHIPPED APPROACH (the plan's documented "Engine fallback"). atomic-core, at the version this
   * repo depends on, has no render-time flip flag, so `placeholderAtlas.ts` bakes a horizontally
   * mirrored copy of every placeholder/texture-pack sprite into the atlas, named "<name>~flipX"
   * (`FLIP_SUFFIX`). This swaps the billboard's layer tile between the normal and mirrored name,
   * reusing the remove-and-readd path `setObjectSprite` already uses for second looks (opened
   * loot, etc.) — cheap here because a flip only happens a few times a minute per monster, at
   * sway turnarounds, not every frame.
   *
   * FUTURE: atomic-core's `billboardSprites.ts` now has a real `flipX` flag on
   * `ObjectPlacement`/`EntityBase`, read every frame by the billboard's own `update()` with no
   * rebuild at all, not yet in a release this project uses. Once it is, replace this whole
   * function's body with `p.flipX = flipped;` and the `~flipX` atlas mirrors can be dropped.
   */
  function setFlip(id: string, flipped: boolean) {
    const p = game.dungeon.objects.find((o) => o.id === id) as ObjectPlacement | undefined;
    const layer = p?.spriteMap?.layers?.[0];
    if (!p || !layer || typeof layer.tile !== "string") return;
    const base = swayTile(layer.tile, false);
    const mirrored = swayTile(layer.tile, true);
    const want = flipped && atlas.packed.getByName(mirrored) ? mirrored : base;
    if (layer.tile === want) return;
    swapBillboardTile(p, want);
  }

  /** Doors with an `openPane`, with the open/locked state their sprite was last set for. */
  const openDoors = new Map<string, { props: Record<string, unknown>; open: boolean; locked: boolean }>();
  /**
   * Swap the pane sprite of open-sprite doors whose state changed. Only the changed doors' meshes
   * are rebuilt (atomic-core's setDoors diffs by id), so other doors mid-slide keep animating.
   * Declared before the first stepAnimate() call, which runs it synchronously.
   */
  function watchOpenDoors() {
    if (!openDoors.size) return;
    let changed: Set<string> | null = null;
    for (const [id, st] of openDoors) {
      const d = game.dungeon.doors.list.find((k) => k.id === id);
      if (!d || !doorStateChanged(st, d)) continue;
      st.open = !!d.open;
      st.locked = !!d.locked;
      const v = d.visual as { paneTile?: string; paneTileLocked?: string };
      v.paneTile = doorPaneTile(st.props, st.open, false);
      v.paneTileLocked = doorPaneTile(st.props, false, true);
      (changed ??= new Set()).add(id);
    }
    if (changed) {
      const gone = changed;
      renderer.setDoors(game.dungeon.doors.list.filter((d) => !gone.has(d.id)));
      renderer.setDoors(game.dungeon.doors.list);
      syncDoorPicks(renderer.scene, game.dungeon.doors.list);
    }
  }
  /** Per-door open snapshot: picks are re-synced only when one changed (or a door appeared). */
  let pickKey = "";
  function watchDoorPicks() {
    const list = game.dungeon.doors.list;
    if (!list.length) return;
    let key = "";
    for (const d of list) key += d.open ? "1" : "0";
    key += ":" + list.length;
    if (key === pickKey) return;
    pickKey = key;
    syncDoorPicks(renderer.scene, list);
  }
  // door-state fires synchronously with the change, so the sprite is right on the next draw; the
  // per-frame call below is only a cheap fallback for state changed without an event.
  const onDoorState = () => {
    watchOpenDoors();
    watchDoorPicks();
  };
  game.events.on("door-state", onDoorState);

  /** Sprite overrides for objects whose look changed in play (flipped levers, opened loot). */
  const looks = new Map<string, string | null>();
  let shownLevel = level;
  // Level.hideOuterWalls, in play and in Tilt; the straight-down view keeps them, to edit. Checked every frame
  // because atomic-core rebuilds its meshes on its own (a cell dug out, a turn change).
  renderer.scene.onBeforeRender = () => {
    const o = game.dungeon.outputs;
    if (o) syncOuterWalls(renderer.scene, objectStyle === "upright" && !!shownLevel.hideOuterWalls, { width: o.width, height: o.height, tileSize: TILE_SIZE, solid: o.textures.solid.image.data as Uint8Array });
    stepRain();
  };
  // Rain over the open sky cells (Level.rain), in play and in Tilt; the straight-down view leaves it out, to edit.
  const rainFade = mode === "preview" ? firstPersonView(opts.graphics) : null;
  const rain = createRain(renderer.scene, TILE_SIZE, rainFade ? { near: rainFade.fogNear, far: rainFade.fogFar } : undefined);
  let rainOverride: boolean | null = null;
  let rainKey = "";
  /** Something under the rain may have changed (a turn passed, a cell opened, the level was edited). */
  let rainStale = true;
  const staleRain = () => { rainStale = true; };
  game.events.on("turn", staleRain);
  game.events.on("cell-solid-changed", staleRain);
  function stepRain() {
    const look = objectStyle === "upright" ? rainShown(shownLevel.rain, rainOverride) : null;
    const o = game.dungeon.outputs;
    const { x, z } = game.player;
    const key = look && o ? `${look.amount}|${look.speed}|${look.colour}|${rainFade ? `${x},${z}` : ""}` : "";
    if (key !== rainKey || (rainStale && key)) {
      rainKey = key;
      rainStale = false;
      if (!look || !o) rain.clear();
      else {
        const solid = o.textures.solid.image.data as Uint8Array;
        const floor = o.textures.floorHeightOffset!.image.data as Uint8Array, ceil = o.textures.ceilingHeightOffset!.image.data as Uint8Array;
        const wet = fluid?.shown;
        const eyeCells = eyeFromOffset({ x: 0, y: opts.graphics?.cameraOffsetY, z: 0 }).height;
        rain.set({
          width: o.width, height: o.height, tileSize: TILE_SIZE,
          isSky: (i) => !solid[i] && ceil[i] === 0,
          groundY: (i) => Math.max((floor[i] - 128) * STEP, wet && wet.mass[i] > 0 ? (wet.floorElevation[i] + fluidLevel(wet.mass[i], FLUID_LEVELS_PER_STEP) / FLUID_LEVELS_PER_STEP) * STEP : -Infinity),
          // Well above the eye in play; in Tilt no higher than the rooms need.
          topY: rainFade ? Math.max(0, floorY(shownLevel, x, z)) + (eyeCells + 4) * TILE_SIZE : 2 * TILE_SIZE,
          ...(rainFade ? { around: { x, z, radius: rainFade.fogFar / TILE_SIZE } } : {}),
        }, look);
      }
    }
    if (key) rain.step(animClock.now(), mode === "preview" ? (level.ambientLight ?? 1) : 1);
  }

  /** An attack-sprite monster's atlas name, if its attackSprite prop is set and the atlas has it. */
  function attackTileOf(st: SwayerEntry): string | null {
    const o = st.obj;
    const name = o && o.kind === "monster" && typeof o.props.attackSprite === "string" ? o.props.attackSprite : "";
    if (!name || !atlas.packed.getByName(name)) return null;
    return name;
  }

  /** Put a billboard back on its idle look: a look set in play (looks), else its placed sprite. */
  function showIdleLook(id: string, mirrored: boolean) {
    const p = game.dungeon.objects.find((o) => o.id === id) as ObjectPlacement | undefined;
    if (!p) return;
    const st = sway.get(id);
    let tile: string;
    if (looks.has(id)) {
      const look = looks.get(id)!;
      tile = look === null ? BLANK_SPRITE : turnedLook(id, look);
    } else {
      const o = st?.obj ?? shownLevel.objects.find((k) => k.id === id);
      const look = o ? spriteForObject(o, undefined, undefined, { editor: false }) : null;
      tile = look === null ? BLANK_SPRITE : rotatedSprite(look, o ? spriteRotationOf(o) : 0, (n) => !!atlas.packed.getByName(n));
    }
    const m = mirrored ? swayTile(tile, true) : tile;
    swapBillboardTile(p, mirrored && atlas.packed.getByName(m) ? m : tile);
  }

  /** End (or cancel) an attack-sprite sequence: offsets back to base, idle look and mirror state restored. */
  function endAttack(id: string, st: SwayerEntry, p: ObjectPlacement) {
    st.attackStart = null;
    p.offsetX = st.base.offsetX;
    p.offsetZ = st.base.offsetZ;
    showIdleLook(id, st.attackFlipped);
  }

  /**
   * Preview: the party sprite. Its placement is runtime-only (pushed onto game.dungeon.objects, never
   * in level.objects) and only exists when it can be seen: the camera offset is fixed for the live
   * level's lifetime, so a hidden sprite is simply never created. Its cell and offsets are getters
   * reading the renderer's tweened camera position, so atomic-core evaluates them inside its own
   * frame, after moving the camera: the sprite can't lead or lag it.
   */
  const partyCfg = mode === "preview" ? usablePartySprite(opts.partySprite, (n) => !!atlas.packed.getByName(n)) : null;
  const partyGraphics = opts.graphics ?? DEFAULT_GRAPHICS;
  let partyPlacement: ObjectPlacement | null = null;
  let partyState: PartySpriteState = "normal";
  let partyBefore: Exclude<PartySpriteState, "dead"> = "normal";
  let partyFlashStart: number | null = null;
  /** The party sprite is hidden (its death effect finished, or hidePartySprite): drawn blank until cancelPartyDeath. */
  let partyGone = false;
  function hideParty() {
    partyGone = true;
    stepParty(animClock.now());
  }
  if (partyCfg && partySpriteVisible({ x: partyGraphics.cameraOffsetX, y: partyGraphics.cameraOffsetY, z: partyGraphics.cameraOffsetZ })) {
    const tile = partyCfg.normal;
    const p = {
      id: PARTY_SPRITE_ID, type: "party", scale: 1,
      offsetY: groundOffsetY(atlas, tile),
      meta: { kind: "party", offsetY: 0, anchor: "floor" },
      spriteMap: { frameSize: atlas.spriteSize(tile) ?? { w: TILE, h: TILE }, layers: [{ tile }] },
    } as unknown as ObjectPlacement;
    const pose = () => partyPose(renderer.getCameraPosition());
    Object.defineProperties(p, {
      x: { enumerable: true, get: () => pose().x },
      z: { enumerable: true, get: () => pose().z },
      offsetX: { enumerable: true, get: () => pose().offsetX },
      offsetZ: { enumerable: true, get: () => pose().offsetZ },
    });
    if (partyCfg.effects?.length) setPlacementFx(p, partyCfg.effects);
    setPlacementTint(p, partyCfg.tint ? cleanTint(partyCfg.tint, partyCfg.tintStrength) : null);
    (game.dungeon.objects as ObjectPlacement[]).push(p);
    partyPlacement = p;
  }

  /** Show the party sprite's tile for now: its look, or blank mid-flash. Swaps (one rebuild) only on a change. */
  function stepParty(now: number) {
    if (!partyPlacement || !partyCfg) return;
    let blank = partyGone;
    if (deaths.has(PARTY_SPRITE_ID)) partyFlashStart = null; // the death starts clean on the dead tile
    if (partyFlashStart !== null && !partyGone) {
      const b = partyFlashBlank(now - partyFlashStart);
      if (b === null) partyFlashStart = null;
      else blank = b;
    }
    const want = blank ? BLANK_SPRITE : partySpriteTile(partyCfg, partyState, partyBefore);
    if (partyPlacement.spriteMap?.layers?.[0]?.tile !== want) swapBillboardTile(partyPlacement, want);
  }

  /**
   * Effect stacks set at runtime (setObjectEffects), by placement base id (an object id, `item:<uid>`
   * or PARTY_SPRITE_ID). Re-applied to placements created later in this level (re-adds, tripwire
   * redraws, items dropped again before pickup).
   */
  const fxOverrides = new Map<string, SpriteEffect[]>();
  /** The floor items addItems drew, by uid: their instance look is the authored fallback of setTint / setEffects. */
  const floorItems = new Map<string, ItemFound>();
  /** The id an override is keyed by: a tripwire cell's placement id without its `#cell<i>`. */
  const fxBaseId = (id: string) => {
    const i = id.indexOf(TRIPWIRE_CELL_SEP);
    return i >= 0 ? id.slice(0, i) : id;
  };
  /** Tints set at runtime (setObjectTint), by placement base id, re-applied like the stacks above. */
  const tintOverrides = new Map<string, RuntimeTint>();
  /** Pressure plate state tints (setObjectStateTint) by object id; null = show the authored tint. */
  const stateTints = new Map<string, Tint | null>();
  /** Put a runtime override (if any) on freshly created placements: its effect stack and its tint. */
  const applyFxOverrides = (ps: readonly ObjectPlacement[]) => {
    for (const p of ps) {
      if (!p.id) continue;
      const base = fxBaseId(p.id);
      const o = fxOverrides.get(base);
      if (o) setPlacementFx(p, o, base);
      deaths.decorate(p, base);
      if (stateTints.has(base)) {
        const so = objectOf(base);
        if (so) setPlacementTint(p, stateTints.get(base) ?? tintOf(so));
      }
      const t = tintOverrides.get(base);
      if (t) setPlacementTint(p, cleanTint(t.tint, t.strength));
    }
  };
  /** Dissolve play start times by `placementId|fxId`, with the play settings they started under. */
  const dissolveStarts = new Map<string, { start: number; play: unknown; dur: unknown }>();
  /**
   * Preview, per frame: every dissolve whose play isn't "none" gets its amount from the freezable
   * clock (dissolveAmountAt). Its start is when the driver first saw it, reset when play or
   * duration changes.
   */
  function stepDissolves(now: number) {
    const seen = new Set<string>();
    for (const p of game.dungeon.objects as FxPlacement[]) {
      const fx = placementFx(p);
      if (!fx || !p.effects || !p.id) continue;
      fx.forEach((e, i) => {
        if (e.type !== "dissolve" || e.params.play === "none" || !e.params.play) return;
        const key = `${p.id}|${e.id}`;
        seen.add(key);
        let st = dissolveStarts.get(key);
        if (!st || st.play !== e.params.play || st.dur !== e.params.durationMs) {
          st = { start: now, play: e.params.play, dur: e.params.durationMs };
          dissolveStarts.set(key, st);
        }
        const core = p.effects![i];
        if (core?.params) core.params.amount = dissolveAmountAt(e, now - st.start);
      });
    }
    for (const k of [...dissolveStarts.keys()]) if (!seen.has(k)) dissolveStarts.delete(k);
  }

  let animFrame = 0;
  let animLastNow = 0;
  /**
   * Preview fluid surface (setFluid): `shown` is the field the surface draws (its own mass and type
   * copies, the source's solid mask and elevation), eased from `from` to the source's masses.
   */
  let fluid: {
    handle: VoxelFluidSurfaceHandle;
    /** The core looks last given to the surface (JSON), so an unchanged look isn't re-sent. */
    lookKey: string;
    source: FluidField;
    shown: FluidField;
    from: Float32Array;
    to: Float32Array;
    types: Uint8Array;
    start: number;
    ms: number;
    easing: boolean;
    /** The ease fraction last drawn (paused: unchanged, so nothing is redrawn). */
    lastT: number;
    /** The sea sheet eased from (what was drawn) and to; null = none. */
    fromSea: SeaSheet | null;
    toSea: SeaSheet | null;
    /** The eased sheet as last drawn, in levels; null = none. */
    seaSurface: number | null;
    /** By core id: the type and its underwater colour; null for one that doesn't flow (and id 0). */
    under: ({ id: string; colour: string } | null)[];
  } | null = null;
  /** Ease the drawn fluid depths one frame (see setFluid). */
  function stepFluidEase(now: number) {
    const f = fluid;
    if (!f || !f.easing) return;
    const t = f.ms > 0 ? Math.min(1, (now - f.start) / f.ms) : 1;
    if (t === f.lastT) return;
    f.lastT = t;
    lerpMasses(f.from, f.to, t, f.shown.mass);
    f.seaSurface = f.fromSea || f.toSea ? easeSea(f.shown.mass, f.fromSea, f.toSea, t, f.shown.floorElevation) : null;
    if (t >= 1) {
      f.shown.cellType.set(f.types);
      f.easing = false;
    }
    f.shown.version++;
    f.handle.sync();
  }

  /** Draw a fluid field, easing from what is drawn now (see setFluid). */
  function drawFluid(field: FluidField, { types, looks, solidChanged, easeMs, falls, pours, sea }: Parameters<LiveLevel["setFluid"]>[1]) {
    const n = field.width * field.height;
    const prev = fluid;
    const rebuild = !prev || solidChanged || prev.source !== field || prev.shown.mass.length !== n;
    // Ease from what is drawn now; a cell whose type changes (newly wet) starts from 0.
    const from = new Float32Array(n);
    const oldTypes = prev && prev.shown.mass.length === n ? prev.shown.cellType.slice() : null;
    if (prev && oldTypes) {
      for (let i = 0; i < n; i++) {
        const was = oldTypes[i], now = field.cellType[i];
        from[i] = !now || was === now ? prev.shown.mass[i] : 0;
      }
    }
    let shown: FluidField;
    let handle: VoxelFluidSurfaceHandle;
    const coreLooks = toCoreVoxelLooks(types, looks);
    const lookKey = JSON.stringify(coreLooks);
    if (rebuild) {
      prev?.handle.remove();
      shown = { ...field, cellType: new Uint8Array(n), mass: new Float32Array(n), isSolid: field.isSolid.slice(), floorElevation: field.floorElevation.slice() };
      const view = firstPersonView(opts.graphics, itemBrushesFor(atlas), opts.level.background);
      handle = createVoxelFluidSurface(renderer, shown, {
        tileSize: TILE_SIZE,
        // One floor-height step of the renderer (floorY): fluid units are floor steps.
        worldUnitsPerStep: STEP,
        levelsPerStep: FLUID_LEVELS_PER_STEP,
        looks: coreLooks,
        packedAtlas: atlas.packed,
        // The flow frames run on the preview's pausable clock.
        clock: () => animClock.now(),
        fogColor: view.fogColor,
        // The edit view has no fog.
        ...(mode === "edit" ? EDIT_FOG : { fogNear: view.fogNear, fogFar: view.fogFar }),
        // Foam fades on the same pausable clock.
        foamFadeMs: DEFAULT_FOAM_FADE_MS,
      });
    } else {
      shown = prev!.shown;
      handle = prev!.handle;
      if (prev!.lookKey !== lookKey) for (let id = 1; id <= 15; id++) handle.setLook(id, coreLooks[id] ?? null);
    }
    // Types switch at the start (a drying cell keeps its old type until the ease ends, so it fades out).
    for (let i = 0; i < n; i++) shown.cellType[i] = field.cellType[i] || (oldTypes ? oldTypes[i] : 0);
    // The sea eases as one sheet, from the one drawn now (mid-ease: every cell it still shows on).
    const toSea: SeaSheet | null = sea && sea.mask.length === n ? { surface: sea.surface, mask: sea.mask.slice() } : null;
    const fromSea = prev && oldTypes ? shownSea(prev) : null;
    if (fromSea || toSea) {
      const covered = toSea ? toSea.mask.indexOf(1) : -1;
      for (let i = 0; i < n; i++) {
        if (toSea?.mask[i]) shown.cellType[i] = field.cellType[i];
        else if (fromSea?.mask[i]) {
          // A bared cell stays sea until the ease ends; fluid that ran onto it rises from 0.
          shown.cellType[i] = covered >= 0 ? field.cellType[covered] : oldTypes?.[i] || field.cellType[i];
          from[i] = 0;
        }
      }
    }
    // Where fluid falls (foam and falling sheets) is set at the start of the ease; the sheets then follow the eased levels.
    handle.setFoam(falls && falls.length === n ? falls : null);
    handle.setPours(pours ?? null);
    fluid = { handle, lookKey, source: field, shown, from, to: field.mass.slice(), types: field.cellType.slice(), start: animClock.now(), ms: Math.max(0, easeMs ?? 0), easing: true, lastT: -1, fromSea, toSea, seaSurface: null, under: underwaterLooks(types, looks) };
    stepFluidEase(animClock.now());
  }

  /** The underwater view: its settings, what the pass was last given, and the fluid last reported to onUnderwater. */
  const underwater = {
    strength: clampUnderwater(opts.graphics?.underwater),
    sway: opts.graphics?.underwaterSway !== false,
    key: "",
    handle: null as VoxelFluidSurfaceHandle | null,
    reported: undefined as string | null | undefined,
  };
  const lookDir = new THREE.Vector3();
  /**
   * Drive atomic-core's underwater pass from the fluid drawn at the camera. The camera's matrices are
   * the last frame's, so the picture can lag one frame behind.
   */
  function stepUnderwater() {
    const f = fluid;
    if (!f) return;
    const cam = renderer.camera;
    const eye = lookDir.setFromMatrixPosition(cam.matrixWorld);
    const ex = eye.x / TILE_SIZE, ey = eye.y, ez = eye.z / TILE_SIZE;
    lookDir.setFromMatrixColumn(cam.matrixWorld, 2).negate();
    // Looking straight up or down there is no way ahead: the way the party faces.
    const flat = Math.hypot(lookDir.x, lookDir.z) < 1e-3;
    const yaw = game.player.facing;
    const s = f.shown;
    const c = cameraFluidCell(
      { x: ex, z: ez }, flat ? { x: -Math.sin(yaw), z: -Math.cos(yaw) } : { x: lookDir.x, z: lookDir.z }, { x: game.player.x, z: game.player.z },
      (x, z) => x >= 0 && z >= 0 && x < s.width && z < s.height && !s.isSolid[z * s.width + x],
    );
    const i = c ? c.z * s.width + c.x : -1;
    const levels = i >= 0 ? fluidLevel(s.mass[i], FLUID_LEVELS_PER_STEP) : 0;
    const type = levels > 0 ? f.under[s.cellType[i]] ?? null : null;
    const surfaceY = i >= 0 ? (s.floorElevation[i] + levels / FLUID_LEVELS_PER_STEP) * STEP : 0;
    const on = !!type && underwater.strength > 0 && underwaterState(cam, surfaceY) !== "above";
    const pixels = underwater.sway ? Math.max(1, Math.round((UNDERWATER_SWAY_PIXELS * (opts.renderSize?.height ?? 200)) / 200)) : 0;
    const under = type && ey < surfaceY ? type.id : null;
    // With the view turned off, a sliver of a cut still keeps the fluid's sides from hiding the walls.
    const cut = on ? UNDERWATER_LENS : under ? 0.001 : 0;
    const key = on ? `${surfaceY}|${type.colour}|${underwater.strength}|${pixels}` : String(cut);
    if (key !== underwater.key || f.handle !== underwater.handle) {
      underwater.key = key;
      underwater.handle = f.handle;
      renderer.setUnderwater(on ? { surfaceY, color: type.colour, murkDistance: UNDERWATER_MURK_CELLS * TILE_SIZE, strength: underwater.strength, swayPixels: pixels } : null);
      f.handle.setLensCut(cut);
    }
    if (under !== underwater.reported) {
      underwater.reported = under;
      opts.onUnderwater?.(under);
    }
  }
  /**
   * The idle-sway / glide-facing / lunge rAF loop (section 8). Runs continuously for the whole
   * preview session (cancelled on destroy()), like the toss loop but not gated on "something to
   * animate" since any swayer could start a hop or a lunge at any time.
   */
  function stepAnimate() {
    animFrame = requestAnimationFrame(stepAnimate);
    const now = animClock.now();
    // Clamp a huge dt after the tab was backgrounded, so a frozen clock can't jump wildly.
    const dt = animLastNow ? Math.min(now - animLastNow, 250) : 0;
    animLastNow = now;
    if (slides.size) stepSlides(now);
    if (rolling.size) stepRolls(now);
    if (spins.size) stepSpins(now);
    if (partyPlacement) stepParty(now);
    stepDissolves(now);
    if (deaths.size) deaths.step(now);
    if (floating.size) floating.step(now);
    if (fluid?.easing) stepFluidEase(now);
    if (fluid) stepUnderwater();
    watchOpenDoors();
    watchDoorPicks();
    if (!sway.size) return;
    const right = screenRight(game.player.facing);
    for (const [id, st] of sway) {
      const p = game.dungeon.objects.find((o) => o.id === id) as ObjectPlacement | undefined;
      if (!p || removed.has(id)) { sway.delete(id); continue; }

      if (st.attackStart !== null) {
        const elapsed = now - st.attackStart;
        if (elapsed >= ATTACK_TOTAL_MS) {
          endAttack(id, st, p);
        } else {
          st.frozen += dt;
          const d = attackRushAt(elapsed, st.attackPeak);
          p.offsetX = st.base.offsetX + st.lungeDir.x * d;
          p.offsetZ = st.base.offsetZ + st.lungeDir.z * d;
          continue;
        }
      }

      if (st.lungeStart !== null) {
        const elapsed = now - st.lungeStart;
        if (elapsed >= LUNGE_DEFAULTS.durationMs) {
          st.lungeStart = null;
        } else {
          st.frozen += dt;
          const d = lungeAt(elapsed, st.seed);
          p.offsetX = st.base.offsetX + st.lungeDir.x * d;
          p.offsetZ = st.base.offsetZ + st.lungeDir.z * d;
          continue;
        }
      }

      if (st.glideUntil !== null) {
        if (now >= st.glideUntil) {
          st.glideUntil = null;
          st.glideDir = null;
        } else {
          st.frozen += dt;
          p.offsetX = st.base.offsetX;
          p.offsetZ = st.base.offsetZ;
          if (st.glideDir !== null) setFlip(id, swayFlip(st.glideDir, st.art, st.artOverride));
          continue;
        }
      }

      if (!st.swayOn) {
        p.offsetX = st.base.offsetX;
        p.offsetZ = st.base.offsetZ;
        continue;
      }

      const frameW = p.spriteMap?.frameSize?.w ?? BILLBOARD_FRAME_PX;
      const scale = p.scale ?? 1;
      const { x, dir } = swayAt(now - st.frozen, st.seed, { hops: st.hops });
      // Pixel-snap to the sprite's own pixel grid, then sprite widths (source px) -> cells.
      const px = Math.round(x * frameW);
      const d = (px / BILLBOARD_FRAME_PX) * scale;
      p.offsetX = st.base.offsetX + right.x * d;
      p.offsetZ = st.base.offsetZ + right.z * d;
      setFlip(id, swayFlip(dir, st.art, st.artOverride));
    }
  }
  if (mode === "preview") stepAnimate();

  /** Surface-displayed objects (floor / wall / ceiling sprites). */
  const decals = createDecalLayers(renderer);
  /** Redraw every surface decal with the current looks and runtime tints (the one place that calls decalFaces). */
  const redrawDecals = () => decals.set(objectStyle === "flat" ? null : decalFaces(shownLevel, mode, opts.showHidden, looks, tintOverrides, stateTints));
  /** Hidden objects revealed in play (revealObject); drawn as if not hidden. */
  const revealed = new Set<string>();
  /** Edit mode, upright: how each billboard currently looks, to spot ones that need re-creating. */
  let shownLooks = new Map<string, string>();
  /** Preview: snapped tripwires (setSnapped): not drawn, sprite or line. */
  const snapped = new Set<string>();
  /** Preview: the party's cell, and the tripwires within one step of it (tripwireNear). */
  let partyCell = { x: game.player.x, z: game.player.z };
  let near = new Set<string>();
  const nearSet = (lv: Level) => new Set(lv.objects.filter((o) => isTripwire(o) && tripwireNear(o, partyCell)).map((o) => o.id));
  const wires = createTripwireLines(renderer.scene);
  const syncWires = (lv: Level) => {
    wires.set(lv, mode, opts.showHidden ?? false, snapped, near);
    wires.group.visible = !(mode === "edit" && objectStyle === "flat"); // the flat view keeps its floor marker
  };
  /** Preview: rebuild every tripwire sprite placement (one per cell) from what is drawn now. */
  const syncTripwireSprites = () => {
    const list = game.dungeon.objects as ObjectPlacement[];
    const isWire = (p: ObjectPlacement) => (p.meta as { trapType?: string } | undefined)?.trapType === "tripwire";
    const hidden = new Set(snapped);
    if (mode === "preview") for (const o of shownLevel.objects) if (isTripwire(o) && !near.has(o.id)) hidden.add(o.id);
    const drawn = withoutObjects(shownLevel, hidden);
    const fresh = objectsToPlacements({ ...drawn, objects: drawn.objects.filter(isTripwire) }, mode, opts.showHidden, atlas);
    applyFxOverrides(fresh);
    list.splice(0, list.length, ...list.filter((p) => !isWire(p)), ...fresh);
    renderer.setObjects(list.filter((p) => !(p.id && removed.has(p.id))));
  };
  /**
   * Preview: the first door sync applies the remembered states (`opts.doors`); later ones (objects,
   * cells, an illusion) keep each door's live open/locked state instead of resetting it.
   */
  let firstDoorSync = true;
  const resyncDoors = (lv: Level) => {
    const memory: DoorMemory | undefined = mode === "edit" ? undefined
      : firstDoorSync ? opts.doors
      : new Map(game.dungeon.doors.list.map((d) => [d.id, { open: !!d.open, locked: !!d.locked }]));
    firstDoorSync = false;
    syncDoors(game, renderer, lv, mode, memory);
    // Open-sprite doors for the per-frame watcher (none in edit mode, which always shows them closed).
    openDoors.clear();
    if (mode !== "edit") {
      for (const o of lv.objects) {
        if (!isDoor(o) || !doorHasOpenSprite(o.props)) continue;
        const d = game.dungeon.doors.list.find((k) => k.id === o.id);
        if (d) openDoors.set(o.id, { props: o.props, open: !!d.open, locked: !!d.locked });
      }
    }
  };
  const syncObjects = (given: Level) => {
    const lv = revealHidden(given, revealed);
    shownLevel = lv;
    staleRain();
    near = nearSet(lv);
    syncWires(lv);
    resyncDoors(lv);
    // The straight-down editor view shows everything as floor markers instead.
    redrawDecals();
    if (flat) flat.group.visible = objectStyle === "flat";
    if (objectStyle === "flat") {
      renderer.setObjects([]);
      shownLooks = new Map();
      flat?.sync(lv, tintOverrides);
    } else if (mode === "preview") {
      // Same objects dungeon.moveObject() mutates, so moves show up (and glide).
      renderer.setObjects(game.dungeon.objects.filter((o) => !(o.id && removed.has(o.id))));
    } else {
      flat?.group.clear();
      const placements = objectsToPlacements(lv, mode, opts.showHidden, atlas);
      // atomic-core caches billboards by id, so ones whose look changed (sprite,
      // scale, offsets) must be dropped before they're re-added.
      const looks = new Map(placements.map((p) => [p.id!, uprightSignature(p)]));
      const changed = [...looks].some(([id, look]) => shownLooks.has(id) && shownLooks.get(id) !== look);
      if (changed) renderer.setObjects(placements.filter((p) => shownLooks.get(p.id!) === looks.get(p.id!)));
      renderer.setObjects(placements);
      shownLooks = looks;
    }
    refreshSwayers(lv);
  };
  syncObjects(level);
  const overlays = createOverlays(renderer.overlayScene);

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hit = new THREE.Vector3();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  const spriteNames = new Set(atlas.spriteNames);
  /** Running toss animations, by placement; `ground` is the offsetY that rests it on the floor. */
  const tosses = new Map<ObjectPlacement, { start: number; from: { x: number; z: number }; to: { x: number; z: number }; ground: number }>();
  let tossFrame = 0;
  /** Put a placement at a continuous cell position (cell + sub-cell offset), resting on the floor. */
  const placeAt = (p: ObjectPlacement, x: number, z: number, ground: number) => {
    p.x = Math.floor(x);
    p.z = Math.floor(z);
    p.offsetX = x - p.x - 0.5;
    p.offsetZ = z - p.z - 0.5;
    p.offsetY = ground;
  };
  // atomic-core reads each placement's offsets every frame, so moving them animates without re-adding.
  // The cell (x/z) is fixed at the landing cell (billboards are keyed and lit by it); only offsets move.
  const stepTosses = () => {
    tossFrame = 0;
    const now = animClock.now();
    for (const [p, t] of tosses) {
      const u = (now - t.start) / TOSS_MS;
      if (u < 0) continue;
      const at = tossAt(u, t.from, t.to);
      p.offsetX = at.x - p.x - 0.5;
      p.offsetZ = at.z - p.z - 0.5;
      p.offsetY = t.ground + at.y;
      if (u >= 1) { placeAt(p, t.to.x, t.to.z, t.ground); tosses.delete(p); }
    }
    if (tosses.size) tossFrame = requestAnimationFrame(stepTosses);
  };
  const shownObjects = () => game.dungeon.objects.filter((o) => !(o.id && removed.has(o.id)));
  /** A level object (or one added mid-session) by id. */
  const objectOf = (id: string): PlacedObject | undefined => addedObjects.get(id) ?? shownLevel.objects.find((o) => o.id === id);
  /** Where an object stands now: the cell a rolling one has reached, else its placement's live cell (moved / pushed), else where the level put it. */
  const liveCellOf = (o: PlacedObject): { x: number; z: number } => {
    const roll = rolling.get(o.id)?.cells;
    if (roll?.length) return { ...roll[roll.length - 1]! };
    const p = game.dungeon.objects.find((k) => k.id === o.id);
    return p ? { x: p.x, z: p.z } : { x: o.x, z: o.z };
  };
  /**
   * Recompute an open cell's collider flags from everything still on it: a shown blocking
   * illusory wall (opaque) or see-through barrier (blocked, light passes), or a blocking object (furniture, loot, a live monster) at its live
   * position that hasn't been removed or unblocked (blocked, light passes). The party's own cell is
   * never blocked (it would be walled in).
   */
  function refreshCell(x: number, z: number) {
    const lv = shownLevel;
    if (x < 0 || z < 0 || x >= lv.width || z >= lv.height) return;
    const i = z * lv.width + x;
    const objects = [...lv.objects.filter((o) => !addedObjects.has(o.id)), ...addedObjects.values()];
    const party = game.player.x === x && game.player.z === z;
    const here = objects.filter((o) => {
      if (removed.has(o.id) || unblocked.has(o.id)) return false;
      const c = liveCellOf(o);
      return c.x === x && c.z === z;
    });
    const block: CellBlock = party ? "open"
      : shownIllusions.get(i) === "opaque" ? "opaque"
      : withSight(here.some(blocksCell) || shownIllusions.get(i) === "object" ? "object" : "open", here.some(blocksSightObject));
    setCellBlocked(game.dungeon.outputs!, lv, x, z, block);
  }

  function cellOnPlane(y: number): { x: number; z: number } | null {
    plane.constant = -y;
    if (!raycaster.ray.intersectPlane(plane, hit)) return null;
    return { x: Math.floor(hit.x / TILE_SIZE), z: Math.floor(hit.z / TILE_SIZE) };
  }

  const live: LiveLevel = {
    game,
    renderer,
    syncCells(lv, tiles) {
      writeLevelToOutputs(game.dungeon.outputs!, lv);
      applySurfacePaint(game, surfacePaintFor(lv, tiles, atlas, { illusions: mode === "preview" }));
      renderer.rebuild();
      resyncDoors(lv); // door frames sit at the cell's floor height
      caps?.sync(lv, tiles);
      if (objectStyle === "flat") flat?.sync(lv, tintOverrides); // decals follow floor heights
    },
    syncObjects,
    moveObject(id, x, z) {
      // A pushed vision blocker takes its opaque cell with it (the old cell goes back to open floor).
      const o = mode === "preview" ? objectOf(id) : undefined;
      const from = o && (blocksSightObject(o) || rolling.has(id)) ? liveCellOf(o) : undefined;
      rolling.delete(id);
      const moved = game.dungeon.moveObject(id, x, z);
      if (moved && from) {
        refreshCell(from.x, from.z);
        refreshCell(x, z);
      }
      return moved;
    },
    rollObject(id, x, z) {
      const o = mode === "preview" && !removed.has(id) ? objectOf(id) : undefined;
      if (!o) return false;
      const from = liveCellOf(o);
      if (!game.dungeon.objects.some((k) => k.id === id)) addedObjects.set(id, { ...o, x, z }); // a floor or wall sprite: only its blocked cell moves
      else {
        const r = rolling.get(id);
        if (r) r.cells.push({ x, z });
        else rolling.set(id, { cells: [{ x, z }], next: animClock.now() });
      }
      refreshCell(from.x, from.z);
      refreshCell(x, z);
      return true;
    },
    setObjectSprite(id, look) {
      looks.set(id, look);
      // Mid attack-sprite sequence: the attack frame stays up; the end-of-attack restore picks this look up.
      if (sway.get(id)?.attackStart != null) return;
      const tile = look === null ? null : turnedLook(id, look);
      if (tile === null) {
        const q = game.dungeon.objects.find((o) => o.id === id);
        if (q) swapBillboardTile(q as ObjectPlacement, BLANK_SPRITE);
        else redrawDecals();
        return;
      }
      const p = game.dungeon.objects.find((o) => o.id === id);
      if (!p) {
        // Not a billboard: a floor / wall / ceiling sprite.
        redrawDecals();
        return;
      }
      // Billboards are cached by id, so drop it and add it back with the new sprite.
      swapBillboardTile(p as ObjectPlacement, tile);
    },
    revealObject(id) {
      if (mode !== "preview" || revealed.has(id)) return;
      revealed.add(id);
      const o = shownLevel.objects.find((k) => k.id === id);
      if (o?.kind === "trap" && o.trapType === "pit" && o.props.hidden === true) {
        // A hidden pit that springs (or is spotted) sinks now, and the camera follows if the party stands in it.
        sinkPitFloors(game.dungeon.outputs!, shownLevel, sunkenPitCells({ ...shownLevel, objects: [o] }, () => true));
        renderer.rebuild();
        resyncDoors(shownLevel);
        renderer.setSnapCameraToFloor(true);
      }
      if (!o || o.props.hidden !== true || opts.showHidden) return; // already drawn
      shownLevel = revealHidden(shownLevel, revealed);
      const shown = shownLevel.objects.find((k) => k.id === id)!;
      if (isTripwire(shown)) { syncWires(shownLevel); syncTripwireSprites(); return; }
      if (effectiveDisplay(shownLevel, shown) === "billboard") {
        if (game.dungeon.objects.some((p) => p.id === id)) return;
        const p = objectsToPlacements({ ...shownLevel, objects: [shown] }, mode, opts.showHidden, atlas)[0];
        if (!p) return;
        (game.dungeon.objects as ObjectPlacement[]).push(p);
        renderer.setObjects(game.dungeon.objects.filter((q) => !(q.id && removed.has(q.id))));
        // Keep any look set while it was hidden (its current swing frame).
        if (looks.has(id)) { const look = looks.get(id); swapBillboardTile(p, look ? turnedLook(id, look) : BLANK_SPRITE); }
        // A sliding blade also has its slot decal to show.
        if (slotFace(shown)) redrawDecals();
      } else redrawDecals();
    },
    setSnapped(id, on) {
      if (mode !== "preview" || snapped.has(id) === on) return;
      const o = shownLevel.objects.find((k) => k.id === id);
      if (!o || !isTripwire(o)) return;
      if (on) snapped.add(id); else snapped.delete(id);
      syncWires(shownLevel);
      syncTripwireSprites();
    },
    setPartyCell(x, z) {
      if (mode !== "preview") return;
      partyCell = { x, z };
      const next = nearSet(shownLevel);
      if (next.size === near.size && [...next].every((id) => near.has(id))) return;
      near = next;
      syncWires(shownLevel);
      syncTripwireSprites();
    },
    addObject(o) {
      rolling.delete(o.id);
      addedObjects.set(o.id, o);
      // Back after a removeObject (a falling block's piece spawning again): forget the old placement,
      // its look and its blocking override, so it is drawn and blocks afresh.
      const list = game.dungeon.objects as ObjectPlacement[];
      const stale = list.findIndex((q) => q.id === o.id);
      if (stale >= 0) {
        list.splice(stale, 1);
        renderer.setObjects(list.filter((q) => !(q.id && removed.has(q.id))));
      }
      removed.delete(o.id);
      unblocked.delete(o.id);
      looks.delete(o.id);
      const p = objectsToPlacements({ ...shownLevel, objects: [o] }, mode, opts.showHidden, atlas)[0];
      if (p) {
        applyFxOverrides([p]);
        list.push(p);
        renderer.setObjects(list.filter((q) => !(q.id && removed.has(q.id))));
        upsertSwayer(o);
      }
      if (mode === "preview") refreshCell(o.x, o.z);
    },
    addItems(items, itemOpts) {
      // A placed Item (uid placed_<objectId>) uses its object's scale; dropped and spilled items stay 1.
      const placedItemScale = (uid: string, fx: number, fz: number): number => {
        if (!uid.startsWith("placed_")) return 1;
        const id = uid.slice(7);
        const o = shownLevel.objects.find((k) => k.id === id);
        // Only while it still lies on its placed cell: a picked-up and dropped item is plain size.
        return o && Math.floor(fx) === o.x && Math.floor(fz) === o.z ? scaleOf(o) : 1;
      };
      if (!items.length) return;
      const start = animClock.now();
      items.forEach((f, i) => {
        if (f.item.noSprite) return; // a placed Item set to "no sprite": on the floor, but not drawn
        const tile = spriteForItem(f.item, (n) => spriteNames.has(n));
        const p: ObjectPlacement = {
          id: ITEM_ID_PREFIX + f.item.uid,
          x: 0, z: 0, type: "item", scale: placedItemScale(f.item.uid, f.x, f.z),
          meta: { kind: "item", uid: f.item.uid },
          spriteMap: { frameSize: atlas.spriteSize(tile) ?? { w: TILE, h: TILE }, layers: [{ tile }] },
        };
        // A placed Item keeps its object's stack while on its placed cell; a runtime stack wins.
        // Else the item instance's (catalogue) look; see itemLook.
        floorItems.set(f.item.uid, f.item);
        const look = itemLook(shownLevel.objects, f.item, f.item.uid, f.x, f.z);
        const fx = fxOverrides.get(p.id!) ?? look.effects;
        if (fx.length) setPlacementFx(p, fx);
        // Likewise its tint: its object's while it lies on its placed cell, a runtime one wins.
        const ov = tintOverrides.get(p.id!);
        setPlacementTint(p, ov ? cleanTint(ov.tint, ov.strength) : look.tint);
        const ground = groundOffsetY(atlas, tile);
        placeAt(p, f.x, f.z, ground);
        const from = itemOpts?.tossFrom;
        if (from) {
          tosses.set(p, { start: start + i * TOSS_STAGGER_MS, from, to: { x: f.x, z: f.z }, ground });
          // Until its turn comes, wait at the start of the arc.
          const at = tossAt(0, from, { x: f.x, z: f.z });
          p.offsetX = at.x - p.x - 0.5;
          p.offsetZ = at.z - p.z - 0.5;
          p.offsetY = ground + at.y;
        }
        (game.dungeon.objects as ObjectPlacement[]).push(p);
      });
      renderer.setObjects(shownObjects());
      if (tosses.size && !tossFrame) tossFrame = requestAnimationFrame(stepTosses);
    },
    removeItems(uids) {
      const ids = new Set(uids.map((u) => ITEM_ID_PREFIX + u));
      for (const id of ids) { fxOverrides.delete(id); tintOverrides.delete(id); }
      for (const u of uids) floorItems.delete(u);
      const list = game.dungeon.objects as ObjectPlacement[];
      let changed = false;
      for (let i = list.length - 1; i >= 0; i--) {
        if (!list[i].id || !ids.has(list[i].id!)) continue;
        tosses.delete(list[i]);
        list.splice(i, 1);
        changed = true;
      }
      if (changed) renderer.setObjects(shownObjects());
    },
    moveBlocker(id, from, x, z) {
      if (removed.has(id)) return false;
      const outputs = game.dungeon.outputs!;
      const flags = outputs.textures.colliderFlags.image.data as Uint8Array;
      const a = from.z * outputs.width + from.x;
      if (!(outputs.textures.solid.image.data as Uint8Array)[a]) flags[a] = (flags[a] & ~IS_BLOCKED) | IS_WALKABLE;
      const b = z * outputs.width + x;
      flags[b] = (flags[b] & ~IS_WALKABLE) | IS_BLOCKED;
      outputs.textures.colliderFlags.needsUpdate = true;
      // Idle sway pauses for the glide (its own offsets would otherwise fight atomic-core's glide
      // tween) and faces the on-screen direction of travel; a straight-on move (toward/away from
      // the camera) keeps whatever facing it already had.
      const st = sway.get(id);
      if (st) {
        const right = screenRight(game.player.facing);
        const dot = (x - from.x) * right.x + (z - from.z) * right.z;
        st.glideDir = dot > 0 ? 1 : dot < 0 ? -1 : null;
        st.glideUntil = animClock.now() + GLIDE_MS;
        // A glide cancels a running attack sequence (it would fight the glide's offsets).
        const gp = game.dungeon.objects.find((o) => o.id === id) as ObjectPlacement | undefined;
        if (st.attackStart !== null && gp) endAttack(id, st, gp);
      }
      // Surface-displayed monsters aren't billboards; only billboards glide.
      return game.dungeon.moveObject(id, x, z);
    },
    lungeAttack(id, toward, { still = false } = {}) {
      const st = sway.get(id);
      const p = game.dungeon.objects.find((o) => o.id === id) as ObjectPlacement | undefined;
      if (!st || !p) return null;
      // Effective positions (cell + sub-cell offset), so the rush lines up with what's drawn.
      const target = toward ?? game.player;
      const dx = target.x - (p.x + st.base.offsetX), dz = target.z - (p.z + st.base.offsetZ);
      const len = Math.hypot(dx, dz) || 1;
      st.lungeDir = still ? { x: 0, z: 0 } : { x: dx / len, z: dz / len };
      const attackTile = attackTileOf(st);
      if (attackTile) {
        // Attack frame (turned and mirrored like the idle one) shows for the whole sequence; looks keeps the idle look.
        if (st.attackStart === null) {
          const cur = p.spriteMap?.layers?.[0]?.tile;
          const flipped = typeof cur === "string" && cur.includes(FLIP_SUFFIX);
          st.attackFlipped = flipped;
          // Face the attack frame the same way on screen as the idle one: idle art shows mirrored when flipped.
          const shown = flipped ? (st.art === "left" ? "right" : "left") : st.art;
          const attackArt = spriteFacing(atlas.spriteAttributes(attackTile), st.artOverride);
          const turned = turnedLook(id, attackTile);
          // A fixed Art faces never mirrors: the attack frame shows as drawn, like the idle one.
          const mirrored = st.artOverride === "auto" && attackArt !== shown ? swayTile(turned, true) : turned;
          swapBillboardTile(p, atlas.packed.getByName(mirrored) ? mirrored : turned);
        }
        st.lungeStart = null;
        st.attackPeak = rushPeak(Math.hypot(dx, dz));
        st.attackStart = animClock.now();
        return attackTile;
      }
      if (!still) st.lungeStart = animClock.now();
      return null;
    },
    removeObject(id) {
      const p = game.dungeon.objects.find((k) => k.id === id);
      const o = objectOf(id);
      if ((!p && !o) || removed.has(id)) return;
      const cell = o ? liveCellOf(o) : { x: p!.x, z: p!.z };
      rolling.delete(id);
      removed.add(id);
      sway.delete(id);
      if (p) renderer.setObjects(game.dungeon.objects.filter((k) => !(k.id && removed.has(k.id))));
      else if (mode === "preview") {
        // A floor / wall / ceiling sprite: draw nothing for it from now on.
        looks.set(id, null);
        redrawDecals();
      }
      if (mode === "preview") refreshCell(cell.x, cell.z);
    },
    setObjectBlocking(id, blocks) {
      if (mode !== "preview") return;
      const o = objectOf(id);
      if (!o) return;
      if (blocks) unblocked.delete(id); else unblocked.add(id);
      const c = liveCellOf(o);
      refreshCell(c.x, c.z);
    },
    slideObject(id, out, thenTile) {
      if (mode !== "preview") return;
      const o = shownLevel.objects.find((k) => k.id === id);
      if (!o) return;
      const now = animClock.now();
      const cur = slides.get(id);
      const vec = slideVector(o);
      const s: SlideEntry = {
        from: cur ? slideAt(cur, now) : 0, to: out, start: now,
        base: { x: (o.offsetX ?? 0) - vec.x, z: (o.offsetZ ?? 0) - vec.z }, vec,
        ...(out === 0 && thenTile !== undefined ? { thenTile } : {}),
      };
      slides.set(id, s);
      const p = game.dungeon.objects.find((k) => k.id === id) as ObjectPlacement | undefined;
      if (p) applySlide(p, s, now);
    },
    spinObject(id, on) {
      if (mode !== "preview") return;
      const cur = spins.get(id);
      const p = game.dungeon.objects.find((k) => k.id === id) as ObjectPlacement | undefined;
      if (!on) {
        if (!cur) return;
        spins.delete(id);
        if (p && cur.pose !== 0) swapBillboardTile(p, cur.tile);
        return;
      }
      const tile = p?.spriteMap?.layers?.[0]?.tile;
      if (cur || !p || typeof tile !== "string" || tile === BLANK_SPRITE) return;
      // The shown frame may already carry the blade's Rotate (`~rot90`): spin from the plain name.
      const m = /~rot(90|180|270)$/.exec(tile);
      spins.set(id, { tile, base: m ? tile.slice(0, m.index) : tile, turn: m ? Number(m[1]) : 0, start: animClock.now(), pose: 0 });
    },
    setIllusion(x, z, look, lv, occupant) {
      if (x >= 0 && z >= 0 && x < lv.width && z < lv.height) {
        const i = z * lv.width + x;
        const walls = lv.objects.filter((o) => o.x === x && o.z === z && isIllusoryWall(o));
        // As setIllusion's own rule: with the party on the cell the illusion doesn't block yet (the session blocks it once the party leaves).
        const block = walls.length ? illusionCellBlock(look, walls.some(illusionBlocks), occupant) : "open";
        if (block !== "open") shownIllusions.set(i, block); else shownIllusions.delete(i);
      }
      setIllusion(game.dungeon.outputs!, lv, x, z, look, occupant);
      renderer.rebuild();
      resyncDoors(lv);
    },
    setObjectStyle(style, lv) {
      if (mode !== "edit" || style === objectStyle) return;
      objectStyle = style;
      syncObjects(lv);
    },
    dispatchClick(clientX, clientY) {
      if (!opts.onClick || !onCanvas(clientX, clientY)) return;
      renderer.canvas.dispatchEvent(new MouseEvent("click", { clientX, clientY, button: 0, bubbles: false, cancelable: true }));
    },
    dispatchRightClick(clientX, clientY) {
      if (!opts.onClick || !onCanvas(clientX, clientY)) return;
      renderer.canvas.dispatchEvent(new MouseEvent("contextmenu", { clientX, clientY, button: 2, bubbles: false, cancelable: true }));
    },
    dispatchHover(clientX, clientY) {
      // Probes through atomic-core's click pick (its only raycast) with a non-bubbling contextmenu: no hover listener
      // runs on every native pointer move, and a host pointermove listener can't recurse into it.
      if (!opts.onClick || hoverProbe || !onCanvas(clientX, clientY)) return null;
      const probe: { info: { cx: number; cz: number; entityId?: string } | null } = { info: null };
      hoverProbe = probe;
      try {
        renderer.canvas.dispatchEvent(new MouseEvent("contextmenu", { clientX, clientY, button: 2, bubbles: false, cancelable: true }));
      } finally {
        hoverProbe = null;
      }
      return probe.info;
    },
    pick(clientX, clientY, lv) {
      const rect = container.getBoundingClientRect();
      ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, renderer.camera);
      // The first floor or wall top the ray meets, at any height. A wall's side, or a miss, falls through to the rest.
      const hit = pickCell(
        { origin: raycaster.ray.origin, dir: raycaster.ray.direction },
        {
          width: lv.width, height: lv.height, tileSize: TILE_SIZE,
          isSolid: (x, z) => !!lv.cells.solid[z * lv.width + x],
          surfaceY: (x, z) => (lv.cells.solid[z * lv.width + x] ? capY(lv, x, z) : floorY(lv, x, z)),
        },
      );
      if (hit) return hit;
      // Solid cells are picked on their top face (at their cap height, capY), open cells on their
      // (possibly raised) floor. A few passes settle which cell's cap the ray meets under a tilt.
      let top = cellOnPlane(CEILING_HEIGHT);
      for (let pass = 0; pass < 4 && top && inside(lv, top.x, top.z); pass++) {
        const next = cellOnPlane(capY(lv, top.x, top.z));
        if (!next || (next.x === top.x && next.z === top.z)) break;
        top = next;
      }
      if (top && inside(lv, top.x, top.z) && lv.cells.solid[top.z * lv.width + top.x]) return top;
      let c = cellOnPlane(0);
      if (c && inside(lv, c.x, c.z)) {
        const y = floorY(lv, c.x, c.z);
        if (y !== 0) c = cellOnPlane(y) ?? c;
      }
      return c;
    },
    setOverlay(name, cells, lv, behind) {
      overlays.set(name, cells, lv, behind);
    },
    setFrozen(on) {
      animClock.freeze(on);
      // Feature check: atomic-core has no pause hook yet (its own rAF loop keeps trap particles
      // moving); a release with setPaused takes effect here without further changes.
      (renderer as DungeonRenderer & { setPaused?: (paused: boolean) => void }).setPaused?.(on);
    },
    setObjectEffects(id, stack) {
      if (typeof id !== "string" || !id) return;
      const clean = stack === null ? null : normaliseEffects(stack);
      if (clean === null) fxOverrides.delete(id);
      else fxOverrides.set(id, clean);
      /** The authored stack for a placement id (null puts it back). */
      const authored = (pid: string): SpriteEffect[] => {
        if (pid === PARTY_SPRITE_ID) return partyCfg?.effects ?? [];
        if (pid.startsWith(ITEM_ID_PREFIX)) {
          const p = game.dungeon.objects.find((k) => k.id === pid);
          const uid = pid.slice(ITEM_ID_PREFIX.length);
          return p ? itemLook(shownLevel.objects, floorItems.get(uid), uid, p.x, p.z).effects : [];
        }
        const o = objectOf(pid);
        return o ? effectsOf(o) : [];
      };
      const want = clean ?? authored(id);
      // atomic-core reads `effects` off the placement every frame: no rebuild needed.
      for (const p of game.dungeon.objects) {
        if (!p.id || fxBaseId(p.id) !== id) continue;
        setPlacementFx(p, want, id);
        deaths.decorate(p, id); // a death effect stays last
      }
    },
    setObjectTint(id, tint) {
      if (typeof id !== "string" || !id) return;
      const clean = tint === null ? null : { tint: String(tint.tint), strength: Number(tint.strength) };
      if (clean === null) tintOverrides.delete(id);
      else tintOverrides.set(id, clean);
      /** The authored tint for a placement id (null puts it back). */
      const authored = (pid: string): Tint | null => {
        if (pid === PARTY_SPRITE_ID) return partyCfg?.tint ? cleanTint(partyCfg.tint, partyCfg.tintStrength) : null;
        if (pid.startsWith(ITEM_ID_PREFIX)) {
          const p = game.dungeon.objects.find((k) => k.id === pid);
          const uid = pid.slice(ITEM_ID_PREFIX.length);
          return p ? itemLook(shownLevel.objects, floorItems.get(uid), uid, p.x, p.z).tint : null;
        }
        const o = objectOf(pid);
        return o ? baseTint(o, stateTints) : null;
      };
      // A surface decal: its tint is a per-face attribute, so the decal layers are redrawn.
      const decalObject = objectOf(id);
      if (decalObject && effectiveDisplay(shownLevel, decalObject) !== "billboard") {
        redrawDecals();
        if (objectStyle === "flat") flat?.sync(shownLevel, tintOverrides);
        return;
      }
      const want = mergeRuntimeTint(authored(id), clean ?? undefined);
      // atomic-core reads `tint` off the placement every frame: no rebuild needed.
      for (const p of game.dungeon.objects) if (p.id && fxBaseId(p.id) === id) setPlacementTint(p, want);
      // A blade's slot decal takes its tint too.
      if (decalObject && slotFace(decalObject)) redrawDecals();
    },
    setObjectStateTint(id, tint) {
      if (typeof id !== "string" || !id) return;
      stateTints.set(id, tint); // kept even while the plate is hidden: it is drawn with this when revealed
      const o = objectOf(id);
      if (!o || !isPressurePlate(o)) return;
      if (effectiveDisplay(shownLevel, o) !== "billboard") {
        redrawDecals();
        return;
      }
      const want = mergeRuntimeTint(baseTint(o, stateTints), tintOverrides.get(id));
      for (const p of game.dungeon.objects) if (p.id && fxBaseId(p.id) === id) setPlacementTint(p, want);
    },
    setPaletteCheck(check) {
      if (check) renderer.setPaletteCheck([...check.palette], check.tolerance);
      else renderer.setPaletteCheck(null);
    },
    setTopsVisible(open) {
      if (mode === "edit") renderer.setTopVisibility({ solid: true, open: !!open });
    },
    setTopsDrawn(on) {
      if (mode === "preview") renderer.setTopVisibility({ solid: !!on, open: !!on });
    },
    setRainDrawn(on) {
      if (mode === "preview") rainOverride = on;
    },
    setBumpAmount(amount) {
      renderer.setBumpAmount(clampBumpAmount(amount));
    },
    setCornerShading(amount) {
      if (mode === "preview") renderer.setAmbientOcclusion(clampCornerShading(amount));
    },
    setMipmaps(on) {
      if (mode === "preview") renderer.setMipmaps(on);
    },
    setCameraPitch(degrees) {
      if (mode === "preview") renderer.setCameraPitch((-degrees * Math.PI) / 180);
    },
    setUnderwaterView(strength, swaying) {
      underwater.strength = clampUnderwater(strength);
      underwater.sway = swaying;
    },
    setLights,
    setPartyLook(state, before) {
      if (state !== "normal" && state !== "hurt" && state !== "dead") return;
      if (partyGone || deaths.has(PARTY_SPRITE_ID)) return; // hidden or dying: the look is kept until cancelPartyDeath
      partyState = state;
      if (before === "normal" || before === "hurt") partyBefore = before;
      else if (state !== "dead") partyBefore = state;
      stepParty(animClock.now());
    },
    flashParty() {
      if (!partyPlacement || partyGone || deaths.has(PARTY_SPRITE_ID)) return;
      partyFlashStart = animClock.now();
      stepParty(partyFlashStart);
    },
    playDeath(id, effect, onDone, opts) {
      const keep = opts?.keep === true;
      if (mode !== "preview") {
        if (!keep) removeObjectNow(id);
        onDone();
        return;
      }
      if (removed.has(id)) { onDone(); return; }
      // No placement to animate: remove it now, as an instant death would (deaths.play called onDone).
      if (!deaths.play(id, effect, onDone, keep)) { if (!keep) removeObjectNow(id); return; }
      const st = sway.get(id);
      if (st) st.swayOn = false;
      syncBillboardPicks(renderer.scene, noPick);
    },
    cancelDeath(id) {
      deaths.cancel(id);
    },
    playPartyDeath(effect, onDone) {
      if (!partyPlacement) return false;
      partyFlashStart = null;
      partyGone = false;
      stepParty(animClock.now()); // the dead tile is showing before the effect starts
      return deaths.play(PARTY_SPRITE_ID, effect, onDone);
    },
    cancelPartyDeath() {
      deaths.cancel(PARTY_SPRITE_ID);
      partyGone = false;
      stepParty(animClock.now());
    },
    hidePartySprite() {
      if (partyPlacement) hideParty();
    },
    showFloatingText(id, text, colour) {
      if (mode !== "preview" || typeof id !== "string" || !id) return false;
      return floating.show(id, text, colour);
    },
    setFluid(field, o) {
      if (mode === "preview") drawFluid(field, o);
    },
    syncSea(lv, types) {
      if (mode !== "edit") return;
      const shut: { x: number; z: number }[] = doorRecordsFor(lv).filter((d) => !d.open);
      for (const o of lv.objects) if (o.kind === "trap" && o.trapType === "illusoryWall" && illusionBlocks(o) && illusionLook(o) === "wall") shut.push(o);
      const next = editorSea(lv, types, shut);
      if (next && fluid && sameFluid(fluid.source, next.field) && fluid.lookKey === JSON.stringify(toCoreVoxelLooks(types, lv.fluidLooks))) return;
      fluid?.handle.remove();
      fluid = null;
      if (next) drawFluid(next.field, { types, looks: lv.fluidLooks, sea: next.sea });
      staleRain();
    },
    destroy() {
      fluid?.handle.remove();
      fluid = null;
      deaths.clear();
      floating.clear();
      partyPlacement = null;
      partyFlashStart = null;
      if (tossFrame) cancelAnimationFrame(tossFrame);
      tosses.clear();
      if (animFrame) cancelAnimationFrame(animFrame);
      sway.clear();
      slides.clear();
      spins.clear();
      openDoors.clear();
      game.events.off("door-state", onDoorState);
      overlays.dispose();
      wires.dispose();
      caps?.dispose();
      flat?.dispose();
      game.events.off("turn", staleRain);
      game.events.off("cell-solid-changed", staleRain);
      rain.dispose();
      renderer.destroy();
      skyTexture?.dispose();
      billboardAtlas.dispose();
      noOverlay.dispose();
      game.destroy();
    },
  };
  removeObjectNow = (id) => live.removeObject(id);
  return live;
}
