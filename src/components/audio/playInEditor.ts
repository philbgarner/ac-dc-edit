import type { SfxHandle } from "../../audio/player";
import type { SfxDef } from "../../model/sfx";
import type { EditorStore } from "../../model/store";
import { editorAudio } from "./editorAudio";

/** Play a sound for the designer, at full volume and as set; the status line says so when it can't be played. */
export function playInEditor(store: EditorStore, def: SfxDef, loop = false): SfxHandle {
  const handle = editorAudio(store).player.play(def, { loop });
  void handle.started.then((ok) => { if (!ok) store.setStatus(`${def.sound} can't be played: the project doesn't have it, or this browser can't read it`); });
  return handle;
}
