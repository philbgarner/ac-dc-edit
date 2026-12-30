/**
 * What File > Save and Export level write: a zip with the project or level as JSON, its sounds in sounds/, its sky images
 * in skies/ and, for a project, its texture pack as "Export pack" writes it. Pure (bytes in, bytes out).
 *
 * The JSON is a project or level file whose sounds and sky faces are file names instead of data URLs. Its `format` differs,
 * so that the JSON on its own is refused, instead of opening without them (and losing them at the next save).
 *
 * Files are found by what they hold, like in gameZip.ts, so a zip that was unpacked and zipped again still opens.
 */
import { strToU8, zipSync, type Zippable } from "fflate";
import type { SerializedLevelFile } from "../model/levelFile";
import type { SerializedProject } from "../model/serialize";
import { cleanSkies, isSkyFileName, pngDataUrlBytes, SKY_FACES, skyFileName, type SkyDef } from "../model/sky";
import { isSoundFileName, soundBytes, soundDataUrl, type SoundDef } from "../model/sound";
import { addPackFiles, packsIn, unzipJsonAndPng, ZIP_SOUNDS } from "./gameZip";
import type { NamedPack } from "./packZip";

export const PROJECT_ZIP_EXT = ".Roguelike.zip";
export const LEVEL_ZIP_EXT = ".Roguelike-level.zip";
/** The folder of the sky images in the zip. */
export const ZIP_SKIES = "skies/";

const PROJECT = { plain: "Roguelike-project", zipped: "Roguelike-project-zip" } as const;
const LEVEL = { plain: "Roguelike-level", zipped: "Roguelike-level-zip" } as const;

/** Put the skies' images in the zip; returns the skies with their file names. */
function addSkies(files: Zippable, skies: readonly SkyDef[]): SkyDef[] {
  return skies.map((sky, i) => {
    const faces: SkyDef["faces"] = {};
    for (const f of SKY_FACES) {
      const url = sky.faces[f];
      if (!url) continue;
      const name = skyFileName(i, f);
      files[ZIP_SKIES + name] = [pngDataUrlBytes(url), { level: 0 }]; // compressed already
      faces[f] = name;
    }
    return { ...sky, faces };
  });
}

/** Put the sounds in the zip; returns their names. */
function addSounds(files: Zippable, sounds: readonly SoundDef[]): { name: string }[] {
  return sounds.map(({ name, data }) => {
    files[ZIP_SOUNDS + name] = [soundBytes(data), { level: /\.wav$/i.test(name) ? 6 : 0 }];
    return { name };
  });
}

/** `name` is the project's file name without its extension. */
export function buildProjectZip(name: string, data: SerializedProject, pack: NamedPack | null): Uint8Array {
  const files: Zippable = {};
  const json = {
    ...data, format: PROJECT.zipped,
    ...(data.skies ? { skies: addSkies(files, data.skies) } : {}),
    ...(data.sounds ? { sounds: addSounds(files, data.sounds) } : {}),
  };
  files[`${name}.Roguelike.json`] = strToU8(JSON.stringify(json));
  if (pack) addPackFiles(files, pack.name, pack.files);
  return zipSync(files);
}

export function buildLevelZip(name: string, data: SerializedLevelFile): Uint8Array {
  const files: Zippable = {};
  const json = {
    ...data, format: LEVEL.zipped,
    ...(data.sky ? { sky: addSkies(files, [data.sky])[0] } : {}),
    ...(data.sounds ? { sounds: addSounds(files, data.sounds) } : {}),
  };
  files[`${name}.Roguelike-level.json`] = strToU8(JSON.stringify(json));
  return zipSync(files);
}

const pngDataUrl = (bytes: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/png;base64,${btoa(s)}`;
};

const WHAT: Record<string, string> = {
  "Roguelike-game": "a game export, which the editor can't open",
  [PROJECT.plain]: "a project: open it with File > Open",
  [PROJECT.zipped]: "a project: open it with File > Open",
  [LEVEL.plain]: "a single level: import it in the Level tab",
  [LEVEL.zipped]: "a single level: import it in the Level tab",
};

/** The one JSON in the zip of the wanted kind, with a way to find the files that go with it. */
function find(bytes: Uint8Array, kind: { plain: string; zipped: string }, what: string) {
  const files = unzipJsonAndPng(bytes, true);
  const { packs, others } = packsIn(files);
  const mine = others.filter((o) => o.json.format === kind.plain || o.json.format === kind.zipped);
  if (mine.length > 1) throw new Error(`The zip file has more than one ${what} in it; put each in its own zip`);
  if (!mine.length) {
    const other = others.map((o) => WHAT[String(o.json.format)]).find((w) => w !== undefined);
    throw new Error(other ? `The zip file holds ${other}` : packs.length ? "The zip file holds a texture pack: import it in the Textures window" : `The zip file has no ${what} in it`);
  }
  const { path, json } = mine[0];
  const folder = path.slice(0, path.lastIndexOf("/") + 1);
  const missing: string[] = [];
  /** Where we put it, else anywhere in the zip under that name. */
  const file = (sub: string, name: string) => {
    const found = files.get(folder + sub + name) ?? [...files].find(([p]) => p.slice(p.lastIndexOf("/") + 1) === name)?.[1];
    if (!found) missing.push(name);
    return found;
  };
  const zipped = json.format === kind.zipped;
  const skies = (v: unknown): SkyDef[] => (cleanSkies(v, isSkyFileName) ?? []).map((sky) => {
    const faces: SkyDef["faces"] = {};
    for (const f of SKY_FACES) {
      const name = sky.faces[f];
      const data = name && file(ZIP_SKIES, name);
      if (data) faces[f] = pngDataUrl(data);
    }
    return { ...sky, faces };
  });
  const sounds = (v: unknown): SoundDef[] => (Array.isArray(v) ? v as unknown[] : []).flatMap((s) => {
    const name = (s as { name?: unknown } | null)?.name;
    const data = typeof name === "string" && isSoundFileName(name) ? file(ZIP_SOUNDS, name) : undefined;
    return data ? [{ name: name as string, data: soundDataUrl(name as string, data) }] : [];
  });
  return { json, zipped, packs, missing, skies, sounds };
}

export interface ProjectZip {
  /** For deserializeProject, which checks it. */
  data: SerializedProject;
  pack: NamedPack | null;
  /** Sounds, sky images and pack images that the zip lacks, for a message. */
  missing: string[];
}

/** The project in a zip from buildProjectZip (or one that holds an old project JSON). Throws a readable Error. */
export function readProjectZip(bytes: Uint8Array): ProjectZip {
  const { json, zipped, packs, missing, skies, sounds } = find(bytes, PROJECT, "project");
  if (packs.length > 1) throw new Error(`The zip file has more than one texture pack in it (${packs.map((p) => p.path).join(", ")}); keep one`);
  const data = zipped ? { ...json, format: PROJECT.plain, skies: skies(json.skies), sounds: sounds(json.sounds) } : json;
  let pack: NamedPack | null = null;
  if (packs.length) {
    const file = packs[0].path.slice(packs[0].path.lastIndexOf("/") + 1);
    try {
      pack = { name: file.replace(/\.json$/i, ""), files: packs[0].read() };
    } catch {
      missing.push(`the images of the texture pack ${file}`); // the project still opens
    }
  }
  return { data: data as unknown as SerializedProject, pack, missing };
}

/** The level in a zip from buildLevelZip (or one that holds an old level JSON), for parseLevelFile. Throws a readable Error. */
export function readLevelZip(bytes: Uint8Array): { data: unknown; missing: string[] } {
  const { json, zipped, missing, skies, sounds } = find(bytes, LEVEL, "level");
  if (!zipped) return { data: json, missing };
  return { data: { ...json, format: LEVEL.plain, sky: skies([json.sky])[0], sounds: sounds(json.sounds) }, missing };
}
