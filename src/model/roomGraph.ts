// Generated levels' room graphs (Level.graph): the generate-option types, defaults and clamping, and
// pure helpers to clean a graph on load, prune a deleted room and build the host's view. No atomic-core
// import: running the generators lives in src/engine/generateLevel.ts.
import type { CellLayers, CellRef, Facing, Level, LevelGraph, Room, RoomGraphNode } from "./types";

export interface BspKnobs { seed: number; minRoomSize: number; maxRoomSize: number; corridorWidth: number }
export interface CaveKnobs { seed: number; fill: number; vaultedCeiling: boolean; sunkenFloor: boolean }
export type GenerateOptions = ({ generator: "bsp" } & BspKnobs) | ({ generator: "cellular" } & CaveKnobs);

export const BSP_DEFAULTS: BspKnobs = { seed: 1, minRoomSize: 5, maxRoomSize: 14, corridorWidth: 1 };
export const CAVE_DEFAULTS: CaveKnobs = { seed: 1, fill: 45, vaultedCeiling: true, sunkenFloor: false };

/** What generateLevelContent (src/engine/generateLevel.ts) returns and store.addLevel consumes. */
export interface GeneratedLevel {
  cells: CellLayers;
  rooms: Record<number, Room>;
  graph: LevelGraph;
  /** Open cell for the player start (in graph.startRoomId), null when the level has no open cell. */
  startCell: CellRef | null;
  startFacing: Facing;
  /** Open cell for the down-stairs (in graph.endRoomId), never equal to startCell; null when there is none. */
  stairsCell: CellRef | null;
}

/** The host's view (game.getRoomGraph). */
export interface RoomGraphRoom { id: number; kind: "room" | "corridor"; name: string; rect: { x: number; z: number; w: number; h: number }; connections: number[] }
export interface RoomGraph { rooms: RoomGraphRoom[]; startRoomId: number; endRoomId: number }

const MAX_SEED = 2147483647;

/** Round, then clamp to lo..hi; a non-finite value becomes `fallback`. */
function clampInt(v: unknown, lo: number, hi: number, fallback: number): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  return Math.min(hi, Math.max(lo, Math.round(v)));
}

/** Integer knobs clamped to the form's ranges (non-finite = the defaults; a non-finite seed = 1). Returns a new object. */
export function clampGenerateOptions(o: GenerateOptions): GenerateOptions {
  if (o.generator === "bsp") {
    let minRoomSize = clampInt(o.minRoomSize, 3, 20, BSP_DEFAULTS.minRoomSize);
    let maxRoomSize = clampInt(o.maxRoomSize, 3, 30, BSP_DEFAULTS.maxRoomSize);
    if (maxRoomSize < minRoomSize) [minRoomSize, maxRoomSize] = [maxRoomSize, minRoomSize];
    return {
      generator: "bsp",
      seed: clampInt(o.seed, 0, MAX_SEED, 1),
      minRoomSize,
      maxRoomSize,
      corridorWidth: clampInt(o.corridorWidth, 1, 3, BSP_DEFAULTS.corridorWidth),
    };
  }
  return {
    generator: "cellular",
    seed: clampInt(o.seed, 0, MAX_SEED, 1),
    fill: clampInt(o.fill, 35, 60, CAVE_DEFAULTS.fill),
    vaultedCeiling: o.vaultedCeiling === true,
    sunkenFloor: o.sunkenFloor === true,
  };
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isRoomId = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 255;

/** Integer 1..255 ids other than `self`, deduped and sorted ascending; a non-array gives []. */
function cleanConnections(raw: unknown, self: number): number[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((c): c is number => isRoomId(c) && c !== self))].sort((a, b) => a - b);
}

function cleanNode(raw: unknown): RoomGraphNode | null {
  if (!isPlainObject(raw)) return null;
  const { id, kind, rect } = raw;
  if (!isRoomId(id) || (kind !== "room" && kind !== "corridor") || !isPlainObject(rect)) return null;
  const { x, z, w, h } = rect;
  const nonNeg = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
  const pos = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1;
  if (!nonNeg(x) || !nonNeg(z) || !pos(w) || !pos(h)) return null;
  return { id, kind, rect: { x, z, w, h }, connections: cleanConnections(raw.connections, id) };
}

/**
 * Clean a level's room graph on load: drops bad nodes (and later duplicates of an id), cleans connections,
 * prunes to `roomIds` when given, filters connections to the surviving nodes and zeroes a start or end id
 * that is gone. Undefined when it isn't a graph or no node survives. Never returns `raw` itself.
 */
export function normaliseLevelGraph(raw: unknown, roomIds?: ReadonlySet<number>): LevelGraph | undefined {
  if (!isPlainObject(raw)) return undefined;
  const { generator, seed } = raw;
  if ((generator !== "bsp" && generator !== "cellular") || typeof seed !== "number" || !Number.isFinite(seed)) return undefined;
  const options: Record<string, number | boolean> = isPlainObject(raw.options)
    ? Object.fromEntries(Object.entries(raw.options).filter((e): e is [string, number | boolean] =>
      (typeof e[1] === "number" && Number.isFinite(e[1])) || typeof e[1] === "boolean"))
    : {};
  if (!Array.isArray(raw.rooms)) return undefined;
  const kept = new Map<number, RoomGraphNode>();
  for (const r of raw.rooms) {
    const node = cleanNode(r);
    if (node && !kept.has(node.id) && (!roomIds || roomIds.has(node.id))) kept.set(node.id, node);
  }
  if (kept.size === 0) return undefined;
  const rooms = [...kept.values()].map((n) => ({ ...n, connections: n.connections.filter((c) => kept.has(c)) }));
  const endpoint = (v: unknown) => (Number.isInteger(v) && kept.has(v as number) ? (v as number) : 0);
  return { generator, seed: Math.trunc(seed), options, rooms, startRoomId: endpoint(raw.startRoomId), endRoomId: endpoint(raw.endRoomId) };
}

/** A copy of `graph` without the node `roomId` and every reference to it; undefined when no node is left; `graph` itself when it has no such node. */
export function pruneRoomGraph(graph: LevelGraph, roomId: number): LevelGraph | undefined {
  if (!graph.rooms.some((n) => n.id === roomId)) return graph;
  const rooms = graph.rooms.filter((n) => n.id !== roomId)
    .map((n) => ({ ...n, rect: { ...n.rect }, connections: n.connections.filter((c) => c !== roomId) }));
  if (rooms.length === 0) return undefined;
  return {
    ...graph,
    options: { ...graph.options },
    rooms,
    startRoomId: graph.startRoomId === roomId ? 0 : graph.startRoomId,
    endRoomId: graph.endRoomId === roomId ? 0 : graph.endRoomId,
  };
}

/** The host's view of a level's graph (deep copies, names from the level's rooms), or null without one. */
export function roomGraphView(level: Pick<Level, "graph" | "rooms">): RoomGraph | null {
  const g = level.graph;
  if (!g) return null;
  const nameOf = (n: RoomGraphNode) => {
    const room = Object.prototype.hasOwnProperty.call(level.rooms, n.id) ? level.rooms[n.id] : undefined;
    return room?.name ?? (n.kind === "corridor" ? "Passage" : `Room ${n.id}`);
  };
  return {
    rooms: g.rooms.map((n) => ({ id: n.id, kind: n.kind, name: nameOf(n), rect: { ...n.rect }, connections: [...n.connections] })),
    startRoomId: g.startRoomId,
    endRoomId: g.endRoomId,
  };
}

/** The Rooms panel's note for a generated level. */
export function graphNote(graph: LevelGraph): string {
  return `Generated graph (seed ${graph.seed})`;
}
