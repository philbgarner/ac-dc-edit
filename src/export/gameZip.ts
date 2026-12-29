/**
 * The "Export for game" zip: the game JSON (see exportGame.ts) and, when the project has a texture pack, its
 * PNG, frame JSON and height PNG, the images of the skies the levels show, and the sounds they play (in sounds/). Written by the editor and read by the runtime's load(). Pure (bytes in,
 * bytes out), so it's unit-tested without a browser.
 *
 * Files are found by what they hold, not by name, so a zip that was unpacked, renamed and zipped again
 * (also inside a folder) still loads.
 */
import { strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import type { TextureAtlasJson } from "atomic-core";
import type { TileRoles } from "../pixelEditor/types";
import { cleanSkies, isSkyFileName } from "../model/sky";
import { isSoundFileName } from "../model/sound";
import type { GameExport } from "./exportGame";

/** A texture pack's frame JSON, with the extra `meta` fields our export writes. */
export type PackJson = TextureAtlasJson & { meta: TextureAtlasJson["meta"] & { RoguelikeRoles?: Partial<TileRoles>; RoguelikeHeight?: string } };

export interface PackFiles {
  image: Uint8Array;
  /** `meta.image` and `meta.RoguelikeHeight` name the other two files. */
  json: PackJson;
  height: Uint8Array | null;
}

/** The base name of the texture files in the zip: textures.png, textures.json, textures.height.png. */
export const ZIP_PACK_NAME = "textures";

/** The folder of the sounds in the zip. */
export const ZIP_SOUNDS = "sounds/";

/** Add a pack's files to a zip; `name` is its JSON file's name without the extension. */
export function addPackFiles(files: Zippable, name: string, pack: PackFiles): void {
  // PNGs are already compressed: store them.
  files[pack.json.meta.image] = [pack.image, { level: 0 }];
  files[`${name}.json`] = strToU8(JSON.stringify(pack.json, null, 2));
  if (pack.height && pack.json.meta.RoguelikeHeight) files[pack.json.meta.RoguelikeHeight] = [pack.height, { level: 0 }];
}

/** The zip's bytes. `name` is the game file's name without its extension (`<name>.game.json`); `images`: the sky images (skyFilesFor); `sounds`: soundFilesFor. */
export function buildGameZip(name: string, game: GameExport, pack: PackFiles | null, images?: ReadonlyMap<string, Uint8Array>, sounds?: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const files: Zippable = { [`${name}.game.json`]: strToU8(JSON.stringify(game)) };
  if (pack) addPackFiles(files, ZIP_PACK_NAME, pack);
  for (const [file, png] of images ?? []) files[file] = [png, { level: 0 }];
  // Compressed already, but for a WAV.
  for (const [file, sound] of sounds ?? []) files[ZIP_SOUNDS + file] = [sound, { level: /\.wav$/i.test(file) ? 6 : 0 }];
  return zipSync(files);
}

/** True when the bytes start like a zip file ("PK" and a local file header, or an empty zip's end record). */
export function isZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && ((bytes[2] === 3 && bytes[3] === 4) || (bytes[2] === 5 && bytes[3] === 6));
}

/** Parse UTF-8 JSON bytes; `what` names the file in the error. */
export function parseJsonBytes(bytes: Uint8Array, what: string): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch (e) {
    throw new Error(`${what} isn't valid JSON (${e instanceof Error ? e.message : String(e)})`);
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The sky image files a game (still unchecked) names. */
function skyFilesNamed(game: Record<string, unknown>): string[] {
  const out = new Set<string>();
  for (const sky of cleanSkies(game.skies, isSkyFileName) ?? []) for (const file of Object.values(sky.faces)) out.add(file);
  return [...out];
}

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** The JSON and PNG files in a zip, and with `sounds` its sound files, by path. Throws a readable Error. */
export function unzipJsonAndPng(bytes: Uint8Array, sounds = false): Map<string, Uint8Array> {
  try {
    // macOS adds a __MACOSX folder of "._name" files when it zips.
    const wanted = (path: string) => (/\.(json|png)$/i.test(path) || (sounds && isSoundFileName(baseName(path)))) && !/(^|\/)(__MACOSX\/|\._)/.test(path);
    return new Map(Object.entries(unzipSync(bytes, { filter: (f) => wanted(f.name) })));
  } catch (e) {
    throw new Error(`The zip file can't be read (${e instanceof Error ? e.message : String(e)})`);
  }
}

/** The texture packs among a zip's files (`read` finds a pack's images, or throws a readable Error), and its other JSON objects. */
export function packsIn(files: ReadonlyMap<string, Uint8Array>): {
  packs: { path: string; read: () => PackFiles }[];
  others: { path: string; json: Record<string, unknown> }[];
} {
  const packs: { path: string; read: () => PackFiles }[] = [];
  const others: { path: string; json: Record<string, unknown> }[] = [];
  for (const [path, data] of files) {
    if (!/\.json$/i.test(path)) continue;
    const json = parseJsonBytes(data, `${path} in the zip`);
    if (!isObject(json)) continue;
    if (json.format !== "Roguelike-game" && isObject(json.frames)) packs.push({ path, read: () => readPack(files, path, json as unknown as PackJson) });
    else others.push({ path, json });
  }
  return { packs, others };
}

function readPack(files: ReadonlyMap<string, Uint8Array>, path: string, json: PackJson): PackFiles {
  const folder = path.slice(0, path.lastIndexOf("/") + 1);
  const base = path.replace(/\.json$/i, "");
  // The file the JSON names, else the one named after the JSON (a renamed set).
  const file = (named: unknown, fallback: string) => {
    const found = (typeof named === "string" ? files.get(folder + named) : undefined) ?? files.get(fallback);
    if (!found) throw new Error(`${path} in the zip needs ${typeof named === "string" ? folder + named : fallback}, which isn't there`);
    return found;
  };
  const height = json.meta?.RoguelikeHeight;
  return { image: file(json.meta?.image, `${base}.png`), json, height: height === undefined ? null : file(height, `${base}.height.png`) };
}

/** The game (unchecked: pass it to parseGameExport), the textures, and the sky images and sounds (by file name) in an export zip. Throws a readable Error. */
export function readGameZip(bytes: Uint8Array): { game: unknown; pack: PackFiles | null; images: Map<string, Uint8Array>; sounds: Map<string, Uint8Array> } {
  const files = unzipJsonAndPng(bytes, true);
  const { packs, others } = packsIn(files);
  const games = others.filter((o) => o.json.format === "Roguelike-game");
  if (!games.length) throw new Error('The zip file has no game export in it (a .game.json from "Export for game")');
  if (games.length > 1) throw new Error("The zip file has more than one game export in it; put each in its own zip");
  const game = games[0].json;
  const gameFolder = games[0].path.slice(0, games[0].path.lastIndexOf("/") + 1);
  // Beside the game JSON, else anywhere in the zip under that name.
  const images = new Map(skyFilesNamed(game).map((name) => {
    const found = files.get(gameFolder + name) ?? [...files].find(([p]) => baseName(p) === name)?.[1];
    if (!found) throw new Error(`The zip needs ${name}, a sky image`);
    return [name, found] as const;
  }));
  // The export's own folder last, so that it wins over a file of the same name elsewhere.
  const own = gameFolder + ZIP_SOUNDS;
  const sounds = new Map([...files].filter(([p]) => isSoundFileName(baseName(p)))
    .sort(([a], [b]) => Number(a.startsWith(own)) - Number(b.startsWith(own))).map(([p, data]) => [baseName(p), data]));
  if (!packs.length) return { game, pack: null, images, sounds };
  if (packs.length > 1) throw new Error(`The zip file has more than one texture JSON in it (${packs.map((p) => p.path).join(", ")}); keep one`);

  return { game, images, sounds, pack: packs[0].read() };
}
