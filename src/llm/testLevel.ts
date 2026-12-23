// Test fixture for the src/llm tests (imported only by *.test.ts): a 9x7 level with two 3x5 rooms joined
// by a one-wide corridor cell (or a two-wide corridor).
//
//   z\x 012345678
//   0   #########
//   1   #111#222#
//   2   #111#222#     wide: (4,2) is open too
//   3   #111c222#     c = (4,3), room 3 (the passage)
//   4   #111#222#
//   5   #111#222#
//   6   #########
import { createLevel } from "../model/ops";
import type { Level } from "../model/types";

export function twoRoomLevel(opts: { wide?: boolean } = {}): Level {
  const l = createLevel("Test", 9, 7);
  l.id = "lvl_test";
  const open = (x: number, z: number, room: number) => {
    l.cells.solid[z * 9 + x] = 0;
    l.cells.roomId[z * 9 + x] = room;
  };
  for (let z = 1; z <= 5; z++) {
    for (let x = 1; x <= 3; x++) open(x, z, 1);
    for (let x = 5; x <= 7; x++) open(x, z, 2);
  }
  open(4, 3, 3);
  if (opts.wide) open(4, 2, 3);
  l.rooms = {
    1: { id: 1, name: "Room 1", type: "none", color: "#0000aa" },
    2: { id: 2, name: "Room 2", type: "none", color: "#00aa00" },
    3: { id: 3, name: "Passage", type: "corridor", color: "#555555" },
  };
  l.graph = {
    generator: "bsp", seed: 1, options: {}, startRoomId: 1, endRoomId: 2,
    rooms: [
      { id: 1, kind: "room", rect: { x: 1, z: 1, w: 3, h: 5 }, connections: [2] },
      { id: 2, kind: "room", rect: { x: 5, z: 1, w: 3, h: 5 }, connections: [1] },
      { id: 3, kind: "corridor", rect: { x: 4, z: 3, w: 1, h: 1 }, connections: [1, 2] },
    ],
  };
  return l;
}

/** A 9x7 bedroom "Barracks" (room 1, cells 2..10 by 1..7) with one doorway in its west wall into a passage (room 2). */
export function bedroomLevel(): Level {
  const l = createLevel("Keep", 12, 9);
  const open = (x: number, z: number, room: number) => {
    l.cells.solid[z * 12 + x] = 0;
    l.cells.roomId[z * 12 + x] = room;
  };
  for (let z = 1; z <= 7; z++) for (let x = 2; x <= 10; x++) open(x, z, 1);
  open(1, 4, 2);
  l.rooms = {
    1: { id: 1, name: "Barracks", type: "bedroom", color: "#0000aa" },
    2: { id: 2, name: "Passage", type: "corridor", color: "#555555" },
  };
  return l;
}
