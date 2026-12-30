import { pickFiles } from "../../model/persistence";
import { SOUND_ACCEPT, soundDataUrl, soundUses } from "../../model/sound";
import type { EditorStore } from "../../model/store";

/** How many places use a sound. */
export const soundUseCount = (store: EditorStore, name: string): number => soundUses(store.project).filter((s) => s === name).length;

/** Add a file to the project's sounds; returns its name there, or "" with a status message. `replace`: may it take the place of one of its name; null = don't add it after all. */
export async function addSoundFile(store: EditorStore, file: File, replace: (fileName: string) => boolean | null): Promise<string> {
  try {
    const added = { name: file.name, data: soundDataUrl(file.name, new Uint8Array(await file.arrayBuffer())) };
    const over = replace(file.name);
    return over === null ? "" : store.addSound(added, over);
  } catch (e) {
    store.setStatus(`The sound wasn't added: ${(e as Error).message}`);
    return "";
  }
}

/** Let the designer pick a sound file and add it (see addSoundFile). */
export async function chooseSound(store: EditorStore, replace: (fileName: string) => boolean | null): Promise<string> {
  const [file] = await pickFiles(SOUND_ACCEPT, false);
  return file ? addSoundFile(store, file, replace) : "";
}

export const confirmDeleteSound = (store: EditorStore, name: string): boolean =>
  window.confirm(`Delete the sound "${name}" from the project? ${soundUseCount(store, name)} place(s) use it and will play nothing. This can't be undone.`);
