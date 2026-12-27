/**
 * What is standing in a cell the party couldn't enter, and the line for it. Pure (no DOM/atomic-core/editor
 * store); the session reports it through the `blocked` event.
 */
import type { CellRef, Level, PlacedObject } from "../model/types";
import { npcName } from "../traps/registry";
import type { Gone, Positions } from "./push";

/** What kind of thing is in the way. "ledge" = nothing stands there: the floor is too far up or down (Level.maxStep). */
export type BlockedBy = "furniture" | "chest" | "monster" | "npc" | "ledge";

/** The blocking decoration or loot standing on a cell (live positions), or null. `gone` skips destroyed furniture. */
export function standingAt(level: Level, positions: Positions, x: number, z: number, gone?: Gone): PlacedObject | null {
  return level.objects.find((o) => {
    if (o.kind !== "decoration" && o.kind !== "loot") return false;
    if (o.props.blocksMove === false || o.props.destroyed === true || gone?.(o.id)) return false;
    const p: CellRef = positions.get(o.id) ?? o;
    return p.x === x && p.z === z;
  }) ?? null;
}

export function blockedBy(o: PlacedObject): BlockedBy {
  if (o.kind === "npc" || o.kind === "monster") return o.kind;
  return o.kind === "loot" ? "chest" : "furniture";
}

/** The object's own Name (trimmed), or "" when it has none. */
const ownName = (o: PlacedObject): string => (typeof o.props.name === "string" ? o.props.name.trim() : "");

/** Its Name, else its type, else the kind of thing it is. */
export function blockerName(o: PlacedObject): string {
  if (o.kind === "npc") return npcName(o);
  return ownName(o) || String(o.props.type || blockedBy(o));
}

/** "The table is in the way", or "Grak is in the way" for an NPC or a named monster. */
export function blockedText(o: PlacedObject): string {
  if (o.kind === "npc") return `${npcName(o)} is in the way`;
  if (o.kind !== "monster") return `The ${blockerName(o)} is in the way`;
  const who = ownName(o) || `the ${blockerName(o)}`;
  return `${who.replace(/^./, (c) => c.toUpperCase())} is in the way`;
}
