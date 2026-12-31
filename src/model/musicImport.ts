/** Bringing a file of undersong's studio into the project: its pieces, and its audio as sounds. Pure. */
import type { Project } from "undersong";
import { knowsArea, normaliseConditions, stemSounds, type MusicCue } from "./music";
import { isSoundFileName, MAX_SOUND_BYTES, MAX_SOUNDS, soundDataUrl, withSound, type SoundDef } from "./sound";

export interface MusicImport {
  ok: true;
  cues: MusicCue[];
  /** All of the project's sounds, with the new ones. */
  sounds: SoundDef[];
  /** Sounds the pieces name that the project doesn't have. */
  missing: string[];
  notes: string[];
}
export interface MusicRefusal { ok: false; problems: string[] }

const MB = 1024 * 1024;

export function planMusicImport(
  file: Project,
  /** The bytes by asset id; null = a .undersong.json, which has none. */
  audio: ReadonlyMap<string, Uint8Array> | null,
  have: { sounds: readonly SoundDef[]; uses: readonly string[]; newId: () => string; replace?: MusicCue },
): MusicImport | MusicRefusal {
  const { replace } = have;
  if (!file.cues.length) return { ok: false, problems: ["The file has no music in it"] };
  if (replace && file.cues.length > 1) return { ok: false, problems: [`The file has ${file.cues.length} pieces; import it as new instead`] };

  let sounds = [...have.sounds];
  const names = new Map<string, string>(); // asset id -> sound name
  const missing = new Set<string>();
  // Every problem first, so that nothing is half imported. A JSON without audio can't name a file the project will refuse later either.
  const problems = file.assets.filter((a) => !isSoundFileName(a.file)).map((a) => `${a.file} isn't a kind of sound file the project can use; save it as OGG`);
  if (!audio && problems.length) return { ok: false, problems };
  if (audio) {
    for (const { id, file: name } of file.assets) {
      const size = audio.get(id)?.length ?? 0;
      if (!isSoundFileName(name)) continue;
      if (!size) problems.push(`${name} is empty`);
      else if (size > MAX_SOUND_BYTES) problems.push(`${name} is ${Math.ceil((size / MB) * 10) / 10} MB; a sound can be ${MAX_SOUND_BYTES / MB} MB at most`);
    }
    if (problems.length) return { ok: false, problems };
    const own = replace ? stemSounds(replace) : [];
    const count = (list: readonly string[], name: string) => list.filter((n) => n === name).length;
    for (const { id, file: name } of file.assets) {
      const onlyOurs = own.includes(name) && count(have.uses, name) === count(own, name);
      const put = withSound(sounds, { name, data: soundDataUrl(name, audio.get(id)!) }, onlyOurs);
      sounds = put.sounds;
      names.set(id, put.name);
    }
    if (sounds.length > MAX_SOUNDS) return { ok: false, problems: [`A project holds at most ${MAX_SOUNDS} sounds`] };
  } else {
    for (const { id, file: name } of file.assets) {
      const found = sounds.find((s) => s.name === name) ?? sounds.find((s) => s.name.toLowerCase() === name.toLowerCase());
      names.set(id, found?.name ?? name);
      if (!found) missing.add(name);
    }
  }

  const notes: string[] = [];
  const credits = file.credits?.trim() ? file.credits : replace?.credits;
  const cues = file.cues.map((cue): MusicCue => {
    const battle = replace?.battle;
    const keeps = battle !== undefined && cue.states.some((s) => s.id === battle);
    if (battle !== undefined && !keeps) notes.push("Choose the battle music again: the new file has no such state");
    const when = normaliseConditions(replace?.when, cue);
    const lost = (replace?.when ?? []).filter((c) => !knowsArea(cue, c.area)).map((c) => c.area);
    if (lost.length) notes.push(`The new file has no area ${lost.join(", ")}, so what it was on for is gone`);
    return {
      // A fresh id: the studio calls every file "My music" by default.
      cue: { ...cue, id: replace?.cue.id ?? have.newId(), stems: cue.stems.map((s) => (s.assetId === undefined ? s : { ...s, assetId: names.get(s.assetId) ?? s.assetId })) },
      ...(credits ? { credits } : {}),
      ...(keeps ? { battle } : {}),
      ...(replace?.battleAlone ? { battleAlone: true as const } : {}),
      ...(when ? { when } : {}),
    };
  });
  return { ok: true, cues, sounds, missing: [...missing], notes };
}
