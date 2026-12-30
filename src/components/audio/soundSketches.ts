import { HINT_RATE, sketchSound, type SoundSketch } from "../../audio/mixHints";
import type { EditorStore } from "../../model/store";
import { projectMusicBytes } from "./editorAudio";

/** The project's sounds made ready for mixHints, one at a time as they are big. One that can't be read is left out. */
export function createSketcher(store: EditorStore) {
  const made = new Map<string, SoundSketch | null>();
  return async (names: readonly string[], cancelled: () => boolean): Promise<Map<string, SoundSketch>> => {
    const bytes = projectMusicBytes(store);
    for (const name of names) {
      if (cancelled()) break;
      if (made.has(name)) continue;
      try {
        const buffer = await new OfflineAudioContext(1, 1, HINT_RATE).decodeAudioData(await bytes(name));
        made.set(name, sketchSound(Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)), buffer.duration));
      } catch {
        made.set(name, null); // the Problems list names a missing one
      }
    }
    return new Map(names.flatMap((n) => { const s = made.get(n); return s ? [[n, s] as const] : []; }));
  };
}
