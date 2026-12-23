import { describe, expect, it } from "vitest";
import { generateLevelContent } from "../engine/generateLevel";
import { createLevel, createProject } from "../model/ops";
import type { Level, PlacedObject } from "../model/types";
import { PALETTE } from "../palette";
import { bspKnobsFor } from "./briefFit";
import { doorIsSafe, placeKeyAndDoor } from "./keyDoor";
import { closedCells, floodFrom, levelOrigin, lockedIn } from "./reach";
import type { RecipeCtx } from "./recipes";
import { roomSlots, seededRng, takenCells } from "./slots";

const W = 15;
const obj = (id: string, kind: PlacedObject["kind"], x: number, z: number, props: Record<string, unknown> = {}, trapType?: string): PlacedObject =>
  ({ id, kind, x, z, facing: 0, props, ...(trapType ? { trapType } : {}) });

/**
 * Hall (room 1) with three rooms below it, each behind a one-wide gap (room 9, the passage). The party starts in
 * the hall at (2,1).
 *
 *       x 1 2 3 4 5 6 7 8 9 ...  13
 *   z 1-2 [ 1 1 1 1 1 1 1 1 1 1 1 1 1 ]
 *   z 3       .       .         .          gaps at x = 2, 7, 12
 *   z 4-6 [2 2 2]   [3 3 3]   [4 4 4]      x 1-3, 6-8, 11-13
 */
function hallLevel(): Level {
  const l = createLevel("Hall", W, 8);
  const open = (x: number, z: number, r: number) => { l.cells.solid[z * W + x] = 0; l.cells.roomId[z * W + x] = r; };
  for (let x = 1; x <= 13; x++) for (const z of [1, 2]) open(x, z, 1);
  [2, 7, 12].forEach((gx, i) => {
    open(gx, 3, 9);
    for (let z = 4; z <= 6; z++) for (let x = gx - 1; x <= gx + 1; x++) open(x, z, i + 2);
  });
  for (const id of [1, 2, 3, 4]) l.rooms[id] = { id, name: `Room ${id}`, type: "none", color: "#000000" };
  l.graph = {
    generator: "bsp", seed: 1, options: {}, startRoomId: 1, endRoomId: 0,
    rooms: [1, 2, 3, 4].map((id) => ({ id, kind: "room" as const, rect: { x: 0, z: 0, w: 1, h: 1 }, connections: id === 1 ? [2, 3, 4] : [1] })),
  };
  l.objects.push(obj("start", "playerStart", 2, 1));
  return l;
}

const DIST = new Map([[1, 0], [2, 1], [3, 1], [4, 1]]);

function run(level: Level, dist: ReadonlyMap<number, number> = DIST, roomIds: number[] = [1, 2, 3, 4], seed = 1) {
  const shared = { level, project: createProject(), taken: takenCells(level), rng: seededRng(seed), avoid: [], placed: [] as PlacedObject[] };
  const before = new Set(shared.taken);
  const ctxFor = (roomId: number): RecipeCtx => ({ ...shared, slots: roomSlots(level, roomId) });
  return { r: placeKeyAndDoor(ctxFor, { level, keyItemId: "bone", roomIds, dist }), taken: shared.taken, before };
}
const applied = (level: Level, r: NonNullable<ReturnType<typeof run>["r"]>): Level => ({ ...level, objects: [...level.objects, ...r.door.objects, ...r.key.objects] });
const safe = (level: Level, r: NonNullable<ReturnType<typeof run>["r"]>) => doorIsSafe(applied(level, r), r.door.objects[0], r.key.objects[0]);
const wall = (l: Level, x: number, z: number) => { l.cells.solid[z * W + x] = 1; };
const open = (l: Level, x: number, z: number, r: number) => { l.cells.solid[z * W + x] = 0; l.cells.roomId[z * W + x] = r; };

describe("cells and floods", () => {
  it("closes blocking objects and locked doors, not open doors or loose items", () => {
    const l = hallLevel();
    const objects = [
      obj("c", "loot", 1, 5), obj("d1", "trap", 2, 3, { startsLocked: true }, "door"), obj("d2", "trap", 7, 3, { startsLocked: false }, "door"), obj("i", "item", 3, 5),
    ];
    expect([...closedCells(l, objects)].sort((a, b) => a - b)).toEqual([3 * W + 2, 5 * W + 1]);
    expect(floodFrom(l, { x: 2, z: 1 }, closedCells(l, objects)).has(5 * W + 2)).toBe(false);
    expect(floodFrom(l, { x: 2, z: 1 }, new Set()).has(5 * W + 2)).toBe(true);
    expect(floodFrom(l, { x: 0, z: 0 }, new Set()).size).toBe(0);
    expect(floodFrom(l, { x: 2, z: 1 }, new Set([W + 2])).size).toBe(0);
  });
  it("splits the level at a door", () => {
    const l = hallLevel();
    const r = lockedIn(l, l.objects, { x: 2, z: 3 })!;
    expect(r.inside.size).toBe(9);
    expect(r.outside.has(3 * W + 2)).toBe(false);
    expect(r.outside.has(5 * W + 7)).toBe(true);
  });
  it("starts from the player, else the graph's start room", () => {
    const l = hallLevel();
    expect(levelOrigin(l)).toEqual({ x: 2, z: 1 });
    l.objects = [];
    expect(l.cells.roomId[levelOrigin(l)!.z * W + levelOrigin(l)!.x]).toBe(1);
    delete l.graph;
    expect(levelOrigin(l)).toBeNull();
    expect(lockedIn(l, [], { x: 2, z: 3 })).toBeNull();
  });
});

describe("placeKeyAndDoor", () => {
  it("locks a dead-end room and leaves its key outside", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const l = hallLevel();
      const { r, taken } = run(l, DIST, [1, 2, 3, 4], seed);
      expect(r).toMatchObject({ doorRoom: 2, keyRoom: 3 });
      expect(r!.door.objects[0]).toMatchObject({ x: 2, z: 3 });
      expect(safe(l, r!)).toBe(true);
      for (const c of [...r!.door.cells, ...r!.key.cells]) expect(taken.has(c)).toBe(true);
    }
  });

  it("prefers a room with a chest, then a treasury, then the farthest", () => {
    const far = new Map([[1, 0], [2, 1], [3, 2], [4, 3]]);
    const l = hallLevel();
    expect(run(l, far).r!.doorRoom).toBe(4);
    l.rooms[3].type = "treasury";
    expect(run(l, far).r!.doorRoom).toBe(3);
    l.objects.push(obj("chest", "loot", 1, 6));
    expect(run(l, far).r!.doorRoom).toBe(2);
  });

  it("refuses the start room, a room with the stairs, one with two ways in and one that leads on", () => {
    const only = (l: Level, id: number) => run(l, DIST, [1, id]).r;
    expect(only(hallLevel(), 2)).not.toBeNull();
    expect(run(hallLevel(), DIST, [1]).r).toBeNull();

    const start = hallLevel();
    start.graph!.startRoomId = 2;
    expect(only(start, 2)).toBeNull();
    const inside = hallLevel();
    inside.objects = [obj("start", "playerStart", 2, 5)];
    expect(only(inside, 2)).toBeNull();

    const stairs = hallLevel();
    stairs.objects.push(obj("down", "stairs", 2, 5));
    expect(only(stairs, 2)).toBeNull();

    const joined = hallLevel(); // rooms 2 and 3 joined below: each has two ways in
    for (const x of [4, 5]) open(joined, x, 5, 9);
    expect(only(joined, 2)).toBeNull();
    wall(joined, 7, 3); // room 3 is now only reached through room 2
    expect(only(joined, 2)).toBeNull();
    expect(only(joined, 3)).toMatchObject({ doorRoom: 3 });
  });

  it("never puts the key behind another locked door", () => {
    const l = hallLevel();
    l.objects.push(obj("gate", "trap", 7, 3, { startsLocked: true }, "door"));
    for (let seed = 1; seed <= 10; seed++) {
      const { r } = run(l, DIST, [1, 2, 3, 4], seed);
      expect(r).toMatchObject({ doorRoom: 2, keyRoom: 4 });
      expect(safe(l, r!)).toBe(true);
    }
  });

  it("gives null and reserves nothing without a graph, rooms or doorways", () => {
    const none = hallLevel();
    delete none.graph;
    const empty = hallLevel();
    empty.graph!.rooms = [];
    empty.graph!.startRoomId = 0;
    empty.objects = [];
    const wide = hallLevel();
    for (const x of [3, 8, 13]) open(wide, x, 3, 9);
    for (const { r, taken, before } of [run(none), run(empty), run(wide), run(hallLevel(), DIST, [])]) {
      expect(r).toBeNull();
      expect(taken).toEqual(before);
    }
  });

  it("works from the graph's start room on a level without a player start", () => {
    const l = hallLevel();
    l.objects = [];
    const { r } = run(l);
    expect(r).toMatchObject({ doorRoom: 2 });
    expect(safe(l, r!)).toBe(true);
  });

  it("is safe on real layouts", async () => {
    let found = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const gen = await generateLevelContent(64, 64, { generator: "bsp", ...bspKnobsFor(64, 64, 6, seed) }, PALETTE);
      const l = createLevel("G", 64, 64);
      Object.assign(l, { cells: gen.cells, rooms: gen.rooms, graph: gen.graph });
      if (gen.startCell) l.objects.push(obj("start", "playerStart", gen.startCell.x, gen.startCell.z));
      if (gen.stairsCell) l.objects.push(obj("down", "stairs", gen.stairsCell.x, gen.stairsCell.z));
      const { r } = run(l, new Map(), gen.graph.rooms.filter((n) => n.kind === "room").map((n) => n.id), seed);
      if (!r) continue;
      found++;
      expect(safe(l, r), `seed ${seed}`).toBe(true);
    }
    expect(found).toBeGreaterThan(0);
  });
});
