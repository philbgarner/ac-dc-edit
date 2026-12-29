import { afterEach, describe, expect, it, vi } from "vitest";
import { strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { buildGameZip, isZip, readGameZip, type PackFiles } from "./gameZip";
import type { GameExport } from "./exportGame";
import { load } from "../runtime/index";

const game = { format: "Roguelike-game", version: 10, title: "Tëst" } as unknown as GameExport;
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const heightPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9]);
const packJson = (meta: Record<string, unknown> = {}) => ({ frames: { wall: {} }, meta: { image: "textures.png", ...meta } }) as unknown as PackFiles["json"];
const json = (v: unknown) => strToU8(JSON.stringify(v));
const zip = (files: Zippable) => readGameZip(zipSync(files));

describe("game zip", () => {
  it("holds the game JSON, the texture PNG and JSON, and the height PNG, and reads back the same", () => {
    const pack: PackFiles = { image: png, json: packJson({ RoguelikeHeight: "textures.height.png" }), height: heightPng };
    const bytes = buildGameZip("my_game", game, pack);
    expect(isZip(bytes)).toBe(true);
    expect(Object.keys(unzipSync(bytes)).sort()).toEqual(["my_game.game.json", "textures.height.png", "textures.json", "textures.png"]);
    expect(readGameZip(bytes)).toEqual({ game, pack, images: new Map(), sounds: new Map() });
  });

  it("without a texture pack holds only the game", () => {
    const bytes = buildGameZip("g", game, null);
    expect(Object.keys(unzipSync(bytes))).toEqual(["g.game.json"]);
    expect(readGameZip(bytes)).toEqual({ game, pack: null, images: new Map(), sounds: new Map() });
  });

  it("a pack named like the game can't collide with it", () => {
    const bytes = buildGameZip("textures", game, { image: png, json: packJson(), height: null });
    expect(Object.keys(unzipSync(bytes)).sort()).toEqual(["textures.game.json", "textures.json", "textures.png"]);
  });

  it("reads a zip made by hand: in a folder, renamed files, macOS extras, other files", () => {
    const { pack } = zip({
      "game/level.json": json(game),
      "game/art.json": json(packJson({ image: "old-name.png" })),
      "game/art.png": png,
      "game/notes.txt": strToU8("hi"),
      "game/settings.json": json({ a: 1 }),
      "__MACOSX/game/._level.json": strToU8("not json"),
    });
    expect(pack?.image).toEqual(png);
    expect(pack?.height).toBeNull();
  });

  describe("sky images", () => {
    const sky = { ...game, skies: [{ id: "s", name: "Dusk", faces: { px: "sky1_px.png", nz: "sky1_nz.png" } }] } as unknown as GameExport;
    const images = new Map([["sky1_px.png", png], ["sky1_nz.png", heightPng]]);

    it("go in beside the game and come back by name", () => {
      const bytes = buildGameZip("g", sky, null, images);
      expect(Object.keys(unzipSync(bytes)).sort()).toEqual(["g.game.json", "sky1_nz.png", "sky1_px.png"]);
      expect(readGameZip(bytes).images).toEqual(images);
    });
    it("are found in the game's folder first, else anywhere in the zip", () => {
      const read = zip({ "d/g.json": json(sky), "sky1_px.png": strToU8("other"), "d/sky1_px.png": png, "art/sky1_nz.png": heightPng });
      expect(read.images).toEqual(images);
    });
    it("a missing one is named; a face that is a path is ignored", () => {
      expect(() => zip({ "g.json": json(sky), "sky1_px.png": png })).toThrow("The zip needs sky1_nz.png, a sky image");
      expect(zip({ "g.json": json({ ...game, skies: [{ id: "s", faces: { px: "../x.png" } }] }) }).images.size).toBe(0);
    });
  });

  describe("sounds", () => {
    const sounds = new Map([["Oh, hello.ogg", png], ["alarm.wav", heightPng]]);
    it("go in a folder of their own and come back by name", () => {
      const bytes = buildGameZip("g", game, null, undefined, sounds);
      expect(Object.keys(unzipSync(bytes)).sort()).toEqual(["g.game.json", "sounds/Oh, hello.ogg", "sounds/alarm.wav"]);
      expect(readGameZip(bytes).sounds).toEqual(sounds);
    });
    it("are found anywhere in the zip, the sounds folder beside the game first; macOS extras aren't", () => {
      const read = zip({ "d/g.json": json(game), "d/sounds/a.ogg": png, "z/a.ogg": heightPng, "b.mp3": heightPng, "__MACOSX/d/sounds/._c.ogg": png });
      expect(read.sounds).toEqual(new Map([["a.ogg", png], ["b.mp3", heightPng]]));
    });
  });

  it("says what is wrong", () => {
    expect(() => zip({ "a.json": json({}) })).toThrow(/no game export in it/);
    expect(() => readGameZip(zipSync({}))).toThrow(/no game export in it/);
    expect(() => zip({ "a.json": json(game), "b.json": json(game) })).toThrow(/more than one game export/);
    expect(() => zip({ "a.json": json(game), "t.json": json(packJson()), "u.json": json(packJson()) })).toThrow(/more than one texture JSON.*t\.json, u\.json/);
    expect(() => zip({ "a.json": json(game), "d/t.json": json(packJson()) })).toThrow("d/t.json in the zip needs d/textures.png, which isn't there");
    expect(() => zip({ "a.json": json(game), "t.json": json(packJson({ RoguelikeHeight: "h.png" })), "textures.png": png })).toThrow(/needs h\.png/);
    expect(() => zip({ "a.json": strToU8("{oops") })).toThrow(/^a\.json in the zip isn't valid JSON/);
    expect(() => readGameZip(buildGameZip("g", game, null).slice(0, 40))).toThrow(/^The zip file can't be read/);
  });

  it("isZip is false for JSON and for nothing", () => {
    expect(isZip(json(game))).toBe(false);
    expect(isZip(new Uint8Array())).toBe(false);
  });
});

describe("load() sources", () => {
  const container = {} as HTMLElement;
  // Too old for the runtime: the version check's error shows the game was found and read.
  const old = { ...game, version: 1 } as GameExport;
  const readIt = /Game export version 1 is too old/;
  afterEach(() => vi.unstubAllGlobals());

  it("takes a zip or JSON as a Blob, an ArrayBuffer or bytes, and tells them apart by content", async () => {
    for (const bytes of [buildGameZip("g", old, null), json(old)]) {
      const copy = new Uint8Array(bytes);
      for (const source of [new Blob([copy]), copy.buffer, copy]) await expect(load(source, { container })).rejects.toThrow(readIt);
    }
    await expect(load(old, { container })).rejects.toThrow(readIt);
  });

  it("takes a zip or JSON from a URL, whatever it is called", async () => {
    for (const bytes of [buildGameZip("g", old, null), json(old)]) {
      vi.stubGlobal("fetch", async () => new Response(new Uint8Array(bytes)));
      await expect(load("data/game", { container })).rejects.toThrow(readIt);
    }
  });

  it("a page that isn't an export, and a missing file, name the URL", async () => {
    vi.stubGlobal("fetch", async () => new Response("<!doctype html>"));
    await expect(load("data/game.zip", { container })).rejects.toThrow(/^data\/game\.zip isn't valid JSON/);
    vi.stubGlobal("fetch", async () => new Response("", { status: 404, statusText: "Not Found" }));
    await expect(load("data/game.zip", { container })).rejects.toThrow("Couldn't load data/game.zip (404 Not Found)");
  });
});
