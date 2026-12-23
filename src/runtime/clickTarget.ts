/**
 * What a click in the game view means. Pure (no DOM, atomic-core or session), so the session and
 * `clickAt` share one set of rules.
 */
import type { CellRef, Link, PlacedObject } from "../model/types";
import { displayOf, getTrapType, isDestructible, isRestPoint, isSign, isTriggerType, signReadOn } from "../traps/registry";
import { footprintCells, mountWallCell, onOpenSide } from "../traps/target";
import { objectEvents } from "../traps/linkEvents";
import { isGate } from "../traps/gates";

const same = (a: CellRef, b: CellRef) => a.x === b.x && a.z === b.z;

/**
 * A trigger the player fires by interacting: a lever, or one offering interact or tamper (a wall
 * button, a treasure tamper, or a trigger with a per-object legacy interact link; see
 * traps/linkEvents). `links`: the level's links.
 */
function interactTrigger(o: PlacedObject, links: readonly Link[]): boolean {
  if (o.kind !== "trap") return false;
  // A rest point is used by interacting (the session runs it).
  if (isRestPoint(o)) return true;
  const def = getTrapType(o.trapType);
  // Logic gates are never clicked: they follow their inputs.
  if (!def || !isTriggerType(def) || def.id === "receiver" || def.id === "glyph" || isGate(o)) return false;
  if (def.id === "lever") return true;
  const events = objectEvents(o, links);
  return events.includes("interact") || events.includes("tamper");
}

/** The interact-trigger wall objects (levers, wall buttons) mounted on the solid wall cell `cell`. `links`: the level's links. */
export function wallTriggerAt(objects: readonly PlacedObject[], links: readonly Link[], cell: CellRef): PlacedObject[] {
  return objects.filter((o) => interactTrigger(o, links) && displayOf(o) === "wall" && same(mountWallCell(o), cell));
}

/**
 * Decorations drawn on a surface rather than as a billboard that a click landing on `cell` (no
 * billboard hit) shows: Display wall ones mounted on that solid wall cell (the one opposite their
 * Facing), Display floor or ceiling ones standing on the cell. In placement order. `at` gives where
 * an object is now (pushed furniture moves); absent, its placed cell.
 */
export function surfaceDecorationsAt(objects: readonly PlacedObject[], cell: CellRef, at: (o: PlacedObject) => CellRef = (o) => o): PlacedObject[] {
  return objects.filter((o) => {
    if (o.kind !== "decoration") return false;
    const d = displayOf(o);
    if (d === "wall") return same(mountWallCell(movedTo(o, at)), cell);
    return d !== "billboard" && same(at(o), cell);
  });
}

/** `o` standing where `at` says it is now. */
const movedTo = (o: PlacedObject, at: (o: PlacedObject) => CellRef): PlacedObject => {
  const c = at(o);
  return c.x === o.x && c.z === o.z ? o : { ...o, x: c.x, z: c.z };
};

/**
 * Which decoration (furniture or a sign) a click means, if any: the decoration billboard it hit
 * (`entityId`), else one drawn on the clicked surface (`surfaceDecorationsAt`). A wall-display one
 * counts only with the party on its open side (in the half-plane on its Facing side, as for levers);
 * of those, the LAST `usable` one in `objects` order (e.g. in range and in view), else the last: the top
 * of the editor's stack wins, so "Send to top" decides the click. `objects` should
 * leave out what can't be clicked (destroyed furniture). Pure: the click rules (`resolveClick`) and
 * what the click then does (interact, or damage) are the caller's.
 */
export function clickedDecoration(
  objects: readonly PlacedObject[],
  hit: { cell: CellRef; entityId?: string },
  player: CellRef,
  opts: { at?: (o: PlacedObject) => CellRef; usable?: (o: PlacedObject) => boolean } = {},
): PlacedObject | undefined {
  if (hit.entityId !== undefined) {
    const o = objects.find((k) => k.id === hit.entityId);
    return o?.kind === "decoration" ? o : undefined;
  }
  const at = opts.at ?? ((k: PlacedObject) => k);
  const here = surfaceDecorationsAt(objects, hit.cell, at).filter((o) => displayOf(o) !== "wall" || onOpenSide(movedTo(o, at), player));
  return (opts.usable ? [...here].reverse().find(opts.usable) : undefined) ?? here[here.length - 1];
}

/**
 * Would a click (or interact) read this sign now? Its Read on is interact or both, it isn't
 * destroyed, and Repeats / Max reads allow another read (`reads` so far). False for anything that
 * isn't a sign. An adjacent-only sign is read by stepping beside it, never by a click.
 */
export function signClickReads(o: PlacedObject, state: { reads?: number; destroyed?: boolean } = {}): boolean {
  if (!isSign(o) || state.destroyed) return false;
  const mode = signReadOn(o);
  if (mode !== "interact" && mode !== "both") return false;
  const reads = state.reads ?? 0;
  const max = typeof o.props.maxReads === "number" && Number.isFinite(o.props.maxReads) ? Math.max(0, o.props.maxReads) : 0;
  return (o.props.repeat !== false || reads < 1) && (max === 0 || reads < max);
}

/**
 * Click damage (the "Click damages furniture" toggle): the id of the furniture a click smashes
 * instead of interacting, or undefined. Only an `interact` outcome converts (so reach, "Out of
 * reach", the paused inspect and doors, levers, loot and monsters stay as they are), and only when
 * damage is on (`damage` 1 or more) and `clicked` is destructible furniture (a decoration or sign,
 * or a falling-block piece) that isn't destroyed. Signs take damage instead of being read.
 */
export function smashTarget(kind: ClickKind, clicked: PlacedObject | undefined, state: { destroyed?: boolean } | undefined, damage: number): string | undefined {
  if (!(damage >= 1) || kind !== "interact" || !clicked || clicked.kind !== "decoration") return undefined;
  if (!isDestructible(clicked) || state?.destroyed) return undefined;
  return clicked.id;
}

/**
 * Does interacting use something the click landed on? Furniture, signs and loot standing on the
 * cell (`at` gives where an object is now: pushed furniture moves), an interact trigger covering
 * it (a rest point's own cell, whatever its display), or a wall trigger (lever, wall button, wall
 * rest point) mounted on the clicked wall (the one opposite its Facing).
 * Doors and monsters are checked separately. Wall triggers need the party on their open side: in the
 * party's own cell, or, with `remote` (the cell is neither faced nor the party's own: a click from a
 * distance), anywhere on the half-plane on the button's Facing side. `links`: the level's links
 * (which triggers are interact triggers).
 */
export function clickUses(objects: readonly PlacedObject[], links: readonly Link[], at: (o: PlacedObject) => CellRef, cell: CellRef, player: CellRef, remote = false): boolean {
  return objects.some((o) => {
    if (o.kind === "decoration" || o.kind === "loot") return same(at(o), cell);
    if (!interactTrigger(o, links)) return false;
    // A rest point's own cell counts whatever its display (a wall one may fall back to a billboard).
    if (isRestPoint(o) && footprintCells(o).some((c) => same(c, cell))) return true;
    if (displayOf(o) === "wall") {
      // Up close, the lever's own cell counts too (the faced cell, or the party's own).
      if (!remote && footprintCells(o).some((c) => same(c, cell))) return true;
      if (!same(mountWallCell(o), cell)) return false;
      return remote ? onOpenSide(o, player) : footprintCells(o).some((c) => same(c, player));
    }
    return footprintCells(o).some((c) => same(c, cell));
  });
}

/**
 * What a click does. "attack": a monster on one of the party's 4 orthogonal neighbours (the party
 * turns to face it and attacks). "too-far": a monster anywhere else in view and within the click
 * range (diagonals included): no attack, no turn. Beyond the range or out of view: "out-of-reach".
 * "talk": an NPC on the party's cell, an orthogonal neighbour, or within the click range and in view.
 */
export type ClickKind = "inspect" | "item" | "interact" | "disarm" | "attack" | "too-far" | "out-of-reach" | "talk" | "ignore";

export interface ClickInput {
  /** The session is paused: a click selects something to inspect and never interacts. */
  paused: boolean;
  player: CellRef;
  /** Unit step of the party's facing. */
  facing: CellRef;
  /** The cell the click landed on. */
  cell: CellRef;
  /** What was hit: nothing (floor, wall, ceiling), a floor item billboard, or another billboard or door. */
  entity: "none" | "item" | "other";
  /** A left click (right-click only picks up floor items). */
  primary: boolean;
  monsterAt: boolean;
  doorAt: boolean;
  /** Something to use sits on the cell: a door, loot, furniture, a lever or a monster. */
  occupied: boolean;
  /** The cell is within the click range (Chebyshev) and in view from the party's cell. */
  inRange: boolean;
  /** The clicked entity or cell is a disarmable trap in reach (`canDisarmNow`). Absent: false. */
  disarmAt?: boolean;
  /** An NPC stands on the clicked cell (absent: false). */
  npcAt?: boolean;
}

export function resolveClick(i: ClickInput): ClickKind {
  if (i.paused) return i.entity === "none" ? "ignore" : "inspect";
  if (i.entity === "item") return "item";
  if (!i.primary) return "ignore";
  if (i.npcAt) {
    const near = Math.abs(i.cell.x - i.player.x) + Math.abs(i.cell.z - i.player.z) <= 1;
    return near || i.inRange ? "talk" : "out-of-reach";
  }
  // A disarmable trap in reach is disarmed only when nothing else usable claims the click.
  const disarm = !!i.disarmAt && !i.occupied && !i.doorAt && !i.monsterAt;
  // A monster beside the party (no diagonals) is attacked, whichever way the party faces.
  if (i.monsterAt && Math.abs(i.cell.x - i.player.x) + Math.abs(i.cell.z - i.player.z) === 1) return "attack";
  const faced = i.cell.x === i.player.x + i.facing.x && i.cell.z === i.player.z + i.facing.z;
  if (faced) {
    if (disarm) return "disarm";
    return i.occupied || i.doorAt ? "interact" : "ignore";
  }
  if (i.cell.x === i.player.x && i.cell.z === i.player.z) {
    if (i.entity === "other" && i.occupied) return "interact";
    return disarm ? "disarm" : "ignore";
  }
  // Disarm reach is by adjacency (the side and behind cells), not click range.
  if (disarm) return "disarm";
  if (!i.inRange) return "out-of-reach";
  // A far cell in view: a monster is too far to attack; anything usable is used from here.
  if (i.monsterAt) return "too-far";
  return i.occupied || i.doorAt ? "interact" : "ignore";
}
