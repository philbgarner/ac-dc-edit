import { createGameAudio, type GameAudio } from "../../audio/context";
import { createSfxPlayer, type SfxPlayer } from "../../audio/player";
import { sfxUrl } from "../../audio/sfx";
import { soundBytes, soundData } from "../../model/sound";
import type { EditorStore } from "../../model/store";

/** A player of the project's sounds; a name it doesn't have is a file in public/sfx/ or a URL. */
export function projectPlayer(store: EditorStore, audio: GameAudio): SfxPlayer {
  const data = (name: string) => soundData(store.project.sounds, name);
  return createSfxPlayer({
    audio,
    url: (name) => data(name) ?? sfxUrl(name),
    version: data,
    async bytes(name) {
      const own = data(name);
      if (own) return soundBytes(own).buffer as ArrayBuffer;
      const res = await fetch(sfxUrl(name));
      return res.ok ? res.arrayBuffer() : null;
    },
  });
}

/** The bytes of a sound of the project's music. */
export const projectMusicBytes = (store: EditorStore) => async (name: string): Promise<ArrayBuffer> => {
  const own = soundData(store.project.sounds, name);
  if (!own) throw new Error(`no sound "${name}"`);
  return soundBytes(own).buffer as ArrayBuffer;
};

const made = new WeakMap<EditorStore, { audio: GameAudio; player: SfxPlayer }>();

/** The editor's own audio, for its Play buttons: one for all of them. The preview has another. */
export function editorAudio(store: EditorStore): { audio: GameAudio; player: SfxPlayer } {
  let pair = made.get(store);
  if (!pair) {
    const audio = createGameAudio();
    pair = { audio, player: projectPlayer(store, audio) };
    made.set(store, pair);
  }
  return pair;
}
