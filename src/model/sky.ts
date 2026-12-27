/**
 * Skies: named skyboxes a project holds and a level can show where its cells have no ceiling. Pure
 * (no DOM; `atob` exists in browsers and Node).
 *
 * In a project or level file a face is a PNG data URL; in a game export it is a file name.
 */

/** The six faces by map direction: east is +x, up +y, south +z. */
export const SKY_FACES = ["px", "nx", "py", "ny", "pz", "nz"] as const;
export type SkyFace = (typeof SKY_FACES)[number];
export const SKY_FACE_LABELS: Record<SkyFace, string> = { px: "East", nx: "West", py: "Up", ny: "Down", pz: "South", nz: "North" };
/** The largest stored face: at 320x200 one face covers about 264 screen pixels, so more adds no detail. */
export const SKY_FACE_SIZE = 256;
export const MAX_SKIES = 16;
/** The most extra wall rows above the ceiling line around sky cells. */
export const MAX_SKY_WALLS = 4;
/** ceilH value of a cell open to the sky: 128 + -128 = atomic-core's 0. */
export const SKY_CEIL = -128;
/** Authored floor and ceiling heights go from -MAX_HEIGHT_STEPS to MAX_HEIGHT_STEPS (half a world unit each), clear of SKY_CEIL. */
export const MAX_HEIGHT_STEPS = 64;

export interface SkyDef {
  id: string;
  name: string;
  /** Face → its image (see the top of the file). A missing face shows the level's background colour. */
  faces: Partial<Record<SkyFace, string>>;
}

const PNG_PREFIX = "data:image/png;base64,";

/** The known faces of `v` whose value passes `ok`, in cube order. */
export function cleanSkyFaces(v: unknown, ok: (value: string) => boolean): SkyDef["faces"] {
  const out: SkyDef["faces"] = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const face of SKY_FACES) {
    const value: unknown = Object.prototype.hasOwnProperty.call(v, face) ? (v as Record<string, unknown>)[face] : undefined;
    if (typeof value === "string" && ok(value)) out[face] = value;
  }
  return out;
}

/** The usable skies of a list: ids unique, names filled in, at most MAX_SKIES; `ok` checks a face's value. Undefined when none. */
export function cleanSkies(v: unknown, ok: (value: string) => boolean): SkyDef[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = new Map<string, SkyDef>();
  for (const raw of v as unknown[]) {
    if (out.size >= MAX_SKIES) break;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const { id, name, faces } = raw as Record<string, unknown>;
    if (typeof id !== "string" || !id || out.has(id)) continue;
    out.set(id, { id, name: (typeof name === "string" && name.trim()) || "Sky", faces: cleanSkyFaces(faces, ok) });
  }
  return out.size ? [...out.values()] : undefined;
}

/** A project's or level file's skies: only PNG data URLs stay. */
export const normaliseSkies = (v: unknown): SkyDef[] | undefined => cleanSkies(v, (s) => s.startsWith(PNG_PREFIX));

/** Is this a plain PNG file name, as a game export's sky faces are: no folder, drive or URL. */
export const isSkyFileName = (s: string): boolean => s.trim() !== "" && !/[/\\:]/.test(s);

/** Extra wall rows, 1..MAX_SKY_WALLS; undefined for none. */
export function normaliseSkyWalls(v: unknown): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  const n = Math.min(MAX_SKY_WALLS, Math.round(v));
  return n > 0 ? n : undefined;
}

/** The name of a face's image in the export zip, e.g. "sky1_east.png" for the first sky's px. */
export const skyFileName = (index: number, face: SkyFace): string => `sky${index + 1}_${SKY_FACE_LABELS[face].toLowerCase()}.png`;

export function pngDataUrlBytes(url: string): Uint8Array {
  if (!url.startsWith(PNG_PREFIX)) throw new Error("Not a PNG data URL");
  const bin = atob(url.slice(PNG_PREFIX.length));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Do two skies have the same images? Their names and ids don't count. */
export const sameSky = (a: SkyDef, b: SkyDef): boolean => SKY_FACES.every((f) => a.faces[f] === b.faces[f]);

/** The sky a level shows, or undefined: none picked, or the project no longer has it. */
export const levelSky = (skies: readonly SkyDef[] | undefined, level: { skyId?: string }): SkyDef | undefined =>
  level.skyId ? skies?.find((s) => s.id === level.skyId) : undefined;

const FACE_WORDS: [SkyFace, readonly string[]][] = [
  ["px", ["px", "east", "right"]], ["nx", ["nx", "west", "left"]], ["py", ["py", "up", "top"]],
  // In a downloaded cube map "pz" is the front, with "px" on its right. That is north with east on its
  // right here, though north is this map's -z: by the letters the images wouldn't join up.
  ["ny", ["ny", "down", "bottom"]], ["pz", ["nz", "south", "back"]], ["nz", ["pz", "north", "front"]],
];

/**
 * Which face each file name means ("sunset_north.png", "sky-px.png", "Left.jpg"), and the names that
 * don't say or name a face an earlier file took. The last such word in the name counts.
 */
export function matchSkyFiles(names: readonly string[]): { faces: Map<SkyFace, number>; unmatched: string[] } {
  const faces = new Map<SkyFace, number>();
  const unmatched: string[] = [];
  names.forEach((name, i) => {
    const words = name.replace(/\.[^.]*$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/).filter(Boolean).reverse();
    let face: SkyFace | undefined;
    for (const w of words) if ((face = FACE_WORDS.find(([, list]) => list.includes(w))?.[0])) break;
    if (face && !faces.has(face)) faces.set(face, i);
    else unmatched.push(name);
  });
  return { faces, unmatched };
}
