/** Which music areas the party is in, and in what order it came to them. Pure. */
import { musicOf } from "../model/music";
import type { CellRef, Level } from "../model/types";
import { footprintCells } from "../traps/target";

export interface MusicArea {
  /** "room:3" or a trigger's id. */
  source: string;
  name: string;
}

/** The areas a cell is in: its room first, then the Area triggers in the level's order. By position only: a trigger that is used up, disarmed or off counts too. */
export function musicAreasAt(level: Pick<Level, "width" | "height" | "cells" | "rooms" | "objects">, cell: CellRef): MusicArea[] {
  const { width, height, cells } = level;
  if (cell.x < 0 || cell.z < 0 || cell.x >= width || cell.z >= height) return [];
  const out: MusicArea[] = [];
  const roomId = cells.roomId[cell.z * width + cell.x];
  const room = roomId ? musicOf(level.rooms[roomId]?.music) : "";
  if (room) out.push({ source: `room:${roomId}`, name: room });
  for (const o of level.objects) {
    if (o.kind !== "trap" || o.trapType !== "areaTrigger") continue;
    const name = musicOf(o.props.music);
    if (name && footprintCells(o).some((c) => c.x === cell.x && c.z === cell.z)) out.push({ source: o.id, name });
  }
  return out;
}

/** The oldest first: those of `before` still there (with the name they have now), then the new ones. */
export function enterOrder(before: readonly MusicArea[], now: readonly MusicArea[]): MusicArea[] {
  const known = new Set(before.map((a) => a.source));
  return [
    ...before.flatMap((a) => now.find((b) => b.source === a.source) ?? []),
    ...now.filter((b) => !known.has(b.source)),
  ];
}

/** The names, the last entered first, each once. */
export const areaNames = (held: readonly MusicArea[]): string[] => [...new Set(held.map((a) => a.name).reverse())];
