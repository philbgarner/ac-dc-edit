// Fitting barrow's dungeon brief onto the editor's BSP generator: parse and clean the brief (untrusted model
// output), size the BSP knobs, score a generated layout against the brief's graph, map brief rooms onto
// generated rooms breadth-first, and build the proposal rows (hazards, monsters, loot). Pure apart from newId.
import type { BspKnobs, GeneratedLevel } from "../model/roomGraph";
import { ROOM_TYPES, type Level, type LevelGraph, type PlacedObject, type Project, type RoomType } from "../model/types";
import { levelPalette } from "../palette";
import { MONSTER_TYPES } from "../traps/registry";
import { avoidTerms, isAvoided } from "./catalogue";
import type { NewItem } from "./itemIdeas";
import { placeKeyAndDoor } from "./keyDoor";
import { outlineRule } from "./look";
import { clampStrength, placeFloorItem, placeSimple, recipeById, resolveRecipe, type Placement, type RecipeCtx } from "./recipes";
import { roomSlots, seededRng, takenCells, type Hint, type RoomSlots } from "./slots";
import type { Proposal, ProposalRow } from "./proposal";

export interface ParsedBriefRoom { id: string; type: RoomType; name: string; description: string }
export type BriefLoot = "none" | "poor" | "modest" | "rich";
export interface ParsedBrief {
  title: string; theme: string; notes: string; rooms: ParsedBriefRoom[]; connections: [string, string][];
  hazards: { room: string; recipe: string; strength: number }[]; loot: BriefLoot; monsters: string[];
}
export type Density = "sparse" | "moderate" | "rich";

export const MAX_BRIEF_ROOMS = 12;
const LOOT_LEVELS: readonly BriefLoot[] = ["none", "poor", "modest", "rich"];
const BRIEF_MONSTERS: ReadonlySet<string> = new Set(MONSTER_TYPES.filter((t) => t !== "custom"));
const ROOM_TYPE_SET: ReadonlySet<string> = new Set(ROOM_TYPES.filter((t) => t !== "none"));

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Clean barrow's brief. Null (with a warning) when it has no usable rooms; everything else dropped is a warning. */
export function parseBrief(raw: unknown): { brief: ParsedBrief | null; warnings: string[] } {
  const warnings: string[] = [];
  if (!isPlainObject(raw) || !Array.isArray(raw.rooms) || raw.rooms.length === 0) return { brief: null, warnings: ["barrow's brief had no rooms"] };

  const rooms: ParsedBriefRoom[] = [];
  const known = new Set<string>();
  let extra = 0;
  for (const r of raw.rooms) {
    if (!isPlainObject(r)) continue;
    const id = str(r.id, 80);
    if (!id || known.has(id)) continue;
    if (rooms.length >= MAX_BRIEF_ROOMS) { extra++; continue; }
    known.add(id);
    const type = typeof r.type === "string" && ROOM_TYPE_SET.has(r.type) ? (r.type as RoomType) : "none";
    rooms.push({ id, type, name: str(r.name, 60) || id.slice(0, 60), description: str(r.description, 240) });
  }
  if (extra) warnings.push(`The brief had more than ${MAX_BRIEF_ROOMS} rooms; ${extra} dropped`);
  if (rooms.length === 0) return { brief: null, warnings: ["barrow's brief had no rooms"] };

  const connections: [string, string][] = [];
  const seenEdge = new Set<string>();
  for (const c of Array.isArray(raw.connections) ? raw.connections : []) {
    if (!Array.isArray(c) || c.length !== 2) continue;
    const [a, b] = c.map((v) => (typeof v === "string" ? v.trim() : ""));
    if (!known.has(a) || !known.has(b) || a === b) continue;
    const key = JSON.stringify([a, b].sort());
    if (seenEdge.has(key)) continue;
    seenEdge.add(key);
    connections.push([a, b]);
  }

  const hazards: ParsedBrief["hazards"] = [];
  for (const h of Array.isArray(raw.hazards) ? raw.hazards : []) {
    if (!isPlainObject(h)) continue;
    const room = typeof h.room === "string" ? h.room.trim() : "";
    const recipe = typeof h.recipe === "string" ? h.recipe.trim() : "";
    if (!known.has(room)) { warnings.push(`Dropped a hazard in an unknown room "${room.slice(0, 40)}"`); continue; }
    if (!recipeById(recipe)) { warnings.push(`Dropped the unknown recipe "${recipe.slice(0, 40)}"`); continue; }
    hazards.push({ room, recipe, strength: clampStrength(h.strength) });
  }

  const loot = typeof raw.loot === "string" && (LOOT_LEVELS as readonly string[]).includes(raw.loot) ? (raw.loot as BriefLoot) : "modest";

  const monsters: string[] = [];
  for (const m of Array.isArray(raw.monsters) ? raw.monsters : []) {
    if (typeof m === "string" && BRIEF_MONSTERS.has(m)) monsters.push(m);
    else warnings.push(`Dropped the unknown monster "${String(m).slice(0, 40)}"`);
  }

  return {
    brief: {
      title: str(raw.title, 120) || "Untitled dungeon",
      theme: str(raw.theme, 400),
      notes: str(raw.notes, 1000),
      rooms, connections, hazards, loot, monsters,
    },
    warnings,
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** BSP knobs sized so about `rooms` rooms fit the level; corridor width 1 so doorways exist. */
export function bspKnobsFor(width: number, height: number, rooms: number, seed: number): BspKnobs {
  const side = clamp(Math.round(Math.sqrt((width * height * 0.35) / Math.max(1, rooms))), 4, 16);
  return { seed, minRoomSize: Math.max(3, side - 3), maxRoomSize: Math.min(30, side + 3), corridorWidth: 1 };
}

/** Brief room ids breadth-first from the first room (neighbours in rooms order), unreached ones appended. */
export function briefOrder(b: ParsedBrief): string[] {
  const adj = new Map<string, Set<string>>(b.rooms.map((r) => [r.id, new Set<string>()]));
  for (const [a, c] of b.connections) { adj.get(a)?.add(c); adj.get(c)?.add(a); }
  const order: string[] = [];
  const seen = new Set<string>();
  const visit = (start: string) => {
    const queue = [start];
    seen.add(start);
    while (queue.length) {
      const id = queue.shift()!;
      order.push(id);
      for (const r of b.rooms) if (adj.get(id)?.has(r.id) && !seen.has(r.id)) { seen.add(r.id); queue.push(r.id); }
    }
  };
  if (b.rooms.length) visit(b.rooms[0].id);
  for (const r of b.rooms) if (!seen.has(r.id)) { seen.add(r.id); order.push(r.id); }
  return order;
}

/** Room-node ids and their room-node neighbours (ascending). */
function roomAdjacency(g: LevelGraph): Map<number, number[]> {
  const rooms = g.rooms.filter((n) => n.kind === "room");
  const ids = new Set(rooms.map((n) => n.id));
  const adj = new Map<number, Set<number>>(rooms.map((n) => [n.id, new Set<number>()]));
  for (const n of rooms) for (const c of n.connections) if (ids.has(c)) { adj.get(n.id)!.add(c); adj.get(c)!.add(n.id); }
  return new Map([...adj].map(([k, v]) => [k, [...v].sort((a, b) => a - b)]));
}

/** Breadth-first distances over room nodes from `start` (unreached rooms are absent). */
function roomDistances(g: LevelGraph, start: number): Map<number, number> {
  const adj = roomAdjacency(g);
  const dist = new Map<number, number>();
  if (!adj.has(start)) return dist;
  dist.set(start, 0);
  const queue = [start];
  while (queue.length) {
    const id = queue.shift()!;
    for (const n of adj.get(id) ?? []) if (!dist.has(n)) { dist.set(n, dist.get(id)! + 1); queue.push(n); }
  }
  return dist;
}

/** The start room node: graph.startRoomId when it is a room node, else the smallest room id (0 if none). */
function startRoom(g: LevelGraph): number {
  const ids = g.rooms.filter((n) => n.kind === "room").map((n) => n.id).sort((a, b) => a - b);
  return ids.includes(g.startRoomId) ? g.startRoomId : (ids[0] ?? 0);
}

/** Room-node ids breadth-first from the start room (neighbours ascending), unreached ones appended ascending. */
export function graphOrder(g: LevelGraph): number[] {
  const adj = roomAdjacency(g);
  const all = [...adj.keys()].sort((a, b) => a - b);
  const order: number[] = [];
  const seen = new Set<number>();
  const start = startRoom(g);
  if (adj.has(start)) {
    const queue = [start];
    seen.add(start);
    while (queue.length) {
      const id = queue.shift()!;
      order.push(id);
      for (const n of adj.get(id) ?? []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
    }
  }
  for (const id of all) if (!seen.has(id)) { seen.add(id); order.push(id); }
  return order;
}

/** Pairs the i-th brief room (briefOrder) with the i-th generated room (graphOrder); extras are dropped. */
export function mapRooms(b: ParsedBrief, g: LevelGraph): { pairs: [string, number][]; dropped: string[] } {
  const bo = briefOrder(b);
  const go = graphOrder(g);
  return { pairs: bo.slice(0, go.length).map((id, i) => [id, go[i]] as [string, number]), dropped: bo.slice(go.length) };
}

function missingConnections(b: ParsedBrief, g: LevelGraph, mapping: ReadonlyMap<string, number>): [string, string][] {
  const adj = roomAdjacency(g);
  return b.connections.filter(([a, c]) => {
    const x = mapping.get(a), y = mapping.get(c);
    if (x === undefined || y === undefined) return false;
    return !(adj.get(x)?.includes(y) ?? false);
  });
}

/** Lower is better: room count difference (fewer generated rooms cost more), plus each brief edge the layout lacks. */
export function fitScore(b: ParsedBrief, g: LevelGraph): number {
  const gen = g.rooms.filter((n) => n.kind === "room").length;
  const n = b.rooms.length;
  const mapping = new Map(mapRooms(b, g).pairs);
  return 10 * Math.abs(gen - n) + 5 * Math.max(0, n - gen) + missingConnections(b, g, mapping).length;
}

/** Name, type and describe the generated rooms from the brief; warn about dropped rooms and missing connections. */
export function applyBriefRooms(gen: GeneratedLevel, b: ParsedBrief): { generated: GeneratedLevel; mapping: Map<string, number>; warnings: string[] } {
  const rooms = structuredClone(gen.rooms);
  const { pairs, dropped } = mapRooms(b, gen.graph);
  const byId = new Map(b.rooms.map((r) => [r.id, r]));
  const mapping = new Map<string, number>();
  for (const [bid, rid] of pairs) {
    const br = byId.get(bid);
    if (!br || !Object.prototype.hasOwnProperty.call(rooms, rid)) continue;
    mapping.set(bid, rid);
    const room = rooms[rid];
    room.name = br.name;
    if (br.type !== "none") room.type = br.type;
    if (br.description) room.description = br.description;
  }
  const warnings = dropped.map((id) => `Room "${byId.get(id)?.name ?? id}" didn't fit the layout; dropped`);
  for (const [a, c] of missingConnections(b, gen.graph, mapping)) {
    warnings.push(`"${byId.get(a)?.name ?? a}" and "${byId.get(c)?.name ?? c}" aren't connected in the layout`);
  }
  return { generated: { ...gen, rooms }, mapping, warnings };
}

const LOOT_COUNT: Readonly<Record<BriefLoot, number>> = { none: 0, poor: 1, modest: 2, rich: 3 };
const LOOT_GOLD: Readonly<Record<Exclude<BriefLoot, "none">, string>> = { poor: "2d6", modest: "4d6", rich: "10d6" };
const LOOT_ITEMS: Readonly<Record<Exclude<BriefLoot, "none">, number>> = { poor: 0, modest: 1, rich: 2 };

/** New items lying loose on the floor, by loot level. */
const LOOSE_ITEMS: Readonly<Record<BriefLoot, number>> = { none: 0, poor: 1, modest: 2, rich: 4 };

/**
 * The proposal rows for a brief on its new level: hazards, monsters, loot chests, then (with `newItems`) the key and
 * its locked door, and loose items. New items fill the chests before the catalogue's own. Every row starts checked.
 */
export function briefProposal(
  level: Level, project: Project, b: ParsedBrief, mapping: Map<string, number>, 
  opts: { seed: number; density: Density; avoid: string[]; newItems?: readonly NewItem[] },
): Proposal {
  const warnings: string[] = [];
  const rows: ProposalRow[] = [];
  const taken = takenCells(level);
  const rng = seededRng(opts.seed);
  const placed: PlacedObject[] = [];
  const slotCache = new Map<number, RoomSlots>();
  const ctxFor = (roomId: number): RecipeCtx => {
    let slots = slotCache.get(roomId);
    if (!slots) { slots = roomSlots(level, roomId); slotCache.set(roomId, slots); }
    return { level, project, slots, taken, rng, avoid: opts.avoid, placed };
  };
  const roomName = (id: number) => (Object.prototype.hasOwnProperty.call(level.rooms, id) ? level.rooms[id].name : `Room ${id}`);
  const palette = levelPalette(level);
  const allItems = [...project.items, ...(opts.newItems ?? []).map((n) => n.def)];
  const addRow = (roomId: number, label: string, r: Placement | { error: string }, what: string): string | null => {
    if ("error" in r) { warnings.push(`${what} in ${roomName(roomId)}: ${r.error}`); return null; }
    const key = `r${rows.length}`;
    rows.push({ key, roomId, label, objects: r.objects.map((o) => outlineRule(o, allItems, palette)), links: r.links, checked: true });
    return key;
  };

  // 1. Hazards.
  for (const h of b.hazards) {
    const roomId = mapping.get(h.room);
    const def = recipeById(h.recipe);
    if (roomId === undefined || !def) continue;
    const s = clampStrength(h.strength);
    addRow(roomId, `${def.label} (strength ${s})`, resolveRecipe(ctxFor(roomId), def.id, null, s), def.label);
  }

  const graph: LevelGraph = level.graph ?? {
    generator: "bsp", seed: 0, options: {}, startRoomId: 0, endRoomId: 0,
    rooms: [...new Set(mapping.values())].map((id) => ({ id, kind: "room" as const, rect: { x: 0, z: 0, w: 1, h: 1 }, connections: [] })),
  };
  const mapped = new Set(mapping.values());
  const start = startRoom(graph);

  // 2. Monsters.
  if (b.monsters.length) {
    const perRoom = opts.density === "rich" ? 2 : 1;
    let next = 0;
    graphOrder(graph).filter((id) => mapped.has(id) && id !== start).forEach((roomId, i) => {
      if (opts.density === "sparse" && i % 2 === 1) return;
      for (let k = 0; k < perRoom; k++) {
        const type = b.monsters[next++ % b.monsters.length];
        const hint: Hint = { kind: k === 0 ? "center" : "floor" };
        addRow(roomId, type, placeSimple(ctxFor(roomId), "monster", type, hint), type);
      }
    });
  }

  // 3. Loot.
  const newItems = opts.newItems ?? [];
  const fresh = newItems.filter((n) => n.def.kind !== "key");
  const keyItem = newItems.find((n) => n.def.kind === "key");
  const inChest = new Set<string>();
  const dist = roomDistances(graph, start);
  if (b.loot !== "none") {
    const count = Math.min(LOOT_COUNT[b.loot], mapped.size);
    const rooms = [...mapped].sort((x, y) => (dist.get(y) ?? -1) - (dist.get(x) ?? -1) || x - y).slice(0, count);
    const terms = avoidTerms(opts.avoid);
    const freshIds = new Set(fresh.map((n) => n.def.id));
    const old = project.items
      .filter((d) => !freshIds.has(d.id) && (d.kind === "treasure" || d.kind === "consumable") && !isAvoided([d.name], terms))
      .sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
    const pool = [...fresh.map((n) => n.def).filter((d) => d.kind === "treasure" || d.kind === "consumable"), ...old];
    const gold = LOOT_GOLD[b.loot];
    const perChest = pool.length ? LOOT_ITEMS[b.loot] : 0;
    let next = 0;
    for (const roomId of rooms) {
      const itemIds = Array.from({ length: perChest }, () => pool[next++ % pool.length].id);
      const n = itemIds.length;
      const label = `Chest (${gold} gp${n ? `, ${n} item${n > 1 ? "s" : ""}` : ""})`;
      const row = addRow(roomId, label, placeSimple(ctxFor(roomId), "loot", "chest", null, { gold, itemIds }), "Chest");
      if (row !== null) for (const id of itemIds) if (freshIds.has(id)) inChest.add(id);
    }
  }

  // 4. The key and the dead-end room it opens.
  if (keyItem) {
    const { id, name } = keyItem.def;
    const r = placeKeyAndDoor(ctxFor, { level, keyItemId: id, roomIds: [...mapped], dist });
    if (r) {
      const keyRow = addRow(r.keyRoom, `Key: ${name}`, r.key, name);
      addRow(r.doorRoom, `Locked door (opened by the ${name})`, r.door, "Locked door");
      if (keyRow !== null) rows[rows.length - 1].keyRow = keyRow;
    } else {
      warnings.push(`${name}: no dead-end room could be locked, so it has no door; the key is in the Items panel`);
    }
  }

  // 5. Loose items, each in its own room when it has one, else around the level.
  const around = graphOrder(graph).filter((id) => mapped.has(id));
  let turn = 0;
  for (const { def, room } of fresh.filter((n) => !inChest.has(n.def.id)).slice(0, LOOSE_ITEMS[b.loot])) {
    const roomId = (room === undefined ? undefined : mapping.get(room)) ?? around[turn++ % around.length];
    if (roomId === undefined) break; // no brief room is on the map
    addRow(roomId, `Item: ${def.name}`, placeFloorItem(ctxFor(roomId), def.id), def.name);
  }

  return { levelId: level.id, source: "generate", title: b.title, notes: b.notes, rows, roomText: [], warnings };
}
