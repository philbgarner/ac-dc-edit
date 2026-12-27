// "+ Level → Generate": runs atomic-core's BSP (rooms and corridors) or cellular (cave) generator and
// converts the result into editor cells, rooms, a room graph snapshot and the start and stairs cells.
// Deterministic: the same arguments give identical output. The store never imports this file
// (it takes the result as a GeneratedLevel), so atomic-core's generator stays out of the save path.
//
// atomic-core 1.0.31 exports generateCellularDungeon but not generateBspDungeon; its BSP generator is
// reached through createGame(...).generate(), which passes the `dungeon` options straight to it and keeps
// the outputs unchanged on game.dungeon.outputs (the preview builds its games the same way). That makes
// this function async. The game is headless: createGame only stores the container, nothing renders.
import { createGame, generateCellularDungeon, type BspDungeonOutputs, type RoomedDungeonOutputs } from "atomic-core";
import { createCells } from "../model/ops";
import { roomColor } from "../palette";
import { clampGenerateOptions, type GenerateOptions, type GeneratedLevel } from "../model/roomGraph";
import type { CellRef, Facing, LevelGraph, Room, RoomGraphNode } from "../model/types";

/** atomic's rooms keep at most this many editor ids; the shared Passage takes the next one (≤ 255). */
const MAX_ROOMS = 254;
/** Generated caves keep their height steps within this (painted cells can go further: MAX_HEIGHT_STEPS). */
const MAX_STEP = 8;

const texData = (t: { image: { data: unknown } } | undefined): Uint8Array | null =>
  t ? (t.image.data as Uint8Array) : null;

/** atomic-core's BSP generator, run in a throwaway headless game (see the file comment). */
async function generateBsp(options: { width: number; height: number; seed: number; minRoomSize: number; maxRoomSize: number; corridorWidth: number }): Promise<BspDungeonOutputs> {
  const game = createGame({} as HTMLElement, { dungeon: { ...options, keepOuterWalls: true }, player: { x: 1, z: 1 } });
  try {
    await game.generate();
    const out = game.dungeon.outputs as BspDungeonOutputs | null;
    if (!out || !(out.rooms instanceof Map)) throw new Error("atomic-core returned no BSP dungeon");
    return out;
  } finally {
    game.destroy();
  }
}

export async function generateLevelContent(width: number, height: number, options: GenerateOptions, palette: readonly string[]): Promise<GeneratedLevel> {
  const o = clampGenerateOptions(options);
  const out: RoomedDungeonOutputs = o.generator === "bsp"
    ? await generateBsp({ width, height, seed: o.seed, minRoomSize: o.minRoomSize, maxRoomSize: o.maxRoomSize, corridorWidth: o.corridorWidth })
    : generateCellularDungeon({
      width, height, seed: o.seed, fillProbability: o.fill / 100, vaultedCeiling: o.vaultedCeiling,
      vaultedFloor: o.sunkenFloor, keepOuterWalls: true,
    });
  const solid = texData(out.textures.solid)!;
  const regionId = texData(out.textures.regionId)!;
  const floorOff = texData(out.textures.floorHeightOffset);
  const ceilOff = texData(out.textures.ceilingHeightOffset);

  // Room id map: atomic room ids ascending → editor ids 1, 2, … (at most MAX_ROOMS).
  const atomicRooms = [...out.rooms.values()].filter((r) => r.type === "room").sort((a, b) => a.id - b.id).slice(0, MAX_ROOMS);
  const idMap = new Map<number, number>();
  atomicRooms.forEach((r, i) => idMap.set(r.id, i + 1));
  const roomCount = atomicRooms.length;
  const passageId = roomCount + 1;

  // Per open cell, its editor room. BSP corridor ids can wrap onto a room id, so a room cell is trusted
  // only inside that room's rect; everything else open is the Passage. Caves have no Passage.
  const n = width * height;
  const cellRoom = new Uint8Array(n);
  let hasPassage = false;
  for (let z = 0; z < height; z++) {
    for (let x = 0; x < width; x++) {
      const i = z * width + x;
      if (solid[i] !== 0) continue;
      if (o.generator === "bsp") {
        const a = out.fullRegionIds[i];
        const mapped = idMap.get(a);
        const r = mapped !== undefined ? out.rooms.get(a)!.rect : null;
        if (mapped !== undefined && r && x >= r.x && x < r.x + r.w && z >= r.y && z < r.y + r.h) cellRoom[i] = mapped;
        else { cellRoom[i] = passageId; hasPassage = true; }
      } else {
        cellRoom[i] = idMap.get(regionId[i]) ?? 0;
      }
    }
  }

  const cells = createCells(width, height);
  const step = (v: number) => Math.max(-MAX_STEP, Math.min(MAX_STEP, v - 128));
  for (let i = 0; i < n; i++) {
    const open = solid[i] === 0;
    cells.solid[i] = open ? 0 : 1;
    cells.roomId[i] = open ? cellRoom[i] : 0;
    // The editor's ceiling step is atomic's offset minus 128 (a positive step lowers the ceiling), like the floor.
    cells.floorH[i] = open && floorOff && floorOff[i] !== 0 ? step(floorOff[i]) : 0;
    cells.ceilH[i] = open && ceilOff && ceilOff[i] !== 0 ? step(ceilOff[i]) : 0;
  }

  const rooms: Record<number, Room> = {};
  for (let id = 1; id <= roomCount; id++)
    rooms[id] = { id, name: `Room ${id}`, type: o.generator === "bsp" ? "none" : "cave", color: roomColor(id, palette) };
  if (hasPassage) rooms[passageId] = { id: passageId, name: "Passage", type: "corridor", color: roomColor(passageId, palette) };

  const nodes: RoomGraphNode[] = atomicRooms.map((r, i) => {
    const id = i + 1;
    const connections = [...new Set(r.connections.map((c) => idMap.get(c)).filter((c): c is number => c !== undefined && c !== id))]
      .sort((a, b) => a - b);
    return { id, kind: "room", rect: { x: r.rect.x, z: r.rect.y, w: r.rect.w, h: r.rect.h }, connections };
  });
  if (hasPassage) {
    let x0 = width, z0 = height, x1 = -1, z1 = -1;
    const touches = new Set<number>();
    for (let z = 0; z < height; z++) {
      for (let x = 0; x < width; x++) {
        if (cells.roomId[z * width + x] !== passageId) continue;
        x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z);
        for (const [dx, dz] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
          const nx = x + dx, nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= width || nz >= height) continue;
          const r = cells.roomId[nz * width + nx];
          if (r !== 0 && r !== passageId) touches.add(r);
        }
      }
    }
    nodes.push({ id: passageId, kind: "corridor", rect: { x: x0, z: z0, w: x1 - x0 + 1, h: z1 - z0 + 1 }, connections: [...touches].sort((a, b) => a - b) });
  }

  const startRoomId = idMap.get(out.startRoomId) ?? 0;
  const endRoomId = idMap.get(out.endRoomId) ?? 0;
  const graph: LevelGraph = {
    generator: o.generator,
    seed: out.seed,
    options: o.generator === "bsp"
      ? { minRoomSize: o.minRoomSize, maxRoomSize: o.maxRoomSize, corridorWidth: o.corridorWidth }
      : { fill: o.fill, vaultedCeiling: o.vaultedCeiling, sunkenFloor: o.sunkenFloor },
    rooms: nodes,
    startRoomId,
    endRoomId,
  };

  const isOpen = (x: number, z: number) => x >= 0 && z >= 0 && x < width && z < height && cells.solid[z * width + x] === 0;
  /** The open cell of `roomId` nearest its node's rect centre (ties: smaller z, then smaller x), skipping `avoid`. */
  const pickCell = (roomId: number, avoid?: CellRef | null): CellRef | null => {
    const node = nodes.find((nd) => nd.id === roomId);
    if (!node) return null;
    const cx = node.rect.x + (node.rect.w - 1) / 2, cz = node.rect.z + (node.rect.h - 1) / 2;
    let best: CellRef | null = null, bestD = Infinity;
    for (let z = 0; z < height; z++) {
      for (let x = 0; x < width; x++) {
        const i = z * width + x;
        if (cells.solid[i] !== 0 || cells.roomId[i] !== roomId) continue;
        if (avoid && avoid.x === x && avoid.z === z) continue;
        const d = (x - cx) ** 2 + (z - cz) ** 2;
        if (d < bestD) { bestD = d; best = { x, z }; } // row-major scan: the first of equals has the smaller z, then x
      }
    }
    return best;
  };
  let startCell = startRoomId ? pickCell(startRoomId) : null;
  if (!startCell) {
    const i = cells.solid.indexOf(0);
    startCell = i >= 0 ? { x: i % width, z: Math.floor(i / width) } : null;
  }
  const stairsCell = endRoomId ? pickCell(endRoomId, startCell) : null;
  let startFacing: Facing = 0;
  if (startCell) {
    const dirs: [Facing, number, number][] = [[0, 0, -1], [1, 1, 0], [2, 0, 1], [3, -1, 0]];
    const open = dirs.find(([, dx, dz]) => isOpen(startCell!.x + dx, startCell!.z + dz));
    if (open) startFacing = open[0];
  }
  return { cells, rooms, graph, startCell, startFacing, stairsCell };
}
