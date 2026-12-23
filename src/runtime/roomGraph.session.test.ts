import { describe, expect, it, vi } from "vitest";
import type { Level, LevelGraph } from "../model/types";
import { createLevel } from "../model/ops";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const graph = (seed: number): LevelGraph => ({
  generator: "bsp", seed, options: {},
  rooms: [
    { id: 1, kind: "room", rect: { x: 1, z: 1, w: 3, h: 3 }, connections: [2] },
    { id: 2, kind: "corridor", rect: { x: 4, z: 2, w: 2, h: 1 }, connections: [1] },
  ],
  startRoomId: 1, endRoomId: 1,
});

function generated(name: string, seed: number): Level {
  const l = createLevel(name, 8, 8);
  l.cells.solid.fill(0);
  l.rooms = { 1: { id: 1, name: `${name} hall`, type: "none", color: "#0000aa" } };
  l.graph = graph(seed);
  return l;
}

describe("getRoomGraph in a session", () => {
  it("returns the current level's graph as a copy, another level's without travelling, null otherwise", async () => {
    const a = generated("A", 1);
    const b = generated("B", 2);
    const plain = createLevel("C", 8, 8);
    plain.cells.solid.fill(0);
    const { s } = await makeSession({ levels: [a, b, plain] });
    await s.ready;

    const g = s.getRoomGraph()!;
    expect(g).toEqual({
      rooms: [
        { id: 1, kind: "room", name: "A hall", rect: { x: 1, z: 1, w: 3, h: 3 }, connections: [2] },
        { id: 2, kind: "corridor", name: "Passage", rect: { x: 4, z: 2, w: 2, h: 1 }, connections: [1] },
      ],
      startRoomId: 1,
      endRoomId: 1,
    });
    g.rooms[0].connections.push(9);
    g.rooms[0].rect.w = 99;
    expect(s.getRoomGraph()!.rooms[0]).toMatchObject({ connections: [2], rect: { w: 3 } });

    expect(s.getRoomGraph(b.id)!.rooms[0].name).toBe("B hall");
    expect(s.getState().levelId).toBe(a.id);
    expect(s.getRoomGraph(plain.id)).toBeNull();
    expect(s.getRoomGraph("no-such-level")).toBeNull();
    expect(s.getRoomGraph("__proto__")).toBeNull();
    expect(() => s.getRoomGraph(5 as unknown as string)).toThrow("Roguelike: getRoomGraph(levelId) needs a level id string");

    s.destroy();
    expect(s.getRoomGraph()).toBeNull();
    expect(s.getRoomGraph(a.id)).toBeNull();
  });
});
