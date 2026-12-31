import { useEffect, useRef, useState } from "react";
import type { MusicCue } from "../../model/music";
import type { EditorStore } from "../../model/store";
import { createMusicPlayer, type MusicPlayer } from "../../runtime/musicPlayer";
import { editorAudio, projectMusicBytes } from "./editorAudio";

/** `piece`: the whole one. `stems`: what plays of it, absent = all. `areas`: the last one entered first. */
export interface Playing { piece: MusicCue; stems?: readonly string[] | null; areas: readonly string[]; battle: boolean }

/** Is it still the music that was started? A new name or other credits don't matter. */
const same = (a: MusicCue, b: MusicCue | undefined) =>
  !!b && a.cue.stems === b.cue.stems && a.cue.rules === b.cue.rules && a.battle === b.battle && a.battleAlone === b.battleAlone;

/** Hear the project's music as in the game: what plays (null = nothing), and a function to change that. It stops with the component. */
export function useMusicPreview(store: EditorStore): [Playing | null, (next: Playing | null) => void] {
  const player = useRef<MusicPlayer | null>(null);
  const [asked, setAsked] = useState<Playing | null>(null);
  // Edited, replaced or deleted meanwhile: it stops.
  const playing = asked && same(asked.piece, store.project.music?.cues.find((m) => m.cue.id === asked.piece.cue.id)) ? asked : null;
  const stale = asked !== null && playing === null;

  useEffect(() => { if (stale) player.current?.stop(); }, [stale]);
  useEffect(() => () => { player.current?.dispose(); player.current = null; }, []);

  const listen = (next: Playing | null) => {
    setAsked(next);
    if (!next) { player.current?.stop(); return; }
    if (!player.current) {
      const { audio } = editorAudio(store);
      const output = audio.bus("music");
      if (!output) { setAsked(null); store.setStatus("This browser can't play the music"); return; }
      player.current = createMusicPlayer({
        context: output.context as AudioContext,
        output,
        cue: (id) => store.project.music?.cues.find((m) => m.cue.id === id),
        bytes: projectMusicBytes(store),
        onMissing: (name) => store.setStatus(`${name} can't be played: the project doesn't have it, or this browser can't read it`),
      });
    }
    void editorAudio(store).audio.ready();
    player.current.play({ cue: next.piece.cue.id, stems: next.stems ?? null, areas: next.areas, battle: next.battle });
  };
  return [playing, listen];
}
