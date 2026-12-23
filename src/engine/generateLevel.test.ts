import { describe, expect, it } from "vitest";
import { PALETTE } from "../palette";
import { BSP_DEFAULTS, CAVE_DEFAULTS, type GeneratedLevel } from "../model/roomGraph";
import { generateLevelContent } from "./generateLevel";

const bsp = async (seed: number, extra: Partial<typeof BSP_DEFAULTS> = {}, w = 64, h = 64) =>
  generateLevelContent(w, h, { generator: "bsp", ...BSP_DEFAULTS, seed, ...extra }, PALETTE);
const cave = async (seed: number, extra: Partial<typeof CAVE_DEFAULTS> = {}, w = 64, h = 64) =>
  generateLevelContent(w, h, { generator: "cellular", ...CAVE_DEFAULTS, seed, ...extra }, PALETTE);

const openCells = (g: GeneratedLevel) => [...g.cells.solid].map((s, i) => (s === 0 ? i : -1)).filter((i) => i >= 0);

function expectStartAndStairs(g: GeneratedLevel, width: number) {
  const { startCell, stairsCell, graph, cells } = g;
  expect(startCell).not.toBeNull();
  expect(stairsCell).not.toBeNull();
  const si = startCell!.z * width + startCell!.x, ei = stairsCell!.z * width + stairsCell!.x;
  expect(cells.solid[si]).toBe(0);
  expect(cells.solid[ei]).toBe(0);
  expect(cells.roomId[si]).toBe(graph.startRoomId);
  expect(cells.roomId[ei]).toBe(graph.endRoomId);
  expect(si).not.toBe(ei);
}

describe("generateLevelContent: BSP", async () => {
  const a = await bsp(7);
  it("is deterministic", async () => {
    const b = await bsp(7);
    expect(b.cells).toEqual(a.cells);
    expect(b.rooms).toEqual(a.rooms);
    expect(b.graph).toEqual(a.graph);
    expect([b.startCell, b.startFacing, b.stairsCell]).toEqual([a.startCell, a.startFacing, a.stairsCell]);
  });
  it("gives every open cell a room 1..255 that exists, and walls none", () => {
    const open = openCells(a);
    expect(open.length).toBeGreaterThan(0);
    for (const i of open) {
      const r = a.cells.roomId[i];
      expect(r).toBeGreaterThanOrEqual(1);
      expect(a.rooms[r]).toBeTruthy();
    }
    a.cells.solid.forEach((s, i) => { if (s) expect(a.cells.roomId[i]).toBe(0); });
  });
  it("has exactly one Passage, the only corridor node", () => {
    const passages = Object.values(a.rooms).filter((r) => r.name === "Passage");
    expect(passages).toHaveLength(1);
    expect(passages[0].type).toBe("corridor");
    expect(Object.values(a.rooms).filter((r) => r.type === "corridor")).toHaveLength(1);
    const corridors = a.graph.rooms.filter((nd) => nd.kind === "corridor");
    expect(corridors.map((nd) => nd.id)).toEqual([passages[0].id]);
    expect(Object.values(a.rooms).filter((r) => r.type !== "corridor").every((r) => r.type === "none" && r.name === `Room ${r.id}`)).toBe(true);
    expect(corridors[0].connections.length).toBeGreaterThan(0);
  });
  it("room connections are symmetric, sorted and never self", () => {
    const rooms = a.graph.rooms.filter((nd) => nd.kind === "room");
    const byId = new Map(rooms.map((nd) => [nd.id, nd]));
    for (const nd of rooms) {
      expect(nd.connections).toEqual([...nd.connections].sort((x, y) => x - y));
      expect(nd.connections).not.toContain(nd.id);
      for (const c of nd.connections) expect(byId.get(c)!.connections).toContain(nd.id);
    }
  });
  it("leaves every height at 0", () => {
    expect(a.cells.floorH.every((v) => v === 0)).toBe(true);
    expect(a.cells.ceilH.every((v) => v === 0)).toBe(true);
  });
  it("places the start and stairs in the start and end rooms, on different open cells", () => {
    expectStartAndStairs(a, 64);
    expect(a.graph.options).toEqual({ minRoomSize: 5, maxRoomSize: 14, corridorWidth: 1 });
    expect(a.graph.generator).toBe("bsp");
  });
  it("a different seed gives different cells", async () => {
    expect((await bsp(8)).cells.solid).not.toEqual(a.cells.solid);
  });
  it("clamps the options: minRoomSize 50 behaves like 20", async () => {
    const big = await bsp(3, { minRoomSize: 50, maxRoomSize: 30 });
    const twenty = await bsp(3, { minRoomSize: 20, maxRoomSize: 30 });
    expect(big.cells).toEqual(twenty.cells);
    expect(big.graph.options.minRoomSize).toBe(20);
  });
  it("an 8x8 level doesn't throw", async () => {
    await expect(bsp(1, {}, 8, 8)).resolves.toBeTruthy();
    await expect(cave(1, {}, 8, 8)).resolves.toBeTruthy();
  });
});

describe("generateLevelContent: cave", async () => {
  const c = await cave(11, { vaultedCeiling: true, sunkenFloor: false });
  it("makes cave rooms with no Passage, and every open cell has a room", () => {
    const rooms = Object.values(c.rooms);
    expect(rooms.length).toBeGreaterThan(0);
    expect(rooms.every((r) => r.type === "cave")).toBe(true);
    expect(c.graph.rooms.every((nd) => nd.kind === "room")).toBe(true);
    for (const i of openCells(c)) expect(c.rooms[c.cells.roomId[i]]).toBeTruthy();
  });
  it("keeps the floor flat without a sunken floor, raises some ceilings when vaulted, all within -8..8", async () => {
    expect(c.cells.floorH.every((v) => v === 0)).toBe(true);
    expect(c.cells.ceilH.some((v) => v < 0)).toBe(true);
    const sunk = await cave(11, { sunkenFloor: true });
    for (const g of [c, sunk]) for (const arr of [g.cells.floorH, g.cells.ceilH]) expect(arr.every((v) => v >= -8 && v <= 8)).toBe(true);
  });
  it("places the start and stairs", () => {
    expectStartAndStairs(c, 64);
  });
});
