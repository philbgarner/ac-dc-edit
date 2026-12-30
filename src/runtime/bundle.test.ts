import { describe, expect, it } from "vitest";
import { layeredCue } from "../audio/testing/studioCue";
import { applyBrush, cellIndex, createLevel, createProject, defaultBrush, rectCells } from "../model/ops";
import { exportGame, GAME_EXPORT_VERSION, type GameExport } from "../export/exportGame";
import { levelPalette, PALETTE } from "../palette";
import { normaliseFluids } from "../model/fluids";
import { levelsFromExport, parseGameExport, partySpriteOf, partyStatsOfBundle, removedObjectIds, startLocation } from "./bundle";

/** What the runtime actually receives: the export after a JSON round trip. */
const viaJson = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

function project() {
  const p = createProject();
  const level = p.levels[0];
  applyBrush(level, rectCells({ x: 2, z: 2 }, { x: 6, z: 5 }), { ...defaultBrush(), room: { enabled: true, value: 3 } });
  applyBrush(level, [{ x: 4, z: 3 }], { ...defaultBrush(), mode: "floor", floorH: { enabled: true, value: -2 }, ceilH: { enabled: true, value: 1 } });
  p.tiles = [["tiles/light0/flagstones", "moss"]];
  level.cells.floorTile[3 * level.width + 4] = 1;
  level.objects.push({ id: "pp", kind: "trap", trapType: "pressurePlate", x: 5, z: 4, props: { hidden: true } });
  p.graphics = { fogNear: 2, fogFar: 9, cameraPitch: 20, wallLightOffset: 0.5, cameraMotion: "linear", cameraMoveMs: 130, cameraTurnMs: 130, cameraOffsetX: 0, cameraOffsetY: 0, cameraOffsetZ: 0 };
  return p;
}

describe("game export → runtime levels", () => {
  it("round-trips every level's cells, objects, links, tiles and graphics", async () => {
    const p = project();
    const bundle = parseGameExport(viaJson(await exportGame(p)));
    expect(bundle.version).toBe(GAME_EXPORT_VERSION);
    expect(bundle.tiles).toEqual(p.tiles);
    // An absent drawTops is filled in as on, and an absent bumpAmount as 1, an absent cornerShading as 0 and an absent mipmaps as off; absent look settings as on, 45 and 60.
    expect(bundle.graphics).toEqual({ ...p.graphics, drawTops: true, bumpAmount: 1, cornerShading: 0, mipmaps: false, lookControls: true, lookUpLimit: 45, lookDownLimit: 60 });
    expect(bundle.gameplay).toEqual(p.gameplay);
    expect(bundle.textureRoles.wallTile).toBeTruthy();
    const levels = levelsFromExport(bundle);
    const src = p.levels[0];
    const got = levels.get(src.id)!;
    expect(got.name).toBe(src.name);
    expect([got.width, got.height]).toEqual([src.width, src.height]);
    expect(got.cells).toEqual(src.cells);
    expect(got.cells.floorH).toBeInstanceOf(Int8Array);
    expect(got.objects).toEqual(src.objects);
    expect(got.rooms).toEqual(src.rooms);
  });

  describe("camera offset", () => {
    it("an export without the camera fields loads zeros", async () => {
      const raw = viaJson(await exportGame(project()));
      for (const k of ["cameraOffsetX", "cameraOffsetY", "cameraOffsetZ"] as const) delete raw.graphics[k];
      const g = parseGameExport(raw).graphics;
      expect([g.cameraOffsetX, g.cameraOffsetY, g.cameraOffsetZ]).toEqual([0, 0, 0]);
    });
    it("an export with the fields keeps them", async () => {
      const p = project();
      p.graphics = { ...p.graphics, cameraOffsetX: 0.2, cameraOffsetY: 0.3, cameraOffsetZ: -0.4 };
      const g = parseGameExport(viaJson(await exportGame(p))).graphics;
      expect([g.cameraOffsetX, g.cameraOffsetY, g.cameraOffsetZ]).toEqual([0.2, 0.3, -0.4]);
    });
  });

  describe("cell rotation (v9)", () => {
    const ROT = ["floorRot", "wallRot", "ceilRot"] as const;
    const turned = () => {
      const p = project();
      const l = p.levels[0];
      l.cells.floorRot[cellIndex(l, 3, 3)] = 1;
      l.cells.ceilRot[cellIndex(l, 4, 3)] = 2;
      l.cells.wallRot[cellIndex(l, 1, 3)] = 3;
      return p;
    };
    it("a version 9 export with rotation layers loads them", async () => {
      const p = turned();
      const bundle = parseGameExport(viaJson(await exportGame(p)));
      expect(bundle.version).toBeGreaterThanOrEqual(9);
      const got = levelsFromExport(bundle).get(p.levels[0].id)!;
      for (const k of ROT) expect(Array.from(got.cells[k])).toEqual(Array.from(p.levels[0].cells[k]));
    });
    it("a version 8 export without them loads zeros", async () => {
      const raw = viaJson(await exportGame(turned()));
      raw.version = 8;
      for (const file of raw.levels) for (const k of ROT) delete (file.Roguelike.cells as Partial<Record<string, string>>)[k];
      const got = [...levelsFromExport(parseGameExport(raw)).values()][0];
      for (const k of ROT) expect(got.cells[k].every((v) => v === 0)).toBe(true);
    });
  });

  describe("cell tops (v10)", () => {
    const TOP = ["topTile", "topRot"] as const;
    const topped = () => {
      const p = project();
      const l = p.levels[0];
      l.cells.topTile[cellIndex(l, 0, 0)] = 1;
      l.cells.topTile[cellIndex(l, 1, 0)] = 255;
      l.cells.topRot[cellIndex(l, 0, 0)] = 3;
      p.graphics.drawTops = false;
      return p;
    };
    it("an export carries the top layers, drawTops and no Top role when there is none", async () => {
      const p = topped();
      const bundle = parseGameExport(viaJson(await exportGame(p)));
      expect(bundle.version).toBe(GAME_EXPORT_VERSION);
      expect(bundle.graphics.drawTops).toBe(false);
      expect(bundle.textureRoles).not.toHaveProperty("topTile");
      const got = levelsFromExport(bundle).get(p.levels[0].id)!;
      for (const k of TOP) expect(Array.from(got.cells[k])).toEqual(Array.from(p.levels[0].cells[k]));
    });
    it("a version 9 export without them loads zeros (None) and tops drawn on", async () => {
      const raw = viaJson(await exportGame(topped()));
      raw.version = 9;
      delete (raw.graphics as Partial<typeof raw.graphics>).drawTops;
      for (const file of raw.levels) for (const k of TOP) delete (file.Roguelike.cells as Partial<Record<string, string>>)[k];
      const bundle = parseGameExport(raw);
      expect(bundle.graphics.drawTops).toBe(true);
      const got = [...levelsFromExport(bundle).values()][0];
      for (const k of TOP) expect(got.cells[k].every((v) => v === 0)).toBe(true);
    });
  });

  describe("billboard trap scale (v4 made every default 1)", () => {
    const withTraps = async (version: number) => {
      const p = project();
      p.levels[0].objects.push(
        { id: "t1", kind: "trap", trapType: "darts", x: 3, z: 3, props: { display: "billboard" } },
        { id: "t2", kind: "trap", trapType: "darts", x: 4, z: 3, scale: 1, props: { display: "billboard" } },
        { id: "lv", kind: "trap", trapType: "lever", x: 5, z: 3, facing: 1, props: {} },
      );
      return { ...viaJson(await exportGame(p)), version } as GameExport;
    };
    const scaleOf = (b: GameExport, id: string) => b.levels[0].Roguelike.objects.find((o) => o.id === id)?.scale;

    it("fills in 0.6 on a copy for older bundles, keeping stored scales", async () => {
      const raw = await withTraps(3);
      const before = JSON.stringify(raw);
      const parsed = parseGameExport(raw);
      expect(scaleOf(parsed, "t1")).toBe(0.6);
      expect(scaleOf(parsed, "t2")).toBe(1);
      expect(JSON.stringify(raw)).toBe(before);
      expect(scaleOf(parseGameExport(parsed), "t1")).toBe(0.6); // a second parse changes nothing
    });
    it("a v2 bundle gets both the facing flip and the scale pass", async () => {
      const parsed = parseGameExport(await withTraps(2));
      expect(scaleOf(parsed, "t1")).toBe(0.6);
      expect(parsed.levels[0].Roguelike.objects.find((o) => o.id === "lv")?.facing).toBe(3);
    });
    it("leaves a v4 bundle untouched", async () => {
      expect(scaleOf(parseGameExport(await withTraps(4)), "t1")).toBeUndefined();
    });
  });

  describe("illusory wall blocks movement (v5)", () => {
    const withWalls = async (version: number) => {
      const p = project();
      p.levels[0].objects.push(
        { id: "w1", kind: "trap", trapType: "illusoryWall", x: 3, z: 3, props: {} },
        { id: "w2", kind: "trap", trapType: "illusoryWall", x: 4, z: 3, props: { blocksMovement: true } },
        { id: "t1", kind: "trap", trapType: "darts", x: 5, z: 3, props: { display: "billboard" } },
      );
      return { ...viaJson(await exportGame(p)), version } as GameExport;
    };
    const prop = (b: GameExport, id: string) => b.levels[0].Roguelike.objects.find((o) => o.id === id)?.props.blocksMovement;
    it("pins a missing value to false for v4 and older, keeping explicit ones; v2 also flips and scales", async () => {
      for (const v of [2, 3, 4]) {
        const parsed = parseGameExport(await withWalls(v));
        expect(prop(parsed, "w1")).toBe(false);
        expect(prop(parsed, "w2")).toBe(true);
        expect(prop(parsed, "t1")).toBeUndefined();
      }
      const v2 = parseGameExport(await withWalls(2));
      expect(v2.levels[0].Roguelike.objects.find((o) => o.id === "t1")?.scale).toBe(0.6);
      expect(parseGameExport(await withWalls(4)).levels[0].Roguelike.objects.find((o) => o.id === "t1")?.scale).toBeUndefined();
    });
    it("leaves a v5 export untouched", async () => {
      expect(prop(parseGameExport(await withWalls(5)), "w1")).toBeUndefined();
    });
  });

  describe("illusory wall Starts revealed (v7)", () => {
    const OLD = { hidden: true, display: "wall", rotate: "90", sprite: "moss" };
    const withWalls = async (version: number) => {
      const p = project();
      p.levels[0].objects.push(
        { id: "w1", kind: "trap", trapType: "illusoryWall", x: 3, z: 3, facing: 1, props: { ...OLD } },
        { id: "lv", kind: "trap", trapType: "lever", x: 3, z: 3, facing: 1, props: {} },
        { id: "t1", kind: "trap", trapType: "darts", x: 5, z: 3, props: { display: "billboard", hidden: true } },
      );
      return { ...viaJson(await exportGame(p)), version } as GameExport;
    };
    const obj = (b: GameExport, id: string) => b.levels[0].Roguelike.objects.find((o) => o.id === id)!;
    it("migrates a v6 export: Starts revealed off, Hidden / Display as / Rotate / Sprite gone, other objects only get Magical", async () => {
      const parsed = parseGameExport(await withWalls(6));
      expect(obj(parsed, "w1").props).toEqual({ startsRevealed: false });
      expect(obj(parsed, "t1").props).toEqual({ display: "billboard", hidden: true, magical: false });
      expect(obj(parsed, "t1").scale).toBeUndefined();
    });
    it("a v4 export gets the pin and the reveal; a v2 one also the flip and the scale", async () => {
      expect(obj(parseGameExport(await withWalls(4)), "w1").props).toEqual({ blocksMovement: false, startsRevealed: false });
      const v2 = parseGameExport(await withWalls(2));
      expect(obj(v2, "w1").props).toEqual({ blocksMovement: false, startsRevealed: false });
      expect(obj(v2, "lv").facing).toBe(3);
      expect(obj(v2, "t1").scale).toBe(0.6);
    });
    it("leaves a v7 export untouched", async () => {
      expect(obj(parseGameExport(await withWalls(7)), "w1").props).toEqual(OLD);
    });
  });

  describe("trap Magical setting (v8)", () => {
    const withTraps = async (version: number) => {
      const p = project();
      p.levels[0].objects.push(
        { id: "g", kind: "trap", trapType: "glyph", x: 3, z: 3, props: {} },
        { id: "d", kind: "trap", trapType: "darts", x: 5, z: 3, props: { display: "billboard" } },
        { id: "w", kind: "trap", trapType: "illusoryWall", x: 6, z: 3, props: { hidden: true } },
      );
      return { ...viaJson(await exportGame(p)), version } as GameExport;
    };
    const obj = (b: GameExport, id: string) => b.levels[0].Roguelike.objects.find((o) => o.id === id)!;
    it("migrates a v7 export: type defaults written, illusory walls skipped", async () => {
      const parsed = parseGameExport(await withTraps(7));
      expect(obj(parsed, "g").props.magical).toBe(true);
      expect(obj(parsed, "d").props.magical).toBe(false);
      expect(obj(parsed, "w").props).toEqual({ hidden: true }); // v7 already: no reveal migration
    });
    it("older exports get the whole chain", async () => {
      const v4 = parseGameExport(await withTraps(4));
      expect(obj(v4, "g").props.magical).toBe(true);
      expect(obj(v4, "w").props).toEqual({ blocksMovement: false, startsRevealed: false });
      const v2 = parseGameExport(await withTraps(2));
      expect(obj(v2, "d").props.magical).toBe(false);
      expect(obj(v2, "d").scale).toBe(0.6);
    });
    it("leaves a v8 export untouched", async () => {
      const parsed = parseGameExport(await withTraps(8));
      expect(obj(parsed, "g").props.magical).toBeUndefined();
      expect(parsed.version).toBe(GAME_EXPORT_VERSION);
    });
  });

  describe("wall facing (v2 bundles meant the mounted wall; v3 means the way the object faces)", () => {
    const withWalls = async (version: number) => {
      const p = project();
      p.levels[0].objects.push(
        { id: "lv", kind: "trap", trapType: "lever", x: 3, z: 3, facing: 1, props: {} },
        { id: "bb", kind: "decoration", x: 4, z: 4, facing: 1, props: { type: "crate" } },
      );
      return { ...viaJson(await exportGame(p)), version } as GameExport;
    };
    const facings = (b: GameExport) => b.levels[0].Roguelike.objects.filter((o) => o.id === "lv" || o.id === "bb").map((o) => [o.id, o.facing]);

    it("flips wall objects of a v2 export on read, leaving the input and other objects alone", async () => {
      const raw = await withWalls(2);
      const before = JSON.stringify(raw);
      const parsed = parseGameExport(raw);
      expect(facings(parsed)).toEqual([["lv", 3], ["bb", 1]]);
      expect(parsed.version).toBe(GAME_EXPORT_VERSION);
      expect(JSON.stringify(raw)).toBe(before);
      expect(facings(parseGameExport(parsed))).toEqual([["lv", 3], ["bb", 1]]); // parsing a parsed bundle never flips again
    });

    it("leaves a v3 export untouched", async () => {
      expect(facings(parseGameExport(await withWalls(3)))).toEqual([["lv", 1], ["bb", 1]]);
    });

    it("rejects v1 and versions newer than the runtime", () => {
      expect(() => parseGameExport({ format: "Roguelike-game", version: 1, levels: [{}] })).toThrow(/too old/);
      expect(() => parseGameExport({ format: "Roguelike-game", version: GAME_EXPORT_VERSION + 1, levels: [{}] })).toThrow(/newer/);
    });
  });

  it("exports from before the Gameplay settings default to realtime", async () => {
    const raw = viaJson(await exportGame(project())) as Partial<GameExport>;
    delete raw.gameplay;
    expect(parseGameExport(raw).gameplay).toEqual({ realtime: true, tickMs: 250, clickRange: 3 });
  });

  it("carries the floating number settings; older exports and bad values read as on with the default colours", async () => {
    const p = project();
    p.gameplay = { realtime: true, tickMs: 250, floatingNumbers: false, floatingDamageColour: "#010203" };
    const g = parseGameExport(viaJson(await exportGame(p))).gameplay;
    expect(g).toMatchObject({ floatingNumbers: false, floatingDamageColour: "#010203" });
    const raw = viaJson(await exportGame(project())) as Partial<GameExport>;
    raw.gameplay = { realtime: true, tickMs: 250, floatingNumbers: "off", floatingHealColour: "lime" } as never;
    const clean = parseGameExport(raw).gameplay;
    expect(clean).toEqual({ realtime: true, tickMs: 250, clickRange: 3 });
  });

  it("passes the play mode through; older exports leave it absent", async () => {
    const p = project();
    p.gameplay = { mode: "turnBased", realtime: false, tickMs: 250 };
    expect(parseGameExport(viaJson(await exportGame(p))).gameplay.mode).toBe("turnBased");
    const raw = viaJson(await exportGame(p)) as Partial<GameExport>;
    raw.gameplay = { realtime: false, tickMs: 250 };
    expect(parseGameExport(raw).gameplay.mode).toBeUndefined();
  });

  it("exports the item catalogue; exports without one parse to []", async () => {
    const p = project();
    p.items = [{ id: "i1", name: "Cup", sprite: "", kind: "treasure", valueTier: 2, slots: 1 }];
    const raw = viaJson(await exportGame(p)) as Partial<GameExport>;
    expect(parseGameExport(raw).items).toEqual(p.items);
    delete raw.items;
    expect(parseGameExport(raw).items).toEqual([]);
  });

  it("rejects things that aren't playable exports, including v1", () => {
    expect(() => parseGameExport({ format: "Roguelike-project" })).toThrow(/Not a Roguelike game export/);
    expect(() => parseGameExport({ format: "Roguelike-game", version: 1, levels: [{}] })).toThrow(/re-export/);
    expect(() => parseGameExport({ format: "Roguelike-game", version: 99, levels: [{}] })).toThrow(/newer/);
    expect(() => parseGameExport({ format: "Roguelike-game", version: 2, levels: [] })).toThrow(/no levels/);
  });

  it("starts at the player start, else the start level's first open cell", async () => {
    const p = project();
    const bundle = parseGameExport(viaJson(await exportGame(p)));
    const levels = levelsFromExport(bundle);
    expect(startLocation(bundle, levels)).toEqual({ levelId: p.levels[0].id, x: 2, z: 2, facing: 0 });

    p.levels[0].objects.push({ id: "ps", kind: "playerStart", x: 5, z: 5, facing: 3, props: {} });
    const withStart = parseGameExport(viaJson(await exportGame(p)));
    expect(startLocation(withStart, levelsFromExport(withStart))).toEqual({ levelId: p.levels[0].id, x: 5, z: 5, facing: 3 });
  });

  it("falls back to the map centre when the start level is all rock", async () => {
    const p = createProject();
    p.levels = [createLevel("Rock", 8, 6)];
    p.startLevelId = p.levels[0].id;
    const bundle = parseGameExport(viaJson(await exportGame(p)));
    expect(startLocation(bundle, levelsFromExport(bundle))).toEqual({ levelId: p.levels[0].id, x: 4, z: 3, facing: 0 });
  });
});

describe("level depth", () => {
  it("levelsFromExport uses the exported depth, else the level's position", async () => {
    const p = project();
    const second = createLevel("Second", 8, 8);
    second.depth = 6;
    p.levels.push(second, createLevel("Third", 8, 8));
    const bundle = viaJson(await exportGame(p));
    expect(bundle.levels.map((l) => l.Roguelike.depth)).toEqual([1, 6, 3]);
    const levels = levelsFromExport(bundle);
    expect([...levels.values()].map((l) => l.depth)).toEqual([1, 6, 3]);
    // Older exports have no depth: the position is used; a bad one falls back too.
    for (const l of bundle.levels) delete l.Roguelike.depth;
    bundle.levels[0].Roguelike.depth = "deep" as never;
    expect([...levelsFromExport(bundle).values()].map((l) => l.depth)).toEqual([1, 2, 3]);
  });
});

describe("level default textures in a game export", () => {
  it("carries the field when set and omits it when unset", async () => {
    const p = project();
    const none = viaJson(await exportGame(p));
    expect(none.levels[0].Roguelike).not.toHaveProperty("defaultTextures");
    p.levels[0].defaultTextures = { wallTile: "w" };
    const bundle = parseGameExport(viaJson(await exportGame(p)));
    expect(bundle.levels[0].Roguelike.defaultTextures).toEqual({ wallTile: "w" });
    expect(levelsFromExport(bundle).get(p.levels[0].id)!.defaultTextures).toEqual({ wallTile: "w" });
  });
});

describe("level background in a game export", () => {
  it("writes the field only when set, and fogColor follows it per level", async () => {
    const p = project();
    const none = viaJson(await exportGame(p));
    expect(none.levels[0].Roguelike).not.toHaveProperty("background");
    expect(none.levels[0].rendererOptions.fogColor).toBe("#000000");
    p.levels[0].background = PALETTE[1];
    const bundle = parseGameExport(viaJson(await exportGame(p)));
    expect(bundle.levels[0].Roguelike.background).toBe(PALETTE[1]);
    expect(bundle.levels[0].rendererOptions.fogColor).toBe(PALETTE[1]);
    expect(levelsFromExport(bundle).get(p.levels[0].id)!.background).toBe(PALETTE[1]);
    if (bundle.levels.length > 1) expect(bundle.levels[1].rendererOptions.fogColor).toBe("#000000");
    bundle.levels[0].Roguelike.background = "#123456";
    expect(levelsFromExport(bundle).get(p.levels[0].id)!.background).toBe("#123456");
    bundle.levels[0].Roguelike.background = "nope";
    expect(levelsFromExport(bundle).get(p.levels[0].id)).not.toHaveProperty("background");
  });
});

describe("removed Release hidden monster trap", () => {
  it("levelsFromExport drops it and its links; removedObjectIds lists it", async () => {
    const p = project();
    const level = p.levels[0];
    level.objects.push({ id: "rel", kind: "trap", trapType: "releaseMonster", x: 3, z: 3, props: { monster: "snake" } });
    level.links = [{ id: "k1", from: "pp", to: "rel", action: "activate" }, { id: "k2", from: "rel", to: "pp", action: "enable" }];
    const bundle = parseGameExport(viaJson(await exportGame(p)));
    expect([...removedObjectIds(bundle)]).toEqual(["rel"]);
    const got = levelsFromExport(bundle).get(level.id)!;
    expect(got.objects.map((o) => o.id)).toEqual(["pp"]);
    expect(got.links).toEqual([]);
  });

  it("a flood trap is listed by removedObjectIds and dropped with its links", async () => {
    const p = project();
    const level = p.levels[0];
    level.objects.push({ id: "fl", kind: "trap", trapType: "flood", x: 3, z: 3, area: [{ x: 4, z: 3 }], props: { fluid: "water" } });
    level.links = [{ id: "k1", from: "pp", to: "fl", action: "activate" }];
    const bundle = parseGameExport(viaJson(await exportGame(p)));
    expect([...removedObjectIds(bundle)]).toEqual(["fl"]);
    const got = levelsFromExport(bundle).get(level.id)!;
    expect(got.objects.map((o) => o.id)).toEqual(["pp"]);
    expect(got.links).toEqual([]);
  });

  it("removedObjectIds is empty for a bundle without one", async () => {
    expect(removedObjectIds(parseGameExport(viaJson(await exportGame(project()))))).toEqual(new Set());
  });
});

describe("per-link trigger events", () => {
  it("levelsFromExport migrates old links (the trigger's Event moves onto them) and keeps new ones", async () => {
    const p = project();
    const level = p.levels[0];
    level.objects.push(
      { id: "leaver", kind: "trap", trapType: "pressurePlate", x: 3, z: 3, props: { event: "leave" } },
      { id: "door", kind: "trap", trapType: "door", x: 4, z: 4, props: {} },
    );
    level.links = [
      { id: "k1", from: "leaver", to: "door", action: "close" },
      { id: "k2", from: "pp", to: "door", action: "open", event: "enter" },
      { id: "k3", from: "pp", to: "door", action: "close", event: "leave" },
    ];
    const got = levelsFromExport(parseGameExport(viaJson(await exportGame(p)))).get(level.id)!;
    expect(got.links.map((k) => [k.id, k.event])).toEqual([["k1", "leave"], ["k2", "enter"], ["k3", "leave"]]);
    expect(Object.prototype.hasOwnProperty.call(got.objects.find((o) => o.id === "leaver")!.props, "event")).toBe(false);
  });
});

describe("player start party sprite", () => {
  async function bundleWith(start: Record<string, unknown> | null) {
    const b = viaJson(await exportGame(project()));
    return { ...b, playerStart: start } as unknown;
  }
  const at = { levelId: "L", x: 2, z: 2, facing: 0 };

  it("parseGameExport keeps the fields and normalises them", async () => {
    const b = parseGameExport(await bundleWith({ ...at, sprite: " ascii/064 ", hurtSprite: "", hurtThreshold: "half", deadSprite: 5 }));
    expect(b.playerStart).toEqual({ ...at, sprite: "ascii/064", hurtThreshold: 0.5 });
    expect(parseGameExport(await bundleWith({ ...at, sprite: "a", hurtThreshold: 0 })).playerStart!.hurtThreshold).toBe(0.01);
    expect(parseGameExport(await bundleWith({ ...at, sprite: "a", hurtThreshold: Infinity })).playerStart!.hurtThreshold).toBe(0.5);
  });

  it("keeps a valid death effect (cleaned) and drops a bad one", async () => {
    const good = parseGameExport(await bundleWith({ ...at, sprite: "a", deathEffect: { type: "sink", durationMs: 50 } }));
    expect(good.playerStart!.deathEffect).toEqual({ type: "sink", durationMs: 100, params: { shake: 1 } });
    for (const deathEffect of [{ type: "laser" }, "sink", { type: "none" }, 4]) {
      expect(parseGameExport(await bundleWith({ ...at, sprite: "a", deathEffect })).playerStart).not.toHaveProperty("deathEffect");
    }
  });

  it("cleans the start's damage type: a bad word is slashing, an absent one stays absent", async () => {
    expect(parseGameExport(await bundleWith({ ...at, damageType: "water" })).playerStart!.damageType).toBe("slashing");
    expect(parseGameExport(await bundleWith({ ...at, damageType: " Fire " })).playerStart!.damageType).toBe("fire");
    expect(parseGameExport(await bundleWith(at)).playerStart).not.toHaveProperty("damageType");
  });

  it("cleans the party stats it has (hp, ac, attackBonus, damage); absent ones give the defaults", async () => {
    const b = parseGameExport(await bundleWith({ ...at, hp: 12.4, ac: -50, attackBonus: "x", damage: "2d4+1" }));
    expect(b.playerStart).toEqual({ ...at, hp: 12, ac: -10, attackBonus: 0, damage: "2d4+1" });
    expect(partyStatsOfBundle(b)).toMatchObject({ hp: 12, ac: -10, attackBonus: 0, damage: "2d4+1", dice: { count: 2, sides: 4, modifier: 1 } });
    const bad = parseGameExport(await bundleWith({ ...at, damage: "2d6; alert(1)" }));
    expect(bad.playerStart!.damage).toBe("1d6");
    const old = parseGameExport(await bundleWith({ ...at }));
    expect(partyStatsOfBundle(old)).toMatchObject({ hp: 20, ac: 9, attackBonus: 0, damage: "1d6" });
    expect(partyStatsOfBundle(parseGameExport(await bundleWith(null)))).toMatchObject({ hp: 20, ac: 9 });
  });

  it("an old bundle without them loads unchanged", async () => {
    const b = parseGameExport(await bundleWith({ ...at }));
    expect(b.playerStart).toEqual(at);
    expect(partySpriteOf(b)).toBeNull();
    expect(parseGameExport(await bundleWith(null)).playerStart).toBeNull();
  });

  it("partySpriteOf reads the config (null when the sprite is blank)", async () => {
    const b = parseGameExport(await bundleWith({ ...at, sprite: "hero", hurtSprite: "hero_hurt", hurtThreshold: 0.3 }));
    expect(partySpriteOf(b)).toEqual({ normal: "hero", hurt: "hero_hurt", hurtThreshold: 0.3 });
    expect(partySpriteOf(parseGameExport(await bundleWith({ ...at, hurtSprite: "x" })))).toBeNull();
  });

  it("carries the player start's effect stack (cleaned) to the party sprite", async () => {
    const p = project();
    p.levels[0].objects = p.levels[0].objects.filter((o) => o.kind !== "playerStart");
    p.levels[0].objects.push({ id: "ps", kind: "playerStart", x: 5, z: 5, facing: 0, props: { sprite: "hero", effects: [{ type: "outline", params: { width: 3 } }, { type: "nope" }] } });
    const b = parseGameExport(viaJson(await exportGame(p)));
    expect(b.playerStart!.effects).toEqual([{ id: "fx1", type: "outline", enabled: true, params: { width: 3, colour: "#ffffff" } }]);
    expect(partySpriteOf(b)!.effects).toEqual(b.playerStart!.effects);
    const tampered = parseGameExport(await bundleWith({ ...at, sprite: "hero", effects: [{ type: "glow", params: { radius: 500 } }] }));
    expect(partySpriteOf(tampered)!.effects![0]!.params.radius).toBe(16);
  });
});

describe("level palette in a game export", () => {
  it("is read back, and an older export without it gives VGA 16", async () => {
    const p = project();
    p.levels[0].palette = ["#123456", "#ABCDEF", "#123456"];
    const bundle = parseGameExport(viaJson(await exportGame(p)));
    expect(levelsFromExport(bundle).get(p.levels[0].id)!.palette).toEqual(["#123456", "#abcdef"]);
    delete bundle.levels[0].Roguelike.palette;
    const old = levelsFromExport(bundle).get(p.levels[0].id)!;
    expect(old).not.toHaveProperty("palette");
    expect(levelPalette(old)).toEqual([...PALETTE]);
    bundle.levels[0].Roguelike.palette = "nope" as never;
    expect(levelsFromExport(bundle).get(p.levels[0].id)).not.toHaveProperty("palette");
  });
});

describe("fluids in a game export", () => {
  it("custom types and level looks round trip", async () => {
    const p = project();
    p.fluids = normaliseFluids([{ id: "oil", name: "Oil", flows: false, shadeColour: "#111111", bands: [{ fromLevel: 1, frames: ["a", "b"] }] }]);
    p.levels[0].fluidLooks = { water: { shadeColour: "#00ff00", frameMs: 0 } };
    const bundle = parseGameExport(viaJson(await exportGame(p)));
    expect(bundle.fluids!.map((f) => f.id)).toEqual(["water", "sand", "mud", "acid", "oil"]);
    expect(bundle.fluids![4]).toMatchObject({ name: "Oil", flows: false, shadeColour: "#111111", bands: [{ fromLevel: 1, frames: ["a", "b"] }] });
    expect(levelsFromExport(bundle).get(p.levels[0].id)!.fluidLooks).toEqual({ water: { shadeColour: "#00ff00", frameMs: 0 } });
  });
  it("an older export without them gets the built-ins and no overrides", async () => {
    const raw = viaJson(await exportGame(project()));
    delete raw.fluids;
    delete raw.levels[0].Roguelike.fluidLooks;
    const bundle = parseGameExport(raw);
    expect(bundle.fluids).toEqual(normaliseFluids(undefined));
    expect(levelsFromExport(bundle).get(raw.levels[0].Roguelike.levelId)).not.toHaveProperty("fluidLooks");
  });
});

describe("gas clouds migration in game exports", () => {
  it("an old area gas trap loads as one cell with no Lingers", async () => {
    const p = project();
    p.levels[0].objects.push({ id: "g", kind: "trap", trapType: "gas", x: 3, z: 3, area: [{ x: 4, z: 3 }], to: { x: 4, z: 3 }, props: { lingerTurns: 3, damage: "1d4" } });
    const bundle = parseGameExport(viaJson(await exportGame(p)));
    const o = levelsFromExport(bundle).get(p.levels[0].id)!.objects.find((k) => k.id === "g")!;
    expect(o.area).toBeUndefined();
    expect(o.to).toBeUndefined();
    expect(o.props).not.toHaveProperty("lingerTurns");
    expect(o.props.damage).toBe("1d4");
  });
  it("a current bundle level without an objects list passes the gas pass through unchanged (as before gas clouds)", async () => {
    const b = viaJson(await exportGame(project())) as unknown as { levels: { Roguelike: { objects?: unknown } }[] };
    delete b.levels[0]!.Roguelike.objects;
    expect(() => parseGameExport(b)).not.toThrow();
    expect(parseGameExport(b).levels[0]!.Roguelike).not.toHaveProperty("objects");
  });
});

describe("generated room graph (Roguelike.graph)", () => {
  it("exportGame writes it, levelsFromExport reads it back, and a level without one has no graph key", async () => {
    const p = project();
    p.levels[0].rooms = { 3: { id: 3, name: "Crypt", type: "crypt", color: "#ffffff" }, 4: { id: 4, name: "Passage", type: "corridor", color: "#aaaaaa" } };
    p.levels[0].graph = {
      generator: "bsp", seed: 12, options: { minRoomSize: 5 },
      rooms: [{ id: 3, kind: "room", rect: { x: 2, z: 2, w: 5, h: 4 }, connections: [] }, { id: 4, kind: "corridor", rect: { x: 7, z: 3, w: 2, h: 1 }, connections: [3] }],
      startRoomId: 3, endRoomId: 3,
    };
    const plain = createLevel("Plain", 8, 8);
    p.levels.push(plain);
    const raw = viaJson(await exportGame(p));
    expect(raw.levels[0].Roguelike.graph).toEqual(p.levels[0].graph);
    expect(raw.levels[1].Roguelike).not.toHaveProperty("graph");
    const levels = levelsFromExport(parseGameExport(raw));
    expect(levels.get(p.levels[0].id)!.graph).toEqual(p.levels[0].graph);
    expect(levels.get(plain.id)!).not.toHaveProperty("graph");
  });
  it("a malformed graph in an export is dropped", async () => {
    const raw = viaJson(await exportGame(project()));
    (raw.levels[0].Roguelike as { graph?: unknown }).graph = { generator: "bsp", seed: 1, rooms: [{ id: 999 }] };
    expect([...levelsFromExport(parseGameExport(raw)).values()][0]).not.toHaveProperty("graph");
  });
});

describe("ambient light in a game export", () => {
  it("round-trips, is cleaned, and an export without it has none", async () => {
    const p = project();
    p.levels[0].ambientLight = 0.2;
    const raw = viaJson(await exportGame(p));
    const read = (v: unknown) => {
      (raw.levels[0].Roguelike as { ambientLight?: unknown }).ambientLight = v;
      return levelsFromExport(parseGameExport(viaJson(raw))).get(p.levels[0].id)!;
    };
    expect(read(0.2).ambientLight).toBe(0.2);
    expect(read(-4).ambientLight).toBe(0);
    for (const v of [undefined, 1, "0.2"]) expect(read(v)).not.toHaveProperty("ambientLight");
  });
});

describe("skies in a game export", () => {
  it("round-trips the levels' sky and sky cells, drops paths in face names and an unknown sky", async () => {
    const p = project();
    const l = p.levels[0];
    p.skies = [{ id: "dusk", name: "Dusk", faces: { px: "data:image/png;base64,AA==" } }];
    l.skyId = "dusk";
    l.skyWalls = 3;
    l.cells.ceilH[cellIndex(l, 3, 3)] = -128;
    const raw = viaJson(await exportGame(p));
    const bundle = parseGameExport(raw);
    expect(bundle.skies).toEqual([{ id: "dusk", name: "Dusk", faces: { px: "sky1_east.png" } }]);
    const got = levelsFromExport(bundle).get(l.id)!;
    expect([got.skyId, got.skyWalls, got.cells.ceilH[cellIndex(l, 3, 3)]]).toEqual(["dusk", 3, -128]);
    const odd = parseGameExport({ ...raw, skies: [{ id: "x", faces: { px: "../a.png", nx: "http://h/a.png", ny: "ok.png", zz: "b.png" } }, "no", { name: "no id" }] });
    expect(odd.skies).toEqual([{ id: "x", name: "Sky", faces: { ny: "ok.png" } }]);
    expect(levelsFromExport(odd).get(l.id)).not.toHaveProperty("skyId");
  });
  it("an older export has none", async () => {
    const raw = { ...viaJson(await exportGame(project())), version: 10 };
    const bundle = parseGameExport(raw);
    expect(bundle).not.toHaveProperty("skies");
    for (const k of ["skyId", "skyWalls"]) expect([...levelsFromExport(bundle).values()][0]).not.toHaveProperty(k);
  });
});

describe("hidden outer walls and rain in a game export", () => {
  it("round-trip, and are absent unless true", async () => {
    const p = project();
    const id = p.levels[0].id;
    const plain = viaJson(await exportGame(p));
    for (const k of ["hideOuterWalls", "rain"]) expect(plain.levels[0].Roguelike).not.toHaveProperty(k);
    p.levels[0].hideOuterWalls = true;
    p.levels[0].rain = { amount: 7, speed: 9, colour: "#55ffff" };
    const raw = viaJson(await exportGame(p));
    expect(levelsFromExport(parseGameExport(raw)).get(id)).toMatchObject({ hideOuterWalls: true, rain: p.levels[0].rain });
    (raw.levels[0].Roguelike as { hideOuterWalls?: unknown }).hideOuterWalls = "yes";
    expect(levelsFromExport(parseGameExport(raw)).get(id)).not.toHaveProperty("hideOuterWalls");
  });
});

describe("max step in a game export", () => {
  it("round-trips, and is absent without a limit", async () => {
    const p = project();
    const id = p.levels[0].id;
    expect(viaJson(await exportGame(p)).levels[0].Roguelike).not.toHaveProperty("maxStep");
    p.levels[0].maxStep = 0;
    const raw = viaJson(await exportGame(p));
    expect(levelsFromExport(parseGameExport(raw)).get(id)!.maxStep).toBe(0);
    (raw.levels[0].Roguelike as { maxStep?: unknown }).maxStep = "2";
    expect(levelsFromExport(parseGameExport(raw)).get(id)).not.toHaveProperty("maxStep");
  });
});

describe("music in a game export", () => {
  it("bad pieces and choices are dropped on read", async () => {
    const p = project();
    const raw = viaJson(await exportGame(p));
    expect(parseGameExport(raw)).not.toHaveProperty("music");
    const read = parseGameExport({ ...raw, music: { cues: [{ cue: layeredCue("a"), battle: "nope" }, { cue: { id: "b" } }], defaultCue: "b" }, levels: raw.levels.map((l) => ({ ...l, Roguelike: { ...l.Roguelike, music: "b" } })) });
    expect(read.music).toEqual({ cues: [{ cue: layeredCue("a") }] });
    for (const l of levelsFromExport(read).values()) expect(l).not.toHaveProperty("music");
  });
});

describe("coin sprites in a game export", () => {
  it("round-trip cleaned, and are absent when the project has none", async () => {
    const p = project();
    expect(viaJson(await exportGame(p))).not.toHaveProperty("coins");
    expect(parseGameExport(viaJson(await exportGame(p)))).not.toHaveProperty("coins");
    p.coins = { bands: [{ upTo: 10, sprite: "few" }], lots: "heap" };
    const raw = viaJson(await exportGame(p));
    expect(parseGameExport(raw).coins).toEqual(p.coins);
    raw.coins!.bands.push({ upTo: 10, sprite: "again" });
    expect(parseGameExport(raw).coins).toEqual(p.coins);
  });
});
