import { describe, expect, it } from "vitest";
import { createLevel, createProject } from "../model/ops";
import type { Level, PlacedObject } from "../model/types";
import { RECIPES, placeFloorItem, placeKeyDoor, placeSimple, resolveRecipe, type Placement, type RecipeCtx } from "./recipes";
import { roomStaysOpen } from "./placer";
import { roomSlots, seededRng, takenCells } from "./slots";
import { twoRoomLevel } from "./testLevel";

function ctxFor(level: Level, roomId = 1, avoid: string[] = []): RecipeCtx {
  return { level, project: createProject(), slots: roomSlots(level, roomId), taken: takenCells(level), rng: seededRng(1), avoid };
}

function ok(r: Placement | { error: string }): Placement {
  if ("error" in r) throw new Error(r.error);
  return r;
}

const trapTypes = (p: Placement) => p.objects.map((o) => o.trapType ?? o.kind);
const byType = (p: Placement, t: string) => p.objects.find((o) => (o.trapType ?? o.kind) === t)!;
const linkShape = (p: Placement) => p.links.map((l) => {
  const from = p.objects.find((o) => o.id === l.from)!, to = p.objects.find((o) => o.id === l.to)!;
  return `${from.trapType}->${to.trapType}:${l.action}/${l.event}`;
});
const at = (o: PlacedObject) => `${o.x},${o.z}`;

/** Room 1's corner cells. */
const CORNERS = ["1,1", "3,1", "1,5", "3,5"];

describe("RECIPES", () => {
  it("has the nine v1 recipes", () => {
    expect(RECIPES.map((r) => r.id)).toEqual([
      "plate-fires-gas-vent", "tripwire-fires-darts", "plate-drops-falling-block", "tile-spike-trap", "treasure-tamper-gas",
      "glyph-burst", "plate-opens-pit", "plate-opens-portcullis", "lever-toggles-portcullis",
    ]);
  });
});

describe("resolveRecipe", () => {
  it("gas vent: plate and gas on the centre cell, linked activate on enter, scaled by strength", () => {
    const ctx = ctxFor(twoRoomLevel());
    const p = ok(resolveRecipe(ctx, "plate-fires-gas-vent", null, 3));
    expect(trapTypes(p)).toEqual(["pressurePlate", "gas"]);
    expect(p.objects.map(at)).toEqual(["2,3", "2,3"]);
    expect(linkShape(p)).toEqual(["pressurePlate->gas:activate/enter"]);
    expect(byType(p, "gas").props).toMatchObject({ gas: "poison", damage: "3d6", cloudSize: 15, damageType: "poison" });
    expect(p.cells).toEqual([3 * 9 + 2]);
    expect(ctx.taken.has(3 * 9 + 2)).toBe(true);
    const weak = ok(resolveRecipe(ctxFor(twoRoomLevel()), "plate-fires-gas-vent", null, 1));
    expect(byType(weak, "gas").props).toMatchObject({ damage: "1d6", cloudSize: 5 });
  });

  it("gas vent: avoiding poison gives acid", () => {
    const p = ok(resolveRecipe(ctxFor(twoRoomLevel(), 1, ["poison"]), "plate-fires-gas-vent", null, 2));
    expect(byType(p, "gas").props).toMatchObject({ gas: "acid", damageType: "acid", damage: "2d6", cloudSize: 9 });
  });

  it("darts: wall-mounted darts with a tripwire in front, reserving the cells", () => {
    const ctx = ctxFor(twoRoomLevel());
    const p = ok(resolveRecipe(ctx, "tripwire-fires-darts", null, 2));
    expect(trapTypes(p)).toEqual(["darts", "tripwire"]);
    const darts = byType(p, "darts"), wire = byType(p, "tripwire");
    expect(darts.props).toMatchObject({ damage: "1d6", count: "1d6" });
    // One of the first three wall slots, from the rng: the tripwire spans the two cells in front.
    expect([at(darts), darts.facing]).toEqual(["1,1", 1]);
    expect(at(wire)).toBe("2,1");
    expect(wire.to).toEqual({ x: 3, z: 1 });
    expect(linkShape(p)).toEqual(["tripwire->darts:activate/enter"]);
    expect(p.cells.sort((a, b) => a - b)).toEqual([10, 11, 12]);
    expect(ok(resolveRecipe(ctxFor(twoRoomLevel()), "tripwire-fires-darts", null, 3)).objects[0].props).toMatchObject({ damage: "1d8", count: "2d4" });
  });

  it("falling block, spikes and glyph scale with strength", () => {
    const block = ok(resolveRecipe(ctxFor(twoRoomLevel()), "plate-drops-falling-block", null, 3));
    expect(trapTypes(block)).toEqual(["pressurePlate", "fallingBlock"]);
    expect(byType(block, "fallingBlock").props.damage).toBe("2d10");
    expect(linkShape(block)).toEqual(["pressurePlate->fallingBlock:activate/enter"]);

    const spikes = ok(resolveRecipe(ctxFor(twoRoomLevel()), "tile-spike-trap", null, 1));
    expect(trapTypes(spikes)).toEqual(["spikes"]);
    expect(spikes.objects[0].props.damage).toBe("1d6");
    expect(spikes.links).toEqual([]);

    const glyph = ok(resolveRecipe(ctxFor(twoRoomLevel()), "glyph-burst", null, 3));
    expect(glyph.objects[0].props).toMatchObject({ glyph: "fireball", damageType: "fire", damage: "5d6" });
    expect(glyph.links).toEqual([]);
  });

  it("glyph: avoiding fire gives lightning", () => {
    const p = ok(resolveRecipe(ctxFor(twoRoomLevel(), 1, ["fire"]), "glyph-burst", null, 1));
    expect(p.objects[0].props).toMatchObject({ glyph: "lightning", damageType: "lightning", damage: "2d6" });
  });

  it("trapped chest: loot, tamper and gas on a corner cell, linked on tamper", () => {
    const p = ok(resolveRecipe(ctxFor(twoRoomLevel()), "treasure-tamper-gas", null, 2));
    expect(trapTypes(p)).toEqual(["loot", "treasureTamper", "gas"]);
    expect(p.objects.map(at)).toEqual(["3,1", "3,1", "3,1"]);
    expect(byType(p, "loot").props).toMatchObject({ type: "chest", gold: "3d6", sprite: "ascii/040" });
    expect(byType(p, "treasureTamper").props.container).toBe("chest");
    expect(linkShape(p)).toEqual(["treasureTamper->gas:activate/tamper"]);
  });

  it("pit: a one-cell area pit with depth = strength", () => {
    const p = ok(resolveRecipe(ctxFor(twoRoomLevel()), "plate-opens-pit", null, 3));
    const pit = byType(p, "pit");
    expect(pit.area).toEqual([]);
    expect(pit.to).toEqual({ x: pit.x, z: pit.z });
    expect(pit.props.depth).toBe(3);
    expect(linkShape(p)).toEqual(["pressurePlate->pit:activate/enter"]);
  });

  it("plate portcullis: a locked door on the doorway and a visible plate at least 2 away", () => {
    const ctx = ctxFor(twoRoomLevel());
    const p = ok(resolveRecipe(ctx, "plate-opens-portcullis", null, 2));
    const door = byType(p, "door"), plate = byType(p, "pressurePlate");
    expect(at(door)).toBe("4,3");
    expect(door.props.startsLocked).toBe(true);
    expect(door.facing).toBe(0);
    expect(Math.max(Math.abs(plate.x - 4), Math.abs(plate.z - 3))).toBeGreaterThanOrEqual(2);
    expect(at(plate)).toBe("2,3");
    expect(plate.props.hidden).toBe(false);
    expect(linkShape(p)).toEqual(["pressurePlate->door:open/enter"]);
    expect(ctx.taken.has(3 * 9 + 4)).toBe(true);
  });

  it("lever portcullis: on opens, off closes; the lever is on the nearest reachable wall", () => {
    const p = ok(resolveRecipe(ctxFor(twoRoomLevel()), "lever-toggles-portcullis", null, 2));
    const lever = byType(p, "lever");
    expect(at(byType(p, "door"))).toBe("4,3");
    expect([at(lever), lever.facing]).toEqual(["3,1", 2]);
    expect(linkShape(p).sort()).toEqual(["lever->door:close/off", "lever->door:open/on"]);
  });

  it("portcullis: a dead-end room's control is outside it", () => {
    for (const [recipe, type, spot] of [["plate-opens-portcullis", "pressurePlate", "2,3"], ["lever-toggles-portcullis", "lever", "3,1"]]) {
      const level = twoRoomLevel();
      const p = ok(resolveRecipe(ctxFor(level, 2), recipe, null, 2));
      expect(at(byType(p, "door"))).toBe("4,3");
      const control = byType(p, type);
      expect(at(control)).toBe(spot);
      expect(level.cells.roomId[control.z * 9 + control.x]).toBe(1);
    }
  });

  it("portcullis: no reachable spot or no origin reserves nothing", () => {
    const full = ctxFor(twoRoomLevel(), 2);
    for (const c of roomSlots(full.level, 1).floor) full.taken.add(c.z * 9 + c.x);
    const before = full.taken.size;
    expect(resolveRecipe(full, "plate-opens-portcullis", null, 2)).toEqual({ error: "no reachable spot for the plate" });
    expect(resolveRecipe(full, "lever-toggles-portcullis", null, 2)).toEqual({ error: "no reachable wall for the lever" });
    expect(full.taken.size).toBe(before);
    expect(full.placed).toBeUndefined();

    const level = twoRoomLevel();
    level.graph = undefined;
    expect(resolveRecipe(ctxFor(level, 2), "plate-opens-portcullis", null, 2)).toEqual({ error: "no player start, start room or stairs" });
  });

  it("portcullis: a level entered by stairs needs no player start or graph", () => {
    const level = twoRoomLevel();
    level.graph = undefined;
    level.objects.push({ id: "up", kind: "stairs", x: 1, z: 1, name: "", props: {} } as unknown as PlacedObject);
    const ctx = ctxFor(level, 2);
    for (const id of ["plate-opens-portcullis", "lever-toggles-portcullis"] as const) {
      const r = resolveRecipe({ ...ctx, taken: new Set(ctx.taken) }, id, null, 2);
      expect("error" in r ? r.error : r.objects.map((o) => level.cells.roomId[o.z * level.width + o.x])).toEqual([expect.any(Number), 1]);
    }
  });

  it("portcullis: prefers the doorway that seals off a dead-end room", () => {
    const l = createLevel("Chain", 17, 7);
    const open = (x: number, z: number, r: number) => { l.cells.solid[z * 17 + x] = 0; l.cells.roomId[z * 17 + x] = r; };
    for (let r = 1; r <= 4; r++) for (let z = 1; z <= 5; z++) for (let x = 0; x < 3; x++) open(1 + (r - 1) * 4 + x, z, r);
    for (const x of [4, 8, 12]) open(x, 3, 5);
    for (let r = 1; r <= 5; r++) l.rooms[r] = { id: r, name: `Room ${r}`, type: r === 5 ? "corridor" : "none", color: "#000000" };
    l.objects.push({ id: "start", kind: "playerStart", x: 2, z: 3, facing: 0, props: {} });
    const plate = ok(resolveRecipe(ctxFor(l, 3), "plate-opens-portcullis", null, 2));
    expect([at(byType(plate, "door")), at(byType(plate, "pressurePlate"))]).toEqual(["12,3", "10,3"]);
    const lever = ok(resolveRecipe(ctxFor(l, 3), "lever-toggles-portcullis", null, 2));
    expect([at(byType(lever, "door")), at(byType(lever, "lever"))]).toEqual(["12,3", "11,1"]);
  });

  it("a second door recipe finds the doorway taken", () => {
    const ctx = ctxFor(twoRoomLevel());
    ok(resolveRecipe(ctx, "plate-opens-portcullis", null, 2));
    expect(resolveRecipe(ctx, "lever-toggles-portcullis", null, 2)).toEqual({ error: "no doorway (single-width corridor mouth) into this room" });
  });

  it("errors: no doorway, no wall, room full, unknown recipe", () => {
    expect(resolveRecipe(ctxFor(twoRoomLevel({ wide: true })), "plate-opens-portcullis", null, 2)).toEqual({ error: "no doorway (single-width corridor mouth) into this room" });
    expect(resolveRecipe(ctxFor(twoRoomLevel()), "boulder", null, 2)).toEqual({ error: "unknown recipe boulder" });

    // Room 1 with every cell taken.
    const full = ctxFor(twoRoomLevel());
    for (const c of full.slots.floor) full.taken.add(c.z * 9 + c.x);
    const before = full.taken.size;
    expect(resolveRecipe(full, "tile-spike-trap", null, 2)).toHaveProperty("error");
    expect(resolveRecipe(full, "tripwire-fires-darts", null, 2)).toHaveProperty("error");
    expect(full.taken.size).toBe(before);

    // Every wall slot's front cell taken: no wall with open floor in front.
    const walls = ctxFor(twoRoomLevel());
    for (const c of walls.slots.floor) if (c.x === 2 || c.z === 2 || c.z === 4 || (c.x === 1 && c.z === 3) || (c.x === 3 && c.z === 3)) walls.taken.add(c.z * 9 + c.x);
    expect(resolveRecipe(walls, "tripwire-fires-darts", null, 2)).toEqual({ error: "no wall with open floor in front" });
  });

  it("clamps strength and treats a non-number as 2", () => {
    expect(ok(resolveRecipe(ctxFor(twoRoomLevel()), "tile-spike-trap", null, 9)).objects[0].props.damage).toBe("3d6");
    expect(ok(resolveRecipe(ctxFor(twoRoomLevel()), "tile-spike-trap", null, -4)).objects[0].props.damage).toBe("1d6");
    expect(ok(resolveRecipe(ctxFor(twoRoomLevel()), "tile-spike-trap", null, NaN)).objects[0].props.damage).toBe("2d6");
  });

  it("follows a hint", () => {
    const p = ok(resolveRecipe(ctxFor(twoRoomLevel()), "tile-spike-trap", { kind: "corner" }, 2));
    expect(CORNERS).toContain(at(p.objects[0]));
  });
});

describe("placeSimple", () => {
  it("puts two corner chests in different corners", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const ctx = { ...ctxFor(twoRoomLevel()), rng: seededRng(seed) };
      const cells = [0, 1].map(() => at(ok(placeSimple(ctx, "loot", "chest", { kind: "corner" })).objects[0]));
      for (const c of cells) expect(CORNERS).toContain(c);
      expect(cells[0]).not.toBe(cells[1]);
    }
  });
  it("keeps the way through clear of everything this run has placed", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const ctx = { ...ctxFor(twoRoomLevel()), rng: seededRng(seed) };
      const blocked = new Set<number>();
      for (let i = 0; i < 8; i++) {
        const o = ok(placeSimple(ctx, "loot", "chest", { kind: "wall" })).objects[0];
        blocked.add(o.z * 9 + o.x);
      }
      expect(roomStaysOpen(ctx.level, 1, blocked)).toBe(true);
    }
  });
  it("places a monster in the centre with the glyph sprite", () => {
    const p = ok(placeSimple(ctxFor(twoRoomLevel()), "monster", "skeleton", null));
    expect(p.objects[0]).toMatchObject({ kind: "monster", x: 2, z: 3, facing: 0 });
    expect(p.objects[0].props).toMatchObject({ type: "skeleton", sprite: "ascii/090" });
  });
  it("puts loot in a corner with extra props", () => {
    const p = ok(placeSimple(ctxFor(twoRoomLevel()), "loot", "chest", null, { gold: "4d6", itemIds: ["a"] }));
    expect(CORNERS).toContain(at(p.objects[0]));
    expect(p.objects[0].props).toMatchObject({ gold: "4d6", itemIds: ["a"] });
  });
  it("mounts a decoration on a wall slot with its facing", () => {
    const p = ok(placeSimple(ctxFor(twoRoomLevel()), "decoration", "torch", null));
    const o = p.objects[0];
    expect(roomSlots(twoRoomLevel(), 1).wall).toContainEqual({ x: o.x, z: o.z, facing: o.facing });
  });
  it("treats a doorway hint as the kind's default", () => {
    const p = ok(placeSimple(ctxFor(twoRoomLevel()), "monster", "rat", { kind: "doorway" }));
    expect(p.objects[0]).toMatchObject({ x: 2, z: 3 });
  });
  it("errors when the room is full", () => {
    const ctx = ctxFor(twoRoomLevel());
    for (const c of ctx.slots.floor) ctx.taken.add(c.z * 9 + c.x);
    expect(placeSimple(ctx, "monster", "rat", null)).toHaveProperty("error");
  });
  it("never blocks an entrance or cuts the room, however full, with or without a near hint", () => {
    const level = twoRoomLevel();
    level.objects.push({ id: "m", kind: "monster", x: 2, z: 3, facing: 0, props: {} });
    for (const hint of [null, { kind: "center" as const }, { kind: "floor" as const, near: "m" }]) {
      const ctx = ctxFor(level);
      const blocked = new Set<number>();
      for (let i = 0; i < 20; i++) {
        const r = i % 4 === 3 ? resolveRecipe(ctx, "treasure-tamper-gas", null, 1) : placeSimple(ctx, "loot", "chest", hint);
        if (!("error" in r)) blocked.add(r.cells[0]);
      }
      expect(blocked.size).toBeGreaterThan(3);
      expect(roomStaysOpen(level, 1, blocked)).toBe(true);
    }
  });
});

describe("placeFloorItem", () => {
  it("respects `allow` and reserves its cell", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const ctx = { ...ctxFor(twoRoomLevel()), rng: seededRng(seed) };
      const p = ok(placeFloorItem(ctx, "vase", (c) => c.x === 3 && c.z >= 4));
      expect(["3,4", "3,5"]).toContain(at(p.objects[0]));
      expect(p.objects[0]).toMatchObject({ kind: "item", props: { itemId: "vase" } });
      expect(ctx.taken.has(p.cells[0])).toBe(true);
    }
    const ctx = ctxFor(twoRoomLevel());
    const before = new Set(ctx.taken);
    expect(placeFloorItem(ctx, "vase", () => false)).toEqual({ error: "no free cell in this room" });
    expect(ctx.taken).toEqual(before);
  });
  it("gives several items in one room different cells", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const ctx = { ...ctxFor(twoRoomLevel()), rng: seededRng(seed) };
      const cells = ["a", "b", "c", "d"].map((id) => at(ok(placeFloorItem(ctx, id)).objects[0]));
      expect(new Set(cells).size).toBe(4);
    }
  });
});

describe("placeKeyDoor", () => {
  it("is a locked door the item opens, on a reserved cell", () => {
    const ctx = ctxFor(twoRoomLevel());
    const p = placeKeyDoor(ctx, { x: 4, z: 3 }, "bone");
    expect(p.objects[0]).toMatchObject({ kind: "trap", trapType: "door", x: 4, z: 3, props: { startsLocked: true, keyItemIds: ["bone"] } });
    expect(p.links).toEqual([]);
    expect(ctx.taken.has(3 * 9 + 4)).toBe(true);
  });
});
