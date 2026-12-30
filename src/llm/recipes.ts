// Trap recipes for the LLM features: a recipe id, a room's slots, a hint and a strength 1..3 give the placed
// objects and links (fresh ids), choosing free cells in that room. Also placeSimple for a lone monster,
// decoration or loot, placeFloorItem for a loose item and placeKeyDoor for a door an item opens. Pure apart from newId. Cells used are added to ctx.taken so later placements avoid them.
import type { CellRef, Facing, Level, Link, LinkAction, LinkEvent, PlacedObject, Project } from "../model/types";
import { defaultProps, paramEdit, paramsFor } from "../traps/registry";
import { applySpan, newId } from "../model/ops";
import { FACING_STEP, hintPoint, isOpen, sortByPoint, wallSlotsAt, type Hint, type HintKind, type RoomSlots, type WallSlot } from "./slots";
import { avoidTerms, isAvoided, itemObjectProps, propsForNew } from "./catalogue";
import { closedCells, controlSpots, levelOrigin, lockedIn, sealedRoom } from "./reach";
import { occupancyOf, occupy, type Occupancy } from "./occupancy";
import { keepsWayClear, placeItems, type PlacedSpot, type Where } from "./placer";

export interface RecipeDef { id: string; label: string; description: string; tags: string[]; defaultHint: HintKind }

export const RECIPES: readonly RecipeDef[] = [
  { id: "plate-fires-gas-vent", label: "Gas vent", description: "A pressure plate sets off a gas vent (poison, sleep or acid).", tags: ["plate", "gas", "vent", "poison"], defaultHint: "center" },
  { id: "tripwire-fires-darts", label: "Dart trap", description: "A tripwire fires a volley of darts down a passage.", tags: ["tripwire", "darts", "projectile"], defaultHint: "wall" },
  { id: "plate-drops-falling-block", label: "Falling block", description: "A pressure plate drops a falling block on its victim.", tags: ["plate", "falling", "block"], defaultHint: "center" },
  { id: "tile-spike-trap", label: "Spike trap", description: "A hidden floor spike trap strikes whoever steps on it.", tags: ["spikes", "floor"], defaultHint: "center" },
  { id: "treasure-tamper-gas", label: "Trapped chest", description: "Opening a chest or sarcophagus releases a gas cloud.", tags: ["tamper", "gas", "poison", "treasure"], defaultHint: "corner" },
  { id: "glyph-burst", label: "Magical glyph", description: "A hidden magical glyph (fireball, sleep, lightning or teleport) triggers.", tags: ["glyph", "magic", "fire", "lightning", "sleep"], defaultHint: "center" },
  { id: "plate-opens-pit", label: "Pit trap", description: "A pressure plate opens a pit trap under the party.", tags: ["plate", "pit"], defaultHint: "center" },
  { id: "plate-opens-portcullis", label: "Plate-opened portcullis", description: "A pressure plate opens a door or portcullis.", tags: ["plate", "door", "portcullis"], defaultHint: "doorway" },
  { id: "lever-toggles-portcullis", label: "Lever portcullis", description: "A wall lever opens or closes a door or portcullis.", tags: ["lever", "door", "portcullis"], defaultHint: "doorway" },
];

/** The recipe with this id, or undefined (an own-property-safe lookup over the table). */
export function recipeById(id: unknown): RecipeDef | undefined {
  return typeof id === "string" ? RECIPES.find((r) => r.id === id) : undefined;
}

export interface Placement { objects: PlacedObject[]; links: Link[]; cells: number[] }
/** `placed` collects what this run has added, so later placements keep paths clear around it. */
export interface RecipeCtx { level: Level; project: Project; slots: RoomSlots; taken: Set<number>; rng: () => number; avoid: string[]; placed?: PlacedObject[] }

type Result = Placement | { error: string };

/** Strength rounded and clamped to 1..3; a non-number is 2. */
export function clampStrength(s: unknown): 1 | 2 | 3 {
  if (typeof s !== "number" || !Number.isFinite(s)) return 2;
  return Math.min(3, Math.max(1, Math.round(s))) as 1 | 2 | 3;
}

function trap(trapType: string, x: number, z: number, facing: Facing = 0): PlacedObject {
  return { id: newId("obj"), kind: "trap", x, z, facing, trapType, props: defaultProps(paramsFor("trap", trapType)) };
}

function link(from: PlacedObject, to: PlacedObject, action: LinkAction, event: LinkEvent): Link {
  return { id: newId("link"), from: from.id, to: to.id, action, event };
}

/** The first option not avoided, else the last option. */
function firstNotAvoided<T extends string>(options: readonly T[], avoid: readonly string[]): T {
  const terms = avoidTerms(avoid);
  return options.find((o) => !isAvoided([o], terms)) ?? options[options.length - 1];
}

/**
 * The free candidates in pick order: by distance to the point, or (no point) the list order rotated so it
 * starts at one of the first three free cells, chosen with the rng (as pickFree).
 */
function freeOrder<T extends CellRef>(ctx: RecipeCtx, cands: readonly T[], point: CellRef | null): T[] {
  const w = ctx.level.width;
  const free = cands.filter((c) => !ctx.taken.has(c.z * w + c.x));
  if (free.length === 0) return free;
  if (point) return sortByPoint(free, point);
  const start = Math.floor(ctx.rng() * Math.min(3, free.length));
  return [...free.slice(start), ...free.slice(0, start)];
}

const idx = (ctx: RecipeCtx, c: CellRef) => c.z * ctx.level.width + c.x;
const isFree = (ctx: RecipeCtx, c: CellRef) => isOpen(ctx.level, c.x, c.z) && !ctx.taken.has(idx(ctx, c));

/** Reserve the cells (deduped) and build the placement. */
function done(ctx: RecipeCtx, objects: PlacedObject[], links: Link[], cells: CellRef[]): Placement {
  const ids = [...new Set(cells.map((c) => idx(ctx, c)))];
  for (const i of ids) ctx.taken.add(i);
  (ctx.placed ??= []).push(...objects);
  return { objects, links, cells: ids };
}

function gasProps(props: Record<string, unknown>, s: 1 | 2 | 3, avoid: readonly string[]) {
  const gas = firstNotAvoided(["poison", "acid", "sleep", "mist (harmless)"] as const, avoid);
  props.gas = gas;
  props.damage = ["1d6", "2d6", "3d6"][s - 1];
  props.cloudSize = [5, 9, 15][s - 1];
  Object.assign(props, paramEdit("gas", "gas", gas));
}

/** The free doorways of the room with no door on them, nearest the point first. */
function doorCells(ctx: RecipeCtx, point: CellRef | null): CellRef[] {
  const doors = new Set(ctx.level.objects.filter((o) => o.kind === "trap" && o.trapType === "door").map((o) => idx(ctx, o)));
  return freeOrder(ctx, ctx.slots.doorway, point).filter((c) => !doors.has(idx(ctx, c)));
}

const NO_DOORWAY = "no doorway (single-width corridor mouth) into this room";

/**
 * A doorway to lock and a spot for its plate or lever on the party's side of it: a doorway that seals off a dead-end
 * room first, then the others. `pick` takes the control from the spots, nearest first.
 */
function doorWithControl<T extends CellRef>(
  ctx: RecipeCtx, point: CellRef | null, pick: (spots: CellRef[]) => T | undefined, noSpot: string,
): { door: CellRef; control: T } | { error: string } {
  const cells = doorCells(ctx, point);
  if (!cells.length) return { error: NO_DOORWAY };
  const objects = [...ctx.level.objects, ...(ctx.placed ?? [])];
  if (!levelOrigin({ ...ctx.level, objects })) return { error: "no player start, start room or stairs" };
  const closed = closedCells(ctx.level, objects);
  const sealing = new Set(cells.filter((cell) => {
    const r = lockedIn(ctx.level, objects, cell);
    return !!r && sealedRoom(ctx.level, closed, r.inside) !== null;
  }));
  for (const door of [...sealing, ...cells.filter((c) => !sealing.has(c))]) {
    const control = pick(controlSpots(ctx.level, objects, door, ctx.taken));
    if (control) return { door, control };
  }
  return { error: noSpot };
}

export function resolveRecipe(ctx: RecipeCtx, recipeId: string, hint: Hint | null, strength: number): Result {
  const def = recipeById(recipeId);
  if (!def) return { error: `unknown recipe ${recipeId}` };
  const s = clampStrength(strength);
  const effective: Hint = hint ?? { kind: def.defaultHint };
  // Wall and corner hints have no point to steer to: the rng picks among their own cells.
  const loose = effective.near === undefined && (effective.kind === "wall" || effective.kind === "corner");
  const point = loose ? null : hintPoint(ctx.level, ctx.slots, effective);
  const { slots } = ctx;

  /**
   * The anchor from the centre list (every floor cell, sorted from the middle; the hint point steers it), or
   * for a wall or corner hint from those cells, falling back to the centre list when none is free.
   */
  const centreAnchor = (fits: (c: CellRef) => boolean = () => true): CellRef | null => {
    const own = !loose ? [] : effective.kind === "corner" ? slots.corner : slots.wall;
    return freeOrder<CellRef>(ctx, own, null).find(fits) ?? freeOrder(ctx, slots.center, point).find(fits) ?? null;
  };
  const noCentre = { error: "no free center cell in this room" };

  switch (def.id) {
    case "plate-fires-gas-vent": {
      const c = centreAnchor();
      if (!c) return noCentre;
      const plate = trap("pressurePlate", c.x, c.z);
      const gas = trap("gas", c.x, c.z);
      gasProps(gas.props, s, ctx.avoid);
      return done(ctx, [plate, gas], [link(plate, gas, "activate", "enter")], [c]);
    }
    case "tripwire-fires-darts": {
      const walls = freeOrder<WallSlot>(ctx, slots.wall, point);
      if (walls.length === 0) return { error: "no free wall cell in this room" };
      for (const w of walls) {
        const step = FACING_STEP[w.facing];
        const c1 = { x: w.x + step.x, z: w.z + step.z };
        if (!isFree(ctx, c1)) continue;
        const c2 = { x: c1.x + step.x, z: c1.z + step.z };
        const useC2 = isFree(ctx, c2);
        const darts = trap("darts", w.x, w.z, w.facing);
        darts.props.damage = ["1d4", "1d6", "1d8"][s - 1];
        darts.props.count = ["1d3", "1d6", "2d4"][s - 1];
        const wire = trap("tripwire", c1.x, c1.z);
        applySpan(wire, "edge", c1, useC2 ? c2 : c1);
        return done(ctx, [darts, wire], [link(wire, darts, "activate", "enter")], useC2 ? [w, c1, c2] : [w, c1]);
      }
      return { error: "no wall with open floor in front" };
    }
    case "plate-drops-falling-block": {
      const c = centreAnchor();
      if (!c) return noCentre;
      const plate = trap("pressurePlate", c.x, c.z);
      const block = trap("fallingBlock", c.x, c.z);
      block.props.damage = ["1d6", "1d10", "2d10"][s - 1];
      return done(ctx, [plate, block], [link(plate, block, "activate", "enter")], [c]);
    }
    case "tile-spike-trap": {
      const c = centreAnchor();
      if (!c) return noCentre;
      const spikes = trap("spikes", c.x, c.z);
      spikes.props.damage = ["1d6", "2d6", "3d6"][s - 1];
      return done(ctx, [spikes], [], [c]);
    }
    case "treasure-tamper-gas": {
      const { blocked } = occupancyNow(ctx);
      const c = centreAnchor((cell) => keepsWayClear(ctx.level, slots.roomId, blocked, cell));
      if (!c) return { error: "no free cell that keeps the way through clear" };
      const type = firstNotAvoided(["chest", "sarcophagus"] as const, ctx.avoid);
      const loot: PlacedObject = {
        id: newId("obj"), kind: "loot", x: c.x, z: c.z, facing: 0,
        props: { ...propsForNew(ctx.project, "loot", type), gold: ["2d6", "3d6", "6d6"][s - 1] },
      };
      const tamper = trap("treasureTamper", c.x, c.z);
      tamper.props.container = type;
      const gas = trap("gas", c.x, c.z);
      gasProps(gas.props, s, ctx.avoid);
      return done(ctx, [loot, tamper, gas], [link(tamper, gas, "activate", "tamper")], [c]);
    }
    case "glyph-burst": {
      const c = centreAnchor();
      if (!c) return noCentre;
      const glyph = trap("glyph", c.x, c.z);
      const kind = firstNotAvoided(["fireball", "lightning", "sleep", "paralysis", "fear"] as const, ctx.avoid);
      Object.assign(glyph.props, paramEdit("glyph", "glyph", kind));
      if (kind === "fireball" || kind === "lightning") {
        glyph.props.damage = ["2d6", "3d6", "5d6"][s - 1];
      }
      return done(ctx, [glyph], [], [c]);
    }
    case "plate-opens-pit": {
      const c = centreAnchor();
      if (!c) return noCentre;
      const plate = trap("pressurePlate", c.x, c.z);
      const pit = trap("pit", c.x, c.z);
      applySpan(pit, "area", c, c);
      pit.props.depth = s;
      return done(ctx, [plate, pit], [link(plate, pit, "activate", "enter")], [c]);
    }
    case "plate-opens-portcullis": {
      const found = doorWithControl(ctx, point, (spots) => spots[0], "no reachable spot for the plate");
      if ("error" in found) return found;
      const { door: d, control: p } = found;
      const door = trap("door", d.x, d.z);
      door.props.startsLocked = true;
      const plate = trap("pressurePlate", p.x, p.z);
      plate.props.hidden = false;
      return done(ctx, [door, plate], [link(plate, door, "open", "enter")], [d, p]);
    }
    case "lever-toggles-portcullis": {
      const found = doorWithControl<WallSlot>(ctx, point, (spots) => wallSlotsAt(ctx.level, spots)[0], "no reachable wall for the lever");
      if ("error" in found) return found;
      const { door: d, control: l } = found;
      const door = trap("door", d.x, d.z);
      door.props.startsLocked = true;
      const lever = trap("lever", l.x, l.z, l.facing);
      return done(ctx, [door, lever], [link(lever, door, "open", "on"), link(lever, door, "close", "off")], [d, l]);
    }
    default:
      return { error: `unknown recipe ${recipeId}` };
  }
}

const SIMPLE_DEFAULT_HINT: Readonly<Record<"decoration" | "monster" | "loot", HintKind>> = { monster: "center", loot: "corner", decoration: "wall" };

const HINT_WHERE: Readonly<Record<Exclude<HintKind, "doorway">, Where>> = { wall: "wall", corner: "corner", center: "center", floor: "open" };

/** The level's occupancy plus what this run has placed and reserved. */
function occupancyNow(ctx: RecipeCtx): Occupancy {
  const occ = occupancyOf(ctx.level);
  for (const o of ctx.placed ?? []) occupy(occ, ctx.level, o);
  for (const i of ctx.taken) occ.solid.add(i);
  return occ;
}

/** Would a blocking piece on this cell leave the way through the context's room clear, around what this run has placed? */
export const spotKeepsWayClear = (ctx: RecipeCtx, c: CellRef): boolean => keepsWayClear(ctx.level, ctx.slots.roomId, occupancyNow(ctx).blocked, c);

/** One spot in the context's room from the furnishing placer, or null when it finds none (or the hint is `doorway`). */
export function placeByHint(ctx: RecipeCtx, key: string, kind: HintKind, blocks: boolean): PlacedSpot | null {
  if (kind === "doorway") return null;
  const occ = occupancyNow(ctx);
  const seed = Math.floor(ctx.rng() * 2 ** 31);
  return placeItems(ctx.level, ctx.slots.roomId, [{ key, count: 1, where: HINT_WHERE[kind], blocks }], seed, occ).spots.get(key)?.[0] ?? null;
}

/** One monster, decoration or loot in the room, at a free cell steered by the hint (a `doorway` hint becomes the kind's default). */
export function placeSimple(
  ctx: RecipeCtx, kind: "decoration" | "monster" | "loot", type: string, hint: Hint | null, extraProps?: Record<string, unknown>,
  /** Asked for the spot first, unless the hint is `near`. */
  pick?: (kind: Exclude<HintKind, "doorway">, blocks: boolean) => PlacedSpot | null,
): Result {
  let effective: Hint = hint ?? { kind: SIMPLE_DEFAULT_HINT[kind] };
  if (effective.kind === "doorway") effective = { kind: SIMPLE_DEFAULT_HINT[kind] };
  const props: Record<string, unknown> = { ...propsForNew(ctx.project, kind, type), ...extraProps };
  const blocks = kind !== "monster" && props.blocksMove !== false;
  let cell: CellRef | null = null;
  let facing: Facing = 0;
  if (effective.near === undefined) {
    const spot = (effective.kind !== "doorway" && pick?.(effective.kind, blocks)) || placeByHint(ctx, type, effective.kind, blocks);
    if (spot) {
      cell = spot;
      if (kind === "decoration" && (effective.kind === "wall" || effective.kind === "corner")) facing = spot.facing;
    }
  }
  // A `near` hint, or the placer found nothing: the nearest free cell to the hint's point that keeps the way clear.
  if (!cell) {
    const free = freeOrder(ctx, ctx.slots.center, hintPoint(ctx.level, ctx.slots, effective));
    if (free.length === 0) return { error: "no free cell in this room" };
    const { blocked } = occupancyNow(ctx);
    cell = blocks ? free.find((c) => keepsWayClear(ctx.level, ctx.slots.roomId, blocked, c)) ?? null : free[0];
    if (!cell) return { error: "it would block the way through this room" };
  }
  const o: PlacedObject = { id: newId("obj"), kind, x: cell.x, z: cell.z, facing, props };
  return done(ctx, [o], [], [cell]);
}

/** A catalogue item lying in the context's room, on a cell `allow` accepts. */
export function placeFloorItem(ctx: RecipeCtx, itemId: string, allow: (c: CellRef) => boolean = () => true): Placement | { error: string } {
  const spot = placeByHint(ctx, itemId, "floor", false);
  const cell: CellRef | undefined = spot && allow(spot) ? spot : freeOrder(ctx, ctx.slots.center, null).find(allow);
  if (!cell) return { error: "no free cell in this room" };
  const o: PlacedObject = { id: newId("obj"), kind: "item", x: cell.x, z: cell.z, facing: 0, props: itemObjectProps(ctx.project, itemId) };
  return done(ctx, [o], [], [cell]);
}

/** A locked door on this cell that the item opens. */
export function placeKeyDoor(ctx: RecipeCtx, cell: CellRef, keyItemId: string): Placement {
  const door = trap("door", cell.x, cell.z);
  door.props.startsLocked = true;
  door.props.keyItemIds = [keyItemId];
  return done(ctx, [door], [], [cell]);
}
