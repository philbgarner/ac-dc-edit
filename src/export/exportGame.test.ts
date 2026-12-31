import { describe, expect, it } from "vitest";
import { layeredCue } from "../audio/testing/studioCue";
import { applyBrush, cellIndex, createLevel, createProject, defaultBrush, rectCells } from "../model/ops";
import { exportGame, GAME_EXPORT_VERSION, skyFilesFor, soundFilesFor, usesAsciiSprites, playerStartSpriteOf } from "./exportGame";
import { ASCII_CREDIT } from "../engine/asciiGlyphs";
import { levelsFromExport, parseGameExport } from "../runtime/bundle";
import { PALETTE } from "../palette";

/** What a host receives: the export after a JSON round trip. */
const viaJson = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

describe("exportGame item looks", () => {
  it("the exported catalogue carries an item's tint and effect stack", async () => {
    const p = createProject();
    p.items.push({ id: "lit", name: "lit", sprite: "", kind: "treasure", valueTier: 1, slots: 1, tint: "#ff0000", tintStrength: 0.5, effects: [{ id: "fx1", type: "glow", enabled: true, params: {} }] });
    const item = viaJson(await exportGame(p)).items.find((d: { id: string }) => d.id === "lit");
    expect([item?.tint, item?.tintStrength, item?.effects?.length]).toEqual(["#ff0000", 0.5, 1]);
  });
});

describe("exportGame cell rotation", () => {
  it("the exported paintMap carries the turns in atomic-core's counter-clockwise steps", async () => {
    const p = createProject();
    const l = p.levels[0];
    applyBrush(l, rectCells({ x: 2, z: 2 }, { x: 4, z: 3 }), defaultBrush(), p.tiles);
    applyBrush(l, [{ x: 2, z: 2 }], { ...defaultBrush(), mode: "floor", floorRot: { enabled: true, value: 1 }, ceilRot: { enabled: true, value: 2 } }, p.tiles);
    applyBrush(l, [{ x: 3, z: 2 }], { ...defaultBrush(), mode: "floor", floorTile: { enabled: true, value: ["flag"] }, floorRot: { enabled: true, value: 3 } }, p.tiles);
    l.cells.wallRot[cellIndex(l, 1, 2)] = 1;
    const bundle = viaJson(await exportGame(p));
    expect(bundle.version).toBe(GAME_EXPORT_VERSION);
    const paint = bundle.levels[0].dungeon.paintMap as Record<string, Record<string, unknown>>;
    expect(paint["2,2"]).toEqual({ floorRotation: 3, ceilRotation: 2 });
    expect(paint["3,2"]).toEqual({ floor: ["flag"], floorRotation: 1 });
    expect(paint["1,2"]).toEqual({ wallRotation: 3 });
    // untouched cells carry no paint
    expect(Object.prototype.hasOwnProperty.call(paint, "4,3")).toBe(false);
    // and the editor's own layers go along in the Roguelike block
    expect(Object.keys(bundle.levels[0].Roguelike.cells)).toEqual(expect.arrayContaining(["floorRot", "wallRot", "ceilRot"]));
  });

  it("a project with no turns exports no rotation keys", async () => {
    const p = createProject();
    applyBrush(p.levels[0], rectCells({ x: 2, z: 2 }, { x: 4, z: 3 }), { ...defaultBrush(), floorTile: { enabled: true, value: ["flag"] } }, p.tiles);
    const json = JSON.stringify(await exportGame(p));
    expect(json).not.toMatch(/Rotation/);
  });
});

describe("exportGame cell tops (v10)", () => {
  it("the paintMap carries the resolved top: the cell stack over the level default, none for None", async () => {
    const p = createProject();
    const l = p.levels[0];
    applyBrush(l, rectCells({ x: 2, z: 2 }, { x: 4, z: 3 }), defaultBrush(), p.tiles);
    l.defaultTextures = { topTile: "lid" };
    applyBrush(l, [{ x: 2, z: 2 }], { ...defaultBrush(), mode: "floor", topTile: { enabled: true, value: ["moss"] }, topRot: { enabled: true, value: 3 } }, p.tiles);
    applyBrush(l, [{ x: 1, z: 2 }], { ...defaultBrush(), mode: "wall", topTile: { enabled: true, value: null } }, p.tiles);
    const bundle = viaJson(await exportGame(p));
    expect(bundle.version).toBe(GAME_EXPORT_VERSION);
    const paint = bundle.levels[0].dungeon.paintMap as Record<string, Record<string, unknown>>;
    expect(paint["2,2"]).toMatchObject({ top: ["lid", "moss"], topRotation: 1 });
    expect(paint["3,2"]).toMatchObject({ top: ["lid"] });
    expect(paint["0,0"]).toEqual({ top: ["lid"] }); // solid cells get tops too
    expect(paint["1,2"]?.top).toBeUndefined(); // None
    expect(Object.keys(bundle.levels[0].Roguelike.cells)).toEqual(expect.arrayContaining(["topTile", "topRot"]));
  });

  it("an old project (no layer, default or role) exports no top paint and no Top role", async () => {
    const p = createProject();
    applyBrush(p.levels[0], rectCells({ x: 2, z: 2 }, { x: 4, z: 3 }), defaultBrush(), p.tiles);
    const bundle = viaJson(await exportGame(p));
    expect(JSON.stringify(bundle.levels[0].dungeon.paintMap ?? {})).not.toMatch(/"top/);
    expect(bundle.textureRoles).not.toHaveProperty("topTile");
  });

  it("carries the atlas's Top role when it has one", async () => {
    const roles = { wallTile: "tiles/light0/wall", floorTile: "tiles/light0/floor", ceilTile: "tiles/light0/ceil" };
    expect((await exportGame(createProject(), { ...roles, topTile: "lid", packed: { getByName: () => ({}) } } as never)).textureRoles.topTile).toBe("lid");
  });
});

describe("exportGame bump amount", () => {
  it("the bundle carries graphics.bumpAmount when set, and parses back", async () => {
    const p = createProject();
    p.graphics.bumpAmount = 0.5;
    const bundle = viaJson(await exportGame(p));
    expect(bundle.graphics.bumpAmount).toBe(0.5);
    expect(parseGameExport(bundle).graphics.bumpAmount).toBe(0.5);
  });
});

describe("ASCII glyph credits", () => {
  const withGlyph = (put: (p: ReturnType<typeof createProject>) => void) => {
    const p = createProject();
    put(p);
    return p;
  };
  it("credits a glyph used only as a texture role or as the party sprite", async () => {
    const roleOnly = await exportGame(createProject(), { wallTile: "ascii/219", floorTile: "tiles/light0/floor", ceilTile: "tiles/light0/ceil" } as never);
    expect(roleOnly.credits).toEqual([ASCII_CREDIT]);
    const party = withGlyph((p) => {
      const ps = p.levels.flatMap((l) => l.objects).find((o) => o.kind === "playerStart");
      if (ps) ps.props = { ...ps.props, sprite: "ascii/064" };
      else p.levels[0].objects.push({ id: "ps", kind: "playerStart", x: 1, z: 1, facing: 0, props: { sprite: "ascii/064" } });
    });
    expect((await exportGame(party)).credits).toEqual([ASCII_CREDIT]);
  });

  it("credits every export: the floating numbers draw from the glyph pack, whether the toggle is on or off", async () => {
    expect((await exportGame(createProject())).credits).toEqual([ASCII_CREDIT]);
    const off = createProject();
    off.gameplay = { ...off.gameplay, floatingNumbers: false };
    expect((await exportGame(off)).credits).toEqual([ASCII_CREDIT]);
  });

  it("usesAsciiSprites sees a billboard sprite, an openedSprite and a brush texture stack", () => {
    expect(usesAsciiSprites(createProject())).toBe(false);
    expect(usesAsciiSprites(withGlyph((p) => p.levels[0].objects.push({ id: "f", kind: "decoration", x: 3, z: 3, props: { sprite: "ascii/064" } })))).toBe(true);
    expect(usesAsciiSprites(withGlyph((p) => p.levels[0].objects.push({ id: "d", kind: "decoration", x: 3, z: 3, props: { openedSprite: "ascii/064" } })))).toBe(true);
    expect(usesAsciiSprites(withGlyph((p) => { p.tiles = [["ascii/064"]]; }))).toBe(true);
    expect(usesAsciiSprites(withGlyph((p) => p.levels[0].objects.push({ id: "f", kind: "decoration", x: 3, z: 3, props: { sprite: "ascii/032" } })))).toBe(false);
  });
  it("an export has credits, and parse keeps them when valid and ignores a credits field that isn't a string array", async () => {
    const p = withGlyph((q) => q.levels[0].objects.push({ id: "f", kind: "decoration", x: 3, z: 3, props: { sprite: "ascii/064" } }));
    const withCredit = viaJson(await exportGame(p));
    expect(withCredit.credits).toEqual([ASCII_CREDIT]);
    expect(parseGameExport(withCredit).credits).toEqual([ASCII_CREDIT]);
    const plain = viaJson(await exportGame(createProject()));
    delete plain.credits;
    expect(Object.prototype.hasOwnProperty.call(plain, "credits")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(parseGameExport(plain), "credits")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(parseGameExport({ ...plain, credits: "nope" }), "credits")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(parseGameExport({ ...plain, credits: [1] }), "credits")).toBe(false);
  });
});

describe("decal tint", () => {
  it("a floor-displayed object keeps its tint props in the exported level objects", async () => {
    const p = createProject();
    p.levels[0].objects.push({ id: "rug", kind: "decoration", x: 2, z: 2, facing: 0, props: { display: "floor", tint: "#ff0000", tintStrength: 0.5 } });
    const bundle = viaJson(await exportGame(p));
    const o = bundle.levels[0].Roguelike.objects.find((k: { id: string }) => k.id === "rug");
    expect(o!.props).toMatchObject({ display: "floor", tint: "#ff0000", tintStrength: 0.5 });
  });
});

describe("player start party sprite", () => {
  const withStart = (props: Record<string, unknown>) => {
    const p = createProject();
    p.levels[0].objects.push({ id: "ps", kind: "playerStart", x: 3, z: 3, facing: 1, props });
    return p;
  };

  it("exports the sprite fields when set", async () => {
    const bundle = viaJson(await exportGame(withStart({ hp: 20, sprite: "ascii/064", hurtSprite: "ascii/033", hurtThreshold: 0.25, deadSprite: "ascii/043" })));
    expect(bundle.playerStart).toEqual({ levelId: bundle.startLevelId, x: 3, z: 3, facing: 1, hp: 20, sprite: "ascii/064", hurtSprite: "ascii/033", hurtThreshold: 0.25, deadSprite: "ascii/043" });
  });

  it("exports the party stats the start has (hp, ac, attackBonus, damage), cleaned", async () => {
    const full = viaJson(await exportGame(withStart({ hp: 12, ac: 4, attackBonus: 2, damage: "2d4+1" })));
    expect(full.playerStart).toMatchObject({ hp: 12, ac: 4, attackBonus: 2, damage: "2d4+1" });
    const bad = viaJson(await exportGame(withStart({ hp: 0, ac: 99, attackBonus: 1.6, damage: "lots" })));
    expect(bad.playerStart).toMatchObject({ hp: 20, ac: 10, attackBonus: 2, damage: "1d6" });
    const none = viaJson(await exportGame(withStart({})));
    for (const k of ["hp", "ac", "attackBonus", "damage"]) expect(none.playerStart).not.toHaveProperty(k);
  });

  it("omits blank ones (and a player start without them exports as before)", async () => {
    const blank = viaJson(await exportGame(withStart({ sprite: "", hurtSprite: "", deadSprite: "" })));
    expect(blank.playerStart).toEqual({ levelId: blank.startLevelId, x: 3, z: 3, facing: 1 });
    const bare = viaJson(await exportGame(withStart({})));
    expect(bare.playerStart).toEqual({ levelId: bare.startLevelId, x: 3, z: 3, facing: 1 });
  });

  it("clamps an out-of-range threshold and drops a non-number one", async () => {
    expect(viaJson(await exportGame(withStart({ sprite: "a", hurtThreshold: 3 }))).playerStart!.hurtThreshold).toBe(0.99);
    expect(viaJson(await exportGame(withStart({ sprite: "a", hurtThreshold: "x" }))).playerStart).not.toHaveProperty("hurtThreshold");
  });
});

describe("level palette in a game export", () => {
  it("always writes the level's palette (VGA 16 for a level without one)", async () => {
    const p = createProject();
    p.levels[0].palette = ["#123456", "#abcdef"];
    const bundle = viaJson(await exportGame(p));
    expect(bundle.levels[0].Roguelike.palette).toEqual(["#123456", "#abcdef"]);
    delete p.levels[0].palette;
    expect(viaJson(await exportGame(p)).levels[0].Roguelike.palette).toEqual([...PALETTE]);
  });
});

describe("party tint in the export", () => {
  it("playerStart carries a valid tint and strength and omits an invalid or white one", () => {
    expect(playerStartSpriteOf({ sprite: "a", tint: "#FF0000", tintStrength: 0.5 })).toMatchObject({ tint: "#ff0000", tintStrength: 0.5 });
    for (const tint of ["", "#ffffff", "red"]) expect(playerStartSpriteOf({ sprite: "a", tint })).not.toHaveProperty("tint");
  });
});

describe("party death effect in the export", () => {
  it("playerStart carries a valid death effect (cleaned) and omits none and junk", () => {
    expect(playerStartSpriteOf({ sprite: "a", deathEffect: { type: "burn", durationMs: 99999 } })!.deathEffect)
      .toEqual({ type: "burn", durationMs: 5000, params: { colour: "#ff5555", edgeWidth: 0.1, direction: "up" } });
    for (const deathEffect of [{ type: "none" }, { type: "laser" }, "burn", 3]) expect(playerStartSpriteOf({ sprite: "a", deathEffect })).not.toHaveProperty("deathEffect");
  });
});

describe("exportGame ambient light", () => {
  it("is written only when set, 0 included", async () => {
    const p = createProject();
    expect((await exportGame(p)).levels[0].Roguelike).not.toHaveProperty("ambientLight");
    p.levels[0].ambientLight = 0;
    expect((await exportGame(p)).levels[0].Roguelike.ambientLight).toBe(0);
  });
});

describe("exportGame skies (v11)", () => {
  const PNG = "data:image/png;base64,";
  it("writes the skies the levels show with file names, and skyFilesFor gives their bytes", async () => {
    const p = createProject();
    p.skies = [
      { id: "unused", name: "Unused", faces: { px: `${PNG}AA==` } },
      { id: "dusk", name: "Dusk", faces: { px: `${PNG}AQI=`, nz: `${PNG}Aw==` } },
    ];
    p.levels[0].skyId = "dusk";
    p.levels[0].skyWalls = 2;
    const game = viaJson(await exportGame(p));
    expect(game.skies).toEqual([{ id: "dusk", name: "Dusk", faces: { px: "sky1_east.png", nz: "sky1_north.png" } }]);
    expect(game.levels[0].Roguelike).toMatchObject({ skyId: "dusk", skyWalls: 2 });
    expect([...skyFilesFor(p, game)].map(([n, b]) => [n, ...b])).toEqual([["sky1_east.png", 1, 2], ["sky1_north.png", 3]]);
  });
  it("without a sky, or with an unknown one, writes none of it", async () => {
    const p = createProject();
    p.levels[0].skyId = "gone";
    const game = viaJson(await exportGame(p));
    expect(game).not.toHaveProperty("skies");
    for (const k of ["skyId", "skyWalls"]) expect(game.levels[0].Roguelike).not.toHaveProperty(k);
    expect(skyFilesFor(p, game).size).toBe(0);
  });
});

describe("sounds in the export", () => {
  it("gives the files the levels play, and leaves the others and the data URLs out of the game", async () => {
    const p = createProject();
    p.sounds = [{ name: "hi.ogg", data: "data:audio/ogg;base64,AQI=" }, { name: "unused.ogg", data: "data:audio/ogg;base64,AA==" }];
    p.levels[0].objects.push({ id: "n", kind: "npc", x: 1, z: 1, props: { dialogue: { lines: [{ id: "l1", pages: "Hi", voice: "hi.ogg" }, { id: "l2", pages: "Oh", voice: "gone.ogg" }] } } });
    expect([...soundFilesFor(p)].map(([n, b]) => [n, ...b])).toEqual([["hi.ogg", 1, 2]]);
    const json = JSON.stringify(await exportGame(p));
    expect(json).not.toContain("data:audio");
    expect(json).toContain('"voice":"hi.ogg"');
  });
  it("carries the music that levels play, with its files and credits, each once", async () => {
    const p = createProject();
    p.levels.push(createLevel("Two", 4, 4), createLevel("Three", 4, 4));
    const only = (id: string, sound: string) => { const c = layeredCue(id); return { ...c, stems: c.stems.map((s) => ({ ...s, assetId: sound })) }; };
    p.sounds = ["a.ogg", "b.ogg", "c.ogg"].map((name) => ({ name, data: "data:audio/ogg;base64,AQI=" }));
    expect(await exportGame(p)).not.toHaveProperty("music");
    expect((await exportGame(p)).levels[0].Roguelike).not.toHaveProperty("music");
    const [a, b, c] = [{ cue: only("a", "a.ogg"), credits: " By Ann\n" }, { cue: only("b", "b.ogg"), credits: "By Ann", battle: "s4" }, { cue: only("c", "c.ogg"), credits: "By Cee" }];
    p.music = { cues: [a, b, c], defaultCue: "a" };
    p.levels[1].music = "b";
    p.levels[0].musicPick = { cue: "a", stems: ["pad"] };
    p.levels[2].music = null;
    expect([...soundFilesFor(p).keys()]).toEqual(["a.ogg", "b.ogg"]);
    const game = parseGameExport(viaJson(await exportGame(p)));
    expect(game.music).toEqual({ cues: [a, b], defaultCue: "a" });
    expect(game.credits!.slice(1)).toEqual(["By Ann"]);
    expect([...levelsFromExport(game).values()].map((l) => l.music)).toEqual([undefined, "b", null]);
    expect([...levelsFromExport(game).values()].map((l) => l.musicPick)).toEqual([{ cue: "a", stems: ["pad"] }, undefined, undefined]);
  });
  it("carries the sound effects, and the files that only they use", async () => {
    const p = createProject();
    const sounds = ["step.ogg", "creak.ogg", "fire.ogg", "unused.ogg"].map((name) => ({ name, data: "data:audio/ogg;base64,AQI=" }));
    p.sounds = sounds;
    expect(await exportGame(p)).not.toHaveProperty("sfx");
    p.sfx = { step: { sound: "step.ogg", vary: 2 } };
    const own = { doorOpen: { sound: "creak.ogg" }, ambient: { sound: "fire.ogg", range: 4 } };
    p.levels[0].objects.push({ id: "d", kind: "trap", trapType: "door", x: 1, z: 1, props: { sounds: own } });
    expect([...soundFilesFor(p).keys()]).toEqual(["step.ogg", "creak.ogg", "fire.ogg"]);
    const game = viaJson(await exportGame(p));
    expect(parseGameExport(game).sfx).toEqual(p.sfx);
    expect(levelsFromExport(parseGameExport(game)).get(p.levels[0].id)!.objects.find((o) => o.id === "d")!.props.sounds).toEqual(own);
    expect(parseGameExport({ ...game, sfx: { step: { sound: "../x.ogg" }, nope: { sound: "a.ogg" } } })).not.toHaveProperty("sfx");
  });
});
