/**
 * The "Export for game" zip: the game JSON (see exportGame.ts) and, when the project has a texture pack, its
 * PNG, frame JSON and height PNG, and the images of the skies the levels show. Written by the editor and read by the runtime's load(). Pure (bytes in,
 * bytes out), so it's unit-tested without a browser.
 *
 * Files are found by what they hold, not by name, so a zip that was unpacked, renamed and zipped again
 * (also inside a folder) still loads.
 */
import { strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import type { TextureAtlasJson } from "atomic-core";
import type { TileRoles } from "../pixelEditor/types";
import { cleanSkies, isSkyFileName } from "../model/sky";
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

/** The zip's bytes. `name` is the game file's name without its extension (`<name>.game.json`); `images`: the sky images (skyFilesFor). */
export function buildGameZip(name: string, game: GameExport, pack: PackFiles | null, images?: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const files: Zippable = { [`${name}.game.json`]: strToU8(JSON.stringify(game)) };
  if (pack) {
    // PNGs are already compressed: store them.
    files[pack.json.meta.image] = [pack.image, { level: 0 }];
    files[`${ZIP_PACK_NAME}.json`] = strToU8(JSON.stringify(pack.json, null, 2));
    if (pack.height && pack.json.meta.RoguelikeHeight) files[pack.json.meta.RoguelikeHeight] = [pack.height, { level: 0 }];
  }
  for (const [file, png] of images ?? []) files[file] = [png, { level: 0 }];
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

/** The game (unchecked: pass it to parseGameExport), the textures and the sky images (by file name) in an export zip. Throws a readable Error. */
export function readGameZip(bytes: Uint8Array): { game: unknown; pack: PackFiles | null; images: Map<string, Uint8Array> } {
  let files: Map<string, Uint8Array>;
  try {
    // macOS adds a __MACOSX folder of "._name" files when it zips.
    const wanted = (path: string) => /\.(json|png)$/i.test(path) && !/(^|\/)(__MACOSX\/|\._)/.test(path);
    files = new Map(Object.entries(unzipSync(bytes, { filter: (f) => wanted(f.name) })));
  } catch (e) {
    throw new Error(`The zip file can't be read (${e instanceof Error ? e.message : String(e)})`);
  }
  const games: { path: string; json: Record<string, unknown> }[] = [];
  const packs: { path: string; json: PackJson }[] = [];
  for (const [path, data] of files) {
    if (!/\.json$/i.test(path)) continue;
    const json = parseJsonBytes(data, `${path} in the zip`);
    if (!isObject(json)) continue;
    if (json.format === "Roguelike-game") games.push({ path, json });
    else if (isObject(json.frames)) packs.push({ path, json: json as unknown as PackJson });
  }
  if (!games.length) throw new Error('The zip file has no game export in it (a .game.json from "Export for game")');
  if (games.length > 1) throw new Error("The zip file has more than one game export in it; put each in its own zip");
  const game = games[0].json;
  const gameFolder = games[0].path.slice(0, games[0].path.lastIndexOf("/") + 1);
  // Beside the game JSON, else anywhere in the zip under that name.
  const images = new Map(skyFilesNamed(game).map((name) => {
    const found = files.get(gameFolder + name) ?? [...files].find(([p]) => p.slice(p.lastIndexOf("/") + 1) === name)?.[1];
    if (!found) throw new Error(`The zip needs ${name}, a sky image`);
    return [name, found] as const;
  }));
  if (!packs.length) return { game, pack: null, images };
  if (packs.length > 1) throw new Error(`The zip file has more than one texture JSON in it (${packs.map((p) => p.path).join(", ")}); keep one`);

  const { path, json } = packs[0];
  const folder = path.slice(0, path.lastIndexOf("/") + 1);
  const base = path.replace(/\.json$/i, "");
  // The file the JSON names, else the one named after the JSON (a renamed set).
  const file = (named: unknown, fallback: string) => {
    const found = (typeof named === "string" ? files.get(folder + named) : undefined) ?? files.get(fallback);
    if (!found) throw new Error(`${path} in the zip needs ${typeof named === "string" ? folder + named : fallback}, which isn't there`);
    return found;
  };
  const height = json.meta?.RoguelikeHeight;
  return {
    game,
    images,
    pack: { image: file(json.meta?.image, `${base}.png`), json, height: height === undefined ? null : file(height, `${base}.height.png`) },
  };
}

