/**
 * Pure helpers for the Select tool's multi-selection: rectangle membership, the fields a whole
 * selection shares (and whether their values agree), group move clamping, the object-only
 * clipboard, and the Inspector's per-type summary.
 */
import type { CellRef, Level, Link, PlacedObject } from "./types";
import { inBounds, newId, relocateObject } from "./ops";
import { getTrapType, paramsFor, type ParamSchema } from "../traps/registry";
import { hasScale } from "../engine/liveLevel";

/** A field whose value differs across the selection. */
export const MIXED: unique symbol = Symbol("mixed");
export type Mixed = typeof MIXED;

/**
 * Objects whose anchor cell (where the icon is drawn, the span start node) lies in the rectangle
 * between a and b (either corner order) and that `shown` lets through. Level order.
 */
export function objectsInRect(level: Level, a: CellRef, b: CellRef, shown: (o: PlacedObject) => boolean): PlacedObject[] {
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x);
  const z0 = Math.min(a.z, b.z), z1 = Math.max(a.z, b.z);
  return level.objects.filter((o) => o.x >= x0 && o.x <= x1 && o.z >= z0 && o.z <= z1 && shown(o));
}

// ── Common fields ──────────────────────────────────────────────────────────────

/** The Inspector's fixed rows (not params) a multi-selection can edit together. */
export type FixedField = "name" | "facing" | "scale" | "offsets";

export interface CommonFields {
  fixed: FixedField[];
  /** Params every object has with the same schema (first object's order). */
  params: ParamSchema[];
}

/** Param types edited for one object only (a picker or a nested editor tied to it). */
const SINGLE_ONLY = new Set<ParamSchema["type"]>(["levelCell", "furniture", "dialogue", "room"]);

const sameOptions = (a?: readonly string[], b?: readonly string[]) =>
  a === b || (!!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]));

const sameSchema = (a: ParamSchema, b: ParamSchema) =>
  a.type === b.type && sameOptions(a.options, b.options) && a.min === b.min && a.max === b.max && a.step === b.step;

const paramsOf = (o: PlacedObject) => paramsFor(o.kind, o.trapType);

export function commonFields(objects: readonly PlacedObject[]): CommonFields {
  if (!objects.length) return { fixed: [], params: [] };
  const fixed: FixedField[] = ["name"];
  if (objects.every((o) => o.kind !== "item")) fixed.push("facing");
  if (objects.every(hasScale)) fixed.push("scale");
  if (objects.every((o) => o.kind === "decoration" || o.kind === "monster" || o.kind === "loot")) fixed.push("offsets");
  const others = objects.slice(1).map(paramsOf);
  const params = paramsOf(objects[0]).filter((p) =>
    // Name is a fixed row (a checkpoint's name param would repeat it).
    p.key !== "name" && !SINGLE_ONLY.has(p.type)
    && others.every((list) => list.some((q) => q.key === p.key && sameSchema(p, q))),
  );
  return { fixed, params };
}

/** Plain-JSON equality (item lists, token maps, levelCells…); key order counts, as JSON writes it. */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** One value read from every object: the shared value, or MIXED when they differ. */
export function sharedValue<T>(objects: readonly PlacedObject[], get: (o: PlacedObject) => T): T | Mixed {
  if (!objects.length) return MIXED;
  const first = get(objects[0]);
  for (let i = 1; i < objects.length; i++) if (!jsonEqual(first, get(objects[i]))) return MIXED;
  return first;
}

/** A prop's value as the Inspector shows it: its own value, or the param default when absent. */
export function propValue(o: PlacedObject, key: string): unknown {
  if (Object.prototype.hasOwnProperty.call(o.props, key) && o.props[key] !== undefined) return o.props[key];
  return paramsOf(o).find((p) => p.key === key)?.default;
}

/** A param's shared value across the selection, or MIXED. */
export function fieldValue(objects: readonly PlacedObject[], key: string): unknown {
  return sharedValue(objects, (o) => propValue(o, key));
}

/** A shared field is greyed out only when its enabledWhen fails for every object. */
export function fieldDisabled(objects: readonly PlacedObject[], key: string): boolean {
  return objects.length > 0 && objects.every((o) => {
    const p = paramsOf(o).find((q) => q.key === key);
    return !!p?.enabledWhen && !p.enabledWhen(o);
  });
}

// ── Group move ─────────────────────────────────────────────────────────────────

/** Every cell an object occupies for bounds purposes: its anchor, area cells and end node. */
function cellsOf(o: PlacedObject): CellRef[] {
  const out: CellRef[] = [{ x: o.x, z: o.z }];
  if (o.area) out.push(...o.area);
  if (o.to) out.push(o.to);
  return out;
}

/** Clamp a group move so every object (area and end node too) stays on the level. {0,0} when blocked. */
export function groupDelta(level: Level, objects: readonly PlacedObject[], dx: number, dz: number): { dx: number; dz: number } {
  if (!objects.length) return { dx: 0, dz: 0 };
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const o of objects) for (const c of cellsOf(o)) {
    x0 = Math.min(x0, c.x); z0 = Math.min(z0, c.z);
    x1 = Math.max(x1, c.x); z1 = Math.max(z1, c.z);
  }
  const clamp = (v: number, lo: number, hi: number) => (hi < lo ? 0 : Math.max(lo, Math.min(hi, v)));
  return {
    dx: clamp(dx, -x0, level.width - 1 - x1) || 0,
    dz: clamp(dz, -z0, level.height - 1 - z1) || 0,
  };
}

// ── Object clipboard ───────────────────────────────────────────────────────────

/** Copied objects, positioned relative to the group's top-left anchor, with their inside links. */
export interface ObjectClip {
  objects: PlacedObject[];
  links: Link[];
  /** Where (0, 0) of the clip was on the source level. */
  origin: CellRef;
  /** True when the selection held the player start, which isn't copied (one per project). */
  droppedStart: boolean;
}

/**
 * Copy the given objects (level order) relative to the top-left of their anchors. Only links with
 * both ends in the group are kept; the player start is left out. Null when nothing is copyable.
 */
export function copyObjects(level: Level, ids: readonly string[]): ObjectClip | null {
  const want = new Set(ids);
  const picked = level.objects.filter((o) => want.has(o.id));
  const copyable = picked.filter((o) => o.kind !== "playerStart");
  if (!copyable.length) return null;
  const x0 = Math.min(...copyable.map((o) => o.x));
  const z0 = Math.min(...copyable.map((o) => o.z));
  const objects = copyable.map((o) => relocateObject(o, -x0, -z0));
  const inside = new Set(objects.map((o) => o.id));
  const links = level.links.filter((l) => inside.has(l.from) && inside.has(l.to)).map((l) => ({ ...l }));
  return { objects, links, origin: { x: x0, z: z0 }, droppedStart: picked.length !== copyable.length };
}

/**
 * New copies of a clip with its top-left at (ox, oz): fresh ids, inside links remapped. Copies whose
 * anchor, area or end node falls off the level are dropped, with their links.
 */
export function stampObjects(level: Level, clip: ObjectClip, ox: number, oz: number): { objects: PlacedObject[]; links: Link[] } {
  const idMap = new Map<string, string>();
  const objects = clip.objects
    .filter((o) => o.kind !== "playerStart")
    .map((o) => relocateObject(o, ox, oz))
    // Every cell of a copy (anchor, area, end node) must land on the level, or the copy is dropped.
    .filter((moved) => cellsOf(moved).every((c) => inBounds(level, c.x, c.z)))
    .map((moved) => {
      const oldId = moved.id;
      moved.id = newId("obj");
      idMap.set(oldId, moved.id);
      return moved;
    });
  const links = clip.links
    .filter((l) => idMap.has(l.from) && idMap.has(l.to))
    .map((l) => ({ ...l, id: newId("link"), from: idMap.get(l.from)!, to: idMap.get(l.to)! }));
  return { objects, links };
}

/** Cells a clip's copies would land on at (ox, oz) (the paste ghost). */
export function clipObjectCells(clip: ObjectClip, ox: number, oz: number): CellRef[] {
  return clip.objects.map((o) => ({ x: ox + o.x, z: oz + o.z }));
}

// ── Summary ────────────────────────────────────────────────────────────────────

const KIND_TITLE: Record<PlacedObject["kind"], string> = {
  playerStart: "Player start", stairs: "Stairs", decoration: "Furniture", monster: "Monster", npc: "NPC", loot: "Loot", trap: "Trap", item: "Item",
};

/** An object's exact type as the Inspector titles it: a trap's label, or the kind's title. */
export function typeLabel(o: Pick<PlacedObject, "kind" | "trapType">): string {
  return o.kind === "trap" ? getTrapType(o.trapType)?.label ?? KIND_TITLE.trap : KIND_TITLE[o.kind];
}

export interface SummaryEntry {
  label: string;
  /** Ids of this type, in selection order. */
  ids: string[];
}

/** The selection grouped by exact type, in order of first appearance. */
export function selectionSummary(objects: readonly PlacedObject[]): SummaryEntry[] {
  const groups = new Map<string, SummaryEntry>();
  for (const o of objects) {
    const key = o.kind === "trap" ? `trap:${o.trapType ?? ""}` : o.kind;
    let g = groups.get(key);
    if (!g) { g = { label: typeLabel(o), ids: [] }; groups.set(key, g); }
    g.ids.push(o.id);
  }
  return [...groups.values()];
}
