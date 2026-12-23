import { describe, expect, it } from "vitest";
import { createLevel, createProject } from "../model/ops";
import type { GeneratedLevel } from "../model/roomGraph";
import type { ItemDef, Level, LevelGraph, RoomGraphNode } from "../model/types";
import {
  applyBriefRooms, briefOrder, briefProposal, bspKnobsFor, fitScore, graphOrder, mapRooms, parseBrief, type ParsedBrief,
} from "./briefFit";

import type { NewItem } from "./itemIdeas";

const node = (id: number, connections: number[], kind: "room" | "corridor" = "room"): RoomGraphNode =>
  ({ id, kind, rect: { x: 0, z: 0, w: 1, h: 1 }, connections });
const graph = (rooms: RoomGraphNode[], startRoomId = 1): LevelGraph =>
  ({ generator: "bsp", seed: 1, options: {}, rooms, startRoomId, endRoomId: 0 });

function brief(over: Partial<ParsedBrief> = {}): ParsedBrief {
  return {
    title: "Crypt", theme: "", notes: "", loot: "none", monsters: [], hazards: [],
    rooms: ["a", "b", "c", "d"].map((id) => ({ id, type: "none", name: id.toUpperCase(), description: "" })),
    connections: [["a", "b"], ["b", "c"], ["c", "d"]],
    ...over,
  };
}

/** A 17x7 level: rooms 1..4 (3x5 each) in a row, joined by one-wide corridor cells (room 5); a player start in room 1. */
function chainLevel(): Level {
  const l = createLevel("Chain", 17, 7);
  const open = (x: number, z: number, r: number) => { l.cells.solid[z * 17 + x] = 0; l.cells.roomId[z * 17 + x] = r; };
  for (let r = 1; r <= 4; r++) for (let z = 1; z <= 5; z++) for (let x = 0; x < 3; x++) open(1 + (r - 1) * 4 + x, z, r);
  for (const x of [4, 8, 12]) open(x, 3, 5);
  for (let r = 1; r <= 5; r++) l.rooms[r] = { id: r, name: r === 5 ? "Passage" : `Room ${r}`, type: r === 5 ? "corridor" : "none", color: "#000000" };
  l.graph = graph([node(1, [2]), node(2, [1, 3]), node(3, [2, 4]), node(4, [3]), node(5, [1, 2, 3, 4], "corridor")]);
  l.objects.push({ id: "start", kind: "playerStart", x: 2, z: 3, facing: 0, props: {} });
  return l;
}

const identityMap = () => new Map([["a", 1], ["b", 2], ["c", 3], ["d", 4]]);

describe("parseBrief", () => {
  it("gives null for no rooms", () => {
    expect(parseBrief(null).brief).toBeNull();
    expect(parseBrief({ rooms: [] }).brief).toBeNull();
    expect(parseBrief({ rooms: [{ id: "" }, 5] }).brief).toBeNull();
    expect(parseBrief({ rooms: [] }).warnings).toEqual(["barrow's brief had no rooms"]);
  });

  it("cleans rooms, connections, hazards, loot and monsters", () => {
    const { brief: b, warnings } = parseBrief({
      title: "  The Drowned Crypt ",
      theme: "wet", notes: 7,
      rooms: [
        { id: "a", type: "crypt", name: " Ossuary ", description: "x".repeat(300) },
        { id: "a", type: "hall", name: "dupe" },
        { id: "b", type: "spaceship" },
        { id: "c", type: "none", name: "n".repeat(80) },
        { id: "__proto__", type: "hall", name: "Proto" },
      ],
      connections: [["a", "b"], ["b", "a"], ["a", "a"], ["a", "zz"], ["b"], "ab", ["c", "__proto__"]],
      hazards: [
        { room: "a", recipe: "glyph-burst", strength: 7 },
        { room: "b", recipe: "summon-dragon", strength: 2 },
        { room: "nowhere", recipe: "glyph-burst", strength: 2 },
        { room: "c", recipe: "tile-spike-trap", strength: "x" },
      ],
      loot: "legendary",
      monsters: ["skeleton", "dragon", "custom", "rat", 3],
    });
    expect(b).not.toBeNull();
    expect(b!.title).toBe("The Drowned Crypt");
    expect(b!.notes).toBe("");
    expect(b!.rooms.map((r) => [r.id, r.type, r.name])).toEqual([
      ["a", "crypt", "Ossuary"], ["b", "none", "b"], ["c", "none", "n".repeat(60)], ["__proto__", "hall", "Proto"],
    ]);
    expect(b!.rooms[0].description).toHaveLength(240);
    expect(b!.connections).toEqual([["a", "b"], ["c", "__proto__"]]);
    expect(b!.hazards).toEqual([{ room: "a", recipe: "glyph-burst", strength: 3 }, { room: "c", recipe: "tile-spike-trap", strength: 2 }]);
    expect(b!.loot).toBe("modest");
    expect(b!.monsters).toEqual(["skeleton", "rat"]);
    expect(warnings.length).toBe(5); // 1 recipe, 1 room, 3 monsters
  });

  it("caps the brief at 12 rooms and defaults the title", () => {
    const { brief: b, warnings } = parseBrief({ rooms: Array.from({ length: 15 }, (_, i) => ({ id: `r${i}` })) });
    expect(b!.rooms).toHaveLength(12);
    expect(b!.title).toBe("Untitled dungeon");
    expect(warnings[0]).toMatch(/12 rooms; 3 dropped/);
  });
});

describe("bspKnobsFor", () => {
  it("sizes rooms for 48x48 with 6 rooms", () => {
    // sqrt(48*48*0.35/6) = 11.59 -> 12
    expect(bspKnobsFor(48, 48, 6, 42)).toEqual({ seed: 42, minRoomSize: 9, maxRoomSize: 15, corridorWidth: 1 });
    expect(bspKnobsFor(16, 16, 12, 1)).toMatchObject({ minRoomSize: 3, maxRoomSize: 7 });
    expect(bspKnobsFor(128, 128, 1, 1)).toMatchObject({ minRoomSize: 13, maxRoomSize: 19 });
  });
});

describe("briefOrder and graphOrder", () => {
  it("walks the brief breadth-first in rooms order, appending unreached rooms", () => {
    const b = brief({ connections: [["a", "c"], ["a", "b"], ["c", "d"]] });
    expect(briefOrder(b)).toEqual(["a", "b", "c", "d"]);
    expect(briefOrder(brief({ connections: [["a", "c"]] }))).toEqual(["a", "c", "b", "d"]);
  });

  it("walks room nodes breadth-first from the start, neighbours ascending, appending unreached ones", () => {
    const g = graph([node(3, [1, 4]), node(1, [3, 2]), node(2, [1]), node(4, [3]), node(6, []), node(5, [1], "corridor")], 3);
    expect(graphOrder(g)).toEqual([3, 1, 4, 2, 6]);
    expect(graphOrder({ ...g, startRoomId: 5 })).toEqual([1, 2, 3, 4, 6]); // the start isn't a room node
  });
});

describe("mapRooms and fitScore", () => {
  it("drops brief rooms past the generated ones", () => {
    const g = graph([node(1, [2]), node(2, [1])]);
    expect(mapRooms(brief(), g)).toEqual({ pairs: [["a", 1], ["b", 2]], dropped: ["c", "d"] });
  });

  it("prefers an exact count and counts missing edges", () => {
    const exact = graph([node(1, [2]), node(2, [1, 3]), node(3, [2, 4]), node(4, [3])]);
    const missing = graph([node(1, [2, 3, 4]), node(2, [1]), node(3, [1]), node(4, [1])]);
    const fewer = graph([node(1, [2]), node(2, [1, 3]), node(3, [2])]);
    const more = graph([node(1, [2]), node(2, [1, 3]), node(3, [2, 4]), node(4, [3, 5]), node(5, [4])]);
    expect(fitScore(brief(), exact)).toBe(0);
    // mapping a1 b2 c3 d4: b-c (2-3) and c-d (3-4) are missing
    expect(fitScore(brief(), missing)).toBe(2);
    expect(fitScore(brief(), fewer)).toBe(15);
    expect(fitScore(brief(), more)).toBe(10);
  });
});

describe("applyBriefRooms", () => {
  it("names, types and describes rooms and warns about the rest", () => {
    const rooms = { 1: { id: 1, name: "Room 1", type: "none" as const, color: "#000" }, 2: { id: 2, name: "Room 2", type: "none" as const, color: "#000" } };
    const gen: GeneratedLevel = {
      cells: createLevel("x", 2, 2).cells, rooms, graph: graph([node(1, []), node(2, [])]), startCell: null, startFacing: 0, stairsCell: null,
    };
    const b = brief({
      rooms: [
        { id: "a", type: "crypt", name: "Ossuary", description: "Bones." },
        { id: "b", type: "none", name: "Well", description: "" },
        { id: "c", type: "hall", name: "Hall", description: "" },
      ],
      connections: [["a", "b"], ["b", "c"]],
    });
    const r = applyBriefRooms(gen, b);
    expect(r.generated.rooms[1]).toMatchObject({ name: "Ossuary", type: "crypt", description: "Bones." });
    expect(r.generated.rooms[2]).toEqual({ id: 2, name: "Well", type: "none", color: "#000" });
    expect(rooms[1].name).toBe("Room 1"); // not mutated
    expect([...r.mapping]).toEqual([["a", 1], ["b", 2]]);
    expect(r.warnings).toEqual(['Room "Hall" didn\'t fit the layout; dropped', '"Ossuary" and "Well" aren\'t connected in the layout']);
  });
});

describe("briefProposal", () => {
  const items: ItemDef[] = [
    { id: "i2", name: "Gem", sprite: "", kind: "treasure", valueTier: 2, slots: 1 },
    { id: "i1", name: "Potion", sprite: "", kind: "consumable", valueTier: 1, slots: 1 },
    { id: "i0", name: "Key", sprite: "", kind: "key", valueTier: 1, slots: 1 },
  ];
  const project = () => { const p = createProject(); p.items = items; return p; };
  const opts = { seed: 7, density: "moderate" as const, avoid: [] };

  it("builds hazard rows per mapped room, all checked", () => {
    const level = chainLevel();
    const b = brief({ hazards: [{ room: "b", recipe: "tile-spike-trap", strength: 1 }, { room: "c", recipe: "plate-fires-gas-vent", strength: 3 }] });
    const p = briefProposal(level, project(), b, identityMap(), opts);
    expect(p.rows.map((r) => [r.key, r.roomId, r.label])).toEqual([["r0", 2, "Spike trap (strength 1)"], ["r1", 3, "Gas vent (strength 3)"]]);
    expect(p.rows.every((r) => r.checked)).toBe(true);
    expect(p).toMatchObject({ levelId: level.id, source: "generate", title: "Crypt", roomText: [] });
  });

  it("outlines monsters, chests and items, not traps, in the level palette's nearest colour to black", () => {
    const level = chainLevel();
    level.palette = ["#ffffff", "#201008"];
    const b = brief({ loot: "poor", monsters: ["skeleton"], hazards: [{ room: "b", recipe: "treasure-tamper-gas", strength: 1 }] });
    const gem: NewItem = { def: { id: "new1", name: "Idol", sprite: "", kind: "junk", valueTier: 0, slots: 1 } };
    const objects = briefProposal(level, project(), b, identityMap(), { ...opts, newItems: [gem] }).rows.flatMap((r) => r.objects);
    expect(new Set(objects.map((o) => o.kind))).toEqual(new Set(["loot", "trap", "monster", "item"]));
    for (const o of objects) {
      if (o.kind === "trap") expect(o.props).not.toHaveProperty("effects");
      else expect(o.props.effects).toMatchObject([{ type: "outline", enabled: true, params: { width: 1, colour: "#201008" } }]);
    }
  });

  it("places monsters outside the start room by density", () => {
    const rooms = (density: "sparse" | "moderate" | "rich") =>
      briefProposal(chainLevel(), project(), brief({ monsters: ["skeleton", "zombie"] }), identityMap(), { ...opts, density }).rows.map((r) => [r.roomId, r.label]);
    expect(rooms("moderate")).toEqual([[2, "skeleton"], [3, "zombie"], [4, "skeleton"]]);
    expect(rooms("sparse")).toEqual([[2, "skeleton"], [4, "zombie"]]);
    expect(rooms("rich")).toEqual([[2, "skeleton"], [2, "zombie"], [3, "skeleton"], [3, "zombie"], [4, "skeleton"], [4, "zombie"]]);
  });

  it("puts loot in the farthest rooms first, with items round-robin", () => {
    const p = briefProposal(chainLevel(), project(), brief({ loot: "rich" }), identityMap(), opts);
    expect(p.rows.map((r) => [r.roomId, r.label])).toEqual([[4, "Chest (10d6 gp, 2 items)"], [3, "Chest (10d6 gp, 2 items)"], [2, "Chest (10d6 gp, 2 items)"]]);
    expect(p.rows.map((r) => r.objects[0].props.itemIds)).toEqual([["i1", "i2"], ["i1", "i2"], ["i1", "i2"]]);
    const poor = briefProposal(chainLevel(), project(), brief({ loot: "poor" }), identityMap(), opts);
    expect(poor.rows.map((r) => [r.roomId, r.label])).toEqual([[4, "Chest (2d6 gp)"]]);
    const avoided = briefProposal(chainLevel(), project(), brief({ loot: "modest" }), identityMap(), { ...opts, avoid: ["potion"] });
    expect(avoided.rows.map((r) => r.objects[0].props.itemIds)).toEqual([["i2"], ["i2"]]);
  });

  it("puts a portcullis plate on the party's side of a dead-end room", () => {
    const p = briefProposal(chainLevel(), project(), brief({ hazards: [{ room: "d", recipe: "plate-opens-portcullis", strength: 2 }] }), identityMap(), opts);
    const objects = p.rows.flatMap((r) => r.objects);
    const where = (type: string) => objects.filter((o) => o.trapType === type).map((o) => `${o.x},${o.z}`);
    expect([where("door"), where("pressurePlate")]).toEqual([["12,3"], ["10,3"]]);
  });

  it("keeps additions off the player start and warns when a recipe can't fit", () => {
    const p = briefProposal(chainLevel(), project(), brief({ hazards: [{ room: "a", recipe: "tile-spike-trap", strength: 2 }] }), identityMap(), opts);
    expect(p.rows[0].objects[0]).not.toMatchObject({ x: 2, z: 3 });
    const wide = chainLevel();
    wide.cells.solid[2 * 17 + 4] = 0; // the first corridor is now two wide: room 1 has no doorway
    wide.cells.roomId[2 * 17 + 4] = 5;
    const w = briefProposal(wide, project(), brief({ hazards: [{ room: "a", recipe: "plate-opens-portcullis", strength: 2 }] }), identityMap(), opts);
    expect(w.rows).toEqual([]);
    expect(w.warnings).toEqual(["Plate-opened portcullis in Room 1: no doorway (single-width corridor mouth) into this room"]);
  });

  describe("with new items", () => {
    const item = (id: string, kind: ItemDef["kind"], room?: string): NewItem =>
      ({ def: { id, name: id, sprite: "ascii/042", kind, valueTier: 1, slots: 1 }, ...(room ? { room } : {}) });
    const fresh = [item("cup", "treasure", "b"), item("rag", "junk", "c"), item("tea", "consumable"), item("bead", "treasure"), item("pin", "treasure"), item("urn", "treasure"), item("bone key", "key")];
    const run = (loot: ParsedBrief["loot"], newItems: NewItem[], level = chainLevel()) => briefProposal(level, project(), brief({ loot }), identityMap(), { ...opts, newItems });
    const loose = (p: ReturnType<typeof run>) => p.rows.filter((r) => r.label.startsWith("Item: ")).map((r) => [r.roomId, r.label]);

    it("fills chests with them before the catalogue's own", () => {
      const chests = (p: ReturnType<typeof run>) => p.rows.filter((r) => r.label.startsWith("Chest")).flatMap((r) => r.objects[0].props.itemIds);
      expect(chests(run("rich", fresh))).toEqual(["cup", "tea", "bead", "pin", "urn", "i1"]);
      expect(chests(run("modest", fresh.slice(0, 1)))).toEqual(["cup", "i1"]);
    });

    it("lays the rest on the floor by loot level, in their own rooms when they have one", () => {
      expect(loose(run("none", fresh))).toEqual([]);
      expect(loose(run("poor", fresh))).toEqual([[2, "Item: cup"]]);
      expect(loose(run("modest", fresh))).toEqual([[3, "Item: rag"], [1, "Item: bead"]]);
      const many = Array.from({ length: 12 }, (_, i) => item(`j${i}`, "junk"));
      expect(loose(run("rich", many)).map(([id]) => id)).toEqual([1, 2, 3, 4]);
    });

    it("adds the key, then the door of a dead-end room that needs it", () => {
      const p = run("modest", fresh);
      const key = p.rows.find((r) => r.label === "Key: bone key")!;
      const door = p.rows.find((r) => r.label === "Locked door (opened by the bone key)")!;
      expect(door).toMatchObject({ roomId: 4, keyRow: key.key, objects: [{ x: 12, z: 3, props: { startsLocked: true, keyItemIds: ["bone key"] } }] });
      expect(key).toMatchObject({ roomId: 3, objects: [{ kind: "item", props: { itemId: "bone key" } }] });
      expect(p.rows.filter((r) => r.keyRow)).toEqual([door]);
      expect(p.warnings).toEqual([]);
    });

    it("warns when no room can be locked", () => {
      const l = chainLevel();
      l.objects.push({ id: "down", kind: "stairs", x: 15, z: 3, facing: 0, props: {} });
      const p = run("none", fresh, l);
      expect(p.rows).toEqual([]);
      expect(p.warnings).toEqual(["bone key: no dead-end room could be locked, so it has no door; the key is in the Items panel"]);
    });

    it("is deterministic for a seed", () => {
      const shape = () => run("rich", fresh).rows.map((r) => [r.roomId, r.label, r.objects.map((o) => [o.x, o.z])]);
      expect(shape()).toEqual(shape());
    });
  });

  it("is deterministic for a seed", () => {
    const shape = () => briefProposal(chainLevel(), project(), brief({
      monsters: ["rat"], loot: "modest", hazards: [{ room: "d", recipe: "tripwire-fires-darts", strength: 2 }],
    }), identityMap(), { ...opts, density: "rich" }).rows.map((r) => [r.label, r.objects.map((o) => [o.kind, o.trapType, o.x, o.z, o.facing])]);
    expect(shape()).toEqual(shape());
  });
});
