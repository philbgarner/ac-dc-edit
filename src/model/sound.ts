/**
 * Sounds: the recordings a project holds, such as an NPC's spoken lines. Pure (no DOM; `atob` and `btoa` exist in
 * browsers and Node).
 *
 * A sound is known by its file name: a dialogue line's `voice`, a trap's `sound`, the sound effects (./sfx) and the
 * music (./music) hold it,
 * and it is the file's name in the export zip.
 */
import type { Level, PlacedObject, Project } from "./types";
import { normaliseDialogue } from "./dialogue";
import { stemSounds } from "./music";

export interface SoundDef {
  /** The file name, unique in the project. */
  name: string;
  /** The file, as a data URL. */
  data: string;
}

export const MAX_SOUNDS = 512;
export const MAX_SOUND_BYTES = 4 * 1024 * 1024;
const MAX_NAME = 120;

const TYPES: ReadonlyMap<string, string> = new Map([
  ["ogg", "audio/ogg"], ["oga", "audio/ogg"], ["opus", "audio/ogg"], ["mp3", "audio/mpeg"], ["wav", "audio/wav"],
  ["m4a", "audio/mp4"], ["webm", "audio/webm"], ["flac", "audio/flac"],
]);
/** For a file picker. */
export const SOUND_ACCEPT = [...TYPES.keys()].map((ext) => `.${ext}`).join(",");

/** The MIME type a sound file's name stands for; undefined when it isn't a sound file. */
export const soundType = (name: string): string | undefined => TYPES.get(/\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? "");

/** Is this the plain name of a sound file: no folder, drive or URL. */
export const isSoundFileName = (s: string): boolean => s === s.trim() && s.length <= MAX_NAME && !/[/\\:]/.test(s) && soundType(s) !== undefined;

/** A project's sounds, cleaned; undefined when none is left. */
export function normaliseSounds(v: unknown): SoundDef[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = new Map<string, SoundDef>();
  for (const raw of v as unknown[]) {
    if (out.size >= MAX_SOUNDS) break;
    if (!raw || typeof raw !== "object") continue;
    const { name, data } = raw as Record<string, unknown>;
    if (typeof name !== "string" || !isSoundFileName(name) || out.has(name)) continue;
    if (typeof data === "string" && /^data:audio\/[a-z0-9]+;base64,/.test(data)) out.set(name, { name, data });
  }
  return out.size ? [...out.values()] : undefined;
}

export function soundDataUrl(name: string, bytes: Uint8Array): string {
  const type = soundType(name);
  if (!type) throw new Error(`${name} isn't a sound file (${[...TYPES.keys()].join(", ")})`);
  let text = "";
  // In parts: too many arguments at once overflow the stack.
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${type};base64,${btoa(text)}`;
}

export const soundBytes = (data: string): Uint8Array => Uint8Array.from(atob(data.slice(data.indexOf(",") + 1)), (c) => c.charCodeAt(0));

/** The file's size in bytes, from its data URL. */
export const soundSize = (data: string): number => Math.floor(((data.length - data.indexOf(",") - 1) * 3) / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);

export const soundData = (sounds: readonly SoundDef[] | undefined, name: string): string | undefined => sounds?.find((s) => s.name === name.trim())?.data;

/** The names of the given ones that the project doesn't have, once each. */
export const missingSounds = (sounds: readonly SoundDef[] | undefined, names: readonly string[]): string[] =>
  [...new Set(names)].filter((name) => soundData(sounds, name) === undefined);

/** The sounds in a project's `sfx` or an object's `props.sounds`, once per use. */
export function sfxSoundNames(sfx: unknown): string[] {
  if (!sfx || typeof sfx !== "object") return [];
  return Object.values(sfx).flatMap((def: { sound?: unknown } | null | undefined) => (typeof def?.sound === "string" && def.sound ? [def.sound] : []));
}

/** What the project names as a voice, a trap's sound, a sound effect or a part of a piece of music, once per use. */
export function soundUses(project: Pick<Project, "levels" | "sfx" | "music">): string[] {
  const out: string[] = [];
  for (const { objects } of project.levels) for (const { kind, props } of objects) {
    if (kind === "npc") for (const { voice } of normaliseDialogue(props.dialogue).lines) if (voice) out.push(voice);
    if (typeof props.sound === "string" && props.sound.trim()) out.push(props.sound.trim());
    out.push(...sfxSoundNames(props.sounds));
  }
  out.push(...sfxSoundNames(project.sfx));
  for (const piece of project.music?.cues ?? []) out.push(...stemSounds(piece));
  return out;
}

/** An object whose sounds are called something else (old name to new); the same object when it plays none of them. */
export function renameObjectSounds(o: PlacedObject, names: ReadonlyMap<string, string>): PlacedObject {
  if (!soundUses({ levels: [{ objects: [o] } as unknown as Level] }).some((n) => names.has(n))) return o;
  const now = (n: string) => names.get(n) ?? n;
  const props = { ...o.props };
  if (o.kind === "npc" && props.dialogue) {
    const flow = normaliseDialogue(props.dialogue);
    props.dialogue = { ...flow, lines: flow.lines.map((l) => (l.voice ? { ...l, voice: now(l.voice) } : l)) };
  }
  if (typeof props.sound === "string") props.sound = names.get(props.sound.trim()) ?? props.sound;
  if (props.sounds && typeof props.sounds === "object")
    props.sounds = Object.fromEntries(Object.entries(props.sounds as Record<string, { sound?: unknown } | null>).map(([k, def]) =>
      [k, typeof def?.sound === "string" ? { ...def, sound: now(def.sound) } : def]));
  return { ...o, props };
}

/**
 * Put a file among the sounds (a new list) and say what it is called there. The same file isn't stored twice. A file of
 * the same name is replaced when `replace` (a new take), else the new one gets a number: "hello-2.ogg".
 */
export function withSound(sounds: readonly SoundDef[], file: SoundDef, replace: boolean): { sounds: SoundDef[]; name: string } {
  const same = sounds.find((s) => s.name === file.name);
  if (same?.data === file.data) return { sounds: [...sounds], name: file.name };
  if (same && replace) return { sounds: sounds.map((s) => (s === same ? file : s)), name: file.name };
  const dot = file.name.lastIndexOf(".");
  let name = file.name;
  for (let n = 2; sounds.some((s) => s.name === name); n++) name = `${file.name.slice(0, dot)}-${n}${file.name.slice(dot)}`;
  return { sounds: [...sounds, { ...file, name }], name };
}
