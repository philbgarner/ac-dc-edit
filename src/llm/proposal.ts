// The LLM proposal: rows of objects and links grouped by room, plus optional room-text changes, shown as a
// checkbox list and ghosts before Apply. applyProposalToLevel revalidates every checked row against the
// level as it is now (cells, taken cells, ids, links) and returns new arrays; it never mutates. Pure.
import type { CellRef, Level, Link, PlacedObject, Room, RoomType } from "../model/types";
import { CP437_CHARS, asciiCode } from "../engine/asciiGlyphs";
import { getTrapType } from "../traps/registry";
import { doorIsSafe } from "./keyDoor";
import { conflicts, objectCells, occupancyOf, occupy } from "./occupancy";
import { controlsReachable, levelOrigin } from "./reach";

export { objectCells };

/**
 * `note`: why some or all of a furnish row's pieces aren't placed (its objects may then be empty).
 * `keyRow`: The row holding this locked door's key. The door is only ever applied with it. (Its first object is the
 * door, and the named row's first object is the key.)
 */
export interface ProposalRow { key: string; roomId: number; label: string; objects: PlacedObject[]; links: Link[]; checked: boolean; note?: string; keyRow?: string }
export interface RoomTextChange { roomId: number; name?: string; type?: RoomType; description?: string; checked: boolean }
export interface Proposal { levelId: string; source: "generate" | "decorate" | "furnish"; title: string; notes: string; rows: ProposalRow[]; roomText: RoomTextChange[]; warnings: string[] }
export interface ApplyResult { objects: PlacedObject[]; links: Link[]; rooms: Record<number, Room>; applied: number; roomsChanged: number; skipped: string[] }

/** A room name the editor gave it ("Room 3"): the only names a proposal may replace. */
export const UNNAMED_ROOM = /^Room \d+$/;

const own = (rooms: Record<number, Room>, id: number): Room | undefined =>
  Object.prototype.hasOwnProperty.call(rooms, id) ? rooms[id] : undefined;

/** The row's locked door that one of its own links opens (a portcullis with its plate or lever). */
const linkedDoor = (row: ProposalRow): PlacedObject | undefined =>
  row.objects.find((o) => o.kind === "trap" && o.trapType === "door" && o.props.startsLocked === true && row.links.some((l) => l.to === o.id));

/** Check or uncheck these rows (in place). Checking a locked door checks its key; a door whose key is unchecked is unchecked too. */
export function checkRows(p: Proposal, keys: ReadonlySet<string>, checked: boolean): void {
  const named = p.rows.filter((r) => keys.has(r.key));
  for (const r of named) r.checked = checked;
  if (checked) {
    const needed = new Set(named.flatMap((r) => (r.keyRow === undefined ? [] : [r.keyRow])));
    for (const r of p.rows) if (needed.has(r.key)) r.checked = true;
  } else {
    const off = new Set(p.rows.filter((r) => !r.checked).map((r) => r.key));
    for (const r of p.rows) if (r.keyRow !== undefined && off.has(r.keyRow)) r.checked = false;
  }
}

/**
 * The level's lists with the proposal's checked rows added; rows that no longer fit are skipped with a reason. With
 * `itemIds` (the catalogue), a row placing an item that is no longer in it is skipped, and so is the door it opens.
 */
export function applyProposalToLevel(level: Level, p: Proposal, itemIds?: ReadonlySet<string>): ApplyResult {
  const objects = structuredClone(level.objects);
  const links = structuredClone(level.links);
  const rooms = structuredClone(level.rooms);
  const occ = occupancyOf(level);
  const ids = new Set(level.objects.map((o) => o.id));
  const skipped: string[] = [];
  let applied = 0;
  const { width, height } = level;
  const openAt = (c: CellRef) =>
    Number.isInteger(c.x) && Number.isInteger(c.z) && c.x >= 0 && c.z >= 0 && c.x < width && c.z < height && level.cells.solid[c.z * width + c.x] === 0;

  // Locked doors go last, so their keys are in place and every other row counts when checking the way to the key, plate
  // or lever: first those opened by a link, then those with a key.
  const appliedRows = new Map<string, ProposalRow>();
  const order = (r: ProposalRow) => (r.keyRow !== undefined ? 2 : linkedDoor(r) ? 1 : 0);
  for (const row of [0, 1, 2].flatMap((n) => p.rows.filter((r) => order(r) === n))) {
    if (!row.checked) continue;
    const roomName = own(level.rooms, row.roomId)?.name ?? `Room ${row.roomId}`;
    const skip = (reason: string) => skipped.push(`${row.label} (${roomName}): ${reason}`);
    const rowIds = new Set(row.objects.map((o) => o.id));
    const key = row.keyRow === undefined ? undefined : appliedRows.get(row.keyRow)?.objects[0];
    if (row.keyRow !== undefined && !key) { skip("its key wasn't placed"); continue; }
    if (itemIds && row.objects.some((o) => o.kind === "item" && !itemIds.has(String(o.props.itemId)))) { skip("the item was deleted from the catalogue"); continue; }
    if (row.objects.some((o) => !objectCells(o).every(openAt))) { skip("a cell is now solid or outside the level"); continue; }
    if (row.objects.some((o) => conflicts(occ, level, o))) { skip("a cell is now taken"); continue; }
    if (row.objects.some((o) => ids.has(o.id))) { skip("already applied"); continue; }
    if (row.links.some((l) => !rowIds.has(l.from) || !rowIds.has(l.to))) { skip("broken link"); continue; }
    if (key && !(row.objects[0] && doorIsSafe({ ...level, objects: [...objects, ...row.objects] }, row.objects[0], key))) {
      skip("its key can't be reached");
      continue;
    }
    const door = linkedDoor(row);
    if (door) {
      const after = [...objects, ...row.objects];
      if (!controlsReachable({ ...level, objects: after }, after, door, row.links)) {
        skip(levelOrigin({ ...level, objects: after }) ? "its plate or lever can't be reached" : "the level has no player start, start room or stairs");
        continue;
      }
    }
    for (const o of row.objects) {
      objects.push(structuredClone(o));
      occupy(occ, level, o);
      ids.add(o.id);
    }
    for (const l of row.links) links.push(structuredClone(l));
    appliedRows.set(row.key, row);
    applied++;
  }

  let roomsChanged = 0;
  for (const t of p.roomText) {
    if (!t.checked) continue;
    const room = own(rooms, t.roomId);
    if (!room) { skipped.push(`Room ${t.roomId} text: room was deleted`); continue; }
    const unnamed = UNNAMED_ROOM.test(room.name) && !room.description;
    let changed = false;
    if (t.name !== undefined || t.description !== undefined) {
      if (unnamed) {
        if (t.name !== undefined) room.name = t.name;
        if (t.description !== undefined) room.description = t.description;
        changed = true;
      } else {
        skipped.push(`${room.name} text: room was renamed`);
      }
    }
    if (t.type !== undefined && room.type === "none") {
      room.type = t.type;
      changed = true;
    }
    if (changed) roomsChanged++;
  }

  return { objects, links, rooms, applied, roomsChanged, skipped };
}

const KIND_GHOST: Readonly<Record<string, string>> = { monster: "M", decoration: "D", loot: "$", item: "i" };

/** The character a ghost shows: its ascii sprite's glyph, a trap's icon, else a letter for the kind. */
export function ghostGlyph(o: PlacedObject): string {
  if (typeof o.props.sprite === "string") {
    const code = asciiCode(o.props.sprite);
    if (code !== null) return CP437_CHARS[code];
  }
  if (o.kind === "trap") return getTrapType(o.trapType)?.icon ?? "?";
  return Object.prototype.hasOwnProperty.call(KIND_GHOST, o.kind) ? KIND_GHOST[o.kind] : "?";
}

export function proposalCounts(p: Proposal): { rows: number; checked: number; objects: number } {
  let checked = 0, objects = 0;
  for (const r of p.rows) if (r.checked) { checked++; objects += r.objects.length; }
  return { rows: p.rows.length, checked, objects };
}
