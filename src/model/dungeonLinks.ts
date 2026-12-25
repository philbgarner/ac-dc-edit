/**
 * How the levels of a project connect: the ways from one to another, and the rows the Dungeon window draws them in.
 * Pure.
 */
import type { CellRef, Level, PlacedObject } from "./types";
import type { LevelCellValue } from "../traps/registry";
import { footprintCells } from "../traps/target";
import { fallTarget, openCell } from "./pitFall";

export type ExitKind = "stairs" | "teleport" | "slide" | "pit";

export const EXIT_LABELS: Record<ExitKind, string> = { stairs: "Stairs", teleport: "Teleporter", slide: "Slide", pit: "Pit" };

/** A cell that takes the party somewhere else, on this level or another one. */
export interface Exit {
  kind: ExitKind;
  object: PlacedObject;
  levelId: string;
  from: CellRef;
  to: LevelCellValue;
}

/** What takes the party to its `destination`; null for anything else (a pit has none of its own). */
export function travelKind(o: Pick<PlacedObject, "kind" | "trapType">): Exclude<ExitKind, "pit"> | null {
  if (o.kind === "stairs") return "stairs";
  return o.kind === "trap" && (o.trapType === "teleport" || o.trapType === "slide") ? o.trapType : null;
}

export function destinationOf(o: Pick<PlacedObject, "props">): LevelCellValue | null {
  const d = o.props.destination as Partial<LevelCellValue> | null | undefined;
  return d && typeof d === "object" && typeof d.levelId === "string" && typeof d.x === "number" && typeof d.z === "number"
    ? { levelId: d.levelId, x: d.x, z: d.z }
    : null;
}

/** Every exit that works: its destination is a cell of a level in the project. A pit has one for each cell it drops from. */
export function exitsOf(levels: readonly Level[], level: Level): Exit[] {
  const out: Exit[] = [];
  for (const object of level.objects) {
    const kind = travelKind(object);
    if (kind) {
      const to = destinationOf(object);
      const target = to && levels.find((l) => l.id === to.levelId);
      if (to && target && to.x >= 0 && to.z >= 0 && to.x < target.width && to.z < target.height) {
        out.push({ kind, object, levelId: level.id, from: { x: object.x, z: object.z }, to });
      }
    } else if (object.kind === "trap" && object.trapType === "pit") {
      for (const from of footprintCells(object)) {
        const fall = openCell(level, from.x, from.z) ? fallTarget(levels, level.id, from) : null;
        if (fall) out.push({ kind: "pit", object, levelId: level.id, from, to: { levelId: fall.level.id, x: fall.x, z: fall.z } });
      }
    }
  }
  return out;
}

/** The player start the game uses: the first one, in project order. */
export function playerStartOf(levels: readonly Level[]): { level: Level; object: PlacedObject } | null {
  for (const level of levels) {
    const object = level.objects.find((o) => o.kind === "playerStart");
    if (object) return { level, object };
  }
  return null;
}

/** One line of the diagram: everything that connects two levels. */
export interface Connection {
  a: string;
  b: string;
  /** How many objects lead from `a` to `b`, and from `b` to `a`, by kind. */
  ways: { kind: ExitKind; there: number; back: number }[];
}

/** The connections between different levels. `a` is the one that comes first in the project. */
export function connectionsOf(levels: readonly Level[]): Connection[] {
  const order = new Map(levels.map((l, i) => [l.id, i]));
  const out = new Map<string, Connection>();
  for (const level of levels) {
    // A pit has many exits, but is one object.
    const seen = new Set<string>();
    for (const { kind, object, to } of exitsOf(levels, level)) {
      if (to.levelId === level.id || seen.has(object.id)) continue;
      seen.add(object.id);
      const there = order.get(level.id)! < order.get(to.levelId)!;
      const [a, b] = there ? [level.id, to.levelId] : [to.levelId, level.id];
      const key = `${a}\n${b}`;
      const c = out.get(key) ?? { a, b, ways: [] };
      out.set(key, c);
      let way = c.ways.find((w) => w.kind === kind);
      if (!way) c.ways.push((way = { kind, there: 0, back: 0 }));
      way[there ? "there" : "back"]++;
    }
  }
  return [...out.values()];
}

/** "2 stairs, pit": what a connection is made of. */
export function connectionText({ ways }: Connection): string {
  return ways
    .map(({ kind, there, back }) => {
      const n = Math.max(there, back);
      const name = EXIT_LABELS[kind].toLowerCase();
      return n === 1 ? name : `${n} ${kind === "stairs" ? name : `${name}s`}`;
    })
    .join(", ");
}

/**
 * The levels in rows by how many levels away from the start they are, locks and walls ignored, in project order within
 * a row. `apart`: those nothing connects to the start.
 */
export function levelRows(levels: readonly Level[], startId: string): { rows: string[][]; apart: string[] } {
  const next = new Map(levels.map((l) => [l.id, new Set(exitsOf(levels, l).map((e) => e.to.levelId))]));
  const seen = new Set<string>();
  const rows: string[][] = [];
  let row = levels.filter((l) => l.id === startId).map((l) => l.id);
  while (row.length) {
    rows.push(row);
    for (const id of row) seen.add(id);
    const reached = new Set(row.flatMap((id) => [...next.get(id)!]));
    row = levels.filter((l) => reached.has(l.id) && !seen.has(l.id)).map((l) => l.id);
  }
  return { rows, apart: levels.filter((l) => !seen.has(l.id)).map((l) => l.id) };
}
