import { describe, expect, it } from "vitest";
import {
  addRoom, applyBrush, applyCellPatch, brushFootprint, cellIndex, clipCells, createLevel, defaultBrush, ensureRoomId,
  extractRegion, fillSolid, floodCells, lineCells, mergeCellPatches, pasteRegion, pointInPolygon, rectCells, tileIndex,
} from "./ops";
import { applyPatch, History } from "./history";
import { projectFromJson, projectToJson } from "./serialize";
import { normaliseBackground, normaliseDefaultTextures, MAX_TEXTURE_NAME } from "./ops";
import { PALETTE } from "../palette";
import { BUILTIN_FLUIDS } from "./fluids";
import { clampBumpAmount, clampClickRange, clampCornerShading, createProject, DEFAULT_FLOATING_COLOURS, DEFAULT_GAMEPLAY, DEFAULT_GRAPHICS, effectiveMode, floatingColoursOf, gameplayWithDefaults, levelDepth, normaliseFloatingSettings } from "./ops";
import { atlasCatalogue, ITEM_FRAME_NAMES } from "./quality";
import type { Brush, Level } from "./types";
import { LAYER_KEYS } from "./types";
import { TOP_NONE, topHeightAt } from "./cellTops";

/** The item and tile art is not in the repository; these tests need its frame names. */
const noArt = ITEM_FRAME_NAMES.length === 0;

const snapshot = (l: Level) => LAYER_KEYS.map((k) => Array.from(l.cells[k]));

const dig = (over: Partial<Brush> = {}): Brush => ({ ...defaultBrush(), ...over });

describe("level creation", () => {
  it("starts 100% solid with no rooms", () => {
    const l = createLevel("L", 8, 6);
    expect(l.cells.solid.every((v) => v === 1)).toBe(true);
    expect(l.cells.roomId.every((v) => v === 0)).toBe(true);
    expect(l.cells.solid.length).toBe(48);
  });
  it("starts with zeroed rotation layers", () => {
    const l = createLevel("L", 8, 6);
    for (const k of ["floorRot", "wallRot", "ceilRot"] as const) {
      expect(l.cells[k]).toHaveLength(48);
      expect(l.cells[k].every((v) => v === 0)).toBe(true);
    }
  });
});

describe("brush footprint", () => {
  it("covers size×size cells centred on the cursor", () => {
    expect(brushFootprint(5, 5, 1, "square")).toEqual([{ x: 5, z: 5 }]);
    const f3 = brushFootprint(5, 5, 3, "square");
    expect(f3).toHaveLength(9);
    expect(f3).toContainEqual({ x: 4, z: 4 });
    expect(f3).toContainEqual({ x: 6, z: 6 });
    expect(brushFootprint(0, 0, 2, "square")).toHaveLength(4);
  });
  it("circle brushes trim corners", () => {
    expect(brushFootprint(10, 10, 5, "circle").length).toBeLessThan(25);
  });
});

describe("applyBrush", () => {
  it("dig opens cells and assigns room only when enabled", () => {
    const l = createLevel("L", 10, 10);
    applyBrush(l, brushFootprint(4, 4, 3, "square"), dig({ room: { enabled: true, value: 2 } }));
    expect(l.cells.solid[cellIndex(l, 4, 4)]).toBe(0);
    expect(l.cells.roomId[cellIndex(l, 3, 3)]).toBe(2);
    applyBrush(l, [{ x: 4, z: 4 }], dig({ room: { enabled: false, value: 7 } }));
    expect(l.cells.roomId[cellIndex(l, 4, 4)]).toBe(2);
  });
  it("wall is the inverse of dig and can assign the null room", () => {
    const l = createLevel("L", 10, 10);
    applyBrush(l, brushFootprint(4, 4, 3, "square"), dig({ room: { enabled: true, value: 3 } }));
    applyBrush(l, [{ x: 4, z: 4 }], dig({ mode: "wall", room: { enabled: true, value: 0 } }));
    expect(l.cells.solid[cellIndex(l, 4, 4)]).toBe(1);
    expect(l.cells.roomId[cellIndex(l, 4, 4)]).toBe(0);
  });
  it("floor brush only touches open cells", () => {
    const l = createLevel("L", 10, 10);
    applyBrush(l, [{ x: 1, z: 1 }], dig());
    applyBrush(l, [{ x: 1, z: 1 }, { x: 2, z: 2 }], dig({ mode: "floor", floorH: { enabled: true, value: 2 }, ceilH: { enabled: true, value: -1 } }));
    expect(l.cells.floorH[cellIndex(l, 1, 1)]).toBe(2);
    expect(l.cells.ceilH[cellIndex(l, 1, 1)]).toBe(-1);
    expect(l.cells.floorH[cellIndex(l, 2, 2)]).toBe(0);
  });
  it("ignores out-of-bounds cells and returns null when nothing changes", () => {
    const l = createLevel("L", 4, 4);
    expect(applyBrush(l, [{ x: -1, z: 0 }, { x: 9, z: 9 }], dig())).toBeNull();
    expect(applyBrush(l, [{ x: 0, z: 0 }], dig({ mode: "wall" }))).toBeNull();
  });
  it("writes floor and ceiling rotation only when enabled and only on open cells", () => {
    const l = createLevel("L", 10, 10);
    applyBrush(l, [{ x: 4, z: 4 }], dig({ floorRot: { enabled: true, value: 1 } }));
    const i = cellIndex(l, 4, 4);
    expect([l.cells.floorRot[i], l.cells.ceilRot[i]]).toEqual([1, 0]);
    applyBrush(l, [{ x: 4, z: 4 }], dig({ ceilRot: { enabled: true, value: 3 } }));
    expect([l.cells.floorRot[i], l.cells.ceilRot[i]]).toEqual([1, 3]);
    // a floor brush skips solid cells
    applyBrush(l, [{ x: 4, z: 4 }, { x: 0, z: 0 }], dig({ mode: "floor", floorRot: { enabled: true, value: 2 } }));
    expect(l.cells.floorRot[i]).toBe(2);
    expect(l.cells.floorRot[cellIndex(l, 0, 0)]).toBe(0);
    // a wall brush never writes floor/ceiling rotation
    applyBrush(l, [{ x: 7, z: 7 }], dig({ mode: "wall", floorRot: { enabled: true, value: 1 }, ceilRot: { enabled: true, value: 1 } }));
    expect([l.cells.floorRot[cellIndex(l, 7, 7)], l.cells.ceilRot[cellIndex(l, 7, 7)]]).toEqual([0, 0]);
  });
  it("wall mode writes wallRot on the cells it fills", () => {
    const l = createLevel("L", 6, 6);
    applyBrush(l, [{ x: 2, z: 2 }], dig({ mode: "wall", wallRot: { enabled: true, value: 1 } }));
    expect(l.cells.wallRot[cellIndex(l, 2, 2)]).toBe(1);
  });
  it("dig turns the bordering walls, also when only the wall rotation is enabled", () => {
    const l = createLevel("L", 7, 7);
    const wallTileBefore = Array.from(l.cells.wallTile);
    applyBrush(l, [{ x: 3, z: 3 }], dig({ wallRot: { enabled: true, value: 2 } }));
    for (const [x, z] of [[2, 3], [4, 3], [3, 2], [3, 4]]) expect(l.cells.wallRot[cellIndex(l, x, z)]).toBe(2);
    expect(l.cells.wallRot[cellIndex(l, 3, 3)]).toBe(0); // the opened cell itself
    expect(l.cells.wallRot[cellIndex(l, 2, 2)]).toBe(0); // diagonal
    expect(Array.from(l.cells.wallTile)).toEqual(wallTileBefore);
    // with both enabled, both are written
    const tiles: string[][] = [];
    applyBrush(l, [{ x: 3, z: 3 }], dig({ wallTile: { enabled: true, value: ["moss"] }, wallRot: { enabled: true, value: 1 } }), tiles);
    expect(l.cells.wallTile[cellIndex(l, 2, 3)]).toBe(1);
    expect(l.cells.wallRot[cellIndex(l, 2, 3)]).toBe(1);
  });
  it("'random' rotation depends only on the cell and the seed", () => {
    const cells = rectCells({ x: 1, z: 1 }, { x: 8, z: 8 });
    const brush = dig({ floorRot: { enabled: true, value: "random" }, ceilRot: { enabled: true, value: "random" }, wallRot: { enabled: true, value: "random" } });
    const paint = (seed: number, passes = 1) => {
      const l = createLevel("L", 10, 10);
      for (let n = 0; n < passes; n++) applyBrush(l, cells, brush, [], seed);
      return l;
    };
    const once = paint(42);
    expect(new Set(once.cells.floorRot).size).toBeGreaterThan(1);
    // a second pass with the same seed changes nothing
    const l = paint(42);
    expect(applyBrush(l, cells, brush, [], 42)).toBeNull();
    expect(snapshot(paint(42, 2))).toEqual(snapshot(once));
    expect(Array.from(paint(43).cells.floorRot)).not.toEqual(Array.from(once.cells.floorRot));
  });
});

describe("undo / redo", () => {
  it("a merged stroke undoes to exact original bytes and redoes exactly", () => {
    const l = createLevel("L", 12, 12);
    const original = snapshot(l);
    let stroke = null;
    for (const c of lineCells({ x: 1, z: 1 }, { x: 9, z: 6 }))
      stroke = mergeCellPatches(stroke, applyBrush(l, brushFootprint(c.x, c.z, 2, "square"), dig({ room: { enabled: true, value: 1 } })));
    // overlapping second pass in the same stroke
    stroke = mergeCellPatches(stroke, applyBrush(l, brushFootprint(5, 4, 3, "square"), dig({ mode: "floor", floorH: { enabled: true, value: 3 } })));
    const edited = snapshot(l);
    expect(edited).not.toEqual(original);
    applyCellPatch(l, stroke!, "undo");
    expect(snapshot(l)).toEqual(original);
    applyCellPatch(l, stroke!, "redo");
    expect(snapshot(l)).toEqual(edited);
  });
  it("a rotation-only stroke undoes and redoes", () => {
    const l = createLevel("L", 8, 8);
    applyBrush(l, rectCells({ x: 1, z: 1 }, { x: 5, z: 5 }), dig());
    const original = snapshot(l);
    const p = applyBrush(l, rectCells({ x: 2, z: 2 }, { x: 4, z: 4 }), dig({ mode: "floor", floorRot: { enabled: true, value: 1 }, ceilRot: { enabled: true, value: 2 } }));
    expect(p).not.toBeNull();
    const edited = snapshot(l);
    expect(l.cells.floorRot[cellIndex(l, 3, 3)]).toBe(1);
    applyCellPatch(l, p!, "undo");
    expect(snapshot(l)).toEqual(original);
    applyCellPatch(l, p!, "redo");
    expect(snapshot(l)).toEqual(edited);
  });
  it("History applies object snapshots both ways", () => {
    const l = createLevel("L", 4, 4);
    const h = new History();
    const before = structuredClone(l.objects);
    l.objects.push({ id: "o1", kind: "monster", x: 1, z: 1, props: {} });
    h.push({ label: "add", levelId: l.id, objects: { before, after: structuredClone(l.objects) } });
    applyPatch(l, h.undo()!, "undo");
    expect(l.objects).toHaveLength(0);
    applyPatch(l, h.redo()!, "redo");
    expect(l.objects[0].id).toBe("o1");
  });
});

describe("selection helpers", () => {
  it("rect, flood and polygon", () => {
    expect(rectCells({ x: 2, z: 2 }, { x: 0, z: 1 })).toHaveLength(6);
    const l = createLevel("L", 10, 10);
    applyBrush(l, rectCells({ x: 1, z: 1 }, { x: 3, z: 3 }), dig({ room: { enabled: true, value: 1 } }));
    applyBrush(l, rectCells({ x: 5, z: 1 }, { x: 6, z: 2 }), dig({ room: { enabled: true, value: 2 } }));
    expect(floodCells(l, { x: 2, z: 2 })).toHaveLength(9);
    const tri = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }];
    expect(pointInPolygon(2, 2, tri)).toBe(true);
    expect(pointInPolygon(8, 8, tri)).toBe(false);
  });
});

describe("cut / copy / paste", () => {
  it("round-trips a lasso-shaped region with objects and internal links", () => {
    const l = createLevel("L", 20, 20);
    applyBrush(l, rectCells({ x: 1, z: 1 }, { x: 4, z: 3 }), dig({ room: { enabled: true, value: 5 }, floorH: { enabled: true, value: 1 } }));
    l.objects.push(
      { id: "a", kind: "trap", trapType: "pressurePlate", x: 2, z: 2, props: {} },
      { id: "b", kind: "trap", trapType: "darts", x: 3, z: 2, props: {} },
      { id: "c", kind: "monster", x: 15, z: 15, props: {} },
      { id: "p", kind: "playerStart", x: 1, z: 1, props: {} },
    );
    l.links.push({ id: "l1", from: "a", to: "b", action: "activate" }, { id: "l2", from: "a", to: "c", action: "activate" });
    // L-shaped selection
    const sel = [...rectCells({ x: 1, z: 1 }, { x: 4, z: 1 }), ...rectCells({ x: 1, z: 2 }, { x: 3, z: 3 })];
    const clip = extractRegion(l, sel)!;
    expect(clip.width).toBe(4);
    expect(clip.height).toBe(3);
    expect(clip.objects.map((o) => o.id).sort()).toEqual(["a", "b", "p"]);
    expect(clip.links).toHaveLength(1);

    const res = pasteRegion(l, clip, 10, 10);
    expect(res.cells).not.toBeNull();
    for (const c of clipCells(clip, 10, 10)) {
      const src = cellIndex(l, c.x - 9, c.z - 9);
      const dst = cellIndex(l, c.x, c.z);
      for (const k of LAYER_KEYS) expect(l.cells[k][dst]).toBe(l.cells[k][src]);
    }
    // the masked-out corner (x=4,z=3 relative) stays solid
    expect(l.cells.solid[cellIndex(l, 13, 12)]).toBe(1);
    // playerStart is never duplicated; ids are fresh; links remapped
    expect(res.objects.map((o) => o.kind).sort()).toEqual(["trap", "trap"]);
    expect(res.objects.every((o) => !["a", "b"].includes(o.id))).toBe(true);
    const ids = new Set(res.objects.map((o) => o.id));
    expect(res.links).toHaveLength(1);
    expect(ids.has(res.links[0].from) && ids.has(res.links[0].to)).toBe(true);
    expect(res.objects.find((o) => o.trapType === "pressurePlate")).toMatchObject({ x: 11, z: 11 });
  });
  it("rotations travel with a paste", () => {
    const l = createLevel("L", 12, 12);
    applyBrush(l, rectCells({ x: 1, z: 1 }, { x: 2, z: 2 }), dig({ floorRot: { enabled: true, value: 1 }, ceilRot: { enabled: true, value: 3 } }));
    applyBrush(l, [{ x: 3, z: 1 }], dig({ mode: "wall", wallRot: { enabled: true, value: 2 } }));
    const clip = extractRegion(l, rectCells({ x: 1, z: 1 }, { x: 3, z: 2 }))!;
    pasteRegion(l, clip, 7, 7);
    expect(l.cells.floorRot[cellIndex(l, 7, 7)]).toBe(1);
    expect(l.cells.ceilRot[cellIndex(l, 8, 8)]).toBe(3);
    expect(l.cells.wallRot[cellIndex(l, 9, 7)]).toBe(2);
  });
  it("fillSolid resets cells", () => {
    const l = createLevel("L", 5, 5);
    applyBrush(l, [{ x: 2, z: 2 }], dig({ room: { enabled: true, value: 1 } }));
    fillSolid(l, [{ x: 2, z: 2 }]);
    expect(l.cells.solid[cellIndex(l, 2, 2)]).toBe(1);
    expect(l.cells.roomId[cellIndex(l, 2, 2)]).toBe(0);
  });
});

describe("serialization", () => {
  it("round-trips a project including signed heights", () => {
    const p = createProject();
    const l = p.levels[0];
    applyBrush(l, [{ x: 3, z: 3 }], dig({ floorH: { enabled: true, value: -4 }, ceilH: { enabled: true, value: 2 }, room: { enabled: true, value: 9 } }));
    l.objects.push({ id: "x", kind: "stairs", x: 3, z: 3, props: { direction: "down", destination: null } });
    const back = projectFromJson(projectToJson(p));
    expect(back.levels[0].cells.floorH[cellIndex(l, 3, 3)]).toBe(-4);
    expect(back.levels[0].cells.ceilH[cellIndex(l, 3, 3)]).toBe(2);
    expect(back.levels[0].cells.floorH).toBeInstanceOf(Int8Array);
    for (const k of LAYER_KEYS) expect(Array.from(back.levels[0].cells[k])).toEqual(Array.from(l.cells[k]));
    expect(back.levels[0].objects).toEqual(l.objects);
    expect(back.brushes).toEqual(p.brushes);
  });

  it("round-trips rotation layers and brush rotations; older files load zeros and disabled toggles", () => {
    const p = createProject();
    const l = p.levels[0];
    applyBrush(l, [{ x: 3, z: 3 }], dig({ floorRot: { enabled: true, value: 1 }, ceilRot: { enabled: true, value: 2 }, wallRot: { enabled: true, value: 3 } }));
    p.brushes = [dig({ floorRot: { enabled: true, value: "random" }, wallRot: { enabled: true, value: 2 } })];
    const back = projectFromJson(projectToJson(p));
    for (const k of ["floorRot", "wallRot", "ceilRot"] as const) expect(Array.from(back.levels[0].cells[k])).toEqual(Array.from(l.cells[k]));
    expect(back.levels[0].cells.wallRot[cellIndex(l, 2, 3)]).toBe(3);
    expect(back.brushes).toEqual(p.brushes);

    // a project saved before the layers existed
    const json = JSON.parse(projectToJson(p));
    json.version = 12;
    for (const k of ["floorRot", "wallRot", "ceilRot"]) delete json.levels[0].cells[k];
    for (const b of json.brushes) for (const k of ["floorRot", "wallRot", "ceilRot"]) delete b[k];
    const old = projectFromJson(JSON.stringify(json));
    for (const k of ["floorRot", "wallRot", "ceilRot"] as const) expect(old.levels[0].cells[k].every((v) => v === 0)).toBe(true);
    expect(old.brushes[0].floorRot).toEqual({ enabled: false, value: 0 });
    expect(old.brushes[0].wallRot).toEqual({ enabled: false, value: 0 });
  });

  it("masks out-of-range rotation bytes and coerces bad brush rotations", () => {
    const p = createProject();
    const json = JSON.parse(projectToJson(p));
    const l = p.levels[0];
    const bytes = new Uint8Array(l.width * l.height);
    bytes[0] = 7;
    bytes[1] = 255;
    json.levels[0].cells.floorRot = btoa(String.fromCharCode(...bytes));
    json.brushes = [{ ...defaultBrush(), floorRot: { enabled: true, value: 9 }, ceilRot: "junk", wallRot: { enabled: true, value: "random" } }];
    const back = projectFromJson(JSON.stringify(json));
    expect(Array.from(back.levels[0].cells.floorRot.slice(0, 3))).toEqual([3, 3, 0]);
    expect(back.brushes[0].floorRot).toEqual({ enabled: true, value: 0 });
    expect(back.brushes[0].ceilRot).toEqual({ enabled: false, value: 0 });
    expect(back.brushes[0].wallRot).toEqual({ enabled: true, value: "random" });
  });

  it("monsters saved before monster AI load as static; chosen behaviours are kept", () => {
    const p = createProject();
    p.levels[0].objects.push(
      { id: "old", kind: "monster", x: 1, z: 1, props: { type: "goblin" } },
      { id: "new", kind: "monster", x: 2, z: 1, props: { type: "goblin", behaviour: "chase" } },
    );
    const back = projectFromJson(projectToJson(p));
    expect(back.levels[0].objects.map((o) => o.props.behaviour)).toEqual(["static", "chase"]);
  });

  it("a monster saved with one Acts every attacks as often as it moves; its own Attacks every is kept", () => {
    const p = createProject();
    const mon = (id: string, x: number, props: Record<string, unknown>) => ({ id, kind: "monster" as const, x, z: 1, props: { type: "goblin", behaviour: "chase", ...props } });
    p.levels[0].objects.push(mon("slow", 1, { speed: 3 }), mon("set", 2, { speed: 3, attackEvery: 1 }), mon("plain", 3, { speed: 1 }));
    const back = projectFromJson(projectToJson(p));
    expect(back.levels[0].objects.map((o) => [o.props.speed, o.props.attackEvery])).toEqual([[3, 3], [3, 1], [1, undefined]]);
  });

  it("upgrades v1 single-texture tables and brushes to layer stacks", () => {
    const p = createProject();
    const json = JSON.parse(projectToJson(p));
    json.version = 1;
    delete json.gameplay;
    json.tiles = ["tiles/light0/flagstones"];
    json.brushes = [{ ...defaultBrush(), floorTile: { enabled: true, value: "tiles/light0/flagstones" }, wallTile: { enabled: true, value: "" } }];
    const back = projectFromJson(JSON.stringify(json));
    expect(back.tiles).toEqual([["tiles/light0/flagstones"]]);
    expect(back.brushes[0].floorTile.value).toEqual(["tiles/light0/flagstones"]);
    expect(back.brushes[0].wallTile.value).toEqual([]);
    expect(back.brushes[0].ceilTile.value).toEqual([]);
    expect(back.graphics).toEqual({ fogNear: 1, fogFar: 7, cameraPitch: 12, lookControls: true, lookUpLimit: 45, lookDownLimit: 60, wallLightOffset: 0.5, cameraMotion: "linear", cameraMoveMs: 130, cameraTurnMs: 130, cameraOffsetX: 0, cameraOffsetY: 0, cameraOffsetZ: 0, drawTops: true, bumpAmount: 1, cornerShading: 0, mipmaps: false }); // older files get the defaults
    expect(back.gameplay).toEqual({ realtime: true, tickMs: 250, clickRange: 3 });
  });

  it("camera offset: an old project loads zeros, set offsets round-trip", () => {
    const old = JSON.parse(projectToJson(createProject()));
    delete old.graphics.cameraOffsetX; delete old.graphics.cameraOffsetY; delete old.graphics.cameraOffsetZ;
    const g = projectFromJson(JSON.stringify(old)).graphics;
    expect([g.cameraOffsetX, g.cameraOffsetY, g.cameraOffsetZ]).toEqual([0, 0, 0]);
    const p = createProject();
    p.graphics = { ...p.graphics, cameraOffsetX: 0.2, cameraOffsetY: 0.3, cameraOffsetZ: -0.4 };
    const back = projectFromJson(projectToJson(p)).graphics;
    expect([back.cameraOffsetX, back.cameraOffsetY, back.cameraOffsetZ]).toEqual([0.2, 0.3, -0.4]);
  });

  it("round-trips the item catalogue; v2 files load with the atlas catalogue; bad values are clamped", () => {
    const p = createProject();
    p.items = [{ id: "i1", name: "Cup", sprite: "cup", kind: "treasure", valueTier: 2, slots: 2, value: 40, notes: "n" }];
    expect(projectFromJson(projectToJson(p)).items).toEqual(p.items);

    const json = JSON.parse(projectToJson(p));
    json.version = 2;
    delete json.items;
    // Pre-v5 files get the item-atlas catalogue (migrateToAtlasItems).
    expect(projectFromJson(JSON.stringify(json)).items).toEqual(createProject().items);

    json.version = 5;
    json.items = [{ id: "x", name: "Bad", kind: "weird", valueTier: 9, slots: 0, value: "lots" }, { name: "NoId", slots: 99, valueTier: -3 }];
    const [a, b] = projectFromJson(JSON.stringify(json)).items;
    expect(a).toEqual({ id: "x", name: "Bad", sprite: "", kind: "treasure", valueTier: 5, slots: 1 });
    expect(b.id).toMatch(/^item_/);
    expect([b.slots, b.valueTier]).toEqual([4, 0]);
  });

  it("round-trips gameplay settings", () => {
    const p = createProject();
    p.gameplay = { realtime: false, tickMs: 400 };
    expect(projectFromJson(projectToJson(p)).gameplay).toEqual({ realtime: false, tickMs: 400, clickRange: 3 });
    p.gameplay = { mode: "realtime", realtime: true, tickMs: 300 };
    expect(projectFromJson(projectToJson(p)).gameplay).toEqual({ mode: "realtime", realtime: true, tickMs: 300, clickRange: 3 });
    p.gameplay = { realtime: true, tickMs: 250, clickRange: 5 };
    expect(projectFromJson(projectToJson(p)).gameplay.clickRange).toBe(5);
    p.gameplay = { realtime: true, tickMs: 250, clickRange: 99 };
    expect(projectFromJson(projectToJson(p)).gameplay.clickRange).toBe(12);
  });

  it("fills and clamps the click range", () => {
    expect(DEFAULT_GAMEPLAY.clickRange).toBe(3);
    expect(gameplayWithDefaults(undefined).clickRange).toBe(3);
    expect(gameplayWithDefaults({ realtime: true, tickMs: 250 }).clickRange).toBe(3);
    expect(gameplayWithDefaults({ realtime: true, tickMs: 250, clickRange: 7 }).clickRange).toBe(7);
    expect(clampClickRange(0)).toBe(1);
    expect(clampClickRange(99)).toBe(12);
    expect(clampClickRange(NaN)).toBe(3);
    expect(clampClickRange(2.6)).toBe(3);
  });

  it("clamps the bump amount to 0..2 in steps of 0.01 (bad input → 1)", () => {
    for (const v of [undefined, null, "1.5", NaN, Infinity, -Infinity]) expect(clampBumpAmount(v)).toBe(1);
    expect(clampBumpAmount(-1)).toBe(0);
    expect(clampBumpAmount(5)).toBe(2);
    expect(clampBumpAmount(0.456)).toBe(0.46);
    expect(clampBumpAmount(0)).toBe(0);
    expect(clampBumpAmount(1.5)).toBe(1.5);
  });

  it("clamps the corner shading to 0..1 in steps of 0.01 (bad input → 0)", () => {
    for (const v of [undefined, null, "0.5", NaN, Infinity]) expect(clampCornerShading(v)).toBe(0);
    expect(clampCornerShading(-1)).toBe(0);
    expect(clampCornerShading(0.333)).toBe(0.33);
    expect(clampCornerShading(2)).toBe(1);
  });

  describe("floating number settings", () => {
    it("absent settings load as on with the default colours, and nothing is written for them", () => {
      expect(DEFAULT_FLOATING_COLOURS).toEqual({ damage: "#ff5555", heal: "#55ff55", neutral: "#aaaaaa" });
      expect(floatingColoursOf(undefined)).toEqual(DEFAULT_FLOATING_COLOURS);
      const g = gameplayWithDefaults({ realtime: true, tickMs: 250 });
      expect(g).toEqual({ realtime: true, tickMs: 250, clickRange: 3 });
      expect(Object.keys(createProject().gameplay).filter((k) => k.startsWith("floating"))).toEqual([]);
    });

    it("keeps floatingNumbers only when it is exactly false; true and junk read as on and are dropped", () => {
      expect(gameplayWithDefaults({ realtime: true, tickMs: 250, floatingNumbers: false }).floatingNumbers).toBe(false);
      for (const v of [true, 0, "false", null, undefined, {}]) {
        expect(Object.prototype.hasOwnProperty.call(gameplayWithDefaults({ realtime: true, tickMs: 250, floatingNumbers: v as never }), "floatingNumbers")).toBe(false);
      }
    });

    it("keeps valid colours (lowercased, #rgb widened) and drops invalid ones back to their default", () => {
      const g = gameplayWithDefaults({ realtime: true, tickMs: 250, floatingDamageColour: "#FF0000", floatingHealColour: "#0f0", floatingNeutralColour: "grey" });
      expect(g.floatingDamageColour).toBe("#ff0000");
      expect(g.floatingHealColour).toBe("#00ff00");
      expect(Object.prototype.hasOwnProperty.call(g, "floatingNeutralColour")).toBe(false);
      expect(floatingColoursOf(g)).toEqual({ damage: "#ff0000", heal: "#00ff00", neutral: "#aaaaaa" });
      expect(normaliseFloatingSettings({ floatingDamageColour: 5 as never, floatingHealColour: "#12345" })).toEqual({});
      expect(normaliseFloatingSettings(undefined)).toEqual({});
    });

    it("leaves every other gameplay field alone, unknown ones too", () => {
      const g = gameplayWithDefaults({ mode: "turnBased", realtime: false, tickMs: 400, clickRange: 5, floatingNumbers: false, extra: 1 } as never);
      expect(g).toMatchObject({ mode: "turnBased", realtime: false, tickMs: 400, clickRange: 5, floatingNumbers: false, extra: 1 });
    });

    it("round-trips through the project file: false and custom colours stick, defaults stay unwritten", () => {
      const p = createProject();
      p.gameplay = { ...p.gameplay, floatingNumbers: false, floatingDamageColour: "#112233" };
      const back = projectFromJson(projectToJson(p)).gameplay;
      expect(back.floatingNumbers).toBe(false);
      expect(back.floatingDamageColour).toBe("#112233");
      expect(Object.prototype.hasOwnProperty.call(back, "floatingHealColour")).toBe(false);
      const plain = JSON.parse(projectToJson(createProject()));
      expect(JSON.stringify(plain.gameplay)).not.toMatch(/floating/);
    });

    it("an old file with no floating fields loads with the numbers on and the default colours; bad values are cleaned", () => {
      const json = JSON.parse(projectToJson(createProject()));
      json.gameplay = { realtime: true, tickMs: 250 };
      const old = projectFromJson(JSON.stringify(json)).gameplay;
      expect(old.floatingNumbers).toBeUndefined();
      expect(floatingColoursOf(old)).toEqual(DEFAULT_FLOATING_COLOURS);
      json.gameplay = { realtime: true, tickMs: 250, floatingNumbers: "no", floatingHealColour: "<script>" };
      const bad = projectFromJson(JSON.stringify(json)).gameplay;
      expect(bad.floatingNumbers).toBeUndefined();
      expect(bad.floatingHealColour).toBeUndefined();
    });
  });

  it("derives the play mode: new projects are auto; old saves map realtime on → auto, off → turn-based", () => {
    expect(effectiveMode(createProject().gameplay)).toBe("auto");
    const json = JSON.parse(projectToJson(createProject()));
    json.gameplay = { realtime: true, tickMs: 250 };
    const on = projectFromJson(JSON.stringify(json)).gameplay;
    expect(on.mode).toBeUndefined();
    expect(effectiveMode(on)).toBe("auto");
    json.gameplay = { realtime: false, tickMs: 250 };
    expect(effectiveMode(projectFromJson(JSON.stringify(json)).gameplay)).toBe("turnBased");
    delete json.gameplay;
    expect(effectiveMode(projectFromJson(JSON.stringify(json)).gameplay)).toBe("auto");
    // An explicit mode wins over the legacy flag.
    expect(effectiveMode({ mode: "turnBased", realtime: true })).toBe("turnBased");
  });
});

describe("brush textures", () => {
  it("dig brushes texture the floor/ceiling they open and the walls around them", () => {
    const l = createLevel("L", 6, 6);
    const tiles: string[][] = [];
    const brush = dig({
      floorTile: { enabled: true, value: ["tiles/light0/flagstones"] },
      wallTile: { enabled: true, value: ["tiles/light0/brick_wall_stone"] },
    });
    applyBrush(l, [{ x: 2, z: 2 }], brush, tiles);
    expect(tiles).toEqual([["tiles/light0/flagstones"], ["tiles/light0/brick_wall_stone"]]);
    const at = (x: number, z: number) => cellIndex(l, x, z);
    expect(l.cells.floorTile[at(2, 2)]).toBe(1);
    expect(l.cells.ceilTile[at(2, 2)]).toBe(0); // ceiling toggle off
    for (const [x, z] of [[1, 2], [3, 2], [2, 1], [2, 3]]) expect(l.cells.wallTile[at(x, z)]).toBe(2);
    expect(l.cells.wallTile[at(1, 1)]).toBe(0); // diagonals have no visible face
  });

  it("an empty texture name resets cells to the level default, and undo restores it", () => {
    const l = createLevel("L", 4, 4);
    const tiles = [["a"]];
    l.cells.wallTile[cellIndex(l, 1, 1)] = 1;
    const p = applyBrush(l, [{ x: 1, z: 1 }], dig({ mode: "wall", wallTile: { enabled: true, value: [] } }), tiles)!;
    expect(l.cells.wallTile[cellIndex(l, 1, 1)]).toBe(0);
    applyCellPatch(l, p, "undo");
    expect(l.cells.wallTile[cellIndex(l, 1, 1)]).toBe(1);
  });

  it("layer stacks are stored once per distinct order and capped at the overlay limit", () => {
    const tiles: string[][] = [];
    expect(tileIndex(tiles, ["a", "moss"])).toBe(1);
    expect(tileIndex(tiles, ["a", "moss"])).toBe(1);
    expect(tileIndex(tiles, ["moss", "a"])).toBe(2);
    expect(tileIndex(tiles, ["a", "b", "c", "d", "e"])).toBe(3);
    expect(tiles[2]).toEqual(["a", "b", "c", "d"]);
    expect(tileIndex(tiles, [])).toBe(0);
  });
});

describe("starting water", () => {
  const at = [{ x: 1, z: 1 }];
  const paint = (l: Level, over: Partial<Brush>) => applyBrush(l, at, dig(over));

  it("dig and floor brushes write it on open cells, unticked leaves it alone, and it undoes", () => {
    const l = createLevel("L", 4, 4), i = cellIndex(l, 1, 1);
    paint(l, { mode: "floor", water: { enabled: true, value: 7 } });
    expect(l.cells.water[i]).toBe(0); // still rock
    const patch = paint(l, { water: { enabled: true, value: 14 } })!;
    expect(l.cells.water[i]).toBe(14);
    paint(l, { mode: "floor", floorH: { enabled: true, value: -2 } });
    expect(l.cells.water[i]).toBe(14);
    applyCellPatch(l, patch, "undo");
    expect(l.cells.water[i]).toBe(0);
  });

  it("filling with rock takes it away, and a depth is kept to a whole number a cell can hold", () => {
    const l = createLevel("L", 4, 4), i = cellIndex(l, 1, 1);
    paint(l, { water: { enabled: true, value: 9999 } });
    expect(l.cells.water[i]).toBe(252);
    paint(l, { mode: "wall" });
    expect(l.cells.water[i]).toBe(0);
    paint(l, { water: { enabled: true, value: 5 } });
    fillSolid(l, at);
    expect(l.cells.water[i]).toBe(0);
  });
});

describe("rock top height", () => {
  const at = [{ x: 1, z: 1 }];
  it("only wall brushes write it; digging and filling take it away; undo brings it back", () => {
    const l = createLevel("L", 4, 4);
    const i = cellIndex(l, 1, 1);
    applyBrush(l, at, dig({ mode: "floor", topH: { enabled: true, value: -4 } }));
    expect(topHeightAt(l, i)).toBeNull();
    applyBrush(l, at, dig({ mode: "wall", topH: { enabled: true, value: -4 } }));
    expect(topHeightAt(l, i)).toBe(-4);
    applyBrush(l, at, dig({ mode: "wall" })); // unticked: left alone
    expect(topHeightAt(l, i)).toBe(-4);
    const patch = applyBrush(l, at, dig({ topH: { enabled: true, value: -4 } }))!;
    expect(l.cells.topH[i]).toBe(0);
    applyPatch(l, { label: "dig", levelId: l.id, cells: patch }, "undo");
    expect(topHeightAt(l, i)).toBe(-4);
    applyBrush(l, at, dig({ mode: "wall", topH: { enabled: true, value: null } }));
    expect(topHeightAt(l, i)).toBeNull();
  });

  it("goes through a project file; an older one loads automatic, with the brush off", () => {
    const p = createProject();
    p.levels[0].cells.topH[0] = 128 - 4;
    p.brushes[0] = { ...p.brushes[0], topH: { enabled: true, value: null } };
    const json = projectToJson(p);
    const back = projectFromJson(json);
    expect(back.levels[0].cells.topH[0]).toBe(124);
    expect(back.brushes[0].topH).toEqual({ enabled: true, value: null });
    const old = JSON.parse(json);
    for (const l of old.levels) delete l.cells.topH;
    for (const b of old.brushes) delete b.topH;
    const loaded = projectFromJson(JSON.stringify(old));
    expect(loaded.levels[0].cells.topH.every((v) => v === 0)).toBe(true);
    expect(loaded.brushes[0].topH).toEqual({ enabled: false, value: 0 });
  });
});

describe("top textures", () => {
  const area = [{ x: 1, z: 1 }, { x: 2, z: 1 }];
  const topBrush = (mode: Brush["mode"], value: string[] | null = ["moss"]) =>
    dig({ mode, topTile: { enabled: true, value }, topRot: { enabled: true, value: 1 } });

  it("every brush mode writes the top on every touched cell, solid or open", () => {
    for (const mode of ["dig", "wall", "floor"] as const) {
      const l = createLevel("L", 4, 4);
      applyBrush(l, [{ x: 2, z: 1 }], defaultBrush()); // (2, 1) open, (1, 1) solid
      const tiles: string[][] = [];
      applyBrush(l, area, topBrush(mode), tiles);
      for (const c of area) {
        const i = cellIndex(l, c.x, c.z);
        expect(l.cells.topTile[i], `${mode} ${c.x}`).toBe(1);
        expect(l.cells.topRot[i], `${mode} ${c.x}`).toBe(1);
      }
      expect(tiles).toEqual([["moss"]]);
    }
  });

  it("the floor brush leaves a solid cell solid and only sets its top", () => {
    const l = createLevel("L", 4, 4);
    const i = cellIndex(l, 1, 1);
    applyBrush(l, [{ x: 1, z: 1 }], { ...topBrush("floor"), floorH: { enabled: true, value: 3 } }, []);
    expect(l.cells.solid[i]).toBe(1);
    expect(l.cells.floorH[i]).toBe(0);
    expect(l.cells.topTile[i]).toBe(1);
    // Without a top, the floor brush still skips solid cells.
    expect(applyBrush(l, [{ x: 0, z: 0 }], dig({ mode: "floor", floorH: { enabled: true, value: 3 } }))).toBeNull();
  });

  it("writes None (255) and inherit (0)", () => {
    const l = createLevel("L", 4, 4);
    const i = cellIndex(l, 1, 1);
    applyBrush(l, [{ x: 1, z: 1 }], topBrush("wall", null), []);
    expect(l.cells.topTile[i]).toBe(TOP_NONE);
    applyBrush(l, [{ x: 1, z: 1 }], topBrush("wall", []), []);
    expect(l.cells.topTile[i]).toBe(0);
  });

  it("a random top turn is per cell and fixed for one seed", () => {
    const l = createLevel("L", 8, 8);
    const cells = Array.from({ length: 16 }, (_, k) => ({ x: k % 8, z: Math.floor(k / 8) }));
    const brush = dig({ mode: "wall", topRot: { enabled: true, value: "random" } });
    applyBrush(l, cells, brush, [], 7);
    const turns = cells.map((c) => l.cells.topRot[cellIndex(l, c.x, c.z)]);
    expect(new Set(turns).size).toBeGreaterThan(1);
    for (const t of turns) expect(t).toBeLessThan(4);
    applyBrush(l, cells, brush, [], 7);
    expect(cells.map((c) => l.cells.topRot[cellIndex(l, c.x, c.z)])).toEqual(turns);
  });

  it("a disabled top leaves tops alone", () => {
    const l = createLevel("L", 4, 4);
    const i = cellIndex(l, 1, 1);
    l.cells.topTile[i] = 3;
    applyBrush(l, [{ x: 1, z: 1 }], defaultBrush(), []);
    expect(l.cells.topTile[i]).toBe(3);
  });

  it("tileIndex stops at 254 stacks so 255 stays None", () => {
    const tiles = Array.from({ length: 253 }, (_, k) => [`t${k}`]);
    expect(tileIndex(tiles, ["new"])).toBe(254);
    expect(tileIndex(tiles, ["another"])).toBe(0);
    expect(tiles).toHaveLength(254);
    expect(tileIndex(tiles, ["t0"])).toBe(1); // existing stacks are still found
  });

  it("normaliseDefaultTextures keeps a None (null) top but no other null", () => {
    expect(normaliseDefaultTextures({ topTile: null })).toEqual({ topTile: null });
    expect(normaliseDefaultTextures({ topTile: "a", wallTile: null })).toEqual({ topTile: "a" });
    expect(normaliseDefaultTextures({ topTile: "" })).toBeUndefined();
  });
});

describe("legacy painted areas", () => {
  it("get an end node at their far bounding-box corner on load, keeping their cells", () => {
    const p = createProject();
    p.levels[0].objects.push({ id: "g", kind: "trap", trapType: "pit", x: 3, z: 3, props: {}, area: [{ x: 4, z: 3 }, { x: 4, z: 5 }] });
    const o = projectFromJson(projectToJson(p)).levels[0].objects.find((k) => k.id === "g")!;
    expect(o.to).toEqual({ x: 4, z: 5 });
    expect(o.area).toEqual([{ x: 4, z: 3 }, { x: 4, z: 5 }]);
  });
});

describe("atlas catalogue and level depth", () => {
  it.skipIf(noArt)("createProject starts with the item-atlas catalogue", () => {
    expect(createProject().items).toEqual(atlasCatalogue(ITEM_FRAME_NAMES));
    expect(createProject().items).toHaveLength(164);
  });

  it("levelDepth uses a valid override, else the 1-based position, else 1", () => {
    const levels = [{ id: "a" }, { id: "b" }, { id: "c", depth: 7 }, { id: "d", depth: 0 }, { id: "e", depth: 2.5 }];
    expect(levelDepth(levels, "a")).toBe(1);
    expect(levelDepth(levels, "b")).toBe(2);
    expect(levelDepth(levels, "c")).toBe(7);
    expect(levelDepth(levels, "d")).toBe(4);
    expect(levelDepth(levels, "e")).toBe(5);
    expect(levelDepth(levels, "nope")).toBe(1);
  });

  it("createLevel leaves depth absent", () => {
    expect(createLevel("L", 4, 4)).not.toHaveProperty("depth");
  });
});

describe("createProject options", () => {
  it("gives the same project as before without options", () => {
    const p = createProject();
    expect(p.meta).toEqual({ title: "Untitled dungeon", author: "", description: "" });
    expect(p.graphics).toEqual(DEFAULT_GRAPHICS);
    expect(p.gameplay).toEqual(DEFAULT_GAMEPLAY);
    expect(p.levels.map((l) => [l.name, l.width, l.height, l.palette])).toEqual([["Level 1", 64, 64, [...PALETTE]]]);
    expect(p.startLevelId).toBe(p.levels[0].id);
    expect("fluids" in p).toBe(false);
  });
  it("trims the title; a blank one is untitled", () => {
    expect(createProject({ title: "" }).meta.title).toBe("Untitled dungeon");
    expect(createProject({ title: "   " }).meta.title).toBe("Untitled dungeon");
    expect(createProject({ title: " Crypt " }).meta.title).toBe("Crypt");
  });
  it("keeps realtime in step with the mode", () => {
    expect(createProject({ mode: "turnBased" }).gameplay).toMatchObject({ mode: "turnBased", realtime: false });
    expect(createProject({ mode: "realtime" }).gameplay).toMatchObject({ mode: "realtime", realtime: true });
  });
  it("makes Level 1 with the level settings", () => {
    const [l] = createProject({ level: { width: 20, height: 10, palette: ["#000000", "#ff0000"], defaultTextures: { wallTile: "w" } } }).levels;
    expect(l).toMatchObject({ name: "Level 1", width: 20, height: 10, palette: ["#000000", "#ff0000"], defaultTextures: { wallTile: "w" } });
    expect(l.cells.solid).toHaveLength(200);
  });
  it("copies graphics, gameplay and fluids, and shares nothing with the source", () => {
    const src = createProject({ title: "Source" });
    src.graphics.cameraPitch = 30;
    src.gameplay = { ...src.gameplay, mode: "realtime", tickMs: 500, floatingDamageColour: "#123456" };
    src.fluids = structuredClone([...BUILTIN_FLUIDS]);
    const before = structuredClone(src);
    const p = createProject({ copyFrom: src, mode: "turnBased" });
    expect(p.graphics).toEqual(src.graphics);
    expect(p.fluids).toEqual(src.fluids);
    expect(p.gameplay).toMatchObject({ tickMs: 500, floatingDamageColour: "#123456", mode: "turnBased", realtime: false });
    expect(createProject({ copyFrom: src }).gameplay.mode).toBe("realtime");
    expect(p.meta.title).toBe("Untitled dungeon");
    p.graphics.cameraPitch = 1;
    p.gameplay.tickMs = 1;
    p.fluids![0].name = "changed";
    p.fluids![0].bands.length = 0;
    expect(src).toEqual(before);
  });
});

describe("normaliseDefaultTextures", () => {
  it("keeps valid names and drops unknown keys, non-strings, empty and over-long names", () => {
    expect(normaliseDefaultTextures({ wallTile: "a", floorTile: "", ceilTile: 5, extra: "x" })).toEqual({ wallTile: "a" });
    expect(normaliseDefaultTextures({ wallTile: "x".repeat(MAX_TEXTURE_NAME + 1), floorTile: "x".repeat(MAX_TEXTURE_NAME) })).toEqual({ floorTile: "x".repeat(MAX_TEXTURE_NAME) });
  });
  it("returns undefined for empty or invalid input", () => {
    for (const v of [undefined, null, 3, "s", [], {}, { wallTile: "" }, { nope: "a" }]) expect(normaliseDefaultTextures(v)).toBeUndefined();
  });
  it("ignores __proto__ style keys", () => {
    const v = JSON.parse('{"__proto__":{"wallTile":"evil"},"constructor":"x","wallTile":"ok"}');
    const out = normaliseDefaultTextures(v)!;
    expect(out).toEqual({ wallTile: "ok" });
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).wallTile).toBeUndefined();
  });
});

describe("normaliseBackground", () => {
  it("keeps any hex (lowercased), drops the default #000000, junk and non-strings", () => {
    expect(normaliseBackground(PALETTE[1])).toBe(PALETTE[1]);
    expect(normaliseBackground(PALETTE[1].toUpperCase())).toBe(PALETTE[1]);
    expect(normaliseBackground("#123456")).toBe("#123456");
    expect(normaliseBackground("#ABC")).toBe("#aabbcc");
    expect(normaliseBackground("#000000")).toBeUndefined();
    expect(normaliseBackground("#000")).toBeUndefined();
    for (const v of ["red", "", "#12345", 5, null, undefined, {}, ["#000000"]]) expect(normaliseBackground(v)).toBeUndefined();
  });
  it("createLevel starts with the VGA 16 palette (a copy)", () => {
    const l = createLevel("L", 4, 4);
    expect(l.palette).toEqual([...PALETTE]);
    expect(l.palette).not.toBe(PALETTE);
  });
  it("addRoom and ensureRoomId pick room colours from the level palette", () => {
    const l = createLevel("L", 4, 4);
    l.palette = ["#111111", "#222222", "#333333"];
    expect(addRoom(l).color).toBe("#222222");
    expect(ensureRoomId(l, 5)!.color).toBe("#333333");
    delete l.palette;
    expect(addRoom(l).color).toBe(PALETTE[2]);
  });
});
