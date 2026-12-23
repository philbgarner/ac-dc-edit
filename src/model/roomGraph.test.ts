import { describe, expect, it } from "vitest";
import { BSP_DEFAULTS, CAVE_DEFAULTS, clampGenerateOptions, graphNote, normaliseLevelGraph, pruneRoomGraph, roomGraphView } from "./roomGraph";
import type { LevelGraph } from "./types";

const graph = (): LevelGraph => ({
  generator: "bsp",
  seed: 42,
  options: { minRoomSize: 5, maxRoomSize: 14, corridorWidth: 1 },
  rooms: [
    { id: 1, kind: "room", rect: { x: 1, z: 1, w: 4, h: 3 }, connections: [2] },
    { id: 2, kind: "room", rect: { x: 8, z: 1, w: 5, h: 5 }, connections: [1, 3] },
    { id: 3, kind: "room", rect: { x: 8, z: 9, w: 3, h: 3 }, connections: [2] },
    { id: 4, kind: "corridor", rect: { x: 5, z: 2, w: 3, h: 8 }, connections: [1, 2, 3] },
  ],
  startRoomId: 1,
  endRoomId: 3,
});

describe("clampGenerateOptions", () => {
  it("rounds and clamps every BSP knob, swapping min and max", () => {
    expect(clampGenerateOptions({ generator: "bsp", seed: 12.6, minRoomSize: 25, maxRoomSize: 4.4, corridorWidth: 9 }))
      .toEqual({ generator: "bsp", seed: 13, minRoomSize: 4, maxRoomSize: 20, corridorWidth: 3 });
    expect(clampGenerateOptions({ generator: "bsp", seed: -5, minRoomSize: 1, maxRoomSize: 99, corridorWidth: 0 }))
      .toEqual({ generator: "bsp", seed: 0, minRoomSize: 3, maxRoomSize: 30, corridorWidth: 1 });
    expect(clampGenerateOptions({ generator: "bsp", seed: 1e12, minRoomSize: 5, maxRoomSize: 14, corridorWidth: 1 }).seed).toBe(2147483647);
  });
  it("clamps the cave fill and coerces the booleans", () => {
    expect(clampGenerateOptions({ generator: "cellular", seed: 3, fill: 99, vaultedCeiling: "yes" as unknown as boolean, sunkenFloor: true }))
      .toEqual({ generator: "cellular", seed: 3, fill: 60, vaultedCeiling: false, sunkenFloor: true });
    expect(clampGenerateOptions({ generator: "cellular", seed: 3, fill: 10.2, vaultedCeiling: true, sunkenFloor: false })).toMatchObject({ fill: 35 });
  });
  it("non-finite numbers fall back to the defaults, and a non-finite seed to 1", () => {
    expect(clampGenerateOptions({ generator: "bsp", seed: NaN, minRoomSize: Infinity, maxRoomSize: NaN, corridorWidth: -Infinity }))
      .toEqual({ generator: "bsp", ...BSP_DEFAULTS, seed: 1 });
    expect(clampGenerateOptions({ generator: "cellular", seed: Infinity, fill: NaN, vaultedCeiling: true, sunkenFloor: false }))
      .toEqual({ generator: "cellular", ...CAVE_DEFAULTS, seed: 1 });
  });
  it("returns a new object", () => {
    const o = { generator: "bsp" as const, ...BSP_DEFAULTS };
    expect(clampGenerateOptions(o)).not.toBe(o);
  });
});

describe("normaliseLevelGraph", () => {
  it("keeps a valid graph as an equal copy, never its input", () => {
    const g = graph();
    const out = normaliseLevelGraph(g)!;
    expect(out).toEqual(g);
    expect(out).not.toBe(g);
    expect(out.rooms[0]).not.toBe(g.rooms[0]);
  });
  it("rejects a bad generator, seed or rooms", () => {
    for (const bad of [null, [], "x", { ...graph(), generator: "maze" }, { ...graph(), seed: "1" }, { ...graph(), seed: NaN }, { ...graph(), rooms: {} }])
      expect(normaliseLevelGraph(bad)).toBeUndefined();
  });
  it("truncates the seed and keeps only finite number or boolean options", () => {
    const out = normaliseLevelGraph({ ...graph(), seed: 7.9, options: { a: 1, b: true, c: "x", d: NaN, e: null } })!;
    expect(out.seed).toBe(7);
    expect(out.options).toEqual({ a: 1, b: true });
    expect(normaliseLevelGraph({ ...graph(), options: "x" })!.options).toEqual({});
    expect(normaliseLevelGraph({ ...graph(), options: undefined })!.options).toEqual({});
  });
  it("drops bad nodes and later duplicates of an id", () => {
    const ok = { id: 5, kind: "room", rect: { x: 0, z: 0, w: 1, h: 1 }, connections: [] };
    const out = normaliseLevelGraph({
      ...graph(),
      rooms: [
        ok,
        { ...ok, kind: "corridor" }, // duplicate id: the first wins
        { ...ok, id: 0 }, { ...ok, id: 256 }, { ...ok, id: 1.5 }, { ...ok, id: 6, kind: "hall" },
        { ...ok, id: 7, rect: { x: -1, z: 0, w: 1, h: 1 } }, { ...ok, id: 8, rect: { x: 0, z: 0, w: 0, h: 1 } },
        { ...ok, id: 9, rect: null }, "junk", null,
      ],
      startRoomId: 5, endRoomId: 5,
    })!;
    expect(out.rooms).toEqual([ok]);
  });
  it("cleans connections: self, out of range, non-integers, duplicates, sorted", () => {
    const out = normaliseLevelGraph({
      ...graph(),
      rooms: [
        { id: 1, kind: "room", rect: { x: 0, z: 0, w: 1, h: 1 }, connections: [3, 1, 2, 2, 0, 300, 2.5, "3"] },
        { id: 2, kind: "room", rect: { x: 0, z: 0, w: 1, h: 1 }, connections: "x" },
        { id: 3, kind: "room", rect: { x: 0, z: 0, w: 1, h: 1 } },
      ],
    })!;
    expect(out.rooms.map((n) => n.connections)).toEqual([[2, 3], [], []]);
  });
  it("prunes to roomIds, filters connections to the survivors and zeroes a gone start or end", () => {
    const out = normaliseLevelGraph(graph(), new Set([2, 3, 4]))!;
    expect(out.rooms.map((n) => n.id)).toEqual([2, 3, 4]);
    expect(out.rooms.find((n) => n.id === 2)!.connections).toEqual([3]);
    expect(out.rooms.find((n) => n.id === 4)!.connections).toEqual([2, 3]);
    expect(out.startRoomId).toBe(0);
    expect(out.endRoomId).toBe(3);
    expect(normaliseLevelGraph({ ...graph(), startRoomId: 99, endRoomId: "1" })).toMatchObject({ startRoomId: 0, endRoomId: 0 });
  });
  it("returns undefined when no node survives", () => {
    expect(normaliseLevelGraph(graph(), new Set([9]))).toBeUndefined();
    expect(normaliseLevelGraph({ ...graph(), rooms: [] })).toBeUndefined();
  });
});

describe("pruneRoomGraph", () => {
  it("removes the node and every reference to it, leaving the input alone", () => {
    const g = graph();
    const out = pruneRoomGraph(g, 2)!;
    expect(out.rooms.map((n) => n.id)).toEqual([1, 3, 4]);
    expect(out.rooms.map((n) => n.connections)).toEqual([[], [], [1, 3]]);
    expect(g.rooms).toHaveLength(4);
    expect(g.rooms[0].connections).toEqual([2]);
  });
  it("zeroes a matching start or end id", () => {
    expect(pruneRoomGraph(graph(), 1)).toMatchObject({ startRoomId: 0, endRoomId: 3 });
    expect(pruneRoomGraph(graph(), 3)).toMatchObject({ startRoomId: 1, endRoomId: 0 });
  });
  it("returns undefined for the last node and the same reference for an absent id", () => {
    const g = graph();
    expect(pruneRoomGraph(g, 99)).toBe(g);
    const one: LevelGraph = { ...g, rooms: [g.rooms[0]] };
    expect(pruneRoomGraph(one, 1)).toBeUndefined();
  });
});

describe("roomGraphView", () => {
  it("is null without a graph", () => {
    expect(roomGraphView({ rooms: {} })).toBeNull();
  });
  it("names rooms from the level, with fallbacks, in graph order", () => {
    const view = roomGraphView({ graph: graph(), rooms: { 2: { id: 2, name: "Hall of Bones", type: "none", color: "#fff" } } })!;
    expect(view.rooms.map((r) => r.name)).toEqual(["Room 1", "Hall of Bones", "Room 3", "Passage"]);
    expect(view.rooms[1]).toEqual({ id: 2, kind: "room", name: "Hall of Bones", rect: { x: 8, z: 1, w: 5, h: 5 }, connections: [1, 3] });
    expect([view.startRoomId, view.endRoomId]).toEqual([1, 3]);
  });
  it("returns deep copies", () => {
    const level = { graph: graph(), rooms: {} };
    const view = roomGraphView(level)!;
    view.rooms[0].connections.push(9);
    view.rooms[0].rect.x = 50;
    expect(level.graph.rooms[0].connections).toEqual([2]);
    expect(level.graph.rooms[0].rect.x).toBe(1);
  });
  it("graphNote names the seed", () => {
    expect(graphNote(graph())).toBe("Generated graph (seed 42)");
  });
});
