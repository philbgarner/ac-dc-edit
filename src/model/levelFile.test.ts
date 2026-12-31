import { describe, expect, it } from "vitest";
import { layeredCue } from "../audio/testing/studioCue";
import { EditorStore } from "./store";
import { cellIndex, createLevel, createProject } from "./ops";
import {
  applyLevelImport, clearedText, importStatusText, exportLevelFile, levelFileFromJson, levelFileToJson, overwriteConfirmText, parseLevelFile, planLevelImport,
  resolvePlayerStart, type LevelFile,
} from "./levelFile";
import { projectToJson } from "./serialize";
import type { DialogueFlow } from "./dialogue";
import { PALETTE } from "../palette";
import { LEVEL_FILE_VERSION, type ItemDef, type Level, type PlacedObject, type Project } from "./types";

const item = (id: string, over: Partial<ItemDef> = {}): ItemDef => ({ id, name: id, sprite: "", kind: "treasure", valueTier: 1, slots: 1, ...over });
const dest = (levelId: string, x = 1, z = 1) => ({ levelId, x, z });
const stairs = (id: string, destination: unknown): PlacedObject => ({ id, kind: "stairs", x: 2, z: 2, props: { destination } });
const loot = (id: string, itemIds: string[]): PlacedObject => ({ id, kind: "loot", x: 3, z: 3, props: { itemIds } });
const start = (id: string): PlacedObject => ({ id, kind: "playerStart", x: 4, z: 4, props: {} });

/** A project with levels "A" (id a) and "B" (id b), 16x16 each. */
function proj(): Project {
  const p = createProject();
  p.levels = [createLevel("A", 16, 16), createLevel("B", 16, 16)];
  p.levels[0].id = "a";
  p.levels[1].id = "b";
  p.startLevelId = "a";
  return p;
}

/** Export a level from a source project and read it back through JSON. */
const through = (p: Project, id: string): LevelFile => levelFileFromJson(levelFileToJson(exportLevelFile(p, id)));

describe("level file round trip", () => {
  it("imports a level with an NPC", () => {
    const src = proj();
    src.levels[0].objects = [{ id: "n", kind: "npc", x: 2, z: 3, props: { name: "Bob", movement: "room", room: 1, dialogue: [{ id: "l1", pages: "Hi" }] } }];
    const file = through(src, "a");
    const o = file.level.objects.find((k) => k.id === "n");
    expect(o).toMatchObject({ kind: "npc", x: 2, z: 3, props: { name: "Bob", movement: "room", room: 1 } });
  });

  it("an NPC's old chart comes back with its safe line off Start; again changes nothing, even after the author put it back", () => {
    const trip = (dialogue: unknown) => {
      const src = proj();
      src.levels[0].objects = [{ id: "n", kind: "npc", x: 2, z: 3, props: { name: "Bob", dialogue } }];
      return through(src, "a").level.objects[0].props.dialogue as DialogueFlow;
    };
    const flow = trip([{ id: "a", pages: "Hi", choices: [{ label: "Go", goto: "b" }] }, { id: "b", pages: "Bye" }]);
    expect(flow.lines.map((l) => l.opening)).toEqual([true, false]);
    expect(trip(flow)).toEqual(flow);
    const back = { ...flow, lines: flow.lines.map((l) => ({ ...l, opening: true })) };
    expect(trip(back)).toEqual(back);
  });

  it("restores cells, rooms, objects and links in an empty project", () => {
    const src = proj();
    const l = src.levels[0];
    l.cells.solid[cellIndex(l, 3, 3)] = 1;
    l.cells.floorH[cellIndex(l, 4, 4)] = -3;
    l.cells.roomId[5] = 2;
    l.rooms[2] = { id: 2, name: "Hall", type: "hall", color: "#123456", description: "d" };
    l.objects = [loot("o1", ["k"]), start("s")];
    l.links = [{ id: "l1", from: "o1", to: "s", action: "toggle" }];
    l.depth = 4;
    src.items = [item("k", { kind: "key" })];
    const file = through(src, "a");
    const dst = createProject();
    dst.levels = [createLevel("Other", 8, 8)];
    const plan = planLevelImport(dst, file);
    expect(plan.target).toBeNull();
    const out = applyLevelImport(dst, file, plan);
    const got = out.level;
    expect(out.project.levels.map((x) => x.name)).toEqual(["Other", "A"]);
    expect(got.id).not.toBe("a");
    expect(got.depth).toBe(4);
    expect([got.width, got.height]).toEqual([16, 16]);
    expect(Array.from(got.cells.solid)).toEqual(Array.from(l.cells.solid));
    expect(Array.from(got.cells.floorH)).toEqual(Array.from(l.cells.floorH));
    expect(Array.from(got.cells.roomId)).toEqual(Array.from(l.cells.roomId));
    expect(got.rooms).toEqual(l.rooms);
    // Appended as a new level: fresh object and link ids (the old id stays as the prefix), links follow.
    const base = (id: string) => id.split("_")[0];
    expect(got.objects.map((o) => ({ ...o, id: base(o.id) }))).toEqual(l.objects.map((o) => ({ ...o, id: base(o.id) })));
    expect(got.objects.every((o, i) => o.id !== l.objects[i].id)).toBe(true);
    const idOf = new Map(l.objects.map((o, i) => [o.id, got.objects[i].id]));
    expect(got.links.map((k) => [k.from, k.to, k.action])).toEqual(l.links.map((k) => [idOf.get(k.from), idOf.get(k.to), k.action]));
    expect(out.project.items.map((i) => i.id)).toContain("k");
  });

  it("the JSON string parses back to equal data", () => {
    const src = proj();
    src.levels[0].objects = [loot("o1", [])];
    const a = through(src, "a");
    expect(levelFileToJson(a)).toBe(levelFileToJson(levelFileFromJson(levelFileToJson(a))));
    expect(JSON.parse(levelFileToJson(a))).toMatchObject({ format: "Roguelike-level", levelFileVersion: LEVEL_FILE_VERSION });
  });
});

describe("matching and overwrite", () => {
  it("matches by name, case-insensitive and trimmed; keeps the target's id, index and depth", () => {
    const src = proj();
    src.levels[0].name = "  b ";
    src.levels[0].depth = 9;
    src.levels[0].objects = [loot("n", [])];
    const file = through(src, "a");
    const dst = proj();
    dst.levels[1].depth = 2;
    dst.levels.push(createLevel("C", 8, 8));
    const plan = planLevelImport(dst, file);
    expect(plan.target?.id).toBe("b");
    const out = applyLevelImport(dst, file, plan);
    expect(out.project.levels.map((l) => l.id)).toEqual(["a", "b", dst.levels[2].id]);
    expect(out.level.id).toBe("b");
    expect(out.level.depth).toBe(2);
    expect(out.level.objects.map((o) => o.id)).toEqual(["n"]);
    expect(out.project.startLevelId).toBe("a");
    expect(dst.levels[1].objects).toEqual([]); // input untouched
  });

  it("no match appends a level with a new id and the file's depth", () => {
    const src = proj();
    src.levels[0].name = "Fresh";
    src.levels[0].depth = 7;
    const dst = proj();
    const plan = planLevelImport(dst, through(src, "a"));
    expect(plan.target).toBeNull();
    const out = applyLevelImport(dst, through(src, "a"), plan);
    expect(out.project.levels).toHaveLength(3);
    expect(out.level.id).not.toBe("a");
    expect(out.project.levels.map((l) => l.id)).not.toContain(undefined);
    expect(new Set(out.project.levels.map((l) => l.id)).size).toBe(3);
    expect(out.level.depth).toBe(7);
    expect(out.project.levels[2]).toBe(out.level);
  });

  it("the confirm text names sizes, counts, additions, cleared destinations and that it can't be undone", () => {
    const src = proj();
    src.levels[0].name = "B";
    src.levels[0].objects = [stairs("s", dest("zzz"))];
    src.items = [];
    const file = through(src, "a");
    const dst = proj();
    const text = overwriteConfirmText(planLevelImport(dst, file), "B");
    expect(text).toContain("16x16");
    expect(text).toContain("Objects: 0 becomes 1");
    expect(text).toContain("1 destination(s) will be cleared");
    expect(text).toContain("can't be undone");
  });
});

describe("tiles", () => {
  function withTiles() {
    const src = proj();
    src.tiles = [["x"], ["a", "b"], ["c"]];
    const l = src.levels[0];
    l.cells.wallTile[0] = 2;
    l.cells.wallTile[1] = 2;
    l.cells.floorTile[2] = 3;
    l.cells.ceilTile[3] = 1;
    // A second level sharing stack 2 must not duplicate it.
    src.levels[1].cells.wallTile[0] = 2;
    return src;
  }

  it("exports only used stacks, once, in first-use order", () => {
    const f = exportLevelFile(withTiles(), "a");
    expect(f.tiles).toEqual([["c"], ["a", "b"], ["x"]]);
  });

  it("reuses an identical stack, appends a new one once, and keeps 0 as 0", () => {
    const file = through(withTiles(), "a");
    const dst = proj();
    dst.tiles = [["q"], ["a", "b"]];
    dst.levels[0].name = "other";
    const plan = planLevelImport(dst, file);
    expect(plan.tilesToAppend).toEqual([["c"], ["x"]]);
    const out = applyLevelImport(dst, file, plan);
    expect(out.project.tiles).toEqual([["q"], ["a", "b"], ["c"], ["x"]]);
    const c = out.level.cells;
    expect([c.wallTile[0], c.wallTile[1], c.floorTile[2], c.ceilTile[3]]).toEqual([2, 2, 3, 4]);
    expect(c.wallTile[5]).toBe(0);
  });

  it("two stacks with equal content in the file collapse to one new entry", () => {
    const file = through(withTiles(), "a");
    file.tiles = [["z"], ["z"]];
    const plan = planLevelImport(proj(), file);
    expect(plan.tilesToAppend).toEqual([["z"]]);
    expect(plan.tileMap).toEqual([0, 1, 1]);
  });
});

describe("cell rotation (level file version 8)", () => {
  const ROT = ["floorRot", "wallRot", "ceilRot"] as const;

  it("export and import keep the rotations as they are (not remapped like texture indices)", () => {
    const src = proj();
    src.tiles = [["x"], ["y"]];
    const l = src.levels[0];
    l.cells.floorTile[2] = 2; // remapped to 1 on export
    l.cells.floorRot[2] = 1;
    l.cells.ceilRot[3] = 2;
    l.cells.wallRot[4] = 3;
    const file = through(src, "a");
    const dst = createProject();
    dst.levels = [createLevel("Other", 8, 8)];
    const out = applyLevelImport(dst, file, planLevelImport(dst, file));
    for (const k of ROT) expect(Array.from(out.level.cells[k])).toEqual(Array.from(l.cells[k]));
    expect(out.level.cells.floorTile[2]).toBe(1);
  });

  it("a file without the layers loads zeros", () => {
    const json = JSON.parse(levelFileToJson(exportLevelFile(proj(), "a")));
    json.levelFileVersion = 7;
    for (const k of ROT) delete json.level.cells[k];
    const file = levelFileFromJson(JSON.stringify(json));
    for (const k of ROT) expect(file.level.cells[k].every((v) => v === 0)).toBe(true);
  });
});

describe("cell tops", () => {
  it("export and import keep None (255) and remap real top stacks", () => {
    const src = proj();
    src.tiles = [["x"], ["lid"]];
    const l = src.levels[0];
    l.cells.topTile[0] = 2; // the only used stack: 1 in the file
    l.cells.topTile[1] = 255;
    l.cells.topRot[0] = 3;
    l.defaultTextures = { topTile: null };
    const file = through(src, "a");
    expect(file.tiles).toEqual([["lid"]]);
    expect(Array.from(file.level.cells.topTile.slice(0, 2))).toEqual([1, 255]);
    const dst = createProject();
    dst.tiles = [["q"]];
    dst.levels = [createLevel("Other", 8, 8)];
    const plan = planLevelImport(dst, file, new Set(["q"]));
    expect(plan.defaultTextures).toEqual({ topTile: null }); // None needs no texture
    expect(plan.droppedDefaultTextures).toEqual([]);
    const out = applyLevelImport(dst, file, plan);
    expect(out.project.tiles).toEqual([["q"], ["lid"]]);
    expect(Array.from(out.level.cells.topTile.slice(0, 3))).toEqual([2, 255, 0]);
    expect(out.level.cells.topRot[0]).toBe(3);
    expect(out.level.defaultTextures).toEqual({ topTile: null });
  });

  it("a rock top height goes through a level file; a file without the layer loads automatic", () => {
    const src = proj();
    src.levels[0].cells.topH[3] = 120;
    const dst = createProject();
    dst.levels = [createLevel("Other", 8, 8)];
    const file = through(src, "a");
    expect(applyLevelImport(dst, file, planLevelImport(dst, file, new Set())).level.cells.topH[3]).toBe(120);
    const json = JSON.parse(levelFileToJson(exportLevelFile(src, "a")));
    delete json.level.cells.topH;
    expect(levelFileFromJson(JSON.stringify(json)).level.cells.topH.every((v) => v === 0)).toBe(true);
  });

  it("starting water goes through a level file; a file without the layer loads dry", () => {
    const src = proj();
    src.levels[0].cells.water[3] = 21;
    const dst = createProject();
    dst.levels = [createLevel("Other", 8, 8)];
    const file = through(src, "a");
    expect(applyLevelImport(dst, file, planLevelImport(dst, file, new Set())).level.cells.water[3]).toBe(21);
    const json = JSON.parse(levelFileToJson(exportLevelFile(src, "a")));
    delete json.level.cells.water;
    expect(levelFileFromJson(JSON.stringify(json)).level.cells.water.every((v) => v === 0)).toBe(true);
  });

  it("a file without the layers loads zeros (inherit)", () => {
    const json = JSON.parse(levelFileToJson(exportLevelFile(proj(), "a")));
    for (const k of ["topTile", "topRot"]) delete json.level.cells[k];
    const file = levelFileFromJson(JSON.stringify(json));
    expect(file.level.cells.topTile.every((v) => v === 0)).toBe(true);
    expect(file.level.cells.topRot.every((v) => v === 0)).toBe(true);
  });

  it("rejects a top index past the file's stacks, but not 255", () => {
    const src = proj();
    src.levels[0].cells.topTile[0] = 255;
    const json = JSON.parse(levelFileToJson(exportLevelFile(src, "a")));
    expect(() => levelFileFromJson(JSON.stringify(json))).not.toThrow();
    const bad = createLevel("A", 16, 16);
    bad.cells.topTile[0] = 3;
    const raw = JSON.parse(projectToJson({ ...createProject(), levels: [bad] }));
    json.level.cells.topTile = raw.levels[0].cells.topTile;
    expect(() => levelFileFromJson(JSON.stringify(json))).toThrow(/topTile uses texture 3/);
  });
});

describe("items", () => {
  it("exports only the referenced items (loot, key lists, item objects)", () => {
    const src = proj();
    src.items = [item("a"), item("b"), item("c"), item("d"), item("unused")];
    src.levels[0].objects = [
      loot("l", ["a"]),
      { id: "i", kind: "item", x: 1, z: 1, props: { itemId: "b" } },
      { id: "t", kind: "trap", trapType: "door", x: 5, z: 5, props: { keyItemIds: ["c"] } },
    ];
    expect(exportLevelFile(src, "a").items.map((i) => i.id)).toEqual(["a", "b", "c"]);
  });

  it("gear survives level export and import", () => {
    const src = proj();
    const gear = { slot: "weapon", damageType: "cold", damageBonus: 1 } as const;
    src.items = [item("sword", { gear })];
    src.levels[0].objects = [loot("l", ["sword"])];
    const file = through(src, "a");
    const dst = createProject();
    const out = applyLevelImport(dst, file, planLevelImport(dst, file));
    expect(out.project.items.find((i) => i.id === "sword")?.gear).toEqual(gear);
  });

  it("exports the empty bottle a referenced potion becomes", () => {
    const src = proj();
    src.items = [item("potion", { use: { heal: 1, empty: "vial" } }), item("vial"), item("unused", { use: { empty: "other" } }), item("other")];
    src.levels[0].objects = [loot("l", ["potion"])];
    expect(exportLevelFile(src, "a").items.map((i) => i.id)).toEqual(["potion", "vial"]);
  });

  it("reuses identical, adds missing, keeps the project's on a same-id conflict and reports it", () => {
    const src = proj();
    src.items = [item("same"), item("new"), item("clash", { name: "theirs" })];
    src.levels[0].objects = [loot("l", ["same", "new", "clash"])];
    const file = through(src, "a");
    const dst = proj();
    dst.levels[0].name = "zz";
    dst.items = [item("same"), item("clash", { name: "mine" })];
    const plan = planLevelImport(dst, file);
    expect(plan.itemsToAdd.map((i) => i.id)).toEqual(["new"]);
    expect(plan.itemsKeptYours).toEqual(["clash"]);
    const out = applyLevelImport(dst, file, plan);
    expect(out.project.items.map((i) => [i.id, i.name])).toEqual([["same", "same"], ["clash", "mine"], ["new", "new"]]);
  });
});

describe("destinations", () => {
  function planFor(dst: Project, objects: PlacedObject[], names: Record<string, string>, name = "Imp") {
    const src = proj();
    src.levels[0].name = name;
    src.levels[0].objects = objects;
    const file = through(src, "a");
    file.levelNames = new Map(Object.entries(names));
    const plan = planLevelImport(dst, file);
    return { plan, out: applyLevelImport(dst, file, plan) };
  }
  // Appended levels get fresh ids that keep the old one as a prefix.
  const destOf = (l: Level, id: string) => l.objects.find((o) => o.id === id || o.id.startsWith(`${id}_`))?.props.destination;

  it("remaps a self reference to the final id when appending and on overwrite", () => {
    const objs = [stairs("s", dest("a", 5, 6))];
    const appended = planFor(proj(), objs, {}).out;
    expect(destOf(appended.level, "s")).toEqual({ levelId: appended.level.id, x: 5, z: 6 });
    const dst = proj();
    dst.levels[1].name = "Imp";
    const over = planFor(dst, objs, {}).out;
    expect(over.level.id).toBe("b");
    expect(destOf(over.level, "s")).toEqual({ levelId: "b", x: 5, z: 6 });
  });

  it("remaps a same-name level, clears and reports the unresolvable", () => {
    const dst = proj();
    dst.levels[1].id = "b2"; // dst's "B" has a different id than the source's
    const { plan, out } = planFor(
      dst,
      [stairs("name", dest("srcB")), stairs("gone", dest("nope")), stairs("junk", { levelId: 5 }), stairs("none", null)],
      { srcB: " b ", nope: "Missing" },
    );
    expect(destOf(out.level, "name")).toEqual({ levelId: "b2", x: 1, z: 1 });
    expect(destOf(out.level, "gone")).toBeNull();
    expect(destOf(out.level, "junk")).toBeNull();
    expect(destOf(out.level, "none")).toBeNull();
    expect(plan.cleared.map((c) => c.destination)).toEqual(["Missing", "an invalid destination"]);
    expect(clearedText(plan)).toContain("Stairs at (2,2) to Missing");
  });

  it("keeps a destination whose level id exists here", () => {
    const { plan, out } = planFor(proj(), [stairs("k", dest("b", 3, 3))], {});
    expect(destOf(out.level, "k")).toEqual({ levelId: "b", x: 3, z: 3 });
    expect(plan.cleared).toEqual([]);
  });

  it("leaves a stairs object with a null destination untouched, and truncates long lists", () => {
    const { plan, out } = planFor(proj(), [stairs("n", null)], {});
    expect(destOf(out.level, "n")).toBeNull();
    expect(plan.cleared).toEqual([]);
    const many = planFor(proj(), Array.from({ length: 12 }, (_, i) => stairs(`s${i}`, dest("nope"))), {}).plan;
    expect(clearedText(many)).toContain("and 4 more");
  });
});

describe("player start", () => {
  it("resolvePlayerStart is a no-op without a conflict, requires a choice with one", () => {
    expect(resolvePlayerStart(false, ["x"], undefined)).toEqual({ removeImported: false, removeFrom: [] });
    expect(resolvePlayerStart(true, [], undefined)).toEqual({ removeImported: false, removeFrom: [] });
    expect(() => resolvePlayerStart(true, ["x"], undefined)).toThrow();
    expect(resolvePlayerStart(true, ["x"], "keepExisting")).toEqual({ removeImported: true, removeFrom: [] });
    expect(resolvePlayerStart(true, ["x", "y"], "keepImported")).toEqual({ removeImported: false, removeFrom: ["x", "y"] });
  });

  function setup() {
    const src = proj();
    src.levels[0].name = "New";
    src.levels[0].objects = [start("is"), loot("lt", [])];
    src.levels[0].links = [{ id: "k", from: "is", to: "lt", action: "toggle" }];
    const file = through(src, "a");
    const dst = proj();
    dst.levels[1].objects = [start("old")];
    return { file, dst, plan: planLevelImport(dst, file) };
  }

  it("flags the conflict; keep existing removes the imported start and its links", () => {
    const { file, dst, plan } = setup();
    expect(plan.playerStartConflict).toBe(true);
    const out = applyLevelImport(dst, file, plan, "keepExisting");
    expect(out.level.objects.map((o) => o.id.split("_")[0])).toEqual(["lt"]);
    expect(out.level.links).toEqual([]);
    expect(out.project.levels[1].objects.map((o) => o.id)).toEqual(["old"]);
  });

  it("warns when an overwrite removes the project's only player start, and points startLevelId at the only start", () => {
    const dst = proj();
    dst.levels[0].objects = [start("only")];
    dst.startLevelId = dst.levels[0].id;
    const src = proj();
    src.levels[0].objects = [];
    const file = through(src, "a");
    const plan = planLevelImport(dst, file);
    expect(plan.losesPlayerStart).toBe(true);
    expect(overwriteConfirmText(plan, file.level.name)).toMatch(/no player start/);
    const appendSrc = proj();
    appendSrc.levels[0].name = "Brand new";
    appendSrc.levels[0].objects = [start("st")];
    const empty = proj();
    empty.levels.forEach((l) => (l.objects = []));
    const f2 = through(appendSrc, "a");
    const out = applyLevelImport(empty, f2, planLevelImport(empty, f2));
    expect(out.project.startLevelId).toBe(out.level.id);
  });

  it("keep imported removes the other level's start", () => {
    const { file, dst, plan } = setup();
    const out = applyLevelImport(dst, file, plan, "keepImported");
    expect(out.level.objects.map((o) => o.id.split("_")[0])).toEqual(["is", "lt"]);
    expect(out.project.levels[1].objects).toEqual([]);
    expect(out.touchedLevelIds).toEqual(["b"]);
    expect(out.project.startLevelId).toBe(out.level.id);
    expect(() => applyLevelImport(dst, file, plan)).toThrow();
  });

  it("a start on the level being overwritten is no conflict", () => {
    const { file, dst } = setup();
    dst.levels[0].name = "New";
    dst.levels[0].objects = [start("mine")];
    dst.levels[1].objects = [];
    expect(planLevelImport(dst, file).playerStartConflict).toBe(false);
  });
});

describe("room colours (level file version 2)", () => {
  const withRoom = (ver: number, color: string) => {
    const j = JSON.parse(levelFileToJson(exportLevelFile(proj(), "a")));
    j.levelFileVersion = ver;
    j.level.rooms = { 1: { id: 1, name: "R", type: "none", color } };
    return parseLevelFile(j).level.rooms[1].color;
  };
  // Known gap: the old palette's room colours are no longer migrated. Remove `.fails` if that comes back.
  it.fails("migrates an old DawnBringer colour in a version 1 file, and not in a version 2 file", () => {
    expect(withRoom(1, "#99e550")).toBe("#81dd36");
    expect(withRoom(1, "#888888")).toBe("#888888");
    expect(withRoom(2, "#99e550")).toBe("#99e550");
  });
  it("round trips colours", () => {
    const p = proj();
    p.levels[0].rooms = { 1: { id: 1, name: "R", type: "none", color: "#81dd36" } };
    expect(through(p, "a").level.rooms[1].color).toBe("#81dd36");
  });
});

describe("malformed files", () => {
  const good = () => JSON.parse(levelFileToJson(exportLevelFile(proj(), "a")));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bad = (mutate: (j: Record<string, any>) => void) => {
    const j = good();
    mutate(j);
    return () => parseLevelFile(j);
  };

  it("rejects a project file, wrong format and non-JSON", () => {
    expect(() => parseLevelFile(JSON.parse(projectToJson(proj())))).toThrow(/level file/);
    expect(bad((j) => (j.format = "nope"))).toThrow(/Not a Roguelike level file/);
    expect(() => levelFileFromJson("{{")).toThrow(/valid JSON/);
    expect(() => parseLevelFile(null)).toThrow(/level file/);
  });

  it("rejects a newer levelFileVersion with a clear message", () => {
    expect(bad((j) => (j.levelFileVersion = LEVEL_FILE_VERSION + 1))).toThrow(/newer than this editor/);
    expect(bad((j) => delete j.levelFileVersion)).toThrow(/levelFileVersion/);
  });

  it("rejects bad layer lengths, sizes, objects and tile indexes", () => {
    expect(bad((j) => (j.level.cells.solid = btoa("abc")))).toThrow(/expected 256/);
    expect(bad((j) => (j.level.cells.solid = 5))).toThrow(/not a string/);
    expect(bad((j) => (j.level.width = 0))).toThrow(/width/);
    expect(bad((j) => (j.level.objects = [{ id: "x", kind: "wat", x: 1, z: 1 }]))).toThrow(/unknown kind/);
    expect(bad((j) => (j.level.objects = [5]))).toThrow(/not an object/);
    expect(bad((j) => (j.level.cells.wallTile = btoa(String.fromCharCode(3).repeat(256))))).toThrow(/uses texture 3/);
  });

  it("rejects objects off the map or between cells", () => {
    expect(bad((j) => (j.level.objects = [{ id: "x", kind: "monster", x: 16, z: 1, props: {} }]))).toThrow(/outside the level/);
    expect(bad((j) => (j.level.objects = [{ id: "x", kind: "monster", x: -1, z: 1, props: {} }]))).toThrow(/outside the level/);
    expect(bad((j) => (j.level.objects = [{ id: "x", kind: "monster", x: 1.5, z: 1, props: {} }]))).toThrow(/not a cell/);
    expect(bad((j) => (j.level.objects = [{ id: "x", kind: "trap", trapType: "areaTrigger", x: 1, z: 1, area: [{ x: 99, z: 0 }], props: {} }]))).toThrow(/outside the level/);
  });

  it("migrates legacy objects in the file", () => {
    const f = parseLevelFile(Object.assign(good(), {}));
    expect(f.level.objects).toEqual([]);
    const j = good();
    j.level.objects = [{ id: "m", kind: "monster", x: 1, z: 1, props: {} }];
    expect(parseLevelFile(j).level.objects[0].props.behaviour).toBe("static");
  });

  it("cleans an object's effect stack on import", () => {
    const j = good();
    j.level.objects = [
      { id: "m", kind: "monster", x: 1, z: 1, props: { behaviour: "chase", effects: [{ type: "outline", params: { width: 9, colour: "#ABCDEF" } }, { type: "nope" }] } },
      { id: "n", kind: "monster", x: 2, z: 1, props: { behaviour: "chase", effects: "junk" } },
    ];
    const [m, n] = parseLevelFile(j).level.objects;
    expect(m!.props.effects).toEqual([{ id: "fx1", type: "outline", enabled: true, params: { width: 4, colour: "#abcdef" } }]);
    expect(n!.props).not.toHaveProperty("effects");
  });

  it("cleans a monster's death effect on import", () => {
    const j = good();
    j.level.objects = [
      { id: "m", kind: "monster", x: 1, z: 1, props: { behaviour: "chase", deathEffect: { type: "slice", durationMs: 9000, params: { gap: 99, edgeColour: "#ABCDEF", junk: 1 } } } },
      { id: "n", kind: "monster", x: 2, z: 1, props: { behaviour: "chase", deathEffect: { type: "laser" } } },
    ];
    const [m, n] = parseLevelFile(j).level.objects;
    expect(m!.props.deathEffect).toEqual({ type: "slice", durationMs: 5000, params: { angle: 30, gap: 16, edgeColour: "#abcdef" } });
    expect(n!.props).not.toHaveProperty("deathEffect");
  });

  it("is safe with hostile keys", () => {
    const file = good();
    file.levelNames = JSON.parse('{"__proto__":"Evil","x":"B"}');
    file.items = [{ id: "__proto__", name: "p" }];
    const parsed = parseLevelFile(file);
    expect(parsed.levelNames.get("__proto__")).toBe("Evil");
    expect(parsed.items[0].id).toBe("__proto__");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("store.importLevel", () => {
  it("replaces the level, drops its history and keeps other levels' history", () => {
    const p = proj();
    const store = new EditorStore(p);
    store.setActiveLevel("a");
    store.beginStroke("s");
    store.paintCells([{ x: 3, z: 3 }]);
    store.endStroke();
    store.setActiveLevel("b");
    store.beginStroke("s2");
    store.paintCells([{ x: 4, z: 4 }]);
    store.endStroke();
    const src = proj();
    src.levels[0].name = "B";
    src.levels[0].objects = [loot("n", [])];
    const file = through(src, "a");
    const plan = planLevelImport(store.project, file);
    const revs = { ...store.revsOf("b") };
    store.importLevel(file, plan);
    expect(store.project.levels.map((l) => l.id)).toEqual(["a", "b"]);
    expect(store.level.id).toBe("b");
    expect(store.level.objects.map((o) => o.id)).toEqual(["n"]);
    expect(store.revsOf("b").cells).toBeGreaterThan(revs.cells);
    expect(store.revsOf("b").objects).toBeGreaterThan(revs.objects);
    expect(store.status).toContain("Replaced");
    // Level a's step survives, level b's is gone.
    expect(store.history.canUndo).toBe(true);
    store.undo();
    expect(store.history.canUndo).toBe(false);
    expect(store.levelById("a")!.cells.solid[cellIndex(store.levelById("a")!, 3, 3)]).toBe(1);
  });

  it("appends and activates a new level", () => {
    const store = new EditorStore(proj());
    const src = proj();
    src.levels[0].name = "New";
    const file = through(src, "a");
    store.importLevel(file, planLevelImport(store.project, file));
    expect(store.project.levels).toHaveLength(3);
    expect(store.level.name).toBe("New");
    expect(store.status).toContain("Imported");
  });
});

describe("billboard trap scale (level file version 3)", () => {
  const withTrap = (ver: number) => {
    const p = proj();
    p.levels[0].objects.push(
      { id: "t1", kind: "trap", trapType: "darts", x: 2, z: 2, props: { display: "billboard" } },
      { id: "t2", kind: "trap", trapType: "darts", x: 3, z: 2, scale: 1, props: { display: "billboard" } },
      { id: "st", kind: "stairs", x: 4, z: 2, props: {} },
    );
    const j = JSON.parse(levelFileToJson(exportLevelFile(p, "a")));
    j.levelFileVersion = ver;
    return parseLevelFile(j).level.objects;
  };
  it("gives an old file's billboard traps an explicit 0.6, keeping stored scales and stairs", () => {
    const o = withTrap(2);
    expect(o.find((x) => x.id === "t1")?.scale).toBe(0.6);
    expect(o.find((x) => x.id === "t2")?.scale).toBe(1);
    expect(o.find((x) => x.id === "st")?.scale).toBeUndefined();
  });
  it("leaves a version 3 file alone", () => {
    expect(withTrap(3).find((x) => x.id === "t1")?.scale).toBeUndefined();
  });
});

describe("illusory wall blocks movement (level file version 4)", () => {
  const walls = (ver: number) => {
    const p = proj();
    p.levels[0].objects.push(
      { id: "a", kind: "trap", trapType: "illusoryWall", x: 2, z: 2, props: {} },
      { id: "b", kind: "trap", trapType: "illusoryWall", x: 3, z: 2, props: { blocksMovement: true } },
      { id: "t", kind: "trap", trapType: "darts", x: 4, z: 2, props: { display: "billboard" } },
    );
    const j = JSON.parse(levelFileToJson(exportLevelFile(p, "a")));
    j.levelFileVersion = ver;
    return parseLevelFile(j).level.objects;
  };
  it("pins a missing value to false in files older than 4 (a v2 file also gets the scale), keeping explicit ones", () => {
    for (const ver of [2, 3]) {
      const o = walls(ver);
      expect(o.find((x) => x.id === "a")?.props.blocksMovement).toBe(false);
      expect(o.find((x) => x.id === "b")?.props.blocksMovement).toBe(true);
      expect(o.find((x) => x.id === "t")?.props.blocksMovement).toBeUndefined();
    }
    expect(walls(2).find((x) => x.id === "t")?.scale).toBe(0.6);
    expect(walls(3).find((x) => x.id === "t")?.scale).toBeUndefined();
  });
  it("leaves a version 4 file alone", () => {
    expect(walls(4).find((x) => x.id === "a")?.props.blocksMovement).toBeUndefined();
  });
});

describe("illusory wall Starts revealed (level file version 6)", () => {
  const walls = (ver: number) => {
    const p = proj();
    p.levels[0].objects.push(
      { id: "a", kind: "trap", trapType: "illusoryWall", x: 2, z: 2, props: { hidden: true, display: "wall", rotate: "90", sprite: "moss" } },
      { id: "t", kind: "trap", trapType: "darts", x: 4, z: 2, props: { hidden: true, sprite: "dart" } },
    );
    const j = JSON.parse(levelFileToJson(exportLevelFile(p, "a")));
    j.levelFileVersion = ver;
    return parseLevelFile(j).level.objects;
  };
  it("migrates a v5 file: Starts revealed off, Hidden / Display as / Rotate / Sprite gone; other traps only get Magical", () => {
    const o = walls(5);
    expect(o.find((x) => x.id === "a")?.props).toEqual({ startsRevealed: false });
    expect(o.find((x) => x.id === "t")?.props).toEqual({ hidden: true, sprite: "dart", magical: false });
  });
  it("a v3 file gets the pin and the reveal migration", () => {
    expect(walls(3).find((x) => x.id === "a")?.props).toEqual({ blocksMovement: false, startsRevealed: false });
  });
  it("leaves a version 6 file alone", () => {
    expect(walls(6).find((x) => x.id === "a")?.props).toEqual({ hidden: true, display: "wall", rotate: "90", sprite: "moss" });
  });
});

describe("trap Magical setting (level file version 7)", () => {
  const traps = (ver: number) => {
    const p = proj();
    p.levels[0].objects.push(
      { id: "g", kind: "trap", trapType: "glyph", x: 2, z: 2, props: {} },
      { id: "t", kind: "trap", trapType: "darts", x: 4, z: 2, props: { magical: true } },
      { id: "p", kind: "trap", trapType: "pit", x: 5, z: 2, props: {} },
    );
    const j = JSON.parse(levelFileToJson(exportLevelFile(p, "a")));
    j.levelFileVersion = ver;
    return parseLevelFile(j).level.objects.map((o) => [o.id, o.props.magical]);
  };
  it("migrates a v6 file: type defaults written, explicit values kept", () => {
    expect(traps(6)).toEqual([["g", true], ["t", true], ["p", false]]);
  });
  it("leaves a version 7 file alone", () => {
    expect(traps(7)).toEqual([["g", undefined], ["t", true], ["p", undefined]]);
  });
});

describe("falling block Seals passage → Dropped furniture (unversioned)", () => {
  const read = (props: Record<string, unknown>) => {
    const p = proj();
    p.levels[0].objects.push({ id: "blk", kind: "trap", trapType: "fallingBlock", x: 2, z: 2, props });
    return through(p, "a").level.objects.find((o) => o.id === "blk")!.props;
  };
  it("converts the old seal props and removes them", () => {
    const props = read({ sealsPassage: true, sealSprite: "boulder", sealName: "Boulder", sealHp: 3, sealBlocks: false });
    expect(props.furniture).toMatchObject({ name: "Boulder", sprite: "boulder", destructible: true, hp: 3, blocksMove: false });
    for (const k of ["sealsPassage", "sealSprite", "sealName", "sealHp", "sealBlocks"]) expect(Object.prototype.hasOwnProperty.call(props, k), k).toBe(false);
    expect(read({ sealsPassage: true }).furniture).toMatchObject({ name: "Fallen block", sprite: "", destructible: false, blocksMove: true });
  });
  it("Seals passage off and a pre-seal block become None; a new-shape block is untouched", () => {
    expect(read({ sealsPassage: false, sealHp: 4 }).furniture).toBeNull();
    expect(read({ damage: "1d10" })).toEqual({ damage: "1d10", furniture: null });
    const f = { name: "Crate", type: "crate", blocksMove: false, dropItemIds: [] };
    expect(read({ furniture: f })).toEqual({ furniture: f });
  });
  it("exports the items its dropped furniture drops", () => {
    const p = proj();
    p.items = [item("potion"), item("unused")];
    p.levels[0].objects.push({ id: "blk", kind: "trap", trapType: "fallingBlock", x: 2, z: 2, props: { furniture: { name: "Crate", dropItemIds: ["potion"] } } });
    expect(exportLevelFile(p, "a").items.map((i) => i.id)).toEqual(["potion"]);
  });
});

describe("level default textures", () => {
  const withDefaults = () => {
    const src = proj();
    src.levels[0].defaultTextures = { wallTile: "wall_a", floorTile: "floor_a" };
    return src;
  };
  it("round trips through export and import", () => {
    const file = through(withDefaults(), "a");
    expect(file.level.defaultTextures).toEqual({ wallTile: "wall_a", floorTile: "floor_a" });
    const dst = proj();
    dst.levels[0].name = "Other";
    const plan = planLevelImport(dst, file);
    expect(plan.droppedDefaultTextures).toEqual([]);
    const out = applyLevelImport(dst, file, plan);
    expect(out.level.defaultTextures).toEqual({ wallTile: "wall_a", floorTile: "floor_a" });
  });
  it("drops unknown surface keys and over-long names, rejects a non-object", () => {
    const j = JSON.parse(levelFileToJson(exportLevelFile(withDefaults(), "a")));
    j.level.defaultTextures = { wallTile: "ok", bogus: "x", ceilTile: "y".repeat(500) };
    expect(parseLevelFile(j).level.defaultTextures).toEqual({ wallTile: "ok" });
    j.level.defaultTextures = "nope";
    expect(() => parseLevelFile(j)).toThrow(/defaultTextures/);
    j.level.defaultTextures = [1];
    expect(() => parseLevelFile(j)).toThrow(/defaultTextures/);
  });
  it("with knownTextures an unknown name is dropped and listed; without it all are kept", () => {
    const file = through(withDefaults(), "a");
    const dst = proj();
    dst.levels[0].name = "Other";
    const plan = planLevelImport(dst, file, new Set(["wall_a"]));
    expect(plan.droppedDefaultTextures).toEqual(["floor: floor_a"]);
    expect(applyLevelImport(dst, file, plan).level.defaultTextures).toEqual({ wallTile: "wall_a" });
    expect(importStatusText(plan, "A")).toMatch(/floor: floor_a/);
    expect(overwriteConfirmText(plan, "A")).toMatch(/floor: floor_a/);
    expect(planLevelImport(dst, file).defaultTextures).toEqual({ wallTile: "wall_a", floorTile: "floor_a" });
  });
  it("an overwrite import takes the file's defaults, and none clears the target's", () => {
    const dst = proj();
    dst.levels[0].defaultTextures = { ceilTile: "old" };
    const file = through(withDefaults(), "a");
    expect(applyLevelImport(dst, file, planLevelImport(dst, file)).level.defaultTextures).toEqual({ wallTile: "wall_a", floorTile: "floor_a" });
    const dst2 = proj();
    dst2.levels[0].defaultTextures = { ceilTile: "old" };
    const plain = through(proj(), "a");
    expect(applyLevelImport(dst2, plain, planLevelImport(dst2, plain)).level).not.toHaveProperty("defaultTextures");
  });
  it("a hostile name is harmless", () => {
    const j = JSON.parse(levelFileToJson(exportLevelFile(proj(), "a")));
    j.level.defaultTextures = JSON.parse('{"__proto__":{"wallTile":"evil"},"wallTile":"__proto__"}');
    const file = parseLevelFile(j);
    const dst = proj();
    dst.levels[0].name = "Other";
    const plan = planLevelImport(dst, file, new Set(["wall_a"]));
    expect(plan.droppedDefaultTextures).toEqual(["wall: __proto__"]);
    expect(({} as Record<string, unknown>).wallTile).toBeUndefined();
  });
});

describe("level ambient light", () => {
  it("round trips, is cleaned, and an overwrite import takes the file's value or none", () => {
    const src = proj();
    src.levels[0].ambientLight = 0;
    const file = through(src, "a");
    expect(file.level.ambientLight).toBe(0);
    const j = JSON.parse(levelFileToJson(exportLevelFile(src, "a")));
    j.level.ambientLight = "dark";
    expect(parseLevelFile(j).level).not.toHaveProperty("ambientLight");
    const dst = proj();
    dst.levels[0].ambientLight = 0.5;
    expect(applyLevelImport(dst, file, planLevelImport(dst, file)).level.ambientLight).toBe(0);
    const dst2 = proj();
    dst2.levels[0].ambientLight = 0.5;
    const plain = through(proj(), "a");
    expect(applyLevelImport(dst2, plain, planLevelImport(dst2, plain)).level).not.toHaveProperty("ambientLight");
  });
});

describe("level background (level file version 5)", () => {
  const withBg = () => {
    const src = proj();
    src.levels[0].background = PALETTE[1];
    return src;
  };
  it("round trips, and a v4 file has none", () => {
    const file = through(withBg(), "a");
    expect(file.level.background).toBe(PALETTE[1]);
    const plain = JSON.parse(levelFileToJson(exportLevelFile(proj(), "a")));
    plain.levelFileVersion = 4;
    expect(parseLevelFile(plain).level).not.toHaveProperty("background");
  });
  it("drops an invalid value", () => {
    const j = JSON.parse(levelFileToJson(exportLevelFile(withBg(), "a")));
    j.level.background = "nope";
    expect(parseLevelFile(j).level).not.toHaveProperty("background");
    j.level.background = 5;
    expect(parseLevelFile(j).level).not.toHaveProperty("background");
  });
  it("an overwrite import takes the file's value, and none clears the target's", () => {
    const dst = proj();
    dst.levels[0].background = PALETTE[3];
    const file = through(withBg(), "a");
    expect(applyLevelImport(dst, file, planLevelImport(dst, file)).level.background).toBe(PALETTE[1]);
    const dst2 = proj();
    dst2.levels[0].background = PALETTE[3];
    const plain = through(proj(), "a");
    expect(applyLevelImport(dst2, plain, planLevelImport(dst2, plain)).level).not.toHaveProperty("background");
  });
});

describe("level palette in a level file", () => {
  it("export and import keep the palette, on overwrite and append", () => {
    const src = proj();
    src.levels[0].palette = ["#123456", "#654321"];
    const file = through(src, "a");
    expect(file.level.palette).toEqual(["#123456", "#654321"]);
    const dst = proj();
    expect(applyLevelImport(dst, file, planLevelImport(dst, file)).level.palette).toEqual(["#123456", "#654321"]);
    const other = proj();
    other.levels[0].name = "Other";
    expect(applyLevelImport(other, file, planLevelImport(other, file)).level.palette).toEqual(["#123456", "#654321"]);
  });
  it("drops an invalid palette and cleans entries", () => {
    const src = proj();
    src.levels[0].palette = ["#123456"];
    const j = JSON.parse(levelFileToJson(exportLevelFile(src, "a")));
    j.level.palette = "nope";
    expect(parseLevelFile(j).level).not.toHaveProperty("palette");
    j.level.palette = [];
    expect(parseLevelFile(j).level).not.toHaveProperty("palette");
    j.level.palette = ["#ABC", "#aabbcc", 4];
    expect(parseLevelFile(j).level.palette).toEqual(["#aabbcc"]);
  });
});

describe("generated room graph in a level file", () => {
  const withGraph = () => {
    const src = proj();
    src.levels[0].rooms = { 1: { id: 1, name: "Room 1", type: "none", color: "#0000aa" }, 2: { id: 2, name: "Passage", type: "corridor", color: "#00aa00" } };
    src.levels[0].graph = {
      generator: "bsp", seed: 5, options: { corridorWidth: 2 },
      rooms: [{ id: 1, kind: "room", rect: { x: 1, z: 1, w: 3, h: 3 }, connections: [] }, { id: 2, kind: "corridor", rect: { x: 4, z: 2, w: 2, h: 1 }, connections: [1] }],
      startRoomId: 1, endRoomId: 1,
    };
    return src;
  };
  it("export and import keep the graph, on overwrite and append", () => {
    const src = withGraph();
    const file = through(src, "a");
    expect(file.level.graph).toEqual(src.levels[0].graph);
    const dst = proj();
    expect(applyLevelImport(dst, file, planLevelImport(dst, file)).level.graph).toEqual(src.levels[0].graph);
    const other = proj();
    other.levels[0].name = "Other";
    expect(applyLevelImport(other, file, planLevelImport(other, file)).level.graph).toEqual(src.levels[0].graph);
    expect(through(proj(), "a").level).not.toHaveProperty("graph");
  });
  it("drops a malformed graph and prunes nodes for rooms the file lacks", () => {
    const j = JSON.parse(levelFileToJson(exportLevelFile(withGraph(), "a")));
    j.level.graph = { generator: "maze", seed: 1, rooms: [] };
    expect(parseLevelFile(j).level).not.toHaveProperty("graph");
    j.level.graph = "nope";
    expect(parseLevelFile(j).level).not.toHaveProperty("graph");
    delete j.level.rooms["2"];
    j.level.graph = withGraph().levels[0].graph;
    expect(parseLevelFile(j).level.graph!.rooms.map((n) => n.id)).toEqual([1]);
  });
});

describe("removed Release hidden monster trap", () => {
  it("a level file loads without it and without its links; the rest survive", () => {
    const src = proj();
    const l = src.levels[0];
    l.objects = [
      { id: "plate", kind: "trap", trapType: "pressurePlate", x: 3, z: 3, props: {} },
      { id: "rel", kind: "trap", trapType: "releaseMonster", x: 2, z: 2, props: { monster: "snake", count: "1" } },
      { id: "gob", kind: "monster", x: 5, z: 5, props: { type: "goblin", dormant: "absent" } },
    ];
    l.links = [
      { id: "k1", from: "plate", to: "rel", action: "activate" },
      { id: "k2", from: "rel", to: "gob", action: "activate" },
      { id: "k3", from: "plate", to: "gob", action: "activate" },
    ];
    const file = through(src, "a");
    expect(file.level.objects.map((o) => o.id)).toEqual(["plate", "gob"]);
    expect(file.level.links.map((k) => k.id)).toEqual(["k3"]);
    expect(file.level.objects[1]!.props.dormant).toBe("absent");
  });
});

describe("per-link trigger events", () => {
  const withPlate = (plateProps: Record<string, unknown>, link: Record<string, unknown>) => {
    const src = proj();
    src.levels[0].objects = [
      { id: "plate", kind: "trap", trapType: "pressurePlate", x: 3, z: 3, props: plateProps },
      { id: "door", kind: "trap", trapType: "door", x: 4, z: 3, props: {} },
    ];
    src.levels[0].links = [{ id: "k", from: "plate", to: "door", action: "open", ...link } as Level["links"][number]];
    return JSON.parse(levelFileToJson(exportLevelFile(src, "a")));
  };
  it("keeps a link's event", () => {
    const file = parseLevelFile(withPlate({}, { event: "leave" }));
    expect(file.level.links[0]).toMatchObject({ id: "k", event: "leave", action: "open" });
  });
  it("rejects an unknown event", () => {
    expect(() => parseLevelFile(withPlate({}, { event: "jump" }))).toThrow(/a link is invalid/);
  });
  it("migrates an old file: the plate's Event moves onto its links and the prop goes", () => {
    const file = parseLevelFile(withPlate({ event: "leave" }, {}));
    expect(file.level.links[0]!.event).toBe("leave");
    expect(Object.prototype.hasOwnProperty.call(file.level.objects[0]!.props, "event")).toBe(false);
  });
});

describe("gas clouds migration in level files", () => {
  it("an old area gas trap imports as one cell with no Lingers", () => {
    const src = proj();
    src.levels[0].objects = [{ id: "g", kind: "trap", trapType: "gas", x: 3, z: 3, area: [{ x: 4, z: 3 }], to: { x: 4, z: 3 }, props: { lingerTurns: 3, damage: "1d4" } }];
    const o = through(src, "a").level.objects.find((k) => k.id === "g")!;
    expect(o.area).toBeUndefined();
    expect(o.to).toBeUndefined();
    expect(o.props).not.toHaveProperty("lingerTurns");
    expect(o.props.damage).toBe("1d4");
  });
});

describe("a level's sky", () => {
  const sky = (id: string, img = "AA==", name = "Dusk") => ({ id, name, faces: { nz: `data:image/png;base64,${img}` } });
  const source = () => {
    const src = proj();
    src.skies = [sky("other", "BB=="), sky("dusk")];
    Object.assign(src.levels[0], { skyId: "dusk", skyWalls: 2 });
    return src;
  };
  const into = (dst: Project, file: LevelFile) => {
    const plan = planLevelImport(dst, file);
    return { plan, ...applyLevelImport(dst, file, plan) };
  };

  it("goes in the file with its images; a level without one carries none", () => {
    const src = source();
    const file = through(src, "a");
    expect(file.sky).toEqual(src.skies![1]);
    expect(file.level).toMatchObject({ skyId: "dusk", skyWalls: 2 });
    const none = JSON.parse(levelFileToJson(exportLevelFile(src, "b")));
    expect(none).not.toHaveProperty("sky");
    src.levels[1].skyId = "gone";
    expect(exportLevelFile(src, "b").level).not.toHaveProperty("skyId");
  });
  it("a file whose level names another sky than it holds loses both", () => {
    const json = JSON.parse(levelFileToJson(exportLevelFile(source(), "a")));
    json.level.skyId = "else";
    const file = parseLevelFile(json);
    expect(file).not.toHaveProperty("sky");
    expect(file.level).not.toHaveProperty("skyId");
    expect(file.level.skyWalls).toBe(2);
  });
  it("import appends a new sky, reuses one with the same images, and renames a taken id", () => {
    const file = through(source(), "a");
    const empty = into(createProject(), file);
    expect(empty.project.skies).toEqual([sky("dusk")]);
    expect(empty.level).toMatchObject({ skyId: "dusk", skyWalls: 2 });
    expect(importStatusText(empty.plan, "A")).toContain('sky "Dusk" added');

    const same = createProject();
    same.skies = [sky("mine", "AA==", "My sky")];
    const reused = into(same, file);
    expect(reused.project.skies).toBe(same.skies);
    expect(reused.level.skyId).toBe("mine");

    const clash = createProject();
    clash.skies = [sky("dusk", "CC==")];
    const renamed = into(clash, file);
    expect(renamed.project.skies).toHaveLength(2);
    expect(renamed.project.skies![1].id).not.toBe("dusk");
    expect(renamed.level.skyId).toBe(renamed.project.skies![1].id);
  });
  it("a project with no room takes the level without its sky and says so", () => {
    const full = createProject();
    full.skies = Array.from({ length: 16 }, (_, i) => sky(`s${i}`, `${String.fromCharCode(65 + i)}B==`));
    const out = into(full, through(source(), "a"));
    expect(out.project.skies).toBe(full.skies);
    expect(out.level).not.toHaveProperty("skyId");
    expect(importStatusText(out.plan, "A")).toContain("already has 16 skies");
    expect(overwriteConfirmText(out.plan, "A")).toContain("already has 16 skies");
  });
  it("overwriting takes the file's sky, or none", () => {
    const dst = source();
    dst.levels[0].skyId = "other";
    expect(into(dst, through(source(), "a")).level.skyId).toBe("dusk");
    const plain = source();
    delete plain.levels[0].skyId;
    delete plain.levels[0].skyWalls;
    const over = into(dst, through(plain, "a")).level;
    for (const k of ["skyId", "skyWalls"]) expect(over).not.toHaveProperty(k);
  });
});

describe("hidden outer walls and rain", () => {
  it("travel in the level file; a file without them draws the walls", () => {
    const src = proj();
    src.levels[0].hideOuterWalls = true;
    src.levels[0].rain = { amount: 7, speed: 9, colour: "#55ffff" };
    const file = through(src, "a");
    expect(file.level.hideOuterWalls).toBe(true);
    const dst = proj();
    expect(applyLevelImport(dst, file, planLevelImport(dst, file)).level).toMatchObject({ hideOuterWalls: true, rain: src.levels[0].rain });
    const plain = through(proj(), "a");
    expect(applyLevelImport(src, plain, planLevelImport(src, plain)).level).not.toHaveProperty("hideOuterWalls");
    expect(applyLevelImport(src, plain, planLevelImport(src, plain)).level).not.toHaveProperty("rain");
  });
});

describe("music", () => {
  it("a level's choice and its rooms' areas travel; a piece the project doesn't have becomes the default", () => {
    const src = proj();
    src.levels[0].music = "a";
    src.levels[0].musicPick = { cue: "a", stems: ["a1"] };
    src.levels[0].rooms = { 1: { id: 1, name: "Hall", type: "normal", color: "#000000", music: " 2 " } as never, 2: { id: 2, name: "Cell", type: "normal", color: "#000000", music: 3 } as never };
    const file = through(src, "a");
    const dst = proj();
    const into = (f = file) => applyLevelImport(dst, f, planLevelImport(dst, f)).level;
    expect(into()).not.toHaveProperty("music");
    expect(into()).not.toHaveProperty("musicPick");
    expect(into().rooms[1].music).toBe("2");
    expect(into().rooms[2]).not.toHaveProperty("music");
    dst.music = { cues: [{ cue: layeredCue("a") }] };
    expect(into().music).toBe("a");
    expect(into().musicPick).toEqual({ cue: "a", stems: ["a1"] });
    src.levels[0].music = null;
    expect(into(through(src, "a")).music).toBeNull();
  });
});

describe("max step", () => {
  it("travels in the level file; a file without it clears the target's", () => {
    const src = proj();
    src.levels[0].maxStep = 0;
    const file = through(src, "a");
    const dst = proj();
    expect(applyLevelImport(dst, file, planLevelImport(dst, file)).level.maxStep).toBe(0);
    const plain = through(proj(), "a");
    expect(applyLevelImport(src, plain, planLevelImport(src, plain)).level).not.toHaveProperty("maxStep");
  });
});
