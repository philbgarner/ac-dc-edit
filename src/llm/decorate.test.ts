import { describe, expect, it } from "vitest";
import { createLevel, createProject } from "../model/ops";
import { CREATURE_TYPES } from "../traps/registry";
import type { ItemDef, Level, PlacedObject, Project } from "../model/types";
import type { DecorateRequest } from "./barrowClient";
import { decorateCatalog } from "./catalogue";
import {
  MAX_CONTEXT_OBJECTS, buildDecorateRequest, contextObjects, objectRoom, parseDecoratePlan, remapSampleReply, roomConnections, roomHints,
  suggestedPlacements, type DecorateOpts,
} from "./decorate";
import { openAreas } from "./areas";
import { roomStaysOpen } from "./placer";
import { takenCells } from "./slots";
import sampleResponse from "./fixtures/decorate-response.sample.json";
import sampleRequest from "./fixtures/decorate-request.sample.json";

//   x 0123456789012
//   0 #############
//   1 #111#222#333#
//   2 #111#222#333#
//   3 #111c222c333#   c = corridor cells, room 4 (Passage)
//   4 #111#222#333#
//   5 #111#222#333#
//   6 #############
// Room 1 "Room 1" (unnamed), room 2 "Armoury", room 3 "Room 3" with a description.
const W = 13;
function testLevel(): Level {
  const l = createLevel("Keep", W, 7);
  l.id = "lvl_keep";
  const open = (x: number, z: number, r: number) => { l.cells.solid[z * W + x] = 0; l.cells.roomId[z * W + x] = r; };
  for (let z = 1; z <= 5; z++) for (let k = 0; k < 3; k++) { open(1 + k, z, 1); open(5 + k, z, 2); open(9 + k, z, 3); }
  open(4, 3, 4);
  open(8, 3, 4);
  l.rooms = {
    1: { id: 1, name: "Room 1", type: "none", color: "#000" },
    2: { id: 2, name: "Armoury", type: "none", color: "#000" },
    3: { id: 3, name: "Room 3", type: "crypt", color: "#000", description: "Cold." },
    4: { id: 4, name: "Passage", type: "corridor", color: "#000" },
  };
  l.graph = {
    generator: "bsp", seed: 1, options: {}, startRoomId: 1, endRoomId: 3,
    rooms: [
      { id: 1, kind: "room", rect: { x: 1, z: 1, w: 3, h: 5 }, connections: [2] },
      { id: 2, kind: "room", rect: { x: 5, z: 1, w: 3, h: 5 }, connections: [1, 3] },
      { id: 3, kind: "room", rect: { x: 9, z: 1, w: 3, h: 5 }, connections: [2] },
      { id: 4, kind: "corridor", rect: { x: 4, z: 3, w: 5, h: 1 }, connections: [1, 2, 3] },
    ],
  };
  l.objects = [
    { id: "start", kind: "playerStart", x: 1, z: 1, facing: 1, props: {} },
    { id: "ogre", kind: "monster", x: 2, z: 3, facing: 0, props: { type: "ogre", name: "Grull", notes: "the gatekeeper" } },
    { id: "table", kind: "decoration", x: 5, z: 1, facing: 0, props: { type: "table" } },
    { id: "plate", kind: "trap", trapType: "pressurePlate", x: 10, z: 3, facing: 0, props: {} },
    { id: "stairs", kind: "stairs", x: 11, z: 5, facing: 0, props: {} },
  ];
  return l;
}

const ITEMS: ItemDef[] = [
  { id: "key1", name: "Gold key", sprite: "", kind: "key", valueTier: 1, slots: 1 },
  { id: "pot1", name: "Fire potion", sprite: "items/pot", kind: "consumable", valueTier: 1, slots: 1 },
];
function project(level: Level): Project {
  const p = createProject();
  p.levels = [level];
  p.items = structuredClone(ITEMS);
  return p;
}

const OPTS: DecorateOpts = {
  prompt: "an ogre's lair", seed: 42, model: "", theme: "", avoid: [], density: "moderate", difficulty: 2,
  maxPlacements: 12, allowTraps: true, roomIds: [1, 2, 3],
};

function setup(opts: Partial<DecorateOpts> = {}) {
  const level = testLevel();
  const p = project(level);
  const { request, trimmed } = buildDecorateRequest(level, p, { ...OPTS, ...opts });
  return { level, p, request, trimmed };
}

const plan = (additions: unknown[], rooms: unknown[] = []) => ({ format: "barrow.decoration-plan", version: 1, rooms, additions, notes: "n" });

describe("roomConnections", () => {
  it("reads the room graph, filtered to the sent rooms", () => {
    expect([...roomConnections(testLevel(), new Set([1, 2, 3]))]).toEqual([[1, [2]], [2, [1, 3]], [3, [2]]]);
    expect([...roomConnections(testLevel(), new Set([1, 3]))]).toEqual([[1, []], [3, []]]);
  });
  it("falls back to cell adjacency without a graph", () => {
    const l = testLevel();
    delete l.graph;
    expect([...roomConnections(l, new Set([1, 2, 3, 4]))]).toEqual([[1, [4]], [2, [4]], [3, [4]], [4, [1, 2, 3]]]);
    expect([...roomConnections(l, new Set([1, 2]))]).toEqual([[1, []], [2, []]]);
  });
});

describe("roomHints", () => {
  it("lists kinds with free cells and near hints for objects in or within 2 cells", () => {
    const l = testLevel();
    expect(roomHints(l, 1, takenCells(l))).toEqual(["center", "corner", "wall", "doorway", "floor", "near:start", "near:ogre", "near:table"]);
    // Room 3: the plate and stairs are never near hints.
    expect(roomHints(l, 3, takenCells(l)).filter((h) => h.startsWith("near:"))).toEqual([]);
  });
  it("drops a kind with no free cell", () => {
    const l = testLevel();
    const taken = takenCells(l);
    taken.add(3 * W + 4);
    expect(roomHints(l, 1, taken)).not.toContain("doorway");
    for (let z = 1; z <= 5; z++) for (let x = 1; x <= 3; x++) taken.add(z * W + x);
    expect(roomHints(l, 1, taken).filter((h) => !h.startsWith("near:"))).toEqual([]);
  });
  it("gives at most 4 near hints", () => {
    const l = testLevel();
    for (let i = 0; i < 6; i++) l.objects.push({ id: `rat${i}`, kind: "monster", x: 1 + (i % 3), z: 4 + Math.floor(i / 3), props: { type: "rat" } });
    expect(roomHints(l, 1, takenCells(l)).filter((h) => h.startsWith("near:"))).toEqual(["near:start", "near:ogre", "near:table", "near:rat0"]);
  });
});

describe("objectRoom and contextObjects", () => {
  it("reads the room at the object's cell", () => {
    expect(objectRoom(testLevel(), { id: "x", kind: "item", x: 6, z: 2, props: {} })).toBe(2);
    expect(objectRoom(testLevel(), { id: "x", kind: "item", x: 60, z: 2, props: {} })).toBe(0);
  });
  it("orders by priority and fills type, name and notes", () => {
    const l = testLevel();
    l.objects.push({ id: "npc", kind: "npc", x: 6, z: 4, props: { name: "Old Tam" } });
    const c = contextObjects(l, new Set([1, 2, 3]));
    expect(c.map((o) => o.id)).toEqual(["ogre", "npc", "table", "start", "stairs", "plate"]);
    expect(c[0]).toEqual({ id: "ogre", kind: "monster", type: "ogre", name: "Grull", notes: "the gatekeeper", room: 1, fixed: true });
    expect(c[1].name).toBe("Old Tam");
    expect(c.find((o) => o.id === "plate")!.type).toBe("pressurePlate");
  });
  it("cuts notes to 120 and the list to 40", () => {
    const l = testLevel();
    l.objects[1].props.notes = "x".repeat(300);
    for (let i = 0; i < 50; i++) l.objects.push({ id: `d${i}`, kind: "decoration", x: 6, z: 4, props: { type: "crate" } });
    const c = contextObjects(l, new Set([1, 2, 3]));
    expect(c).toHaveLength(MAX_CONTEXT_OBJECTS);
    expect(c[0].notes).toHaveLength(120);
  });
});

describe("buildDecorateRequest", () => {
  it("marks only unnamed, undescribed rooms text-editable and leaves out an empty model", () => {
    const { request, trimmed } = setup();
    expect(request.level.rooms.map((r) => [r.id, r.text_editable, r.cells])).toEqual([[1, true, 15], [2, false, 15], [3, false, 15]]);
    expect(request.level.rooms[0].connections).toEqual([2]);
    expect(request).not.toHaveProperty("model");
    expect(setup({ model: "main" }).request.model).toBe("main");
    expect(request.limits).toEqual({ density: "moderate", difficulty: 2, max_placements: 12, preserve_existing: true, allow_new_traps: true, allow_texture_changes: false });
    expect(request.options).toEqual({ temperature: 0.7, max_tokens: 900, think: false });
    expect(request.catalog.recipes.length).toBeGreaterThan(0);
    expect(trimmed).toEqual([]);
  });
  it("empties the recipes without traps and clamps max placements", () => {
    const { request } = setup({ allowTraps: false, maxPlacements: 99 });
    expect(request.catalog.recipes).toEqual([]);
    expect(request.limits.allow_new_traps).toBe(false);
    expect(request.limits.max_placements).toBe(99);
  });
  it("drops missing and empty rooms and cuts to 12", () => {
    const l = createLevel("Big", 40, 3);
    for (let r = 1; r <= 15; r++) {
      l.cells.solid[1 * 40 + r * 2] = 0;
      l.cells.roomId[1 * 40 + r * 2] = r;
      l.rooms[r] = { id: r, name: `Room ${r}`, type: "none", color: "#000" };
    }
    l.rooms[16] = { id: 16, name: "Empty", type: "none", color: "#000" };
    const { request } = buildDecorateRequest(l, project(l), { ...OPTS, roomIds: [16, 99, ...Array.from({ length: 15 }, (_, i) => i + 1)] });
    expect(request.level.rooms.map((r) => r.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });
  it("trims in order on a bloated level", () => {
    const l = testLevel();
    for (let i = 0; i < 40; i++) l.objects.push({ id: `obj_${i}`, kind: i < 10 ? "trap" : "monster", trapType: i < 10 ? "spikes" : undefined, x: 6, z: 4, props: { type: "rat", notes: "n".repeat(120) } });
    l.rooms[3].description = "d".repeat(240);
    const p = project(l);
    for (let i = 0; i < 40; i++) p.items.push({ id: `item_${i}`, name: `${"long item name ".repeat(6)}${i}`, sprite: "", kind: "junk", valueTier: 0, slots: 1 });
    const { request, trimmed } = buildDecorateRequest(l, p, OPTS);
    expect(trimmed.slice(0, 2)).toEqual(["object notes shortened", "traps left out of the context"]);
    expect(request.level.objects.every((o) => o.notes.length <= 60)).toBe(true);
    expect(request.level.objects.some((o) => o.kind === "trap")).toBe(false);
    // The fixed order: never a later step without the earlier ones.
    const order = ["object notes shortened", "traps left out of the context", "only 20 objects sent", "room descriptions shortened"];
    expect(order.slice(0, trimmed.filter((t) => order.includes(t)).length)).toEqual(trimmed.filter((t) => order.includes(t)));
    expect(JSON.stringify(request).length <= 12_000 || trimmed.includes("the request is large; select fewer rooms")).toBe(true);
  });
});

describe("parseDecoratePlan", () => {
  it("turns a valid plan into rows and room text", () => {
    const { level, p, request } = setup();
    const prop = parseDecoratePlan(plan(
      [
        { room: 1, kind: "monster", id: "goblin", hint: "near:ogre", count: 2, note: "guards" },
        { room: 2, kind: "monster", id: "skeleton", hint: "wall" },
        { room: 1, kind: "loot", id: "chest", hint: "corner", items: ["pot1", "nope", "key1", "key1"] },
        { room: 3, kind: "recipe", id: "plate-opens-pit", strength: 3 },
        { room: 2, kind: "item", id: "pot1", hint: "floor", note: "dropped" },
      ],
      [{ id: 1, name: "Gatehouse", type: "hall", description: "Bones." }],
    ), level, p, request, 7);
    expect(prop).toMatchObject({ levelId: level.id, source: "decorate", title: "Decorate Keep", notes: "n" });
    expect(prop.rows.map((r) => [r.key, r.roomId, r.label])).toEqual([
      ["d0", 1, "goblin"], ["d1", 1, "goblin"], ["d2", 2, "skeleton"], ["d3", 1, "chest"], ["d4", 3, "Pit trap (strength 3)"], ["d5", 2, "Fire potion"],
    ]);
    expect(prop.rows[0].objects[0].props).toMatchObject({ type: "goblin", notes: "guards", sprite: "ascii/111" });
    expect(prop.rows[3].objects[0].props.itemIds).toEqual(["pot1", "key1"]);
    const pit = prop.rows[4];
    expect(pit.objects.map((o) => o.trapType)).toEqual(["pressurePlate", "pit"]);
    expect(pit.links).toHaveLength(1);
    expect(prop.rows[5].objects[0]).toMatchObject({ kind: "item", props: { itemId: "pot1", notes: "dropped" } });
    expect(prop.roomText).toEqual([{ roomId: 1, name: "Gatehouse", type: "hall", description: "Bones.", checked: true }]);
    expect(prop.warnings).toEqual([]);
    // Goblins stand next to Grull.
    for (const r of prop.rows.slice(0, 2)) expect(Math.max(Math.abs(r.objects[0].x - 2), Math.abs(r.objects[0].z - 3))).toBe(1);
  });

  it("drops an unknown room, kind or id, and an avoided id, with warnings", () => {
    const { level, p, request } = setup({ avoid: ["undead"] });
    const prop = parseDecoratePlan(plan([
      { room: 4, kind: "monster", id: "rat" },
      { room: 9, kind: "monster", id: "rat" },
      { room: 1, kind: "dragon", id: "rat" },
      { room: 1, kind: "monster", id: "lich" },
      { room: 1, kind: "monster", id: "skeleton" },
      "junk",
      { room: 1, kind: "monster", id: "rat" },
    ]), level, p, request, 1);
    expect(prop.rows.map((r) => r.label)).toEqual(["rat"]);
    expect(prop.warnings).toEqual([
      "addition 1: unknown room", "addition 2: unknown room", "addition 3: unknown kind", "addition 4: not in the catalogue",
      "addition 5: not in the catalogue", "addition 6: unknown room",
    ]);
  });

  it("outlines the monsters, chests and items it adds", () => {
    const { level, p, request } = setup();
    const prop = parseDecoratePlan(plan([
      { room: 1, kind: "monster", id: "rat" }, { room: 2, kind: "loot", id: "chest" }, { room: 3, kind: "item", id: "pot1" }, { room: 3, kind: "recipe", id: "tile-spike-trap" },
    ]), level, p, request, 1);
    const outlined = prop.rows.flatMap((r) => r.objects).map((o) => [o.kind, ((o.props.effects ?? []) as { type: string }[]).some((e) => e.type === "outline")]);
    expect(outlined).toEqual([["monster", true], ["loot", true], ["item", true], ["trap", false]]);
  });

  it("rechecks the avoid list against the catalogue", () => {
    const { level, p, request } = setup();
    request.theme.avoid = ["goblin"]; // as if barrow's catalogue let it through
    const prop = parseDecoratePlan(plan([{ room: 1, kind: "monster", id: "goblin" }]), level, p, request, 1);
    expect(prop.rows).toEqual([]);
    expect(prop.warnings).toEqual(["addition 1: not in the catalogue"]);
  });

  it("falls back to the default hint for an unlisted hint, a missing near id and a doorway on a monster", () => {
    const { level, p, request } = setup();
    request.level.rooms[0].hints.push("near:ghost");
    request.level.rooms[2].hints = request.level.rooms[2].hints.filter((h) => h !== "doorway");
    const prop = parseDecoratePlan(plan([
      { room: 3, kind: "monster", id: "rat", hint: "doorway" },
      { room: 1, kind: "monster", id: "rat", hint: "near:ghost" },
      { room: 1, kind: "monster", id: "rat", hint: "doorway" },
      { room: 1, kind: "monster", id: "rat", hint: "ceiling" },
    ]), level, p, request, 1);
    expect(prop.rows).toHaveLength(4);
    expect(prop.warnings).toEqual([
      "addition 1: hint doorway isn't valid there; used the default",
      "addition 2: hint near:ghost isn't valid there; used the default",
      "addition 3: a doorway would be blocked; used the default",
      "addition 4: hint ceiling isn't valid there; used the default",
    ]);
  });

  it("clamps count and enforces max placements across additions", () => {
    const { level, p, request } = setup({ maxPlacements: 4 });
    const prop = parseDecoratePlan(plan([
      { room: 2, kind: "loot", id: "sack", count: 9 },
      { room: 2, kind: "loot", id: "chest", count: 3 },
      { room: 2, kind: "loot", id: "urn" },
    ]), level, p, request, 1);
    expect(prop.rows.map((r) => r.label)).toEqual(["sack", "sack", "sack", "chest"]);
    expect(prop.warnings).toEqual(["addition 3: over the placement limit"]);
  });

  it("never offers furniture, and drops a decoration in a reply", () => {
    const { level, p, request } = setup();
    expect(request.catalog.decorations).toEqual([]);
    const prop = parseDecoratePlan(plan([{ room: 2, kind: "decoration", id: "statue", hint: "wall" }, { room: 2, kind: "monster", id: "rat" }]), level, p, request, 1);
    expect(prop.rows.map((r) => r.label)).toEqual(["rat"]);
    expect(prop.warnings).toEqual(["addition 1: not in the catalogue"]);
  });

  it("drops a name equal to an existing object's name", () => {
    const { level, p, request } = setup();
    const prop = parseDecoratePlan(plan([{ room: 2, kind: "monster", id: "ogre", name: "grull" }]), level, p, request, 1);
    expect(prop.rows).toEqual([]);
    expect(prop.warnings).toEqual(["addition 1: would duplicate an existing grull"]);
  });

  it("drops room text for a named room and applies the type only over none", () => {
    const { level, p, request } = setup();
    const prop = parseDecoratePlan(plan([], [
      { id: 2, name: "Hall" },
      { id: 3, name: "Tomb" },
      { id: 1, type: "spaceship" },
      { id: 1, description: "Dust." },
    ]), level, p, request, 1);
    expect(prop.roomText).toEqual([{ roomId: 1, description: "Dust.", checked: true }]);
    expect(prop.warnings).toEqual([
      "room 2 already has a name; its new text was dropped",
      "room 3 already has a name; its new text was dropped",
      "room 1: type spaceship not applied",
    ]);
  });

  it("never touches existing objects or their cells", () => {
    const { level, p, request } = setup();
    const existing = new Set(level.objects.map((o) => o.id));
    const taken = takenCells(level);
    const adds = CREATURE_TYPES.map((id) => ({ room: 1, kind: "monster", id, count: 3 }));
    const prop = parseDecoratePlan(plan(adds), level, p, request, 3);
    const objs: PlacedObject[] = prop.rows.flatMap((r) => r.objects);
    expect(objs.length).toBeGreaterThan(0);
    for (const o of objs) {
      expect(existing.has(o.id)).toBe(false);
      expect(taken.has(o.z * W + o.x)).toBe(false);
    }
    expect(new Set(objs.map((o) => o.z * W + o.x)).size).toBe(objs.length);
  });

  it("gives the same rows for the same seed", () => {
    const shape = () => {
      const { level, p, request } = setup();
      return parseDecoratePlan(plan([{ room: 1, kind: "monster", id: "rat", count: 3, hint: "floor" }, { room: 3, kind: "recipe", id: "tile-spike-trap" }]), level, p, request, 11)
        .rows.map((r) => r.objects.map((o) => [o.kind, o.trapType, o.x, o.z]));
    };
    expect(shape()).toEqual(shape());
  });

  it("handles a plan with no additions or an unexpected format", () => {
    const { level, p, request } = setup();
    expect(parseDecoratePlan(null, level, p, request, 1).warnings).toEqual(["barrow's plan had no additions"]);
    expect(parseDecoratePlan({ format: "x", additions: [] }, level, p, request, 1).warnings).toEqual(["unexpected plan format; read it anyway"]);
  });
});

describe("remapSampleReply", () => {
  it("remaps rooms, resolves near:@1 and drops entries for missing rooms", () => {
    const { level, p, request } = setup({ roomIds: [1, 2] });
    const out = remapSampleReply(sampleResponse.plan, request) as { rooms: { id: number }[]; additions: { room: number; hint?: string }[] };
    expect(out.additions.map((a) => a.room)).toEqual([1, 1, 1, 2, 2]); // the room 3 entries are gone
    expect(out.additions[0].hint).toBe("near:ogre");
    expect(out.rooms.map((r) => r.id)).toEqual([1]); // room 2 isn't text-editable; sample room 3 has no target
    const prop = parseDecoratePlan(out, level, p, request, 42);
    expect(prop.rows.length).toBeGreaterThan(0);
    expect(prop.roomText[0]).toMatchObject({ roomId: 1, name: "The Gatekeeper's Hall" });
    expect(sampleResponse.plan.additions[0].hint).toBe("near:@1"); // not mutated
  });
  it("removes near:@1 when there are no objects", () => {
    const { request } = setup({ roomIds: [2, 3, 1] });
    request.level.objects = [];
    const out = remapSampleReply(sampleResponse.plan, request) as { additions: { room: number; hint?: string }[] };
    expect(out.additions[0]).not.toHaveProperty("hint");
    expect(out.additions.map((a) => a.room)).toEqual([2, 2, 2, 3, 3, 1, 1]);
  });
});

describe("the request fixture", () => {
  it("has the DecorateRequest keys", () => {
    const req = sampleRequest as unknown as DecorateRequest;
    const keys = (o: object) => Object.keys(o).sort();
    expect(keys(req)).toEqual(["catalog", "level", "limits", "model", "options", "prompt", "seed", "theme"]);
    expect(keys(req.options)).toEqual(["max_tokens", "temperature", "think"]);
    expect(keys(req.theme)).toEqual(["avoid", "mood", "tags"]);
    expect(keys(req.limits)).toEqual(["allow_new_traps", "allow_texture_changes", "density", "difficulty", "max_placements", "preserve_existing"]);
    expect(keys(req.level)).toEqual(["height", "name", "objects", "rooms", "width"]);
    for (const r of req.level.rooms) expect(keys(r)).toEqual(["cells", "connections", "description", "hints", "id", "name", "text_editable", "type"]);
    for (const o of req.level.objects) expect(keys(o)).toEqual(["fixed", "id", "kind", "name", "notes", "room", "type"]);
    expect(keys(req.catalog)).toEqual(["decorations", "items", "loot", "monsters", "recipes", "room_types"]);
  });
  it("has the catalogue the editor would send for its avoid list", () => {
    const p = createProject();
    p.items = [
      { id: "item_abc", name: "Gold key", sprite: "", kind: "key", valueTier: 1, slots: 1 },
      { id: "item_p01", name: "Potion of healing", sprite: "", kind: "consumable", valueTier: 1, slots: 1 },
    ];
    expect(sampleRequest.catalog).toEqual(decorateCatalog(p, sampleRequest.theme.avoid, true));
  });
});

it("hints only at objects it sends", () => {
  // The ogre of room 1 is within 2 cells of the passage (room 4), which is sent alone.
  const { level, request } = setup({ roomIds: [4] });
  expect(roomHints(level, 4, takenCells(level))).toContain("near:ogre");
  expect(request.level.rooms[0].hints.filter((h) => h.startsWith("near:"))).toEqual([]);
});

describe("large requests", () => {
  /** A crypt of 12 alcoves (3x3) in room 1, joined by one-wide gaps, entered from room 2 at the top. */
  function crypt() {
    const l = createLevel("Crypt", 25, 14);
    const open = (x: number, z: number, r = 1) => { l.cells.solid[z * 25 + x] = 0; l.cells.roomId[z * 25 + x] = r; };
    for (let row = 0; row < 3; row++) {
      for (let x = 1; x <= 15; x++) open(x, 3 + row * 4);
      for (let k = 0; k < 4; k++) for (let z = 0; z < 3; z++) for (let x = 0; x < 3; x++) open(1 + k * 4 + x, 2 + row * 4 + z);
    }
    open(2, 5);
    open(2, 9);
    open(2, 1, 2);
    l.rooms = { 1: { id: 1, name: "Ossuary", type: "crypt", color: "#fff" }, 2: { id: 2, name: "Stair", type: "none", color: "#fff" } };
    const p = project(l);
    const { request } = buildDecorateRequest(l, p, { ...OPTS, maxPlacements: 60, roomIds: [1] });
    return { l, p, request };
  }

  it("suggests more placements for more cells and a higher density, within the cap", () => {
    expect([suggestedPlacements(40, "moderate"), suggestedPlacements(429, "sparse"), suggestedPlacements(429, "moderate"), suggestedPlacements(429, "rich"), suggestedPlacements(5000, "rich")])
      .toEqual([12, 36, 86, 143, 200]);
  });

  it("spreads big counts over every alcove, keeps the passages clear and the way open", () => {
    const { l, p, request } = crypt();
    const prop = parseDecoratePlan(plan([
      { room: 1, kind: "loot", id: "urn", count: 24 },
      { room: 1, kind: "loot", id: "sarcophagus", hint: "wall", count: 12 },
      { room: 1, kind: "monster", id: "skeleton", hint: "center", count: 8 },
    ]), l, p, request, 7);
    expect(prop.warnings).toEqual([]);
    expect(prop.rows).toHaveLength(44);
    const objects = prop.rows.flatMap((r) => r.objects);
    const areas = openAreas(l, 1).map((a) => new Set(a.map((c) => c.z * 25 + c.x)));
    expect(areas).toHaveLength(12);
    const per = (type: string) => areas.map((a) => objects.filter((o) => (type === "" || o.props.type === type) && a.has(o.z * 25 + o.x)).length);
    expect(per("").reduce((n, k) => n + k, 0)).toBe(44);
    expect(Math.min(...per(""))).toBeGreaterThanOrEqual(2);
    expect(Math.max(...per(""))).toBeLessThanOrEqual(5);
    expect(Math.max(...per("skeleton"))).toBe(1);
    const cells = objects.map((o) => o.z * 25 + o.x);
    expect(new Set(cells).size).toBe(44);
    const blocked = objects.filter((o) => o.kind === "loot").map((o) => o.z * 25 + o.x);
    expect(roomStaysOpen(l, 1, new Set(blocked))).toBe(true);
  });

  it("puts named items in the first copies only, a key or treasure in one place, and keeps near hints to 3", () => {
    const { l, p, request } = crypt();
    l.objects.push({ id: "altar", kind: "decoration", x: 2, z: 3, facing: 0, props: { type: "altar" } });
    const near = buildDecorateRequest(l, p, { ...OPTS, maxPlacements: 60, roomIds: [1] }).request;
    const prop = parseDecoratePlan(plan([
      { room: 1, kind: "loot", id: "urn", count: 10, items: ["key1", "pot1"] },
      { room: 1, kind: "item", id: "key1", count: 10 },
      { room: 1, kind: "loot", id: "chest", hint: "near:altar", count: 10 },
    ]), l, p, near, 7);
    expect(request.limits.max_placements).toBe(60);
    const objects = prop.rows.flatMap((r) => r.objects);
    expect(objects.filter((o) => o.props.type === "urn").map((o) => (o.props.itemIds as string[]).length)).toEqual([2, 1, 1, 0, 0, 0, 0, 0, 0, 0]);
    expect(objects.filter((o) => o.kind === "item")).toHaveLength(0);
    expect(prop.warnings).toEqual(["addition 2: already added; a key or a treasure is added once"]);
    const floor = parseDecoratePlan(plan([{ room: 1, kind: "item", id: "key1", count: 10 }, { room: 1, kind: "loot", id: "urn", count: 2, items: ["key1"] }]), l, p, near, 7).rows.flatMap((r) => r.objects);
    expect(floor.map((o) => o.props.itemId ?? o.props.itemIds)).toEqual(["key1", [], []]);
    expect(objects.filter((o) => o.props.type === "chest")).toHaveLength(3);
  });
});
