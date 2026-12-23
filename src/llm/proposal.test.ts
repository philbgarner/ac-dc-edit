import { describe, expect, it } from "vitest";
import type { Level, PlacedObject } from "../model/types";
import { applyProposalToLevel, checkRows, ghostGlyph, proposalCounts, type Proposal, type ProposalRow } from "./proposal";
import { twoRoomLevel } from "./testLevel";

const obj = (id: string, x: number, z: number, over: Partial<PlacedObject> = {}): PlacedObject =>
  ({ id, kind: "monster", x, z, facing: 0, props: { type: "rat" }, ...over });

function proposal(level: Level, rows: ProposalRow[], roomText: Proposal["roomText"] = []): Proposal {
  return { levelId: level.id, source: "generate", title: "T", notes: "", rows, roomText, warnings: [] };
}

const row = (key: string, objects: PlacedObject[], over: Partial<ProposalRow> = {}): ProposalRow =>
  ({ key, roomId: 1, label: key, objects, links: [], checked: true, ...over });

describe("applyProposalToLevel", () => {
  it("applies the checked rows only, with their links", () => {
    const level = twoRoomLevel();
    const plate = obj("p", 2, 2, { kind: "trap", trapType: "pressurePlate" });
    const gas = obj("g", 2, 2, { kind: "trap", trapType: "gas" });
    const p = proposal(level, [
      row("a", [plate, gas], { links: [{ id: "l1", from: "p", to: "g", action: "activate", event: "enter" }] }),
      row("b", [obj("m", 1, 1)], { checked: false }),
    ]);
    const r = applyProposalToLevel(level, p);
    expect(r.applied).toBe(1);
    expect(r.objects.map((o) => o.id)).toEqual(["p", "g"]);
    expect(r.links.map((l) => l.id)).toEqual(["l1"]);
    expect(r.skipped).toEqual([]);
  });

  it("skips a row whose cell got taken, turned solid, or whose ids exist", () => {
    const level = twoRoomLevel();
    level.objects.push(obj("old", 1, 1));
    level.cells.solid[2 * 9 + 3] = 1;
    const p = proposal(level, [
      row("taken", [obj("a", 1, 1)]),
      row("solid", [obj("b", 3, 2)]),
      row("outside", [obj("c", 20, 1)]),
      row("dupe", [obj("old", 2, 4)]),
      row("areaSolid", [obj("d", 2, 4, { area: [{ x: 4, z: 4 }] })]),
      row("fine", [obj("e", 2, 5)]),
    ]);
    const r = applyProposalToLevel(level, p);
    expect(r.applied).toBe(1);
    expect(r.skipped).toEqual([
      "taken (Room 1): a cell is now taken",
      "solid (Room 1): a cell is now solid or outside the level",
      "outside (Room 1): a cell is now solid or outside the level",
      "dupe (Room 1): already applied",
      "areaSolid (Room 1): a cell is now solid or outside the level",
    ]);
  });

  it("skips a row whose `to` or area cell is now taken, not just its own cell", () => {
    const level = twoRoomLevel();
    level.objects.push(obj("old", 2, 5));
    const p = proposal(level, [
      row("toTaken", [obj("w", 1, 5, { kind: "trap", trapType: "tripwire", to: { x: 2, z: 5 } })]),
      row("areaTaken", [obj("a", 1, 4, { area: [{ x: 2, z: 5 }] })]),
    ]);
    const r = applyProposalToLevel(level, p);
    expect(r.applied).toBe(0);
    expect(r.skipped).toEqual(["toTaken (Room 1): a cell is now taken", "areaTaken (Room 1): a cell is now taken"]);
  });

  it("a later row can't take a cell an earlier row just took", () => {
    const level = twoRoomLevel();
    const r = applyProposalToLevel(level, proposal(level, [row("a", [obj("a", 2, 2)]), row("b", [obj("b", 2, 2)])]));
    expect(r.applied).toBe(1);
    expect(r.skipped).toEqual(["b (Room 1): a cell is now taken"]);
  });

  it("applies a table row and a rug row on the same cell", () => {
    const level = twoRoomLevel();
    const table = obj("t", 2, 2, { kind: "decoration", props: { type: "table" } });
    const rug = obj("r", 2, 2, { kind: "decoration", props: { type: "rug", display: "floor", blocksMove: false, pushable: false } });
    const r = applyProposalToLevel(level, proposal(level, [row("t", [table]), row("r", [rug])]));
    expect(r.applied).toBe(2);
    expect(r.skipped).toEqual([]);
  });

  it("skips a row with a broken link", () => {
    const level = twoRoomLevel();
    const p = proposal(level, [row("a", [obj("a", 2, 2)], { links: [{ id: "l", from: "a", to: "elsewhere", action: "activate", event: "any" }] })]);
    const r = applyProposalToLevel(level, p);
    expect(r.applied).toBe(0);
    expect(r.skipped).toEqual(["a (Room 1): broken link"]);
  });

  it("skips a portcullis whose plate a later row walls in", () => {
    const level = twoRoomLevel();
    const crate = (id: string, x: number, z: number) => obj(id, x, z, { kind: "decoration", props: { blocksMovement: true } });
    level.objects.push(obj("start", 3, 3, { kind: "playerStart", props: {} }), crate("old", 2, 1));
    const door = obj("door", 4, 3, { kind: "trap", trapType: "door", props: { startsLocked: true } });
    const plate = obj("plate", 1, 1, { kind: "trap", trapType: "pressurePlate", props: {} });
    const gate = row("gate", [door, plate], { links: [{ id: "l", from: "plate", to: "door", action: "open", event: "enter" }] });
    expect(applyProposalToLevel(level, proposal(level, [gate]))).toMatchObject({ applied: 1, skipped: [] });
    expect(applyProposalToLevel(level, proposal(level, [gate, row("crate", [crate("new", 1, 2)])])))
      .toMatchObject({ applied: 1, skipped: ["gate (Room 1): its plate or lever can't be reached"] });
  });

  it("skips a portcullis whose plate is now behind its door", () => {
    const level = twoRoomLevel();
    const door = obj("door", 4, 3, { kind: "trap", trapType: "door", props: { startsLocked: true } });
    const plate = obj("plate", 2, 3, { kind: "trap", trapType: "pressurePlate", props: {} });
    const p = proposal(level, [row("row", [door, plate], { links: [{ id: "l", from: "plate", to: "door", action: "open", event: "enter" }] })]);
    expect(applyProposalToLevel(level, p)).toMatchObject({ applied: 1, skipped: [] });
    level.objects.push(obj("start", 6, 3, { kind: "playerStart", props: {} }));
    expect(applyProposalToLevel(level, p)).toMatchObject({ applied: 0, links: [], skipped: ["row (Room 1): its plate or lever can't be reached"] });
    level.objects = [];
    level.graph = undefined;
    expect(applyProposalToLevel(level, p).skipped).toEqual(["row (Room 1): the level has no player start, start room or stairs"]);
  });

  it("changes room text only on an unnamed, undescribed room, and the type only from none", () => {
    const level = twoRoomLevel();
    level.rooms[2] = { ...level.rooms[2], name: "Armoury" };
    level.rooms[3] = { ...level.rooms[3], name: "Room 3" };
    const p = proposal(level, [], [
      { roomId: 1, name: "Crypt", type: "crypt", description: "Damp.", checked: true },
      { roomId: 2, name: "Hall", type: "hall", checked: true },
      { roomId: 3, type: "hall", checked: true },
      { roomId: 9, name: "Gone", checked: true },
      { roomId: 1, name: "Unchecked", checked: false },
    ]);
    const r = applyProposalToLevel(level, p);
    expect(r.rooms[1]).toMatchObject({ name: "Crypt", type: "crypt", description: "Damp." });
    expect(r.rooms[2]).toMatchObject({ name: "Armoury", type: "hall" });
    expect(r.rooms[3].type).toBe("corridor");
    expect(r.roomsChanged).toBe(2);
    expect(r.skipped).toEqual(["Armoury text: room was renamed", "Room 9 text: room was deleted"]);
  });

  it("doesn't mutate the level or the proposal", () => {
    const level = twoRoomLevel();
    const p = proposal(level, [row("a", [obj("a", 2, 2)])], [{ roomId: 1, name: "X", checked: true }]);
    const levelBefore = structuredClone(level);
    const pBefore = structuredClone(p);
    const r = applyProposalToLevel(level, p);
    expect(level).toEqual(levelBefore);
    expect(p).toEqual(pBefore);
    r.objects[0].x = 7;
    expect(p.rows[0].objects[0].x).toBe(2);
  });
});

describe("ghostGlyph", () => {
  it("uses an ascii sprite's glyph, a trap's icon, else a kind letter", () => {
    expect(ghostGlyph(obj("a", 0, 0, { props: { sprite: "ascii/090" } }))).toBe("Z");
    expect(ghostGlyph(obj("a", 0, 0, { kind: "trap", trapType: "gas", props: {} }))).toBe("☁");
    expect(ghostGlyph(obj("a", 0, 0, { kind: "trap", trapType: "nope", props: {} }))).toBe("?");
    expect(ghostGlyph(obj("a", 0, 0, { props: { sprite: "monsters/skel" } }))).toBe("M");
    expect(ghostGlyph(obj("a", 0, 0, { kind: "loot", props: {} }))).toBe("$");
    expect(ghostGlyph(obj("a", 0, 0, { kind: "decoration", props: {} }))).toBe("D");
    expect(ghostGlyph(obj("a", 0, 0, { kind: "item", props: {} }))).toBe("i");
    expect(ghostGlyph(obj("a", 0, 0, { kind: "stairs", props: {} }))).toBe("?");
  });
});

describe("proposalCounts", () => {
  it("counts rows, checked rows and their objects", () => {
    const level = twoRoomLevel();
    const p = proposal(level, [row("a", [obj("a", 1, 1), obj("b", 1, 1)]), row("c", [obj("c", 2, 2)], { checked: false })]);
    expect(proposalCounts(p)).toEqual({ rows: 2, checked: 1, objects: 2 });
  });
});

describe("a key and its locked door", () => {
  const keyRow = () => row("k", [obj("key", 1, 1, { kind: "item", props: { itemId: "bone" } })]);
  const doorRow = () => row("d", [obj("door", 4, 3, { kind: "trap", trapType: "door", props: { startsLocked: true, keyItemIds: ["bone"] } })], { roomId: 2, keyRow: "k" });
  const level = () => {
    const l = twoRoomLevel();
    l.objects.push(obj("start", 2, 3, { kind: "playerStart", props: {} }));
    return l;
  };

  it("apply together, whichever is listed first", () => {
    const l = level();
    const r = applyProposalToLevel(l, proposal(l, [doorRow(), keyRow()]));
    expect(r.objects.map((o) => o.id)).toEqual(["start", "key", "door"]);
    expect(r).toMatchObject({ applied: 2, skipped: [] });
  });
  it("the door is skipped without its key", () => {
    const l = level();
    const off = applyProposalToLevel(l, proposal(l, [{ ...keyRow(), checked: false }, doorRow()]));
    expect(off).toMatchObject({ applied: 0, skipped: ["d (Room 2): its key wasn't placed"] });
    l.objects.push(obj("rat", 1, 1));
    const taken = applyProposalToLevel(l, proposal(l, [keyRow(), doorRow()]));
    expect(taken).toMatchObject({ applied: 0, skipped: ["k (Room 1): a cell is now taken", "d (Room 2): its key wasn't placed"] });
  });
  it("both are skipped when the key was deleted from the catalogue", () => {
    const l = level();
    const p = proposal(l, [keyRow(), doorRow()]);
    expect(applyProposalToLevel(l, p, new Set(["other"]))).toMatchObject({ applied: 0, skipped: ["k (Room 1): the item was deleted from the catalogue", "d (Room 2): its key wasn't placed"] });
    expect(applyProposalToLevel(l, p, new Set(["bone"]))).toMatchObject({ applied: 2, skipped: [] });
  });
  it("the door is skipped when a wall now cuts the key off, or it would lock in the stairs", () => {
    const cut = level();
    for (const [x, z] of [[2, 1], [1, 2]]) cut.cells.solid[z * 9 + x] = 1;
    expect(applyProposalToLevel(cut, proposal(cut, [keyRow(), doorRow()]))).toMatchObject({ applied: 1, skipped: ["d (Room 2): its key can't be reached"] });
    const stairs = level();
    stairs.objects.push(obj("down", 6, 3, { kind: "stairs", props: {} }));
    expect(applyProposalToLevel(stairs, proposal(stairs, [keyRow(), doorRow()])).skipped).toEqual(["d (Room 2): its key can't be reached"]);
  });
  it("checkRows keeps the door with its key", () => {
    const p = proposal(level(), [keyRow(), doorRow(), row("m", [])]);
    const checked = () => p.rows.map((r) => r.checked);
    checkRows(p, new Set(["k"]), false);
    expect(checked()).toEqual([false, false, true]);
    checkRows(p, new Set(["k"]), true);
    expect(checked()).toEqual([true, false, true]);
    checkRows(p, new Set(["k"]), false);
    checkRows(p, new Set(["d"]), true);
    expect(checked()).toEqual([true, true, true]);
    checkRows(p, new Set(["d"]), false);
    expect(checked()).toEqual([true, false, true]);
  });
});
